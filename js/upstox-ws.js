// js/upstox-ws.js — Upstox Market Data Feed V3 WebSocket + Pure-JS Protobuf Decoder (v4.6.0)
// - Lightweight `ltpc` mode for Trade-List Spot, Option Chain & Open Positions (up to 5,000 keys)
// - On-Demand `full` mode ONLY for the single contract open inside the Order Ticket (5-level Bid/Ask Depth + Greeks)
// - Decodes `ctsVwap` (last 30-min Expiry Settlement VWAP) for 15:00-15:45 IST 0-DTE tracking

class ProtoReader {
  constructor(bytes, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = start;
    this.end = end;
  }
  readVarintBigInt() {
    let result = 0n, shift = 0n;
    while (this.pos < this.end) {
      const b = this.bytes[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) break;
    }
    return result;
  }
  readVarint() { return Number(this.readVarintBigInt()); }
  readDouble() {
    if (this.pos + 8 > this.end) { this.pos = this.end; return NaN; }
    const val = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    return val;
  }
  readFloat() {
    if (this.pos + 4 > this.end) { this.pos = this.end; return NaN; }
    const val = this.dv.getFloat32(this.pos, true);
    this.pos += 4;
    return val;
  }
  readLengthSlice() {
    const len = this.readVarint();
    const start = this.pos;
    const end = Math.min(this.end, start + Math.max(0, len));
    this.pos = end;
    return { start, end };
  }
  readString() {
    const { start, end } = this.readLengthSlice();
    return new TextDecoder('utf-8').decode(this.bytes.subarray(start, end));
  }
  skip(wireType) {
    if (wireType === 0) this.readVarintBigInt();
    else if (wireType === 1) this.pos = Math.min(this.end, this.pos + 8);
    else if (wireType === 2) this.readLengthSlice();
    else if (wireType === 5) this.pos = Math.min(this.end, this.pos + 4);
    else this.pos = this.end;
  }
}

function decodeLTPC(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  const out = {};
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 1) out.ltp = r.readDouble();
    else if (field === 2 && wire === 0) out.ltt = r.readVarint();
    else if (field === 3 && wire === 0) out.ltq = r.readVarint();
    else if (field === 4 && wire === 1) out.cp = r.readDouble();
    else if (field === 5 && wire === 1) out.iep = r.readDouble();
    else if (field === 6 && wire === 1) out.ctsVwap = r.readDouble();
    else r.skip(wire);
  }
  return out;
}

function decodeQuoteLevel(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  const q = { bidQ: 0, bidP: 0, askQ: 0, askP: 0 };
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 0) q.bidQ = r.readVarint();
    else if (field === 2 && wire === 1) q.bidP = r.readDouble();
    else if (field === 3 && wire === 0) q.askQ = r.readVarint();
    else if (field === 4 && wire === 1) q.askP = r.readDouble();
    else r.skip(wire);
  }
  return q;
}

function decodeMarketLevel(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  const levels = [];
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 2) {
      const sl = r.readLengthSlice();
      levels.push(decodeQuoteLevel(bytes, sl.start, sl.end));
    } else r.skip(wire);
  }
  return levels;
}

function decodeOptionGreeks(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  const g = {};
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 1) g.delta = r.readDouble();
    else if (field === 2 && wire === 1) g.theta = r.readDouble();
    else if (field === 3 && wire === 1) g.gamma = r.readDouble();
    else if (field === 4 && wire === 1) g.vega = r.readDouble();
    else if (field === 5 && wire === 1) g.rho = r.readDouble();
    else r.skip(wire);
  }
  return g;
}

function decodeMarketFullFeed(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  const out = {};
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 2) {
      const sl = r.readLengthSlice();
      Object.assign(out, decodeLTPC(bytes, sl.start, sl.end));
    } else if (field === 2 && wire === 2) {
      const sl = r.readLengthSlice();
      out.depth = decodeMarketLevel(bytes, sl.start, sl.end);
    } else if (field === 3 && wire === 2) {
      const sl = r.readLengthSlice();
      out.greeks = decodeOptionGreeks(bytes, sl.start, sl.end);
    } else if (field === 5 && wire === 1) {
      out.atp = r.readDouble();
    } else if (field === 6 && wire === 0) {
      out.vtt = r.readVarint();
    } else if (field === 7 && wire === 1) {
      out.oi = r.readDouble();
    } else if (field === 8 && wire === 1) {
      out.iv = r.readDouble();
    } else if (field === 9 && wire === 1) {
      out.tbq = r.readDouble();
    } else if (field === 10 && wire === 1) {
      out.tsq = r.readDouble();
    } else {
      r.skip(wire);
    }
  }
  return out;
}

function decodeSubMessageLTPC(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 2) {
      const sl = r.readLengthSlice();
      return decodeLTPC(bytes, sl.start, sl.end);
    }
    r.skip(wire);
  }
  return null;
}

