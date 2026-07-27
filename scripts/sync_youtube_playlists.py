#!/usr/bin/env python3
"""
Mikkleo Games — sync_youtube_playlists.py

Автоматически сопоставляет игры каталога с плейлистами канала
Mikkleo: Stream (https://www.youtube.com/@mikkleostream) и обновляет
data/youtube_playlists.json + youtubePlaylistId в data/games.json (кнопка
«🎬 Прохождение на YouTube» в карточке).

Работает БЕЗ ключей и аккаунтов: парсит публичную страницу
https://www.youtube.com/@<handle>/playlists — те же данные, что видит любой
посетитель без входа в аккаунт. Дозагружает список через тот же публичный
"continuation" запрос, что использует сама страница при скролле (без токенов
пользователя, только публичный ключ веб-клиента, зашитый в саму страницу).

Если позже захочется больше надёжности — можно завести бесплатный
YOUTUBE_API_KEY (Google Cloud Console -> YouTube Data API v3) и положить его
в GitHub Secrets: скрипт автоматически предпочтёт официальный API, если
переменная окружения задана, и скраппинг не понадобится. Но по умолчанию
ничего заводить не нужно.

Ограничения скраппинга (осознанный компромисс за отсутствие ключей):
- YouTube может менять вёрстку/внутренний формат ответа — тогда шаг тихо
  ничего не найдёт (сообщение в лог), остальная автоматизация не пострадает.
- Датацентровые IP (в т.ч. GitHub Actions) иногда получают "заглушку" вместо
  данных — тоже трактуется как "не найдено", без падения.
- Совпадения применяются только high-confidence (точное или "название игры
  как префикс названия плейлиста"), чтобы не подставить не тот плейлист.

Запуск:
  python scripts/sync_youtube_playlists.py [--dry-run] [--handle mikkleostream]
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

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
BROWSE_HEADERS = {
    "User-Agent": UA,
    "Accept-Language": "en-US,en;q=0.9",
}


def normalize_title(s: str) -> str:
    return re.sub(r"[^0-9a-zA-Zа-яА-ЯёЁ]", "", s or "").lower()


# ---------------------------------------------------------------------------
# Общее: извлечение текста из title-объекта YouTube ({"simpleText": ...} или
# {"runs": [{"text": ...}, ...]})
# ---------------------------------------------------------------------------

def extract_text(title_obj) -> str:
    if not isinstance(title_obj, dict):
        return ""
    if "simpleText" in title_obj:
        return str(title_obj["simpleText"])
    runs = title_obj.get("runs")
    if isinstance(runs, list):
        return "".join(str(r.get("text", "")) for r in runs if isinstance(r, dict))
    return ""


def find_balanced_json(text: str, start_idx: int):
    """Начиная с text[start_idx] (должен быть '{' или '['), возвращает
    подстроку сбалансированного JSON-объекта/массива, учитывая строки и
    экранирование, либо None."""
    if start_idx >= len(text):
        return None
    open_ch = text[start_idx]
    close_ch = {"{": "}", "[": "]"}.get(open_ch)
    if not close_ch:
        return None
    depth = 0
    in_string = False
    escape = False
    for i in range(start_idx, len(text)):
        ch = text[i]
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
            continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return text[start_idx : i + 1]
    return None


def extract_json_after(html: str, marker: str):
    """Ищет marker в html и парсит следующий за ним сбалансированный JSON
    объект/массив (первый '{' или '[' после marker)."""
    idx = html.find(marker)
    if idx == -1:
        return None
    j = idx + len(marker)
    # найти первый '{' или '[' после маркера
    while j < len(html) and html[j] not in "{[":
        j += 1
    if j >= len(html):
        return None
    raw = find_balanced_json(html, j)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Генерический обход дерева ytInitialData: ищем ЛЮБОЙ dict, где есть и
# playlistId, и title — не завязываемся на конкретное имя renderer'а
# (gridPlaylistRenderer / playlistRenderer / lockupViewModel и т.п.),
# т.к. YouTube их периодически меняет.
# ---------------------------------------------------------------------------

def walk_playlists(node, out: dict):
    if isinstance(node, dict):
        pid = node.get("playlistId")
        if isinstance(pid, str) and pid.startswith("PL") and len(pid) > 10:
            title = extract_text(node.get("title")) or extract_text(node.get("headline"))
            if title and pid not in out:
                out[pid] = title
        for v in node.values():
            walk_playlists(v, out)
    elif isinstance(node, list):
        for v in node:
            walk_playlists(v, out)


def find_continuation_token(node):
    """Ищет continuationEndpoint.continuationCommand.token где-то в дереве."""
    if isinstance(node, dict):
        cmd = (node.get("continuationEndpoint") or {}).get("continuationCommand")
        if isinstance(cmd, dict) and cmd.get("token"):
            return cmd["token"]
        for v in node.values():
            found = find_continuation_token(v)
            if found:
                return found
    elif isinstance(node, list):
        for v in node:
            found = find_continuation_token(v)
            if found:
                return found
    return None


# ---------------------------------------------------------------------------
# Способ 1 (по умолчанию, без ключей): скраппинг публичной страницы каналa
# ---------------------------------------------------------------------------

def scrape_playlists(handle: str) -> dict:
    url = f"https://www.youtube.com/@{handle}/playlists"
    req = urllib.request.Request(url, headers=BROWSE_HEADERS)
    with urllib.request.urlopen(req, timeout=25) as resp:
        html = resp.read().decode("utf-8", errors="ignore")

    if "consent.youtube.com" in html and "ytInitialData" not in html:
        raise RuntimeError("YouTube показал страницу согласия на cookies вместо контента (гео/консент-блок)")

    initial_data = extract_json_after(html, "var ytInitialData = ")
    if initial_data is None:
        initial_data = extract_json_after(html, 'window["ytInitialData"] = ')
    if initial_data is None:
        raise RuntimeError("Не найден ytInitialData в HTML — вёрстка YouTube изменилась или запрос заблокирован")

    playlists: dict = {}
    walk_playlists(initial_data, playlists)

    api_key_m = re.search(r'"INNERTUBE_API_KEY":"([^"]+)"', html)
    context = extract_json_after(html, '"INNERTUBE_CONTEXT":')
    token = find_continuation_token(initial_data)

    # Дозагрузка (continuation) — до 15 страниц с защитой от зацикливания
    if api_key_m and context and token:
        innertube_key = api_key_m.group(1)
        seen_tokens = set()
        for _ in range(15):
            if not token or token in seen_tokens:
                break
            seen_tokens.add(token)
            body = json.dumps({"context": context, "continuation": token}).encode("utf-8")
            req2 = urllib.request.Request(
                f"https://www.youtube.com/youtubei/v1/browse?key={innertube_key}&prettyPrint=false",
                data=body,
                method="POST",
                headers={**BROWSE_HEADERS, "Content-Type": "application/json"},
            )
            try:
                with urllib.request.urlopen(req2, timeout=25) as resp2:
                    page = json.loads(resp2.read().decode("utf-8", errors="ignore"))
            except Exception:
                break
            before = len(playlists)
            walk_playlists(page, playlists)
            new_token = find_continuation_token(page)
            if len(playlists) == before and new_token == token:
                break  # не прогрессируем — выходим, чтобы не зациклиться
            token = new_token

    return playlists


# ---------------------------------------------------------------------------
# Способ 2 (опциональный, если задан YOUTUBE_API_KEY): официальный API
# ---------------------------------------------------------------------------

def api_get(path: str, params: dict) -> dict:
    url = f"{API_BASE}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_playlists_via_api(api_key: str, handle: str) -> dict:
    data = api_get("channels", {"part": "id", "forHandle": handle, "key": api_key})
    items = data.get("items") or []
    if not items:
        raise RuntimeError(f"Канал с handle @{handle} не найден через API")
    channel_id = items[0]["id"]

    playlists: dict = {}
    page_token = None
    while True:
        params = {"part": "snippet", "channelId": channel_id, "maxResults": 50, "key": api_key}
        if page_token:
            params["pageToken"] = page_token
        data = api_get("playlists", params)
        for item in data.get("items", []):
            pid = item["id"]
            title = (item.get("snippet") or {}).get("title") or ""
            if title:
                playlists[pid] = title
        page_token = data.get("nextPageToken")
        if not page_token:
            break
    return playlists


def get_all_playlists(handle: str) -> dict:
    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if api_key:
        try:
            playlists = fetch_playlists_via_api(api_key, handle)
            print(f"[i] Плейлисты получены через официальный YouTube Data API v3 ({len(playlists)})")
            return playlists
        except Exception as e:
            print(f"[!] YouTube Data API не сработал ({e}), пробую публичный скраппинг…", file=sys.stderr)
    playlists = scrape_playlists(handle)
    print(f"[i] Плейлисты получены скраппингом публичной страницы канала ({len(playlists)})")
    return playlists


# ---------------------------------------------------------------------------
# Сопоставление игр с плейлистами
# ---------------------------------------------------------------------------

def find_match(game_title: str, playlists: dict):
    """Возвращает (playlistId, title, confidence) или (None, None, None).
    confidence: 'exact' — нормализованные названия совпали полностью;
                'prefix' — плейлист начинается с названия игры (после нормализации).
    Слишком короткие названия игр (<4 значащих символа) не матчим — риск ложных срабатываний."""
    norm_game = normalize_title(game_title)
    if len(norm_game) < 4:
        return None, None, None
    exact, prefix = [], []
    for pid, title in playlists.items():
        norm_pl = normalize_title(title)
        if not norm_pl:
            continue
        if norm_pl == norm_game:
            exact.append((pid, title))
        elif norm_pl.startswith(norm_game):
            prefix.append((pid, title))
    if len(exact) == 1:
        return exact[0][0], exact[0][1], "exact"
    if not exact and len(prefix) == 1:
        return prefix[0][0], prefix[0][1], "prefix"
    return None, None, None  # неоднозначно (0 или >1 совпадений) — не рискуем


def main() -> int:
    parser = argparse.ArgumentParser(description="Авто-сопоставление игр с YouTube-плейлистами канала")
    parser.add_argument("--dry-run", action="store_true", help="только показать, не записывать")
    parser.add_argument("--handle", default=CHANNEL_HANDLE, help="YouTube handle канала (без @)")
    args = parser.parse_args()

    try:
        playlists = get_all_playlists(args.handle)
    except Exception as e:
        print(f"[!] Не удалось получить плейлисты канала (@{args.handle}): {e}", file=sys.stderr)
        print("[i] Пропускаю этот шаг — не критично, остальная синхронизация продолжится в других шагах workflow", file=sys.stderr)
        return 0

    if not playlists:
        print("[i] Плейлисты не найдены (пусто) — пропускаю")
        return 0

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
        pid, pl_title, confidence = find_match(title, playlists)
        if pid:
            new_matches[title] = pid
            print(f"[✓] ({confidence}) '{title}' -> {pl_title!r} ({pid})")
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
