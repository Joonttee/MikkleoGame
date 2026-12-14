/**
 * Фильтрация, сортировка и статистика каталога.
 * Чистые функции: без DOM и без сети, поэтому их можно тестировать в Node.
 */
import { expandGenreQuery, matchGenreGroup } from './genres.js';

/** Вкладки статусов и флагов. Ключ = значение data-tab в HTML. */
export const TABS = {
  all: () => true,
  in_progress: g => g.status === 'in_progress',
  completed: g => g.status === 'completed',
  planned: g => g.status === 'planned',
  dropped: g => g.status === 'dropped',
  on_hold: g => g.status === 'on_hold',
  gacha: g => !!g.isGacha,
  mp: g => !!g.isMultiplayer,
  coop: g => !!g.isCoop
};

export function filterGames(games, { tab = 'all', genre = 'all', era = 'all', query = '' } = {}) {
  let out = games.filter(TABS[tab] || TABS.all);

  if (genre && genre !== 'all') {
    out = out.filter(g => matchGenreGroup(g.genre, genre));
  }

  const y = g => g.year || 0;
  if (era === 'new') out = out.filter(g => y(g) >= 2024);
  else if (era === 'modern') out = out.filter(g => y(g) >= 2018 && y(g) <= 2023);
  else if (era === 'retro') out = out.filter(g => y(g) > 0 && y(g) < 2018);

  const q = String(query || '').toLowerCase().trim();
  if (q) {
    const terms = [q, ...expandGenreQuery(q)];
    out = out.filter(g => {
      const text = `${g.title || ''} ${g.altTitle || ''} ${g.genre || ''} ${g.platform || ''} ${g.year || ''}`.toLowerCase();
      return terms.some(t => text.includes(t));
    });
  }
  return out;
}

export function sortGames(games, sort = 'title-asc') {
  const arr = [...games];
  const byTitle = (a, b) => (a.title || '').localeCompare(b.title || '', 'ru');
  if (sort === 'title-asc') arr.sort(byTitle);
  else if (sort === 'title-desc') arr.sort((a, b) => byTitle(b, a));
  else if (sort === 'year-desc') arr.sort((a, b) => (b.year || 0) - (a.year || 0));
  else if (sort === 'year-asc') arr.sort((a, b) => (a.year || 0) - (b.year || 0));
  return arr;
}

export function computeStats(games) {
  const stats = { total: games.length, inProgress: 0, completed: 0, planned: 0, percent: 0 };
  for (const g of games) {
    if (g.status === 'in_progress') stats.inProgress++;
    else if (g.status === 'completed') stats.completed++;
    else if (g.status === 'planned') stats.planned++;
  }
  stats.percent = stats.total ? Math.round((stats.completed / stats.total) * 100) : 0;
  return stats;
}