function decodeFeed(bytes, start, end) {
  const r = new ProtoReader(bytes, start, end);
  let out = null;
  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 2) {
      const sl = r.readLengthSlice();
      out = decodeLTPC(bytes, sl.start, sl.end);
    } else if (field === 2 && wire === 2) {
      const sl = r.readLengthSlice();
      const fr = new ProtoReader(bytes, sl.start, sl.end);
      while (fr.pos < fr.end) {
        const fTag = fr.readVarint();
        if (!fTag) break;
        const ff = fTag >>> 3, fw = fTag & 7;
        if (ff === 1 && fw === 2) {
          const sub = fr.readLengthSlice();
          out = decodeMarketFullFeed(bytes, sub.start, sub.end);
        } else if (ff === 2 && fw === 2) {
          const sub = fr.readLengthSlice();
          out = decodeSubMessageLTPC(bytes, sub.start, sub.end);
        } else fr.skip(fw);
      }
    } else if (field === 3 && wire === 2) {
      const sl = r.readLengthSlice();
      out = decodeSubMessageLTPC(bytes, sl.start, sl.end);
    } else {
      r.skip(wire);
    }
  }
  return out;
}

export function decodeUpstoxV3FeedFrame(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const r = new ProtoReader(bytes, 0, bytes.length);
  const res = { type: 0, currentTs: Date.now(), feeds: {} };

  while (r.pos < r.end) {
    const tag = r.readVarint();
    if (!tag) break;
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 0) {
      res.type = r.readVarint();
    } else if (field === 2 && wire === 2) {
      const entry = r.readLengthSlice();
      const er = new ProtoReader(bytes, entry.start, entry.end);
      let key = '', feedData = null;
      while (er.pos < er.end) {
        const eTag = er.readVarint();
        if (!eTag) break;
        const ef = eTag >>> 3, ew = eTag & 7;
        if (ef === 1 && ew === 2) key = er.readString();
        else if (ef === 2 && ew === 2) {
          const fSl = er.readLengthSlice();
          feedData = decodeFeed(bytes, fSl.start, fSl.end);
        } else er.skip(ew);
      }
      if (key && feedData && (Number.isFinite(feedData.ltp) || Array.isArray(feedData.depth))) {
        res.feeds[key] = feedData;
      }
    } else if (field === 3 && wire === 0) {
      res.currentTs = r.readVarint() || Date.now();
    } else {
      r.skip(wire);
    }
  }
  return res;
}

export class UpstoxV3WebSocketClient {
  constructor({ onTicks = null, onStateChange = null } = {}) {
    this.onTicks = onTicks;
    this.onStateChange = onStateChange;
    this.ws = null;
    this.state = 'disconnected';
    this.detail = 'Not started';
    this.workerUrl = '';
    this.apiSecret = '';
    this.subscribedKeys = new Set();
    this.desiredKeys = new Set();
    this.fullDepthKey = null;
    this.onFullDepth = null;
    this.enabled = true;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.lastTickAt = 0;
    this.tickCount = 0;
  }

