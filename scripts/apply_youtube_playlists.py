#!/usr/bin/env python3
"""
Mikkleo Games — проставление ссылок на YouTube-плейлисты по играм.

Читает курируемый список data/youtube_playlists.json:
  { "playlists": { "<Title из data/games.json>": "<playlistId>", ... } }

и проставляет youtubePlaylistId в data/games.json, чтобы кнопка
«🎬 Прохождение на YouTube» в карточке игры вела на точный плейлист
канала Mikkleo: Stream (https://www.youtube.com/@mikkleostream), а не на
общий поиск/список плейлистов.

Правила:
- Значение null / пустая строка -> запись игнорируется (плейлиста ещё нет),
  поле youtubePlaylistId у игры не трогается.
- Матч по нормализованному названию (как в apply_multiplayer_flags.py).
- Скрипт идемпотентен: повторный запуск ничего не меняет, если данные те же.
- Если тайтл из youtube_playlists.json не найден в каталоге — предупреждение,
  но выполнение не прерывается (в отличие от apply_multiplayer_flags.py),
  т.к. список плейлистов обновляется чаще и не должен ломать сборку.

Запуск:
  python scripts/apply_youtube_playlists.py [--dry-run]
"""
import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA_JSON = ROOT / "data" / "games.json"
PLAYLISTS_JSON = ROOT / "data" / "youtube_playlists.json"


def normalize_title(s: str) -> str:
    if not s:
        return ""
    return re.sub(r"[^0-9a-zA-Zа-яА-ЯёЁ]", "", s).lower()


def main() -> int:
    parser = argparse.ArgumentParser(description="Apply curated YouTube playlist IDs to games.json")
    parser.add_argument("--dry-run", action="store_true", help="только показать изменения")
    args = parser.parse_args()

    cfg = json.loads(PLAYLISTS_JSON.read_text(encoding="utf-8"))
    mapping = cfg.get("playlists", cfg)
    games = json.loads(DATA_JSON.read_text(encoding="utf-8"))
    by_norm = {}
    for g in games:
        by_norm.setdefault(normalize_title(g.get("title", "")), []).append(g)

    missing = []
    changed = 0
    matched = 0
    for title, playlist_id in mapping.items():
        if title.startswith("_"):
            continue
        if not playlist_id:
            continue
        norm = normalize_title(title)
        targets = by_norm.get(norm)
        if not targets:
            missing.append(title)
            continue
        for g in targets:
            matched += 1
            if g.get("youtubePlaylistId") != playlist_id:
                g["youtubePlaylistId"] = playlist_id
                changed += 1

    print(f"[i] Записей в списке: {sum(1 for k, v in mapping.items() if v and not k.startswith('_'))}")
    print(f"[i] Совпало игр: {matched}, изменено: {changed}")
    if missing:
        print("[!] Эти тайтлы не найдены в каталоге (проверьте опечатки):", file=sys.stderr)
        for t in missing:
            print(f"    '{t}'", file=sys.stderr)

    if args.dry_run:
        print("[i] Dry run — games.json не изменён")
        return 0

    if changed:
        DATA_JSON.write_text(json.dumps(games, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[✓] Записан {DATA_JSON}")
        try:
            import importlib.util
            spec = importlib.util.spec_from_file_location("build_index", str(ROOT / "scripts" / "build_index.py"))
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            mod.build()
            print("[✓] data.js пересобран")
        except Exception as e:
            print(f"[!] Не удалось пересобрать data.js: {e}", file=sys.stderr)
    else:
        print("[i] Изменений нет — games.json актуален")
    return 0


if __name__ == "__main__":
    sys.exit(main())
