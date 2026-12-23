// js/security-lock.js — v2.3.0
// App Lock (Salted SHA-256 PIN) + WebAuthn Platform Biometric (Android Fingerprint / Windows Hello)
// Includes auto-lock on launch, inactivity timer, background tab lock, and safe reset flow.

const LOCK_KEY = 'st_pro_security_lock_v1';

function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function hashPin(pin, salt) {
  const input = `${salt}:${pin}:ST_PRO_LOCK`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', enc);
    return bufToB64(digest);
  }
  // Fallback deterministic hash for non-secure HTTP contexts
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `FNV_${(h >>> 0).toString(16)}`;
}

function randomSalt() {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return bufToB64(b);
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export class AppSecurityLock {
  constructor(options = {}) {
    this.config = this.loadConfig();
    this.isLocked = false;
    this.lastActivity = Date.now();
    this.biometricSupported = false;
    this.onLockChange = typeof options.onLockChange === 'function' ? options.onLockChange : null;
    this._inactivityTimer = null;

    this.checkBiometricSupport();
    this._bindActivityTrackers();
  }

  loadConfig() {
    const def = {
      enabled: false,
      pinHash: null,
      salt: null,
      pinLength: 4,
      biometricEnabled: false,
      biometricCredId: null,
      autoLockMinutes: 5, // 0 = off, 1, 5, 15, 30
      lockOnBackground: false
    };
    try {
      const raw = localStorage.getItem(LOCK_KEY);
      if (raw) return { ...def, ...JSON.parse(raw) };
    } catch (_) {}
    return def;
  }

  saveConfig() {
    try { localStorage.setItem(LOCK_KEY, JSON.stringify(this.config)); } catch (_) {}
  }

  async checkBiometricSupport() {
    try {
      if (typeof window !== 'undefined' && window.PublicKeyCredential && typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
        this.biometricSupported = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      } else {
        this.biometricSupported = false;
      }
    } catch (_) {
      this.biometricSupported = false;
    }
    return this.biometricSupported;
  }

  async setupPin(pin) {
    const clean = String(pin || '').trim();
    if (!/^\d{4,6}$/.test(clean)) {
      return { ok: false, reason: 'PIN must be 4 to 6 numeric digits.' };
    }
    const salt = randomSalt();
    const pinHash = await hashPin(clean, salt);
    this.config.salt = salt;
    this.config.pinHash = pinHash;
    this.config.pinLength = clean.length;
    this.config.enabled = true;
    this.saveConfig();
    this.unlock();
    return { ok: true };
  }

  async verifyPin(pin) {
    if (!this.config.enabled || !this.config.pinHash || !this.config.salt) return { ok: true };
    const hashed = await hashPin(String(pin || '').trim(), this.config.salt);
    if (hashed === this.config.pinHash) {
      this.unlock();
      return { ok: true };
    }
    return { ok: false, reason: 'Incorrect PIN. Please try again.' };
  }

  async disableLock(currentPin) {
    if (this.config.enabled && this.config.pinHash) {
      const check = await this.verifyPin(currentPin);
      if (!check.ok) return check;
    }
    this.config.enabled = false;
    this.config.pinHash = null;
    this.config.salt = null;
    this.config.biometricEnabled = false;
    this.config.biometricCredId = null;
    this.saveConfig();
    this.unlock();
    return { ok: true };
  }

  forceResetLock() {
    this.config.enabled = false;
    this.config.pinHash = null;
    this.config.salt = null;
    this.config.biometricEnabled = false;
    this.config.biometricCredId = null;
    this.saveConfig();
    this.unlock();
  }

  setPolicy({ autoLockMinutes, lockOnBackground }) {
    if (autoLockMinutes !== undefined) this.config.autoLockMinutes = Math.max(0, Number(autoLockMinutes) || 0);
    if (lockOnBackground !== undefined) this.config.lockOnBackground = Boolean(lockOnBackground);
    this.saveConfig();
  }

  async registerBiometric() {
    if (!this.config.enabled || !this.config.pinHash) {
      return { ok: false, reason: 'Set a 4–6 digit PIN first as fallback before enabling Fingerprint Lock.' };
    }
    if (!window.isSecureContext || !navigator.credentials || !window.PublicKeyCredential) {
      return { ok: false, reason: 'Biometric / Fingerprint Lock requires HTTPS (works on GitHub Pages & localhost).' };
    }
    const available = await this.checkBiometricSupport();
    if (!available) {
      return { ok: false, reason: 'No built-in Fingerprint / FaceID / Windows Hello sensor detected on this device.' };
    }

    try {
      const challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);
      const userId = new Uint8Array(16);
      crypto.getRandomValues(userId);

      const cred = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'Supertrend Pro Auto Trader' },
          user: {
            id: userId,
            name: 'trader@st-pro.local',
            displayName: 'ST Pro Trader'
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },   // ES256
            { type: 'public-key', alg: -257 }  // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred'
          },
          timeout: 60000
        }
      });

      if (!cred || !cred.rawId) return { ok: false, reason: 'Biometric enrollment was cancelled.' };
      this.config.biometricCredId = bufToB64(cred.rawId);
      this.config.biometricEnabled = true;
      this.saveConfig();
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err?.message || 'Biometric registration cancelled or unsupported.' };
    }
  }

  disableBiometric() {
    this.config.biometricEnabled = false;
    this.config.biometricCredId = null;
    this.saveConfig();
  }

  async authenticateBiometric() {
    if (!this.config.biometricEnabled || !this.config.biometricCredId) {
      return { ok: false, reason: 'Fingerprint Lock is not registered.' };
    }
    if (!window.isSecureContext || !navigator.credentials) {
      return { ok: false, reason: 'Biometric verification requires HTTPS.' };
    }
    try {
      const challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);
      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [{
            type: 'public-key',
            id: b64ToBuf(this.config.biometricCredId),
            transports: ['internal']
          }],
          userVerification: 'required',
          timeout: 60000
        }
      });
      if (assertion) {
        this.unlock();
        return { ok: true };
      }
      return { ok: false, reason: 'Biometric verification failed.' };
    } catch (err) {
      return { ok: false, reason: err?.name === 'NotAllowedError' ? 'Fingerprint cancelled — enter PIN.' : (err?.message || 'Fingerprint failed.') };
    }
  }

  lockNow() {
    if (!this.config.enabled || !this.config.pinHash) return false;
    this.isLocked = true;
    if (this.onLockChange) this.onLockChange(true);
    return true;
  }

  unlock() {
    this.isLocked = false;
    this.lastActivity = Date.now();
    if (this.onLockChange) this.onLockChange(false);
  }

  shouldLockOnBoot() {
    return Boolean(this.config.enabled && this.config.pinHash);
  }

  _bindActivityTrackers() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const touch = () => { if (!this.isLocked) this.lastActivity = Date.now(); };
    ['pointerdown', 'keydown', 'scroll'].forEach((evt) => window.addEventListener(evt, touch, { passive: true }));

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && this.config.enabled && this.config.lockOnBackground) {
        this.lockNow();
      }
    });

    this._inactivityTimer = setInterval(() => {
      if (!this.config.enabled || this.isLocked || !this.config.autoLockMinutes) return;
      const idleMs = Date.now() - this.lastActivity;
      if (idleMs >= this.config.autoLockMinutes * 60 * 1000) {
        this.lockNow();
      }
    }, 15000);
  }
}
