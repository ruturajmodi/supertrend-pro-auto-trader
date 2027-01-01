// js/notifications.js — v2.3.0
// Unified Event Notification Dispatcher (In-App Toast, Polyphonic Sound Tunes, Android/PWA Push, Telegram, Email)

const NOTIF_PREFS_KEY = 'st_pro_notif_prefs_v4';

export const NOTIFICATION_EVENTS = Object.freeze([
  'NEW_SIGNAL', 'STRONG_SIGNAL', 'REVERSAL', 'ENTRY', 'REJECTED_ORDER',
  'T1', 'SL_TO_COST', 'T2', 'SL_TO_T1', 'T3', 'SL_HIT', 'EXIT',
  'OPPOSITE_SIGNAL', 'BROKER_FAILURE', 'AUTOMATION_PAUSE',
  'DAILY_LOSS_LIMIT', 'BROKER_DISCONNECTED', 'TRADE_CLOSED'
]);

export const DEFAULT_NOTIF_PREFS = Object.freeze({
  inAppEnabled: true,
  soundEnabled: true,
  pushEnabled: false,
  telegramEnabled: false,
  telegramChatId: '',
  autoChartBriefings: true,
  preMarketChartEnabled: true,
  postMarketChartEnabled: true,
  postStrategyChartEnabled: false,
  postStrategyChartFilter: 'ALL',
  preMarketChartTime: '09:05',
  postMarketChartTime: '15:35',
  healthCheckEnabled: true,
  dailyDigestEnabled: true,
  ntfyTopic: '',
  emailEnabled: false,
  emailTo: '',
  enabledEvents: Object.fromEntries(NOTIFICATION_EVENTS.map((e) => [e, true]))
});

export class NotificationManager {
  constructor(options = {}) {
    this.workerUrl = (options.workerUrl || '').replace(/\/+$/, '');
    this.apiSecret = options.apiSecret || '';
    this.soundEngine = options.soundEngine || null;
    this.prefs = this.loadPrefs();
    this.sentIds = new Set();
    this.history = [];
    this.unreadCount = 0;
    this.onInApp = options.onInApp || null;
  }

  setWorkerConfig(workerUrl, apiSecret = '') {
    this.workerUrl = (workerUrl || '').replace(/\/+$/, '');
    this.apiSecret = apiSecret || '';
  }

