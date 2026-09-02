#!/usr/bin/env python3
"""
Mikkleo Games — sync_sheet.py

Снимает СНАПШОТ статусов из Google Таблицы (data/remote.json -> sheetUrl) в
data/overrides.json и аддитивно добавляет в data/games.json игры, которых
в каталоге ещё нет (строки таблицы с незнакомым названием).

Зачем, если сайт и так читает таблицу прямо в браузере (assets/js/sheet.js)?
- data/overrides.json — запасной источник: если Google недоступен / таблицу
  сняли с публикации / у зрителя режется docs.google.com, сайт показывает
  последний снапшот, а не пустые статусы.
- git-история статусов (кто когда что поменял — видно в коммитах Action).
- Новые игры из таблицы попадают в каталог, и на них можно навесить обложки
  (sync_covers.py), флаги MP/Coop, плейлисты YouTube.

Ничего не удаляет из каталога и не меняет статусы в data/games.json — статусы
живут отдельным слоем в overrides.json (как и раньше). Идемпотентен.

Запуск:
  python scripts/sync_sheet.py [--dry-run] [--url <csv-url>]

Требует только stdlib. Ключей/аккаунтов не нужно: опубликованная таблица
читается анонимно.
"""
import argparse
import csv
import io
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA_JSON = ROOT / "data" / "games.json"
REMOTE_JSON = ROOT / "data" / "remote.json"
OVERRIDES_JSON = ROOT / "data" / "overrides.json"

FLAGS = ("isHidden", "isGacha", "isMultiplayer", "isCoop")

# Заголовки таблицы (регистронезависимо, пробелы/дефисы/подчёркивания игнорируются).
# Держать в синхроне с HEADER_ALIASES в assets/js/sheet.js
HEADER_ALIASES = {
    "title": ["title", "название", "игра", "game", "name", "имя"],
    "id": ["id", "ид"],
    "status": ["status", "статус", "прогресс", "progress", "прохождение"],
    "isHidden": ["hidden", "скрыть", "скрыта", "скрыто", "hide", "ishidden", "спрятать"],
    "isGacha": ["gacha", "гача", "isgacha"],
    "isMultiplayer": ["mp", "multiplayer", "мультиплеер", "мп", "ismultiplayer", "online"],
    "isCoop": ["coop", "co-op", "кооп", "кооператив", "iscoop"],
    "platform": ["platform", "платформа"],
    "year": ["year", "год"],
    "genre": ["genre", "жанр", "жанры", "genres"],
}

STATUS_WORDS = {
    "completed": ["completed", "complete", "done", "finished", "пройдено", "пройдена", "пройден", "прошел", "прошёл", "прошла", "завершено", "закончено"],
    "in_progress": ["in_progress", "inprogress", "progress", "playing", "в_процессе", "процесс", "прохожу", "играю", "в_прохождении", "сейчас"],
    "planned": ["planned", "plan", "plans", "backlog", "wishlist", "в_планах", "план", "планы", "планирую", "хочу"],
    "dropped": ["dropped", "drop", "abandoned", "брошено", "брошена", "дроп", "дропнул", "дропнута", "заброшено", "бросил"],
    "on_hold": ["on_hold", "onhold", "hold", "paused", "pause", "приостановлено", "пауза", "на_паузе", "отложено", "отложена"],
    "none": ["none", "not_started", "new", "не_начато", "не_начата", "не_начал", "сброс", "default", "дефолт", "нет_статуса"],
}
STATUS_EMOJI = {"✅": "completed", "⏳": "in_progress", "📌": "planned", "❌": "dropped", "⏸": "on_hold", "🆕": "none"}
STATUS_PARTIAL = [
    (("пройд", "complet"), "completed"),
    (("процесс", "progress"), "in_progress"),
    (("план",), "planned"),
    (("брош", "дроп", "drop"), "dropped"),
    (("приостан", "пауз", "hold"), "on_hold"),
]

TRUE_WORDS = {"1", "true", "yes", "y", "да", "д", "+", "✓", "✔", "x", "х", "on", "вкл", "есть"}
FALSE_WORDS = {"0", "false", "no", "n", "нет", "н", "-", "—", "off", "выкл"}


def normalize_title(s: str) -> str:
    return re.sub(r"[^0-9a-zA-Zа-яА-ЯёЁ]", "", s or "").lower()


