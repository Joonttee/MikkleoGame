/**
 * Google Sheets как источник статусов (для стримера/модеров без доступа к репе).
 *
 * Схема:
 *   Владелец создаёт Google Таблицу, даёт доступ «Редактор» конкретным людям по e-mail,
 *   публикует её «Файл → Поделиться → Опубликовать в интернете» как CSV и кладёт ссылку
 *   в data/remote.json -> sheetUrl. Сайт при загрузке читает CSV (публикация Google
 *   отдаёт CORS-заголовки, читать можно прямо из браузера) и превращает строки в overrides
 *   того же формата, что и раньше: { [gameId]: { status, isHidden, isGacha, ... } }.
 *
 *   Писать в таблицу могут ТОЛЬКО люди из списка редакторов — это и есть «выставлять
 *   статусы определённым людям, не всем». Зрители видят изменения через ~5 минут
 *   (столько Google переиздаёт опубликованную таблицу).
 *
 * Колонки (порядок не важен, заголовки регистронезависимые, RU/EN):
 *   title | название | игра | game          — обязательна; матчится с каталогом по
 *                                             нормализованному названию (или по id)
 *   id                                      — опционально, точный id из data/games.json
 *   status | статус                         — Пройдено / В процессе / В планах / Брошено /
 *                                             Приостановлено / Не начато (или completed,
 *                                             in_progress, planned, dropped, on_hold, none)
 *   hidden | скрыть                         — да/yes/1/✓ → игра скрыта от зрителей
 *   gacha | гача, mp | мультиплеер, coop | кооп — флаги вкладок (да/нет; пусто = не трогать)
 *   platform | платформа, year | год, genre | жанр — только для НОВЫХ игр, которых нет в каталоге
 *   Любые другие колонки (комментарий, кто менял, дата) игнорируются.
 *
 * Строки с названием, которого нет в каталоге, становятся новыми играми (без обложки —
 * покажутся инициалы, обложку потом добавит владелец через covers/ + sync_covers.py).
 */
import { normTitle, uniqueSlug } from './utils.js';

// --------------------------------------------------------------------------
// CSV
// --------------------------------------------------------------------------

/**
 * RFC-4180-совместимый парсер: кавычки, экранированные кавычки (""), запятые и
 * переводы строк внутри значений, CRLF. Возвращает массив строк-массивов.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(text || '').replace(/^\uFEFF/, ''); // BOM

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  // выкидываем полностью пустые строки
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

// --------------------------------------------------------------------------
// Нормализация значений
// --------------------------------------------------------------------------

const HEADER_ALIASES = {
  title:    ['title', 'название', 'игра', 'game', 'name', 'имя'],
  id:       ['id', 'ид'],
  status:   ['status', 'статус', 'прогресс', 'progress', 'прохождение'],
  isHidden: ['hidden', 'скрыть', 'скрыта', 'скрыто', 'hide', 'ishidden', 'спрятать'],
  isGacha:  ['gacha', 'гача', 'isgacha'],
  isMultiplayer: ['mp', 'multiplayer', 'мультиплеер', 'мп', 'ismultiplayer', 'online'],
  isCoop:   ['coop', 'co-op', 'кооп', 'кооператив', 'iscoop'],
  platform: ['platform', 'платформа'],
  year:     ['year', 'год'],
  genre:    ['genre', 'жанр', 'жанры', 'genres']
};

function normHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/[\s_\-]+/g, ' ');
}

/** Заголовок таблицы → карта {поле: индекс колонки} */
export function mapHeaders(headerRow) {
  const map = {};
  headerRow.forEach((raw, idx) => {
    const h = normHeader(raw).replace(/\s/g, '');
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (map[field] !== undefined) continue;
      if (aliases.some(a => a.replace(/[\s\-]/g, '') === h)) { map[field] = idx; break; }
    }
  });
  return map;
}

/**
 * Статус из произвольной ячейки. Понимает канонические коды, русские/английские
 * подписи, эмодзи из STATUS_MAP и разговорные варианты («пройдена», «дропнул»).
 * Возвращает канонический код или null (пусто/непонятно → не трогать статус).
 */
