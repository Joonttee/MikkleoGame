/**
 * Mikkleo Games — точка входа фронтенда (ESM).
 * Один код для всех стримеров: стример определяется поддоменом (api/catalog.php).
 */
import { UI, GENRE_GROUPS, STORAGE_KEYS } from './config.js';
import { esc, debounce } from './utils.js';
import { loadCatalog, loadMe, loadOwnerGames, saveGame, logout, runSync } from './api.js';
import { initTheme, setTheme } from './theme.js';
import { initTwitchStatus } from './twitch.js';
import { filterGames, sortGames } from './catalog.js';
import { computeGenreGroupCounts } from './genres.js';
import { renderStats, renderGenreBreakdown, renderGrid } from './render.js';
import { initModal, openModal, closeModal, isModalOpen } from './modal.js';

const $ = id => document.getElementById(id);
const state = {
  owner: false,
  streamer: null,
  games: [],        // все игры, которые видит текущий пользователь
  filtered: [],
  tab: 'all',
  genre: 'all',
  era: 'all',
  query: '',
  sort: 'title-asc',
  view: 'grid',
  visible: UI.DEFAULT_VISIBLE
};

function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), UI.TOAST_DURATION);
}

// ---------- брендинг стримера ----------
function applyBranding(streamer, me) {
  document.title = `${streamer.name} — коллекция игр`;
  document.querySelector('meta[name="description"]')?.setAttribute('content', `Каталог стримов, прохождений и игровых проектов ${streamer.name}.`);
  $('pageTitle').textContent = `Коллекция игр ${streamer.name}`;
  $('pageSubtitle').textContent = `Каталог стримов, прохождений и игровых проектов ${streamer.name}`;
  $('streamerName').textContent = streamer.name;
  $('logoText').textContent = streamer.name.toUpperCase();
  $('logoMark').textContent = streamer.name.slice(0, 1).toUpperCase();
  if (streamer.avatar) {
    const av = $('streamerAvatar');
    av.src = streamer.avatar;
    av.alt = streamer.name;
  }
  if (streamer.hero) {
    const hero = $('heroImg');
    hero.src = streamer.hero;
    hero.alt = `${streamer.name} — баннер`;
  }
  const social = $('socialGrid');
  social.innerHTML = (streamer.socials || []).map(s => `
    <a ${s.key === 'twitch' ? 'id="socialTwitchLink"' : ''} href="${esc(s.url)}" target="_blank" rel="noopener" class="social-link social-${esc(s.key)}">
      ${s.icon ? `<img src="${esc(s.icon)}" width="12" height="12" alt="">` : ''}${esc(s.label)}
    </a>`).join('');
}

// ---------- фильтры ----------
function updateGenreOptions(games) {
  const select = $('genreSelect');
  const counts = computeGenreGroupCounts(games);
  const rows = Object.entries(GENRE_GROUPS)
    .map(([key, g]) => ({ key, label: g.label, count: counts[key] || 0 }))
    .filter(r => r.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ru'));
  const html = '<option value="all">Все жанры</option>' +
    rows.map(r => `<option value="${r.key}">${esc(r.label)} (${r.count})</option>`).join('');
  if (select.dataset.html === html) return;
  select.dataset.html = html;
  const current = select.value || 'all';
  select.innerHTML = html;
  select.value = [...select.options].some(o => o.value === current) ? current : 'all';
}

function updateTabs(games) {
  // Вкладку «Гача» показываем только если в каталоге есть такие игры
  const hasGacha = games.some(g => g.isGacha);
  $('tab-gacha')?.toggleAttribute('hidden', !hasGacha);
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.className = 'tab-btn' + (b.dataset.tab === state.tab ? ' active-' + state.tab : '');
  });
}

function applyFilters() {
  updateGenreOptions(state.games);
  updateTabs(state.games);
  state.filtered = sortGames(filterGames(state.games, state), state.sort);

  $('searchClear').style.display = state.query.trim() ? 'flex' : 'none';
  const active = state.query.trim() || state.genre !== 'all' || state.era !== 'all' || state.tab !== 'all';
  $('btnResetFilters').style.display = active ? 'inline-flex' : 'none';

  renderStats(state.games, state.filtered);
  renderGenreBreakdown(state.games);
  renderGrid({
    games: state.filtered,
    visible: state.visible,
    viewMode: state.view,
    onOpen: g => openModal(g),
    onMore: step => { state.visible += step; applyFilters(); },
    onReset: resetFilters
  });
}

function resetFilters() {
  state.tab = 'all';
  state.genre = 'all';
  state.era = 'all';
  state.query = '';
  state.visible = UI.DEFAULT_VISIBLE;
  $('searchInput').value = '';
  $('genreSelect').value = 'all';
  $('eraSelect').value = 'all';
  $('sortSelect').value = 'title-asc';
  applyFilters();
}

