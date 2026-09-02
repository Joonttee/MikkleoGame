/**
 * LocalStorage handling with in-memory cache + удалённые статусы (Google Таблица).
 *
 * Слои статуса/флагов игры (сверху вниз, первый найденный побеждает):
 *   1. локальные правки этого браузера (localStorage) — предпросмотр админа;
 *   2. удалённые: Google Таблица (sheetUrl) → произвольный JSON (overridesUrl) →
 *      снапшот ./data/overrides.json (пишется скриптом scripts/sync_sheet.py и
 *      используется, только если живые источники недоступны);
 *   3. дефолт из data/games.json.
 *
 * Таблицу могут править только люди, которым владелец выдал доступ «Редактор» —
 * так статусы выставляют конкретные люди, а не все, кто нашёл ссылку.
 */
import { STORAGE_KEYS } from './config.js';
import { hashPin } from './utils.js';
import { fetchSheetCsv, sheetToOverrides, toEditUrl } from './sheet.js';

let _overridesCache = null;
let _overridesRaw = null;

// Remote state
let _remoteCfg = {};
let _remoteOverrides = null;      // итоговые удалённые оверрайды { [id]: {status, isHidden, ...} }
let _sheetCsv = null;             // сырой CSV таблицы (до матчинга с каталогом)
let _jsonOverrides = null;        // оверрайды из overridesUrl (legacy/произвольный JSON)
let _snapshotOverrides = null;    // ./data/overrides.json
let _remoteLoaded = false;
let _remoteInfo = { source: 'none', sheetOk: false, sheetUrl: '', editUrl: '', rows: 0, statuses: 0, newGames: 0, unmatched: [], loadedAt: 0, error: '' };

export function loadOverrides() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.OVERRIDES);
    if (raw === _overridesRaw && _overridesCache) return _overridesCache;
    const parsed = JSON.parse(raw || '{}');
    _overridesCache = parsed;
    _overridesRaw = raw;
    return parsed;
  } catch {
    return {};
  }
}

export function saveOverrides(map) {
  try {
    const raw = JSON.stringify(map);
    localStorage.setItem(STORAGE_KEYS.OVERRIDES, raw);
    _overridesCache = map;
    _overridesRaw = raw;
  } catch {}
}

export function clearOverridesCache() {
  _overridesCache = null;
  _overridesRaw = null;
}

export function isAdmin() {
  try {
    return sessionStorage.getItem(STORAGE_KEYS.ADMIN_SESSION) === '1';
  } catch {
    return false;
  }
}

export function setAdmin(on) {
  try {
    if (on) sessionStorage.setItem(STORAGE_KEYS.ADMIN_SESSION, '1');
    else sessionStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION);
  } catch {}
}

// ---------------------------------------------------------------------------
// Remote: конфиг + загрузка источников (без каталога — можно грузить параллельно)
// ---------------------------------------------------------------------------

/** URL таблицы: ручной (localStorage, для теста своей таблицы) > data/remote.json */
export function getSheetUrl() {
  try {
    const ls = localStorage.getItem(STORAGE_KEYS.SHEET_URL);
    if (ls) return ls;
  } catch {}
  return _remoteCfg.sheetUrl || _remoteCfg.sheet || '';
}

/** Ссылка «открыть таблицу в редакторе» для кнопки в админке */
export function getSheetEditUrl() {
  if (_remoteCfg.sheetEditUrl) return _remoteCfg.sheetEditUrl;
  return toEditUrl(getSheetUrl());
}

function unwrapOverridesJson(json) {
  if (!json || typeof json !== 'object') return {};
  if (json.overrides && typeof json.overrides === 'object') return json.overrides;
  if (json.record && typeof json.record === 'object') return json.record;
  return json;
}

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Загружает data/remote.json и все источники статусов параллельно с каталогом.
 * Матчинг с играми делается позже в applyRemote(games), когда каталог уже есть.
 */
export async function loadRemoteOverrides() {
  if (_remoteLoaded) return;
  const cfg = await fetchJsonSafe('./data/remote.json');
  _remoteCfg = cfg && typeof cfg === 'object' ? cfg : {};

  const sheetUrl = getSheetUrl();
  const overridesUrl = _remoteCfg.overridesUrl || '';

  const [csv, jsonRemote, snapshot] = await Promise.all([
    sheetUrl ? fetchSheetCsv(sheetUrl) : Promise.resolve(null),
    overridesUrl ? fetchJsonSafe(overridesUrl) : Promise.resolve(null),
    fetchJsonSafe('./data/overrides.json')
  ]);

  _sheetCsv = csv;
  _jsonOverrides = jsonRemote ? unwrapOverridesJson(jsonRemote) : null;
  _snapshotOverrides = snapshot ? unwrapOverridesJson(snapshot) : {};
  _remoteInfo.sheetUrl = sheetUrl;
  _remoteInfo.editUrl = getSheetEditUrl();
  _remoteInfo.sheetOk = csv !== null;
  if (sheetUrl && csv === null) {
    _remoteInfo.error = 'Не удалось загрузить таблицу (не опубликована / нет доступа / сеть). Используется последний снапшот data/overrides.json.';
  }
  _remoteLoaded = true;
}

