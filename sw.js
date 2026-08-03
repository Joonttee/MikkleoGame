/**
 * Mikkleo Games — Service Worker (офлайн-кэш)
 *
 * Что кэшируется:
 *  - «оболочка» приложения (HTML/CSS/JS/данные/иконки) — precache при установке;
 *  - обложки (covers/*.webp) — лениво, по мере просмотра (~60 МБ суммарно;
 *    хранятся в отдельном рантайм-кэше, который НЕ чистится при обновлениях).
 *
 * Стратегии:
 *  - Навигация (HTML): network-first — свежая версия онлайн, кэш офлайн;
 *  - Статика и data/*.json: stale-while-revalidate — мгновенно из кэша
 *    + фоновое обновление;
 *  - Обложки: cache-first (имя файла = контент, инвалидация не нужна);
 *  - Внешние сервисы (Pantry, Twitch API, Google Fonts, CDN): не
 *    перехватываем — у сайта уже есть таймауты и фолбэки на их недоступность.
 *
 * Обновление: при изменении файлов оболочки поднимите SW_VERSION ниже —
 * старый precache удалится при активации, кэш обложек сохранится.
 */

const SW_VERSION = '1';
const SHELL_CACHE = `mikkleo-shell-v${SW_VERSION}`;
const RUNTIME_CACHE = 'mikkleo-runtime';

const SHELL_URLS = [
  './',
  './index.html',
  './site.webmanifest',
  './favicon.png',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './assets/css/style.css',
  './assets/js/app.js',
  './assets/js/config.js',
  './assets/js/utils.js',
  './assets/js/storage.js',
  './assets/js/theme.js',
  './assets/js/twitch.js',
  './assets/js/filters.js',
  './assets/js/genres.js',
  './assets/js/render.js',
  './assets/js/modal.js',
  './assets/js/admin.js',
  './assets/js/playnite.js',
  './assets/js/remote.js',
  './assets/js/data.js',
  './assets/img/hero.jpg',
  './assets/img/mikkleo-avatar.jpg',
  './data/games.json',
  './data/remote.json',
  './data/overrides.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Каждый URL — независимо: отсутствие отдельного файла не должно
    // уронить установку всего воркера (cache.addAll был бы «всё или ничего»)
    await Promise.allSettled(SHELL_URLS.map((u) => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Чистим старые версии оболочки; рантайм-кэш обложек сохраняем
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('mikkleo-shell-') && k !== SHELL_CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

function isSameOrigin(url) {
  return url.origin === self.location.origin;
}

function isCover(url) {
  return isSameOrigin(url) && /\/covers\/[^/]+\.(webp|jpe?g|png|gif|avif)$/i.test(url.pathname);
}

async function matchIn(cacheName, request) {
  const cache = await caches.open(cacheName);
  return cache.match(request);
}

async function putIn(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  return cache.put(request, response);
}

/** cache-first: сеть только при промахе кэша; копия кладётся в рантайм-кэш */
async function cacheFirst(request) {
  const cached = await matchIn(RUNTIME_CACHE, request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    putIn(RUNTIME_CACHE, request, response.clone());
  }
  return response;
}

/** stale-while-revalidate: мгновенно из кэша, в фоне — свежая версия */
async function staleWhileRevalidate(request) {
  const cached = await matchIn(SHELL_CACHE, request);
  const freshPromise = fetch(request)
    .then((response) => {
      if (response.ok) putIn(SHELL_CACHE, request, response.clone());
      return response;
    })
    .catch(() => null);

  if (cached) return cached;
  const fresh = await freshPromise;
  if (fresh) return fresh;
  return new Response('Офлайн: ресурс не найден в кэше', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

/** Навигация: свежая страница онлайн; офлайн — кэш (или вежливая заглушка) */
async function navigationHandler(request) {
  try {
    const fresh = await fetch(request);
    if (fresh.ok) putIn(SHELL_CACHE, './index.html', fresh.clone());
    return fresh;
  } catch {
    const cached =
      (await matchIn(SHELL_CACHE, request)) ||
      (await matchIn(SHELL_CACHE, './index.html')) ||
      (await matchIn(SHELL_CACHE, './'));
    return (
      cached ||
      new Response(
        '<h1 style="font-family:sans-serif">Mikkleo Games недоступен офлайн</h1>' +
          '<p style="font-family:sans-serif">Пока ни одна страница не была загружена на этом устройстве. Подключитесь к сети один раз — дальше каталог будет работать и без интернета.</p>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )
    );
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Внешние сервисы — всегда сеть (таймауты/фолбэки — на стороне сайта)
  if (!isSameOrigin(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigationHandler(request));
    return;
  }

  if (isCover(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Статика + данные каталога: мгновенно из кэша, фоновое обновление
  event.respondWith(staleWhileRevalidate(request));
});
