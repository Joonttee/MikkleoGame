/**
 * Admin panel — PIN-protected local overrides + связь с Google Таблицей статусов.
 *
 * Локальные правки (localStorage) — это ЧЕРНОВИК/предпросмотр только в этом браузере.
 * Чтобы статусы увидели все зрители, их нужно записать в Google Таблицу, доступ к
 * которой владелец выдал конкретным людям (см. STREAMER_NO_REPO.md). Кнопка
 * «📋 Скопировать для таблицы» отдаёт черновик в CSV — вставляется в таблицу одним Ctrl+V.
 */
import { STORAGE_KEYS, STATUS_MAP } from './config.js';
import { esc, copyText } from './utils.js';
import {
  loadOverrides, saveOverrides, isAdmin, setAdmin,
  getEffectiveStatus, getEffectiveFlag, getBaseFlag, getBaseStatus,
  getStoredPinHash, setStoredPinHash, removeStoredPin,
  validateAndHashPin, clearOverridesCache,
  getSheetUrl, getSheetEditUrl, getRemoteInfo, getRemoteOverrides
} from './storage.js';
import { overridesToCsvRows } from './sheet.js';
import { expandGenreQuery } from './genres.js';

function renderPrompt() {
  const hasPin = !!getStoredPinHash();
  return `
    <div class="admin-prompt">
      <div style="font-size: 36px;">🔐</div>
      <div style="font-weight:800; font-size:18px;">${hasPin ? 'Введите PIN-код' : 'Задайте новый PIN-код'}</div>
      <p>${hasPin ? 'PIN хранится локально в этом браузере. 4–6 цифр.' : 'Придумайте 4–6 цифр. Этот PIN будет запрашиваться при открытии админки.'}</p>
      <input id="adminPinInput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="••••" autocomplete="off">
      <div class="err" id="adminPinErr"></div>
      <button class="btn-action" id="adminPinSubmit" style="height:42px; padding:0 22px; font-size:13px; background:var(--accent); color:#04101A; border-color:var(--accent);">
        ${hasPin ? 'Войти' : 'Задать PIN и войти'}
      </button>
      ${hasPin ? '<button class="btn-action" id="adminForgetPin" style="height:36px; padding:0 14px; font-size:12px; background:transparent; color:var(--muted); border-color:transparent;">Забыли PIN? Сбросить</button>' : ''}
    </div>
  `;
}

/**
 * Локальные правки, которые ОТЛИЧАЮТСЯ от того, что сейчас в таблице/дефолте —
 * именно их нужно перенести в таблицу, остальные уже «опубликованы».
 */
function pendingOverrides(games) {
  const local = loadOverrides();
  const byId = new Map(games.map(g => [g.id, g]));
  const pending = {};
  for (const [id, o] of Object.entries(local)) {
    const g = byId.get(id);
    if (!g) continue;
    const diff = {};
    if (Object.prototype.hasOwnProperty.call(o, 'status') && o.status !== getBaseStatus(g)) diff.status = o.status;
    for (const flag of ['isHidden', 'isGacha', 'isMultiplayer', 'isCoop']) {
      if (Object.prototype.hasOwnProperty.call(o, flag) && !!o[flag] !== getBaseFlag(g, flag)) diff[flag] = !!o[flag];
    }
    if (Object.keys(diff).length) pending[id] = diff;
  }
  return pending;
}

