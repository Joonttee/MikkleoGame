/**
 * Клиент серверного API. Все пути относительные: сайт и API на одном поддомене.
 * Если API недоступно (статический предпросмотр), каталог берётся из data/<id>/games.json.
 */

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function staticStreamerId() {
  return new URLSearchParams(location.search).get('streamer') || 'mikkleo';
}

/** Публичный каталог. При недоступности API — статический файл (для предпросмотра). */
export async function loadCatalog() {
  try {
    return { ...(await getJson('api/catalog.php')), source: 'api' };
  } catch {
    const id = staticStreamerId();
    const registry = await getJson('data/streamers.json');
    const streamer = (registry.streamers || []).find(s => s.id === id);
    if (!streamer) throw new Error('Unknown streamer');
    const games = await getJson(`data/${id}/games.json`);
    return {
      streamer: {
        id: streamer.id,
        name: streamer.name,
        twitch_login: streamer.twitch_login,
        theme: streamer.theme,
        avatar: streamer.avatar,
        hero: streamer.hero,
        socials: streamer.socials || []
      },
      games: games.filter(g => !g.hidden),
      source: 'static'
    };
  }
}

/** Состояние входа. null, если API недоступно (тогда кнопки входа не показываем). */
export async function loadMe() {
  try {
    return await getJson('api/me.php');
  } catch {
    return null;
  }
}

/** Все игры, включая скрытые. Только для владельца. */
export async function loadOwnerGames() {
  const data = await getJson('api/games_admin.php');
  return data.games || [];
}

export function saveGame(game) {
  return postJson('api/games_save.php', game).then(d => d.game);
}

export function logout() {
  return postJson('api/auth_logout.php');
}

export function runSync() {
  return postJson('api/sync.php');
}

export const LOGIN_URL = 'api/auth_login.php';
