#!/usr/bin/env python3
"""
Mikkleo Games — sync_remote_games.py

Периодически подтягивает игры из удалённого хранилища (Pantry/jsonbin,
см. data/remote.json -> gamesUrl, куда стример без доступа к репе заливает
Playnite-библиотеку через scripts/upload_playnite_remote.py или uploader.html)
и АДДИТИВНО мержит их в data/games.json репозитория.

Зачем, если сайт и так читает gamesUrl напрямую в браузере (storage.js)?
- Чтобы новые игры попадали в git-историю (бэкап, ревью через PR/коммиты)
- Чтобы на них можно было навесить обложки (sync_covers.py), флаги MP/Coop
  (apply_multiplayer_flags.py) и плейлисты YouTube (apply_youtube_playlists.py /
  sync_youtube_playlists.py) — remote-режим сайта этого не делает
- Чтобы сайт продолжал работать, даже если стример перестанет обновлять Pantry
  (данные уже физически в data/games.json)

Ничего не удаляет и не перезаписывает существующие записи каталога — только
добавляет отсутствующие (по нормализованному title). Безопасно запускать
многократно (идемпотентно).

Запуск:
  python scripts/sync_remote_games.py [--dry-run]

Требует: ничего, кроме stdlib. Источник берётся из data/remote.json (публичный
URL, секретов не нужно).
"""
import argparse
import json
import pathlib
import random
import re
import string
import sys
import time
import urllib.error
import urllib.request
from typing import Optional

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA_JSON = ROOT / "data" / "games.json"
REMOTE_JSON = ROOT / "data" / "remote.json"


def normalize_title(s: str) -> str:
    return re.sub(r"[^0-9a-zA-Zа-яА-ЯёЁ]", "", s or "").lower()


def gen_id() -> str:
    suffix = "".join(random.choices(string.ascii_lowercase + string.digits, k=6))
    return f"{int(time.time() * 1000)}-{suffix}"