function renderSheetBlock(games) {
  const info = getRemoteInfo();
  const sheetUrl = getSheetUrl();
  const editUrl = getSheetEditUrl();
  const pending = pendingOverrides(games);
  const pendingCount = Object.keys(pending).length;
  const remoteCount = Object.keys(getRemoteOverrides()).length;

  let stateLine;
  if (!sheetUrl) {
    stateLine = '⚠️ Таблица не подключена — статусы зрители видят только из <b>data/overrides.json</b>. Владелец: пропиши <code>sheetUrl</code> в <code>data/remote.json</code> (инструкция в STREAMER_NO_REPO.md).';
  } else if (info.source === 'sheet' && info.sheetOk) {
    const when = info.loadedAt ? new Date(info.loadedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    stateLine = `✅ Таблица загружена ${when ? 'в ' + when : ''}: строк <b>${info.rows}</b>, статусов/флагов применено к <b>${info.statuses}</b> играм` +
      (info.newGames ? `, новых игр из таблицы: <b>${info.newGames}</b>` : '') +
      (info.unmatched.length ? `, не распознано id: <b>${info.unmatched.length}</b>` : '') + '.';
  } else {
    stateLine = `⚠️ ${esc(info.error || 'Таблица недоступна')} ${info.source === 'snapshot' ? '(показан снапшот <b>data/overrides.json</b>, записей: <b>' + remoteCount + '</b>)' : ''}`;
  }

  return `
    <div class="admin-meta-info" style="margin-bottom:12px; display:flex; flex-direction:column; gap:10px;">
      <div><b>Как это работает:</b> статусы для зрителей живут в <b>Google Таблице</b>. Править её могут только те, кому владелец выдал доступ «Редактор» (по e-mail). Здесь в админке ты готовишь черновик (виден только тебе), затем переносишь его в таблицу — через ~5 минут увидят все.</div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        ${editUrl ? `<a class="btn-action" href="${esc(editUrl)}" target="_blank" rel="noopener" style="height:36px; background:rgba(124,255,178,.15); color:var(--accent2); border-color:rgba(124,255,178,.3);">📊 Открыть таблицу</a>` : ''}
        <button class="btn-action" id="copySheetRowsBtn" style="height:36px;" ${pendingCount ? '' : 'disabled title="Нет правок, отличающихся от таблицы"'}>📋 Скопировать для таблицы${pendingCount ? ' (' + pendingCount + ')' : ''}</button>
        <button class="btn-action" id="reloadSheetBtn" style="height:36px;">🔄 Обновить из таблицы</button>
        <button class="btn-action" id="toggleSheetUrlBtn" style="height:36px; background:transparent; color:var(--muted);">⚙ URL</button>
      </div>
      <div id="sheetUrlRow" style="display:none; gap:8px; flex-wrap:wrap; align-items:center;">
        <span style="font-size:11px; min-width:70px;">Таблица:</span>
        <input id="sheetUrlInput" type="text" value="${esc(sheetUrl)}" placeholder="https://docs.google.com/spreadsheets/d/e/…/pub?output=csv" style="flex:1; min-width:180px; height:36px; padding:0 12px; border-radius:10px; background:var(--card); border:1px solid var(--border); color:var(--text); font-size:12px;">
        <button class="btn-action" id="saveSheetUrlBtn" style="height:36px;">💾</button>
        <span style="font-size:11px; color:var(--muted); flex-basis:100%;">Ручной URL хранится только в этом браузере (для теста своей копии таблицы). Пусто — берётся из <code>data/remote.json</code>.</span>
      </div>
      <div style="font-size:11px; color:var(--muted); line-height:1.45;">${stateLine}</div>
      ${pendingCount ? `<div style="font-size:11px; color:var(--accent3); line-height:1.45;">✏️ Черновик: <b>${pendingCount}</b> ${pendingCount === 1 ? 'игра отличается' : 'игр отличаются'} от таблицы — строки с рамкой ниже. Нажми «📋 Скопировать для таблицы» и вставь в таблицу (Ctrl+V) — колонки: Название · Статус · Скрыть · Гача · MP · Coop · id.</div>` : ''}
    </div>
  `;
}

function renderList(games) {
  const overrides = loadOverrides();
  const totalOverrides = Object.keys(overrides).length;
  const hiddenCount = games.filter(g => getEffectiveFlag(g, 'isHidden')).length;
  const remote = getRemoteOverrides();

  const html = games.map(g => {
    const eff = getEffectiveStatus(g);
    const gachaOn = getEffectiveFlag(g, 'isGacha');
    const mpOn = getEffectiveFlag(g, 'isMultiplayer');
    const coopOn = getEffectiveFlag(g, 'isCoop');
    const hiddenOn = getEffectiveFlag(g, 'isHidden');
    const isOverridden = !!overrides[g.id];
    const statusIsOverridden = isOverridden && overrides[g.id].status !== undefined;
    const inSheet = !!remote[g.id];
    const sheetStatus = inSheet && remote[g.id].status ? (STATUS_MAP[remote[g.id].status]?.emoji || '') : '';
    const fromSheet = g._fromSheet ? ' · 📊 добавлена из таблицы' : '';
    return `
      <div class="admin-row ${isOverridden ? 'has-override' : ''} ${hiddenOn ? 'admin-row-hidden' : ''}" data-id="${esc(g.id)}" data-title="${esc((g.title || '').toLowerCase())}" data-genre="${esc((g.genre || '').toLowerCase())}">
        <img class="admin-cover" src="${esc(g.image || '')}" alt="" onerror="this.style.visibility='hidden'">
        <div>
          <div class="admin-title">${esc(g.title || 'Без названия')}</div>
          <div style="font-size:11px; color:var(--muted); margin-top:2px;">${esc(g.genre || '')} · ${g.year || ''}${hiddenOn ? ' · 🙈 скрыта от зрителей' : ''}${inSheet ? ' · 📊 в таблице' + (sheetStatus ? ' ' + sheetStatus : '') : ''}${fromSheet}</div>
        </div>
        <div class="admin-controls">
          <button class="admin-flag hide ${hiddenOn ? 'on' : ''}" data-flag="isHidden" title="Скрыть от зрителей">🙈</button>
          <button class="admin-flag ${gachaOn ? 'on' : ''}" data-flag="isGacha" title="Гача">💫</button>
          <button class="admin-flag mp ${mpOn ? 'on' : ''}" data-flag="isMultiplayer" title="Мультиплеер">🕹️</button>
          <button class="admin-flag coop ${coopOn ? 'on' : ''}" data-flag="isCoop" title="Кооператив">🤝</button>
          <select class="admin-status">
            <option value="__default__" ${!statusIsOverridden ? 'selected' : ''}>— как в таблице —</option>
            <option value="in_progress" ${eff === 'in_progress' && statusIsOverridden ? 'selected' : ''}>⏳ В процессе</option>
            <option value="completed" ${eff === 'completed' && statusIsOverridden ? 'selected' : ''}>✅ Пройдено</option>
            <option value="planned" ${eff === 'planned' && statusIsOverridden ? 'selected' : ''}>📌 В планах</option>
            <option value="dropped" ${eff === 'dropped' && statusIsOverridden ? 'selected' : ''}>❌ Брошено</option>
            <option value="on_hold" ${eff === 'on_hold' && statusIsOverridden ? 'selected' : ''}>⏸️ Приостановлено</option>
            <option value="none" ${eff === 'none' && statusIsOverridden ? 'selected' : ''}>🆕 Не начато</option>
          </select>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="admin-toolbar">
      <input id="adminSearch" type="text" placeholder="🔍 Поиск по названию или жанру..." autocomplete="off">
      <label style="display:flex; align-items:center; gap:6px; font-size:12px; color:var(--muted); cursor:pointer; white-space:nowrap;">
        <input type="checkbox" id="adminOnlyPending"> только черновик
      </label>
      <button class="btn-action" id="adminLogoutBtn" style="height:36px; padding:0 14px; font-size:12px; background:transparent; color:var(--muted);">🚪 Выйти</button>
    </div>

    ${renderSheetBlock(games)}

    <div class="admin-list" id="adminList">${html}</div>
    <div class="admin-meta-info">
      Локальных правок (черновик): <b>${totalOverrides}</b> · Скрыто от зрителей: <b>${hiddenCount}</b>.
      Черновик хранится только в этом браузере — зрители увидят изменения после переноса в таблицу.
      «💾 Скачать JSON» — резервная копия черновика / перенос на другое устройство.
    </div>
  `;
}

export function createAdminPanel({ games, onDataChanged, onReloadRemote, showToast }) {
  const backEl = document.getElementById('adminBack');
  const contentEl = document.getElementById('adminContent');

  function applyAdminVisibility() {
    if (isAdmin()) document.body.classList.add('is-admin');
    else document.body.classList.remove('is-admin');
  }

  function open() {
    backEl.classList.add('open');
    document.body.style.overflow = 'hidden';
    render();
  }

  function close() {
    backEl.classList.remove('open');
    document.body.style.overflow = '';
  }

  function tryLogin() {
    const input = document.getElementById('adminPinInput');
    const err = document.getElementById('adminPinErr');
    const pin = (input?.value || '').trim();
    const hashed = validateAndHashPin(pin);
    if (!hashed) {
      err.textContent = 'PIN должен быть 4–6 цифр';
      return;
    }
    const stored = getStoredPinHash();
    if (stored) {
      if (stored === hashed) {
        setAdmin(true);
        applyAdminVisibility();
        render();
      } else {
        err.textContent = 'Неверный PIN';
        input.value = '';
        input.focus();
      }
    } else {
      setStoredPinHash(hashed);
      setAdmin(true);
      applyAdminVisibility();
      render();
    }
  }

  function forgetPin() {
    if (!confirm('Сбросить PIN? Локальные правки статусов останутся.')) return;
    removeStoredPin();
    setAdmin(false);
    applyAdminVisibility();
    render();
  }

  function logout() {
    setAdmin(false);
    applyAdminVisibility();
    close();
  }

  function exportOverrides() {
    const data = loadOverrides();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mikkleo-overrides.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Файл сохранён в загрузках');
  }

  function confirmReset() {
    if (!confirm('Удалить ВСЕ локальные правки (черновик)? Таблицу это не трогает.')) return;
    try {
      localStorage.removeItem(STORAGE_KEYS.OVERRIDES);
      clearOverridesCache();
    } catch {}
    onDataChanged();
    render();
    showToast('Локальные правки сброшены');
  }

  async function copyForSheet() {
    const pending = pendingOverrides(games);
    if (!Object.keys(pending).length) {
      showToast('Нет правок, отличающихся от таблицы');
      return;
    }
    // Для вставки в Google Таблицу удобнее TSV: Ctrl+V раскладывает по колонкам без диалогов
    const csv = overridesToCsvRows(pending, games);
    const tsv = csv.split('\n').slice(1) // без заголовка — в таблице он уже есть
      .map(line => {
        // простой CSV→TSV: значения без запятых внутри (названия с запятыми были в кавычках)
        const cells = [];
        let cur = '', inQ = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (inQ) {
            if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
            else cur += ch;
          } else if (ch === '"') inQ = true;
          else if (ch === ',') { cells.push(cur); cur = ''; }
          else cur += ch;
        }
        cells.push(cur);
        return cells.join('\t');
      }).join('\n');
    const ok = await copyText(tsv);
    const n = Object.keys(pending).length;
    showToast(ok
      ? `Скопировано ${n} строк — вставь в таблицу (Ctrl+V) в первую пустую строку`
      : 'Не удалось скопировать — скачай JSON через 💾');
  }

  function applyListFilter() {
    const search = document.getElementById('adminSearch');
    const onlyPending = document.getElementById('adminOnlyPending')?.checked;
    const q = (search?.value || '').toLowerCase().trim();
    const genreTerms = q ? expandGenreQuery(q) : [];
    const pending = onlyPending ? pendingOverrides(games) : null;
    contentEl.querySelectorAll('.admin-row').forEach(r => {
      const genre = r.dataset.genre || '';
      const hitText = !q
        || r.dataset.title.includes(q)
        || genre.includes(q)
        || genreTerms.some(t => genre.includes(t));
      const hitPending = !pending || !!pending[r.dataset.id];
      r.style.display = hitText && hitPending ? '' : 'none';
    });
  }

  function render() {
    if (!contentEl) return;
    if (!isAdmin()) {
      contentEl.innerHTML = renderPrompt();
      const input = document.getElementById('adminPinInput');
      const submit = document.getElementById('adminPinSubmit');
      const forget = document.getElementById('adminForgetPin');
      if (input) {
        input.focus();
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryLogin(); });
      }
      if (submit) submit.addEventListener('click', tryLogin);
      if (forget) forget.addEventListener('click', forgetPin);
      return;
    }

    // сохраняем поисковый запрос между перерисовками
    const prevQuery = document.getElementById('adminSearch')?.value || '';
    const prevOnlyPending = !!document.getElementById('adminOnlyPending')?.checked;
    contentEl.innerHTML = renderList(games);

    // Search filter — O(n) hide/show, not re-render. Ищет и по названию,
    // и по жанру (с алиасами: «шутер» найдёт строки с жанром Shooter).
    const search = document.getElementById('adminSearch');
    const onlyPendingEl = document.getElementById('adminOnlyPending');
    if (search) {
      search.value = prevQuery;
      search.addEventListener('input', applyListFilter);
    }
    if (onlyPendingEl) {
      onlyPendingEl.checked = prevOnlyPending;
      onlyPendingEl.addEventListener('change', applyListFilter);
    }
    if (prevQuery || prevOnlyPending) applyListFilter();

    document.getElementById('adminLogoutBtn')?.addEventListener('click', logout);

    // --- Google Таблица ---
    document.getElementById('copySheetRowsBtn')?.addEventListener('click', copyForSheet);

    document.getElementById('reloadSheetBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '⏳ Обновляю…';
      try {
        if (onReloadRemote) await onReloadRemote();
        const info = getRemoteInfo();
        showToast(info.source === 'sheet' && info.sheetOk
          ? `Таблица обновлена: ${info.statuses} игр со статусами`
          : (info.error || 'Таблица недоступна'));
      } finally {
        render();
      }
    });

    const urlRow = document.getElementById('sheetUrlRow');
    document.getElementById('toggleSheetUrlBtn')?.addEventListener('click', () => {
      if (!urlRow) return;
      urlRow.style.display = urlRow.style.display === 'none' ? 'flex' : 'none';
    });
    const sheetInput = document.getElementById('sheetUrlInput');
    document.getElementById('saveSheetUrlBtn')?.addEventListener('click', async () => {
      const url = (sheetInput?.value || '').trim();
      try {
        if (url) localStorage.setItem(STORAGE_KEYS.SHEET_URL, url);
        else localStorage.removeItem(STORAGE_KEYS.SHEET_URL);
      } catch {}
      showToast(url ? 'URL таблицы сохранён в этом браузере' : 'Ручной URL очищен — используется data/remote.json');
      if (onReloadRemote) await onReloadRemote();
      render();
    });

    // Delegated handlers for performance
    contentEl.querySelectorAll('.admin-row').forEach(row => {
      const id = row.dataset.id;
      const statusSel = row.querySelector('.admin-status');
      if (statusSel) {
        statusSel.addEventListener('change', () => {
          const v = statusSel.value;
          const overrides = loadOverrides();
          if (!overrides[id]) overrides[id] = {};
          if (v === '__default__') delete overrides[id].status;
          else overrides[id].status = v;
          // cleanup empty object
          if (Object.keys(overrides[id]).length === 0) delete overrides[id];
          saveOverrides(overrides);
          onDataChanged();
          // lightweight UI update: mark row
          if (overrides[id]) row.classList.add('has-override');
          else row.classList.remove('has-override');
          updatePendingBadge();
        });
      }
      row.querySelectorAll('.admin-flag').forEach(btn => {
        btn.addEventListener('click', () => {
          const flag = btn.dataset.flag;
          const gameObj = games.find(g => g.id === id);
          if (!gameObj) return;
          const overrides = loadOverrides();
          if (!overrides[id]) overrides[id] = {};
          const current = getEffectiveFlag(gameObj, flag);
          const base = getBaseFlag(gameObj, flag); // таблица -> дефолт каталога
          const target = !current;
          // Локальный оверрайд нужен только если его значение отличается от базового
          // (иначе он бессмысленный). Так можно и СНЯТЬ флаг из таблицы (local=false при
          // remote=true), и удалить свой ранее выставленный локальный флаг.
          if (target === base) delete overrides[id][flag];
          else overrides[id][flag] = target;
          if (Object.keys(overrides[id]).length === 0) delete overrides[id];
          saveOverrides(overrides);
          // toggle button UI immediately
          const newVal = getEffectiveFlag(gameObj, flag);
          btn.classList.toggle('on', newVal);
          if (flag === 'isHidden') row.classList.toggle('admin-row-hidden', newVal);
          if (overrides[id]) row.classList.add('has-override');
          else row.classList.remove('has-override');
          onDataChanged();
          updatePendingBadge();
        });
      });
    });
  }

  /** Обновляет счётчик на кнопке «Скопировать для таблицы» без полной перерисовки списка */
  function updatePendingBadge() {
    const btn = document.getElementById('copySheetRowsBtn');
    if (!btn) return;
    const n = Object.keys(pendingOverrides(games)).length;
    btn.disabled = !n;
    btn.textContent = '📋 Скопировать для таблицы' + (n ? ` (${n})` : '');
  }

  // Attach global events (only once)
  backEl?.addEventListener('click', (e) => {
    if (e.target.id === 'adminBack') close();
  });

  // Expose methods globally for toolbar buttons that were inline before
  window.openAdminPanel = open;
  window.closeAdminPanel = close;
  window.exportOverrides = exportOverrides;
  window.confirmReset = confirmReset;
  window.adminLogout = logout;
  window.tryAdminLogin = tryLogin;
  window.forgetPin = forgetPin;

  return { open, close, render, applyAdminVisibility, exportOverrides, confirmReset };
}
