// Keeps the whole app on the phone, so it opens instantly and works with no signal.
const VERSION = '2027.01.01-e9f64e5';
const FILES = ["./", "app.css", "data/core.json", "data/library.json", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon.svg", "js/app.js", "js/engine.js", "js/scenes.js", "js/sound.js", "js/store.js", "js/words.js", "manifest.webmanifest", "vendor/ts-fsrs.LICENSE.txt", "vendor/ts-fsrs.mjs"];

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('message', e => { if (e.data === 'use-new-version') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('/version.json')) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(VERSION).then(c => c.match(key, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
