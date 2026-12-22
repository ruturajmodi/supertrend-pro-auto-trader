// js/notifications.js
// Phase 4: Common Event Notification Dispatcher (In-App, Browser/PWA Push, Telegram, Email)
// Prevents duplicate notifications via unique eventId tracking.

const NOTIF_PREFS_KEY = 'st_pro_notif_prefs_v4';

export const NOTIFICATION_EVENTS = Object.freeze([
  'NEW_SIGNAL', 'STRONG_SIGNAL', 'REVERSAL', 'ENTRY', 'REJECTED_ORDER',
  'T1', 'SL_TO_COST', 'T2', 'SL_TO_T1', 'T3', 'SL_HIT', 'EXIT',
  'OPPOSITE_SIGNAL', 'BROKER_FAILURE', 'AUTOMATION_PAUSE'
]);

export const DEFAULT_NOTIF_PREFS = Object.freeze({
  inAppEnabled: true,
  pushEnabled: false,
  telegramEnabled: false,
  telegramChatId: '',
  emailEnabled: false,
  emailTo: '',
  enabledEvents: Object.fromEntries(NOTIFICATION_EVENTS.map((e) => [e, true]))
});

export class NotificationManager {
  constructor(options = {}) {
    this.workerUrl = (options.workerUrl || '').replace(/\/+$/, '');
    this.apiSecret = options.apiSecret || '';
    this.prefs = this.loadPrefs();
    this.sentIds = new Set();
    this.history = [];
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
    try { localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(this.prefs)); } catch (_) {}
  }

  async requestPushPermission() {
    if (!('Notification' in window)) return { ok: false, reason: 'Browser does not support Notifications.' };
    const perm = await Notification.requestPermission();
    const granted = perm === 'granted';
    this.savePrefs({ pushEnabled: granted });
    return { ok: granted, permission: perm };
  }

  async notify({ eventId, type, title, body, data = {} }) {
    if (!NOTIFICATION_EVENTS.includes(type)) return { ok: false, reason: `Unknown event type: ${type}` };
    if (this.prefs.enabledEvents[type] === false) return { ok: false, skipped: true, reason: 'Event disabled by user.' };

    const dedupKey = eventId || `${type}_${title}_${Math.floor(Date.now() / 5000)}`;
    if (this.sentIds.has(dedupKey)) {
      return { ok: false, duplicate: true, reason: 'Duplicate notification suppressed.' };
    }
    this.sentIds.add(dedupKey);

    const record = { id: dedupKey, type, title, body, timestamp: Date.now(), channels: [] };

    // 1. In-App notification
    if (this.prefs.inAppEnabled) {
      record.channels.push('IN_APP');
      if (typeof this.onInApp === 'function') this.onInApp(record);
    }

    // 2. PWA / Browser Push notification via Service Worker
    if (this.prefs.pushEnabled && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, { body, tag: dedupKey, icon: './assets/icon.svg', data });
        } else {
          new Notification(title, { body, tag: dedupKey });
        }
        record.channels.push('PUSH');
      } catch (_) {}
    }

    // 3. Backend Worker dispatch (Telegram & Email — secrets remain strictly in Worker)
    if (this.workerUrl && (this.prefs.telegramEnabled || this.prefs.emailEnabled)) {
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
            telegram: this.prefs.telegramEnabled ? { chatId: this.prefs.telegramChatId } : null,
            email: this.prefs.emailEnabled ? { to: this.prefs.emailTo } : null
          })
        });
        if (res.ok) {
          const out = await res.json();
          if (out.telegram?.ok) record.channels.push('TELEGRAM');
          if (out.email?.ok) record.channels.push('EMAIL');
        }
      } catch (_) {}
    }

    this.history.unshift(record);
    if (this.history.length > 100) this.history.length = 100;
    return { ok: true, record };
  }
}