export function normalizeStatus(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return null;
  const clean = v.replace(/[^0-9a-zа-яё_ ]/g, '').trim(); // убираем эмодзи и пунктуацию
  if (!clean) {
    // чистые эмодзи
    if (v.includes('✅')) return 'completed';
    if (v.includes('⏳')) return 'in_progress';
    if (v.includes('📌')) return 'planned';
    if (v.includes('❌')) return 'dropped';
    if (v.includes('⏸')) return 'on_hold';
    if (v.includes('🆕')) return 'none';
    return null;
  }
  const c = clean.replace(/\s+/g, '_');
  if (['completed', 'complete', 'done', 'finished', 'пройдено', 'пройдена', 'пройден', 'прошел', 'прошёл', 'прошла', 'завершено', 'закончено'].includes(c)) return 'completed';
  if (['in_progress', 'inprogress', 'progress', 'playing', 'в_процессе', 'процесс', 'прохожу', 'играю', 'в_прохождении', 'сейчас'].includes(c)) return 'in_progress';
  if (['planned', 'plan', 'plans', 'backlog', 'wishlist', 'в_планах', 'план', 'планы', 'планирую', 'хочу'].includes(c)) return 'planned';
  if (['dropped', 'drop', 'abandoned', 'брошено', 'брошена', 'дроп', 'дропнул', 'дропнута', 'заброшено', 'бросил'].includes(c)) return 'dropped';
  if (['on_hold', 'onhold', 'hold', 'paused', 'pause', 'приостановлено', 'пауза', 'на_паузе', 'отложено', 'отложена'].includes(c)) return 'on_hold';
  if (['none', 'not_started', 'new', 'не_начато', 'не_начата', 'не_начал', 'сброс', 'default', 'дефолт', 'нет_статуса'].includes(c)) return 'none';
  // частичные совпадения на всякий случай
  if (c.includes('пройд') || c.includes('complet')) return 'completed';
  if (c.includes('процесс') || c.includes('progress')) return 'in_progress';
  if (c.includes('план')) return 'planned';
  if (c.includes('брош') || c.includes('дроп') || c.includes('drop')) return 'dropped';
  if (c.includes('приостан') || c.includes('пауз') || c.includes('hold')) return 'on_hold';
  return null;
}

/** Ячейка-флаг: true / false / null (пусто — не трогать) */
export function normalizeBool(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return null;
  if (['1', 'true', 'yes', 'y', 'да', 'д', '+', '✓', '✔', 'x', 'х', 'on', 'вкл', 'есть'].includes(v)) return true;
  if (['0', 'false', 'no', 'n', 'нет', 'н', '-', '—', 'off', 'выкл'].includes(v)) return false;
  return null;
}

// --------------------------------------------------------------------------
// Таблица → overrides
// --------------------------------------------------------------------------

/**
 * @param {string} csvText — содержимое опубликованного CSV
 * @param {Array} games — текущий каталог (для матчинга по названию/id)
 * @returns {{ overrides: Object, newGames: Array, unmatched: string[], rows: number }}
 */
export function sheetToOverrides(csvText, games) {
  const rows = parseCsv(csvText);
  const result = { overrides: {}, newGames: [], unmatched: [], rows: 0 };
  if (rows.length < 2) return result;

  const cols = mapHeaders(rows[0]);
  if (cols.title === undefined && cols.id === undefined) {
    console.warn('[sheet] в таблице нет колонки «Название»/«title» (или «id») — строки проигнорированы');
    return result;
  }

  const byId = new Map();
  const byNorm = new Map();
  for (const g of games || []) {
    if (g.id) byId.set(String(g.id), g);
    const k = normTitle(g.title);
    if (k && !byNorm.has(k)) byNorm.set(k, g);
    const ak = normTitle(g.altTitle);
    if (ak && !byNorm.has(ak)) byNorm.set(ak, g);
  }
  const usedIds = new Set(byId.keys());

  const cell = (row, field) => (cols[field] === undefined ? '' : String(row[cols[field]] ?? '').trim());

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const title = cell(row, 'title');
    const idCell = cell(row, 'id');
    if (!title && !idCell) continue;
    result.rows++;

    let game = null;
    if (idCell && byId.has(idCell)) game = byId.get(idCell);
    if (!game && title) game = byNorm.get(normTitle(title)) || null;

    const patch = {};
    const st = normalizeStatus(cell(row, 'status'));
    if (st) patch.status = st;
    for (const flag of ['isHidden', 'isGacha', 'isMultiplayer', 'isCoop']) {
      const b = normalizeBool(cell(row, flag));
      if (b !== null) patch[flag] = b;
    }

    if (!game) {
      if (!title) { result.unmatched.push(idCell); continue; }
      // Новая игра, которой нет в каталоге — добавляем «на лету» (как это делал Playnite-поток)
      const id = uniqueSlug(title, usedIds);
      usedIds.add(id);
      const yearNum = parseInt(cell(row, 'year'), 10);
      const ng = {
        id,
        title,
        genre: cell(row, 'genre') || 'Игра',
        platform: cell(row, 'platform') || 'Steam/Epic',
        year: Number.isFinite(yearNum) && yearNum >= 1970 && yearNum <= 2030 ? yearNum : 0,
        rating: 0,
        image: '',
        desc: '',
        createdAt: '',
        altTitle: '',
        status: null,
        isGacha: false,
        isMultiplayer: false,
        isCoop: false,
        _fromSheet: true
      };
      result.newGames.push(ng);
      byNorm.set(normTitle(title), ng);
      byId.set(id, ng);
      game = ng;
    }

    if (Object.keys(patch).length) {
      // Если игра встречается в таблице несколько раз — нижняя строка побеждает по каждому полю
      result.overrides[game.id] = Object.assign(result.overrides[game.id] || {}, patch);
    }
  }
  return result;
}

