<<<<<<< HEAD
const CACHE_NAME = 'st-pro-workstation-v2.7.0';
=======
const CACHE_NAME = 'st-pro-workstation-v2.6.0';
>>>>>>> 3b6210e7e0bac20bef716ba7a28d3bd31d770dde
const ASSETS = [
  './', './index.html', './manifest.json', './assets/icon.svg',
  './css/tokens.css', './css/workstation.css',
  './js/app.js', './js/market-data.js', './js/strategy-supertrend.js',
  './js/clean-levels.js', './js/trade-manager.js', './js/quantity-risk.js',
  './js/execution-engine.js', './js/notifications.js',
  './js/chart-engine.js', './js/analytics-engine.js', './js/demo-engine.js',
  './js/sound-engine.js', './js/security-lock.js', './js/backtest-engine.js', './js/option-chain-engine.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r && r.ok) {
          const c = r.clone();
          caches.open(CACHE_NAME).then((ca) => ca.put(e.request, c)).catch(() => {});
        }
        return r;
      })
      .catch(() => caches.match(e.request))
  );
});

self.addEventListener('push', (event) => {
  let payload = { title: 'Supertrend Pro Alert', body: 'New trading event received.' };
  try {
    if (event.data) payload = event.data.json();
  } catch (_) {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || 'Supertrend Pro', {
      body: payload.body || '',
      icon: './assets/icon.svg',
      tag: payload.eventId || 'st-pro-push',
      data: payload.data || {}
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (list.length) return list[0].focus();
      return self.clients.openWindow('./');
    })
  );
});