def slugify(s: str) -> str:
    s = (s or "").strip().lower()
    s = re.sub(r"[^0-9a-zA-Zа-яА-ЯёЁ]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    return s[:64] or "game"


def normalize_status(raw: str) -> Optional[str]:
    v = (raw or "").strip().lower()
    if not v:
        return None
    clean = re.sub(r"[^0-9a-zа-яё_ ]", "", v).strip()
    if not clean:
        for emoji, code in STATUS_EMOJI.items():
            if emoji in v:
                return code
        return None
    c = re.sub(r"\s+", "_", clean)
    for code, words in STATUS_WORDS.items():
        if c in words:
            return code
    for needles, code in STATUS_PARTIAL:
        if any(n in c for n in needles):
            return code
    return None


def normalize_bool(raw: str) -> Optional[bool]:
    v = (raw or "").strip().lower()
    if not v:
        return None
    if v in TRUE_WORDS:
        return True
    if v in FALSE_WORDS:
        return False
    return None


def map_headers(header_row) -> dict:
    out = {}
    for idx, raw in enumerate(header_row):
        h = re.sub(r"[\s_\-]+", "", (raw or "").strip().lower())
        for field, aliases in HEADER_ALIASES.items():
            if field in out:
                continue
            if any(re.sub(r"[\s\-]", "", a) == h for a in aliases):
                out[field] = idx
                break
    return out


def to_csv_url(url: str) -> str:
    """Та же логика, что toCsvUrl() в assets/js/sheet.js"""
    u = (url or "").strip()
    if not u or "docs.google.com/spreadsheets" not in u:
        return u
    m = re.match(r"^(https://docs\.google\.com/spreadsheets/d/e/[^/]+)/(pub|pubhtml)(\?.*)?$", u, re.I)
    if m:
        params = dict(urllib.parse.parse_qsl((m.group(3) or "").lstrip("?")))
        params["output"] = "csv"
        params.setdefault("single", "true")
        return f"{m.group(1)}/pub?{urllib.parse.urlencode(params)}"
    m = re.match(r"^https://docs\.google\.com/spreadsheets/d/([a-zA-Z0-9_-]+)", u, re.I)
    if m:
        g = re.search(r"[#?&]gid=(\d+)", u)
        gid = g.group(1) if g else "0"
        return f"https://docs.google.com/spreadsheets/d/{m.group(1)}/export?format=csv&gid={gid}"
    return u


def fetch_csv(url: str) -> str:
    csv_url = to_csv_url(url)
    sep = "&" if "?" in csv_url else "?"
    req = urllib.request.Request(
        f"{csv_url}{sep}_ts={int(__import__('time').time())}",
        headers={"User-Agent": "MikkleoGame-sync/1.0", "Accept": "text/csv,*/*"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    text = raw.decode("utf-8-sig", errors="replace")
    if re.match(r"^\s*<(!doctype|html)", text, re.I):
        raise RuntimeError("вместо CSV пришла HTML-страница — таблица не опубликована или закрыта")
    return text


def sheet_to_overrides(csv_text: str, games: list):
    """→ (overrides: dict, new_games: list, unmatched: list, rows: int)"""
    rows = [r for r in csv.reader(io.StringIO(csv_text)) if any((c or "").strip() for c in r)]
    if len(rows) < 2:
        return {}, [], [], 0
    cols = map_headers(rows[0])
    if "title" not in cols and "id" not in cols:
        raise RuntimeError("в таблице нет колонки «Название»/«title» (или «id»)")

    by_id = {str(g["id"]): g for g in games if g.get("id")}
    by_norm = {}
    for g in games:
        for key in (normalize_title(g.get("title", "")), normalize_title(g.get("altTitle", ""))):
            if key and key not in by_norm:
                by_norm[key] = g
    used_ids = set(by_id)

    def cell(row, field):
        i = cols.get(field)
        if i is None or i >= len(row):
            return ""
        return (row[i] or "").strip()

    overrides, new_games, unmatched, n_rows = {}, [], [], 0
    for row in rows[1:]:
        title, id_cell = cell(row, "title"), cell(row, "id")
        if not title and not id_cell:
            continue
        n_rows += 1
        game = by_id.get(id_cell) if id_cell else None
        if game is None and title:
            game = by_norm.get(normalize_title(title))

        patch = {}
        st = normalize_status(cell(row, "status"))
        if st:
            patch["status"] = st
        for flag in FLAGS:
            b = normalize_bool(cell(row, flag))
            if b is not None:
                patch[flag] = b

        if game is None:
            if not title:
                unmatched.append(id_cell)
                continue
            base = slugify(title)
            gid, n = base, 1
            while gid in used_ids:
                n += 1
                gid = f"{base}-{n}"
            used_ids.add(gid)
            try:
                year = int(cell(row, "year") or 0)
            except ValueError:
                year = 0
            game = {
                "id": gid,
                "title": title,
                "genre": cell(row, "genre") or "Игра",
                "platform": cell(row, "platform") or "Steam/Epic",
                "year": year if 1970 <= year <= 2030 else 0,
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
            new_games.append(game)
            by_norm[normalize_title(title)] = game
            by_id[gid] = game

        if patch:
            overrides.setdefault(game["id"], {}).update(patch)
    return overrides, new_games, unmatched, n_rows


def main() -> int:
    parser = argparse.ArgumentParser(description="Снапшот статусов из Google Таблицы → data/overrides.json (+ новые игры → data/games.json)")
    parser.add_argument("--dry-run", action="store_true", help="только показать, не записывать")
    parser.add_argument("--url", help="URL таблицы/CSV (по умолчанию sheetUrl из data/remote.json)")
    args = parser.parse_args()

    url = args.url or ""
    if not url and REMOTE_JSON.exists():
        cfg = json.loads(REMOTE_JSON.read_text(encoding="utf-8"))
        url = cfg.get("sheetUrl") or cfg.get("sheet") or ""
    if not url:
        print("[i] sheetUrl не задан в data/remote.json — нечего синхронизировать")
        return 0

    try:
        csv_text = fetch_csv(url)
    except urllib.error.HTTPError as e:
        print(f"[!] Не удалось получить таблицу: HTTP {e.code} — проверь, что она опубликована как CSV", file=sys.stderr)
        return 0  # не роняем workflow: снапшот просто остаётся прежним
    except Exception as e:
        print(f"[!] Не удалось получить таблицу: {e}", file=sys.stderr)
        return 0

    games = json.loads(DATA_JSON.read_text(encoding="utf-8"))
    try:
        overrides, new_games, unmatched, n_rows = sheet_to_overrides(csv_text, games)
    except Exception as e:
        print(f"[!] Таблица не распознана: {e}", file=sys.stderr)
        return 0

    print(f"[i] Строк в таблице: {n_rows}; статусов/флагов: {len(overrides)}; новых игр: {len(new_games)}; нераспознанных id: {len(unmatched)}")
    for g in new_games:
        print(f"  + {g['title']} ({g.get('platform')}, {g.get('year') or '?'})")
    for u in unmatched[:10]:
        print(f"  ? id не найден: {u}")

    old_overrides = {}
    if OVERRIDES_JSON.exists():
        try:
            old_overrides = json.loads(OVERRIDES_JSON.read_text(encoding="utf-8")) or {}
        except json.JSONDecodeError:
            old_overrides = {}

    changed_ids = sorted(k for k in set(old_overrides) | set(overrides) if old_overrides.get(k) != overrides.get(k))
    print(f"[i] Изменившихся записей в overrides.json: {len(changed_ids)}")

    if args.dry_run:
        print("[i] Dry run — файлы не изменены")
        return 0

    if changed_ids:
        OVERRIDES_JSON.write_text(json.dumps(overrides, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print(f"[✓] Записан {OVERRIDES_JSON} ({len(overrides)} записей)")
    else:
        print("[i] overrides.json актуален")

    if new_games:
        games.extend(new_games)
        DATA_JSON.write_text(json.dumps(games, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[✓] Записан {DATA_JSON} ({len(games)} игр всего)")
        try:
            import importlib.util

            spec = importlib.util.spec_from_file_location("build_index", str(ROOT / "scripts" / "build_index.py"))
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            mod.build()
        except Exception as e:
            print(f"[!] Не удалось пересобрать data.js: {e}", file=sys.stderr)

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path and (changed_ids or new_games):
        by_id = {g["id"]: g for g in games}
        with open(summary_path, "a", encoding="utf-8") as f:
            if changed_ids:
                f.write(f"### 📊 Статусы из таблицы — изменений: {len(changed_ids)}\n")
                for k in changed_ids[:50]:
                    f.write(f"- {by_id.get(k, {}).get('title', k)}: `{json.dumps(old_overrides.get(k), ensure_ascii=False)}` → `{json.dumps(overrides.get(k), ensure_ascii=False)}`\n")
            if new_games:
                f.write(f"### 🎮 Новые игры из таблицы ({len(new_games)})\n")
                for g in new_games:
                    f.write(f"- {g['title']}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
