#!/usr/bin/env python3
"""
Миграция к мульти-стриммерной схеме.

Создаёт:
  data/streamers.json              реестр стримеров (поддомен, Twitch ID, таблица)
  data/mikkleo/games.json          каталог MikkleoGame (копия data/games.json, + updatedAt)
  data/lunar1ya/games.json         каталог Lunar1ya, сконвертированный из массива GAMES
  covers/lunar1ya/*.webp           обложки Lunar1ya

Исходный data/games.json НЕ удаляется: текущий статический фронтенд ещё его читает.

Использование:
  python3 scripts/migrate_streamers.py --lunar-html /path/to/Lunar1ya/index.html
"""
import argparse
import json
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]

# Статусы Lunar1ya -> общий набор статусов (как в MikkleoGame)
LUNAR_STATUS = {
    "new": "none",
    "playing": "in_progress",
    "done": "completed",
    "planned": "planned",
}

DEFAULT_UPDATED_AT = "2026-01-01T00:00:00Z"


def extract_lunar_games(html_path: pathlib.Path) -> list:
    """Достаёт массив GAMES из index.html Lunar1ya через node (JS-литерал, не JSON)."""
    script = r"""
const fs = require('fs');
const src = fs.readFileSync(process.argv[1], 'utf8');
const start = src.indexOf('const GAMES = ');
if (start < 0) { console.error('GAMES not found'); process.exit(2); }
const end = src.indexOf('\n    ];', start);
if (end < 0) { console.error('GAMES end not found'); process.exit(2); }
const literal = src.slice(start + 'const GAMES = '.length, end + '\n    ]'.length);
const games = eval(literal);
process.stdout.write(JSON.stringify(games));
"""
    out = subprocess.run(
        ["node", "-e", script, str(html_path)],
        capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


def convert_lunar(g: dict, idx: int) -> dict:
    tags = g.get("tags") or []
    title = g["title"]
    cover_src = g.get("cover") or ""
    cover_name = pathlib.Path(cover_src).name
    return {
        "id": f"lunar-{idx:03d}",
        "title": title,
        "genre": g.get("genre", ""),
        "year": g.get("year"),
        "platform": "",
        "status": LUNAR_STATUS.get(g.get("status"), "none"),
        "isMultiplayer": "mp" in tags,
        "isCoop": "coop" in tags,
        "hidden": bool(g.get("hidden", False)),
        "image": f"covers/lunar1ya/{cover_name}" if cover_name else "",
        "desc": "",
        "updatedAt": DEFAULT_UPDATED_AT,
    }


def migrate_mikkleo() -> int:
    src = ROOT / "data" / "games.json"
    games = json.loads(src.read_text(encoding="utf-8"))
    for g in games:
        g.setdefault("updatedAt", g.get("createdAt") or DEFAULT_UPDATED_AT)
    out = ROOT / "data" / "mikkleo" / "games.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(games, ensure_ascii=False, indent=2), encoding="utf-8")
    return len(games)


def migrate_lunar(html_path: pathlib.Path) -> int:
    raw = extract_lunar_games(html_path)
    games = [convert_lunar(g, i + 1) for i, g in enumerate(raw)]

    # Дубликаты id не должны появляться — проверяем.
    ids = [g["id"] for g in games]
    if len(ids) != len(set(ids)):
        sys.exit("duplicate ids generated")

    covers_src = html_path.parent / "covers_webp"
    covers_dst = ROOT / "covers" / "lunar1ya"
    covers_dst.mkdir(parents=True, exist_ok=True)
    copied = 0
    for g in games:
        if not g["image"]:
            continue
        name = pathlib.Path(g["image"]).name
        s = covers_src / name
        if s.is_file():
            shutil.copy2(s, covers_dst / name)
            copied += 1
        else:
            print(f"warn: cover not found: {s}", file=sys.stderr)

    out = ROOT / "data" / "lunar1ya" / "games.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(games, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"lunar1ya: covers copied {copied}", file=sys.stderr)
    return len(games)


def write_registry() -> None:
    registry = {
        "streamers": [
            {
                "id": "mikkleo",
                "name": "MikkleoVT",
                "host": "mikkleo.strimpolka.ru",
                "twitch_login": "mikkleovt",
                "twitch_id": None,
                "sheet_id": None,
                "sheet_tab": "Games",
                "theme": "cyan",
            },
            {
                "id": "lunar1ya",
                "name": "Lunar1ya",
                "host": "lunar1ya.strimpolka.ru",
                "twitch_login": "lunar1ya",
                "twitch_id": None,
                "sheet_id": None,
                "sheet_tab": "Games",
                "theme": "violet",
            },
        ]
    }
    out = ROOT / "data" / "streamers.json"
    out.write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lunar-html", required=True, type=pathlib.Path)
    args = ap.parse_args()

    write_registry()
    m = migrate_mikkleo()
    l = migrate_lunar(args.lunar_html.resolve())
    print(f"mikkleo: {m} games, lunar1ya: {l} games")


if __name__ == "__main__":
    main()