  loadPrefs() {
    try {
      const raw = localStorage.getItem(NOTIF_PREFS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          ...DEFAULT_NOTIF_PREFS,
          ...p,
          enabledEvents: { ...DEFAULT_NOTIF_PREFS.enabledEvents, ...(p.enabledEvents || {}) }
        };
      }
    } catch (_) {}
    return { ...DEFAULT_NOTIF_PREFS, enabledEvents: { ...DEFAULT_NOTIF_PREFS.enabledEvents } };
  }

  savePrefs(nextPrefs) {
    this.prefs = {
      ...this.prefs,
      ...nextPrefs,
      enabledEvents: { ...this.prefs.enabledEvents, ...(nextPrefs.enabledEvents || {}) }
    };
    if (this.soundEngine && typeof nextPrefs.soundEnabled === 'boolean') {
      this.soundEngine.savePrefs({ enabled: nextPrefs.soundEnabled });
    }
    try { localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(this.prefs)); } catch (_) {}
  }

  markAllRead() {
    this.unreadCount = 0;
  }

  getPushPermissionStatus() {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  }

  async requestPushPermission() {
    if (this.soundEngine) this.soundEngine.unlock();
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return { ok: false, reason: 'Browser does not support Notifications.' };
    }
    if (Notification.permission === 'denied') {
      return { ok: false, permission: 'denied', reason: 'Notifications are blocked in browser Site Settings. Tap the padlock/tune icon in the address bar to allow Notifications.' };
    }
    const perm = await Notification.requestPermission();
    const granted = perm === 'granted';
    this.savePrefs({ pushEnabled: granted });
    return { ok: granted, permission: perm };
  }


  async subscribeBackgroundWebPush() {
    if (!this.workerUrl) return { ok: false, reason: 'Configure Cloudflare Worker URL first.' };
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      return { ok: false, reason: 'Browser PushManager not supported on this browser.' };
    }
    const permRes = await this.requestPushPermission();
    if (!permRes.ok) return permRes;

    try {
      const vRes = await fetch(`${this.workerUrl}/api/push/vapid-public`, { cache: 'no-store' });
      const vData = await vRes.json().catch(() => ({}));
      if (!vRes.ok || !vData.ok || !vData.publicKey) {
        return { ok: true, localPushOnly: true, reason: 'Browser push granted! To wake app when closed, bind VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY in Worker (or enter an ntfy / Telegram target).' };
      }

      const b64 = vData.publicKey.replace(/-/g, '+').replace(/_/g, '/');
      const pad = '='.repeat((4 - (b64.length % 4)) % 4);
      const bin = atob(b64 + pad);
      const appKey = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) appKey[i] = bin.charCodeAt(i);

      const reg = await navigator.serviceWorker.ready;
      if (reg.active) reg.active.postMessage({ type: 'SET_WORKER_URL', workerUrl: this.workerUrl });
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });

      const headers = { 'Content-Type': 'application/json' };
      if (this.apiSecret) headers['X-API-Key'] = this.apiSecret;
      const sRes = await fetch(`${this.workerUrl}/api/push/subscribe`, {
        method: 'POST', headers, body: JSON.stringify(sub.toJSON())
      });
      if (!sRes.ok) return { ok: false, reason: `Failed to register push subscription (HTTP ${sRes.status})` };
      return { ok: true, backgroundPushActive: true };
    } catch (err) {
      return { ok: false, reason: err.message };
    }
  }

  async _showSystemNotification(title, body, dedupKey, data) {
    if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') {
      return false;
    }
    // Android Chrome REQUIRES ServiceWorkerRegistration.showNotification()
    try {
      if ('serviceWorker' in navigator) {
        const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.ready);
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, {
            body,
            tag: dedupKey,
            icon: './assets/icon-192.png',
            badge: './assets/icon-192.png',
            vibrate: [90, 40, 120],
            renotify: true,
            data
          });
          return true;
        }
      }
    } catch (_) {}

    // Desktop fallback
    try {
      new Notification(title, { body, tag: dedupKey, icon: './assets/icon-192.png' });
      return true;
    } catch (_) {
      return false;
    }
  }

  async notify({ eventId, type, title, body, telegramHtml = '', replyMarkup = null, pendingSignal = null, data = {}, localOnly = false, forceTelegram = false, chatIdOverride = '' }) {
    if (!NOTIFICATION_EVENTS.includes(type)) return { ok: false, reason: `Unknown event type: ${type}` };
    if (this.prefs.enabledEvents[type] === false) return { ok: false, skipped: true, reason: 'Event disabled by user.' };

    const dedupKey = eventId || `${type}_${title}_${Math.floor(Date.now() / 4000)}`;
    if (this.sentIds.has(dedupKey)) {
      return { ok: false, duplicate: true, reason: 'Duplicate notification suppressed.' };
    }
    this.sentIds.add(dedupKey);
    if (this.sentIds.size > 600) {
      const first = this.sentIds.values().next().value;
      this.sentIds.delete(first);
    }

    const record = { id: dedupKey, type, title, body, timestamp: Date.now(), channels: [] };

    // 1. Sound Tune + Haptic Vibration
    if (this.prefs.soundEnabled && this.soundEngine) {
      const played = this.soundEngine.playForEvent(type);
      if (played) record.channels.push('SOUND');
    }

    // 2. In-App Toast
    if (this.prefs.inAppEnabled) {
      record.channels.push('IN_APP');
      if (typeof this.onInApp === 'function') this.onInApp(record);
    }

    // 3. Browser / Android PWA System Notification
    if (this.prefs.pushEnabled || (typeof Notification !== 'undefined' && Notification.permission === 'granted')) {
      const pushed = await this._showSystemNotification(title, body, dedupKey, data);
      if (pushed) record.channels.push('PUSH');
    }

    // 4. Backend Worker Dispatch (Telegram & Email — strictly skipped for Demo localOnly events)
    const shouldTg = Boolean(forceTelegram || this.prefs.telegramEnabled);
    const effectiveChatId = String(chatIdOverride || this.prefs.telegramChatId || '').trim();
    if (!localOnly && this.workerUrl && (shouldTg || this.prefs.emailEnabled || this.prefs.ntfyTopic)) {
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (this.apiSecret) headers['X-API-Key'] = this.apiSecret;
        const res = await fetch(`${this.workerUrl}/api/notify`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            eventId: dedupKey,
            type,
            title,
            body,
            telegramHtml: telegramHtml || '',
            replyMarkup,
            pendingSignal,
            telegram: shouldTg ? { chatId: effectiveChatId } : null,
            email: this.prefs.emailEnabled ? { to: this.prefs.emailTo } : null,
            ntfyTopic: this.prefs.ntfyTopic || ''
          })
        });
        const out = await res.json().catch(() => ({}));
        record.workerStatus = res.status;
        record.workerResponse = out;
        if (res.ok) {
          if (out.telegram?.ok) record.channels.push('TELEGRAM');
          else if (shouldTg && out.telegram) record.telegramError = out.telegram.error || out.telegram.reason || `Telegram HTTP ${out.telegram.status || res.status}`;
          if (out.email?.ok) record.channels.push('EMAIL');
          if (out.ntfy?.ok) record.channels.push('NTFY');
          if (out.webPush?.ok) record.channels.push('WEBPUSH');
        } else {
          record.telegramError = out.error || `Worker HTTP ${res.status}`;
        }
      } catch (err) {
        record.telegramError = err.message || 'Network error reaching Worker';
      }
    }

    this.history.unshift(record);
    this.unreadCount++;
    if (this.history.length > 100) this.history.length = 100;
    return { ok: true, record };
  }

  async sendTelegramPhoto(pngBlob, { caption = '', filename = 'levels.png', chatId = '' } = {}) {
    if (!this.workerUrl) throw new Error('Cloudflare Worker URL not configured.');
    if (!pngBlob) throw new Error('PNG image data missing.');
    const form = new FormData();
    form.append('photo', pngBlob, filename);
    form.append('caption', caption || '');
    const cid = String(chatId || this.prefs.telegramChatId || '').trim();
    if (cid) form.append('chatId', cid);
    const headers = {};
    if (this.apiSecret) headers['X-API-Key'] = this.apiSecret;
    const res = await fetch(`${this.workerUrl}/api/telegram/send-photo`, {
      method: 'POST',
      headers,
      body: form
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok) throw new Error(d.error || d.reason || `Telegram Photo HTTP ${res.status}`);
    return d;
  }
}
