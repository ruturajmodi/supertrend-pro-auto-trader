const CACHE_NAME = 'st-pro-workstation-v4.7.1';
const ASSETS = [
  './', './index.html', './manifest.json', './assets/favicon-32.png', './assets/icon-192.png', './assets/icon-512.png', './assets/icon-maskable-512.png', './assets/apple-touch-icon.png',
  './css/tokens.css', './css/workstation.css',
  './js/app.js', './js/market-data.js', './js/strategy-supertrend.js',
  './js/clean-levels.js', './js/trade-manager.js', './js/quantity-risk.js',
  './js/execution-engine.js', './js/notifications.js',
  './js/chart-engine.js', './js/analytics-engine.js', './js/demo-engine.js',
  './js/sound-engine.js', './js/security-lock.js', './js/backtest-engine.js',
  './js/option-chain-engine.js', './js/spread-engine.js', './js/user-manual.js', './js/levels-poster.js', './js/upstox-ws.js', './js/split-chart.js', './js/trade-journal.js', './js/order-depth.js', './js/expired-backtest.js', './js/strategy-chart.js'
];

let savedWorkerUrl = '';

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SET_WORKER_URL') {
    savedWorkerUrl = String(e.data.workerUrl || '').replace(/\/+$/, '');
  }
});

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
    fetch(e.request, { cache: 'no-cache' })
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

// Background Web Push handler — wakes up Android Chrome even when the app is completely closed!
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let payload = { title: 'Supertrend Pro Alert', body: 'New background trading update — tap to open.' };
    try {
      if (event.data) {
        const txt = event.data.text();
        if (txt) {
          try { payload = JSON.parse(txt); } catch (_) { payload.body = txt; }
        }
      } else if (savedWorkerUrl) {
        const r = await fetch(`${savedWorkerUrl}/api/cloud/latest-alert`, { cache: 'no-store' });
        if (r.ok) {
          const d = await r.json();
          if (d?.alert?.title) payload = d.alert;
        }
      }
    } catch (_) {}

    await self.registration.showNotification(payload.title || 'Supertrend Pro', {
      body: payload.body || '',
      icon: './assets/icon-192.png',
      badge: './assets/icon-192.png',
      vibrate: [120, 50, 120, 50, 180],
      renotify: true,
      tag: payload.eventId || 'st-pro-bg-push',
      data: payload.data || {}
    });
  })());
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
