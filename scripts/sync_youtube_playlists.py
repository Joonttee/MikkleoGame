#!/usr/bin/env python3
"""
Mikkleo Games — sync_youtube_playlists.py

Автоматически сопоставляет игры каталога с плейлистами канала
Mikkleo: Stream (https://www.youtube.com/@mikkleostream) через официальный
YouTube Data API v3 и обновляет data/youtube_playlists.json + youtubePlaylistId
в data/games.json (кнопка «🎬 Прохождение на YouTube» в карточке).

Нужен бесплатный API-ключ (Google Cloud Console -> включить "YouTube Data API v3"
-> Credentials -> API key), передаётся через переменную окружения YOUTUBE_API_KEY
(в GitHub Actions — из Secrets, см. .github/workflows/sync-catalog.yml).
Квота: 1 юнит на channels.list + ~1 юнит на страницу playlists.list — при
~30-40 плейлистах укладывается в пару юнитов, дневная бесплатная квота 10000.

Что делает:
1. Получает channelId канала по handle (forHandle=mikkleostream).
2. Забирает ВСЕ плейлисты канала (с пагинацией).
3. Для каждой игры без youtubePlaylistId ищет плейлист с точно совпадающим
   (после нормализации) названием или названием, начинающимся с названия игры
   — только такие high-confidence совпадения применяются автоматически.
4. Слабые/неоднозначные совпадения не применяются — выводятся в отчёт
   (и в $GITHUB_STEP_SUMMARY, если запущено в CI), чтобы дописать их руками в
   data/youtube_playlists.json.
5. Мержит новые high-confidence совпадения в data/youtube_playlists.json
   (curated-файл, ручные записи не трогает и не перезаписывает), затем
   вызывает apply_youtube_playlists.py, чтобы прописать youtubePlaylistId
   в data/games.json и пересобрать assets/js/data.js.

Ничего не удаляет: если API вернул меньше плейлистов, чем было (канал
переименовал/удалил плейлист), старые записи в youtube_playlists.json
остаются как есть — их можно поправить только руками.

Запуск:
  YOUTUBE_API_KEY=... python scripts/sync_youtube_playlists.py [--dry-run]
"""
import argparse
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA_JSON = ROOT / "data" / "games.json"
PLAYLISTS_JSON = ROOT / "data" / "youtube_playlists.json"
CHANNEL_HANDLE = "mikkleostream"
API_BASE = "https://www.googleapis.com/youtube/v3"


def normalize_title(s: str) -> str:
    return re.sub(r"[^0-9a-zA-Zа-яА-ЯёЁ]", "", s or "").lower()


def api_get(path: str, params: dict) -> dict:
    url = f"{API_BASE}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_channel_id(api_key: str, handle: str) -> str:
    data = api_get("channels", {"part": "id", "forHandle": handle, "key": api_key})
    items = data.get("items") or []
    if not items:
        raise RuntimeError(f"Канал с handle @{handle} не найден через API")
    return items[0]["id"]


def get_all_playlists(api_key: str, channel_id: str) -> list:
    playlists = []
    page_token = None
    while True:
        params = {
            "part": "snippet",
            "channelId": channel_id,
            "maxResults": 50,
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token
        data = api_get("playlists", params)
        for item in data.get("items", []):
            playlists.append({
                "id": item["id"],
                "title": (item.get("snippet") or {}).get("title") or "",
            })
        page_token = data.get("nextPageToken")
        if not page_token:
            break
    return playlists


def find_match(game_title: str, playlists: list):
    """Возвращает (playlist, confidence) или (None, None).
    confidence: 'exact' — нормализованные названия совпали полностью;
                'prefix' — плейлист начинается с названия игры (после нормализации),
                           остаток минимум 0 символов (тоже считается точным началом).
    Слишком короткие названия игр (<4 значащих символа) не матчим — риск ложных срабатываний."""
    norm_game = normalize_title(game_title)
    if len(norm_game) < 4:
        return None, None
    exact, prefix = [], []
    for pl in playlists:
        norm_pl = normalize_title(pl["title"])
        if not norm_pl:
            continue
        if norm_pl == norm_game:
            exact.append(pl)
        elif norm_pl.startswith(norm_game):
            prefix.append(pl)
    if len(exact) == 1:
        return exact[0], "exact"
    if not exact and len(prefix) == 1:
        return prefix[0], "prefix"
    return None, None  # неоднозначно (0 или >1 совпадений) — не рискуем


def main() -> int:
    parser = argparse.ArgumentParser(description="Авто-сопоставление игр с YouTube-плейлистами канала")
    parser.add_argument("--dry-run", action="store_true", help="только показать, не записывать")
    parser.add_argument("--handle", default=CHANNEL_HANDLE, help="YouTube handle канала (без @)")
    args = parser.parse_args()

    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if not api_key:
        print("[i] YOUTUBE_API_KEY не задан — пропускаю синхронизацию плейлистов (не ошибка)")
        return 0

    try:
        channel_id = get_channel_id(api_key, args.handle)
        playlists = get_all_playlists(api_key, channel_id)
    except urllib.error.HTTPError as e:
        print(f"[!] YouTube API HTTP {e.code}: {e.read().decode(errors='ignore')[:300]}", file=sys.stderr)
        return 0
    except Exception as e:
        print(f"[!] Не удалось получить плейлисты: {e}", file=sys.stderr)
        return 0

    print(f"[i] Канал @{args.handle} -> {channel_id}, плейлистов: {len(playlists)}")

    cfg = json.loads(PLAYLISTS_JSON.read_text(encoding="utf-8")) if PLAYLISTS_JSON.exists() else {"playlists": {}}
    curated = cfg.setdefault("playlists", {})

    games = json.loads(DATA_JSON.read_text(encoding="utf-8"))

    new_matches = {}
    unmatched = []
    for g in games:
        title = g.get("title") or ""
        if g.get("youtubePlaylistId"):
            continue
        if title in curated and curated[title]:
            continue  # уже курировано вручную
        pl, confidence = find_match(title, playlists)
        if pl:
            new_matches[title] = pl["id"]
            print(f"[✓] ({confidence}) '{title}' -> {pl['title']!r} ({pl['id']})")
        else:
            unmatched.append(title)

    print(f"[i] Новых high-confidence совпадений: {len(new_matches)}")
    print(f"[i] Игр без плейлиста и без надёжного совпадения: {len(unmatched)}")

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as f:
            f.write(f"### 🎬 YouTube-плейлисты: найдено {len(new_matches)} новых совпадений\n")
            for t, pid in new_matches.items():
                f.write(f"- ✅ **{t}** -> `{pid}`\n")
            if unmatched:
                f.write(f"\n<details><summary>Без совпадения ({len(unmatched)}), добавьте вручную в data/youtube_playlists.json</summary>\n\n")
                for t in unmatched[:100]:
                    f.write(f"- {t}\n")
                f.write("\n</details>\n")

    if not new_matches:
        print("[i] Изменений нет")
        return 0

    if args.dry_run:
        print("[i] Dry run — файлы не изменены")
        return 0

    curated.update(new_matches)
    PLAYLISTS_JSON.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[✓] Обновлён {PLAYLISTS_JSON}")

    # Применить к data/games.json + пересобрать data.js
    try:
        import importlib.util

        spec = importlib.util.spec_from_file_location("apply_youtube_playlists", str(ROOT / "scripts" / "apply_youtube_playlists.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        sys.argv = ["apply_youtube_playlists.py"]
        mod.main()
    except Exception as e:
        print(f"[!] Не удалось применить apply_youtube_playlists: {e}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
