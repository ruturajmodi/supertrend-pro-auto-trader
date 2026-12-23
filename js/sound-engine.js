// js/sound-engine.js — v2.3.0
// Zero-dependency Web Audio API polyphonic chime/tune synthesizer + Android haptic vibration.
// Auto-unlocks AudioContext on first user gesture so sound tunes always play reliably.

const SOUND_PREFS_KEY = 'st_pro_sound_prefs_v1';

export const SOUND_PACKS = Object.freeze({
  FINTECH: {
    name: 'Fintech Chime (Default)',
    wave: 'triangle',
    tunes: {
      SIGNAL:        [[523.25, 0, 0.14], [659.25, 0.11, 0.18]],
      STRONG_SIGNAL: [[523.25, 0, 0.11], [659.25, 0.09, 0.11], [783.99, 0.18, 0.14], [1046.5, 0.28, 0.26]],
      ENTRY:         [[587.33, 0, 0.10], [880.00, 0.09, 0.20]],
      TARGET:        [[659.25, 0, 0.09], [783.99, 0.08, 0.09], [987.77, 0.16, 0.12], [1318.5, 0.25, 0.28]],
      SL_HIT:        [[392.00, 0, 0.16], [311.13, 0.15, 0.26]],
      REVERSAL:      [[440.00, 0, 0.11], [587.33, 0.10, 0.11], [880.00, 0.20, 0.22]],
      ERROR:         [[261.63, 0, 0.15], [233.08, 0.15, 0.22]]
    }
  },
  BELL: {
    name: 'Classic Trading Bell',
    wave: 'sine',
    tunes: {
      SIGNAL:        [[880.00, 0, 0.22], [1174.66, 0.14, 0.28]],
      STRONG_SIGNAL: [[880.00, 0, 0.16], [1108.73, 0.12, 0.16], [1318.51, 0.24, 0.34]],
      ENTRY:         [[783.99, 0, 0.14], [1046.50, 0.11, 0.24]],
      TARGET:        [[1046.50, 0, 0.14], [1318.51, 0.11, 0.14], [1567.98, 0.22, 0.34]],
      SL_HIT:        [[440.00, 0, 0.20], [349.23, 0.18, 0.30]],
      REVERSAL:      [[659.25, 0, 0.14], [880.00, 0.12, 0.14], [659.25, 0.24, 0.22]],
      ERROR:         [[329.63, 0, 0.18], [261.63, 0.18, 0.26]]
    }
  },
  MARIMBA: {
    name: 'Soft Marimba',
    wave: 'sine',
    tunes: {
      SIGNAL:        [[392.00, 0, 0.12], [523.25, 0.09, 0.16]],
      STRONG_SIGNAL: [[392.00, 0, 0.09], [493.88, 0.08, 0.09], [587.33, 0.16, 0.10], [783.99, 0.24, 0.22]],
      ENTRY:         [[440.00, 0, 0.10], [659.25, 0.09, 0.18]],
      TARGET:        [[523.25, 0, 0.09], [659.25, 0.08, 0.09], [783.99, 0.16, 0.10], [1046.50, 0.24, 0.26]],
      SL_HIT:        [[329.63, 0, 0.14], [246.94, 0.13, 0.22]],
      REVERSAL:      [[392.00, 0, 0.10], [523.25, 0.09, 0.10], [659.25, 0.18, 0.20]],
      ERROR:         [[246.94, 0, 0.14], [196.00, 0.14, 0.20]]
    }
  },
  TERMINAL: {
    name: 'Pro Terminal Beep',
    wave: 'square',
    tunes: {
      SIGNAL:        [[920, 0, 0.07], [1160, 0.09, 0.09]],
      STRONG_SIGNAL: [[920, 0, 0.06], [1160, 0.08, 0.06], [1480, 0.16, 0.12]],
      ENTRY:         [[1040, 0, 0.08], [1320, 0.10, 0.10]],
      TARGET:        [[1100, 0, 0.06], [1380, 0.08, 0.06], [1760, 0.16, 0.14]],
      SL_HIT:        [[420, 0, 0.12], [320, 0.14, 0.16]],
      REVERSAL:      [[800, 0, 0.07], [1200, 0.09, 0.07], [800, 0.18, 0.09]],
      ERROR:         [[300, 0, 0.12], [220, 0.14, 0.16]]
    }
  }
});

const EVENT_TO_TUNE = {
  NEW_SIGNAL: 'SIGNAL',
  STRONG_SIGNAL: 'STRONG_SIGNAL',
  ENTRY: 'ENTRY',
  T1: 'TARGET',
  SL_TO_COST: 'TARGET',
  T2: 'TARGET',
  SL_TO_T1: 'TARGET',
  T3: 'TARGET',
  EXIT: 'ENTRY',
  TRADE_CLOSED: 'ENTRY',
  SL_HIT: 'SL_HIT',
  REVERSAL: 'REVERSAL',
  OPPOSITE_SIGNAL: 'REVERSAL',
  REJECTED_ORDER: 'ERROR',
  BROKER_FAILURE: 'ERROR',
  BROKER_DISCONNECTED: 'ERROR',
  DAILY_LOSS_LIMIT: 'SL_HIT',
  AUTOMATION_PAUSE: 'ERROR'
};

const VIBRATE_PATTERNS = {
  SIGNAL: [70, 40, 70],
  STRONG_SIGNAL: [90, 40, 90, 40, 140],
  ENTRY: [80, 50, 100],
  TARGET: [60, 35, 60, 35, 160],
  SL_HIT: [220, 80, 220],
  REVERSAL: [100, 50, 100, 50, 100],
  ERROR: [180, 60, 180]
};

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.prefs = this.loadPrefs();
    this._bindUnlock();
  }

  loadPrefs() {
    const def = { enabled: true, pack: 'FINTECH', volume: 0.75, vibrate: true };
    try {
      const raw = localStorage.getItem(SOUND_PREFS_KEY);
      if (raw) return { ...def, ...JSON.parse(raw) };
    } catch (_) {}
    return def;
  }

  savePrefs(patch = {}) {
    this.prefs = { ...this.prefs, ...patch };
    try { localStorage.setItem(SOUND_PREFS_KEY, JSON.stringify(this.prefs)); } catch (_) {}
  }

  _bindUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      this.unlock();
      if (this.unlocked) {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!this.ctx) this.ctx = new AC();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = this.ctx.state !== 'closed';
      return true;
    } catch (_) {
      return false;
    }
  }

  playForEvent(eventType) {
    const tuneKey = EVENT_TO_TUNE[eventType] || 'SIGNAL';
    return this.playTune(tuneKey);
  }

  playTune(tuneKey = 'SIGNAL', forcePlay = false) {
    if (!forcePlay && !this.prefs.enabled) return false;

    if (this.prefs.vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(VIBRATE_PATTERNS[tuneKey] || [70]); } catch (_) {}
    }

    try {
      this.unlock();
      if (!this.ctx) return false;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});

      const pack = SOUND_PACKS[this.prefs.pack] || SOUND_PACKS.FINTECH;
      const notes = pack.tunes[tuneKey] || pack.tunes.SIGNAL;
      const vol = Math.max(0.02, Math.min(1, Number(this.prefs.volume) ?? 0.75)) * (pack.wave === 'square' ? 0.18 : 0.34);
      const now = this.ctx.currentTime + 0.01;

      notes.forEach(([freq, offset, dur]) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = pack.wave;
        osc.frequency.setValueAtTime(freq, now + offset);

        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(vol, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      });
      return true;
    } catch (_) {
      return false;
    }
  }
}
