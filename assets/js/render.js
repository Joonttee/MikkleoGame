/**
 * Rendering — optimized with DocumentFragment and single stats pass
 */
import { STATUS_MAP, UI, GENRE_GROUPS } from './config.js';
import { esc } from './utils.js';
import { getEffectiveStatus, getEffectiveFlag, isAdmin } from './storage.js';
import { getPrimaryGenreLabel, computePrimaryGenreCounts } from './genres.js';

/**
 * Renders genre breakdown (top 3) — по каноническим группам,
 * чтобы «Экшены» и «Action» не считались разными жанрами.
 */
export function renderGenreBreakdown(games) {
  const container = document.getElementById('genreBreakdown');
  if (!container) return;
  const counts = computePrimaryGenreCounts(games);
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const max = sorted[0] ? sorted[0][1] : 1;

  container.innerHTML = sorted.map(([gKey, count]) => {
    const gName = GENRE_GROUPS[gKey]?.label || gKey;
    const pct = Math.round((count / games.length) * 100);
    const barWidth = Math.round((count / max) * 100);
    return `
      <div>
        <div class="genre-mini-row">
          <span style="color:var(--text); font-weight:700;">${esc(gName)}</span>
          <span style="color:var(--muted); font-family:'JetBrains Mono';">${pct}% (${count})</span>
        </div>
        <div style="background:var(--card2); height:4px; border-radius:999px; margin-top:2px; overflow:hidden;">
          <div class="genre-mini-bar" style="width:${barWidth}%;"></div>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * Updates sidebar + hero stats — single pass over GAMES for performance.
 */
export function updateStats(games, filtered) {
  let completed = 0, inProg = 0, planned = 0;
  const overridesCache = {}; // we will compute via getEffectiveStatus in loop but cache not needed; we do single pass
  // We use getEffectiveStatus which reads cache; acceptable
  for (const g of games) {
    const s = getEffectiveStatus(g);
    if (s === 'completed') completed++;
    else if (s === 'in_progress') inProg++;
    else if (s === 'planned') planned++;
  }
  const progressPercent = games.length ? ((completed / games.length) * 100).toFixed(1) : '0';

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText('statTotal', games.length);
  setText('statFiltered', filtered.length);
  setText('heroStatTotal', games.length);
  setText('heroStatInProgress', inProg);
  setText('heroStatCompleted', completed);
  setText('heroStatPlanned', planned);

  const spBar = document.getElementById('statProgressBar');
  if (spBar) spBar.style.width = progressPercent + '%';
  setText('statProgressPercent', progressPercent + '%');
}

/**
 * Сколько первых карточек грузить с приоритетом (eager + fetchpriority=high):
 * колонки × 2 ряда по CSS-брейкпоинтам сетки. Раньше всегда было 12 —
 * на мобильном (2 колонки) это ~1 МБ приоритетных запросов на первом экране.
 */
function getEagerCount() {
  const w = (typeof window !== 'undefined' && window.innerWidth) || 1440;
  if (w <= 340) return 2;
  if (w <= 860) return 4;
  if (w <= 1280) return 6;
  return 8;
}

/**
 * Бесконечная лента: наблюдаем за кнопкой «Показать ещё» и автоматически
 * догружаем следующую порцию, когда до неё остаётся ~700px. Сама кнопка
 * остаётся — фолбэк для старых браузеров и ручного управления.
 */
let _moreObserver = null;
let _observedMoreEl = null;

function stopAutoLoadMore() {
  if (_observedMoreEl && _moreObserver) {
    try { _moreObserver.unobserve(_observedMoreEl); } catch {}
  }
  _observedMoreEl = null;
}

function enableAutoLoadMore(moreEl) {
  if (typeof IntersectionObserver === 'undefined' || !moreEl) return;
  if (!_moreObserver) {
    _moreObserver = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        try { _moreObserver.unobserve(e.target); } catch {}
        if (_observedMoreEl === e.target) _observedMoreEl = null;
        // Тот же путь, что и ручной клик по кнопке (append-рендер)
        const btn = e.target.querySelector('button');
        if (btn) btn.click();
      }
    }, { rootMargin: '700px 0px', threshold: 0 });
  }
  stopAutoLoadMore();
  _observedMoreEl = moreEl;
  _moreObserver.observe(moreEl);
}

/**
 * Создаёт DOM-элемент карточки игры.
 * @param {number} globalIndex - индекс в общем списке (первые eagerCount — eager/priority)
 */
function createCard(g, globalIndex, { viewMode, adminMode, onCardClick, eagerCount }) {
  const el = document.createElement('div');
  el.className = 'card';
  const hiddenGh = adminMode && getEffectiveFlag(g, 'isHidden');
  if (hiddenGh) el.classList.add('card-hidden');
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', g.title);

  const effStatus = getEffectiveStatus(g);
  const stInfo = STATUS_MAP[effStatus] || STATUS_MAP['none'];
  const initials = esc((g.title || 'Game').slice(0, 2).toUpperCase());

  const isAboveFold = globalIndex < (eagerCount || 8);
  const loadingAttr = isAboveFold ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" decoding="async"';

  // В сетке — только один слой, фикс размер, без размытого фона (оптимизация + не прыгает размер)
  // В списке — тот же img, но в маленьком контейнере (cover)
  const imgBlock = g.image
    ? `<img class="cover-main" src="${esc(g.image)}" ${loadingAttr} width="300" height="400" alt="${esc(g.title)}">`
    : `<div class="cover-initials">${initials}</div>`;

  const mainGenre = getPrimaryGenreLabel(g.genre) || 'Игра';
  const statusPill = `<span class="status-tag ${stInfo.class}">${stInfo.emoji} ${stInfo.label}</span>`;
  const hiddenTag = hiddenGh ? `<span class="meta-tag" title="Скрыта от зрителей">🙈 скрыта</span>` : '';
  const mpTag = getEffectiveFlag(g, 'isMultiplayer') ? `<span class="meta-tag" title="Мультиплеер">🕹️ MP</span>` : '';
  const coopTag = getEffectiveFlag(g, 'isCoop') ? `<span class="meta-tag" title="Кооператив">🤝 Coop</span>` : '';

  if (viewMode === 'list') {
    el.innerHTML = `
      <div class="card-cover">${imgBlock}</div>
      <div class="card-body">
        ${statusPill}
        <div class="card-title">${esc(g.title)}</div>
        <div class="card-meta">
          <span class="meta-tag accent">${esc(mainGenre)}</span>
          <span class="meta-tag">${g.year || ''}</span>
          ${mpTag}${coopTag}${hiddenTag}
        </div>
      </div>
    `;
  } else {
    el.innerHTML = `
      <div class="card-cover">
        ${statusPill}
        ${imgBlock}
      </div>
      <div class="card-body">
        <div class="card-title">${esc(g.title)}</div>
        <div class="card-meta">
          <span class="meta-tag accent">${esc(mainGenre)}</span>
          <span class="meta-tag">${g.year || ''}</span>
          ${mpTag}${coopTag}${hiddenTag}
        </div>
      </div>
    `;
  }

  el.addEventListener('click', () => onCardClick(g));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onCardClick(g);
    }
  });
  return el;
}

function createMoreButton(visibleCount, filteredCount, onShowMore) {
  const more = document.createElement('div');
  more.className = 'grid-more';
  more.style.gridColumn = '1 / -1';
  more.style.textAlign = 'center';
  more.style.padding = '24px 0';
  more.innerHTML = `
    <button class="tab-btn active-all" style="height:46px; padding:0 32px; font-size:14px;">
      Показать ещё ${UI.LOAD_MORE_STEP} (Показано ${visibleCount} из ${filteredCount})
    </button>
  `;
  const btn = more.querySelector('button');
  if (btn) btn.addEventListener('click', onShowMore);
  return more;
}

/**
 * Renders games grid with fragment for perf.
 * @param {Array} gamesToShow - slice of filtered games to render NOW
 * @param {Array} filteredFull - full filtered array (for more button)
 * @param {number} visibleCount - currently visible count
 * @param {string} viewMode - 'grid' | 'list'
 * @param {Function} onCardClick - (game)=>void
 * @param {Function} onShowMore - ()=>void
 * @param {Function} resetFilters - ()=>void
 * @param {number} appendStart - 0 = полная перерисовка; >0 = ДОрисовать карточки
 *   начиная с этого индекса (режим «Показать ещё» — не трогаем уже отрисованные
 *   DOM-узлы: меньше работы, изображения не перечитываются)
 */
export function renderGrid({ gamesToShow, filteredFull, visibleCount, viewMode, onCardClick, onShowMore, resetFilters, appendStart = 0 }) {
  const grid = document.getElementById('grid');
  if (!grid) return;

  // Админ видит скрытые игры «призраком» (зрителям они вообще не рендерятся)
  const adminMode = isAdmin();
  const eagerCount = getEagerCount();

  if (appendStart === 0) {
    stopAutoLoadMore(); // старая кнопка удалится вместе с очисткой сетки
    grid.innerHTML = '';

    if (!gamesToShow.length) {
      grid.innerHTML = `
        <div class="empty">
          <div class="empty-icon">🎮</div>
          <h3>Ничего не нашлось</h3>
          <p style="color:var(--muted); font-size:14px;">Попробуйте изменить поисковый запрос или сбросить фильтры.</p>
          <button class="btn-reset-filters" style="margin-top:10px;">Сбросить фильтры</button>
        </div>
      `;
      const btn = grid.querySelector('.btn-reset-filters');
      if (btn) btn.addEventListener('click', resetFilters);
      return;
    }
  } else {
    // append-режим: убираем прежнюю кнопку «Показать ещё» — добавим актуальную ниже
    stopAutoLoadMore();
    grid.querySelector('.grid-more')?.remove();
  }

  const frag = document.createDocumentFragment();
  for (let i = 0; i < gamesToShow.length; i++) {
    frag.appendChild(createCard(gamesToShow[i], appendStart + i, { viewMode, adminMode, onCardClick, eagerCount }));
  }
  grid.appendChild(frag);

  if (filteredFull.length > visibleCount) {
    const more = createMoreButton(visibleCount, filteredFull.length, onShowMore);
    grid.appendChild(more);
    enableAutoLoadMore(more); // автоподгрузка при приближении скролла
  }
}