/**
 * Сопоставляет загруженные источники с каталогом. Возвращает НОВЫЕ игры, которых
 * нет в каталоге (строки таблицы с неизвестным названием) — app.js домерживает их.
 * Можно вызывать повторно (после refreshRemote) — пересчитывает всё заново.
 */
export function applyRemote(games) {
  let merged = {};
  let source = 'none';
  let newGames = [];

  if (_jsonOverrides && Object.keys(_jsonOverrides).length) {
    merged = { ...merged, ..._jsonOverrides };
    source = 'json';
  }
  if (_sheetCsv !== null) {
    const r = sheetToOverrides(_sheetCsv, games);
    for (const [id, patch] of Object.entries(r.overrides)) {
      merged[id] = { ...(merged[id] || {}), ...patch };
    }
    newGames = r.newGames;
    _remoteInfo.rows = r.rows;
    _remoteInfo.statuses = Object.keys(r.overrides).length;
    _remoteInfo.newGames = r.newGames.length;
    _remoteInfo.unmatched = r.unmatched;
    source = 'sheet';
  }
  if (source === 'none' && _snapshotOverrides && Object.keys(_snapshotOverrides).length) {
    merged = { ..._snapshotOverrides };
    source = 'snapshot';
  }

  _remoteOverrides = merged;
  _remoteInfo.source = source;
  _remoteInfo.loadedAt = Date.now();
  return newGames;
}

/** Перечитать таблицу без перезагрузки страницы (кнопка «🔄 Обновить» в админке) */
export async function refreshRemote(games) {
  const sheetUrl = getSheetUrl();
  _remoteInfo.sheetUrl = sheetUrl;
  _remoteInfo.editUrl = getSheetEditUrl();
  _remoteInfo.error = '';
  if (!sheetUrl) {
    _sheetCsv = null;
    _remoteInfo.sheetOk = false;
    return applyRemote(games);
  }
  const csv = await fetchSheetCsv(sheetUrl);
  if (csv === null) {
    // Оставляем последнюю удачно загруженную версию таблицы (если была), чтобы
    // временный сбой сети не обнулял статусы у админа на экране.
    _remoteInfo.sheetOk = false;
    _remoteInfo.error = 'Не удалось загрузить таблицу — проверь, что она опубликована как CSV (Файл → Поделиться → Опубликовать в интернете).'
      + (_sheetCsv !== null ? ' Показаны данные предыдущей загрузки.' : '');
    return applyRemote(games);
  }
  _sheetCsv = csv;
  _remoteInfo.sheetOk = true;
  return applyRemote(games);
}

export function getRemoteOverrides() {
  return _remoteOverrides || {};
}

/** Диагностика для админки: откуда взяты статусы, сколько строк и т.п. */
export function getRemoteInfo() {
  return { ..._remoteInfo, unmatched: [...(_remoteInfo.unmatched || [])] };
}

// ---------------------------------------------------------------------------
// Эффективные значения
// ---------------------------------------------------------------------------

export function getEffectiveStatus(game) {
  // Local (browser) has highest priority — for streamer preview
  const local = loadOverrides();
  if (local[game.id] && Object.prototype.hasOwnProperty.call(local[game.id], 'status')) {
    return local[game.id].status;
  }
  // Then remote overrides (таблица / JSON / снапшот) — то, что видят зрители
  const remote = _remoteOverrides || {};
  if (remote[game.id] && Object.prototype.hasOwnProperty.call(remote[game.id], 'status')) {
    return remote[game.id].status;
  }
  return game.status || 'none';
}

export function getEffectiveFlag(game, flag) {
  const local = loadOverrides();
  if (local[game.id] && Object.prototype.hasOwnProperty.call(local[game.id], flag)) {
    return !!local[game.id][flag];
  }
  return getBaseFlag(game, flag);
}

/** Значение флага без учёта локального слоя (remote -> дефолт каталога) */
export function getBaseFlag(game, flag) {
  const remote = _remoteOverrides || {};
  if (remote[game.id] && Object.prototype.hasOwnProperty.call(remote[game.id], flag)) {
    return !!remote[game.id][flag];
  }
  return !!game[flag];
}

/** Статус без учёта локального слоя (remote -> дефолт) — для сравнения в админке */
export function getBaseStatus(game) {
  const remote = _remoteOverrides || {};
  if (remote[game.id] && Object.prototype.hasOwnProperty.call(remote[game.id], 'status')) {
    return remote[game.id].status;
  }
  return game.status || 'none';
}

// PIN handling
export function getStoredPinHash() {
  try {
    return localStorage.getItem(STORAGE_KEYS.ADMIN_PIN);
  } catch {
    return null;
  }
}

export function setStoredPinHash(h) {
  try {
    localStorage.setItem(STORAGE_KEYS.ADMIN_PIN, h);
  } catch {}
}

export function removeStoredPin() {
  try {
    localStorage.removeItem(STORAGE_KEYS.ADMIN_PIN);
  } catch {}
}

export function validateAndHashPin(pin) {
  if (!/^\d{4,6}$/.test(pin)) return null;
  return hashPin(pin);
}
