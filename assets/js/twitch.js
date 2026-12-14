/**
 * Twitch live status checker — optimized, no CORS-breaking fallback.
 */
/** Таймеры и TTL проверки статуса стрима. */
const TWITCH = { CHECK_INTERVAL: 35 * 1000, CACHE_TTL: 3 * 60 * 1000 };

/** Адреса проверки для канала стримера (логин берётся из реестра). */
function endpointsFor(login) {
  const l = encodeURIComponent(login);
  return [
    `https://api.ivr.fi/v2/twitch/user?login=${l}`,
    `https://decapi.me/twitch/uptime/${l}`,
    `https://decapi.me/twitch/is_live/${l}`
  ];
}

/** Fetch с таймаутом и автоопределением JSON/текста. */
async function fetchJsonOrText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const ct = res.headers.get('content-type') || '';
    return ct.includes('json') ? await res.json() : await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function parseIvr(data) {
  const user = Array.isArray(data) ? data[0] : data;
  if (!user) return 'unknown';
  if (user.stream) return 'live';
  if (user.isLive === true || user.live === true) return 'live';
  if (user.id) return 'offline';
  return 'unknown';
}

function parseDecapi(text) {
  if (!text) return 'unknown';
  const t = String(text).trim().toLowerCase();
  if (t.includes('offline') || t.includes('not live') || t.length < 3) return 'offline';
  if (t === 'true' || t === 'false') return t === 'true' ? 'live' : 'offline';
  if (t === '1' || t === '0') return t === '1' ? 'live' : 'offline';
  // decapi uptime returns time string like "2 hours, 30 minutes" when live
  if (/\d/.test(t) && (t.includes(':') || t.includes('hour') || t.includes('minute') || t.includes('second'))) return 'live';
  return 'unknown';
}

export function applyStreamState(state, elements) {
  const { indicator, statusText, twitchLink } = elements;
  if (!indicator || !statusText) return;

  indicator.classList.remove('live', 'unknown');
  statusText.classList.remove('live', 'unknown');

  if (state === 'live') {
    indicator.classList.add('live');
    statusText.classList.add('live');
    indicator.title = 'Стрим сейчас в эфире на Twitch';
    statusText.textContent = 'В эфире';
    if (twitchLink) {
      twitchLink.classList.add('live');
      twitchLink.title = 'Стример сейчас в эфире — нажмите, чтобы смотреть';
      twitchLink.innerHTML = '<img src="https://cdn.simpleicons.org/twitch/FFFFFF" width="12" height="12" alt="">Twitch (В эфире)';
    }
  } else if (state === 'offline') {
    indicator.title = 'Стрим оффлайн';
    statusText.textContent = 'Оффлайн';
    if (twitchLink) {
      twitchLink.classList.remove('live');
      twitchLink.title = 'Открыть канал на Twitch';
      twitchLink.innerHTML = '<img src="https://cdn.simpleicons.org/twitch/C9A6FF" width="12" height="12" alt="">Twitch';
    }
  } else {
    indicator.classList.add('unknown');
    statusText.classList.add('unknown');
    indicator.title = 'Не удалось проверить статус стрима';
    statusText.textContent = 'Статус неизвестен';
    if (twitchLink) {
      twitchLink.classList.remove('live');
      twitchLink.innerHTML = '<img src="https://cdn.simpleicons.org/twitch/C9A6FF" width="12" height="12" alt="">Twitch';
    }
  }
}

export async function checkTwitchStatus(elements, login) {
  const cacheKey = 'strimpolka_stream_' + login;
  // Fast cache paint
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
    if (cached && (Date.now() - cached.ts) < TWITCH.CACHE_TTL) {
      applyStreamState(cached.state, elements);
    }
  } catch {}

  let state = 'unknown';

  for (const url of endpointsFor(login)) {
    try {
      const data = await fetchJsonOrText(url);
      if (typeof data === 'string') {
        const t = data.trim().toLowerCase();
        if (t === 'true' || t === '1') { state = 'live'; break; }
        if (t === 'false' || t === '0') { state = 'offline'; break; }
        state = parseDecapi(data);
      } else {
        state = parseIvr(data);
      }
      if (state !== 'unknown') break;
    } catch {
      // try next
    }
  }

  applyStreamState(state, elements);

  if (state !== 'unknown') {
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ state, ts: Date.now() }));
    } catch {}
  }
  return state;
}

export function initTwitchStatus(login) {
  if (!login) return;
  const elements = {
    indicator: document.getElementById('streamIndicator'),
    statusText: document.getElementById('streamStatusText'),
    twitchLink: document.getElementById('socialTwitchLink')
  };
  if (!elements.indicator) return;

  applyStreamState('unknown', elements);
  checkTwitchStatus(elements, login);
  const interval = setInterval(() => checkTwitchStatus(elements, login), TWITCH.CHECK_INTERVAL);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkTwitchStatus(elements, login);
  });

  // cleanup on page hide if needed
  return () => clearInterval(interval);
}