// --------------------------------------------------------------------------
// URL-хелперы
// --------------------------------------------------------------------------

/**
 * Приводит любую ссылку на Google Таблицу к CSV-виду:
 *  - опубликованная: https://docs.google.com/spreadsheets/d/e/2PACX-…/pub?output=csv  (как есть)
 *  - опубликованная как pubhtml → заменяем на pub?output=csv
 *  - обычная ссылка редактора /spreadsheets/d/<ID>/edit#gid=0 → /export?format=csv&gid=0
 *    (работает, только если таблица открыта «всем, у кого есть ссылка», хотя бы на чтение)
 * Всё, что не похоже на Google Sheets, возвращается без изменений (любой CSV по https).
 */
export function toCsvUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (!/docs\.google\.com\/spreadsheets/i.test(u)) return u;

  // опубликованная в интернет
  const pub = u.match(/^(https:\/\/docs\.google\.com\/spreadsheets\/d\/e\/[^/]+)\/(pub|pubhtml)(\?.*)?$/i);
  if (pub) {
    const params = new URLSearchParams((pub[3] || '').replace(/^\?/, ''));
    params.set('output', 'csv');
    if (!params.has('single')) params.set('single', 'true');
    return `${pub[1]}/pub?${params.toString()}`;
  }
  // ссылка редактора
  const edit = u.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i);
  if (edit) {
    const gidMatch = u.match(/[#?&]gid=(\d+)/);
    const gid = gidMatch ? gidMatch[1] : '0';
    return `https://docs.google.com/spreadsheets/d/${edit[1]}/export?format=csv&gid=${gid}`;
  }
  return u;
}

/** Ссылка «открыть таблицу для редактирования» из любого её URL (для кнопки в админке) */
export function toEditUrl(url) {
  const u = String(url || '').trim();
  const edit = u.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/(?!e\/)([a-zA-Z0-9_-]+)/i);
  if (edit) return `https://docs.google.com/spreadsheets/d/${edit[1]}/edit`;
  return u; // для опубликованной ссылки (…/d/e/…) редактор недоступен — откроется публичный вид
}

/**
 * Загружает CSV таблицы. cache-buster нужен, потому что Google (и браузер) охотно
 * кэшируют опубликованный CSV, а нам нужны свежие статусы при каждой загрузке.
 */
export async function fetchSheetCsv(url, { timeoutMs = 8000 } = {}) {
  const csvUrl = toCsvUrl(url);
  if (!csvUrl) return null;
  const sep = csvUrl.includes('?') ? '&' : '?';
  const bust = `${sep}_ts=${Date.now()}`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(csvUrl + bust, { cache: 'no-store', signal: controller?.signal, redirect: 'follow' });
    if (!res.ok) return null;
    const text = await res.text();
    // Если вместо CSV прилетела страница логина Google — таблица не опубликована
    if (/^\s*<(!doctype|html)/i.test(text)) return null;
    return text;
  } catch {
    return null;
  } finally {
    if (t) clearTimeout(t);
  }
}

/**
 * Превращает overrides (объект как в админке) в CSV, который можно вставить в таблицу
 * или отправить владельцу. Используется кнопкой «📋 Скопировать для таблицы».
 */
export function overridesToCsvRows(overrides, games) {
  const byId = new Map((games || []).map(g => [g.id, g]));
  const labels = { completed: 'Пройдено', in_progress: 'В процессе', planned: 'В планах', dropped: 'Брошено', on_hold: 'Приостановлено', none: 'Не начато' };
  const yn = v => (v === undefined ? '' : v ? 'да' : 'нет');
  const q = s => {
    const str = String(s ?? '');
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [['Название', 'Статус', 'Скрыть', 'Гача', 'MP', 'Coop', 'id'].join(',')];
  for (const [id, o] of Object.entries(overrides || {})) {
    const g = byId.get(id);
    lines.push([
      q(g ? g.title : id),
      q(o.status ? labels[o.status] || o.status : ''),
      yn(o.isHidden), yn(o.isGacha), yn(o.isMultiplayer), yn(o.isCoop),
      q(id)
    ].join(','));
  }
  return lines.join('\n');
}