def fetch_json(url: str):
    req = urllib.request.Request(url, method="GET", headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def unwrap_games(payload) -> list:
    """Разворачивает обёртки pantry ({"games": [...]}), jsonbin ({"record": ...}),
    playnite-стиля ({"Games": [...]}) и сырой массив."""
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        if isinstance(payload.get("games"), list):
            return payload["games"]
        if isinstance(payload.get("Games"), list):
            return payload["Games"]
        rec = payload.get("record")
        if isinstance(rec, list):
            return rec
        if isinstance(rec, dict):
            return unwrap_games(rec)
    return []


def extract_genres(game: dict) -> str:
    raw = game.get("Genres") or game.get("genres") or []
    out = []
    for g in raw if isinstance(raw, list) else [raw]:
        if isinstance(g, dict):
            n = g.get("Name") or g.get("name")
            if n:
                out.append(n)
        elif isinstance(g, str):
            out.append(g)
    return ", ".join(out[:4]) if out else "Игра"


def extract_year(game: dict) -> int:
    for k in ("ReleaseDate", "releaseDate"):
        v = game.get(k)
        if not v:
            continue
        if isinstance(v, dict):
            v = v.get("ReleaseDate") or v.get("Date") or ""
        m = re.search(r"(19|20)\d{2}", str(v))
        if m:
            y = int(m.group(0))
            if 1970 <= y <= 2030:
                return y
    for k in ("ReleaseYear", "Year", "year"):
        v = game.get(k)
        if isinstance(v, int) and 1970 <= v <= 2030:
            return v
    return 0


def extract_platform(game: dict) -> str:
    src = game.get("Source")
    if isinstance(src, dict):
        n = src.get("Name") or src.get("name")
        if n:
            return n
    plats = game.get("Platforms") or []
    if plats:
        first = plats[0]
        if isinstance(first, dict):
            return first.get("Name") or first.get("name") or "Steam/Epic"
        if isinstance(first, str):
            return first
    return "Steam/Epic"


def to_mikkleo_entry(raw: dict) -> Optional[dict]:
    """Принимает запись либо уже в формате Mikkleo (есть 'title'), либо
    в сыром Playnite-формате (есть 'Name') и приводит к формату Mikkleo."""
    if not isinstance(raw, dict):
        return None
    if raw.get("title"):
        # Уже формат Mikkleo (пришло из upload_playnite_remote.py / uploader.html)
        g = dict(raw)
        g.setdefault("id", gen_id())
        g.setdefault("genre", "Игра")
        g.setdefault("platform", "Steam/Epic")
        g.setdefault("year", 0)
        g.setdefault("rating", 0)
        g.setdefault("image", "")
        g.setdefault("desc", "")
        g.setdefault("createdAt", "")
        g.setdefault("altTitle", "")
        g.setdefault("status", None)
        g.setdefault("isGacha", False)
        g.setdefault("isMultiplayer", False)
        g.setdefault("isCoop", False)
        return g
    name = raw.get("Name") or raw.get("name")
    if not name or len(str(name).strip()) < 2:
        return None
    return {
        "id": gen_id(),
        "title": str(name).strip(),
        "genre": extract_genres(raw),
        "platform": extract_platform(raw),
        "year": extract_year(raw),
        "rating": 0,
        "image": "",
        "desc": "",
        "createdAt": "",
        "altTitle": "",
        "status": None,
        "isGacha": False,
        "isMultiplayer": False,
        "isCoop": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Подтянуть новые игры из удалённого хранилища (data/remote.json -> gamesUrl) в data/games.json")
    parser.add_argument("--dry-run", action="store_true", help="только показать, не записывать")
    args = parser.parse_args()

    if not REMOTE_JSON.exists():
        print("[i] data/remote.json не найден — нечего синхронизировать")
        return 0

    remote_cfg = json.loads(REMOTE_JSON.read_text(encoding="utf-8"))
    games_url = remote_cfg.get("gamesUrl") or remote_cfg.get("games_url")
    if not games_url:
        print("[i] gamesUrl не задан в data/remote.json — нечего синхронизировать")
        return 0

    try:
        payload = fetch_json(games_url)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            print("[i] Удалённая корзина игр ещё не создана (404) — пропускаю")
            return 0
        print(f"[!] Не удалось получить {games_url}: HTTP {e.code}", file=sys.stderr)
        return 0
    except Exception as e:
        print(f"[!] Не удалось получить {games_url}: {e}", file=sys.stderr)
        return 0

    remote_games_raw = unwrap_games(payload)
    print(f"[i] В удалённом хранилище: {len(remote_games_raw)} записей")

    games = json.loads(DATA_JSON.read_text(encoding="utf-8"))
    existing_norm = {normalize_title(g.get("title", "")) for g in games}

    added = []
    for raw in remote_games_raw:
        entry = to_mikkleo_entry(raw)
        if not entry:
            continue
        norm = normalize_title(entry["title"])
        if not norm or norm in existing_norm:
            continue
        existing_norm.add(norm)
        added.append(entry)

    print(f"[i] Новых игр к добавлению: {len(added)}")
    for g in added:
        print(f"  + {g['title']} ({g.get('platform')}, {g.get('year') or '?'})")

    if not added:
        print("[i] Изменений нет — data/games.json актуален")
        return 0

    if args.dry_run:
        print("[i] Dry run — data/games.json не изменён")
        return 0

    games.extend(added)
    DATA_JSON.write_text(json.dumps(games, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[✓] Записан {DATA_JSON} ({len(games)} игр всего)")

    # Пересобрать data.js, дотянуть обложки по совпадению имени файла (если
    # владелец заранее положил файл в covers/ с подходящим именем)
    try:
        import importlib.util

        spec = importlib.util.spec_from_file_location("build_index", str(ROOT / "scripts" / "build_index.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.build()
    except Exception as e:
        print(f"[!] Не удалось пересобрать data.js: {e}", file=sys.stderr)

    try:
        import importlib.util

        spec = importlib.util.spec_from_file_location("sync_covers", str(ROOT / "scripts" / "sync_covers.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.main()
    except Exception as e:
        print(f"[!] Не удалось прогнать sync_covers: {e}", file=sys.stderr)

    summary_path = __import__("os").environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as f:
            f.write(f"### 🎮 Новые игры из удалённого хранилища ({len(added)})\n")
            for g in added:
                f.write(f"- {g['title']}\n")

    return 0


if __name__ == "__main__":
    sys.exit(main())
