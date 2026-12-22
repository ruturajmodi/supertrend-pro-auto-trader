const CACHE_NAME = 'st-pro-trader-phase3-v1';
const ASSETS = [
  './', './index.html', './manifest.json', './assets/icon.svg',
  './js/app.js', './js/market-data.js', './js/strategy-supertrend.js',
  './js/clean-levels.js', './js/trade-manager.js', './js/quantity-risk.js',
  './js/execution-engine.js'
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE_NAME).then((ca) => ca.put(e.request, c)).catch(() => {}); return r; }).catch(() => caches.match(e.request)));
});
