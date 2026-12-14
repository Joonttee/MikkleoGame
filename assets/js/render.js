/**
 * Отрисовка: карточки, статистика, топ жанров.
 * Используются классы из assets/css/style.css, внешний вид прежний.
 */
import { STATUS_MAP, UI, GENRE_GROUPS } from './config.js';
import { esc } from './utils.js';
import { getPrimaryGenreLabel, computePrimaryGenreCounts } from './genres.js';
import { computeStats } from './catalog.js';

const $ = id => document.getElementById(id);

export function renderStats(all, filtered) {
  const s = computeStats(all);
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('heroStatTotal', s.total);
  set('heroStatInProgress', s.inProgress);
  set('heroStatCompleted', s.completed);
  set('heroStatPlanned', s.planned);
  set('statProgressPercent', s.percent + '%');
  set('statTotal', s.total);
  set('statFiltered', filtered.length);
  const bar = $('statProgressBar');
  if (bar) bar.style.width = s.percent + '%';
}

export function renderGenreBreakdown(games) {
  const container = $('genreBreakdown');
  if (!container) return;
  const counts = computePrimaryGenreCounts(games);
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const max = top[0] ? top[0][1] : 1;
  container.innerHTML = top.map(([key, count]) => {
    const label = esc(GENRE_GROUPS[key]?.label || key);
    return `<div style="width:100%;">
      <div class="genre-mini-row"><span>${label}</span><span>${count}</span></div>
      <div class="genre-mini-bar" style="width:${Math.round(count / max * 100)}%;"></div>
    </div>`;
  }).join('');
}

function cardHtml(g, index, viewMode) {
  const st = STATUS_MAP[g.status] || STATUS_MAP.none;
  const initials = esc((g.title || 'Game').slice(0, 2).toUpperCase());
  const eager = index < 12;
  const img = g.image
    ? `<img class="cover-main" src="${esc(g.image)}" ${eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" decoding="async"'} width="300" height="400" alt="${esc(g.title)}">`
    : `<div class="cover-initials">${initials}</div>`;
  const genre = getPrimaryGenreLabel(g.genre) || 'Игра';
  const pill = `<span class="status-tag ${st.class}">${st.emoji} ${st.label}</span>`;
  const tags = [
    g.isMultiplayer ? '<span class="meta-tag" title="Мультиплеер">🕹️ MP</span>' : '',
    g.isCoop ? '<span class="meta-tag" title="Кооператив">🤝 Coop</span>' : '',
    g.hidden ? '<span class="meta-tag" title="Скрыта от зрителей">🙈 скрыта</span>' : ''
  ].join('');
  const meta = `<div class="card-meta">
      <span class="meta-tag accent">${esc(genre)}</span>
      <span class="meta-tag">${esc(g.year || '')}</span>${tags}
    </div>`;
  if (viewMode === 'list') {
    return `<div class="card-cover">${img}</div>
      <div class="card-body">${pill}<div class="card-title">${esc(g.title)}</div>${meta}</div>`;
  }
  return `<div class="card-cover">${pill}${img}</div>
    <div class="card-body"><div class="card-title">${esc(g.title)}</div>${meta}</div>`;
}

/**
 * Рисует сетку (или список). games — все отфильтрованные, показываем первые `visible`.
 * onOpen(game) — клик по карточке; onMore() — «показать ещё»; onReset() — сброс фильтров.
 */
export function renderGrid({ games, visible, viewMode, onOpen, onMore, onReset }) {
  const grid = $('grid');
  if (!grid) return;
  grid.classList.toggle('mode-list', viewMode === 'list');

  if (!games.length) {
    grid.innerHTML = `<div class="empty"><div class="empty-icon">🎮</div><h3>Ничего не найдено</h3>
      <p>Попробуйте другой запрос или сбросьте фильтры.</p>
      <button class="btn-reset-filters" id="emptyReset" style="margin-top:10px;">Сбросить фильтры</button></div>`;
    $('emptyReset')?.addEventListener('click', onReset);
    return;
  }

  const shown = games.slice(0, visible);
  const frag = document.createDocumentFragment();
  shown.forEach((g, i) => {
    const el = document.createElement('div');
    el.className = 'card' + (g.hidden ? ' card-hidden' : '');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', g.title);
    el.innerHTML = cardHtml(g, i, viewMode);
    el.addEventListener('click', () => onOpen(g));
    el.addEventListener('keydown', e => { if (e.key === 'Enter') onOpen(g); });
    frag.appendChild(el);
  });
  grid.replaceChildren(frag);

  if (games.length > visible) {
    const more = document.createElement('button');
    more.className = 'btn-action';
    more.style.cssText = 'grid-column:1/-1;justify-self:center;';
    more.textContent = `Показать ещё (${games.length - visible})`;
    more.addEventListener('click', () => onMore(UI.LOAD_MORE_STEP));
    grid.appendChild(more);
  }
}
