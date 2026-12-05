// Служебный файл (service worker). Он хранит на телефоне копию приложения,
// чтобы оно открывалось без интернета.
//
// Правило простое: есть интернет — берём свежие файлы и обновляем копию;
// нет интернета или он слишком медленный — показываем сохранённую копию.

const CACHE = 'fittrack-shell-v1';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'js/app.js',
  'js/store.js',
  'js/calc.js',
  'js/ai.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // cache: 'reload' — берём файлы прямо с сервера, а не из памяти браузера.
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  return request.mode === 'navigate' ? cache.match('./') : undefined;
}

async function networkFirst(request) {
  // cache: 'no-cache' — каждый раз сверяемся с сервером, чтобы обновление
  // приложения приходило сразу и целиком, а не кусками.
  const network = fetch(request, { cache: 'no-cache' }).then(async (response) => {
    if (response.ok) {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  });
  // Сеть не ответила за 6 секунд — не заставляем ждать, показываем копию.
  // (6, а не меньше: на мобильном интернете свежие файлы часто идут дольше 3 секунд.)
  const slow = new Promise((resolve) => setTimeout(resolve, 6000, null));
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    return (await fromCache(request)) || (await network);
  } catch (error) {
    const cached = await fromCache(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Чужие адреса (например, сервис распознавания еды) не трогаем вообще.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});