  _setState(next, detail = '') {
    this.state = next;
    this.detail = detail;
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({ state: next, detail, tickCount: this.tickCount, lastTickAt: this.lastTickAt });
    }
  }

  isLiveConnected() {
    return this.state === 'connected' && this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  setConfig({ workerUrl = '', apiSecret = '', enabled = true } = {}) {
    this.workerUrl = String(workerUrl || '').replace(/\/+$/, '');
    this.apiSecret = String(apiSecret || '');
    this.enabled = Boolean(enabled);
    if (!this.enabled) this.disconnect('Disabled by user');
  }

  async connect(keys = []) {
    if (!this.enabled || !this.workerUrl) return false;
    if (Array.isArray(keys) && keys.length) {
      keys.forEach((k) => { if (k) this.desiredKeys.add(k); });
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.syncKeys(Array.from(this.desiredKeys));
      return true;
    }

    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this._setState('connecting', 'Authorizing Upstox V3 WebSocket…');

    try {
      const headers = {};
      if (this.apiSecret) headers['X-API-Key'] = this.apiSecret;
      const res = await fetch(`${this.workerUrl}/api/upstox/ws-authorize`, { headers, cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok || !d.authorizedRedirectUri) {
        this._setState('fallback', d.error || `WS Auth HTTP ${res.status} — HTTP Poller active`);
        return false;
      }

      const ws = new WebSocket(d.authorizedRedirectUri);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.subscribedKeys.clear();
        this._setState('connected', 'Upstox V3 Live Stream (wss://)');
        if (this.desiredKeys.size) this._sendSub('sub', Array.from(this.desiredKeys), 'ltpc');
        if (this.fullDepthKey) this._sendSub('sub', [this.fullDepthKey], 'full');
      };

      ws.onmessage = async (evt) => {
        try {
          let buf = evt.data;
          if (buf instanceof Blob) buf = await buf.arrayBuffer();
          let decoded = null;
          if (typeof buf === 'string') {
            decoded = JSON.parse(buf);
          } else if (buf instanceof ArrayBuffer && buf.byteLength > 0) {
            decoded = decodeUpstoxV3FeedFrame(buf);
          }
          if (decoded?.feeds && Object.keys(decoded.feeds).length) {
            this.tickCount++;
            this.lastTickAt = Date.now();
            if (this.fullDepthKey && typeof this.onFullDepth === 'function') {
              const normFull = this.fullDepthKey.replace(':', '|');
              for (const [rk, fd] of Object.entries(decoded.feeds)) {
                if (rk.replace(':', '|') === normFull && (Array.isArray(fd?.depth) || Number.isFinite(fd?.ltp))) {
                  this.onFullDepth(fd);
                }
              }
            }
            if (typeof this.onTicks === 'function') {
              this.onTicks(decoded.feeds, decoded.currentTs || Date.now());
            }
          }
        } catch (_) {}
      };

      ws.onerror = () => {};
      ws.onclose = (evt) => {
        const wasOpen = this.state === 'connected';
        this.ws = null;
        this.subscribedKeys.clear();
        if (!this.enabled) {
          this._setState('disconnected', 'WebSocket OFF (HTTP Poller)');
          return;
        }
        this.reconnectAttempts++;
        if (this.reconnectAttempts <= 4) {
          const delayMs = Math.min(15000, 1500 * Math.pow(2, this.reconnectAttempts - 1));
          this._setState('fallback', `${wasOpen ? 'Reconnecting' : 'Fallback HTTP'} (${evt.code || 'closed'})…`);
          this.reconnectTimer = setTimeout(() => {
            if (this.enabled && document.visibilityState === 'visible') this.connect();
          }, delayMs);
        } else {
          this._setState('fallback', 'HTTP Poller active (WS paused after retries)');
        }
      };

      return true;
    } catch (err) {
      this._setState('fallback', `${err.message} — HTTP Poller active`);
      return false;
    }
  }

  _sendSub(method, keys = [], mode = 'ltpc') {
    if (!this.isLiveConnected() || !keys.length) return;
    const payload = {
      guid: `stpro_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      method,
      data: { mode, instrumentKeys: keys.slice(0, 200) }
    };
    try {
      this.ws.send(new TextEncoder().encode(JSON.stringify(payload)));
      if (mode === 'ltpc') {
        if (method === 'sub') keys.forEach((k) => this.subscribedKeys.add(k));
        else if (method === 'unsub') keys.forEach((k) => this.subscribedKeys.delete(k));
      }
    } catch (_) {}
  }

  /**
   * On-Demand 5-Level Depth Stream: subscribes ONLY 1 active order-ticket contract to `full` mode
   * and reverts/unsubscribes immediately on modal close (zero live-tick overhead!).
   */
  subscribeFullDepth(instrumentKey, onDepthCallback) {
    if (!instrumentKey) return;
    const cleanKey = String(instrumentKey).replace(':', '|');
    if (this.fullDepthKey && this.fullDepthKey !== cleanKey) {
      this.unsubscribeFullDepth(this.fullDepthKey);
    }
    this.fullDepthKey = cleanKey;
    this.onFullDepth = onDepthCallback;
    if (this.isLiveConnected()) {
      this._sendSub(this.subscribedKeys.has(cleanKey) ? 'change_mode' : 'sub', [cleanKey], 'full');
    }
  }

  unsubscribeFullDepth(instrumentKey = null) {
    const key = instrumentKey ? String(instrumentKey).replace(':', '|') : this.fullDepthKey;
    if (!key) return;
    if (this.isLiveConnected()) {
      if (this.desiredKeys.has(key)) {
        this._sendSub('change_mode', [key], 'ltpc');
      } else {
        this._sendSub('unsub', [key], 'full');
      }
    }
    if (this.fullDepthKey === key) {
      this.fullDepthKey = null;
      this.onFullDepth = null;
    }
  }

  syncKeys(nextKeys = []) {
    const clean = new Set((nextKeys || []).filter(Boolean).slice(0, 200));
    this.desiredKeys = clean;
    if (!this.isLiveConnected()) return;
    const toSub = [], toUnsub = [];
    for (const k of clean) if (!this.subscribedKeys.has(k)) toSub.push(k);
    for (const k of this.subscribedKeys) if (!clean.has(k) && k !== this.fullDepthKey) toUnsub.push(k);
    if (toUnsub.length) this._sendSub('unsub', toUnsub, 'ltpc');
    if (toSub.length) this._sendSub('sub', toSub, 'ltpc');
  }

  disconnect(reason = 'Disconnected') {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.reconnectAttempts = 0;
    this.fullDepthKey = null;
    this.onFullDepth = null;
    if (this.ws) {
      try { this.ws.close(1000, 'Client disconnect'); } catch (_) {}
      this.ws = null;
    }
    this.subscribedKeys.clear();
    this._setState('disconnected', reason);
  }
}
