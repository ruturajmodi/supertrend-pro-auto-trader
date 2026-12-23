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
            icon: './assets/icon.svg',
            badge: './assets/icon.svg',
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
      new Notification(title, { body, tag: dedupKey, icon: './assets/icon.svg' });
      return true;
    } catch (_) {
      return false;
    }
  }

  async notify({ eventId, type, title, body, data = {}, localOnly = false }) {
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
    if (!localOnly && this.workerUrl && (this.prefs.telegramEnabled || this.prefs.emailEnabled)) {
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
    this.unreadCount++;
    if (this.history.length > 100) this.history.length = 100;
    return { ok: true, record };
  }
}
