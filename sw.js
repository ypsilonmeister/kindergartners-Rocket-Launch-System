const CACHE_PREFIX = 'shitaku-timer-v';
// Bump this version whenever a precached asset changes.
const CACHE_NAME = `${CACHE_PREFIX}4`;
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

// Pre-generated voice clips (audio/manifest.tsv). They are cached
// best-effort: a missing clip must never block the app itself from
// installing, because announcements fall back to synthesized speech.
const AUDIO_ASSETS = [
  'task-start-breakfast-1.mp3', 'task-start-breakfast-2.mp3', 'task-start-breakfast-3.mp3', 'task-start-breakfast-4.mp3', 'task-start-breakfast-5.mp3',
  'task-start-teeth-1.mp3', 'task-start-teeth-2.mp3', 'task-start-teeth-3.mp3', 'task-start-teeth-4.mp3', 'task-start-teeth-5.mp3',
  'task-start-clothes-1.mp3', 'task-start-clothes-2.mp3', 'task-start-clothes-3.mp3', 'task-start-clothes-4.mp3', 'task-start-clothes-5.mp3',
  'task-start-prepare-1.mp3', 'task-start-prepare-2.mp3', 'task-start-prepare-3.mp3', 'task-start-prepare-4.mp3', 'task-start-prepare-5.mp3',
  'time-warning-5-1.mp3', 'time-warning-5-2.mp3', 'time-warning-5-3.mp3',
  'time-warning-3-1.mp3', 'time-warning-3-2.mp3', 'time-warning-3-3.mp3',
  'time-warning-1-1.mp3', 'time-warning-1-2.mp3', 'time-warning-1-3.mp3',
  'task-done-fast-1.mp3', 'task-done-fast-2.mp3', 'task-done-fast-3.mp3',
  'task-done-ok-1.mp3', 'task-done-ok-2.mp3', 'task-done-ok-3.mp3',
  'task-done-slow-1.mp3', 'task-done-slow-2.mp3', 'task-done-slow-3.mp3',
  'all-done-on-time-1.mp3', 'all-done-on-time-2.mp3', 'all-done-on-time-3.mp3',
  'all-done-late-1.mp3', 'all-done-late-2.mp3', 'all-done-late-3.mp3',
  'overtime-1.mp3', 'overtime-2.mp3', 'overtime-3.mp3'
].map((name) => `./audio/${name}`);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(ASSETS.map((asset) => new Request(asset, { cache: 'reload' })));
      await Promise.allSettled(
        AUDIO_ASSETS.map((asset) => cache.add(new Request(asset, { cache: 'reload' })))
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(
      names
        .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map((name) => caches.delete(name))
    ))
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request, { cacheName: CACHE_NAME }).then((response) => response || fetch(request))
  );
});