function setView(view) {
  state.view = view;
  try { localStorage.setItem(STORAGE_KEYS.VIEW_MODE, view); } catch {}
  $('viewBtnGrid').classList.toggle('active', view === 'grid');
  $('viewBtnList').classList.toggle('active', view === 'list');
  applyFilters();
}

function wireControls() {
  const debouncedSearch = debounce(() => {
    state.query = $('searchInput').value;
    state.visible = UI.DEFAULT_VISIBLE;
    applyFilters();
  }, UI.SEARCH_DEBOUNCE);
  $('searchInput').addEventListener('input', debouncedSearch);
  $('searchClear').addEventListener('click', () => {
    $('searchInput').value = '';
    state.query = '';
    applyFilters();
  });
  const onSelect = key => e => { state[key] = e.target.value; state.visible = UI.DEFAULT_VISIBLE; applyFilters(); };
  $('genreSelect').addEventListener('change', onSelect('genre'));
  $('eraSelect').addEventListener('change', onSelect('era'));
  $('sortSelect').addEventListener('change', e => { state.sort = e.target.value; applyFilters(); });
  $('btnResetFilters').addEventListener('click', resetFilters);
  $('viewBtnGrid').addEventListener('click', () => setView('grid'));
  $('viewBtnList').addEventListener('click', () => setView('list'));
  document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.tab;
      state.visible = UI.DEFAULT_VISIBLE;
      applyFilters();
    });
  });
  document.querySelectorAll('.theme-btn[data-theme]').forEach(btn => {
    btn.addEventListener('click', () => setTheme(btn.dataset.theme));
  });

  const back = $('backToTop');
  window.addEventListener('scroll', () => back.classList.toggle('visible', window.scrollY > 300), { passive: true });
  back.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && isModalOpen()) closeModal();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('searchInput').focus();
    }
  });
}

// ---------- владелец ----------
/** Панель владельца — только если вход подтверждён. Кнопка входа — только если API доступно. */
function showOwnerBar(me) {
  const owner = !!me?.isOwner;
  $('ownerBar').hidden = !owner;
  $('loginLink').hidden = owner || !me;
}

function upsertLocal(saved) {
  const i = state.games.findIndex(g => g.id === saved.id);
  if (i >= 0) state.games[i] = saved;
  else state.games.push(saved);
}

async function reloadOwnerGames() {
  state.games = await loadOwnerGames();
  applyFilters();
}

function wireOwner() {
  $('addGameBtn').addEventListener('click', () => openModal(null));

  $('syncBtn').addEventListener('click', async () => {
    const btn = $('syncBtn');
    btn.disabled = true;
    toast('Синхронизация с таблицей…');
    try {
      const r = await runSync();
      const errs = r.errors?.length ? `, ошибок строк: ${r.errors.length}` : '';
      toast(`Готово: с таблицы на сайт ${r.siteUpdatedFromSheet}, на сайт из таблицы обновлено ${r.sheetRowsUpdated}, добавлено в таблицу ${r.sheetRowsAppended}${errs}`);
      await reloadOwnerGames();
    } catch (e) {
      toast('Синхронизация не удалась: ' + e.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try { await logout(); } catch {}
    location.reload();
  });
}

// ---------- старт ----------
async function init() {
  let catalog;
  try {
    catalog = await loadCatalog();
  } catch (e) {
    $('grid').innerHTML = `<div class="empty"><div class="empty-icon">⚠️</div><h3>Не удалось загрузить каталог</h3>
      <p style="color:var(--muted);">Попробуйте перезагрузить страницу.</p></div>`;
    return;
  }
  state.streamer = catalog.streamer;
  const me = await loadMe();
  state.owner = !!me?.isOwner;

  applyBranding(catalog.streamer, me);
  initTheme(catalog.streamer.theme || 'cyan');

  state.games = catalog.games;
  try {
    state.view = localStorage.getItem(STORAGE_KEYS.VIEW_MODE) || 'grid';
  } catch {}
  if (state.view === 'list') { $('viewBtnList').classList.add('active'); $('viewBtnGrid').classList.remove('active'); }
  $('grid').classList.toggle('mode-list', state.view === 'list');

  wireControls();
  wireOwner();
  showOwnerBar(me);
  if (state.owner) {
    try { state.games = await loadOwnerGames(); } catch { toast('Не удалось загрузить скрытые игры'); }
  }

  initModal({
    isOwner: () => state.owner,
    toast,
    onSave: async payload => {
      const saved = await saveGame(payload);
      upsertLocal(saved);
      applyFilters();
      toast('Сохранено');
      return saved;
    }
  });

  initTwitchStatus(catalog.streamer.twitch_login);
  applyFilters();

  const m = location.hash.match(/^#game-(.+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const target = state.games.find(g => g.id === id);
    if (target) openModal(target);
  }
}

document.addEventListener('DOMContentLoaded', init);
