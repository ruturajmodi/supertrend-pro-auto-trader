// Cloudflare Worker (Production v4.7.1):
// - True 24x7 Closed-App Cloud Background Trading Engine (Cron Trigger `* * * * *`):
//   Runs Supertrend Pro V2 + chosen SL model on your synced Index Spot Trading List,
//   executes new Paper/Live trades into D1, trails Spot SL (T1->Cost, T2->T1, T3/SL/15:15 EOD Exit),
//   and dispatches closed-app notifications (Telegram + ntfy Push + Web Push VAPID + Email)!
// - Timestamp-guarded D1 trade sync so stale browser tabs NEVER overwrite Cloud Cron exits.
// - Real Upstox Free API (v2/v3 Analytics Token): Live Quotes V3, Historical+Intraday Candles V3, and Put/Call Option Chain + Greeks.
// - Sahi Trade API v1 Read-Only Direct + Mandatory Static-IP Execution Gateway.

const SAHI_DIRECT_BASE = 'https://direct.sahi.com/v1';
const UPSTOX_BASE = 'https://api.upstox.com';

const INDEX_META = {
  NIFTY:      { yahoo: '^NSEI',                exchange: 'NSE', fnoExch: 'NFO', lotSize: 65,  strikeStep: 50 },
  BANKNIFTY:  { yahoo: '^NSEBANK',             exchange: 'NSE', fnoExch: 'NFO', lotSize: 30,  strikeStep: 100 },
  FINNIFTY:   { yahoo: 'NIFTY_FIN_SERVICE.NS', exchange: 'NSE', fnoExch: 'NFO', lotSize: 60,  strikeStep: 50 },
  SENSEX:     { yahoo: '^BSESN',               exchange: 'BSE', fnoExch: 'BFO', lotSize: 25,  strikeStep: 100 },
  MIDCPNIFTY: { yahoo: 'NIFTY_MID_SELECT.NS',  exchange: 'NSE', fnoExch: 'NFO', lotSize: 120, strikeStep: 25 }
};


const INDIAN_MARKET_HOLIDAYS = {
  '2026-01-26': 'Republic Day', '2026-03-03': 'Holi', '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti', '2026-04-03': 'Good Friday', '2026-04-14': 'Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day', '2026-05-28': 'Bakri Id', '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi', '2026-10-02': 'Gandhi Jayanti', '2026-10-20': 'Dussehra',
  '2026-11-10': 'Diwali-Balipratipada', '2026-11-24': 'Guru Nanak Jayanti', '2026-12-25': 'Christmas',
  '2027-01-26': 'Republic Day', '2027-03-06': 'Mahashivratri', '2027-03-10': 'Eid-Ul-Fitr (Ramzan Eid)',
  '2027-03-22': 'Holi', '2027-03-26': 'Good Friday', '2027-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2027-04-15': 'Shri Ram Navami', '2027-04-19': 'Shri Mahavir Jayanti', '2027-05-01': 'Maharashtra Day',
  '2027-05-17': 'Bakri Eid (Eid-ul-Zuha)', '2027-06-16': 'Muharram', '2027-08-15': 'Independence Day',
  '2027-09-04': 'Ganesh Chaturthi', '2027-10-02': 'Gandhi Jayanti', '2027-10-09': 'Dussehra',
  '2027-10-29': 'Diwali-Laxmi Pujan (Muhurat Trading)', '2027-10-30': 'Diwali-Balipratipada',
  '2027-11-14': 'Guru Nanak Jayanti', '2027-12-25': 'Christmas'
};
const SYMBOL_QUOTE_CACHE = new Map(); // yahooSym -> { ts, data }
const SYMBOL_CACHE_TTL_MS = 900;
const YAHOO_TO_UPSTOX = {
  '^NSEI': 'NSE_INDEX|Nifty 50',
  '^NSEBANK': 'NSE_INDEX|Nifty Bank',
  'NIFTY_FIN_SERVICE.NS': 'NSE_INDEX|Nifty Fin Service',
  '^BSESN': 'BSE_INDEX|SENSEX',
  'NIFTY_MID_SELECT.NS': 'NSE_INDEX|NIFTY MID SELECT',
  '^INDIAVIX': 'NSE_INDEX|India VIX',
  'RELIANCE.NS': 'NSE_EQ|INE002A01018',
  'HDFCBANK.NS': 'NSE_EQ|INE040A01034',
  'ICICIBANK.NS': 'NSE_EQ|INE090A01021',
  'INFY.NS': 'NSE_EQ|INE009A01021',
  'TCS.NS': 'NSE_EQ|INE467B01029',
  'SBIN.NS': 'NSE_EQ|INE062A01020',
  'AXISBANK.NS': 'NSE_EQ|INE238A01034',
  'LT.NS': 'NSE_EQ|INE018A01030'
};
const SYMBOL_TO_UPSTOX_INDEX = {
  NIFTY: 'NSE_INDEX|Nifty 50',
  BANKNIFTY: 'NSE_INDEX|Nifty Bank',
  FINNIFTY: 'NSE_INDEX|Nifty Fin Service',
  SENSEX: 'BSE_INDEX|SENSEX',
  MIDCPNIFTY: 'NSE_INDEX|NIFTY MID SELECT',
  INDIAVIX: 'NSE_INDEX|India VIX'
};

const QUOTE_CACHE = new Map();
const UPSTOX_QUOTE_CACHE = new Map();
const QUOTE_CACHE_TTL_MS = 350;
const SCRIP_CACHE = new Map();
const SCRIP_CACHE_TTL_MS = 10 * 60 * 1000;
const OI_BASE_CACHE = new Map();
const NSE_OC_CACHE = new Map();
const UPSTOX_EXPIRY_CACHE = new Map();
const RUNTIME_CHART_SENT = new Set();
let runtimeFuturesMap = null; // key -> { ts, payload }
const NSE_OC_CACHE_TTL_MS = 8000;
let runtimeUpstoxToken = null;

export class TradeCoordinator {
  constructor(state) { this.state = state; }
  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === '/lock' && request.method === 'POST') {
      const { instrument, owner } = await request.json();
      const key = `lock:${instrument}`;
      const existing = await this.state.storage.get(key);
      if (existing && existing.expiresAt > Date.now() && existing.owner !== owner) {
        return Response.json({ ok: false, reason: 'Instrument locked by another execution' }, { status: 409 });
      }
      await this.state.storage.put(key, { owner, expiresAt: Date.now() + 15000 });
      return Response.json({ ok: true });
    }
    if (u.pathname === '/unlock' && request.method === 'POST') {
      const { instrument } = await request.json();
      await this.state.storage.delete(`lock:${instrument}`);
      return Response.json({ ok: true });
    }
    return Response.json({ ok: true, coordinator: 'TradeCoordinator' });
  }
}

function checkAuth(request, env) {
  if (!env?.APP_API_SECRET) return true;
  return (request.headers.get('X-API-Key') || '') === env.APP_API_SECRET;
}

async function kvGet(env, key, fallback = null) {
  if (!env?.DB) return fallback;
  try {
    const row = await env.DB.prepare('SELECT v FROM app_kv WHERE k = ?').bind(key).first();
    return row?.v ? JSON.parse(row.v) : fallback;
  } catch (_) { return fallback; }
}

async function kvSet(env, key, val) {
  if (!env?.DB) return false;
  try {
    await env.DB.prepare('INSERT OR REPLACE INTO app_kv (k, v, updated_at) VALUES (?, ?, ?)')
      .bind(key, JSON.stringify(val), Date.now()).run();
    return true;
  } catch (_) { return false; }
}

async function logAudit(env, source, message) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare('INSERT INTO error_logs (source, message, created_at) VALUES (?, ?, ?)')
      .bind(source, String(message).slice(0, 500), Date.now()).run();
  } catch (_) {}
}

async function getUpstoxToken(env) {
  if (runtimeUpstoxToken?.token && (!runtimeUpstoxToken.expiresAt || runtimeUpstoxToken.expiresAt > Date.now())) {
    return runtimeUpstoxToken.token;
  }
  const saved = await kvGet(env, 'upstox_token_store', null);
  if (saved?.token && (!saved.expiresAt || saved.expiresAt > Date.now())) {
    runtimeUpstoxToken = saved;
    return saved.token;
  }
  return (env?.UPSTOX_ANALYTICS_TOKEN || env?.UPSTOX_ACCESS_TOKEN || '').trim();
}

const UPSTOX_CANDLE_CACHE = new Map(); // cacheKey -> { ts, payload }

let _GLOBAL_BRIEF_CACHE = null; // { ts, data }
async function fetchUpstoxGlobalBrief(env, force = false) {
  if (!force && _GLOBAL_BRIEF_CACHE && (Date.now() - _GLOBAL_BRIEF_CACHE.ts) < 60000) {
    return { ..._GLOBAL_BRIEF_CACHE.data, cached: true };
  }
  const token = await getUpstoxToken(env);
  if (!token) return { ok: false, error: 'Upstox token not configured.' };
  const keys = ['GLOBAL_INDEX|SGX NIFTY', 'NSE_INDEX|Nifty 50', 'NSE_INDEX|India VIX', 'GLOBAL_INDICATOR|BZUSD'];
  const batch = await fetchUpstoxBatchLtp(env, keys).catch(() => null);
  if (!batch) return { ok: false, error: 'Upstox Global/Index batch LTP unavailable.' };

  const gift = batch['GLOBAL_INDEX|SGX NIFTY'] || null;
  const nifty = batch['NSE_INDEX|Nifty 50'] || null;
  const vix = batch['NSE_INDEX|India VIX'] || null;
  const brent = batch['GLOBAL_INDICATOR|BZUSD'] || null;

  const niftyRef = Number(nifty?.prevClose || nifty?.ltp || 0);
  const giftLtp = Number(gift?.ltp || 0);
  const gapPts = (giftLtp > 0 && niftyRef > 0) ? Number((giftLtp - niftyRef).toFixed(1)) : null;
  const gapPct = (gapPts !== null && niftyRef > 0) ? Number(((gapPts / niftyRef) * 100).toFixed(2)) : null;
  const gapTag = gapPts === null ? 'UNAVAILABLE'
    : gapPts >= 45 ? 'GAP UP'
    : gapPts <= -45 ? 'GAP DOWN'
    : 'FLAT OPEN';

  const data = {
    ok: true,
    giftNifty: gift ? { ltp: gift.ltp, prevClose: gift.prevClose, change: gift.change, changePct: gift.changePct } : null,
    niftySpot: nifty ? { ltp: nifty.ltp, prevClose: nifty.prevClose, change: nifty.change, changePct: nifty.changePct } : null,
    indiaVix: vix ? { ltp: vix.ltp, changePct: vix.changePct } : null,
    brentOil: brent ? { ltp: brent.ltp, changePct: brent.changePct } : null,
    gapPts,
    gapPct,
    gapTag,
    timestamp: Date.now()
  };
  _GLOBAL_BRIEF_CACHE = { ts: Date.now(), data };
  return data;
}


function upstoxHeaders(token) {
  return {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'SupertrendProWorkstation/4.2.2'
  };
}

/* ---------- Closed-App Multi-Channel Notifications (Telegram + ntfy + VAPID Web Push + Email) ---------- */

function b64UrlEncode(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sendWebPushTrigger(env, subscription) {
  if (!subscription?.endpoint || !env?.VAPID_PUBLIC_KEY || !env?.VAPID_PRIVATE_KEY) {
    return { ok: false, reason: 'VAPID keys or subscription not configured' };
  }
  try {
    const pubBytes = b64UrlDecode(env.VAPID_PUBLIC_KEY);
    if (pubBytes.length !== 65 || pubBytes[0] !== 4) {
      return { ok: false, reason: 'Invalid VAPID_PUBLIC_KEY format (expected 65-byte uncompressed P-256)' };
    }
    const x = b64UrlEncode(pubBytes.slice(1, 33));
    const y = b64UrlEncode(pubBytes.slice(33, 65));
    const jwk = { kty: 'EC', crv: 'P-256', x, y, d: env.VAPID_PRIVATE_KEY };
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);

    const aud = new URL(subscription.endpoint).origin;
    const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
    const sub = env.VAPID_SUBJECT || 'mailto:alerts@supertrend-pro.local';

    const hdr = b64UrlEncode(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const pay = b64UrlEncode(new TextEncoder().encode(JSON.stringify({ aud, exp, sub })));
    const unsigned = `${hdr}.${pay}`;
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
    const jwt = `${unsigned}.${b64UrlEncode(sig)}`;

    const res = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
        'TTL': '300',
        'Urgency': 'high',
        'Content-Length': '0'
      }
    });
    return { ok: res.ok || res.status === 201, status: res.status };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

async function sendNtfyPush(topic, title, body, priority = 'high') {
  const clean = String(topic || '').trim().replace(/^https?:\/\/ntfy\.sh\//i, '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!clean) return { ok: false, reason: 'ntfy topic not configured' };
  try {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(clean)}`, {
      method: 'POST',
      headers: {
        'Title': String(title || 'Supertrend Pro').slice(0, 120),
        'Priority': priority,
        'Tags': 'chart_with_upwards_trend'
      },
      body: String(body || '')
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

async function sendTelegram(env, chatId, text, replyMarkup = null) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  const targetChat = String(chatId || env?.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !targetChat) return { ok: false, reason: 'Telegram TELEGRAM_BOT_TOKEN secret or Chat ID not configured.' };
  const bodyObj = { chat_id: targetChat, text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (replyMarkup && typeof replyMarkup === 'object') bodyObj.reply_markup = replyMarkup;
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });
  const d = await res.json().catch(() => ({}));
  return { ok: Boolean(res.ok && d.ok), status: res.status, error: d.description || null, messageId: d.result?.message_id || null };
}

async function answerTelegramCallback(env, callbackQueryId, text = '', showAlert = false) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  if (!token || !callbackQueryId) return;
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text: String(text || '').slice(0, 190), show_alert: Boolean(showAlert) })
  }).catch(() => {});
}

async function editTelegramReplyMarkup(env, chatId, messageId, replyMarkup = null) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId || !messageId) return;
  await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, message_id: messageId, reply_markup: replyMarkup || { inline_keyboard: [] } })
  }).catch(() => {});
}


/* ---------- Pure-JS Zero-Dependency PNG Candlestick Chart Renderer (Cloudflare Worker Native `CompressionStream('deflate')`) ---------- */
const _CRC32_TBL = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function _crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = _CRC32_TBL[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function _pngChunk(typeStr, dataBytes) {
  const len = dataBytes.length;
  const out = new Uint8Array(12 + len);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) out[4 + i] = typeStr.charCodeAt(i);
  out.set(dataBytes, 8);
  const crcInput = out.subarray(4, 8 + len);
  dv.setUint32(8 + len, _crc32(crcInput), false);
  return out;
}

async function _encodeRgbaToPngBlob(width, height, rgba) {
  const stride = width * 4;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  // Native Cloudflare Worker zlib (deflate) stream!
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  writer.write(raw);
  writer.close();
  const compressedBuf = await new Response(cs.readable).arrayBuffer();
  const idatBytes = new Uint8Array(compressedBuf);

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIHDR = _pngChunk('IHDR', ihdr);
  const cIDAT = _pngChunk('IDAT', idatBytes);
  const cIEND = _pngChunk('IEND', new Uint8Array(0));

  const full = new Uint8Array(sig.length + cIHDR.length + cIDAT.length + cIEND.length);
  let off = 0;
  full.set(sig, off); off += sig.length;
  full.set(cIHDR, off); off += cIHDR.length;
  full.set(cIDAT, off); off += cIDAT.length;
  full.set(cIEND, off);
  return new Blob([full], { type: 'image/png' });
}

// Compact crisp 5x7 pixel font for digits, uppercase, punctuation
const _FONT5X7 = {
  '0': [14,17,19,21,25,17,14], '1': [4,12,4,4,4,4,14], '2': [14,17,1,6,8,16,31],
  '3': [30,1,1,14,1,1,30], '4': [2,6,10,18,31,2,2], '5': [31,16,30,1,1,17,14],
  '6': [14,16,30,17,17,17,14], '7': [31,1,2,4,8,8,8], '8': [14,17,17,14,17,17,14],
  '9': [14,17,17,15,1,2,12], 'A': [14,17,17,31,17,17,17], 'B': [30,17,17,30,17,17,30],
  'C': [14,17,16,16,16,17,14], 'D': [30,17,17,17,17,17,30], 'E': [31,16,16,30,16,16,31],
  'F': [31,16,16,30,16,16,16], 'G': [14,17,16,19,17,17,14], 'H': [17,17,17,31,17,17,17],
  'I': [14,4,4,4,4,4,14], 'J': [7,2,2,2,18,18,12], 'K': [17,18,20,24,20,18,17],
  'L': [16,16,16,16,16,16,31], 'M': [17,27,21,21,17,17,17], 'N': [17,25,21,19,17,17,17],
  'O': [14,17,17,17,17,17,14], 'P': [30,17,17,30,16,16,16], 'Q': [14,17,17,17,21,18,13],
  'R': [30,17,17,30,20,18,17], 'S': [14,17,16,14,1,17,14], 'T': [31,4,4,4,4,4,4],
  'U': [17,17,17,17,17,17,14], 'V': [17,17,17,17,17,10,4], 'W': [17,17,17,21,21,27,17],
  'X': [17,17,10,4,10,17,17], 'Y': [17,17,10,4,4,4,4], 'Z': [31,1,2,4,8,16,31],
  '.': [0,0,0,0,0,12,12], ',': [0,0,0,0,0,4,8], ':': [0,12,12,0,12,12,0],
  '-': [0,0,0,31,0,0,0], '+': [0,4,4,31,4,4,0], '/': [1,2,4,4,8,16,0],
  '%': [25,26,4,4,11,19,0], '(': [2,4,8,8,8,4,2], ')': [8,4,2,2,2,4,8],
  '|': [4,4,4,4,4,4,4], '>': [16,8,4,2,4,8,16], '<': [2,4,8,16,8,4,2],
  '@': [14,17,23,21,23,16,14], '=': [0,0,31,0,31,0,0], '&': [12,18,20,8,21,18,13],
  '*': [0,4,21,14,21,4,0], '!': [4,4,4,4,4,0,4], '?': [14,17,1,6,4,0,4],
  '_': [0,0,0,0,0,0,31], '[': [14,8,8,8,8,8,14], ']': [14,2,2,2,2,2,14],
  ' ': [0,0,0,0,0,0,0]
};

function _createCanvasBuf(W, H) {
  const buf = new Uint8Array(W * H * 4);
  const blendPx = (x, y, r, g, b, a = 255) => {
    const ix = Math.round(x), iy = Math.round(y);
    if (ix < 0 || ix >= W || iy < 0 || iy >= H) return;
    const off = (iy * W + ix) * 4;
    if (a >= 255) { buf[off] = r; buf[off + 1] = g; buf[off + 2] = b; buf[off + 3] = 255; return; }
    const fa = a / 255, ia = 1 - fa;
    buf[off] = Math.round(r * fa + buf[off] * ia);
    buf[off + 1] = Math.round(g * fa + buf[off + 1] * ia);
    buf[off + 2] = Math.round(b * fa + buf[off + 2] * ia);
    buf[off + 3] = 255;
  };
  const fillRect = (x, y, w, h, r, g, b, a = 255) => {
    const x0 = Math.max(0, Math.floor(x)), x1 = Math.min(W, Math.ceil(x + w));
    const y0 = Math.max(0, Math.floor(y)), y1 = Math.min(H, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) blendPx(px, py, r, g, b, a);
    }
  };
  const strokeRect = (x, y, w, h, r, g, b, a = 255) => {
    fillRect(x, y, w, 1, r, g, b, a);
    fillRect(x, y + h - 1, w, 1, r, g, b, a);
    fillRect(x, y, 1, h, r, g, b, a);
    fillRect(x + w - 1, y, 1, h, r, g, b, a);
  };
  const hLine = (x0, x1, y, r, g, b, a = 255, dash = 0) => {
    const iy = Math.round(y);
    if (iy < 0 || iy >= H) return;
    const s = Math.max(0, Math.round(x0)), e = Math.min(W - 1, Math.round(x1));
    for (let x = s; x <= e; x++) {
      if (dash > 0 && (Math.floor((x - s) / dash) % 2 === 1)) continue;
      blendPx(x, iy, r, g, b, a);
    }
  };
  const vLine = (x, y0, y1, r, g, b, a = 255, dash = 0) => {
    const ix = Math.round(x);
    if (ix < 0 || ix >= W) return;
    const s = Math.max(0, Math.round(Math.min(y0, y1))), e = Math.min(H - 1, Math.round(Math.max(y0, y1)));
    for (let y = s; y <= e; y++) {
      if (dash > 0 && (Math.floor((y - s) / dash) % 2 === 1)) continue;
      blendPx(ix, y, r, g, b, a);
    }
  };
  const drawDiamond = (cx, cy, rad, r, g, b) => {
    for (let dy = -rad; dy <= rad; dy++) {
      const span = rad - Math.abs(dy);
      for (let dx = -span; dx <= span; dx++) blendPx(cx + dx, cy + dy, r, g, b, 255);
    }
  };
  const drawText = (str, x, y, r, g, b, scale = 1, align = 'left') => {
    const up = String(str || '').toUpperCase();
    const charW = 6 * scale;
    const totalW = up.length * charW;
    let cx = align === 'right' ? Math.round(x - totalW) : align === 'center' ? Math.round(x - totalW / 2) : Math.round(x);
    const cy = Math.round(y);
    for (let i = 0; i < up.length; i++) {
      const glyph = _FONT5X7[up[i]] || _FONT5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if ((bits >> (4 - col)) & 1) {
            fillRect(cx + col * scale, cy + row * scale, scale, scale, r, g, b, 255);
          }
        }
      }
      cx += charW;
    }
  };
  const drawLine = (x0, y0, x1, y1, r, g, b, a = 255) => {
    let ix0 = Math.round(x0), iy0 = Math.round(y0), ix1 = Math.round(x1), iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0), dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1, sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    for (let guard = 0; guard < 2000; guard++) {
      blendPx(ix0, iy0, r, g, b, a);
      blendPx(ix0, iy0 + 1, r, g, b, Math.round(a * 0.7));
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; ix0 += sx; }
      if (e2 < dx) { err += dx; iy0 += sy; }
    }
  };
  return { buf, fillRect, strokeRect, hLine, vLine, drawLine, drawDiamond, drawText };
}

/**
 * Exact Cloud mirror of Clean Levels algorithm (L6..L1 sorted High -> Low with zones, NO Camarilla/PDH text).
 */
function computeCleanLevelsCloud(prevBar, todayOpen = null) {
  const o = Number(prevBar.open), h = Number(prevBar.high), l = Number(prevBar.low), c = Number(prevBar.close);
  const range = Math.max(10, h - l);
  const P = (h + l + c) / 3;
  const bcRaw = (h + l) / 2, tcRaw = (2 * P) - bcRaw;
  const cprTop = Math.max(bcRaw, tcRaw), cprBase = Math.min(bcRaw, tcRaw);
  const R1 = 2 * P - l, S1 = 2 * P - h, R2 = P + range, S2 = P - range;
  const camH3 = c + (range * 1.1) / 4, camH4 = c + (range * 1.1) / 2, camH5 = (h / l) * c;
  const camL3 = c - (range * 1.1) / 4, camL4 = c - (range * 1.1) / 2;

  const candidates = [
    { price: h, weight: 10, core: true }, { price: l, weight: 10, core: true },
    { price: P, weight: 10, core: true }, { price: cprTop, weight: 9, core: true },
    { price: cprBase, weight: 9, core: true }, { price: R1, weight: 8.5, core: true },
    { price: S1, weight: 8.5, core: false }, { price: camH4, weight: 6, core: false },
    { price: camL4, weight: 6, core: false }, { price: camH3, weight: 5, core: false },
    { price: camL3, weight: 5, core: false }, { price: o, weight: 5, core: false },
    { price: R2, weight: 4, core: false }, { price: S2, weight: 4, core: false },
    { price: camH5, weight: 3, core: false }
  ];
  if (Number.isFinite(todayOpen) && todayOpen > 0) candidates.push({ price: todayOpen, weight: 5, core: false });

  const clusters = [];
  candidates.filter((x) => Number.isFinite(x.price) && x.price > 0).sort((a, b) => b.weight - a.weight).forEach((cand) => {
    const tol = cand.price * 0.0018;
    const m = clusters.find((cl) => Math.abs(cl.anchorPrice - cand.price) <= tol);
    if (m) { m.totalWeight += cand.weight * 0.25; if (cand.core) m.isCore = true; }
    else clusters.push({ anchorPrice: cand.price, totalWeight: cand.weight, isCore: cand.core });
  });
  clusters.sort((a, b) => (a.isCore !== b.isCore ? (a.isCore ? -1 : 1) : b.totalWeight - a.totalWeight));

  const selected = [];
  clusters.forEach((cl) => {
    if (selected.length >= 6) return;
    if (!selected.some((s) => Math.abs(s.anchorPrice - cl.anchorPrice) < cl.anchorPrice * 0.0032)) selected.push(cl);
  });
  const step = Math.max(range * 0.25, c * 0.0035);
  while (selected.length < 6) {
    selected.sort((a, b) => b.anchorPrice - a.anchorPrice);
    const hi = selected[0]?.anchorPrice ?? c, lo = selected[selected.length - 1]?.anchorPrice ?? c;
    selected.push({ anchorPrice: selected.length % 2 === 0 ? hi + step : Math.max(1, lo - step) });
  }
  selected.sort((a, b) => b.anchorPrice - a.anchorPrice);
  return selected.slice(0, 6).map((cl, idx) => {
    const p = Math.round(cl.anchorPrice);
    const hz = Math.max(5, Math.round(p * 0.000465));
    return { id: `L${6 - idx}`, price: p, low: p - hz, high: p + hz };
  });
}

function analyzeSessionLevelReactionsCloud(sessionBars = [], levels = [], dailyATR = 150) {
  const atr = Number.isFinite(Number(dailyATR)) && Number(dailyATR) > 10 ? Number(dailyATR) : 150;
  const minFollow = Math.max(12, atr * 0.18);
  const events = [];
  const levelStats = (levels || []).map((lv) => ({
    id: lv.id, price: lv.price, low: lv.low, high: lv.high,
    touches: 0, bounces: 0, rejections: 0, breakouts: 0, breakdowns: 0, bestMovePts: 0, summaryTag: 'UNTESTED'
  }));
  if (!sessionBars.length || sessionBars.length < 3) return { events: [], levelStats, testedCount: 0, bounceCount: 0, rejectCount: 0, breakCount: 0 };

  for (const st of levelStats) {
    const tol = Math.max(8, (st.high - st.low) * 0.9, st.price * 0.00055);
    let lastEvtBar = -6;
    for (let i = 1; i < sessionBars.length - 1; i++) {
      const b = sessionBars[i], prev = sessionBars[i - 1];
      if (!(b.low <= (st.high + tol) && b.high >= (st.low - tol))) continue;
      st.touches++;
      if ((i - lastEvtBar) < 5) continue;
      const lookEnd = Math.min(sessionBars.length - 1, i + 6);
      let maxUp = 0, maxDn = 0;
      for (let k = i + 1; k <= lookEnd; k++) {
        maxUp = Math.max(maxUp, sessionBars[k].high - b.close);
        maxDn = Math.max(maxDn, b.close - sessionBars[k].low);
      }
      if (prev.close < st.price && b.close > (st.high + tol * 0.25) && b.close > b.open && maxUp >= minFollow * 0.7) {
        st.breakouts++; const pts = Math.round(maxUp); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, price: b.close, levelId: st.id, kind: 'BREAKOUT', label: `${st.id} BRK +${pts}`, pts, isBull: true });
        lastEvtBar = i; continue;
      }
      if (prev.close > st.price && b.close < (st.low - tol * 0.25) && b.close < b.open && maxDn >= minFollow * 0.7) {
        st.breakdowns++; const pts = Math.round(maxDn); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, price: b.close, levelId: st.id, kind: 'BREAKDOWN', label: `${st.id} BDN -${pts}`, pts, isBull: false });
        lastEvtBar = i; continue;
      }
      if (prev.close >= st.low && b.low <= (st.high + tol) && b.close >= st.low && maxUp >= minFollow) {
        st.bounces++; const pts = Math.round(maxUp); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, price: b.low, levelId: st.id, kind: 'BOUNCE', label: `${st.id} BNC +${pts}`, pts, isBull: true });
        lastEvtBar = i; continue;
      }
      if (prev.close <= st.high && b.high >= (st.low - tol) && b.close <= st.high && maxDn >= minFollow) {
        st.rejections++; const pts = Math.round(maxDn); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, price: b.high, levelId: st.id, kind: 'REJECT', label: `${st.id} REJ -${pts}`, pts, isBull: false });
        lastEvtBar = i;
      }
    }
    const parts = [];
    if (st.bounces) parts.push(`Bounce ${st.bounces}x`);
    if (st.rejections) parts.push(`Reject ${st.rejections}x`);
    if (st.breakouts) parts.push(`Breakout ${st.breakouts}x`);
    if (st.breakdowns) parts.push(`Breakdown ${st.breakdowns}x`);
    if (parts.length) st.summaryTag = `${parts.join(' / ')} (${st.bestMovePts}pt)`;
    else if (st.touches > 0) st.summaryTag = `Touched (${st.touches}x)`;
  }

  const picked = [];
  for (const ev of events.sort((a, b) => b.pts - a.pts)) {
    if (picked.length >= 6) break;
    if (!picked.some((p) => Math.abs(p.barIdx - ev.barIdx) < 4)) picked.push(ev);
  }
  picked.sort((a, b) => a.barIdx - b.barIdx);
  const bounceCount = levelStats.reduce((s, x) => s + x.bounces, 0);
  const rejectCount = levelStats.reduce((s, x) => s + x.rejections, 0);
  const breakCount = levelStats.reduce((s, x) => s + x.breakouts + x.breakdowns, 0);
  const totR = bounceCount + rejectCount + breakCount;
  const respectPct = totR > 0 ? Math.round(((bounceCount + rejectCount) / totR) * 100) : 0;
  return {
    events: picked,
    levelStats,
    testedCount: levelStats.filter((x) => x.touches > 0).length,
    bounceCount,
    rejectCount,
    breakCount,
    respectPct
  };
}

async function renderCloudLevelsChartPNG({ phase = 'PRE', symbol = 'NIFTY', dateStr = '', bars5m = [], levels = [], prevClose = 0, dailyATR = 150, analysis = null, giftBrief = null }) {
  const isPost = phase === 'POST';
  const W = 900, H = 1400;
  const g = _createCanvasBuf(W, H);

  g.fillRect(0, 0, W, H, 255, 255, 255, 255);
  g.strokeRect(8, 8, W - 16, H - 16, 203, 213, 225, 255);
  g.fillRect(10, 10, W - 20, 8, isPost ? 16 : 2, isPost ? 185 : 132, isPost ? 129 : 199, 255);

  const hX = 20, hY = 26, hW = W - 40, hH = 118;
  g.fillRect(hX, hY, hW, hH, 248, 250, 252, 255);
  g.strokeRect(hX, hY, hW, hH, 226, 232, 240, 255);

  const getMinIST = (ts) => { const d = new Date(ts + 19800000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const plotBars = (bars5m || []).filter((b) => b && Number.isFinite(b.open) && Number.isFinite(b.close)).slice(0, 78);
  const nBars = plotBars.length;
  const lastB = plotBars[nBars - 1] || { open: prevClose, high: prevClose, low: prevClose, close: prevClose };
  const firstB = plotBars[0] || lastB;
  const dayHigh = nBars ? Math.max(...plotBars.map((b) => b.high)) : lastB.close;
  const dayLow = nBars ? Math.min(...plotBars.map((b) => b.low)) : lastB.close;
  const chg = lastB.close - (prevClose || firstB.open);
  const chgPct = (prevClose || firstB.open) > 0 ? (chg / (prevClose || firstB.open)) * 100 : 0;

  const badgeTxt = isPost ? 'POST-MARKET | HOW LEVELS WORKED' : 'PRE-MARKET | LEVELS FOR TODAY';
  g.fillRect(hX + 12, hY + 10, isPost ? 245 : 228, 22, isPost ? 220 : 224, isPost ? 252 : 242, isPost ? 231 : 254, 255);
  g.strokeRect(hX + 12, hY + 10, isPost ? 245 : 228, 22, isPost ? 16 : 2, isPost ? 185 : 132, isPost ? 129 : 199, 255);
  g.drawText(badgeTxt, hX + 20, hY + 17, isPost ? 4 : 3, isPost ? 120 : 105, isPost ? 87 : 161, 1, 'left');
  g.drawText(`${dateStr} | ${isPost ? 'ALL' : 'PREV'} ${nBars}/75 (5M)`, hX + hW - 14, hY + 17, 100, 116, 139, 1, 'right');

  g.drawText(`${symbol}  (5M)`, hX + 14, hY + 44, 15, 23, 42, 2, 'left');
  const pxRight = isPost
    ? `${Math.round(lastB.close)}  ${chg >= 0 ? '+' : ''}${Math.round(chg)} (${chg >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)`
    : `PDC ${Math.round(prevClose || lastB.close)}  |  ATR ${Math.round(dailyATR)}`;
  g.drawText(pxRight, hX + hW - 14, hY + 44, isPost ? (chg >= 0 ? 5 : 220) : 3, isPost ? (chg >= 0 ? 150 : 38) : 105, isPost ? (chg >= 0 ? 105 : 38) : 161, 2, 'right');

  const giftPart = (!isPost && giftBrief?.ok && giftBrief?.giftNifty && Number.isFinite(giftBrief.giftNifty.ltp))
    ? `  |  GIFT ${Math.round(giftBrief.giftNifty.ltp)} (${giftBrief.gapPts >= 0 ? '+' : ''}${giftBrief.gapPts} ${giftBrief.gapTag})`
    : '  |  EMA8 / EMA13 / VWAP / VOL';
  const kpiStr = isPost && analysis
    ? `O ${Math.round(firstB.open)} H ${Math.round(dayHigh)} L ${Math.round(dayLow)} C ${Math.round(lastB.close)} | TESTED ${analysis.testedCount}/6${analysis.respectPct ? ` (${analysis.respectPct}% RESP)` : ''} BNC:${analysis.bounceCount} REJ:${analysis.rejectCount} BRK:${analysis.breakCount}`
    : `6 LOCKED LEVELS  |  SL BUF +/-${Math.max(15, Math.round(dailyATR * 0.22))} PTS${giftPart}`;
  g.drawText(kpiStr, hX + 14, hY + 88, 71, 85, 105, 1, 'left');

  // Main Chart Plot (Fixed 75-slot 09:15-15:30 IST grid + Futures Volume pane!)
  const pX = 20, pY = hY + hH + 12, axisW = 148, pW = W - 40 - axisW, pH = 930;
  const volH = 110, priceH = pH - volH - 12;
  g.fillRect(pX, pY, pW, pH, 255, 255, 255, 255);
  g.strokeRect(pX, pY, pW, pH, 203, 213, 225, 255);

  const allP = [];
  plotBars.forEach((b) => { allP.push(b.high, b.low); });
  levels.forEach((lv) => { allP.push(lv.high ?? lv.price, lv.low ?? lv.price); });
  if (prevClose > 0) allP.push(prevClose);
  let minP = Math.min(...allP), maxP = Math.max(...allP);
  if (!Number.isFinite(minP) || maxP <= minP) { minP = (prevClose || 25000) - 100; maxP = (prevClose || 25000) + 100; }
  const pad = (maxP - minP) * 0.065;
  minP -= pad; maxP += pad;
  const yOf = (p) => pY + 14 + ((maxP - p) / (maxP - minP)) * (priceH - 22);

  for (let k = 1; k < 9; k++) g.hLine(pX + 1, pX + pW - 1, pY + (priceH * k) / 9, 234, 240, 248, 255, 0);
  const volTop = pY + priceH + 6;
  g.hLine(pX + 1, pX + pW - 1, volTop, 216, 224, 234, 255, 0);

  const TOTAL_SLOTS = 75;
  const candleWArea = isPost ? (pW - 22) : Math.round((pW - 22) * 0.79);
  const leftPad = 10, stepX = candleWArea / TOTAL_SLOTS;
  const xOfSlot = (slot) => pX + leftPad + (slot + 0.5) * stepX;
  const barSlots = plotBars.map((b, idx) => {
    const mins = getMinIST(b.time);
    return (mins >= 550 && mins <= 940) ? Math.max(0, Math.min(74, Math.floor((mins - 555) / 5))) : Math.max(0, Math.min(74, idx));
  });
  const xOfBar = (i) => xOfSlot(barSlots[i] ?? i);

  // Exact fixed hourly gridlines & x-axis labels (09:15..15:15 IST)
  const HOUR_MARKS = [[0, '09:15'], [12, '10:15'], [24, '11:15'], [36, '12:15'], [48, '13:15'], [60, '14:15'], [72, '15:15']];
  for (const [slot, lbl] of HOUR_MARKS) {
    const vx = Math.round(xOfSlot(slot));
    g.vLine(vx, pY + 1, pY + pH - 1, 238, 243, 249, 255, 0);
    g.drawText(lbl, vx, pY + pH + 8, 100, 116, 139, 1, 'center');
  }

  const dividerRef = isPost ? firstB.open : (prevClose || lastB.close);
  const resL = levels.filter((x) => x.price >= dividerRef);
  const supL = levels.filter((x) => x.price < dividerRef);
  const r1 = resL[resL.length - 1], r2 = resL[resL.length - 2], r3 = resL[0];
  const s1 = supL[0], s2 = supL[1], s3 = supL[supL.length - 1];

  // Pre-Market TODAY PLAN strip (with Chop Zone + BUY CE / BUY PE arrows!)
  if (!isPost) {
    const sx = pX + leftPad + candleWArea + 6;
    g.fillRect(sx, pY + 1, pW - (sx - pX) - 1, pH - 2, 224, 242, 254, 72);
    if (r1 && s1 && r1.price > s1.price) {
      const yCT = yOf(r1.price), yCB = yOf(s1.price);
      g.fillRect(sx + 2, yCT, (pX + pW - sx) - 4, Math.max(4, yCB - yCT), 245, 158, 11, 22);
      if (yCB - yCT > 28) g.drawText('CHOP ZONE', Math.round((sx + pX + pW) / 2), Math.round((yCT + yCB) / 2) - 3, 180, 83, 9, 1, 'center');
    }
    g.vLine(sx, pY + 2, pY + pH - 2, 2, 132, 199, 220, 6);
    const midZ = Math.round((sx + pX + pW) / 2);
    g.fillRect(sx + 8, pY + 10, (pX + pW - sx) - 16, 20, 224, 242, 254, 255);
    g.strokeRect(sx + 8, pY + 10, (pX + pW - sx) - 16, 20, 2, 132, 199, 200);
    g.drawText('TODAY PLAN', midZ, pY + 16, 3, 105, 161, 1, 'center');
    g.drawText('TODAY', midZ, pY + pH + 8, 3, 105, 161, 1, 'center');

    // Directional BUY CE (R1 -> R2) & BUY PE (S1 -> S2) arrows!
    if (r1 && r2) {
      const y1 = Math.round(yOf(r1.price) - 8), y2 = Math.round(yOf(r2.price) + 14);
      if (y1 - y2 > 26) {
        g.vLine(midZ, y2, y1, 5, 150, 105, 255, 0);
        g.vLine(midZ + 1, y2, y1, 5, 150, 105, 255, 0);
        g.drawDiamond(midZ, y2, 5, 5, 150, 105);
        g.fillRect(midZ - 24, Math.round((y1 + y2) / 2) - 8, 48, 16, 209, 250, 229, 255);
        g.strokeRect(midZ - 24, Math.round((y1 + y2) / 2) - 8, 48, 16, 5, 150, 105, 220);
        g.drawText('BUY CE', midZ, Math.round((y1 + y2) / 2) - 3, 4, 120, 87, 1, 'center');
      }
    }
    if (s1 && s2) {
      const y1 = Math.round(yOf(s1.price) + 8), y2 = Math.round(yOf(s2.price) - 14);
      if (y2 - y1 > 26) {
        g.vLine(midZ, y1, y2, 220, 38, 38, 255, 0);
        g.vLine(midZ + 1, y1, y2, 220, 38, 38, 255, 0);
        g.drawDiamond(midZ, y2, 5, 220, 38, 38);
        g.fillRect(midZ - 24, Math.round((y1 + y2) / 2) - 8, 48, 16, 254, 226, 226, 255);
        g.strokeRect(midZ - 24, Math.round((y1 + y2) / 2) - 8, 48, 16, 220, 38, 38, 220);
        g.drawText('BUY PE', midZ, Math.round((y1 + y2) / 2) - 3, 185, 28, 28, 1, 'center');
      }
    }
  }

  // Post-Market ORB 09:30-09:35 Box
  if (isPost && nBars >= 4) {
    const orbI = plotBars.findIndex((b) => getMinIST(b.time) === 570);
    if (orbI >= 0) {
      const ob = plotBars[orbI], ox0 = Math.round(xOfBar(orbI) - stepX * 0.45), ow = Math.max(8, Math.round(stepX * 0.9));
      const yOh = Math.round(yOf(ob.high)), yOl = Math.round(yOf(ob.low));
      g.fillRect(ox0, yOh, ow, Math.max(4, yOl - yOh), 245, 158, 11, 52);
      g.strokeRect(ox0, yOh, ow, Math.max(4, yOl - yOh), 217, 119, 6, 210);
      g.hLine(ox0 + ow, pX + pW - 6, yOh, 217, 119, 6, 140, 4);
      g.hLine(ox0 + ow, pX + pW - 6, yOl, 217, 119, 6, 140, 4);
      g.drawText('ORB', ox0 + 2, Math.max(pY + 30, yOh - 12), 180, 83, 9, 1, 'left');
    }
  }

  // Translucent Clean Level Zones + Dashed Midlines + Collision-Free Right-Axis Tags
  const axisX = pX + pW + 8, tagW = axisW - 10;
  const axisTags = [];
  for (const lv of levels.slice(0, 6)) {
    const isRes = lv.price >= dividerRef;
    const yMid = yOf(lv.price), yHi = yOf(lv.high ?? (lv.price + 6)), yLo = yOf(lv.low ?? (lv.price - 6));
    g.fillRect(pX + 1, yHi, pW - 2, Math.max(4, yLo - yHi), isRes ? 239 : 16, isRes ? 68 : 185, isRes ? 68 : 129, 30);
    g.hLine(pX + 2, pX + pW - 2, yMid, isRes ? 220 : 5, isRes ? 38 : 150, isRes ? 38 : 105, 185, 6);
    g.fillRect(pX + 6, yMid - 8, 26, 16, isRes ? 254 : 209, isRes ? 226 : 250, isRes ? 226 : 229, 255);
    g.strokeRect(pX + 6, yMid - 8, 26, 16, isRes ? 220 : 5, isRes ? 38 : 150, isRes ? 38 : 105, 190);
    g.drawText(lv.id, pX + 19, yMid - 3, isRes ? 185 : 4, isRes ? 28 : 120, isRes ? 28 : 87, 1, 'center');
    axisTags.push({
      y: yMid, origY: yMid, text: `${lv.id} ${Math.round(lv.price)}`,
      bg: isRes ? [254, 226, 226] : [209, 250, 229],
      fg: isRes ? [185, 28, 28] : [4, 120, 87],
      ol: isRes ? [220, 38, 38] : [5, 150, 105]
    });
  }
  if (prevClose > 0) {
    const yPdc = yOf(prevClose);
    g.hLine(pX + 2, pX + pW - 2, yPdc, 100, 116, 139, 175, 4);
    if (!isPost) axisTags.push({ y: yPdc, origY: yPdc, text: `PDC ${Math.round(prevClose)}`, bg: [241, 245, 249], fg: [15, 23, 42], ol: [148, 163, 184] });
  }
  if (isPost) {
    const yCls = yOf(lastB.close), bullD = chg >= 0;
    axisTags.push({ y: yCls, origY: yCls, text: `CLS ${Math.round(lastB.close)}`, bg: bullD ? [5, 150, 105] : [220, 38, 38], fg: [255, 255, 255], ol: bullD ? [5, 150, 105] : [220, 38, 38] });
  }

  axisTags.sort((a, b) => a.y - b.y);
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 1; i < axisTags.length; i++) {
      const diff = axisTags[i].y - axisTags[i - 1].y;
      if (diff < 28) {
        const sh = (28 - diff) / 2;
        axisTags[i - 1].y = Math.max(pY + 14, axisTags[i - 1].y - sh);
        axisTags[i].y = Math.min(pY + priceH - 14, axisTags[i].y + sh);
      }
    }
  }
  for (const t of axisTags) {
    if (Math.abs(t.y - t.origY) > 2) g.drawLine(pX + pW, t.origY, axisX, t.y, t.ol[0], t.ol[1], t.ol[2], 180);
    g.fillRect(axisX, t.y - 11, tagW, 22, t.bg[0], t.bg[1], t.bg[2], 255);
    g.strokeRect(axisX, t.y - 11, tagW, 22, t.ol[0], t.ol[1], t.ol[2], 220);
    g.drawText(t.text, axisX + 6, t.y - 3, t.fg[0], t.fg[1], t.fg[2], 1, 'left');
  }

  // Docked Futures Volume Pane
  const hasVol = plotBars.some((b) => (Number(b.volume) || 0) > 0);
  g.drawText(hasVol ? 'FUTURES VOL' : 'ACTIVITY', pX + 8, volTop + 6, 100, 116, 139, 1, 'left');
  const volVals = plotBars.map((b) => hasVol ? (Number(b.volume) || 0) : Math.max(1, b.high - b.low));
  const maxV = Math.max(1, ...volVals), vBW = Math.max(2, Math.floor(stepX * 0.62));
  for (let i = 0; i < nBars; i++) {
    const xc = xOfBar(i), vh = Math.max(2, Math.round((volVals[i] / maxV) * (volH - 22))), bull = plotBars[i].close >= plotBars[i].open;
    g.fillRect(xc - vBW / 2, pY + pH - 4 - vh, vBW, vh, bull ? 16 : 239, bull ? 185 : 68, bull ? 129 : 68, 115);
  }

  // ALL 75 5-Min Candlesticks!
  const bodyW = Math.max(3, Math.min(8, Math.floor(stepX * 0.64)));
  for (let i = 0; i < nBars; i++) {
    const b = plotBars[i], xc = Math.round(xOfBar(i)), bull = b.close >= b.open;
    const rC = bull ? 5 : 220, gC = bull ? 150 : 38, bC = bull ? 105 : 38;
    g.vLine(xc, yOf(b.high), yOf(b.low), rC, gC, bC, 255, 0);
    const yT = yOf(Math.max(b.open, b.close)), yB = yOf(Math.min(b.open, b.close));
    g.fillRect(xc - Math.floor(bodyW / 2), yT, bodyW, Math.max(2, yB - yT), rC, gC, bC, 255);
  }

  // Overlay EMA 8, EMA 13, Session VWAP
  if (nBars >= 2) {
    const closes = plotBars.map((b) => b.close);
    const calcE = (len) => { const k = 2 / (len + 1), out = []; let pv = closes[0]; for (const v of closes) { pv = v * k + pv * (1 - k); out.push(pv); } return out; };
    const e8 = calcE(8), e13 = calcE(13), vw = []; let cpv = 0, cv = 0, ctp = 0;
    for (let i = 0; i < nBars; i++) {
      const b = plotBars[i], tp = (b.high + b.low + b.close) / 3, v = Number(b.volume) || 0;
      if (v > 0) { cpv += tp * v; cv += v; }
      ctp += tp;
      vw.push(Number.isFinite(b.mappedVwap) && b.mappedVwap > 0 ? b.mappedVwap : (cv > 0 ? (cpv / cv) : (ctp / (i + 1))));
    }
    const drawCurve = (arr, rC, gC, bC) => { for (let i = 1; i < arr.length; i++) g.drawLine(xOfBar(i - 1), yOf(arr[i - 1]), xOfBar(i), yOf(arr[i]), rC, gC, bC, 235); };
    drawCurve(e13, 8, 145, 178); drawCurve(e8, 37, 99, 235); drawCurve(vw, 124, 58, 237);
  }

  // Post-Market Reaction Callout Pins directly on triggering 5m candles (staggered!)
  if (isPost && analysis?.events?.length && nBars) {
    const placed = [];
    analysis.events.slice(0, 5).forEach((ev) => {
      const idx = Math.max(0, Math.min(nBars - 1, Number(ev.barIdx) || 0));
      const b = plotBars[idx];
      if (!b) return;
      const xp = Math.round(xOfBar(idx));
      const isUp = ev.kind === 'REJECT' || ev.kind === 'BREAKOUT';
      const yp = Math.round(yOf(isUp ? b.high : b.low));
      const fg = ev.kind === 'BOUNCE' ? [4, 120, 87] : (ev.kind === 'REJECT' || ev.kind === 'BREAKDOWN') ? [185, 28, 28] : [3, 105, 161];
      const bg = ev.kind === 'BOUNCE' ? [209, 250, 229] : (ev.kind === 'REJECT' || ev.kind === 'BREAKDOWN') ? [254, 226, 226] : [224, 242, 254];
      const lbl = String(ev.label || `${ev.levelId} ${ev.kind}`).toUpperCase().slice(0, 15);
      const bw = lbl.length * 6 + 12, bh = 18;
      const bx0 = Math.max(pX + 6, Math.min(pX + pW - bw - 6, Math.round(xp - bw / 2)));
      let by0 = isUp ? Math.max(pY + 34, yp - 36) : Math.min(pY + priceH - 24, yp + 18);
      for (let t = 0; t < 4; t++) {
        const hit = placed.some((pb) => !(bx0 + bw + 3 < pb.x || bx0 > pb.x + pb.w + 3 || by0 + bh + 3 < pb.y || by0 > pb.y + bh + 3));
        if (!hit) break;
        by0 = isUp ? Math.max(pY + 34, by0 - 22) : Math.min(pY + priceH - 24, by0 + 22);
      }
      placed.push({ x: bx0, y: by0, w: bw });
      g.vLine(xp, isUp ? (by0 + bh) : yp, isUp ? yp : by0, fg[0], fg[1], fg[2], 235, 0);
      g.drawDiamond(xp, yp, 3, fg[0], fg[1], fg[2]);
      g.fillRect(bx0, by0, bw, bh, bg[0], bg[1], bg[2], 255);
      g.strokeRect(bx0, by0, bw, bh, fg[0], fg[1], fg[2], 230);
      g.drawText(lbl, bx0 + 6, by0 + 5, fg[0], fg[1], fg[2], 1, 'left');
    });
  }

  g.fillRect(pX + 40, pY + 8, 240, 18, 255, 255, 255, 235);
  g.strokeRect(pX + 40, pY + 8, 240, 18, 226, 232, 240, 255);
  g.drawText('EMA8', pX + 48, pY + 13, 37, 99, 235, 1, 'left');
  g.drawText('EMA13', pX + 86, pY + 13, 8, 145, 178, 1, 'left');
  g.drawText('VWAP', pX + 132, pY + 13, 124, 58, 237, 1, 'left');
  g.drawText(`${nBars}/75 5M`, pX + 174, pY + 13, 100, 116, 139, 1, 'left');

  // Bottom Playbook / Reaction Scorecard
  const fX = 20, fY = pY + pH + 26, fW = W - 40, fH = H - fY - 22;
  g.fillRect(fX, fY, fW, fH, 248, 250, 252, 255);
  g.strokeRect(fX, fY, fW, fH, 226, 232, 240, 255);

  if (isPost && analysis) {
    g.drawText('LOCKED LEVEL REACTION SCORECARD (HOW LEVELS PERFORMED)', fX + 14, fY + 12, 15, 23, 42, 1, 'left');
    const stList = (analysis.levelStats || []).slice(0, 6), cW = Math.floor((fW - 44) / 3), cH = 78;
    stList.forEach((st, idx) => {
      const rI = Math.floor(idx / 3), cI = idx % 3, bx = fX + 12 + cI * (cW + 10), by = fY + 30 + rI * (cH + 10);
      g.fillRect(bx, by, cW, cH, 255, 255, 255, 255); g.strokeRect(bx, by, cW, cH, 226, 232, 240, 255);
      g.drawText(`${st.id}  ${Math.round(st.price)}`, bx + 8, by + 10, 15, 23, 42, 1, 'left');
      const tested = st.touches > 0;
      const bg = !tested ? [241, 245, 249] : (st.bounces > 0 ? [209, 250, 229] : st.rejections > 0 ? [254, 226, 226] : [224, 242, 254]);
      const fg = !tested ? [100, 116, 139] : (st.bounces > 0 ? [4, 120, 87] : st.rejections > 0 ? [185, 28, 28] : [3, 105, 161]);
      g.fillRect(bx + 8, by + 26, cW - 16, 18, bg[0], bg[1], bg[2], 255);
      g.drawText((tested ? st.summaryTag : 'UNTESTED').slice(0, 24), bx + 12, by + 31, fg[0], fg[1], fg[2], 1, 'left');
      const bestMove = Math.round(st.bestMovePts ?? st.maxMovePts ?? 0);
      g.drawText(tested ? `${st.touches} TOUCHES | BEST ${bestMove} PT` : 'OUTSIDE DAY RANGE', bx + 8, by + 54, 100, 116, 139, 1, 'left');
    });
  } else {
    g.drawText('PRE-MARKET LEVEL-TO-LEVEL PLAYBOOK (09:15-15:30 IST)', fX + 14, fY + 12, 15, 23, 42, 1, 'left');
    const cW = Math.floor((fW - 36) / 2);
    g.fillRect(fX + 12, fY + 30, cW, fH - 42, 236, 253, 245, 255); g.strokeRect(fX + 12, fY + 30, cW, fH - 42, 16, 185, 129, 200);
    g.drawText('BULLISH SCENARIOS (CE)', fX + 22, fY + 44, 4, 120, 87, 1, 'left');
    g.drawText(`BREAK > R1 ${r1 ? Math.round(r1.price) : '--'} -> T1 ${r2 ? Math.round(r2.price) : '--'} T2 ${r3 ? Math.round(r3.price) : '--'}`, fX + 22, fY + 72, 15, 23, 42, 1, 'left');
    g.drawText(`BOUNCE @ S1 ${s1 ? Math.round(s1.price) : '--'} -> PDC ${Math.round(prevClose || lastB.close)}`, fX + 22, fY + 100, 4, 120, 87, 1, 'left');
    g.drawText(`SL BUFFER: +/-${Math.max(15, Math.round(dailyATR * 0.22))} PTS (22% ATR)`, fX + 22, fY + 132, 100, 116, 139, 1, 'left');

    const rx = fX + 24 + cW;
    g.fillRect(rx, fY + 30, cW, fH - 42, 254, 242, 242, 255); g.strokeRect(rx, fY + 30, cW, fH - 42, 239, 68, 68, 200);
    g.drawText('BEARISH SCENARIOS (PE)', rx + 10, fY + 44, 185, 28, 28, 1, 'left');
    g.drawText(`BREAK < S1 ${s1 ? Math.round(s1.price) : '--'} -> T1 ${s2 ? Math.round(s2.price) : '--'} T2 ${s3 ? Math.round(s3.price) : '--'}`, rx + 10, fY + 72, 15, 23, 42, 1, 'left');
    g.drawText(`REJECT @ R1 ${r1 ? Math.round(r1.price) : '--'} -> PDC ${Math.round(prevClose || lastB.close)}`, rx + 10, fY + 100, 185, 28, 28, 1, 'left');
    g.drawText('ORB 1M WINDOW: 09:30-09:35 IST', rx + 10, fY + 132, 100, 116, 139, 1, 'left');
  }
  return _encodeRgbaToPngBlob(W, H, g.buf);
}

/**
 * Send Automated Pre-Market (`phase='PRE'`) or Post-Market (`phase='POST'`) Candlestick Chart PNGs
 * for every derivative in the synced Trade List directly to Telegram via Bot API `sendPhoto`.
 */
async function sendCloudTradeListCharts(env, cloudCfg, { phase = 'PRE', dateKey = '', force = false } = {}) {
  const isPost = String(phase || 'PRE').toUpperCase() === 'POST';
  const syms = (Array.isArray(cloudCfg?.tradingInstruments) && cloudCfg.tradingInstruments.length
    ? cloudCfg.tradingInstruments
    : ['NIFTY', 'SENSEX']
  ).filter((s) => INDEX_META[s]);

  const chatId = cloudCfg?.notif?.telegramChatId || env?.TELEGRAM_CHAT_ID || '';
  const results = [];
  const upstoxTok = await getUpstoxToken(env);

  const kvLogKey = `chart_sent_log_${dateKey}`;
  const kvSentMap = (!force && env?.DB) ? (await kvGet(env, kvLogKey, {}) || {}) : {};

  for (let idx = 0; idx < syms.length; idx++) {
    const sym = syms[idx];
    const meta = INDEX_META[sym];
    const evId = `${isPost ? 'POST' : 'PRE'}_CHART_${dateKey}_${sym}`;
    let claimedInDb = false;

    if (!force) {
      // Layer 1 & 2: In-memory + app_kv backup check
      if (RUNTIME_CHART_SENT.has(evId) || kvSentMap[evId]) continue;

      // Layer 3: Atomic D1 claim-before-send using exact schema columns (event_id, event_type, channel_summary, sent_at)
      if (env?.DB) {
        try {
          const claimRes = await env.DB.prepare(
            'INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)'
          ).bind(evId, isPost ? 'POST_CHART' : 'PRE_CHART', 'TELEGRAM_PHOTO', Date.now()).run();
          if ((claimRes?.meta?.changes ?? 0) === 0) {
            RUNTIME_CHART_SENT.add(evId);
            continue;
          }
          claimedInDb = true;
        } catch (dbErr) {
          // Fallback: if notifications_sent check fails for any reason, still lock via app_kv before sending!
          kvSentMap[evId] = Date.now();
          await kvSet(env, kvLogKey, kvSentMap);
        }
      }
      RUNTIME_CHART_SENT.add(evId);
    }

    try {
      // Fetch 1D & 5m bars (prefer Upstox Free API V3 when token configured, Yahoo fallback)
      let dailyBars = [], bars5m = [];
      const uKey = SYMBOL_TO_UPSTOX_INDEX[sym];
      if (upstoxTok && uKey) {
        const [u1d, u5m] = await Promise.all([
          fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '1d', days: 35 }).catch(() => null),
          fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '5m', days: 7 }).catch(() => null)
        ]);
        if (u1d?.ok && u1d.bars?.length >= 2) dailyBars = u1d.bars;
        if (u5m?.ok && u5m.bars?.length >= 10) bars5m = u5m.bars;
      }
      if (dailyBars.length < 2) {
        const yd = await fetchYahooBars(meta.yahoo, '1d', '1mo').catch(() => null);
        if (yd?.bars?.length) dailyBars = yd.bars;
      }
      if (bars5m.length < 10) {
        const y5 = await fetchYahooBars(meta.yahoo, '5m', '5d').catch(() => null);
        if (y5?.bars?.length) bars5m = y5.bars;
      }
      if (dailyBars.length < 2 || bars5m.length < 5) {
        results.push({ sym, ok: false, error: 'Insufficient candle data' });
        continue;
      }

      const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
      const unique5mDays = Array.from(new Set(bars5m.map((b) => getDayIST(b.time)))).sort();
      let latest5mDay = unique5mDays[unique5mDays.length - 1];
      if (!isPost && latest5mDay === dateKey) {
        const tB = bars5m.filter((b) => getDayIST(b.time) === dateKey);
        if (tB.length < 65 && unique5mDays.length >= 2) latest5mDay = unique5mDays[unique5mDays.length - 2];
      } else if (isPost && latest5mDay) {
        const lB = bars5m.filter((b) => getDayIST(b.time) === latest5mDay);
        if (lB.length < 3 && unique5mDays.length >= 2) latest5mDay = unique5mDays[unique5mDays.length - 2];
      }
      const session5m = bars5m.filter((b) => getDayIST(b.time) === latest5mDay);

      // For POST-MARKET review of `latest5mDay`, lock levels using the daily bar STRICTLY BEFORE `latest5mDay`!
      // For PRE-MARKET briefing before market open, lock levels using the latest completed daily bar!
      let prevDailyBar = dailyBars[dailyBars.length - 1];
      let todayOpenRef = null;
      if (isPost) {
        const strictlyBefore = dailyBars.filter((d) => getDayIST(d.time) < latest5mDay);
        prevDailyBar = strictlyBefore.length ? strictlyBefore[strictlyBefore.length - 1] : dailyBars[dailyBars.length - 2];
        todayOpenRef = session5m[0]?.open ?? null;
      } else {
        const strictlyBeforeToday = dailyBars.filter((d) => getDayIST(d.time) < dateKey);
        prevDailyBar = strictlyBeforeToday.length ? strictlyBeforeToday[strictlyBeforeToday.length - 1] : dailyBars[dailyBars.length - 1];
      }

      // Compute 14-day ATR estimate
      const recentD = dailyBars.slice(-15);
      let trSum = 0, trCnt = 0;
      for (let k = 1; k < recentD.length; k++) {
        const tr = Math.max(recentD[k].high - recentD[k].low, Math.abs(recentD[k].high - recentD[k - 1].close), Math.abs(recentD[k].low - recentD[k - 1].close));
        if (Number.isFinite(tr)) { trSum += tr; trCnt++; }
      }
      const dailyATR = trCnt > 0 ? (trSum / trCnt) : (prevDailyBar.high - prevDailyBar.low);

      const levels = computeCleanLevelsCloud(prevDailyBar, todayOpenRef);
      const analysis = isPost ? analyzeSessionLevelReactionsCloud(session5m, levels, dailyATR) : null;
      const chartDateLabel = isPost ? latest5mDay : dateKey;
      const giftBrief = (!isPost && upstoxTok) ? await fetchUpstoxGlobalBrief(env, false).catch(() => null) : null;
      const pngBlob = await renderCloudLevelsChartPNG({
        phase: isPost ? 'POST' : 'PRE',
        symbol: sym,
        dateStr: chartDateLabel,
        bars5m: session5m,
        levels,
        prevClose: prevDailyBar.close,
        dailyATR,
        analysis,
        giftBrief
      });

      const lastClose = session5m[session5m.length - 1]?.close ?? prevDailyBar.close;
      let caption = '';
      if (isPost) {
        const testedLines = analysis.levelStats.filter((x) => x.touches > 0).map((x) => `• <b>${x.id}</b> (<code>${x.price}</code>): ${x.summaryTag}`);
        caption = [
          `🏁 <b>${sym} · POST-MARKET LEVELS REVIEW CHART</b>`,
          `📅 <code>${latest5mDay}</code> · Close <code>${lastClose.toFixed(1)}</code> · Tested <code>${analysis.testedCount}/6</code>`,
          `📊 Bounces: <code>${analysis.bounceCount}</code> · Rejections: <code>${analysis.rejectCount}</code> · Breakouts/Downs: <code>${analysis.breakCount}</code>`,
          '',
          testedLines.length ? `<b>HOW LEVELS WORKED TODAY</b>\n${testedLines.join('\n')}` : `<i>Session remained inside inner levels today.</i>`
        ].join('\n');
      } else {
        const cmp = prevDailyBar.close;
        const r1 = levels.filter((x) => x.price >= cmp).slice(-1)[0] || levels[2];
        const s1 = levels.find((x) => x.price < cmp) || levels[3];
        const slBuf = Math.max(15, Math.round(dailyATR * 0.22));
        caption = [
          `🌅 <b>${sym} · PRE-MARKET CHART &amp; DRAWN LEVELS</b>`,
          `📅 <code>${dateKey}</code> · Prev Close <code>${cmp.toFixed(1)}</code> · ATR <code>${Math.round(dailyATR)} pts</code>`,
          '',
          ...levels.map((x) => `${x.price >= cmp ? '🔴' : '🟢'} <b>${x.id}</b> <code>${x.price}</code> <i>(${x.low}–${x.high})</i>`),
          '',
          `<b>5m PLAYBOOK</b>`,
          `🟢 LONG Breakout &gt; <code>${r1.price}</code> (SL <code>${r1.price - slBuf}</code>) | Bounce @ <code>${s1.price}</code>`,
          `🔴 SHORT Reject @ <code>${r1.price}</code> (SL <code>${r1.price + slBuf}</code>) | Breakdown &lt; <code>${s1.price}</code>`
        ].join('\n');
      }

      const tgOut = await sendTelegramPhoto(env, chatId, pngBlob, caption, `${sym.toLowerCase()}-${isPost ? 'post-review' : 'pre-levels'}-${chartDateLabel}.png`);
      if (tgOut.ok && !force) {
        kvSentMap[evId] = Date.now();
        if (env?.DB) await kvSet(env, kvLogKey, kvSentMap);
      } else if (!tgOut.ok && !force) {
        // Release claim only if Telegram send actually failed so next cron tick can retry once
        RUNTIME_CHART_SENT.delete(evId);
        if (claimedInDb && env?.DB) {
          await env.DB.prepare('DELETE FROM notifications_sent WHERE event_id = ?').bind(evId).run().catch(() => {});
        }
      }
      results.push({ sym, phase: isPost ? 'POST' : 'PRE', ok: tgOut.ok, error: tgOut.error || null });
      if (idx + 1 < syms.length) await new Promise((r) => setTimeout(r, 1100));
    } catch (err) {
      if (!force) {
        RUNTIME_CHART_SENT.delete(evId);
        if (claimedInDb && env?.DB) {
          await env.DB.prepare('DELETE FROM notifications_sent WHERE event_id = ?').bind(evId).run().catch(() => {});
        }
      }
      results.push({ sym, phase: isPost ? 'POST' : 'PRE', ok: false, error: err.message });
    }
  }
  return results;
}


/* ---------- Strategy-Wise Cloud Chart PNG with SL/TP Boxes up to T3 (v4.7.1 — Optional 15:35 Toggle + /strat Command) ---------- */
function wSimulateSessionStrategyBoxes(sym, sessionBars = [], bars5mFull = [], bars1m = [], strategyFilter = 'ALL', stratCfg = {}) {
  if (!sessionBars.length) return [];
  const sf = String(strategyFilter || 'ALL').toUpperCase();
  const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
  const sessDay = getDayIST(sessionBars[0].time);
  const rawSigs = [];

  // Scan confirmed bars of `sessDay` using our existing Cloud strategy evaluators!
  const startFullIdx = bars5mFull.findIndex((b) => getDayIST(b.time) === sessDay);
  if (startFullIdx >= 0) {
    for (let k = Math.max(25, startFullIdx); k < bars5mFull.length; k++) {
      if (getDayIST(bars5mFull[k].time) !== sessDay) break;
      const slice5 = bars5mFull.slice(0, k + 1);
      if (sf === 'ALL' || sf === 'SUPERTREND_PRO_V2' || sf === 'ST') {
        const s1 = wEvaluateLatestClosedSignal(sym, slice5, stratCfg);
        if (s1 && getDayIST(s1.timestamp) === sessDay && !rawSigs.some((x) => x.id === s1.id)) rawSigs.push(s1);
      }
      if (sf === 'ALL' || sf === 'VWAP_PRICE_ACTION' || sf === 'VWAP') {
        const s2 = wEvaluateLatestClosedVwapSignal(sym, slice5, stratCfg);
        if (s2 && getDayIST(s2.timestamp) === sessDay && !rawSigs.some((x) => x.id === s2.id)) rawSigs.push(s2);
      }
    }
  }
  if ((sf === 'ALL' || sf === 'ORB_930_935' || sf === 'ORB') && bars1m.length >= 15) {
    const day1mEnd = bars1m.length;
    for (let m = 15; m <= day1mEnd; m += 3) {
      const s3 = wEvaluateLatestClosedOrb1mSignal(sym, bars5mFull, bars1m.slice(0, m), stratCfg);
      if (s3 && getDayIST(s3.timestamp) === sessDay && !rawSigs.some((x) => x.id === s3.id)) rawSigs.push(s3);
    }
  }

  rawSigs.sort((a, b) => a.timestamp - b.timestamp);
  const outcomes = [];
  for (const sig of rawSigs.slice(0, 8)) {
    const entIdx = sessionBars.findIndex((b) => b.time >= sig.timestamp);
    if (entIdx < 0) continue;
    const isLong = sig.direction === 'LONG';
    const entry = Number(sig.entry), sl = Number(sig.sl), t1 = Number(sig.t1), t2 = Number(sig.t2), t3 = Number(sig.t3);
    const risk = Math.max(1, Math.abs(entry - sl));
    let curSL = sl, hitT1 = false, hitT2 = false, exIdx = sessionBars.length - 1, exPx = sessionBars[exIdx].close, outcome = 'EOD';
    for (let j = entIdx + 1; j < sessionBars.length; j++) {
      const b = sessionBars[j];
      if (isLong ? b.low <= curSL : b.high >= curSL) { exIdx = j; exPx = curSL; outcome = hitT2 ? 'TRAIL T1' : hitT1 ? 'TRAIL BE' : 'SL'; break; }
      if (isLong ? b.high >= t3 : b.low <= t3) { exIdx = j; exPx = t3; hitT1 = true; hitT2 = true; outcome = 'T3'; break; }
      if (isLong ? b.high >= t2 : b.low <= t2) { hitT1 = true; hitT2 = true; curSL = isLong ? Math.max(curSL, t1) : Math.min(curSL, t1); }
      else if (isLong ? b.high >= t1 : b.low <= t1) { hitT1 = true; curSL = isLong ? Math.max(curSL, entry) : Math.min(curSL, entry); }
    }
    const pts = Number(((isLong ? (exPx - entry) : (entry - exPx))).toFixed(1));
    const rMult = Number((pts / risk).toFixed(2));
    outcomes.push({
      strategyId: sig.strategyId || 'SUPERTREND_PRO_V2',
      direction: sig.direction, tier: sig.tier || 'NORMAL',
      entIdx, exIdx: Math.max(entIdx + 2, exIdx),
      entry, sl, t1, t2, t3, exPx, pts, rMult, outcome,
      t1Hit: hitT1, t2Hit: hitT2, t3Hit: outcome === 'T3'
    });
  }
  return outcomes;
}

async function renderCloudStrategyChartPNG({ symbol = 'NIFTY', dateStr = '', strategyFilter = 'ALL', bars5m = [], boxes = [] }) {
  const W = 900, H = 1380;
  const g = _createCanvasBuf(W, H);
  g.fillRect(0, 0, W, H, 255, 255, 255, 255);
  g.strokeRect(8, 8, W - 16, H - 16, 203, 213, 225, 255);
  g.fillRect(10, 10, W - 20, 8, 29, 78, 216, 255);

  const plotBars = (bars5m || []).filter((b) => b && Number.isFinite(b.open) && Number.isFinite(b.close)).slice(0, 78);
  const nBars = plotBars.length;
  const wins = boxes.filter((x) => x.pts > 0).length;
  const losses = boxes.filter((x) => x.pts < 0).length;
  const winPct = boxes.length ? Math.round((wins / boxes.length) * 100) : 0;
  const totPts = boxes.reduce((s, x) => s + x.pts, 0);

  const hX = 20, hY = 26, hW = W - 40, hH = 114;
  g.fillRect(hX, hY, hW, hH, 248, 250, 252, 255);
  g.strokeRect(hX, hY, hW, hH, 226, 232, 240, 255);
  g.fillRect(hX + 12, hY + 10, 290, 22, 224, 242, 254, 255);
  g.strokeRect(hX + 12, hY + 10, 290, 22, 29, 78, 216, 210);
  g.drawText(`STRATEGY REPLAY | ${strategyFilter} (UP TO T3)`, hX + 18, hY + 17, 29, 78, 216, 1, 'left');
  g.drawText(`${dateStr} | ALL ${nBars}/75 (5M)`, hX + hW - 14, hY + 17, 100, 116, 139, 1, 'right');

  g.drawText(`${symbol} STRATEGY SL/TP BOXES`, hX + 14, hY + 44, 15, 23, 42, 2, 'left');
  g.drawText(`${totPts >= 0 ? '+' : ''}${Math.round(totPts)} PTS (${winPct}% W)`, hX + hW - 14, hY + 44, totPts >= 0 ? 5 : 220, totPts >= 0 ? 150 : 38, totPts >= 0 ? 105 : 38, 2, 'right');
  g.drawText(`SIGNALS: ${boxes.length}  |  ${wins}W / ${losses}L  |  RED=RISK(SL)  GREEN=REWARD(T1/T2/T3)`, hX + 14, hY + 86, 71, 85, 105, 1, 'left');

  const pX = 20, pY = hY + hH + 12, axisW = 128, pW = W - 40 - axisW, pH = 920;
  const volH = 104, priceH = pH - volH - 12;
  g.fillRect(pX, pY, pW, pH, 255, 255, 255, 255);
  g.strokeRect(pX, pY, pW, pH, 203, 213, 225, 255);

  const allP = [];
  plotBars.forEach((b) => allP.push(b.high, b.low));
  boxes.forEach((bx) => allP.push(bx.entry, bx.sl, bx.t3));
  let minP = Math.min(...allP), maxP = Math.max(...allP);
  if (!Number.isFinite(minP) || maxP <= minP) { minP = 24900; maxP = 25200; }
  const pad = (maxP - minP) * 0.08;
  minP -= pad; maxP += pad;
  const yOf = (p) => pY + 14 + ((maxP - p) / (maxP - minP)) * (priceH - 22);

  const getMinIST = (ts) => { const d = new Date(ts + 19800000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const leftPad = 10, stepX = (pW - 20) / 75;
  const xOfSlot = (s) => pX + leftPad + (s + 0.5) * stepX;
  const barSlots = plotBars.map((b, i) => {
    const m = getMinIST(b.time);
    return (m >= 550 && m <= 940) ? Math.max(0, Math.min(74, Math.floor((m - 555) / 5))) : Math.max(0, Math.min(74, i));
  });
  const xOfBar = (i) => xOfSlot(barSlots[i] ?? i);

  for (let k = 1; k < 8; k++) g.hLine(pX + 1, pX + pW - 1, pY + (priceH * k) / 8, 234, 240, 248, 255, 0);
  const volTop = pY + priceH + 6;
  g.hLine(pX + 1, pX + pW - 1, volTop, 216, 224, 234, 255, 0);

  for (const [slot, lbl] of [[0, '09:15'], [12, '10:15'], [24, '11:15'], [36, '12:15'], [48, '13:15'], [60, '14:15'], [72, '15:15']]) {
    const vx = Math.round(xOfSlot(slot));
    g.vLine(vx, pY + 1, pY + pH - 1, 238, 243, 249, 255, 0);
    g.drawText(lbl, vx, pY + pH + 8, 100, 116, 139, 1, 'center');
  }

  // Draw SL/TP Boxes (Entry -> SL red, Entry -> T3 green, dashed T1 & T2 dividers!)
  for (const bx of boxes) {
    const x0 = Math.round(xOfBar(bx.entIdx) - stepX * 0.35);
    const x1 = Math.round(xOfBar(Math.min(nBars - 1, bx.exIdx)) + stepX * 0.35);
    const bw = Math.max(16, x1 - x0);
    const yE = yOf(bx.entry), ySL = yOf(bx.sl), yT1 = yOf(bx.t1), yT2 = yOf(bx.t2), yT3 = yOf(bx.t3);
    g.fillRect(x0, Math.min(yE, ySL), bw, Math.max(3, Math.abs(ySL - yE)), 239, 68, 68, 36);
    g.hLine(x0, x0 + bw, ySL, 220, 38, 38, 220, 0);
    g.fillRect(x0, Math.min(yE, yT3), bw, Math.max(4, Math.abs(yT3 - yE)), 16, 185, 129, 34);
    g.hLine(x0, x0 + bw, yT3, 5, 150, 105, 220, 0);
    g.hLine(x0, x0 + bw, yT1, 5, 150, 105, bx.t1Hit ? 235 : 135, 4);
    g.hLine(x0, x0 + bw, yT2, 5, 150, 105, bx.t2Hit ? 235 : 135, 4);
    g.hLine(x0, x0 + bw, yE, 37, 99, 235, 230, 0);
  }

  // Volume bars + Candlesticks
  const hasVol = plotBars.some((b) => (Number(b.volume) || 0) > 0);
  const volVals = plotBars.map((b) => hasVol ? (Number(b.volume) || 0) : Math.max(1, b.high - b.low));
  const maxV = Math.max(1, ...volVals), vBW = Math.max(2, Math.floor(stepX * 0.6));
  const bodyW = Math.max(3, Math.min(8, Math.floor(stepX * 0.64)));
  for (let i = 0; i < nBars; i++) {
    const b = plotBars[i], xc = Math.round(xOfBar(i)), bull = b.close >= b.open;
    const vh = Math.max(2, Math.round((volVals[i] / maxV) * (volH - 18)));
    g.fillRect(xc - Math.floor(vBW / 2), pY + pH - 4 - vh, vBW, vh, bull ? 16 : 239, bull ? 185 : 68, bull ? 129 : 68, 110);
    const rC = bull ? 5 : 220, gC = bull ? 150 : 38, bC = bull ? 105 : 38;
    g.vLine(xc, yOf(b.high), yOf(b.low), rC, gC, bC, 255, 0);
    const yT = yOf(Math.max(b.open, b.close)), yB = yOf(Math.min(b.open, b.close));
    g.fillRect(xc - Math.floor(bodyW / 2), yT, bodyW, Math.max(2, yB - yT), rC, gC, bC, 255);
  }

  // Outcome badges on top of candles
  for (const bx of boxes) {
    const xc = Math.round((xOfBar(bx.entIdx) + xOfBar(Math.min(nBars - 1, bx.exIdx))) / 2);
    const isWin = bx.pts > 0;
    const lbl = `${bx.outcome} ${bx.pts >= 0 ? '+' : ''}${Math.round(bx.pts)}PT`;
    const bw = lbl.length * 6 + 10;
    const bx0 = Math.max(pX + 6, Math.min(pX + pW - bw - 6, Math.round(xc - bw / 2)));
    const by0 = Math.max(pY + 12, Math.min(pY + priceH - 22, Math.round(Math.min(yOf(bx.t3), yOf(bx.sl)) - 20)));
    g.fillRect(bx0, by0, bw, 16, isWin ? 209 : 254, isWin ? 250 : 226, isWin ? 229 : 226, 255);
    g.strokeRect(bx0, by0, bw, 16, isWin ? 5 : 220, isWin ? 150 : 38, isWin ? 105 : 38, 220);
    g.drawText(lbl, bx0 + 5, by0 + 4, isWin ? 4 : 185, isWin ? 120 : 28, isWin ? 87 : 28, 1, 'left');
  }

  // Right price axis
  const axisX = pX + pW + 8;
  for (let k = 0; k <= 6; k++) {
    const v = maxP - ((maxP - minP) * k) / 6;
    g.drawText(String(Math.round(v)), axisX + 4, pY + 14 + ((priceH - 22) * k) / 6 - 3, 100, 116, 139, 1, 'left');
  }

  // Bottom Trade Summary Panel
  const fX = 20, fY = pY + pH + 26, fW = W - 40, fH = H - fY - 22;
  g.fillRect(fX, fY, fW, fH, 248, 250, 252, 255);
  g.strokeRect(fX, fY, fW, fH, 226, 232, 240, 255);
  g.drawText(`STRATEGY TRADE SUMMARY (${boxes.length} SIGNAL(S) · REWARD BOX UP TO T3)`, fX + 14, fY + 12, 15, 23, 42, 1, 'left');
  if (!boxes.length) {
    g.drawText('NO CONFIRMED SIGNALS TODAY - CAPITAL PRESERVED', fX + Math.round(fW / 2), fY + Math.round(fH / 2), 100, 116, 139, 1, 'center');
  } else {
    const cW = Math.floor((fW - 44) / 3), cH = 78;
    boxes.slice(0, 6).forEach((bx, idx) => {
      const rI = Math.floor(idx / 3), cI = idx % 3, x = fX + 12 + cI * (cW + 10), y = fY + 30 + rI * (cH + 10);
      const isWin = bx.pts > 0;
      g.fillRect(x, y, cW, cH, 255, 255, 255, 255);
      g.strokeRect(x, y, cW, cH, isWin ? 16 : 239, isWin ? 185 : 68, isWin ? 129 : 68, 200);
      g.drawText(`${wFmtStratShort(bx.strategyId)} ${bx.direction}`, x + 8, y + 10, isWin ? 4 : 185, isWin ? 120 : 28, isWin ? 87 : 28, 1, 'left');
      g.fillRect(x + 8, y + 26, cW - 16, 18, isWin ? 209 : 254, isWin ? 250 : 226, isWin ? 229 : 226, 255);
      g.drawText(`${bx.outcome} ${bx.pts >= 0 ? '+' : ''}${Math.round(bx.pts)}PT (${bx.rMult}R)`.slice(0, 24), x + 12, y + 31, isWin ? 4 : 185, isWin ? 120 : 28, isWin ? 87 : 28, 1, 'left');
      g.drawText(`E:${Math.round(bx.entry)} SL:${Math.round(bx.sl)} T3:${Math.round(bx.t3)}`, x + 8, y + 54, 100, 116, 139, 1, 'left');
    });
  }
  return _encodeRgbaToPngBlob(W, H, g.buf);
}

async function sendCloudStrategyCharts(env, cloudCfg, { dateKey = '', strategyFilter = 'ALL', force = false } = {}) {
  const syms = (Array.isArray(cloudCfg?.tradingInstruments) && cloudCfg.tradingInstruments.length ? cloudCfg.tradingInstruments : ['NIFTY']).filter((s) => INDEX_META[s]);
  const chatId = cloudCfg?.notif?.telegramChatId || env?.TELEGRAM_CHAT_ID || '';
  const upstoxTok = await getUpstoxToken(env);
  const results = [];

  for (let idx = 0; idx < syms.length; idx++) {
    const sym = syms[idx];
    const meta = INDEX_META[sym];
    const evId = `STRAT_CHART_${dateKey}_${sym}_${strategyFilter}`;
    if (!force && env?.DB) {
      const claim = await env.DB.prepare('INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)')
        .bind(evId, 'STRAT_CHART', 'TELEGRAM_PHOTO', Date.now()).run().catch(() => null);
      if (claim && (claim?.meta?.changes ?? 0) === 0) continue;
    }
    try {
      let bars5m = [], bars1m = [];
      const uKey = SYMBOL_TO_UPSTOX_INDEX[sym];
      if (upstoxTok && uKey) {
        const [u5, u1] = await Promise.all([
          fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '5m', days: 7 }).catch(() => null),
          fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '1m', days: 2 }).catch(() => null)
        ]);
        if (u5?.ok && u5.bars?.length >= 15) bars5m = u5.bars;
        if (u1?.ok && u1.bars?.length >= 15) bars1m = u1.bars;
      }
      if (bars5m.length < 15) {
        const y5 = await fetchYahooBars(meta.yahoo, '5m', '5d').catch(() => null);
        if (y5?.bars?.length) bars5m = y5.bars;
      }
      if (!bars5m.length) { results.push({ sym, ok: false, error: 'No 5m bars' }); continue; }
      const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
      const uDays = Array.from(new Set(bars5m.map((b) => getDayIST(b.time)))).sort();
      const targetDay = uDays[uDays.length - 1];
      const sess5m = bars5m.filter((b) => getDayIST(b.time) === targetDay);
      const boxes = wSimulateSessionStrategyBoxes(sym, sess5m, bars5m, bars1m, strategyFilter, cloudCfg.strategyCfg || {});
      const pngBlob = await renderCloudStrategyChartPNG({ symbol: sym, dateStr: targetDay, strategyFilter, bars5m: sess5m, boxes });
      const wins = boxes.filter((x) => x.pts > 0).length;
      const totPts = boxes.reduce((s, x) => s + x.pts, 0);
      const caption = [
        `${totPts >= 0 ? '🟢' : '🔴'} <b>${sym} · STRATEGY SL/TP CHART (${strategyFilter})</b>`,
        `📊 <b>${boxes.length} Signals · ${wins}W/${boxes.length - wins}L · Spot ${totPts >= 0 ? '+' : ''}${totPts.toFixed(0)} pts</b>`,
        `📅 <code>${targetDay}</code> · Reward Boxes: <code>SL → T3 (T1/T2 lines)</code>`
      ].join('\\n');
      const tgOut = await sendTelegramPhoto(env, chatId, pngBlob, caption, `${sym.toLowerCase()}-strategy-${targetDay}.png`);
      results.push({ sym, ok: Boolean(tgOut.ok), error: tgOut.error || null });
      if (idx + 1 < syms.length) await new Promise((r) => setTimeout(r, 900));
    } catch (err) {
      results.push({ sym, ok: false, error: err.message });
    }
  }
  return results;
}

async function sendTelegramPhoto(env, chatId, photoBlob, caption = '', filename = 'levels.png') {
  const token = env?.TELEGRAM_BOT_TOKEN;
  const targetChat = chatId || env?.TELEGRAM_CHAT_ID;
  if (!token || !targetChat) return { ok: false, status: 503, error: 'Telegram secret/chatId not configured in Worker.' };
  const fd = new FormData();
  fd.append('chat_id', String(targetChat));
  fd.append('photo', photoBlob, filename || 'levels.png');
  if (caption) {
    fd.append('caption', String(caption).slice(0, 1020));
    fd.append('parse_mode', 'HTML');
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: fd });
  const d = await res.json().catch(() => ({}));
  return { ok: Boolean(res.ok && d.ok), status: res.status, error: d.description || null, messageId: d.result?.message_id || null };
}

async function sendEmail(env, to, subject, text) {
  if (!env?.RESEND_API_KEY || !env?.EMAIL_FROM || !to) {
    return { ok: false, reason: 'Email provider secrets not configured' };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text })
  });
  return { ok: res.ok, status: res.status };
}

async function dispatchNotifications(env, payload) {
  const { eventId, type, title, body, telegramHtml = '', replyMarkup = null, pendingSignal = null, telegram, email, ntfyTopic, includeWebPush = true, skipClaim = false } = payload;
  if (!skipClaim && env?.DB && eventId) {
    try {
      const claim = await env.DB.prepare(
        'INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)'
      ).bind(eventId, type || 'EVENT', 'CLAIMED', Date.now()).run();
      if ((claim?.meta?.changes ?? 0) === 0) return { ok: true, duplicate: true };
    } catch (_) {
      const exists = await env.DB.prepare('SELECT event_id FROM notifications_sent WHERE event_id = ?').bind(eventId).first().catch(() => null);
      if (exists) return { ok: true, duplicate: true };
    }
  }

  // Save latest alert in D1 so SW background push wakes up and displays the exact message!
  await kvSet(env, 'latest_push_alert', { eventId, type, title, body, timestamp: Date.now() });

  const msg = telegramHtml ? telegramHtml : `<b>${title}</b>\n${body}`;
  const results = { ok: true, telegram: null, email: null, ntfy: null, webPush: null };
  const channels = [];

  if (telegram) {
    if (pendingSignal && pendingSignal.id && env?.DB) {
      await kvSet(env, `pending_sig_${pendingSignal.id}`, { ...pendingSignal, savedAt: Date.now() }).catch(() => {});
      await kvSet(env, 'latest_pending_sig', { ...pendingSignal, savedAt: Date.now() }).catch(() => {});
    }
    results.telegram = await sendTelegram(env, telegram.chatId, msg, replyMarkup);
    if (results.telegram.ok) channels.push('TELEGRAM');
  }
  const effectiveNtfy = ntfyTopic || env?.NTFY_TOPIC || '';
  if (effectiveNtfy) {
    results.ntfy = await sendNtfyPush(effectiveNtfy, title, body);
    if (results.ntfy.ok) channels.push('NTFY');
  }
  if (email && email.to) {
    results.email = await sendEmail(env, email.to, title, body);
    if (results.email.ok) channels.push('EMAIL');
  }
  if (includeWebPush && env?.VAPID_PUBLIC_KEY && env?.VAPID_PRIVATE_KEY) {
    const sub = await kvGet(env, 'web_push_subscription', null);
    if (sub?.endpoint) {
      results.webPush = await sendWebPushTrigger(env, sub);
      if (results.webPush.ok) channels.push('WEBPUSH');
    }
  }

  if (env?.DB && eventId) {
    if (channels.length) {
      await env.DB.prepare('UPDATE notifications_sent SET channel_summary = ? WHERE event_id = ?')
        .bind(channels.join(','), eventId).run().catch(() => {});
    } else if (telegram && results.telegram && !results.telegram.ok) {
      await env.DB.prepare('DELETE FROM notifications_sent WHERE event_id = ?').bind(eventId).run().catch(() => {});
    }
  }
  return results;
}

/* ---------- Sahi & Market Quote Helpers ---------- */

function getSahiToken(env) {
  return env?.SAHI_ACCESS_TOKEN || env?.BROKER_ACCESS_TOKEN || '';
}

async function callSahiRead(env, path) {
  const token = getSahiToken(env);
  if (!token) return { ok: false, status: 503, error: 'SAHI_ACCESS_TOKEN secret is not configured in Cloudflare Worker.' };
  try {
    const res = await fetch(`${SAHI_DIRECT_BASE}${path}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' }
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) return { ok: false, status: 401, authExpired: true, error: 'Sahi access token expired (resets 06:00 AM IST).' };
    if (!res.ok) return { ok: false, status: res.status, error: data.message || data.error || `Sahi HTTP ${res.status}`, raw: data };
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 502, error: `Sahi upstream error: ${err.message}` };
  }
}

async function callSahiStaticIpGateway(env, actionPath, body) {
  const token = getSahiToken(env);
  if (!token) return { ok: false, status: 503, error: 'SAHI_ACCESS_TOKEN secret is not configured in Cloudflare Worker.' };
  if (!env?.SAHI_EXECUTION_GATEWAY_URL || env?.SAHI_STATIC_IP_VERIFIED !== 'true') {
    return {
      ok: false,
      status: 412,
      error: 'Sahi order mutations require a registered Static IP. Configure SAHI_EXECUTION_GATEWAY_URL and SAHI_STATIC_IP_VERIFIED=true.'
    };
  }
  const gwUrl = env.SAHI_EXECUTION_GATEWAY_URL.replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };
  if (env.SAHI_GATEWAY_SECRET) headers['X-Gateway-Secret'] = env.SAHI_GATEWAY_SECRET;
  try {
    const res = await fetch(`${gwUrl}${actionPath}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      await logAudit(env, 'SAHI_GATEWAY', `${actionPath} failed (${res.status}): ${data.error || data.message || 'unknown'}`);
      return { ok: false, status: res.status, error: data.error || data.message || `Gateway HTTP ${res.status}`, raw: data };
    }
    return { ok: true, status: res.status, ...data };
  } catch (err) {
    await logAudit(env, 'SAHI_GATEWAY', `${actionPath} unreachable: ${err.message}`);
    return { ok: false, status: 502, error: `Static-IP Execution Gateway unreachable: ${err.message}` };
  }
}

async function fetchYahooBars(ySym, interval = '5m', range = '5d') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
  const json = await res.json();
  const r0 = json?.chart?.result?.[0];
  if (!r0) throw new Error('Invalid Yahoo payload');
  const ts = r0.timestamp || [];
  const q = r0.indicators?.quote?.[0] || {};
  const bars = [];
  const ivStr = String(interval || '5m').toLowerCase();
  const tfMin = ivStr === '1m' ? 1 : ivStr === '5m' ? 5 : ivStr === '15m' ? 15 : (ivStr === '60m' || ivStr === '1h') ? 60 : 0;
  const byB = new Map();
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i] ?? 0;
    if ([o, h, l, c].some((x) => x == null || !Number.isFinite(x))) continue;
    const rawTs = ts[i] * 1000;
    let bTs = rawTs;
    if (tfMin > 0) {
      const ist = new Date(rawTs + 19800000);
      const dayUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 19800000;
      const anchor = dayUtc + (9 * 60 + 15) * 60000;
      bTs = anchor + Math.floor((rawTs - anchor) / (tfMin * 60000)) * (tfMin * 60000);
    }
    const prev = byB.get(bTs);
    if (!prev) {
      byB.set(bTs, { time: bTs, date: new Date(bTs + 19800000).toISOString().slice(0, 10), open: o, high: h, low: l, close: c, volume: Number.isFinite(v) ? v : 0 });
    } else {
      prev.high = Math.max(prev.high, h);
      prev.low = Math.min(prev.low, l);
      prev.close = c;
      prev.volume = Math.max(prev.volume || 0, Number.isFinite(v) ? v : 0);
    }
  }
  const nowConfirm = Date.now() - 1500;
  const sortedY = Array.from(byB.values()).sort((a, b) => a.time - b.time);
  sortedY.forEach((b, idx, arr) => {
    bars.push({ ...b, confirmed: tfMin > 0 ? ((idx < arr.length - 1) || ((b.time + tfMin * 60000) <= nowConfirm)) : (idx < arr.length - 1) });
  });
  const meta = r0.meta || {};
  return {
    bars,
    ltp: Number(meta.regularMarketPrice) || bars[bars.length - 1]?.close || null,
    prevClose: Number(meta.chartPreviousClose ?? meta.previousClose ?? bars[0]?.open) || null
  };
}

async function fetchYahooFastQuote(ySym, bypassCache = false) {
  if (!bypassCache) {
    const hit = SYMBOL_QUOTE_CACHE.get(ySym);
    if (hit && (Date.now() - hit.ts) < SYMBOL_CACHE_TTL_MS) return hit.data;
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 2200);
  let res;
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=1d&interval=1m&includePrePost=false`;
    res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
  } finally {
    clearTimeout(tid);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const r0 = json?.chart?.result?.[0];
  const meta = r0?.meta;
  if (!meta) throw new Error('No meta');
  const q = r0?.indicators?.quote?.[0] || {};
  const vols = (q.volume || []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const ltp = Number(meta.regularMarketPrice);
  const prevClose = Number(meta.chartPreviousClose ?? meta.previousClose ?? ltp);
  const change = Number.isFinite(ltp) && Number.isFinite(prevClose) ? Number((ltp - prevClose).toFixed(2)) : null;
  const changePct = Number.isFinite(change) && prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(2)) : null;
  const out = {
    yahoo: ySym,
    ltp: Number.isFinite(ltp) ? ltp : null,
    prevClose: Number.isFinite(prevClose) ? prevClose : null,
    change, changePct,
    volume: vols.length ? vols[vols.length - 1] : (Number(meta.regularMarketVolume) || 0),
    marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now()
  };
  SYMBOL_QUOTE_CACHE.set(ySym, { ts: Date.now(), data: out });
  return out;
}

async function fetchUpstoxBatchLtp(env, instrumentKeys = []) {
  const token = await getUpstoxToken(env);
  if (!token || !instrumentKeys.length) return null;
  const uniqueKeys = Array.from(new Set(instrumentKeys.filter(Boolean)));
  const url = `${UPSTOX_BASE}/v3/market-quote/ltp?instrument_key=${encodeURIComponent(uniqueKeys.join(','))}`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 2500);
  let res;
  try {
    res = await fetch(url, { headers: upstoxHeaders(token), signal: ctrl.signal });
  } finally {
    clearTimeout(tid);
  }
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.status !== 'success' || !d.data) return null;
  const byKey = {};
  for (const [respKey, item] of Object.entries(d.data)) {
    const ikey = item?.instrument_token || respKey.replace(':', '|');
    const ltp = Number(item?.last_price);
    if (!Number.isFinite(ltp)) continue;
    const prevClose = Number.isFinite(Number(item?.cp)) && Number(item.cp) > 0 ? Number(item.cp) : ltp;
    const change = Number((ltp - prevClose).toFixed(2));
    const changePct = prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(2)) : 0;
    byKey[ikey] = { instrumentKey: ikey, ltp, prevClose, change, changePct, volume: Number(item?.volume) || 0, ltq: Number(item?.ltq) || 0, marketTime: Date.now() };
  }
  return byKey;
}

async function fetchUpstoxCandlesV3(env, { instrumentKey, interval = '5m', days = null, fromDateOverride = '', toDateOverride = '', intradayOnly = false }) {
  const token = await getUpstoxToken(env);
  if (!token) return { ok: false, status: 503, error: 'Upstox token not configured. Add your free Analytics Token in Settings -> 2. Upstox Free API.' };
  if (!instrumentKey) return { ok: false, status: 400, error: 'Missing instrument_key.' };

  const iv = String(interval || '5m').toLowerCase();
  let unit = 'minutes', step = 5, defDays = 25, chunkDays = 25, includeIntraday = true;
  if (iv === '1m') { unit = 'minutes'; step = 1; defDays = 5; chunkDays = 20; }
  else if (iv === '5m') { unit = 'minutes'; step = 5; defDays = 25; chunkDays = 25; }
  else if (iv === '15m') { unit = 'minutes'; step = 15; defDays = 50; chunkDays = 25; }
  else if (iv === '60m' || iv === '1h') { unit = 'hours'; step = 1; defDays = 180; chunkDays = 80; }
  else if (iv === '1d' || iv === 'day') { unit = 'days'; step = 1; defDays = 500; chunkDays = 350; includeIntraday = false; }

  const cacheKey = `${instrumentKey}|${iv}|${days || defDays}|${fromDateOverride}|${toDateOverride}|${intradayOnly ? 'I' : 'F'}`;
  const hit = UPSTOX_CANDLE_CACHE.get(cacheKey);
  if (hit && (Date.now() - hit.ts) < 3500) {
    return { ...hit.payload, cached: true };
  }

  const encKey = encodeURIComponent(instrumentKey);
  const hdrs = upstoxHeaders(token);
  const allRaw = [];
  let lastErr = '';

  const fetchUpstoxJsonWithRetry = async (url) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(url, { headers: hdrs });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d?.status === 'success' && Array.isArray(d?.data?.candles)) {
          return { ok: true, candles: d.data.candles };
        }
        const errMsg = d?.errors?.[0]?.message || d?.message || `HTTP ${r.status}`;
        if ((r.status === 429 || r.status >= 500) && attempt === 0) {
          await new Promise((res) => setTimeout(res, 380));
          continue;
        }
        return { ok: false, status: r.status, error: errMsg };
      } catch (e) {
        if (attempt === 0) { await new Promise((res) => setTimeout(res, 350)); continue; }
        return { ok: false, status: 502, error: e.message };
      }
    }
    return { ok: false, status: 502, error: 'Upstox fetch failed after retry' };
  };

  // 1. Fetch today's live intraday candles FIRST (Upstox V3 historical endpoint covers prior days!)
  let intraCount = 0;
  if (includeIntraday && !toDateOverride) {
    const intraRes = await fetchUpstoxJsonWithRetry(`${UPSTOX_BASE}/v3/historical-candle/intraday/${encKey}/${unit}/${step}`);
    if (intraRes.ok && intraRes.candles.length) {
      allRaw.push(...intraRes.candles);
      intraCount = intraRes.candles.length;
    } else if (intraRes.error) {
      lastErr = intraRes.error;
    }
    if (intraCount === 0 && unit === 'minutes' && step > 1) {
      const intra1m = await fetchUpstoxJsonWithRetry(`${UPSTOX_BASE}/v3/historical-candle/intraday/${encKey}/minutes/1`);
      if (intra1m.ok && intra1m.candles.length) {
        allRaw.push(...intra1m.candles);
        intraCount = intra1m.candles.length;
      }
    }
  }

  // 2. Fetch historical chunks (skip if `intradayOnly` already returned live session candles!)
  let chunksFetched = 0;
  if (!intradayOnly || !allRaw.length) {
    const istNow = new Date(Date.now() + 19800000);
    const todayUtc = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
    const defaultHistTo = (includeIntraday && !toDateOverride) ? new Date(todayUtc.getTime() - 86400000) : todayUtc;
    const toUtc = toDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(toDateOverride)
      ? new Date(`${toDateOverride}T00:00:00Z`)
      : defaultHistTo;
    const reqDays = Math.max(3, Math.min(730, Number(days) || defDays));
    const fromUtc = fromDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(fromDateOverride)
      ? new Date(`${fromDateOverride}T00:00:00Z`)
      : new Date(toUtc.getTime() - reqDays * 86400000);

    const chunks = [];
    let cursorEnd = toUtc.getTime();
    const minStart = fromUtc.getTime();
    while (cursorEnd >= minStart && chunks.length < 30) {
      const cursorStart = Math.max(minStart, cursorEnd - chunkDays * 86400000);
      chunks.push({ from: new Date(cursorStart).toISOString().slice(0, 10), to: new Date(cursorEnd).toISOString().slice(0, 10) });
      cursorEnd = cursorStart - 86400000;
    }
    chunksFetched = chunks.length;

    for (let b = 0; b < chunks.length; b += 4) {
      const batch = chunks.slice(b, b + 4);
      const settled = await Promise.all(batch.map((ch) =>
        fetchUpstoxJsonWithRetry(`${UPSTOX_BASE}/v3/historical-candle/${encKey}/${unit}/${step}/${ch.to}/${ch.from}`)
      ));
      for (const item of settled) {
        if (item.ok) allRaw.push(...item.candles);
        else if (item.error) lastErr = item.error;
      }
    }
  }

  if (!allRaw.length) return { ok: false, status: 502, error: lastErr || 'No Upstox V3 candles returned.' };

  const stepMsCalc = unit === 'minutes' ? step * 60000 : unit === 'hours' ? step * 3600000 : 86400000;
  const rawParsed = [];
  for (const row of allRaw) {
    const ts = Date.parse(row[0]);
    if (!Number.isFinite(ts)) continue;
    rawParsed.push({ ts, o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]), v: Number(row[5]) || 0, oi: Number(row[6]) || 0 });
  }
  rawParsed.sort((a, b) => a.ts - b.ts);

  const byTs = new Map();
  for (const r of rawParsed) {
    let bTs = r.ts;
    if (unit === 'minutes' || unit === 'hours') {
      const ist = new Date(r.ts + 19800000);
      const dayUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 19800000;
      const anchor = dayUtc + (9 * 60 + 15) * 60000;
      bTs = anchor + Math.floor((r.ts - anchor) / stepMsCalc) * stepMsCalc;
    }
    const prev = byTs.get(bTs);
    if (!prev) {
      byTs.set(bTs, { time: bTs, date: new Date(bTs + 19800000).toISOString().slice(0, 10), open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v, oi: r.oi });
    } else {
      prev.high = Math.max(prev.high, r.h);
      prev.low = Math.min(prev.low, r.l);
      prev.close = r.c;
      prev.volume = (r.ts > bTs) ? (prev.volume + r.v) : Math.max(prev.volume, r.v);
      if (r.oi > 0) prev.oi = r.oi;
    }
  }
  const nowConfirmMs = Date.now() - 1500;
  const bars = Array.from(byTs.values()).sort((a, b) => a.time - b.time).map((b, idx, arr) => ({
    ...b,
    confirmed: (idx < arr.length - 1) || ((b.time + stepMsCalc) <= nowConfirmMs)
  }));
  const payload = { ok: true, status: 200, source: 'LIVE (Upstox Free API V3)', bars, chunksFetched, intraCount, ltp: bars[bars.length - 1]?.close ?? null, timestamp: Date.now() };
  UPSTOX_CANDLE_CACHE.set(cacheKey, { ts: Date.now(), payload });
  if (UPSTOX_CANDLE_CACHE.size > 60) {
    const firstK = UPSTOX_CANDLE_CACHE.keys().next().value;
    if (firstK) UPSTOX_CANDLE_CACHE.delete(firstK);
  }
  return payload;
}


/* ---------- Official Upstox Instrument Search API for Near-Month Index Futures (<100ms, 0MB RAM!) ---------- */
const FUTURES_SEARCH_META = {
  NIFTY:      { exchange: 'NSE', segment: 'NSE_FO', underlying: 'NIFTY' },
  BANKNIFTY:  { exchange: 'NSE', segment: 'NSE_FO', underlying: 'BANKNIFTY' },
  FINNIFTY:   { exchange: 'NSE', segment: 'NSE_FO', underlying: 'FINNIFTY' },
  MIDCPNIFTY: { exchange: 'NSE', segment: 'NSE_FO', underlying: 'MIDCPNIFTY' },
  SENSEX:     { exchange: 'BSE', segment: 'BSE_FO', underlying: 'SENSEX' }
};
const ETF_VOLUME_PROXY_UPSTOX = {
  NIFTY:      { key: 'NSE_EQ|INF204KB14I2', symbol: 'NIFTYBEES' },
  BANKNIFTY:  { key: 'NSE_EQ|INF204KB15I9', symbol: 'BANKBEES' },
  SENSEX:     { key: 'NSE_EQ|INF204KB14I2', symbol: 'NIFTYBEES' },
  FINNIFTY:   { key: 'NSE_EQ|INF204KB15I9', symbol: 'BANKBEES' },
  MIDCPNIFTY: { key: 'NSE_EQ|INF204KB14I2', symbol: 'NIFTYBEES' }
};

async function searchUpstoxNearFutureForSymbol(env, sym) {
  const token = await getUpstoxToken(env);
  const meta = FUTURES_SEARCH_META[sym];
  if (!token || !meta) return null;

  const todayIso = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const hdrs = upstoxHeaders(token);

  // Per Official Upstox /v2/instruments/search API spec:
  // `segments=FUT` filters Futures (NOT `instrument_types=FUT` which is only for CE/PE/Series!).
  const attempts = [
    { query: sym, exchanges: meta.exchange, segments: 'FUT', expiry: 'current_month', records: '20', tag: 'FUT_CUR_M' },
    { query: sym, exchanges: meta.exchange, segments: 'FUT', expiry: 'next_month',    records: '20', tag: 'FUT_NXT_M' },
    { query: `${sym} FUT`, exchanges: meta.exchange, segments: 'FUT',                 records: '30', tag: 'FUT_ALL' },
    { query: `${sym} FUT`, exchanges: meta.exchange, segments: 'FO',                  records: '30', tag: 'FO_FALLBACK' }
  ];

  for (const att of attempts) {
    try {
      const qs = new URLSearchParams({
        query: att.query,
        exchanges: att.exchanges,
        segments: att.segments,
        page_number: '1',
        records: att.records
      });
      if (att.expiry) qs.set('expiry', att.expiry);

      const r = await fetch(`${UPSTOX_BASE}/v2/instruments/search?${qs.toString()}`, { headers: hdrs });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d?.status !== 'success' || !Array.isArray(d?.data) || !d.data.length) continue;

      const matches = d.data
        .filter((item) => {
          const itype = String(item.instrument_type || '').toUpperCase();
          const und = String(item.underlying_symbol || '').toUpperCase();
          const seg = String(item.segment || '').toUpperCase();
          const tsym = String(item.trading_symbol || '').toUpperCase();
          const expIso = String(item.expiry || '').slice(0, 10);
          const isFut = itype === 'FUT' || tsym.includes(' FUT');
          const matchesUnd = und === meta.underlying || tsym.startsWith(`${meta.underlying} `);
          return isFut && matchesUnd && seg === meta.segment && (!expIso || expIso >= todayIso);
        })
        .sort((a, b) => String(a.expiry || '').localeCompare(String(b.expiry || '')));

      if (matches.length) {
        const best = matches[0];
        return {
          symbol: sym,
          instrumentKey: best.instrument_key,
          tradingSymbol: best.trading_symbol || `${sym}_FUT`,
          segment: best.segment,
          expiryDate: String(best.expiry || '').slice(0, 10),
          lotSize: Number(best.lot_size) || null,
          discoveredVia: `UPSTOX_SEARCH_${att.tag}`
        };
      }
    } catch (_) {}
  }
  return null;
}

async function resolveUpstoxNearFuturesMap(env, forceRefresh = false, singleSymbol = null) {
  const now = Date.now();
  if (!forceRefresh && runtimeFuturesMap?.contracts && runtimeFuturesMap.expiresAt > now) {
    if (!singleSymbol || runtimeFuturesMap.contracts[singleSymbol]) return runtimeFuturesMap;
  }
  if (!forceRefresh) {
    const saved = await kvGet(env, 'upstox_futures_keys_v2', null);
    if (saved?.contracts && saved.expiresAt > now && Object.keys(saved.contracts).length) {
      runtimeFuturesMap = saved;
      if (!singleSymbol || saved.contracts[singleSymbol]) return saved;
    }
  }

  const existingContracts = { ...(runtimeFuturesMap?.contracts || {}) };
  const targetSyms = singleSymbol && FUTURES_SEARCH_META[singleSymbol]
    ? [singleSymbol]
    : Object.keys(FUTURES_SEARCH_META);

  const settled = await Promise.allSettled(targetSyms.map((s) => searchUpstoxNearFutureForSymbol(env, s)));
  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled' && res.value?.instrumentKey) {
      existingContracts[targetSyms[idx]] = res.value;
    }
  });

  const entry = {
    contracts: existingContracts,
    updatedAt: now,
    expiresAt: now + 12 * 3600 * 1000
  };
  if (Object.keys(existingContracts).length) {
    runtimeFuturesMap = entry;
    await kvSet(env, 'upstox_futures_keys_v2', entry);
  }
  return entry;
}

async function fetchUpstoxLiveExpiries(env, symbol) {
  const token = await getUpstoxToken(env);
  if (!token) return { ok: false, status: 503, error: 'Upstox token not configured.' };
  const sym = String(symbol || 'NIFTY').toUpperCase();
  const instKey = SYMBOL_TO_UPSTOX_INDEX[sym];
  if (!instKey) return { ok: false, status: 400, error: `Unsupported symbol: ${sym}` };
  const cached = UPSTOX_EXPIRY_CACHE.get(sym);
  if (cached && (Date.now() - cached.ts) < 6 * 3600 * 1000) return { ...cached.payload, cached: true };
  const kvExpKey = `upstox_expiries_v1_${sym}`;
  if (env?.DB) {
    const savedExp = await kvGet(env, kvExpKey, null);
    if (savedExp?.expiries?.length && (Date.now() - (savedExp.timestamp || 0)) < 12 * 3600 * 1000) {
      UPSTOX_EXPIRY_CACHE.set(sym, { ts: savedExp.timestamp, payload: savedExp });
      return { ...savedExp, cached: true };
    }
  }
  const r = await fetch(`${UPSTOX_BASE}/v2/option/contract?instrument_key=${encodeURIComponent(instKey)}`, { headers: upstoxHeaders(token) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d?.status !== 'success' || !Array.isArray(d?.data)) return { ok: false, status: r.status || 502, error: d?.errors?.[0]?.message || `Upstox expiries HTTP ${r.status}` };
  const isoSet = new Set();
  for (const item of d.data) { if (item?.expiry && /^\d{4}-\d{2}-\d{2}$/.test(item.expiry)) isoSet.add(item.expiry); }
  const payload = { ok: true, status: 200, symbol: sym, expiries: Array.from(isoSet).sort().slice(0, 8).map((iso) => ({ isoDate: iso, expiryCode: isoToExpiryCode(iso) })), timestamp: Date.now() };
  UPSTOX_EXPIRY_CACHE.set(sym, { ts: Date.now(), payload });
  if (env?.DB && payload.expiries.length) await kvSet(env, kvExpKey, payload).catch(() => {});
  return payload;
}

/* ---------- Server-Side Supertrend Pro V2 Engine (Exact Pine V2 Rules for Closed-App Cron Trading) ---------- */

function wCalcEMA(src, len) {
  const out = new Array(src.length).fill(NaN);
  const alpha = 2 / (len + 1);
  let sum = 0, cnt = 0, prev = NaN;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    if (Number.isNaN(prev)) { sum += v; cnt++; if (cnt === len) { prev = sum / len; out[i] = prev; } }
    else { prev = alpha * v + (1 - alpha) * prev; out[i] = prev; }
  }
  return out;
}

function wCalcRMA(src, len) {
  const out = new Array(src.length).fill(NaN);
  const alpha = 1 / len;
  let sum = 0, cnt = 0, prev = NaN;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    if (Number.isNaN(prev)) { sum += v; cnt++; if (cnt === len) { prev = sum / len; out[i] = prev; } }
    else { prev = alpha * v + (1 - alpha) * prev; out[i] = prev; }
  }
  return out;
}

function wCalcSMA(src, len) {
  const out = new Array(src.length).fill(NaN);
  let sum = 0, valid = 0;
  for (let i = 0; i < src.length; i++) {
    if (Number.isFinite(src[i])) { sum += src[i]; valid++; }
    if (i >= len && Number.isFinite(src[i - len])) { sum -= src[i - len]; valid--; }
    if (i >= len - 1 && valid === len) out[i] = sum / len;
  }
  return out;
}

function wEvaluateLatestClosedSignal(symbol, bars, userCfg = {}) {
  const n = bars.length;
  if (n < 60) return null;
  const meta = INDEX_META[symbol] || { strikeStep: 50, lotSize: 65 };
  const cfg = {
    stLen: 10, stMult: 3.0, pbLen: 21, brkLen: 10, revLen: 20, gapBars: 5,
    emaLen: 200, adxLen: 14, adxMin: 18.0, atrLen: 14, atrAvgLen: 50,
    atrLowR: 0.6, atrExtR: 3.0, bodyMinPct: 50, closeLocPct: 65, extMult: 2.0,
    minScore: 5, strongScore: 6, slMult: 1.5, t1R: 1.0, t2R: 2.0, t3R: 3.0,
    slModel: 'ATR_BASELINE', targetMode: 'R_MULTIPLE',
    ...userCfg
  };

  const closes = bars.map((b) => b.close);
  const tr = bars.map((b, i) => i === 0 ? (b.high - b.low) : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)));
  const atrSt = wCalcRMA(tr, cfg.stLen);
  const atrV = wCalcRMA(tr, cfg.atrLen);
  const atrAvg = wCalcSMA(atrV, cfg.atrAvgLen);
  const emaTrend = wCalcEMA(closes, cfg.emaLen);
  const emaFast = wCalcEMA(closes, cfg.pbLen);

  // Supertrend
  const st = new Array(n).fill(NaN);
  const dir = new Array(n).fill(NaN);
  const ub = new Array(n).fill(NaN);
  const lb = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(atrSt[i])) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    let u = hl2 + cfg.stMult * atrSt[i], l = hl2 - cfg.stMult * atrSt[i];
    if (i > 0 && Number.isFinite(lb[i - 1])) l = (l > lb[i - 1] || bars[i - 1].close < lb[i - 1]) ? l : lb[i - 1];
    if (i > 0 && Number.isFinite(ub[i - 1])) u = (u < ub[i - 1] || bars[i - 1].close > ub[i - 1]) ? u : ub[i - 1];
    lb[i] = l; ub[i] = u;
    const prevST = i > 0 ? st[i - 1] : NaN;
    const d = !Number.isFinite(prevST) ? 1 : (prevST === ub[i - 1] ? (bars[i].close > u ? -1 : 1) : (bars[i].close < l ? 1 : -1));
    dir[i] = d; st[i] = d === -1 ? l : u;
  }

  // DMI / ADX
  const pDM = new Array(n).fill(0), mDM = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = bars[i].high - bars[i - 1].high, dn = bars[i - 1].low - bars[i].low;
    pDM[i] = (up > dn && up > 0) ? up : 0; mDM[i] = (dn > up && dn > 0) ? dn : 0;
  }
  const trR = wCalcRMA(tr, cfg.adxLen), pR = wCalcRMA(pDM, cfg.adxLen), mR = wCalcRMA(mDM, cfg.adxLen);
  const dx = trR.map((t, i) => {
    if (!Number.isFinite(t) || t === 0) return NaN;
    const dp = (100 * pR[i]) / t, dm = (100 * mR[i]) / t;
    return (dp + dm) === 0 ? 0 : (100 * Math.abs(dp - dm)) / (dp + dm);
  });
  const adx = wCalcRMA(dx, cfg.adxLen);

  // Resample 60m HTF from 5m bars
  const htfMap = new Map();
  const hMs = 60 * 60 * 1000;
  for (const b of bars) {
    const k = Math.floor(b.time / hMs) * hMs;
    if (!htfMap.has(k)) htfMap.set(k, { time: k, close: b.close });
    else htfMap.get(k).close = b.close;
  }
  const htfBars = Array.from(htfMap.values()).sort((a, b) => a.time - b.time);
  const htfEma = wCalcEMA(htfBars.map((x) => x.close), 50);

  // Evaluate the exact latest CONFIRMED closed bar (`n-1` if already closed before forming bar appears, else `n-2`)!
  const i = (bars[n - 1]?.confirmed === true) ? (n - 1) : (n - 2);
  if (i < 25 || !Number.isFinite(atrV[i]) || !Number.isFinite(adx[i])) return null;
  const b = bars[i];
  const ist = new Date(b.time + 19800000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (mins < 570 || mins > 915) return null; // 09:30 - 15:15 IST

  const atrRatio = Number.isFinite(atrAvg[i]) && atrAvg[i] > 0 ? atrV[i] / atrAvg[i] : 1;
  if (atrRatio < cfg.atrLowR || atrRatio > cfg.atrExtR) return null;
  if (adx[i] <= cfg.adxMin) return null;

  // Completed 60m HTF alignment
  let hIdx = -1;
  for (let k = 0; k < htfBars.length; k++) {
    if (htfBars[k].time + hMs <= b.time) hIdx = k;
  }
  const htfBull = hIdx >= 0 && Number.isFinite(htfEma[hIdx]) ? htfBars[hIdx].close > htfEma[hIdx] : true;
  const htfBear = hIdx >= 0 && Number.isFinite(htfEma[hIdx]) ? htfBars[hIdx].close < htfEma[hIdx] : true;

  const upTrend = dir[i] < 0, dnTrend = dir[i] > 0;
  const flipUp = upTrend && dir[i - 1] > 0, flipDn = dnTrend && dir[i - 1] < 0;
  const trendBullOk = !Number.isFinite(emaTrend[i]) || b.close > emaTrend[i];
  const trendBearOk = !Number.isFinite(emaTrend[i]) || b.close < emaTrend[i];
  const crossUp = b.close > emaFast[i] && bars[i - 1].close <= emaFast[i - 1];
  const crossDn = b.close < emaFast[i] && bars[i - 1].close >= emaFast[i - 1];

  let hiN = -Infinity, loN = Infinity;
  for (let k = Math.max(0, i - cfg.brkLen); k < i; k++) {
    if (bars[k].high > hiN) hiN = bars[k].high;
    if (bars[k].low < loN) loN = bars[k].low;
  }
  const brkL = upTrend && b.close > hiN && b.close > b.open;
  const brkS = dnTrend && b.close < loN && b.close < b.open;
  const pullL = upTrend && crossUp, pullS = dnTrend && crossDn;
  const setupL = flipUp || pullL || brkL;
  const setupS = flipDn || pullS || brkS;

  const rng = b.high - b.low;
  const bodyPct = rng > 0 ? (Math.abs(b.close - b.open) / rng) * 100 : 0;
  const locBull = rng > 0 ? ((b.close - b.low) / rng) * 100 : 0;
  const locBear = rng > 0 ? ((b.high - b.close) / rng) * 100 : 0;
  const momBull = b.close > b.open && bodyPct >= cfg.bodyMinPct && locBull >= cfg.closeLocPct;
  const momBear = b.close < b.open && bodyPct >= cfg.bodyMinPct && locBear >= cfg.closeLocPct;
  const extOk = Number.isFinite(emaFast[i]) && Math.abs(b.close - emaFast[i]) <= cfg.extMult * atrV[i];
  const volNorm = atrRatio >= cfg.atrLowR && atrRatio <= 1.5;

  const scoreL = 3 + (volNorm ? 1 : 0) + (momBull ? 1 : 0) + (extOk ? 1 : 0);
  const scoreS = 3 + (volNorm ? 1 : 0) + (momBear ? 1 : 0) + (extOk ? 1 : 0);
  const minReqScore = Math.max(4, Number(cfg.minScore) || 5);
  const buyL = setupL && htfBull && trendBullOk && scoreL >= minReqScore;
  const buyS = setupS && htfBear && trendBearOk && scoreS >= minReqScore;
  if (!buyL && !buyS) return null;

  const isL = buyL;
  const entry = Number(b.close.toFixed(2));
  const baselineDist = atrV[i] * cfg.slMult;
  let sl = isL ? entry - baselineDist : entry + baselineDist;

  // Respect user's chosen SL model from Backtester!
  const swing = (from, to) => {
    let v = isL ? Infinity : -Infinity;
    for (let k = Math.max(0, from); k <= Math.min(n - 1, to); k++) v = isL ? Math.min(v, bars[k].low) : Math.max(v, bars[k].high);
    return v;
  };
  if (cfg.slModel === 'PREV3_INC') sl = swing(i - 2, i);
  else if (cfg.slModel === 'PREV3_STRICT') sl = swing(i - 3, i - 1);
  else if (cfg.slModel === 'PREV3_BUF') sl = isL ? swing(i - 2, i) - atrV[i] * 0.15 : swing(i - 2, i) + atrV[i] * 0.15;
  else if (cfg.slModel === 'HALF_SIG_HL') sl = (b.high + b.low) / 2;
  else if (cfg.slModel === 'HALF_SIG_BODY') sl = (b.open + b.close) / 2;
  else if (cfg.slModel === 'HALF_PREV_HL') sl = (bars[i - 1].high + bars[i - 1].low) / 2;
  else if (cfg.slModel === 'SIG_CANDLE_HL') sl = isL ? b.low : b.high;
  else if (cfg.slModel === 'SUPERTREND_LINE' && Number.isFinite(st[i])) sl = st[i];
  else if (cfg.slModel === 'ATR_TIGHT_1X') sl = isL ? entry - atrV[i] : entry + atrV[i];
  else if (cfg.slModel === 'HYBRID_CLAMPED') {
    const sw = swing(i - 2, i);
    const d = Math.max(atrV[i] * 0.5, Math.min(atrV[i] * 1.5, isL ? (entry - sw) : (sw - entry)));
    sl = isL ? entry - d : entry + d;
  } else if (cfg.slModel === 'EMA21_STRUCT' && Number.isFinite(emaFast[i])) {
    sl = isL ? emaFast[i] - atrV[i] * 0.1 : emaFast[i] + atrV[i] * 0.1;
  }

  let dist = isL ? (entry - sl) : (sl - entry);
  if (!Number.isFinite(dist) || dist < Math.max(1, atrV[i] * 0.15)) {
    dist = Math.max(1, atrV[i] * 0.5);
    sl = isL ? entry - dist : entry + dist;
  }
  const unit = cfg.targetMode === 'FIXED_ATR' ? baselineDist : dist;
  const r2 = (v) => Number(v.toFixed(2));
  const strike = Math.round(entry / meta.strikeStep) * meta.strikeStep;
  const optBias = isL ? 'CE' : 'PE';
  const setup = (isL ? flipUp : flipDn) ? 'FLIP' : (isL ? pullL : pullS) ? 'PULLBACK' : 'BREAKOUT';
  const setupShort = setup === 'FLIP' ? 'FL' : setup === 'PULLBACK' ? 'PB' : 'BK';

  return {
    id: `${symbol}_${b.time}_${isL ? 'LONG' : 'SHORT'}_${setupShort}`,
    strategyId: 'SUPERTREND_PRO_V2',
    entryTimeframe: '5m',
    instrument: symbol,
    direction: isL ? 'LONG' : 'SHORT',
    optionBias: optBias,
    tier: (isL ? scoreL : scoreS) >= (Number(cfg.strongScore) || 6) ? 'STRONG' : 'NORMAL',
    setup,
    timestamp: b.time,
    signalCloseTime: b.time + 300000,
    confirmed: true,
    entry,
    sl: r2(sl),
    t1: r2(isL ? entry + unit * cfg.t1R : entry - unit * cfg.t1R),
    t2: r2(isL ? entry + unit * cfg.t2R : entry - unit * cfg.t2R),
    t3: r2(isL ? entry + unit * cfg.t3R : entry - unit * cfg.t3R),
    riskDistance: r2(dist),
    refStrike: strike,
    adx: r2(adx[i])
  };
}

/**
 * 24x7 Autonomous Cloud Background Engine (Runs every 1 minute via Cloudflare Cron Trigger
 * even when the user's phone is locked or the app is completely closed!).
 */

function wEvaluateLatestClosedOrb1mSignal(symbol, bars5m = [], bars1m = [], userCfg = {}) {
  if (!Array.isArray(bars1m) || bars1m.length < 15) return null;
  const meta = INDEX_META[symbol] || { strikeStep: 50, lotSize: 65 };
  const useAtrSl = String(userCfg.orbSlMode || 'WICK_STRUCT').toUpperCase() === 'ATR';
  const atrSlMult = Math.max(0.5, Math.min(3.0, Number(userCfg.orbAtrSlMult) || 1.2));
  const minRR = Math.max(2.0, Number(userCfg.orbMinRR) || 2.0);
  const getIST = (ts) => {
    const d = new Date(ts + 19800000);
    return { dateKey: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
  };
  const todayKey = getIST(bars1m[bars1m.length - 1].time).dateKey;
  const day1m = bars1m.filter((b) => getIST(b.time).dateKey === todayKey && b.confirmed !== false);
  if (day1m.length < 8) return null;

  const orbBars = day1m.filter((b) => { const m = getIST(b.time).mins; return m >= 570 && m <= 574; });
  if (orbBars.length < 5) return null;
  const orbHigh = Math.max(...orbBars.map((b) => b.high));
  const orbLow = Math.min(...orbBars.map((b) => b.low));

  let atr5 = Math.max(15, (orbHigh - orbLow) * 0.5);
  if (Array.isArray(bars5m) && bars5m.length >= 16) {
    const tr = bars5m.slice(-15).map((b, i, arr) => i === 0 ? (b.high - b.low) : Math.max(b.high - b.low, Math.abs(b.high - arr[i - 1].close), Math.abs(b.low - arr[i - 1].close)));
    atr5 = tr.reduce((a, b) => a + b, 0) / tr.length;
  }

  let armedUp = false, armedDn = false, armedUpIdx = -1, armedDnIdx = -1;
  let latestSig = null;
  const touchTol = Math.max(2, atr5 * 0.14);

  for (let i = 1; i < day1m.length; i++) {
    const b = day1m[i];
    const m = getIST(b.time).mins;
    if (m < 575 || m > 885) continue;
    const rng = Math.max(0.05, b.high - b.low);
    const upWick = ((b.high - Math.max(b.open, b.close)) / rng) * 100;
    const loWick = ((Math.min(b.open, b.close) - b.low) / rng) * 100;
    const closeLoc = ((b.close - b.low) / rng) * 100;
    let isLong = null, structSL = 0, tier = 'NORMAL';

    if (armedUp && i > armedUpIdx && b.low <= (orbHigh + touchTol) && b.close > orbHigh && loWick >= 30 && (b.close > b.open || closeLoc >= 58)) {
      isLong = true;
      tier = (loWick >= 45 && closeLoc >= 65) ? 'STRONG' : 'NORMAL';
      const lows = [b.low, day1m[i - 1].low, i >= 2 ? day1m[i - 2].low : b.low];
      structSL = Math.min(...lows) - Math.max(2, Math.min(6, atr5 * 0.08));
    } else if (armedDn && i > armedDnIdx && b.high >= (orbLow - touchTol) && b.close < orbLow && upWick >= 30 && (b.close < b.open || closeLoc <= 42)) {
      isLong = false;
      tier = (upWick >= 45 && closeLoc <= 35) ? 'STRONG' : 'NORMAL';
      const highs = [b.high, day1m[i - 1].high, i >= 2 ? day1m[i - 2].high : b.high];
      structSL = Math.max(...highs) + Math.max(2, Math.min(6, atr5 * 0.08));
    }

    if (b.close > orbHigh && !armedUp) { armedUp = true; armedUpIdx = i; }
    if (b.close < orbLow && !armedDn) { armedDn = true; armedDnIdx = i; }

    if (isLong !== null) {
      const entry = Number(b.close.toFixed(2));
      let dist = useAtrSl ? Math.max(8, atr5 * atrSlMult) : (isLong ? (entry - structSL) : (structSL - entry));
      if (!useAtrSl) dist = Math.max(Math.max(8, atr5 * 0.30), Math.min(atr5 * 1.85, dist));
      const sl = Number((isLong ? entry - dist : entry + dist).toFixed(2));
      const t1 = Number((isLong ? entry + dist * minRR : entry - dist * minRR).toFixed(2));
      const t2 = Number((isLong ? entry + dist * (minRR + 1) : entry - dist * (minRR + 1)).toFixed(2));
      const t3 = Number((isLong ? entry + dist * (minRR + 2) : entry - dist * (minRR + 2)).toFixed(2));
      latestSig = {
        id: `${symbol}_${b.time}_ORB1M_${isLong ? 'LONG' : 'SHORT'}_ORB_WICK_RETEST`,
        strategyId: 'ORB_930_935', entryTimeframe: '1m', instrument: symbol,
        direction: isLong ? 'LONG' : 'SHORT', optionBias: isLong ? 'CE' : 'PE',
        tier, setup: 'ORB_WICK_RETEST', timestamp: b.time, signalCloseTime: b.time + 60000,
        entry, sl, t1, t2, t3, riskDistance: Number(dist.toFixed(2)), riskReward: `1:${minRR} / 1:${minRR + 1} / 1:${minRR + 2}`,
        refStrike: Math.round(entry / meta.strikeStep) * meta.strikeStep, adx: 24
      };
    }
  }
  return latestSig;
}


function wCalcDMI(bars, len = 14) {
  const n = bars.length;
  const adx = new Array(n).fill(NaN);
  if (n < len + 2) return adx;
  const tr = new Array(n).fill(0), plusDM = new Array(n).fill(0), minusDM = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const dn = bars[i - 1].low - bars[i].low;
    plusDM[i] = (up > dn && up > 0) ? up : 0;
    minusDM[i] = (dn > up && dn > 0) ? dn : 0;
    tr[i] = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - bars[i - 1].close), Math.abs(bars[i].low - bars[i - 1].close));
  }
  const sTR = wCalcRMA(tr, len), sP = wCalcRMA(plusDM, len), sM = wCalcRMA(minusDM, len);
  const dx = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(sTR[i]) || sTR[i] <= 0) continue;
    const pDI = (100 * sP[i]) / sTR[i], mDI = (100 * sM[i]) / sTR[i];
    const sum = pDI + mDI;
    if (sum > 0) dx[i] = (100 * Math.abs(pDI - mDI)) / sum;
  }
  return wCalcRMA(dx, len);
}

function wCalcSessionVWAP(bars) {
  const n = bars.length;
  const values = new Array(n).fill(NaN);
  let curDay = '', cumPV = 0, cumV = 0, cumTP = 0, cnt = 0;
  let hasVol = false;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const dKey = b.date || new Date(b.time + 19800000).toISOString().slice(0, 10);
    if (dKey !== curDay) { curDay = dKey; cumPV = 0; cumV = 0; cumTP = 0; cnt = 0; }
    if (Number.isFinite(b.mappedVwap) && b.mappedVwap > 0) {
      values[i] = b.mappedVwap;
      hasVol = true;
      continue;
    }
    const tp = (b.high + b.low + b.close) / 3;
    const v = Number(b.volume) || 0;
    if (v > 0) { cumPV += tp * v; cumV += v; hasVol = true; }
    cumTP += tp; cnt++;
    values[i] = cumV > 0 ? (cumPV / cumV) : (cnt > 0 ? (cumTP / cnt) : NaN);
  }
  return { values, isTwap: !hasVol };
}

function wCalcVolRatio(bars, len = 20) {
  const n = bars.length;
  const out = new Array(n).fill(NaN);
  const vols = bars.map((b) => Number(b.volume) || 0);
  const sma = wCalcSMA(vols, len);
  for (let i = 0; i < n; i++) {
    if (vols[i] > 0 && Number.isFinite(sma[i]) && sma[i] > 0) out[i] = Number((vols[i] / sma[i]).toFixed(2));
  }
  return out;
}

async function wAttachCloudFuturesVolume(env, sym, bars5m) {
  if (!Array.isArray(bars5m) || !bars5m.length) return bars5m;
  if (bars5m.some((b) => (Number(b.volume) || 0) > 0)) return bars5m;
  try {
    const fMap = await resolveUpstoxNearFuturesMap(env, false, sym);
    const fMeta = fMap?.contracts?.[sym];
    if (!fMeta?.instrumentKey) return bars5m;
    const fRes = await fetchUpstoxCandlesV3(env, { instrumentKey: fMeta.instrumentKey, interval: '5m', days: 1, intradayOnly: true });
    if (!fRes?.ok || !Array.isArray(fRes.bars) || !fRes.bars.length) return bars5m;
    const pMap = new Map();
    let curDay = '', cumPV = 0, cumV = 0;
    for (const pb of fRes.bars) {
      const dk = pb.date || new Date(pb.time + 19800000).toISOString().slice(0, 10);
      if (dk !== curDay) { curDay = dk; cumPV = 0; cumV = 0; }
      const v = Number(pb.volume) || 0;
      const hlc3 = (pb.high + pb.low + pb.close) / 3;
      if (v > 0 && Number.isFinite(hlc3)) { cumPV += hlc3 * v; cumV += v; }
      pMap.set(Math.floor(pb.time / 300000), { vol: v, close: pb.close, vwap: cumV > 0 ? (cumPV / cumV) : NaN });
    }
    return bars5m.map((sb) => {
      const m = pMap.get(Math.floor(sb.time / 300000));
      if (!m || m.vol <= 0) return sb;
      const basis = Number.isFinite(m.close) && Number.isFinite(sb.close) ? (m.close - sb.close) : 0;
      const mappedVwap = Number.isFinite(m.vwap) ? Number((m.vwap - basis).toFixed(2)) : undefined;
      return { ...sb, volume: m.vol, volumeSource: 'FUTURES', mappedVwap };
    });
  } catch (_) {
    return bars5m;
  }
}

function wEvaluateLatestClosedVwapSignal(symbol, bars, userCfg = {}) {
  const n = Array.isArray(bars) ? bars.length : 0;
  if (n < 25) return null;
  const meta = INDEX_META[symbol] || { strikeStep: 50, lotSize: 65 };
  const cfg = { atrLen: 14, adxLen: 14, gapBars: 4, t1R: 1.0, t2R: 2.0, t3R: 3.0, strictVolumeGate: false, minBreakoutVolRatio: 1.1, ...userCfg };

  const closes = bars.map((b) => b.close);
  const ema8 = wCalcEMA(closes, 8);
  const ema13 = wCalcEMA(closes, 13);
  const tr = bars.map((b, i) => i === 0 ? (b.high - b.low) : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)));
  const atrV = wCalcRMA(tr, cfg.atrLen || 14);
  const adxV = wCalcDMI(bars, cfg.adxLen || 14);
  const { values: vwap } = wCalcSessionVWAP(bars);
  const volRatio = wCalcVolRatio(bars, 20);
  const getIST = (ts) => {
    const d = new Date(ts + 19800000);
    return { dateKey: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
  };

  let lastLongBar = -999, lastShortBar = -999, latest = null;
  for (let i = 3; i < n; i++) {
    const b = bars[i];
    if (b.confirmed === false) continue;
    const info = getIST(b.time);
    if (info.mins < 570 || info.mins > 900) continue;
    if (getIST(bars[i - 1].time).dateKey !== info.dateKey) continue;
    const vw = vwap[i], atr = atrV[i];
    if (!Number.isFinite(vw) || !Number.isFinite(atr) || atr <= 0) continue;

    const rng = Math.max(0.05, b.high - b.low);
    const bodyPct = (Math.abs(b.close - b.open) / rng) * 100;
    const upWick = ((b.high - Math.max(b.open, b.close)) / rng) * 100;
    const loWick = ((Math.min(b.open, b.close) - b.low) / rng) * 100;
    const closeLoc = ((b.close - b.low) / rng) * 100;
    const bullBar = b.close > b.open, bearBar = b.close < b.open;
    const adxVal = adxV[i] || 0;
    const e8 = ema8[i], e13 = ema13[i];
    const emaBull = Number.isFinite(e8) && Number.isFinite(e13) && e8 > e13;
    const emaBear = Number.isFinite(e8) && Number.isFinite(e13) && e8 < e13;
    const vwapNearEma = Number.isFinite(e8) && Number.isFinite(e13) && Math.abs(vw - ((e8 + e13) / 2)) <= atr * 0.30;
    const p1A = Number.isFinite(vwap[i - 1]) && bars[i - 1].close > vwap[i - 1];
    const p2A = Number.isFinite(vwap[i - 2]) && bars[i - 2].close > vwap[i - 2];
    const p1B = Number.isFinite(vwap[i - 1]) && bars[i - 1].close < vwap[i - 1];
    const p2B = Number.isFinite(vwap[i - 2]) && bars[i - 2].close < vwap[i - 2];

    let chosen = null;
    if (vwapNearEma && emaBull && b.low <= vw + atr * 0.15 && b.close > vw && (bullBar || loWick >= 38) && closeLoc >= 58 && (i - lastLongBar) >= cfg.gapBars) {
      chosen = { isLong: true, setup: 'VWAP_EMA_CONFLUENCE', tier: 'STRONG', rawSL: Math.min(b.low, vw) - atr * 0.15 };
    } else if (vwapNearEma && emaBear && b.high >= vw - atr * 0.15 && b.close < vw && (bearBar || upWick >= 38) && closeLoc <= 42 && (i - lastShortBar) >= cfg.gapBars) {
      chosen = { isLong: false, setup: 'VWAP_EMA_CONFLUENCE', tier: 'STRONG', rawSL: Math.max(b.high, vw) + atr * 0.15 };
    } else if (emaBull && p1A && b.low <= vw + atr * 0.15 && b.close > vw && ((bullBar && bodyPct >= 40) || loWick >= 40) && closeLoc >= 60 && (i - lastLongBar) >= cfg.gapBars) {
      chosen = { isLong: true, setup: 'VWAP_PULLBACK', tier: adxVal >= 20 ? 'STRONG' : 'NORMAL', rawSL: b.low - atr * 0.15 };
    } else if (emaBear && p1B && b.high >= vw - atr * 0.15 && b.close < vw && ((bearBar && bodyPct >= 40) || upWick >= 40) && closeLoc <= 40 && (i - lastShortBar) >= cfg.gapBars) {
      chosen = { isLong: false, setup: 'VWAP_PULLBACK', tier: adxVal >= 20 ? 'STRONG' : 'NORMAL', rawSL: b.high + atr * 0.15 };
    } else if (p1B && p2B && b.close > vw && bullBar && bodyPct >= 50 && closeLoc >= 68 && adxVal >= 17 && (i - lastLongBar) >= cfg.gapBars) {
      chosen = { isLong: true, setup: 'VWAP_RECLAIM', tier: adxVal >= 22 ? 'STRONG' : 'NORMAL', rawSL: Math.min(b.low, vw - atr * 0.25) - atr * 0.12 };
    } else if (p1A && p2A && b.close < vw && bearBar && bodyPct >= 50 && closeLoc <= 32 && adxVal >= 17 && (i - lastShortBar) >= cfg.gapBars) {
      chosen = { isLong: false, setup: 'VWAP_RECLAIM', tier: adxVal >= 22 ? 'STRONG' : 'NORMAL', rawSL: Math.max(b.high, vw + atr * 0.25) + atr * 0.12 };
    }
    if (!chosen) continue;

    const vr = volRatio[i];
    if (cfg.strictVolumeGate && chosen.setup === 'VWAP_RECLAIM' && Number.isFinite(vr) && vr < (cfg.minBreakoutVolRatio || 1.1)) continue;

    const entry = Number(b.close.toFixed(2));
    let dist = chosen.isLong ? (entry - chosen.rawSL) : (chosen.rawSL - entry);
    const minD = Math.max(1, atr * 0.5), maxD = Math.max(minD + 1, atr * 1.5);
    if (!Number.isFinite(dist) || dist < minD) dist = Math.max(minD, atr * 0.8);
    if (dist > maxD) dist = maxD;
    const sl = Number((chosen.isLong ? entry - dist : entry + dist).toFixed(2));
    const t1 = Number((chosen.isLong ? entry + dist * cfg.t1R : entry - dist * cfg.t1R).toFixed(2));
    const t2 = Number((chosen.isLong ? entry + dist * cfg.t2R : entry - dist * cfg.t2R).toFixed(2));
    const t3 = Number((chosen.isLong ? entry + dist * cfg.t3R : entry - dist * cfg.t3R).toFixed(2));
    if (chosen.isLong) lastLongBar = i; else lastShortBar = i;

    latest = {
      id: `${symbol}_${b.time}_VWAP_${chosen.isLong ? 'LONG' : 'SHORT'}_${chosen.setup}`,
      strategyId: 'VWAP_PRICE_ACTION', entryTimeframe: '5m', instrument: symbol,
      direction: chosen.isLong ? 'LONG' : 'SHORT', optionBias: chosen.isLong ? 'CE' : 'PE',
      tier: chosen.tier, setup: chosen.setup, timestamp: b.time, signalCloseTime: b.time + 300000,
      entry, sl, t1, t2, t3, riskDistance: Number(dist.toFixed(2)),
      riskReward: `1:${cfg.t1R} / 1:${cfg.t2R} / 1:${cfg.t3R}`,
      refStrike: Math.round(entry / meta.strikeStep) * meta.strikeStep,
      adx: Number(adxVal.toFixed(1)),
      volRatio: Number.isFinite(vr) ? vr : null,
      volSource: b.volumeSource || 'EXCH'
    };
  }
  return latest;
}

function wEvaluateHeroZeroCloud(symbol, bars5m = [], bars1m = [], chain = null, heroCfg = {}, isExpToday = false) {
  if (!isExpToday || !heroCfg?.enabled) return null;
  const meta = INDEX_META[symbol] || { strikeStep: 50, lotSize: 65 };
  const stream = (Array.isArray(bars1m) && bars1m.length >= 25) ? bars1m : bars5m;
  const tfMin = (stream === bars1m) ? 1 : 5;
  const confirmed = (stream || []).filter((b) => b.confirmed !== false);
  if (confirmed.length < 22) return null;

  const lastIdx = confirmed.length - 1;
  const b = confirmed[lastIdx];
  const dIst = new Date(b.time + 19800000);
  const mins = dIst.getUTCHours() * 60 + dIst.getUTCMinutes();
  if (mins < 810 || mins > 895) return null; // Strict 13:30–14:55 IST Hero-Zero window!

  const prevSlice = confirmed.slice(Math.max(0, lastIdx - 15), lastIdx);
  const compHigh = Math.max(...prevSlice.map((x) => x.high));
  const compLow = Math.min(...prevSlice.map((x) => x.low));
  const rng = Math.max(0.05, b.high - b.low);
  const bodyPct = (Math.abs(b.close - b.open) / rng) * 100;
  const bullBreak = b.close > b.open && b.close > compHigh && bodyPct >= 52;
  const bearBreak = b.close < b.open && b.close < compLow && bodyPct >= 52;
  if (!bullBreak && !bearBreak) return null;

  const isLong = bullBreak;
  const volRatioArr = wCalcVolRatio(confirmed, 20);
  const vr = volRatioArr[lastIdx];
  const minVol = Math.max(1.1, Number(heroCfg.minVol) || 1.5);
  if (Number.isFinite(vr) && vr < minVol) return null;

  let oiBoost = false;
  if (chain?.rows?.length) {
    let maxCOI = -1, maxPOI = -1, wallK = null;
    for (const r of chain.rows) {
      if ((r.ce?.oi || 0) > maxCOI) { maxCOI = r.ce.oi; if (isLong) wallK = r.strike; }
      if ((r.pe?.oi || 0) > maxPOI) { maxPOI = r.pe.oi; if (!isLong) wallK = r.strike; }
    }
    const wRow = chain.rows.find((r) => r.strike === wallK);
    const sLeg = isLong ? wRow?.ce : wRow?.pe;
    if (sLeg && ((Number.isFinite(sLeg.oiChg5m) && sLeg.oiChg5m < 0) || (Number.isFinite(sLeg.oiChg) && sLeg.oiChg < 0))) {
      oiBoost = true;
    }
  }

  const entry = Number(b.close.toFixed(2));
  const dist = Number(Math.max(12, Math.min(45, Math.abs(entry - (isLong ? compLow : compHigh)) * 0.75 || 22)).toFixed(2));
  const sl = Number((isLong ? entry - dist : entry + dist).toFixed(2));
  const t1 = Number((isLong ? entry + dist * 2 : entry - dist * 2).toFixed(2));
  const t2 = Number((isLong ? entry + dist * 4 : entry - dist * 4).toFixed(2));
  const t3 = Number((isLong ? entry + dist * 6 : entry - dist * 6).toFixed(2));

  return {
    id: `${symbol}_${b.time}_HEROZERO_${isLong ? 'LONG' : 'SHORT'}`,
    strategyId: 'HERO_ZERO_EXPIRY', isHeroZero: true, entryTimeframe: `${tfMin}m`,
    instrument: symbol, direction: isLong ? 'LONG' : 'SHORT', optionBias: isLong ? 'CE' : 'PE',
    tier: oiBoost ? 'STRONG' : 'NORMAL', setup: 'HERO_ZERO_GAMMA',
    timestamp: b.time, signalCloseTime: b.time + tfMin * 60000,
    entry, sl, t1, t2, t3, riskDistance: dist,
    riskReward: '2× (Free-Roll) / 4× / Trail',
    refStrike: Math.round(entry / meta.strikeStep) * meta.strikeStep,
    adx: 28, volRatio: Number.isFinite(vr) ? vr : null, volSource: b.volumeSource || 'FUTURES'
  };
}

function wPickCloudOptionAndProject({ chain, sig, meta, greeksCfg = {} }) {
  if (!chain?.ok || !Array.isArray(chain.rows) || !chain.rows.length) return null;
  const isLong = sig.direction === 'LONG';
  const optKey = isLong ? 'ce' : 'pe';
  const S = Number(chain.spot || sig.entry || 0);
  const step = meta?.strikeStep || 50;
  const lotSize = meta?.lotSize || 65;

  // Compute live Chain Analytics (PCR, Max Call OI Wall, Max Put OI Wall)
  let totCOI = 0, totPOI = 0, maxCOI = -1, maxPOI = -1, maxCallWall = null, maxPutWall = null;
  for (const r of chain.rows) {
    const coi = Number(r.ce?.oi) || 0, poi = Number(r.pe?.oi) || 0;
    totCOI += coi; totPOI += poi;
    if (coi > maxCOI) { maxCOI = coi; maxCallWall = r.strike; }
    if (poi > maxPOI) { maxPOI = poi; maxPutWall = r.strike; }
  }
  const pcr = totCOI > 0 ? Number((totPOI / totCOI).toFixed(2)) : null;

  // Detect ⚡ GAMMA BLAST OI Unwinding at broken OI Wall
  const wallK = isLong ? maxCallWall : maxPutWall;
  const wallRow = chain.rows.find((r) => r.strike === wallK);
  const wallLeg = isLong ? wallRow?.ce : wallRow?.pe;
  const nearWall = Number.isFinite(wallK) && (isLong ? (S >= wallK - step * 0.45) : (S <= wallK + step * 0.45));
  const unwinding = wallLeg && ((Number.isFinite(wallLeg.oiChg5m) && wallLeg.oiChg5m < 0) || (Number.isFinite(wallLeg.oiChg) && wallLeg.oiChg < 0));
  const gammaBlast = (nearWall && unwinding) ? { active: true, label: `⚡ GAMMA BLAST (${wallK}${isLong ? 'CE' : 'PE'} Unwinding)` } : { active: false, label: '' };

  let pickedLeg = null;
  if (sig.isHeroZero) {
    const sym = sig.instrument || chain.symbol || 'NIFTY';
    const minP = sym === 'SENSEX' ? 35 : sym === 'BANKNIFTY' ? 25 : 14;
    const maxP = sym === 'SENSEX' ? 135 : sym === 'BANKNIFTY' ? 85 : 48;
    const idealP = sym === 'SENSEX' ? 75 : sym === 'BANKNIFTY' ? 50 : 26;
    const cands = [];
    for (const r of chain.rows) {
      const l = r[optKey];
      if (!l || !Number.isFinite(l.ltp) || l.ltp < minP || l.ltp > maxP) continue;
      const otmSteps = isLong ? ((r.strike - S) / step) : ((S - r.strike) / step);
      if (otmSteps < -0.6 || otmSteps > 2.6) continue;
      cands.push({ l, sc: Math.abs(l.ltp - idealP) + Math.abs(otmSteps - 1.0) * 8 });
    }
    cands.sort((a, b) => a.sc - b.sc);
    pickedLeg = cands[0]?.l || null;
  } else {
    const targetDelta = Number(greeksCfg?.targetDelta) || 0.55;
    let bestDiff = Infinity;
    for (const r of chain.rows) {
      const l = r[optKey];
      if (!l || !Number.isFinite(l.ltp) || l.ltp <= 1) continue;
      const absD = Number.isFinite(l.delta) ? Math.abs(l.delta) : Math.max(0.15, Math.min(0.85, 0.5 + ((isLong ? S - r.strike : r.strike - S) / (step * 6))));
      const diff = Math.abs(absD - targetDelta);
      if (diff < bestDiff) { bestDiff = diff; pickedLeg = l; }
    }
  }
  if (!pickedLeg) return null;

  const liveLtp = Number(pickedLeg.ltp);
  const delta = Number.isFinite(pickedLeg.delta) ? Number(pickedLeg.delta) : (isLong ? 0.52 : -0.52);
  const gamma = Number.isFinite(pickedLeg.gamma) ? Number(pickedLeg.gamma) : 0.0005;
  const theta = Number.isFinite(pickedLeg.theta) ? Number(pickedLeg.theta) : -18;
  const iv = Number.isFinite(pickedLeg.iv) ? Number(pickedLeg.iv) : 14.0;

  const projAt = (targetSpot, holdMins = 12) => {
    const dS = Number(targetSpot) - S;
    const dOpt = (delta * dS) + (0.5 * gamma * dS * dS) + (theta * (holdMins / 375));
    return Math.max(0.5, Number((liveLtp + dOpt).toFixed(2)));
  };

  const optEntry = sig.isHeroZero ? liveLtp : projAt(sig.entry, 0);
  const optSL = sig.isHeroZero ? Number(Math.max(0.5, liveLtp * 0.25).toFixed(2)) : Math.max(0.5, Math.min(optEntry - 0.5, projAt(sig.sl, 10)));
  const optT1 = sig.isHeroZero ? Number((liveLtp * 2.0).toFixed(2)) : Math.max(optEntry + 0.5, projAt(sig.t1, 15));
  const optT2 = sig.isHeroZero ? Number((liveLtp * 4.0).toFixed(2)) : Math.max(optT1 + 0.5, projAt(sig.t2, 30));
  const optT3 = sig.isHeroZero ? Number((liveLtp * 6.0).toFixed(2)) : Math.max(optT2 + 0.5, projAt(sig.t3, 50));
  const riskUnit = Math.max(1, Number((optEntry - optSL).toFixed(2)));
  const riskPerLot = sig.isHeroZero ? Math.round(liveLtp * lotSize) : Math.round(riskUnit * lotSize);

  let oiLabel = 'OI NEUTRAL';
  if (Number.isFinite(pcr)) {
    if (isLong) oiLabel = pcr >= 1.0 ? `OI CONFIRMED (PCR ${pcr})` : pcr < 0.78 ? `OI CAUTION (PCR ${pcr})` : `OI BALANCED (PCR ${pcr})`;
    else oiLabel = pcr <= 0.88 ? `OI CONFIRMED (PCR ${pcr})` : pcr > 1.18 ? `OI CAUTION (PCR ${pcr})` : `OI BALANCED (PCR ${pcr})`;
  }

  return {
    leg: pickedLeg, expiry: chain.expiry || '', sourceTag: chain.ltpSyncedViaV3 ? 'LIVE UPSTOX' : 'LIVE UPSTOX',
    ltp: liveLtp, optEntry, optSL, optT1, optT2, optT3, riskUnit, riskPerLot,
    delta, gamma, theta, iv, pcr, oiLabel, gammaBlast
  };
}



function wFmtStratShort(strategyId = '') {
  const id = String(strategyId || '').toUpperCase();
  if (id === 'HERO_ZERO_EXPIRY') return '⚡ Hero-Zero';
  if (id === 'ORB_930_935') return 'ORB 1m';
  if (id === 'VWAP_PRICE_ACTION') return 'VWAP PA';
  if (id.startsWith('SPREAD_')) return id.replace('SPREAD_', '').replace(/_/g, ' ');
  return 'Supertrend V2';
}

function wFmtStrength(tier = 'NORMAL', scoreLbl = '') {
  const t = String(tier || 'NORMAL').toUpperCase();
  const s = scoreLbl && scoreLbl !== '--' ? ` (${scoreLbl})` : '';
  if (t === 'STRONG') return `🔥 STRONG${s}`;
  if (t === 'REVERSAL') return `🔄 REVERSAL${s}`;
  return `✅ NORMAL${s}`;
}

function wFmtRsSigned(v) {
  const n = Number(v) || 0;
  return `${n >= 0 ? '+' : '-'}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
}

function wFmtISTClock(ms = Date.now()) {
  const d = new Date(ms + 19800000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} IST`;
}

function wBuildCloudTradeMsg({ kind = 'CLOSED', trade = {}, price = null, spotPrice = null, reason = '', bookedQty = 0, bookedPnl = 0, todayNet = 0, overallEquity = 200000, activeCount = 0, maxOpen = 3, tradesToday = 0, maxDailyTrades = 15, mode = 'PAPER' }) {
  const inst = trade.instrument || 'OPT';
  const strat = wFmtStratShort(trade.strategyId);
  const strg = wFmtStrength(trade.signalTier || (trade.isHeroZero ? 'STRONG' : 'NORMAL'), trade.signalStrength || '');
  const tm = wFmtISTClock();
  const px = Number.isFinite(Number(price)) ? Number(price) : Number(trade.exitPrice ?? trade.lastMarkedPrice ?? trade.originalEntry ?? 0);
  const ent = Number(trade.originalEntry || 0);
  const net = Number(trade.netPnL ?? trade.realizedPnL ?? 0);
  const chg = Number(trade.charges || 0);
  const pct = (ent > 0 && Number.isFinite(px)) ? ` (${px >= ent ? '+' : ''}${(((px - ent) / ent) * 100).toFixed(1)}%)` : '';
  const st = trade.spotTracking;
  const sSL = st?.currentSpotSL ?? trade.currentSL;
  const sT1 = st?.spotTargets?.t1 ?? trade.targets?.t1;
  const sT2 = st?.spotTargets?.t2 ?? trade.targets?.t2;
  const sT3 = st?.spotTargets?.t3 ?? trade.targets?.t3;
  const eqLine = `Today Net: <code>${wFmtRsSigned(todayNet)}</code> · Equity: <code>₹${Math.round(overallEquity).toLocaleString('en-IN')}</code>`;

  if (kind === 'ENTRY_SPREAD') {
    const isCr = Boolean(trade.spreadMeta?.isCredit);
    const maxP = Math.round(trade.spreadMeta?.maxProfitTotal || 0);
    const legsTxt = (trade.legs || []).map((l) => `${l.side} ${l.strike}${l.optionType}@₹${Number(l.entryPrice).toFixed(1)}`).join(' + ');
    return {
      title: `✅ ENTERED SPREAD · ${inst}`,
      body: `${strg} · ${strat} · Net ${isCr ? 'Cr' : 'Dr'} ₹${ent.toFixed(2)} | Spot SL ${sSL}`,
      telegramHtml: [
        `✅ <b>ENTERED SPREAD · ${inst}</b>`,
        `<b>${strg}</b> · <code>${strat}</code> · Net ${isCr ? 'Cr' : 'Dr'} ₹${ent.toFixed(2)}`,
        `📦 <b>Qty ${trade.executedQuantity} (${trade.lots || 1}L) · 🛑 Spot SL ${sSL} · MaxP ₹${maxP.toLocaleString('en-IN')}</b>`,
        `────────────────────`,
        `Legs: <code>${legsTxt}</code>`,
        `Mode: <code>${mode}</code> · <code>${tm}</code> · Active: <code>${activeCount}/${maxOpen}</code> · Today: <code>${tradesToday}/${maxDailyTrades}</code>`
      ].join('\\n')
    };
  }
  if (kind === 'ENTRY') {
    return {
      title: `✅ ENTERED BUY · ${inst} @ ₹${ent.toFixed(2)}`,
      body: `${strg} · ${strat} · Qty ${trade.executedQuantity} (${trade.lots || 1}L) | Spot SL ${sSL} | T1 ${sT1}`,
      telegramHtml: [
        `✅ <b>ENTERED BUY · ${inst} @ ₹${ent.toFixed(2)}</b>`,
        `<b>${strg}</b> · <code>${strat}</code> · Qty ${trade.executedQuantity} (${trade.lots || 1}L)`,
        `🛑 <b>Spot SL ${sSL} | 🎯 T1 ${sT1} / T2 ${sT2}</b>`,
        `────────────────────`,
        `Mode: <code>${mode}</code> · <code>${tm}</code> · Exit: <code>${trade.exitRule || 'PARTIAL_T1_TRAIL'}</code>`,
        `Spot T3: <code>${sT3}</code> · Active: <code>${activeCount}/${maxOpen}</code> · Today: <code>${tradesToday}/${maxDailyTrades}</code>`
      ].join('\\n')
    };
  }
  if (kind === 'HZ_2X') {
    return {
      title: `⚡ HERO-ZERO 2× FREE-ROLL · ${inst} @ ₹${px.toFixed(2)}`,
      body: `${strg} · ⚡ Hero-Zero · Booked 50% · Runner Risk-Free`,
      telegramHtml: [
        `⚡ <b>HERO-ZERO 2× FREE-ROLL · ${inst} @ ₹${px.toFixed(2)}</b>`,
        `<b>${strg}</b> · <code>⚡ Hero-Zero</code> · Booked 50% (${wFmtRsSigned(bookedPnl)})`,
        `🛡️ <b>SL → Cost (₹${ent.toFixed(2)}) · Next 4× (₹${(ent * 4).toFixed(1)}) · Risk-Free</b>`,
        `────────────────────`,
        `Running: <code>${trade.remainingQuantity} Qty</code> · <code>${tm}</code>`
      ].join('\\n')
    };
  }
  if (kind === 'HZ_4X') {
    return {
      title: `🚀 HERO-ZERO 4× HIT · ${inst} @ ₹${px.toFixed(2)}`,
      body: `${strg} · ⚡ Hero-Zero · Partial booked · Trailing runner`,
      telegramHtml: [
        `🚀 <b>HERO-ZERO 4× HIT · ${inst} @ ₹${px.toFixed(2)}</b>`,
        `<b>${strg}</b> · <code>⚡ Hero-Zero</code> · Partial Booked (${wFmtRsSigned(bookedPnl)})`,
        `🛡️ <b>SL Locked @ 2.5× (₹${(ent * 2.5).toFixed(1)}) · Trailing Runner</b>`,
        `────────────────────`,
        `Running: <code>${trade.remainingQuantity} Qty</code> · <code>${tm}</code>`
      ].join('\\n')
    };
  }
  if (kind === 'T1_PARTIAL') {
    return {
      title: `🎯 T1 HIT (50% BOOKED) · ${inst} @ ₹${px.toFixed(2)}`,
      body: `${strg} · ${strat} · Booked ${wFmtRsSigned(bookedPnl)} (${bookedQty} Qty) · SL → Cost (${sSL})`,
      telegramHtml: [
        `🎯 <b>T1 HIT (50% BOOKED) · ${inst} @ ₹${px.toFixed(2)}</b>`,
        `<b>${strg}</b> · <code>${strat}</code> · Booked ${wFmtRsSigned(bookedPnl)} (${bookedQty} Qty)`,
        `🛡️ <b>SL → Cost (${sSL}) · Next T2 ${sT2}</b>`,
        `────────────────────`,
        `Running: <code>${trade.remainingQuantity} Qty</code>${Number.isFinite(spotPrice) ? ` · Spot: <code>${Number(spotPrice).toFixed(1)}</code>` : ''} · <code>${tm}</code>`
      ].join('\\n')
    };
  }
  if (kind === 'T1_TRAIL') {
    return {
      title: `🎯 T1 HIT · ${inst} @ ₹${px.toFixed(2)}`,
      body: `${strg} · ${strat} · SL → Cost (${sSL}) · Next T2 ${sT2}`,
      telegramHtml: [
        `🎯 <b>T1 HIT · ${inst} @ ₹${px.toFixed(2)}</b>`,
        `<b>${strg}</b> · <code>${strat}</code> · 🛡️ SL → Cost (${sSL})`,
        `📈 <b>Running ${trade.remainingQuantity} Qty → Next T2 ${sT2}</b>`,
        `────────────────────`,
        `${Number.isFinite(spotPrice) ? `Spot: <code>${Number(spotPrice).toFixed(1)}</code> · ` : ''}Mode: <code>${mode}</code> · <code>${tm}</code>`
      ].join('\\n')
    };
  }
  if (kind === 'T2') {
    return {
      title: `🚀 T2 HIT · ${inst} @ ₹${px.toFixed(2)}`,
      body: `${strg} · ${strat} · SL → T1 (${sSL}) · Final T3 ${sT3}`,
      telegramHtml: [
        `🚀 <b>T2 HIT · ${inst} @ ₹${px.toFixed(2)}</b>`,
        `<b>${strg}</b> · <code>${strat}</code> · 🛡️ SL → T1 (${sSL})`,
        `📈 <b>Running ${trade.remainingQuantity} Qty → Final T3 ${sT3}</b>`,
        `────────────────────`,
        `${Number.isFinite(spotPrice) ? `Spot: <code>${Number(spotPrice).toFixed(1)}</code> · ` : ''}Mode: <code>${mode}</code> · <code>${tm}</code>`
      ].join('\\n')
    };
  }
  const rUp = String(reason || kind || 'EXIT').toUpperCase();
  let ic = '✋', lbl = 'CLOSED';
  if (rUp.includes('T3')) { ic = '🏆'; lbl = 'T3 TARGET HIT'; }
  else if (rUp.includes('T1_BOOKED')) { ic = '🎯'; lbl = 'T1 FULL BOOKED'; }
  else if (rUp.includes('HZ_TRAIL') || rUp.includes('FREE_ROLL')) { ic = '⚡'; lbl = 'HERO-ZERO PROFIT EXIT'; }
  else if (rUp.includes('TRAILING_SL')) { ic = '🛡️'; lbl = 'TRAIL SL EXIT'; }
  else if (rUp.includes('SL')) { ic = '🛑'; lbl = 'SL HIT'; }
  else if (rUp.includes('OPPOSITE')) { ic = '🔄'; lbl = 'OPPOSITE SIGNAL EXIT'; }
  else if (rUp.includes('EOD') || rUp.includes('1515')) { ic = '🕒'; lbl = 'EOD 15:15 EXIT'; }
  else if (rUp.includes('TIME_STOP')) { ic = '⏱️'; lbl = '0-DTE TIME-STOP EXIT'; }
  else if (rUp.includes('SPREAD')) { ic = net >= 0 ? '🏆' : '🛑'; lbl = 'SPREAD CLOSED'; }
  return {
    title: `${ic} ${lbl} · ${inst} @ ₹${px.toFixed(2)}`,
    body: `${strg} · ${strat} · Net ${wFmtRsSigned(net)}${pct}`,
    telegramHtml: [
      `${ic} <b>${lbl} · ${inst} @ ₹${px.toFixed(2)}</b>`,
      `<b>${strg}</b> · <code>${strat}</code> · Net <b>${wFmtRsSigned(net)}${pct}</b>`,
      `────────────────────`,
      `Entry: <code>₹${ent.toFixed(2)}</code> → Exit: <code>₹${px.toFixed(2)}</code> · Qty: <code>${trade.executedQuantity}</code>${chg > 0 ? ` · Chg: <code>-₹${Math.round(chg)}</code>` : ''}`,
      `${Number.isFinite(spotPrice) && st ? `Spot: <code>${Number(spotPrice).toFixed(1)}</code> (SL <code>${sSL}</code>) · ` : ''}<code>${tm}</code>`,
      eqLine
    ].join('\\n')
  };
}

function wSanitizeTradeObj(t) {
  if (!t || typeof t !== 'object') return { trade: t, healed: false };
  let healed = false;
  const und = String(t.underlying || (String(t.instrument || '').split('_')[0]) || 'NIFTY').toUpperCase();
  const meta = INDEX_META[und] || { lotSize: 65, strikeStep: 50 };
  const lotSize = (Number.isFinite(Number(t.lotSize)) && Number(t.lotSize) > 0) ? Number(t.lotSize) : meta.lotSize;
  if (t.lotSize !== lotSize) { t.lotSize = lotSize; healed = true; }

  const lots = (Number.isFinite(Number(t.lots)) && Number(t.lots) >= 1)
    ? Math.floor(Number(t.lots))
    : ((Number.isFinite(Number(t.executedQuantity)) && Number(t.executedQuantity) > 0) ? Math.max(1, Math.round(Number(t.executedQuantity) / lotSize)) : 1);
  if (!Number.isFinite(Number(t.lots)) || Number(t.lots) < 1) { t.lots = lots; healed = true; }

  if (!Number.isFinite(Number(t.executedQuantity)) || Number(t.executedQuantity) <= 0) {
    t.executedQuantity = lots * lotSize;
    healed = true;
  }
  if (t.status !== 'CLOSED' && (!Number.isFinite(Number(t.remainingQuantity)) || Number(t.remainingQuantity) <= 0)) {
    t.remainingQuantity = t.executedQuantity;
    healed = true;
  }
  if (!Number.isFinite(Number(t.originalEntry)) || Number(t.originalEntry) <= 0) {
    const fbPx = (Number.isFinite(Number(t.lastMarkedPrice)) && Number(t.lastMarkedPrice) > 0)
      ? Number(t.lastMarkedPrice)
      : ((Number.isFinite(Number(t.averagePrice)) && Number(t.averagePrice) > 0) ? Number(t.averagePrice) : 100);
    t.originalEntry = Number(fbPx.toFixed(2));
    healed = true;
  }
  if (!Number.isFinite(Number(t.averagePrice)) || Number(t.averagePrice) <= 0) {
    t.averagePrice = t.originalEntry;
    healed = true;
  }
  if (!Number.isFinite(Number(t.lastMarkedPrice)) || Number(t.lastMarkedPrice) <= 0) {
    t.lastMarkedPrice = t.originalEntry;
    healed = true;
  }
  if (!Number.isFinite(Number(t.currentSL)) || Number(t.currentSL) <= 0) {
    t.currentSL = Number(Math.max(1, t.originalEntry * 0.8).toFixed(2));
    healed = true;
  }
  if (!Number.isFinite(Number(t.initialSL)) || Number(t.initialSL) <= 0) {
    t.initialSL = t.currentSL;
    healed = true;
  }
  if (!t.targets || !Number.isFinite(Number(t.targets.t1))) {
    const r = Math.max(5, Number((t.originalEntry - t.currentSL).toFixed(2)) || 20);
    t.targets = {
      t1: Number((t.originalEntry + r).toFixed(2)),
      t2: Number((t.originalEntry + r * 2).toFixed(2)),
      t3: Number((t.originalEntry + r * 3).toFixed(2))
    };
    healed = true;
  }
  if (healed) {
    t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
  }
  return { trade: t, healed };
}

/* ---------- Ultra-Lean D1 Historical 5m Cache + Anti-Chase Guard + 5s Open-Trade Watchdog (v4.7.1) ---------- */
async function fetchCloudLean5mBars(env, sym, uKey, dateKey) {
  const histKvKey = `cloud_hist5m_${sym}_${dateKey}`;
  let histBars = null;
  if (env?.DB) {
    const cached = await kvGet(env, histKvKey, null);
    if (cached && Array.isArray(cached.bars) && cached.bars.length >= 120) {
      histBars = cached.bars;
    }
  }
  if (!histBars) {
    const fullRes = await fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '5m', days: 6 }).catch(() => null);
    if (!fullRes?.ok || !Array.isArray(fullRes.bars) || !fullRes.bars.length) return [];
    const prior = fullRes.bars.filter((b) => (b.date || new Date(b.time + 19800000).toISOString().slice(0, 10)) < dateKey).slice(-220);
    if (env?.DB && prior.length >= 80) {
      await kvSet(env, histKvKey, { dateKey, bars: prior, savedAt: Date.now() }).catch(() => {});
    }
    return fullRes.bars;
  }
  // Fast path: ONLY 1 tiny live intraday 5m call (~20-75 bars) merged onto D1-cached historical base!
  const intraRes = await fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '5m', days: 1, intradayOnly: true }).catch(() => null);
  const byTs = new Map();
  for (const b of histBars) byTs.set(b.time, b);
  if (intraRes?.ok && Array.isArray(intraRes.bars)) {
    for (const b of intraRes.bars) byTs.set(b.time, b);
  }
  return Array.from(byTs.values()).sort((a, b) => a.time - b.time);
}

function wEvaluateCloudAntiChase({ sig, liveSpot = null, nowMs = Date.now(), riskCfg = {} }) {
  if (!sig) return { ok: false, code: 'NO_SIGNAL', reason: 'Missing signal.' };
  const is1m = String(sig.entryTimeframe || '').toLowerCase() === '1m' || sig.strategyId === 'ORB_930_935';
  const maxAgeSec = is1m ? Math.max(10, Number(riskCfg.autoExecMaxAgeSec1m) || 25) : Math.max(15, Number(riskCfg.autoExecMaxAgeSec5m) || 45);
  const closeMs = sig.signalCloseTime || (sig.timestamp + (is1m ? 60000 : 300000));
  const ageSec = Math.max(0, (nowMs - closeMs) / 1000);
  if (ageSec > maxAgeSec) {
    return { ok: false, code: 'LATE_WINDOW', reason: `Late (${Math.round(ageSec)}s > ${maxAgeSec}s cutoff)` };
  }
  const entry = Number(sig.entry), sl = Number(sig.sl), t1 = Number(sig.t1), spot = Number(liveSpot);
  const isLong = String(sig.direction || 'LONG').toUpperCase() === 'LONG';
  if (Number.isFinite(spot) && spot > 0 && Number.isFinite(entry) && Number.isFinite(t1) && Number.isFinite(sl)) {
    const t1Span = Math.abs(t1 - entry), slSpan = Math.abs(entry - sl);
    const fav = isLong ? (spot - entry) : (entry - spot);
    const adv = -fav;
    const maxChasePct = Math.max(10, Math.min(80, Number(riskCfg.maxChaseT1Pct) || 35));
    if (t1Span > 0 && fav > 0 && ((fav / t1Span) * 100) > maxChasePct) {
      return { ok: false, code: 'CHASE_GUARD', reason: `Spot chased +${fav.toFixed(1)}pt (${Math.round((fav / t1Span) * 100)}% of T1 > ${maxChasePct}%)` };
    }
    const maxSlPct = Math.max(25, Math.min(95, Number(riskCfg.maxSlDriftPct) || 65));
    if (slSpan > 0 && adv > 0 && ((adv / slSpan) * 100) > maxSlPct) {
      return { ok: false, code: 'SL_DRIFT_GUARD', reason: `Spot drifted -${adv.toFixed(1)}pt (${Math.round((adv / slSpan) * 100)}% to SL)` };
    }
  }
  return { ok: true, ageSec: Number(ageSec.toFixed(1)) };
}

/**
 * Lightweight 5-Second Closed-App Open-Trade SL / T1 / T2 / T3 Watchdog (v4.7.1)
 * Runs ONLY when open trades exist; uses 1 single batched Upstox V3 LTP call per 5s tick (~0.3ms CPU)!
 */
async function runCloudFastOpenWatchdog(env, cloudCfg, { maxTicks = 8, intervalMs = 5000 } = {}) {
  if (!env?.DB || cloudCfg?.autoMonitorTrades === false) return { ticks: 0, exits: 0 };
  const upTok = await getUpstoxToken(env);
  if (!upTok) return { ticks: 0, exits: 0 };

  const activeModeTag = String(cloudCfg.executionMode || 'PAPER').toUpperCase();
  const startingCap = Number(cloudCfg.riskCfg?.availableCapital) || 200000;
  const activeRule = String(cloudCfg.exitRule || 'PARTIAL_T1_TRAIL').toUpperCase();
  const notifTarget = {
    telegram: cloudCfg.notif?.telegramEnabled !== false ? { chatId: cloudCfg.notif?.telegramChatId || env.TELEGRAM_CHAT_ID } : null,
    email: cloudCfg.notif?.emailEnabled && cloudCfg.notif?.emailTo ? { to: cloudCfg.notif.emailTo } : null,
    ntfyTopic: cloudCfg.notif?.ntfyTopic || env.NTFY_TOPIC || '',
    includeWebPush: true
  };

  let ticks = 0, exits = 0;
  for (let step = 0; step < maxTicks; step++) {
    const nowIst = new Date(Date.now() + 19800000);
    const mins = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
    const secs = nowIst.getUTCSeconds();
    if (mins < 555 || mins > 925 || secs >= 54) break;

    const rows = await env.DB.prepare("SELECT payload_json FROM trades WHERE status IN ('OPEN','REVERSAL_PENDING') ORDER BY updated_at DESC LIMIT 30").all().catch(() => ({ results: [] }));
    const openList = (rows.results || [])
      .map((r) => { try { return wSanitizeTradeObj(JSON.parse(r.payload_json)).trade; } catch (_) { return null; } })
      .filter((t) => t && String(t.executionMode || 'PAPER').toUpperCase() === activeModeTag && t.status !== 'CLOSED');
    if (!openList.length) break;

    await new Promise((r) => setTimeout(r, intervalMs));
    ticks++;

    const uKeys = [];
    for (const t of openList) {
      const sym = t.underlying || t.instrument;
      if (SYMBOL_TO_UPSTOX_INDEX[sym]) uKeys.push(SYMBOL_TO_UPSTOX_INDEX[sym]);
      if (t.symbolToken) uKeys.push(t.symbolToken);
      if (Array.isArray(t.legs)) t.legs.forEach((l) => { if (l.symbolToken) uKeys.push(l.symbolToken); });
    }
    const batch = await fetchUpstoxBatchLtp(env, Array.from(new Set(uKeys))).catch(() => null);
    if (!batch) continue;

    const tickIst = new Date(Date.now() + 19800000);
    const tickMins = tickIst.getUTCHours() * 60 + tickIst.getUTCMinutes();
    const tickDow = tickIst.getUTCDay();

    for (const t of openList) {
      try {
        const refSym = t.underlying || t.instrument;
        const spotLtp = batch[SYMBOL_TO_UPSTOX_INDEX[refSym]]?.ltp;
        if (!Number.isFinite(spotLtp) || spotLtp <= 0) continue;

        let changed = false, alertEvent = null;
        if (t.structureType === 'SPREAD' && Array.isArray(t.legs) && t.legs.length) {
          const sm = t.spreadMeta || {};
          const rules = sm.exitRules || { creditTargetPct: 60, creditStopLossMult: 1.5, debitTargetPct: 75 };
          let pnlPerUnit = 0, netVal = 0;
          for (const leg of t.legs) {
            const liveLeg = leg.symbolToken ? batch[leg.symbolToken]?.ltp : null;
            if (Number.isFinite(liveLeg) && liveLeg > 0) leg.lastLtp = Number(liveLeg.toFixed(2));
            pnlPerUnit += leg.side === 'BUY' ? ((leg.lastLtp || leg.entryPrice) - leg.entryPrice) : (leg.entryPrice - (leg.lastLtp || leg.entryPrice));
            netVal += leg.side === 'SELL' ? (leg.lastLtp || leg.entryPrice) : -(leg.lastLtp || leg.entryPrice);
          }
          const qty = t.remainingQuantity || t.executedQuantity || 0;
          const upnl = Number((pnlPerUnit * qty).toFixed(2));
          const maxPTot = (sm.maxProfitPerUnit || 0) * qty;
          const pctMax = maxPTot > 0 ? Number(((upnl / maxPTot) * 100).toFixed(1)) : 0;
          t.lastMarkedPrice = Number(Math.abs(netVal).toFixed(2)); t.lastProfitPctOfMax = pctMax;
          if (t.spotTracking) t.spotTracking.lastSpot = spotLtp;
          let spReason = null;
          if (tickMins >= 915 && tickDow >= 1 && tickDow <= 5) spReason = 'CLOUD_5S_SPREAD_EOD';
          else if (sm.isCredit && pctMax >= (rules.creditTargetPct || 60)) spReason = 'CLOUD_5S_SPREAD_TP';
          else if (!sm.isCredit && pctMax >= (rules.debitTargetPct || 75)) spReason = 'CLOUD_5S_SPREAD_TP';
          else if (sm.isCredit && upnl <= -Math.abs((sm.netCreditOrDebit || 0) * qty * (rules.creditStopLossMult || 1.5))) spReason = 'CLOUD_5S_SPREAD_SL';
          if (spReason) {
            const chg = Number((((cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * t.legs.length * 2) * 1.18).toFixed(2));
            t.status = 'CLOSED'; t.exitPrice = t.lastMarkedPrice; t.exitReason = spReason;
            t.realizedPnL = upnl; t.charges = chg; t.netPnL = Number((upnl - chg).toFixed(2));
            t.remainingQuantity = 0; t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
            changed = true; exits++;
            alertEvent = { type: upnl >= 0 ? 'T2' : 'SL_HIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: t.exitPrice, spotPrice: spotLtp, reason: spReason, mode: activeModeTag }) };
          }
        } else {
          const st = t.spotTracking;
          const isLong = (t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction)) === 'LONG';
          const liveOpt = t.symbolToken ? batch[t.symbolToken]?.ltp : null;
          const optMark = (Number.isFinite(liveOpt) && liveOpt > 0) ? Number(liveOpt.toFixed(2)) : Number(t.lastMarkedPrice || t.originalEntry);
          t.lastMarkedPrice = optMark;
          if (st) st.lastSpot = spotLtp;
          const closeFast = (reason) => {
            const gross = Number(((optMark - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * (t.remainingQuantity || 0)).toFixed(2));
            const isBse = (t.underlying || '').toUpperCase() === 'SENSEX';
            const exR = isBse ? (cloudCfg.riskCfg?.bseOptExchTxnPct ?? 0.000355) : (cloudCfg.riskCfg?.nseOptExchTxnPct ?? 0.0003503);
            const fb = (cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * 2;
            const sttA = (optMark * (t.remainingQuantity || 0)) * (cloudCfg.riskCfg?.sttAndTaxesPct ?? 0.0015);
            const exA = ((t.originalEntry + optMark) * (t.remainingQuantity || 0)) * exR;
            const chg = Number((fb + sttA + exA + (fb + exA) * 0.18).toFixed(2));
            t.status = 'CLOSED'; t.exitPrice = optMark; t.exitReason = reason;
            t.realizedPnL = Number(((t.realizedPnL || 0) + gross).toFixed(2));
            t.charges = Number(((t.charges || 0) + chg).toFixed(2));
            t.netPnL = Number((t.realizedPnL - t.charges).toFixed(2));
            t.remainingQuantity = 0; t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
            changed = true; exits++;
          };
          if (tickMins >= 915 && tickDow >= 1 && tickDow <= 5) {
            closeFast('CLOUD_5S_EOD_1515');
            alertEvent = { type: 'EXIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_5S_EOD_1515', mode: activeModeTag }) };
          } else if (st && st.spotTargets) {
            const tgts = st.spotTargets;
            if (isLong ? spotLtp <= st.currentSpotSL : spotLtp >= st.currentSpotSL) {
              closeFast(t.achievedMilestones?.t1 ? 'CLOUD_5S_TRAIL_SL' : 'CLOUD_5S_SL_HIT');
              alertEvent = { type: 'SL_HIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: t.exitReason, mode: activeModeTag }) };
            } else if (isLong ? spotLtp >= tgts.t3 : spotLtp <= tgts.t3) {
              if (!cloudCfg.riskCfg?.manualT3Book) {
                t.achievedMilestones = { t1: true, t2: true, t3: true };
                closeFast('CLOUD_5S_T3_TARGET');
                alertEvent = { type: 'T3', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_5S_T3_TARGET', mode: activeModeTag }) };
              }
            } else if ((isLong ? spotLtp >= tgts.t2 : spotLtp <= tgts.t2) && !t.achievedMilestones?.t2) {
              t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true, t2: true };
              st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, tgts.t1) : Math.min(st.currentSpotSL, tgts.t1);
              t.currentSL = Math.max(t.currentSL, t.targets.t1);
              t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
              changed = true;
              alertEvent = {
                type: 'T2',
                replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] },
                ...wBuildCloudTradeMsg({ kind: 'T2', trade: t, price: optMark, spotPrice: spotLtp, mode: activeModeTag })
              };
            } else if ((isLong ? spotLtp >= tgts.t1 : spotLtp <= tgts.t1) && !t.achievedMilestones?.t1) {
              t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true };
              if (activeRule === 'BOOK_T1') {
                closeFast('CLOUD_5S_BOOKED_T1');
                alertEvent = { type: 'T1', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_5S_BOOKED_T1', mode: activeModeTag }) };
              } else {
                const lotStep = Math.max(1, Number(t.lotSize) || 65);
                const curLots = Math.round((t.remainingQuantity || 0) / lotStep);
                let bQty = 0, bPnl = 0;
                if (activeRule === 'PARTIAL_T1_TRAIL' && curLots >= 2) {
                  bQty = Math.floor(curLots / 2) * lotStep;
                  bPnl = Number(((optMark - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * bQty).toFixed(2));
                  t.realizedPnL = Number(((t.realizedPnL || 0) + bPnl).toFixed(2));
                  t.remainingQuantity = Math.max(0, t.remainingQuantity - bQty);
                }
                st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, st.spotEntry) : Math.min(st.currentSpotSL, st.spotEntry);
                t.currentSL = Math.max(t.currentSL, t.originalEntry);
                t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
                changed = true;
                alertEvent = {
                  type: 'T1',
                  replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] },
                  ...wBuildCloudTradeMsg({ kind: bQty > 0 ? 'T1_PARTIAL' : 'T1_TRAIL', trade: t, price: optMark, spotPrice: spotLtp, bookedQty: bQty, bookedPnl: bPnl, mode: activeModeTag })
                };
              }
            }
          }
        }
        if (changed) {
          await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?')
            .bind(t.status, JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
          if (alertEvent) {
            await dispatchNotifications(env, { eventId: `CLD_${t.tradeId}_${alertEvent.type}`, ...alertEvent, ...notifTarget });
          }
        }
      } catch (_) {}
    }
  }
  return { ticks, exits };
}

async function runCloudBackgroundEngine(env, { manualTrigger = false } = {}) {
  const ist = new Date(Date.now() + 19800000);
  const dateKey = ist.toISOString().slice(0, 10);
  const holidayName = INDIAN_MARKET_HOLIDAYS[dateKey] || null;
  const dow = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const isMarketOpen = !holidayName && dow >= 1 && dow <= 5 && mins >= 560 && mins <= 925; // 09:20 - 15:25 IST

  const cloudCfg = await kvGet(env, 'cloud_auto_config', {
    enabled: true,
    tradingInstruments: ['NIFTY', 'SENSEX'],
    autoExecuteSignals: true,
    autoMonitorTrades: true,
    executionMode: 'PAPER',
    strategyCfg: {},
    riskCfg: { availableCapital: 200000, maxRiskPerTradePct: 1.5, quantityMode: 'RISK_BASED', globalFixedLots: 1, maxOpenPositions: 3, brokeragePerOrder: 20, sttAndTaxesPct: 0.0015 },
    notif: {}
  });

  const report = {
    ranAt: Date.now(),
    istTime: `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')} IST`,
    marketOpen: isMarketOpen,
    manualTrigger,
    d1Bound: Boolean(env?.DB),
    monitoredOpenTrades: 0,
    evaluatedSymbols: [],
    actions: []
  };

  if (!env?.DB) {
    report.note = 'Bind Cloudflare D1 database (DB) to persist background trades & notifications.';
    return report;
  }


  // Automated Trade-List Chart PNG Briefings (works 100% closed-app!):
  // 1) PRE-MARKET  (09:00–09:14 IST): Candlestick Chart PNG with 6 Drawn Clean Levels
  // 2) POST-MARKET (15:35–15:55 IST): Completed Session Chart PNG showing How Levels Worked (Bounces / Rejections / Breakouts)
  const parseHHMM = (str, fallbackMins) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
    if (!m) return fallbackMins;
    const hh = Number(m[1]), mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallbackMins;
    return hh * 60 + mm;
  };

  // 08:50–08:59 IST Automated Pre-Market Health Check Digest (Once Daily, ON/OFF)
  const healthCheckOn = cloudCfg?.notif?.healthCheckEnabled !== false && cloudCfg?.notif?.telegramEnabled !== false;
  const isHealthCheckWindow = !holidayName && dow >= 1 && dow <= 5 && mins >= 530 && mins <= 539;
  if (healthCheckOn && isHealthCheckWindow) {
    try {
      const upTok = await getUpstoxToken(env);
      const futMap = upTok ? await resolveUpstoxNearFuturesMap(env, false).catch(() => null) : null;
      const gBrief = upTok ? await fetchUpstoxGlobalBrief(env, true).catch(() => null) : null;
      const giftLine = gBrief?.ok && gBrief.giftNifty
        ? `GIFT NIFTY: <code>${gBrief.giftNifty.ltp.toFixed(1)} (${gBrief.gapPts >= 0 ? '+' : ''}${gBrief.gapPts} pts · ${gBrief.gapTag})</code>${gBrief.indiaVix ? ` · VIX <code>${gBrief.indiaVix.ltp.toFixed(2)}</code>` : ''}`
        : '';
      const futKeys = futMap?.contracts ? Object.values(futMap.contracts).map((c) => c.tradingSymbol).slice(0, 4).join(', ') : 'Not cached';
      const symsTxt = (cloudCfg.tradingInstruments || ['NIFTY', 'SENSEX']).join(', ');
      const activeStrats = [
        cloudCfg.engines?.supertrend !== false ? 'ST V2' : null,
        cloudCfg.engines?.orb930 !== false ? 'ORB 1m' : null,
        cloudCfg.engines?.vwapPA !== false ? 'VWAP PA' : null,
        cloudCfg.heroZero?.enabled ? '⚡ Hero-Zero' : null
      ].filter(Boolean).join(' · ');
      const maxO = cloudCfg.riskCfg?.maxOpenPositions || 3;
      const maxD = cloudCfg.riskCfg?.maxDailyTrades || 15;
      const hcHtml = [
        `🩺 <b>SYSTEM READY · Upstox V3 ${upTok ? 'OK' : 'OFF'} · Futures ${futMap?.contracts ? 'OK' : 'PENDING'}</b>`,
        `📋 <b>Trade List: ${symsTxt} · Mode: ${cloudCfg.executionMode || 'PAPER'}</b>`,
        `⚙️ <b>Exit: ${cloudCfg.exitRule || 'PARTIAL_T1_TRAIL'} · Limit: ${maxO} Open / ${maxD} Day</b>`,
        `────────────────────`,
        `Strategies: <code>${activeStrats || 'ST V2'}</code>`,
        ...(giftLine ? [giftLine] : []),
        `Futures: <code>${futKeys}</code>`,
        `Worker: <code>v4.3.0 (D1 OK)</code> · <code>08:50 IST</code> (<code>${dateKey}</code>)`
      ].join('\n');
      const hcOut = await dispatchNotifications(env, {
        eventId: `PRE_HEALTH_${dateKey}`,
        type: 'HEALTH_CHECK',
        title: `Pre-Market Health Check (${dateKey})`,
        body: `Worker v4.1.0 OK | Upstox: ${upTok ? 'OK' : 'OFF'} | TradeList: ${symsTxt}`,
        telegramHtml: hcHtml,
        telegram: { chatId: cloudCfg.notif?.telegramChatId || env.TELEGRAM_CHAT_ID || '' }
      });
      if (!hcOut?.duplicate) report.actions.push('PRE_HEALTH_SENT');
    } catch (_) {}
  }

  // 15:40–15:52 IST Automated Daily P&L & Performance Summary Digest (Once Daily, ON/OFF)
  const digestOn = cloudCfg?.notif?.dailyDigestEnabled !== false && cloudCfg?.notif?.telegramEnabled !== false;
  const isDigestWindow = !holidayName && dow >= 1 && dow <= 5 && mins >= 940 && mins <= 952;
  if (digestOn && isDigestWindow) {
    try {
      const allRows = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC LIMIT 500').all();
      const allTrds = (allRows.results || []).map((r) => wSanitizeTradeObj(JSON.parse(r.payload_json)).trade);
      const modeNow = String(cloudCfg.executionMode || 'PAPER').toUpperCase();
      const modeTrds = allTrds.filter((t) => String(t.executionMode || 'PAPER').toUpperCase() === modeNow);
      const todayTrds = modeTrds.filter((t) => {
        const ts = t.timestamps?.closedAt || t.timestamps?.openedAt || 0;
        return ts > 0 && new Date(ts + 19800000).toISOString().slice(0, 10) === dateKey;
      });
      const closedToday = todayTrds.filter((t) => t.status === 'CLOSED');
      const wins = closedToday.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) > 0).length;
      const losses = closedToday.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) < 0).length;
      const gross = closedToday.reduce((s, t) => s + (Number(t.realizedPnL) || 0), 0);
      const charges = closedToday.reduce((s, t) => s + (Number(t.charges) || 0), 0);
      const net = closedToday.reduce((s, t) => s + (Number(t.netPnL ?? t.realizedPnL) || 0), 0);
      const overallNet = modeTrds.filter((t) => t.status === 'CLOSED').reduce((s, t) => s + (Number(t.netPnL ?? t.realizedPnL) || 0), 0);
      const startCap = Number(cloudCfg.riskCfg?.availableCapital) || 200000;
      const curEquity = startCap + overallNet;
      const winPct = closedToday.length ? ((wins / closedToday.length) * 100).toFixed(0) : '0';
      const dgIcon = net > 0 ? '🟢' : net < 0 ? '🔴' : '⚪';
      const byStrat = new Map();
      closedToday.forEach((t) => {
        const k = wFmtStratShort(t.strategyId);
        byStrat.set(k, (byStrat.get(k) || 0) + (Number(t.netPnL ?? t.realizedPnL) || 0));
      });
      const stratBreakdown = Array.from(byStrat.entries()).map(([k, v]) => `${k} ${wFmtRsSigned(v)}`).join(' · ');
      const maxD = cloudCfg.riskCfg?.maxDailyTrades || 15;
      const dgHtml = [
        `${dgIcon} <b>DAY CLOSED ${wFmtRsSigned(net)} Net · ${wins}W / ${losses}L (${winPct}%)</b>`,
        `💼 <b>Overall Net: ${wFmtRsSigned(overallNet)} · Equity: ₹${Math.round(curEquity).toLocaleString('en-IN')}</b>`,
        `────────────────────`,
        `Trades: <code>${todayTrds.length}/${maxD}</code> · Gross: <code>${wFmtRsSigned(gross)}</code> · Chg: <code>-₹${Math.round(charges)}</code>`,
        stratBreakdown ? `By Strategy: <code>${stratBreakdown}</code>` : `Mode: <code>${modeNow}</code> · Date: <code>${dateKey}</code>`
      ].join('\n');
      const dgOut = await dispatchNotifications(env, {
        eventId: `DAILY_PNL_${dateKey}`,
        type: 'DAILY_DIGEST',
        title: `Daily P&L Summary (${dateKey})`,
        body: `Trades: ${closedToday.length} (${wins}W/${losses}L) | Net: ${net >= 0 ? '+' : ''}₹${net.toFixed(0)}`,
        telegramHtml: dgHtml,
        telegram: { chatId: cloudCfg.notif?.telegramChatId || env.TELEGRAM_CHAT_ID || '' }
      });
      if (!dgOut?.duplicate) report.actions.push('DAILY_PNL_DIGEST_SENT');
    } catch (_) {}
  }

  const preStartMins = parseHHMM(cloudCfg?.notif?.preMarketChartTime, 545);   // Default 09:05 IST
  const postStartMins = parseHHMM(cloudCfg?.notif?.postMarketChartTime, 935); // Default 15:35 IST
  const masterChartsOn = cloudCfg?.notif?.autoChartBriefings !== false && cloudCfg?.notif?.telegramEnabled !== false;
  const preChartEnabled = masterChartsOn && cloudCfg?.notif?.preMarketChartEnabled !== false;
  const postChartEnabled = masterChartsOn && cloudCfg?.notif?.postMarketChartEnabled !== false;
  const isPreMarketWindow = !holidayName && dow >= 1 && dow <= 5 && mins >= preStartMins && mins <= (preStartMins + 9);
  const isPostMarketWindow = !holidayName && dow >= 1 && dow <= 5 && mins >= postStartMins && mins <= (postStartMins + 9);

  if (preChartEnabled && isPreMarketWindow) {
    const preRes = await sendCloudTradeListCharts(env, cloudCfg, { phase: 'PRE', dateKey, force: false });
    preRes.filter((r) => r.ok).forEach((r) => report.actions.push(`PRE_CHART_PNG_SENT:${r.sym}`));
  }
  if (postChartEnabled && isPostMarketWindow) {
    const postRes = await sendCloudTradeListCharts(env, cloudCfg, { phase: 'POST', dateKey, force: false });
    postRes.filter((r) => r.ok).forEach((r) => report.actions.push(`POST_CHART_PNG_SENT:${r.sym}`));
    if (cloudCfg.notif?.postStrategyChartEnabled === true) {
      const sRes = await sendCloudStrategyCharts(env, cloudCfg, {
        dateKey,
        strategyFilter: cloudCfg.notif?.postStrategyChartFilter || 'ALL',
        force: false
      });
      sRes.filter((r) => r.ok).forEach((r) => report.actions.push(`POST_STRAT_CHART_SENT:${r.sym}`));
    }
  }

  if (!isMarketOpen && !manualTrigger) {
    report.note = holidayName ? `NSE/BSE Holiday (${holidayName}). Auto-trading paused.` : 'Outside NSE/BSE market hours (09:20–15:25 IST). Sleeping.';
    await kvSet(env, 'cloud_auto_status', report);
    return report;
  }

  const notifTarget = {
    telegram: cloudCfg.notif?.telegramEnabled !== false ? { chatId: cloudCfg.notif?.telegramChatId || env.TELEGRAM_CHAT_ID } : null,
    email: cloudCfg.notif?.emailEnabled && cloudCfg.notif?.emailTo ? { to: cloudCfg.notif.emailTo } : null,
    ntfyTopic: cloudCfg.notif?.ntfyTopic || env.NTFY_TOPIC || '',
    includeWebPush: true
  };

  // 1. Reconcile ALL Open D1 Trades (Spot T1->Cost, T2->T1, T3/SL Exit, 15:15 EOD Square-Off)
  const allTradeRows = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC LIMIT 500').all();
  const openTrades = [];
  const executedSignalKeys = new Set();
  const activeModeTag = String(cloudCfg.executionMode || 'PAPER').toUpperCase();
  let tradesTodayCount = 0;
  let todayRealizedNet = 0;
  let overallRealizedNet = 0;
  let consecutiveLossesToday = 0;
  let lastLossClosedAt = 0;
  let peakTodayNet = 0;
  const todayClosedChron = [];
  const startingCap = Number(cloudCfg.riskCfg?.availableCapital) || 200000;

  for (const r of (allTradeRows.results || [])) {
    try {
      const parsedT = JSON.parse(r.payload_json);
      const { trade: cleanT, healed } = wSanitizeTradeObj(parsedT);
      if (healed && env?.DB) {
        await env.DB.prepare('UPDATE trades SET payload_json = ?, updated_at = ? WHERE trade_id = ?')
          .bind(JSON.stringify(cleanT), cleanT.timestamps.updatedAt, cleanT.tradeId).run().catch(() => {});
      }
      const sameMode = String(cleanT.executionMode || 'PAPER').toUpperCase() === activeModeTag;
      if (sameMode) {
        const openDay = cleanT.timestamps?.openedAt ? new Date(cleanT.timestamps.openedAt + 19800000).toISOString().slice(0, 10) : '';
        const closeDay = cleanT.timestamps?.closedAt ? new Date(cleanT.timestamps.closedAt + 19800000).toISOString().slice(0, 10) : '';
        if (openDay === dateKey && !cleanT.isHeroZero) tradesTodayCount++;
        if (cleanT.status === 'CLOSED') {
          const nVal = Number(cleanT.netPnL ?? cleanT.realizedPnL ?? 0) || 0;
          overallRealizedNet += nVal;
          if (closeDay === dateKey) { todayRealizedNet += nVal; todayClosedChron.push({ ts: cleanT.timestamps?.closedAt || 0, net: nVal }); }
        }
        if (cleanT.status === 'OPEN' || cleanT.status === 'REVERSAL_PENDING') {
          openTrades.push(cleanT);
        }
        if (cleanT.canonicalSignalKey) executedSignalKeys.add(cleanT.canonicalSignalKey);
        if (cleanT.latestSignalId) executedSignalKeys.add(cleanT.latestSignalId);
      }
    } catch (_) {}
  }
  todayClosedChron.sort((a, b) => a.ts - b.ts);
  let _rNet = 0;
  for (const it of todayClosedChron) {
    _rNet += it.net;
    if (_rNet > peakTodayNet) peakTodayNet = _rNet;
    if (it.net < 0) { consecutiveLossesToday++; lastLossClosedAt = it.ts; }
    else if (it.net > 0) { consecutiveLossesToday = 0; }
  }
  report.monitoredOpenTrades = openTrades.length;

  const spotCache = new Map();
  const upstoxCloudTok = await getUpstoxToken(env);
  const optTokenLtpCache = new Map();
  if (upstoxCloudTok) {
    try {
      const allCloudSyms = Array.from(new Set([...(cloudCfg.tradingInstruments || ['NIFTY', 'SENSEX']), ...openTrades.map((t) => t.underlying || t.instrument)])).filter((s) => SYMBOL_TO_UPSTOX_INDEX[s]);
      const uKeys = allCloudSyms.map((s) => SYMBOL_TO_UPSTOX_INDEX[s]);
      // Piggyback every open option contract symbolToken into the SAME single V3 batch LTP request (0 extra API calls!)
      for (const ot of openTrades) {
        if (ot.symbolToken) uKeys.push(ot.symbolToken);
        if (Array.isArray(ot.legs)) ot.legs.forEach((l) => { if (l.symbolToken) uKeys.push(l.symbolToken); });
      }
      const uBatch = await fetchUpstoxBatchLtp(env, uKeys);
      if (uBatch) {
        allCloudSyms.forEach((s) => {
          const ltpVal = uBatch[SYMBOL_TO_UPSTOX_INDEX[s]]?.ltp;
          if (Number.isFinite(ltpVal) && ltpVal > 0) spotCache.set(s, ltpVal);
        });
        for (const [k, v] of Object.entries(uBatch)) {
          if (Number.isFinite(v?.ltp) && v.ltp > 0) optTokenLtpCache.set(k, v.ltp);
        }
      }
    } catch (_) {}
  }
  const getSpot = async (sym) => {
    if (spotCache.has(sym)) return spotCache.get(sym);
    const meta = INDEX_META[sym];
    if (!meta) return null;
    try {
      const q = await fetchYahooFastQuote(meta.yahoo);
      if (Number.isFinite(q.ltp)) { spotCache.set(sym, q.ltp); return q.ltp; }
    } catch (_) {}
    return null;
  };

  for (const t of openTrades) {
    if (cloudCfg.autoMonitorTrades === false) break;
    try {
      const refSym = t.underlying || t.instrument;
      const spotLtp = await getSpot(refSym);
      if (!Number.isFinite(spotLtp)) continue;

      if (t.structureType === 'SPREAD' && Array.isArray(t.legs) && t.legs.length) {
        const sm = t.spreadMeta || {};
        const rules = sm.exitRules || { creditTargetPct: 60, creditStopLossMult: 1.5, debitTargetPct: 75 };
        const stSp = t.spotTracking;
        const dS = spotLtp - (stSp?.spotEntry ?? t.underlyingEntryRef ?? spotLtp);
        let pnlPerUnit = 0, netVal = 0;
        for (const leg of t.legs) {
          const dOpt = (Number(leg.delta || 0) * dS) + (0.5 * Number(leg.gamma || 0) * dS * dS);
          leg.lastLtp = Math.max(0.05, Number((leg.entryPrice + dOpt).toFixed(2)));
          pnlPerUnit += leg.side === 'BUY' ? (leg.lastLtp - leg.entryPrice) : (leg.entryPrice - leg.lastLtp);
          netVal += leg.side === 'SELL' ? leg.lastLtp : -leg.lastLtp;
        }
        const qty = t.remainingQuantity || t.executedQuantity || 0;
        const upnl = Number((pnlPerUnit * qty).toFixed(2));
        const maxPTot = (sm.maxProfitPerUnit || 0) * qty;
        const pctMax = maxPTot > 0 ? Number(((upnl / maxPTot) * 100).toFixed(1)) : 0;
        t.lastMarkedPrice = Number(Math.abs(netVal).toFixed(2)); t.lastProfitPctOfMax = pctMax;
        if (stSp) stSp.lastSpot = spotLtp;

        let spExitReason = null;
        if (mins >= 915 && dow >= 1 && dow <= 5) spExitReason = 'CLOUD_SPREAD_EOD_1515';
        else if (sm.isCredit) {
          const maxCredLoss = Math.abs(t.netCashPerUnit || t.originalEntry) * qty * (rules.creditStopLossMult || 1.5);
          if (pctMax >= (rules.creditTargetPct || 60)) spExitReason = `CLOUD_SPREAD_PROFIT_${rules.creditTargetPct || 60}PCT`;
          else if (maxCredLoss > 0 && upnl <= -maxCredLoss) spExitReason = 'CLOUD_SPREAD_CREDIT_SL';
          else if (stSp && sm.bias === 'NEUTRAL' && (spotLtp <= stSp.rangeLowerSL || spotLtp >= stSp.rangeUpperSL)) spExitReason = 'CLOUD_IRON_CONDOR_WING_BREACH';
          else if (stSp && sm.bias === 'BULLISH' && spotLtp <= stSp.currentSpotSL) spExitReason = 'CLOUD_SPREAD_SPOT_SL';
          else if (stSp && sm.bias === 'BEARISH' && spotLtp >= stSp.currentSpotSL) spExitReason = 'CLOUD_SPREAD_SPOT_SL';
        } else {
          if (pctMax >= (rules.debitTargetPct || 75)) spExitReason = `CLOUD_SPREAD_DEBIT_${rules.debitTargetPct || 75}PCT`;
          else if (stSp && sm.bias === 'BULLISH' && spotLtp <= stSp.currentSpotSL) spExitReason = 'CLOUD_SPREAD_SPOT_SL';
          else if (stSp && sm.bias === 'BEARISH' && spotLtp >= stSp.currentSpotSL) spExitReason = 'CLOUD_SPREAD_SPOT_SL';
          else if (stSp && ((sm.bias === 'BULLISH' && spotLtp >= stSp.spotTargets?.t3) || (sm.bias === 'BEARISH' && spotLtp <= stSp.spotTargets?.t3))) spExitReason = 'CLOUD_SPREAD_SPOT_T3';
        }
        if (spExitReason) {
          const brok = ((cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * t.legs.length * 2) + (t.legs.reduce((s, l) => s + (l.side === 'SELL' ? l.entryPrice : l.lastLtp) * qty, 0) * (cloudCfg.riskCfg?.sttAndTaxesPct ?? 0.0015));
          t.status = 'CLOSED'; t.exitPrice = t.lastMarkedPrice; t.exitReason = spExitReason;
          t.realizedPnL = upnl; t.charges = Number(brok.toFixed(2)); t.netPnL = Number((upnl - t.charges).toFixed(2));
          t.remainingQuantity = 0; t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
          await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?').bind(t.status, JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
          const exitMsg = { type: t.netPnL >= 0 ? 'T3' : 'SL_HIT', title: `[SPREAD EXIT · Cloud] ${t.instrument}`, body: `${spExitReason} (Sell-First) · Spot ${spotLtp} · Net ₹${t.netPnL}` };
          report.actions.push(exitMsg.title);
          await dispatchNotifications(env, { eventId: `CLD_SP_${t.tradeId}_${spExitReason}`, ...exitMsg, ...notifTarget });
        }
        continue;
      }

      const inferredCloudDir = t.underlyingDirection
        || (t.spotTracking && Number.isFinite(t.spotTracking.spotTargets?.t1) && Number.isFinite(t.spotTracking.spotEntry)
            ? (t.spotTracking.spotTargets.t1 >= t.spotTracking.spotEntry ? 'LONG' : 'SHORT')
            : (t.optionType === 'PE' ? 'SHORT' : t.direction));
      const isLong = inferredCloudDir === 'LONG';
      const st = t.spotTracking;
      const curSL = st ? st.currentSpotSL : t.currentSL;
      const tgts = st ? st.spotTargets : t.targets;
      const refEntry = st ? st.spotEntry : t.originalEntry;

      // Use REAL Upstox V3 Option LTP when available, else Delta-Gamma estimate
      let optMark = (t.symbolToken && optTokenLtpCache.has(t.symbolToken)) ? optTokenLtpCache.get(t.symbolToken) : spotLtp;
      if (st) {
        if (!(t.symbolToken && optTokenLtpCache.has(t.symbolToken))) {
          const dS = spotLtp - st.spotEntry;
          const delta = Number.isFinite(t.greeks?.delta) ? t.greeks.delta : (isLong ? 0.55 : -0.55);
          const gamma = Number.isFinite(t.greeks?.gamma) ? t.greeks.gamma : 0;
          optMark = Math.max(0.5, Number((t.originalEntry + delta * dS + 0.5 * gamma * dS * dS).toFixed(2)));
        }
        st.lastSpot = spotLtp;
      }
      t.lastMarkedPrice = optMark;

      let changed = false;
      let alertEvent = null;

      const closeTradeCloud = (reason, exitPx) => {
        const gross = Number(((exitPx - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * t.remainingQuantity).toFixed(2));
        const isBseOpt = (t.underlying || '').toUpperCase() === 'SENSEX';
        const exchRate = isBseOpt ? (cloudCfg.riskCfg?.bseOptExchTxnPct ?? 0.000355) : (cloudCfg.riskCfg?.nseOptExchTxnPct ?? 0.0003503);
        const flatBrok = (cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * 2;
        const sttAmt = (exitPx * t.remainingQuantity) * (cloudCfg.riskCfg?.sttAndTaxesPct ?? 0.0015);
        const exchAmt = ((t.originalEntry + exitPx) * t.remainingQuantity) * exchRate;
        const brok = flatBrok + sttAmt + exchAmt + (flatBrok + exchAmt) * 0.18;
        t.status = 'CLOSED';
        t.exitPrice = exitPx;
        t.exitReason = reason;
        t.realizedPnL = Number(((t.realizedPnL || 0) + gross).toFixed(2));
        t.charges = Number(brok.toFixed(2));
        t.netPnL = Number((t.realizedPnL - t.charges).toFixed(2));
        t.remainingQuantity = 0;
        t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
        todayRealizedNet += t.netPnL;
        overallRealizedNet += t.netPnL;
        changed = true;
      };

      const expTimeStopMin = Number(cloudCfg.expiry?.timeStopMins ?? 20);
      if (t.isHeroZero) {
        const entryOpt = Math.max(0.5, Number(t.originalEntry) || 1);
        const mult = optMark / entryOpt;
        t.peakOptPrice = Math.max(Number(t.peakOptPrice) || entryOpt, optMark);
        const lotStp = Math.max(1, Number(t.lotSize) || Math.round((t.executedQuantity || 1) / Math.max(1, t.lots || 1)));
        if (mult >= 2.0 && !t.achievedMilestones?.t1) {
          t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true };
          const cLots = Math.round((t.remainingQuantity || 0) / lotStp);
          if (cLots >= 2) {
            const bQty = Math.floor(cLots / 2) * lotStp;
            t.realizedPnL = Number(((t.realizedPnL || 0) + (optMark - entryOpt) * bQty).toFixed(2));
            t.remainingQuantity = Math.max(0, t.remainingQuantity - bQty);
          }
          t.currentSL = Math.max(t.currentSL, entryOpt);
          if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, refEntry) : Math.min(st.currentSpotSL, refEntry);
          t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
          changed = true;
          alertEvent = { type: 'T1', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] }, ...wBuildCloudTradeMsg({ kind: 'HZ_2X', trade: t, price: optMark, spotPrice: spotLtp, bookedPnl: (optMark - entryOpt) * Math.floor(cLots / 2) * lotStp, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        } else if (mult >= 4.0 && !t.achievedMilestones?.t2) {
          t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true, t2: true };
          const cLots = Math.round((t.remainingQuantity || 0) / lotStp);
          if (cLots >= 2) {
            const bQty = Math.floor(cLots / 2) * lotStp;
            t.realizedPnL = Number(((t.realizedPnL || 0) + (optMark - entryOpt) * bQty).toFixed(2));
            t.remainingQuantity = Math.max(0, t.remainingQuantity - bQty);
          }
          t.currentSL = Math.max(t.currentSL, Number((entryOpt * 2.5).toFixed(2)));
          t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
          changed = true;
          alertEvent = { type: 'T2', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] }, ...wBuildCloudTradeMsg({ kind: 'HZ_4X', trade: t, price: optMark, spotPrice: spotLtp, bookedPnl: (optMark - entryOpt) * Math.floor(cLots / 2) * lotStp, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        } else if (t.peakOptPrice >= entryOpt * 2.5 && optMark <= Number((t.peakOptPrice * 0.72).toFixed(2))) {
          closeTradeCloud('CLOUD_HZ_TRAIL_EXIT', optMark);
          alertEvent = { type: 'T3', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_HZ_TRAIL_EXIT', todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        } else if ((isLong ? spotLtp <= curSL : spotLtp >= curSL) || (t.achievedMilestones?.t1 && optMark <= t.currentSL) || (mins >= 915 && dow >= 1 && dow <= 5)) {
          closeTradeCloud(mins >= 915 ? 'CLOUD_HZ_EOD_1515' : (t.achievedMilestones?.t1 ? 'CLOUD_HZ_FREE_ROLL_EXIT' : 'CLOUD_HZ_SL_HIT'), optMark);
          alertEvent = { type: t.achievedMilestones?.t1 ? 'T1' : 'SL_HIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: t.exitReason, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        }
      } else if (expTimeStopMin > 0 && t.isExpiryTrade && !t.achievedMilestones?.t1 && t.timestamps?.openedAt && ((Date.now() - t.timestamps.openedAt) / 60000) >= expTimeStopMin && (isLong ? (spotLtp - refEntry) : (refEntry - spotLtp)) < Math.max(1, Math.abs(refEntry - curSL)) * 0.5) {
        closeTradeCloud('CLOUD_EXPIRY_TIME_STOP', optMark);
        alertEvent = { type: 'EXIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_EXPIRY_TIME_STOP', todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
      } else if (isLong ? spotLtp <= curSL : spotLtp >= curSL) {
        const reason = t.achievedMilestones?.t1 ? 'CLOUD_TRAILING_SL' : 'CLOUD_SL_HIT';
        closeTradeCloud(reason, optMark);
        alertEvent = { type: 'SL_HIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
      } else if (isLong ? spotLtp >= tgts.t3 : spotLtp <= tgts.t3) {
        if (cloudCfg.riskCfg?.manualT3Book) {
          if (!t.achievedMilestones?.t3) {
            t.achievedMilestones = { t1: true, t2: true, t3: true };
            if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, tgts.t2) : Math.min(st.currentSpotSL, tgts.t2);
            t.currentSL = Math.max(t.currentSL, t.targets.t2);
            t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
            changed = true;
            alertEvent = {
              type: 'T3',
              replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] },
              ...wBuildCloudTradeMsg({ kind: 'T2', trade: t, price: optMark, spotPrice: spotLtp, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag })
            };
            alertEvent.title = `🏆 T3 HIT (TAP BOOK NOW) · ${t.instrument} @ ₹${optMark.toFixed(2)}`;
            alertEvent.telegramHtml = alertEvent.telegramHtml.replace('🚀 <b>T2 HIT', '🏆 <b>T3 HIT (MANUAL BOOK)').replace('SL → T1', 'SL → T2');
          }
        } else {
          t.achievedMilestones = { t1: true, t2: true, t3: true };
          closeTradeCloud('CLOUD_T3_TARGET', optMark);
          alertEvent = { type: 'T3', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_T3_TARGET', todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        }
      } else if (mins >= 915 && dow >= 1 && dow <= 5) {
        closeTradeCloud('CLOUD_EOD_1515', optMark);
        alertEvent = { type: 'EXIT', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_EOD_1515', todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
      } else if ((isLong ? spotLtp >= tgts.t2 : spotLtp <= tgts.t2) && !t.achievedMilestones?.t2) {
        t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true, t2: true };
        if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, tgts.t1) : Math.min(st.currentSpotSL, tgts.t1);
        t.currentSL = Math.max(t.currentSL, t.targets.t1);
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        changed = true;
        alertEvent = { type: 'T2', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] }, ...wBuildCloudTradeMsg({ kind: 'T2', trade: t, price: optMark, spotPrice: spotLtp, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
      } else if ((isLong ? spotLtp >= tgts.t1 : spotLtp <= tgts.t1) && !t.achievedMilestones?.t1) {
        t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true };
        const activeRule = String(cloudCfg.exitRule || t.exitRule || 'PARTIAL_T1_TRAIL').toUpperCase();
        if (activeRule === 'BOOK_T1') {
          closeTradeCloud('CLOUD_T1_BOOKED', optMark);
          alertEvent = { type: 'T1', ...wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: optMark, spotPrice: spotLtp, reason: 'CLOUD_T1_BOOKED', todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        } else {
          const lotStp = Math.max(1, Number(t.lotSize) || Math.round((t.executedQuantity || 1) / Math.max(1, t.lots || 1)));
          const curLots = Math.round((t.remainingQuantity || 0) / lotStp);
          if (activeRule === 'PARTIAL_T1_TRAIL' && curLots >= 2) {
            const bookQty = Math.floor(curLots / 2) * lotStp;
            const partGross = Number(((optMark - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * bookQty).toFixed(2));
            t.realizedPnL = Number(((t.realizedPnL || 0) + partGross).toFixed(2));
            t.remainingQuantity = Math.max(0, t.remainingQuantity - bookQty);
          }
          if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, refEntry) : Math.min(st.currentSpotSL, refEntry);
          t.currentSL = Math.max(t.currentSL, t.originalEntry);
          t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
          changed = true;
          alertEvent = { type: 'T1', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${t.tradeId}` }]] }, ...wBuildCloudTradeMsg({ kind: (activeRule === 'PARTIAL_T1_TRAIL' && curLots >= 2) ? 'T1_PARTIAL' : 'T1_TRAIL', trade: t, price: optMark, spotPrice: spotLtp, bookedQty: (activeRule === 'PARTIAL_T1_TRAIL' && curLots >= 2) ? Math.floor(curLots / 2) * lotStp : 0, bookedPnl: (activeRule === 'PARTIAL_T1_TRAIL' && curLots >= 2) ? ((optMark - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * Math.floor(curLots / 2) * lotStp) : 0, todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag }) };
        }
      }

      if (changed) {
        await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?')
          .bind(t.status, JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
        report.actions.push(`${t.instrument}: ${alertEvent?.title}`);
        if (alertEvent) {
          await dispatchNotifications(env, { eventId: `CLD_${t.tradeId}_${alertEvent.type}`, ...alertEvent, ...notifTarget });
        }
      }
    } catch (err) {
      await logAudit(env, 'CLOUD_TRAIL', `${t.tradeId}: ${err.message}`);
    }
  }

  // 2. Evaluate ALL 4 LIVE Upstox V3 Strategies IN PARALLEL across Trade-List + Enforce Strict Daily Trade/Loss Limits!
  const tradeList = (cloudCfg.tradingInstruments || ['NIFTY', 'SENSEX']).filter((s) => Boolean(INDEX_META[s])).slice(0, 5);
  let currentOpenCount = openTrades.filter((t) => t.status !== 'CLOSED').length;
  const maxOpen = cloudCfg.riskCfg?.maxOpenPositions || 3;
  const maxDailyTrades = cloudCfg.riskCfg?.maxDailyTrades || 15;
  const maxDailyLoss = Math.abs(Number(cloudCfg.riskCfg?.maxDailyLoss) || 6000);
  const engCfg = cloudCfg.engines || { supertrend: true, orb930: true, vwapPA: true };
  const heroCfg = cloudCfg.heroZero || { enabled: false, maxRiskINR: 2500, maxAttempts: 2, minVol: 1.5 };
  const thetaShieldOn = cloudCfg.expiry?.thetaShield !== false;
  const hzAttKey = `hz_att_${dateKey}`;
  const hzAttemptsMap = (heroCfg.enabled && env?.DB) ? (await kvGet(env, hzAttKey, {}) || {}) : {};

  if (cloudCfg.enabled !== false && tradeList.length) {
    // Phase A: Fetch ALL Trade-List 5m + 1m + Expiries + Futures Vol CONCURRENTLY!
    const fetchedPacks = await Promise.all(tradeList.map(async (sym) => {
      try {
        const meta = INDEX_META[sym];
        const uKey = SYMBOL_TO_UPSTOX_INDEX[sym];
        let bars5m = [], bars1m = [], nearestExpIso = '';
        if (upstoxCloudTok && uKey) {
          const need1mNow = (engCfg.orb930 !== false || heroCfg.enabled) && mins >= 570 && mins <= 895;
          const [lean5, u1, expRes] = await Promise.all([
            fetchCloudLean5mBars(env, sym, uKey, dateKey).catch(() => []),
            need1mNow ? fetchUpstoxCandlesV3(env, { instrumentKey: uKey, interval: '1m', days: 1, intradayOnly: true }).catch(() => null) : Promise.resolve(null),
            fetchUpstoxLiveExpiries(env, sym).catch(() => null)
          ]);
          if (Array.isArray(lean5) && lean5.length >= 30) bars5m = lean5;
          if (u1?.ok && u1.bars?.length >= 15) bars1m = u1.bars;
          nearestExpIso = expRes?.expiries?.[0]?.isoDate || '';
        }
        if (bars5m.length < 30) {
          const y5 = await fetchYahooBars(meta.yahoo, '5m', '5d').catch(() => null);
          if (y5?.bars?.length) bars5m = y5.bars;
        }
        if (bars5m.length && upstoxCloudTok) {
          bars5m = await wAttachCloudFuturesVolume(env, sym, bars5m);
        }
        return { sym, meta, bars5m, bars1m, nearestExpIso };
      } catch (err) {
        await logAudit(env, 'CLOUD_FETCH', `${sym}: ${err.message}`);
        return { sym, meta: INDEX_META[sym], bars5m: [], bars1m: [], nearestExpIso: '' };
      }
    }));

    const chainCacheThisRun = new Map();
    const getLiveChainForCloud = async (sym, meta, spotHint, expIso) => {
      if (chainCacheThisRun.has(sym)) return chainCacheThisRun.get(sym);
      if (!upstoxCloudTok || !expIso) return null;
      const ch = await buildUpstoxOptionChain(env, {
        symbol: sym, expiry: isoToExpiryCode(expIso), expiryDateIso: expIso,
        spotHint, strikeStep: meta.strikeStep, strikesEachSide: 10
      }).catch(() => null);
      chainCacheThisRun.set(sym, ch?.ok ? ch : null);
      return ch?.ok ? ch : null;
    };

    for (const pack of fetchedPacks) {
      const { sym, meta, bars5m, bars1m, nearestExpIso } = pack;
      if (!bars5m.length) continue;
      report.evaluatedSymbols.push(sym);

      try {
        const isExpToday = Boolean(nearestExpIso && nearestExpIso === dateKey);
        const candidates = [];
        if (engCfg.supertrend !== false) {
          const stSig = wEvaluateLatestClosedSignal(sym, bars5m, cloudCfg.strategyCfg || {});
          if (stSig) candidates.push(stSig);
        }
        if (engCfg.orb930 !== false && bars1m.length >= 15) {
          const orbSig = wEvaluateLatestClosedOrb1mSignal(sym, bars5m, bars1m, cloudCfg.strategyCfg || {});
          if (orbSig) candidates.push(orbSig);
        }
        if (engCfg.vwapPA !== false) {
          const vwSig = wEvaluateLatestClosedVwapSignal(sym, bars5m, cloudCfg.strategyCfg || {});
          if (vwSig) candidates.push(vwSig);
        }
        if (heroCfg.enabled && isExpToday && mins >= 810 && mins <= 895) {
          const hzChain = await getLiveChainForCloud(sym, meta, bars5m[bars5m.length - 1].close, nearestExpIso);
          const hzSig = wEvaluateHeroZeroCloud(sym, bars5m, bars1m, hzChain, heroCfg, true);
          if (hzSig) candidates.push(hzSig);
        }

        const freshList = candidates
          .filter((sig) => {
            const cMs = sig.signalCloseTime || (sig.timestamp + (sig.entryTimeframe === '1m' ? 60000 : 300000));
            return manualTrigger || (Date.now() - cMs) <= 4 * 60 * 1000;
          })
          .sort((a, b) => (a.signalCloseTime || a.timestamp) - (b.signalCloseTime || b.timestamp));

        if (!freshList.length) continue;

        const liveChain = await getLiveChainForCloud(sym, meta, freshList[freshList.length - 1].entry, nearestExpIso);

        for (const sig of freshList) {
          const closeMs = sig.signalCloseTime || (sig.timestamp + (sig.entryTimeframe === '1m' ? 60000 : 300000));
          const stratKey = sig.strategyId || 'SUPERTREND_PRO_V2';
          const sigEvtId = `SIG_${sym}_${stratKey}_${sig.direction}_${sig.timestamp}`;

          // Atomic Claim-Before-Send FIRST so duplicate runs skip BOTH Telegram AND Execution cleanly!
          if (env?.DB) {
            try {
              const claim = await env.DB.prepare(
                'INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)'
              ).bind(sigEvtId, sig.tier === 'STRONG' ? 'STRONG_SIGNAL' : 'NEW_SIGNAL', 'CLAIMED', Date.now()).run();
              if ((claim?.meta?.changes ?? 0) === 0) continue;
            } catch (_) {
              const exRow = await env.DB.prepare('SELECT event_id FROM notifications_sent WHERE event_id = ?').bind(sigEvtId).first().catch(() => null);
              if (exRow) continue;
            }
          }

          const optPack = liveChain
            ? wPickCloudOptionAndProject({ chain: liveChain, sig, meta, greeksCfg: cloudCfg.greeksCfg || {} })
            : null;

          // Build Notification-First Telegram Signal Card (Instrument + Price Line 1, Strength + Strategy Line 2, T1/T2/SL Line 3!)
          const dIst = new Date(closeMs + 1000 + 19800000);
          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          const dtStr = `${String(dIst.getUTCDate()).padStart(2, '0')} ${months[dIst.getUTCMonth()]}`;
          const tmStr = `${String(dIst.getUTCHours()).padStart(2, '0')}:${String(dIst.getUTCMinutes()).padStart(2, '0')}:${String(dIst.getUTCSeconds()).padStart(2, '0')} IST`;
          const rrParts = String(sig.riskReward || '1:1 / 1:2 / 1:3').split('/').map((s) => s.trim());
          const stratShort = wFmtStratShort(stratKey);
          const scoreLbl = sig.isHeroZero ? (sig.tier === 'STRONG' ? '6/6 ⚡' : '5/6 ⚡') : (sig.tier === 'STRONG' ? '6/6' : '5/6');
          const strengthTxt = wFmtStrength(sig.tier, scoreLbl);
          const dirIcon = sig.isHeroZero ? '⚡' : (sig.direction === 'LONG' ? '🟢' : '🔴');
          const optLabel = optPack ? `${optPack.leg.strike} ${optPack.leg.optionType}` : `${sig.refStrike} ${sig.optionBias}`;
          const optPxStr = optPack ? `₹${optPack.optEntry.toFixed(1)}` : `Spot ${sig.entry}`;
          const setupShort = String(sig.setup || '').replace(/_/g, ' ');

          let htmlLines;
          if (sig.isHeroZero) {
            htmlLines = [
              `⚡ <b>HERO-ZERO · ${sym} ${sig.direction} · ${optLabel} @ ${optPxStr}</b>`,
              `<b>${strengthTxt}</b> · <code>0-DTE Gamma Breakout</code>`,
              optPack
                ? `🎯 <b>2× ₹${optPack.optT1.toFixed(1)} (Free-Roll) | 4× ₹${optPack.optT2.toFixed(1)} | 🛑 Spot SL ${sig.sl}</b>`
                : `🎯 <b>Spot T1 ${sig.t1} | T2 ${sig.t2} | 🛑 SL ${sig.sl}</b>`,
              `📍 <b>Spot ${sig.entry}${optPack ? ` · Risk/Lot ₹${optPack.riskPerLot.toLocaleString('en-IN')}` : ''}</b>`,
              `────────────────────`,
              `Time: <code>${tmStr}</code> (<code>${dtStr}</code>) · Mode: <code>${activeModeTag}</code>`,
              `Exit Plan: <code>50% @ 2× → SL Cost → Trail Runner</code>`
            ];
          } else {
            htmlLines = [
              `${dirIcon} <b>${sym} ${sig.direction} · ${optLabel} @ ${optPxStr}</b>`,
              `<b>${strengthTxt}</b> · <code>${stratShort}</code> (${setupShort})`,
              optPack
                ? `🎯 <b>T1 ₹${optPack.optT1.toFixed(1)} | T2 ₹${optPack.optT2.toFixed(1)} | 🛑 SL ₹${optPack.optSL.toFixed(1)}</b>`
                : `🎯 <b>Spot T1 ${sig.t1} | T2 ${sig.t2} | 🛑 SL ${sig.sl}</b>`,
              `📍 <b>Spot ${sig.entry} → T1 ${sig.t1} | SL ${sig.sl}</b>`,
              `────────────────────`,
              `Mode: <code>${activeModeTag}</code> · Time: <code>${tmStr}</code> (<code>${dtStr}</code>)`,
              `Spot T2: <code>${sig.t2}</code> · T3: <code>${sig.t3}</code> (${rrParts.join(' / ')})`
            ];
            if (optPack) {
              htmlLines.push(
                `Opt T3: <code>₹${optPack.optT3.toFixed(1)}</code> · Risk/Lot: <code>₹${optPack.riskPerLot.toLocaleString('en-IN')}</code>`,
                `Greeks: <code>Δ ${optPack.delta.toFixed(2)} | Θ ${optPack.theta.toFixed(1)} | IV ${optPack.iv.toFixed(1)}%</code>`
              );
              const checks = [];
              if (Number.isFinite(sig.volRatio)) checks.push(`Vol ${sig.volRatio.toFixed(1)}× (${sig.volSource === 'FUTURES' ? 'Fut' : 'Exch'})`);
              checks.push(optPack.oiLabel);
              htmlLines.push(`Check: <code>${checks.join(' | ')}</code>`);
              if (optPack.gammaBlast?.active) htmlLines.push(`⚡ <b>Expiry: <code>${optPack.gammaBlast.label}</code></b>`);
            }
          }

          const tgHtml = htmlLines.join('\n');
          const sigTitle = sig.isHeroZero
            ? `⚡ HERO-ZERO · ${sym} ${sig.direction} · ${optLabel} @ ${optPxStr}`
            : `${dirIcon} ${sym} ${sig.direction} · ${optLabel} @ ${optPxStr}`;
          const notifBody = optPack
            ? `${strengthTxt} · ${stratShort} | T1 ₹${optPack.optT1.toFixed(1)} | T2 ₹${optPack.optT2.toFixed(1)} | SL ₹${optPack.optSL.toFixed(1)}`
            : `${strengthTxt} · ${stratShort} | Spot ${sig.entry} → T1 ${sig.t1} | SL ${sig.sl}`;

          report.actions.push(`Signal ${sym} ${stratShort} ${sig.direction} @ ${sig.entry}`);

          // TASK 1: Instant Signal Telegram Dispatch (skipClaim: true because we already claimed atomically above!)
          const willAutoExecThis = Boolean(cloudCfg.autoExecuteSignals && activeModeTag === 'PAPER');
          const sigKeyShort = `S_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
          const pendingSigObj = {
            id: sigKeyShort, signalId: sig.id, symbol: sym, strategyId: stratKey,
            direction: sig.direction, tier: sig.tier || 'NORMAL', strength: scoreLbl,
            setup: sig.setup || '', entryTimeframe: sig.entryTimeframe || '',
            isHeroZero: Boolean(sig.isHeroZero), isExpiryTrade: isExpToday,
            spotEntry: sig.entry, spotSL: sig.sl, spotT1: sig.t1, spotT2: sig.t2, spotT3: sig.t3,
            refStrike: optPack?.leg?.strike || sig.refStrike, optionType: optPack?.leg?.optionType || sig.optionBias,
            tradingSymbol: optPack?.leg?.tradingSymbol || `${sym}_${sig.refStrike}${sig.optionBias}`,
            symbolToken: optPack?.leg?.symbolToken || null, expiry: optPack?.expiry || null,
            optEntry: optPack?.ltp || null, optSL: optPack?.optSL || null, optT1: optPack?.optT1 || null, optT2: optPack?.optT2 || null, optT3: optPack?.optT3 || null,
            delta: optPack?.delta ?? null, gamma: optPack?.gamma ?? null, theta: optPack?.theta ?? null, iv: optPack?.iv ?? null
          };
          const sigReplyMarkup = !willAutoExecThis
            ? { inline_keyboard: [[{ text: '✅ Execute Now', callback_data: `exec:${sigKeyShort}` }, { text: '⏭️ Skip', callback_data: `skip:${sigKeyShort}` }]] }
            : null;
          const liveSpotNow = spotCache.get(sym) ?? sig.entry;
          const chaseGate = wEvaluateCloudAntiChase({ sig, liveSpot: liveSpotNow, nowMs: Date.now(), riskCfg: cloudCfg.riskCfg || {} });
          const finalTgHtml = !chaseGate.ok
            ? `${tgHtml}\n⚠️ <i>Auto-Exec Skipped (${chaseGate.reason}) — tap Execute Now only if setup still valid</i>`
            : tgHtml;
          const finalReplyMarkup = (!willAutoExecThis || !chaseGate.ok)
            ? { inline_keyboard: [[{ text: '✅ Execute Now', callback_data: `exec:${sigKeyShort}` }, { text: '⏭️ Skip', callback_data: `skip:${sigKeyShort}` }]] }
            : null;

          const sendSignalTask = (async () => {
            const dRes = await dispatchNotifications(env, {
              eventId: sigEvtId, skipClaim: true,
              type: sig.tier === 'STRONG' ? 'STRONG_SIGNAL' : 'NEW_SIGNAL',
              title: sigTitle, body: notifBody, telegramHtml: finalTgHtml,
              replyMarkup: finalReplyMarkup, pendingSignal: pendingSigObj, ...notifTarget
            });
            // Never permanently poison `notifications_sent` if Telegram failed!
            if (env?.DB && notifTarget.telegram && dRes?.telegram && !dRes.telegram.ok) {
              await env.DB.prepare('DELETE FROM notifications_sent WHERE event_id = ?').bind(sigEvtId).run().catch(() => {});
              report.actions.push(`TG_RETRY_RELEASED:${sym}`);
            }
            return dRes;
          })();

          // TASK 2: Instant Cloud Auto-Execution IN PARALLEL (Strict 1-Signal-1-Trade D1 Lock + Anti-Chase Gate!)
          const execCloudTradeTask = (async () => {
            const inDeadZone = !sig.isHeroZero && isExpToday && thetaShieldOn && mins >= 675 && mins <= 795;
            const shieldAllows = !inDeadZone || ((sig.adx || 0) >= 28 && (sig.volRatio || 0) >= 1.5) || Boolean(optPack?.gammaBlast?.active);
            if (!cloudCfg.autoExecuteSignals || !shieldAllows || activeModeTag !== 'PAPER') return;
            if (!chaseGate.ok) {
              report.actions.push(`ChaseGuard ${sym}: ${chaseGate.reason}`);
              return;
            }
            // Check ALL trades (OPEN + CLOSED!) & atomic D1 execution claim (`EXEC_${sigEvtId}`) -> 1 Signal = Max 1 Trade EVER!
            if (executedSignalKeys.has(sigEvtId) || executedSignalKeys.has(sig.id)) return;
            if (env?.DB) {
              const exClaim = await env.DB.prepare(
                'INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)'
              ).bind(`EXEC_${sigEvtId}`, 'EXEC_LOCK', 'CLOUD', Date.now()).run().catch(() => null);
              if (exClaim && (exClaim?.meta?.changes ?? 0) === 0) return;
            }
            executedSignalKeys.add(sigEvtId);
            executedSignalKeys.add(sig.id);

            // Close ALL open opposite-direction trades on this underlying first (handles BOTH Single Opt & Spreads cleanly!)
            const oppTrades = openTrades.filter((t) => {
              if (t.status === 'CLOSED' || (t.underlying !== sym && t.instrument !== sym)) return false;
              if (t.structureType === 'SPREAD' && t.spreadMeta?.bias === 'NEUTRAL') return false;
              const tDir = t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction);
              return tDir && tDir !== sig.direction;
            });
            for (const opp of oppTrades) {
              let exPx = (opp.symbolToken && optTokenLtpCache.has(opp.symbolToken)) ? optTokenLtpCache.get(opp.symbolToken) : (opp.lastMarkedPrice || opp.originalEntry);
              let grossO = 0, brokO = 0;
              if (opp.structureType === 'SPREAD' && Array.isArray(opp.legs) && opp.legs.length) {
                let pnlU = 0;
                for (const l of opp.legs) {
                  const lp = (l.symbolToken && optTokenLtpCache.has(l.symbolToken)) ? optTokenLtpCache.get(l.symbolToken) : (l.lastLtp || l.entryPrice);
                  l.lastLtp = lp;
                  pnlU += l.side === 'BUY' ? (lp - l.entryPrice) : (l.entryPrice - lp);
                }
                grossO = Number((pnlU * (opp.remainingQuantity || opp.executedQuantity || 0)).toFixed(2));
                brokO = Number((((cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * opp.legs.length * 2) * 1.18).toFixed(2));
              } else {
                const remQ = opp.remainingQuantity || 0;
                grossO = Number(((exPx - opp.originalEntry) * (opp.direction === 'SHORT' ? -1 : 1) * remQ).toFixed(2));
                const isBseO = (opp.underlying || '').toUpperCase() === 'SENSEX';
                const exRateO = isBseO ? (cloudCfg.riskCfg?.bseOptExchTxnPct ?? 0.000355) : (cloudCfg.riskCfg?.nseOptExchTxnPct ?? 0.0003503);
                const fbO = (cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * 2;
                const sttO = (exPx * remQ) * (cloudCfg.riskCfg?.sttAndTaxesPct ?? 0.0015);
                const exAmtO = ((opp.originalEntry + exPx) * remQ) * exRateO;
                brokO = Number((fbO + sttO + exAmtO + (fbO + exAmtO) * 0.18).toFixed(2));
              }
              opp.status = 'CLOSED';
              opp.exitReason = 'OPPOSITE_SIGNAL_EXIT';
              opp.exitPrice = exPx;
              opp.realizedPnL = Number(((opp.realizedPnL || 0) + grossO).toFixed(2));
              opp.charges = Number(((opp.charges || 0) + brokO).toFixed(2));
              opp.netPnL = Number((opp.realizedPnL - opp.charges).toFixed(2));
              opp.remainingQuantity = 0;
              opp.timestamps = { ...(opp.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
              todayRealizedNet += opp.netPnL;
              overallRealizedNet += opp.netPnL;
              await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?')
                .bind(opp.status, JSON.stringify(opp), opp.timestamps.updatedAt, opp.tradeId).run();
              currentOpenCount = Math.max(0, currentOpenCount - 1);
              report.actions.push(`Closed opposite ${opp.instrument}`);
              const oppMsg = wBuildCloudTradeMsg({ kind: 'CLOSED', trade: opp, price: exPx, reason: 'OPPOSITE_SIGNAL_EXIT', todayNet: todayRealizedNet, overallEquity: startingCap + overallRealizedNet, mode: activeModeTag });
              await dispatchNotifications(env, { eventId: `CLD_OPP_${opp.tradeId}`, type: 'EXIT', ...oppMsg, ...notifTarget });
            }

            if (openTrades.some((t) => t.status !== 'CLOSED' && (t.latestSignalId === sig.id || t.canonicalSignalKey === sigEvtId))) return;

            // Dedicated ⚡ HERO-ZERO Cloud Auto-Execution (isolated micro-risk cap & maxAttempts/expiry)
            if (sig.isHeroZero) {
              const usedHz = Number(hzAttemptsMap[sym] || 0);
              const maxHz = Math.max(1, Number(heroCfg.maxAttempts) || 2);
              if (usedHz >= maxHz || !optPack) return;
              const maxRiskRs = Math.max(500, Number(heroCfg.maxRiskINR) || 2500);
              const hzLots = Math.max(1, Math.min(2, Math.floor(maxRiskRs / Math.max(100, optPack.ltp * meta.lotSize)) || 1));
              const hzQty = hzLots * meta.lotSize;
              const nowHz = Date.now();
              const hzTrade = {
                tradeId: `HZ_CLD_${nowHz}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
                strategyId: 'HERO_ZERO_EXPIRY', signalTier: sig.tier || 'STRONG', signalStrength: scoreLbl, signalSetup: sig.setup || 'HERO_ZERO_GAMMA',
                executionMode: 'PAPER', structureType: 'SINGLE_OPT', isHeroZero: true, isExpiryTrade: true, exitRule: 'HERO_ZERO',
                instrument: optPack.leg.tradingSymbol || `${sym}_${optPack.leg.strike}${optPack.leg.optionType}`,
                symbolToken: optPack.leg.symbolToken || null, expiry: optPack.expiry || null,
                underlying: sym, underlyingDirection: sig.direction, underlyingEntryRef: sig.entry,
                strike: optPack.leg.strike, optionType: optPack.leg.optionType, direction: 'LONG',
                originalEntry: optPack.ltp, averagePrice: optPack.ltp, executedQuantity: hzQty, remainingQuantity: hzQty,
                lots: hzLots, lotSize: meta.lotSize, quantityMode: 'HERO_ZERO_MICRO',
                initialSL: optPack.optSL, currentSL: optPack.optSL,
                targets: { t1: optPack.optT1, t2: optPack.optT2, t3: optPack.optT3 },
                achievedMilestones: { t1: false, t2: false, t3: false }, latestSignalId: sig.id, canonicalSignalKey: sigEvtId,
                orderIds: [`CLD_HZ_${nowHz}`],
                executions: [{ orderId: `CLD_HZ_${nowHz}`, side: 'BUY', qty: hzQty, price: optPack.ltp, time: nowHz, tag: 'CLOUD_HERO_ZERO_ENTRY' }],
                status: 'OPEN', exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0,
                lastMarkedPrice: optPack.ltp, peakOptPrice: optPack.ltp,
                greeks: { delta: optPack.delta, gamma: optPack.gamma, theta: optPack.theta, iv: optPack.iv, source: 'UPSTOX_LIVE' },
                spotTracking: { spotEntry: sig.entry, initialSpotSL: sig.sl, currentSpotSL: sig.sl, spotTargets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 }, lastSpot: sig.entry },
                timestamps: { openedAt: nowHz, updatedAt: nowHz, closedAt: null }
              };
              await env.DB.prepare('INSERT OR IGNORE INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
                .bind(hzTrade.tradeId, hzTrade.strategyId, hzTrade.instrument, hzTrade.direction, hzTrade.status, JSON.stringify(hzTrade), nowHz).run();
              openTrades.push(hzTrade);
              hzAttemptsMap[sym] = usedHz + 1;
              await kvSet(env, hzAttKey, hzAttemptsMap);
              report.actions.push(`Cloud ⚡ Hero-Zero: BUY ${hzTrade.instrument} x${hzQty} @ ₹${optPack.ltp}`);
              const hzEntMsg = wBuildCloudTradeMsg({ kind: 'ENTRY', trade: hzTrade, price: optPack.ltp, activeCount: openTrades.filter((x) => x.status !== 'CLOSED').length, maxOpen, tradesToday: tradesTodayCount, maxDailyTrades, mode: activeModeTag });
              await dispatchNotifications(env, { eventId: `CLD_HZ_ENT_${hzTrade.tradeId}`, type: 'ENTRY', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${hzTrade.tradeId}` }, { text: '🛡️ SL → Cost', callback_data: `slbe:${hzTrade.tradeId}` }]] }, ...hzEntMsg, ...notifTarget });
              return;
            }

            // STRICT DAILY LIMIT & DAILY LOSS LIMIT GUARD (prevents exceeding maxDailyTrades!)
            if (tradesTodayCount >= maxDailyTrades) {
              report.actions.push(`Blocked ${sym}: Daily trade limit reached (${tradesTodayCount}/${maxDailyTrades})`);
              return;
            }
            if (todayRealizedNet <= -maxDailyLoss) {
              report.actions.push(`Blocked ${sym}: Max daily loss breached (${wFmtRsSigned(todayRealizedNet)})`);
              return;
            }
            if (cloudCfg.riskCfg?.profitLockEnabled && Number(cloudCfg.riskCfg?.profitLockTriggerINR) > 0) {
              const pTrig = Number(cloudCfg.riskCfg.profitLockTriggerINR);
              const pFloor = Number(cloudCfg.riskCfg.profitLockFloorINR || 0);
              if (peakTodayNet >= pTrig && todayRealizedNet <= pFloor) {
                report.actions.push(`Blocked ${sym}: Daily Profit Shield locked (Peak ${wFmtRsSigned(peakTodayNet)} → Floor ${wFmtRsSigned(pFloor)})`);
                return;
              }
            }
            const cdL = Number(cloudCfg.riskCfg?.cooldownAfterLosses || 0);
            const cdM = Number(cloudCfg.riskCfg?.cooldownMinutes || 0);
            if (cdL > 0 && cdM > 0 && consecutiveLossesToday >= cdL && lastLossClosedAt > 0 && ((Date.now() - lastLossClosedAt) / 60000) < cdM) {
              report.actions.push(`Blocked ${sym}: Cooldown active after ${consecutiveLossesToday} losses`);
              return;
            }
            if (currentOpenCount >= maxOpen) return;

            const spCfg = cloudCfg.spreadCfg || { singleOptEnabled: true, spreadEnabled: true, coExecMode: 'SMART_AUTO', spreadPreference: 'AUTO_BEST', creditTargetPct: 60, creditStopLossMult: 1.5, debitTargetPct: 75 };
            const singleOn = spCfg.singleOptEnabled !== false, spreadOn = Boolean(spCfg.spreadEnabled);
            let wantSingle = false, wantSpread = false, preferCredit = true;
            if (singleOn && !spreadOn) wantSingle = true;
            else if (!singleOn && spreadOn) wantSpread = true;
            else if (singleOn && spreadOn) {
              if (spCfg.coExecMode === 'PARALLEL') { wantSingle = true; wantSpread = true; }
              else if (spCfg.coExecMode === 'PER_INDEX') { if ((spCfg.perIndexMode?.[sym] || 'SPREAD') === 'SINGLE_OPT') wantSingle = true; else wantSpread = true; }
              else { if (sig.tier === 'STRONG' && (sig.adx || 22) > (spCfg.adxStrongThreshold || 26)) wantSingle = true; else wantSpread = true; }
            }
            if (spCfg.spreadPreference === 'DEBIT_ONLY') preferCredit = false;
            else if (spCfg.spreadPreference === 'CREDIT_ONLY') preferCredit = true;
            else preferCredit = (sig.adx || 22) <= (spCfg.adxStrongThreshold || 26) || sig.setup === 'PULLBACK';

            if (wantSpread && currentOpenCount < maxOpen && tradesTodayCount < maxDailyTrades) {
              const width = spCfg.fixedWidthBySymbol?.[sym] || (meta.strikeStep * 3);
              const isBull = sig.direction === 'LONG';
              const optType = preferCredit ? (isBull ? 'PE' : 'CE') : (isBull ? 'CE' : 'PE');
              const presetType = preferCredit ? (isBull ? 'BULL_PUT_CREDIT' : 'BEAR_CALL_CREDIT') : (isBull ? 'BULL_CALL_DEBIT' : 'BEAR_PUT_DEBIT');
              const sMain = optPack?.leg?.strike || sig.refStrike;
              const sHedge = preferCredit ? (isBull ? sMain - width : sMain + width) : (isBull ? sMain + width : sMain - width);
              const mainRow = liveChain?.rows?.find((r) => r.strike === sMain);
              const hedgeRow = liveChain?.rows?.find((r) => r.strike === sHedge);
              const mLeg = optType === 'PE' ? mainRow?.pe : mainRow?.ce;
              const hLeg = optType === 'PE' ? hedgeRow?.pe : hedgeRow?.ce;
              const safeRiskD = Math.max(20, Number.isFinite(Number(sig.riskDistance)) && Number(sig.riskDistance) > 0 ? Number(sig.riskDistance) : Math.abs(Number(sig.entry) - Number(sig.sl)) || 30);
              const mainPrem = Number.isFinite(mLeg?.ltp) && mLeg.ltp > 0 ? mLeg.ltp : Math.max(45, Number((safeRiskD * 1.75).toFixed(2)));
              const hedgePrem = Number.isFinite(hLeg?.ltp) && hLeg.ltp > 0 ? hLeg.ltp : Math.max(12, Number((mainPrem * 0.42).toFixed(2)));
              const netCash = preferCredit ? Number((mainPrem - hedgePrem).toFixed(2)) : Number(-(mainPrem - hedgePrem).toFixed(2));
              const maxPUnit = preferCredit ? Math.abs(netCash) : Math.max(10, width - Math.abs(netCash));
              const maxLUnit = preferCredit ? Math.max(10, width - Math.abs(netCash)) : Math.abs(netCash);
              const lots = Math.max(1, Number(cloudCfg.riskCfg?.globalFixedLots) || 1);
              const qty = lots * meta.lotSize;
              const nowSp = Date.now();
              const legs = preferCredit
                ? [{ legIndex: 1, side: 'BUY', optionType: optType, role: 'HEDGE', strike: sHedge, symbolToken: hLeg?.symbolToken || null, tradingSymbol: hLeg?.tradingSymbol || `${sym}_${sHedge}${optType}`, entryPrice: hedgePrem, lastLtp: hedgePrem, delta: hLeg?.delta ?? (isBull ? -0.15 : 0.15), gamma: hLeg?.gamma ?? 0.0002, theta: hLeg?.theta ?? -3.5 },
                   { legIndex: 2, side: 'SELL', optionType: optType, role: 'SHORT_INCOME', strike: sMain, symbolToken: mLeg?.symbolToken || null, tradingSymbol: mLeg?.tradingSymbol || `${sym}_${sMain}${optType}`, entryPrice: mainPrem, lastLtp: mainPrem, delta: mLeg?.delta ?? (isBull ? -0.40 : 0.40), gamma: mLeg?.gamma ?? 0.0004, theta: mLeg?.theta ?? -8.5 }]
                : [{ legIndex: 1, side: 'BUY', optionType: optType, role: 'MAIN_BUY', strike: sMain, symbolToken: mLeg?.symbolToken || null, tradingSymbol: mLeg?.tradingSymbol || `${sym}_${sMain}${optType}`, entryPrice: mainPrem, lastLtp: mainPrem, delta: mLeg?.delta ?? (isBull ? 0.55 : -0.55), gamma: mLeg?.gamma ?? 0.0004, theta: mLeg?.theta ?? -8.5 },
                   { legIndex: 2, side: 'SELL', optionType: optType, role: 'CAP_SELL', strike: sHedge, symbolToken: hLeg?.symbolToken || null, tradingSymbol: hLeg?.tradingSymbol || `${sym}_${sHedge}${optType}`, entryPrice: hedgePrem, lastLtp: hedgePrem, delta: hLeg?.delta ?? (isBull ? 0.25 : -0.25), gamma: hLeg?.gamma ?? 0.0002, theta: hLeg?.theta ?? -4.2 }];
              const spLabel = `${sym} ${presetType.replace('_CREDIT', '').replace('_DEBIT', '').replace('_', ' ')} ${sMain}/${sHedge}${optType}`;
              const newSp = {
                tradeId: `SPD_CLD_${nowSp}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`, strategyId: stratKey, signalTier: sig.tier || 'NORMAL', signalStrength: scoreLbl, signalSetup: sig.setup || '',
                executionMode: 'PAPER', structureType: 'SPREAD', instrument: spLabel, underlying: sym, underlyingDirection: sig.direction, underlyingEntryRef: sig.entry, direction: preferCredit ? 'CREDIT' : 'DEBIT',
                originalEntry: Math.abs(netCash), averagePrice: Math.abs(netCash), netCashPerUnit: netCash, executedQuantity: qty, remainingQuantity: qty, lots, lotSize: meta.lotSize,
                quantityMode: cloudCfg.riskCfg?.quantityMode || 'RISK_BASED', initialSL: sig.sl, currentSL: sig.sl, targets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 },
                achievedMilestones: { t1: false, t2: false, t3: false }, latestSignalId: sig.id, canonicalSignalKey: sigEvtId, orderIds: [`CLD_SPD_BUY_${nowSp}`, `CLD_SPD_SELL_${nowSp}`], legs,
                spreadMeta: { presetType, name: presetType.replace(/_/g, ' '), spreadKind: preferCredit ? 'CREDIT' : 'DEBIT', bias: isBull ? 'BULLISH' : 'BEARISH', isCredit: preferCredit, maxProfitPerUnit: maxPUnit, maxLossPerUnit: maxLUnit, maxProfitTotal: Number((maxPUnit * qty).toFixed(2)), maxLossTotal: Number((maxLUnit * qty).toFixed(2)), exitRules: { creditTargetPct: spCfg.creditTargetPct || 60, creditStopLossMult: spCfg.creditStopLossMult || 1.5, debitTargetPct: spCfg.debitTargetPct || 75 } },
                greeks: { delta: preferCredit ? (isBull ? 0.25 : -0.25) : (isBull ? 0.30 : -0.30), theta: preferCredit ? 5.0 : -4.3, thetaPerDayINR: Number(((preferCredit ? 5.0 : -4.3) * meta.lotSize).toFixed(2)) },
                spotTracking: { spotEntry: sig.entry, initialSpotSL: sig.sl, currentSpotSL: sig.sl, spotTargets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 }, lastSpot: sig.entry },
                executions: legs.map((l) => ({ orderId: `CLD_SPD_${l.side}_${nowSp}`, side: l.side, qty, price: l.entryPrice, time: nowSp, tag: `CLOUD_SPREAD_${l.role}` })),
                status: 'OPEN', exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0, lastMarkedPrice: Math.abs(netCash), lastProfitPctOfMax: 0,
                timestamps: { openedAt: nowSp, updatedAt: nowSp, closedAt: null }
              };
              await env.DB.prepare('INSERT OR IGNORE INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(newSp.tradeId, newSp.strategyId, newSp.instrument, newSp.direction, newSp.status, JSON.stringify(newSp), nowSp).run();
              openTrades.push(newSp);
              currentOpenCount++;
              tradesTodayCount++;
              report.actions.push(`Cloud Spread: ${spLabel}`);
              const spEntMsg = wBuildCloudTradeMsg({ kind: 'ENTRY_SPREAD', trade: newSp, price: newSp.originalEntry, activeCount: currentOpenCount, maxOpen, tradesToday: tradesTodayCount, maxDailyTrades, mode: activeModeTag });
              await dispatchNotifications(env, { eventId: `CLD_SP_ENT_${newSp.tradeId}`, type: 'ENTRY', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${newSp.tradeId}` }]] }, ...spEntMsg, ...notifTarget });
            }

            if (wantSingle && currentOpenCount < maxOpen && tradesTodayCount < maxDailyTrades) {
              const safeSpotRisk = Number.isFinite(Number(sig.riskDistance)) && Number(sig.riskDistance) > 0 ? Number(sig.riskDistance) : Math.max(15, Math.abs(Number(sig.entry) - Number(sig.sl)) || 30);
              const realPrem = optPack ? optPack.ltp : Math.max(45, Number((Math.max(20, safeSpotRisk) * 1.8).toFixed(2)));
              const optRisk = (optPack && Number.isFinite(optPack.riskUnit) && optPack.riskUnit > 0) ? optPack.riskUnit : Math.max(5, Number((safeSpotRisk * 0.55).toFixed(2)));
              const optSL = optPack ? optPack.optSL : Math.max(2, Number((realPrem - optRisk).toFixed(2)));
              const optT1 = optPack ? optPack.optT1 : Number((realPrem + optRisk).toFixed(2));
              const optT2 = optPack ? optPack.optT2 : Number((realPrem + optRisk * 2).toFixed(2));
              const optT3 = optPack ? optPack.optT3 : Number((realPrem + optRisk * 3).toFixed(2));
              const lots = cloudCfg.riskCfg?.quantityMode === 'FIXED'
                ? Math.max(1, Math.floor(Number(cloudCfg.riskCfg?.globalFixedLots) || 1))
                : Math.max(1, Math.floor(((cloudCfg.riskCfg?.availableCapital || 200000) * ((cloudCfg.riskCfg?.maxRiskPerTradePct || 1.5) / 100)) / (optRisk * meta.lotSize)));
              const qty = lots * meta.lotSize;
              const now = Date.now();
              const contractSym = optPack?.leg?.tradingSymbol || `${sym}_${sig.refStrike}${sig.optionBias}`;
              const newTrade = {
                tradeId: `TRD_CLD_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
                strategyId: stratKey, signalTier: sig.tier || 'NORMAL', signalStrength: scoreLbl, signalSetup: sig.setup || '', entryTimeframe: sig.entryTimeframe || '',
                executionMode: 'PAPER', structureType: 'SINGLE_OPT', isExpiryTrade: isExpToday, exitRule: cloudCfg.exitRule || 'PARTIAL_T1_TRAIL',
                instrument: contractSym, symbolToken: optPack?.leg?.symbolToken || null, expiry: optPack?.expiry || null,
                underlying: sym, underlyingDirection: sig.direction, underlyingEntryRef: sig.entry,
                strike: optPack?.leg?.strike || sig.refStrike, optionType: optPack?.leg?.optionType || sig.optionBias, direction: 'LONG',
                originalEntry: realPrem, averagePrice: realPrem, executedQuantity: qty, remainingQuantity: qty,
                lots, lotSize: meta.lotSize, quantityMode: cloudCfg.riskCfg?.quantityMode || 'RISK_BASED',
                initialSL: optSL, currentSL: optSL, targets: { t1: optT1, t2: optT2, t3: optT3 },
                achievedMilestones: { t1: false, t2: false, t3: false }, latestSignalId: sig.id, canonicalSignalKey: sigEvtId,
                orderIds: [`CLOUD_PAPER_${now}`],
                executions: [{ orderId: `CLOUD_PAPER_${now}`, side: 'BUY', qty, price: realPrem, time: now, tag: 'CLOUD_AUTO_ENTRY' }],
                status: 'OPEN', exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0,
                lastMarkedPrice: realPrem,
                greeks: optPack
                  ? { delta: optPack.delta, gamma: optPack.gamma, theta: optPack.theta, iv: optPack.iv, source: 'UPSTOX_LIVE' }
                  : { delta: sig.direction === 'LONG' ? 0.55 : -0.55, gamma: 0.0004, theta: -8.5, vega: 6.0, iv: 14.5, source: 'CLOUD_ESTIMATE' },
                spotTracking: { spotEntry: sig.entry, initialSpotSL: sig.sl, currentSpotSL: sig.sl, spotTargets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 }, lastSpot: sig.entry },
                timestamps: { openedAt: now, updatedAt: now, closedAt: null }
              };
              await env.DB.prepare('INSERT OR IGNORE INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
                .bind(newTrade.tradeId, newTrade.strategyId, newTrade.instrument, newTrade.direction, newTrade.status, JSON.stringify(newTrade), now).run();
              openTrades.push(newTrade);
              currentOpenCount++;
              tradesTodayCount++;
              report.actions.push(`Cloud Auto-Entry: BUY ${contractSym} x${qty} @ ₹${realPrem}`);
              const entMsg = wBuildCloudTradeMsg({ kind: 'ENTRY', trade: newTrade, price: realPrem, activeCount: currentOpenCount, maxOpen, tradesToday: tradesTodayCount, maxDailyTrades, mode: activeModeTag });
              await dispatchNotifications(env, { eventId: `CLD_ENT_${newTrade.tradeId}`, type: 'ENTRY', replyMarkup: { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${newTrade.tradeId}` }, { text: '🛡️ SL → Cost', callback_data: `slbe:${newTrade.tradeId}` }]] }, ...entMsg, ...notifTarget });
            }
          })();

          // Fire Instant Signal Alert AND Cloud Trade Execution IN PARALLEL!
          await Promise.allSettled([sendSignalTask, execCloudTradeTask]);
        }
      } catch (err) {
        await logAudit(env, 'CLOUD_EVAL', `${sym}: ${err.message}`);
      }
    }
  }

  await kvSet(env, 'cloud_auto_status', report);
  return report;
}

/* ---------- Upstox Free API V2 Put/Call Option Chain + Live Greeks Builder ---------- */
const UPSTOX_MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

function normalizeUpstoxIsoExpiry(expiryStr) {
  if (!expiryStr) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiryStr)) return expiryStr;
  if (expiryStr.length >= 9) {
    const dd = expiryStr.slice(0, 2);
    const mm = UPSTOX_MONTHS[expiryStr.slice(2, 5).toUpperCase()];
    const yyyy = expiryStr.slice(5, 9);
    if (mm) return `${yyyy}-${mm}-${dd}`;
  }
  return '';
}

function isoToExpiryCode(isoDate) {
  const parts = String(isoDate || '').split('-');
  if (parts.length !== 3) return String(isoDate || '').toUpperCase();
  const mNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${parts[2].padStart(2, '0')}${mNames[Number(parts[1]) - 1] || 'JAN'}${parts[0]}`;
}

async function buildUpstoxOptionChain(env, { symbol, expiry, expiryDateIso = '', spotHint = 0, strikeStep = 50, strikesEachSide = 10 }) {
  const token = await getUpstoxToken(env);
  if (!token) return { ok: false, status: 503, error: 'Upstox Free API token not configured. Paste your free 1-year Analytics Token in Settings -> 2. Upstox Free API.' };
  const sym = String(symbol || 'NIFTY').toUpperCase();
  const instKey = SYMBOL_TO_UPSTOX_INDEX[sym];
  if (!instKey) return { ok: false, status: 400, error: `Unsupported Upstox Option Chain index: ${sym}` };
  const isoExp = normalizeUpstoxIsoExpiry(expiryDateIso || expiry);
  if (!isoExp) return { ok: false, status: 400, error: `Invalid expiry date: ${expiryDateIso || expiry}` };

  const url = `${UPSTOX_BASE}/v2/option/chain?instrument_key=${encodeURIComponent(instKey)}&expiry_date=${encodeURIComponent(isoExp)}`;
  const res = await fetch(url, { headers: upstoxHeaders(token) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status !== 'success' || !Array.isArray(json.data) || !json.data.length) {
    return { ok: false, status: res.status || 502, error: json?.errors?.[0]?.message || json?.message || `Upstox Option Chain HTTP ${res.status}` };
  }

  const rawRows = json.data;
  const spot = Number(rawRows[0]?.underlying_spot_price) || Number(spotHint) || Number(rawRows[Math.floor(rawRows.length / 2)]?.strike_price);
  const atmStrike = Math.round(spot / strikeStep) * strikeStep;
  const half = Math.max(4, Math.min(12, Number(strikesEachSide) || 10));
  const minK = atmStrike - half * strikeStep, maxK = atmStrike + half * strikeStep;
  const usedExpiryCode = isoToExpiryCode(rawRows[0]?.expiry || isoExp);
  const shortExp = usedExpiryCode.slice(0, 5) + usedExpiryCode.slice(-2);
  const dayKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);

  const mapLeg = (optNode, strike, ot) => {
    if (!optNode) return null;
    const md = optNode.market_data || {}, gr = optNode.option_greeks || {};
    const ikey = optNode.instrument_key || null;
    const ltp = Number.isFinite(Number(md.ltp)) ? Number(md.ltp) : null;
    const prevClose = Number.isFinite(Number(md.close_price)) && Number(md.close_price) > 0 ? Number(md.close_price) : null;
    const ltpChg = (ltp !== null && prevClose !== null) ? Number((ltp - prevClose).toFixed(2)) : null;
    const ltpChgPct = (ltpChg !== null && prevClose > 0) ? Number(((ltpChg / prevClose) * 100).toFixed(1)) : null;
    const curOi = Number.isFinite(Number(md.oi)) ? Number(md.oi) : 0;
    const prevOi = Number.isFinite(Number(md.prev_oi)) && Number(md.prev_oi) > 0 ? Number(md.prev_oi) : null;

    const trackKey = ikey || `${sym}_${strike}_${ot}`;
    let oiTrack = OI_BASE_CACHE.get(trackKey);
    if (!oiTrack || oiTrack.day !== dayKey) {
      oiTrack = { day: dayKey, openOi: prevOi ?? curOi, prev5mOi: curOi, prev15mOi: curOi, last5mTs: Date.now(), last15mTs: Date.now() };
      OI_BASE_CACHE.set(trackKey, oiTrack);
    } else {
      if (Date.now() - oiTrack.last5mTs >= 300000) { oiTrack.prev5mOi = curOi; oiTrack.last5mTs = Date.now(); }
      if (Date.now() - oiTrack.last15mTs >= 900000) { oiTrack.prev15mOi = curOi; oiTrack.last15mTs = Date.now(); }
    }
    const oiChg = prevOi !== null ? (curOi - prevOi) : (curOi - oiTrack.openOi);
    const oiBase = prevOi ?? oiTrack.openOi;
    const oiChgPct = oiBase > 0 ? Number(((oiChg / oiBase) * 100).toFixed(1)) : null;

    return {
      tradingSymbol: `${sym}${shortExp}${strike}${ot}`, symbolToken: ikey, strike, optionType: ot,
      ltp, ltpChg, ltpChgPct, prevClose,
      bid: Number(md.bid_price) || null, bidSize: Number(md.bid_qty) || null,
      ask: Number(md.ask_price) || null, askSize: Number(md.ask_qty) || null,
      oi: curOi, oiChg, oiChgPct, oiChg5m: curOi - oiTrack.prev5mOi, oiChg15m: curOi - oiTrack.prev15mOi,
      volume: Number(md.volume) || 0,
      iv: Number.isFinite(Number(gr.iv)) && Number(gr.iv) > 0 ? Number(Number(gr.iv).toFixed(2)) : null,
      delta: Number.isFinite(Number(gr.delta)) ? Number(Number(gr.delta).toFixed(4)) : null,
      gamma: Number.isFinite(Number(gr.gamma)) ? Number(Number(gr.gamma).toFixed(6)) : null,
      theta: Number.isFinite(Number(gr.theta)) ? Number(Number(gr.theta).toFixed(2)) : null,
      vega: Number.isFinite(Number(gr.vega)) ? Number(Number(gr.vega).toFixed(2)) : null
    };
  };

  const rows = rawRows
    .filter((r) => Number(r.strike_price) >= minK && Number(r.strike_price) <= maxK)
    .sort((a, b) => Number(a.strike_price) - Number(b.strike_price))
    .map((r) => { const st = Number(r.strike_price); return { strike: st, ce: mapLeg(r.call_options, st, 'CE'), pe: mapLeg(r.put_options, st, 'PE') }; });

  if (!rows.length) return { ok: false, status: 404, error: `No Upstox option strikes near Spot ${spot} for ${sym} (${isoExp}).` };

  // Overlay exact real-time Upstox V3 Batch LTP (`last_price` & `cp`) onto every visible CE/PE contract + Spot
  // in ONE single API call so option prices match your broker terminal to the exact paisa!
  let syncedSpot = spot;
  let ltpSyncedViaV3 = false;
  try {
    const batchKeys = [instKey];
    for (const r of rows) {
      if (r.ce?.symbolToken) batchKeys.push(r.ce.symbolToken);
      if (r.pe?.symbolToken) batchKeys.push(r.pe.symbolToken);
    }
    const v3Quotes = await fetchUpstoxBatchLtp(env, batchKeys);
    if (v3Quotes && Object.keys(v3Quotes).length) {
      ltpSyncedViaV3 = true;
      if (Number.isFinite(v3Quotes[instKey]?.ltp) && v3Quotes[instKey].ltp > 0) {
        syncedSpot = v3Quotes[instKey].ltp;
      }
      for (const r of rows) {
        for (const k of ['ce', 'pe']) {
          const leg = r[k];
          if (!leg?.symbolToken) continue;
          const q = v3Quotes[leg.symbolToken];
          if (q && Number.isFinite(q.ltp) && q.ltp > 0) {
            leg.ltp = Number(q.ltp.toFixed(2));
            if (Number.isFinite(q.prevClose) && q.prevClose > 0) leg.prevClose = Number(q.prevClose.toFixed(2));
            if (Number.isFinite(leg.prevClose) && leg.prevClose > 0) {
              leg.ltpChg = Number((leg.ltp - leg.prevClose).toFixed(2));
              leg.ltpChgPct = Number(((leg.ltpChg / leg.prevClose) * 100).toFixed(1));
            }
            if (Number.isFinite(q.volume) && q.volume > 0) leg.volume = q.volume;
          }
        }
      }
    }
  } catch (_) {}

  return {
    ok: true,
    status: 200,
    source: ltpSyncedViaV3 ? 'LIVE (Upstox V3 LTP + Greeks)' : 'LIVE (Upstox Free API + Greeks)',
    ltpSyncedViaV3,
    symbol: sym,
    expiry: usedExpiryCode,
    isoExpiry: isoExp,
    spot: syncedSpot,
    atmStrike: Math.round(syncedSpot / strikeStep) * strikeStep,
    rows,
    timestamp: Date.now()
  };
}

/* ---------- Real Live NSE India Option Chain Fallback (Cookie Handshake + 8s Cache) ---------- */
const NSE_MONTH_MAP = { JAN: 'Jan', FEB: 'Feb', MAR: 'Mar', APR: 'Apr', MAY: 'May', JUN: 'Jun', JUL: 'Jul', AUG: 'Aug', SEP: 'Sep', OCT: 'Oct', NOV: 'Nov', DEC: 'Dec' };

function codeToNseExpiry(expCode) {
  if (!expCode || expCode.length < 9) return '';
  const dd = expCode.slice(0, 2);
  const mmm = NSE_MONTH_MAP[expCode.slice(2, 5).toUpperCase()] || expCode.slice(2, 5);
  const yyyy = expCode.slice(5, 9);
  return `${dd}-${mmm}-${yyyy}`;
}

function nseToExpiryCode(nseExp) {
  const parts = String(nseExp || '').split('-');
  if (parts.length !== 3) return String(nseExp || '').toUpperCase();
  return `${parts[0].padStart(2, '0')}${parts[1].slice(0, 3).toUpperCase()}${parts[2]}`;
}

async function buildNseOptionChain(symbol, { expiry = '', strikeStep = 50, strikesEachSide = 10 } = {}) {
  const sym = String(symbol || 'NIFTY').toUpperCase();
  if (!['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'].includes(sym)) {
    return { ok: false, status: 400, error: `NSE Option Chain does not support ${sym}.` };
  }

  const cacheKey = `${sym}:${expiry || 'NEAR'}`;
  const cached = NSE_OC_CACHE.get(cacheKey);
  if (cached && (Date.now() - cached.ts) < NSE_OC_CACHE_TTL_MS) {
    return { ...cached.payload, cached: true };
  }

  const baseHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.nseindia.com/option-chain'
  };

  try {
    // 1. Warm up NSE session cookie
    const homeRes = await fetch('https://www.nseindia.com/option-chain', {
      headers: { ...baseHeaders, 'Accept': 'text/html,application/xhtml+xml' }
    });
    const setCookies = typeof homeRes.headers.getSetCookie === 'function'
      ? homeRes.headers.getSetCookie()
      : (homeRes.headers.get('set-cookie') ? [homeRes.headers.get('set-cookie')] : []);
    const cookieHeader = setCookies.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');

    // 2. Fetch live NSE option-chain-indices JSON
    const apiRes = await fetch(`https://www.nseindia.com/api/option-chain-indices?symbol=${encodeURIComponent(sym)}`, {
      headers: { ...baseHeaders, ...(cookieHeader ? { 'Cookie': cookieHeader } : {}) }
    });
    if (!apiRes.ok) {
      return { ok: false, status: apiRes.status, error: `NSE Option Chain upstream HTTP ${apiRes.status}` };
    }
    const json = await apiRes.json();
    const records = json?.records;
    if (!records || !Array.isArray(records.data) || !records.data.length) {
      return { ok: false, status: 502, error: 'Empty NSE Option Chain payload.' };
    }

    const spot = Number(records.underlyingValue);
    const expiryDates = Array.isArray(records.expiryDates) ? records.expiryDates : [];
    const reqNseExp = codeToNseExpiry(expiry);
    const chosenNseExp = (reqNseExp && expiryDates.includes(reqNseExp)) ? reqNseExp : expiryDates[0];
    const usedExpCode = nseToExpiryCode(chosenNseExp);
    const shortExp = usedExpCode.slice(0, 5) + usedExpCode.slice(-2);

    const atmStrike = Math.round(spot / strikeStep) * strikeStep;
    const half = Math.max(4, Math.min(12, Number(strikesEachSide) || 10));
    const minK = atmStrike - half * strikeStep;
    const maxK = atmStrike + half * strikeStep;

    const filtered = records.data.filter((d) => d.expiryDate === chosenNseExp && d.strikePrice >= minK && d.strikePrice <= maxK);
    filtered.sort((a, b) => a.strikePrice - b.strikePrice);

    const mapNseLeg = (src, st, ot) => {
      if (!src) return null;
      const ltp = Number(src.lastPrice);
      const ltpChg = Number(src.change);
      const ltpChgPct = Number(src.pChange);
      const prevClose = Number.isFinite(ltp) && Number.isFinite(ltpChg) ? Number((ltp - ltpChg).toFixed(2)) : null;
      const oi = Number(src.openInterest) ? Number(src.openInterest) * (INDEX_META[sym]?.lotSize || 1) : 0;
      const oiChg = Number(src.changeinOpenInterest) ? Number(src.changeinOpenInterest) * (INDEX_META[sym]?.lotSize || 1) : 0;
      const oiChgPct = Number.isFinite(Number(src.pchangeinOpenInterest)) ? Number(Number(src.pchangeinOpenInterest).toFixed(1)) : null;
      const vol = Number(src.totalTradedVolume) ? Number(src.totalTradedVolume) * (INDEX_META[sym]?.lotSize || 1) : 0;
      return {
        tradingSymbol: `${sym}${shortExp}${st}${ot}`,
        symbolToken: null,
        strike: st,
        optionType: ot,
        ltp: Number.isFinite(ltp) && ltp > 0 ? ltp : null,
        ltpChg: Number.isFinite(ltpChg) ? Number(ltpChg.toFixed(2)) : null,
        ltpChgPct: Number.isFinite(ltpChgPct) ? Number(ltpChgPct.toFixed(1)) : null,
        prevClose,
        bid: Number(src.bidprice) || null,
        bidSize: Number(src.bidQty) || null,
        ask: Number(src.askPrice) || null,
        askSize: Number(src.askQty) || null,
        oi,
        oiChg,
        oiChgPct,
        volume: vol,
        iv: Number(src.impliedVolatility) > 0 ? Number(Number(src.impliedVolatility).toFixed(2)) : null,
        delta: null, gamma: null, theta: null, vega: null
      };
    };

    const rows = filtered.map((d) => ({
      strike: Number(d.strikePrice),
      ce: mapNseLeg(d.CE, Number(d.strikePrice), 'CE'),
      pe: mapNseLeg(d.PE, Number(d.strikePrice), 'PE')
    }));

    const payload = {
      ok: true,
      status: 200,
      source: 'LIVE (NSE India Option Chain)',
      symbol: sym,
      expiry: usedExpCode,
      availableExpiries: expiryDates.slice(0, 6).map(nseToExpiryCode),
      spot,
      atmStrike,
      rows,
      timestamp: Date.now()
    };
    NSE_OC_CACHE.set(cacheKey, { ts: Date.now(), payload });
    return payload;
  } catch (err) {
    return { ok: false, status: 502, error: `NSE Option Chain fetch error: ${err.message}` };
  }
}


/* ---------- 2-Way Telegram Bot Webhook Engine (v4.7.1 — Zero Overhead on Cron/Live Ticks!) ---------- */
async function handleTelegramWebhook(env, update) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, reason: 'TELEGRAM_BOT_TOKEN not set' };
  const cloudCfg = await kvGet(env, 'cloud_auto_config', { enabled: true, tradingInstruments: ['NIFTY', 'SENSEX'], executionMode: 'PAPER', riskCfg: {} });
  const allowedChat = String(cloudCfg?.notif?.telegramChatId || env?.TELEGRAM_CHAT_ID || '').trim();

  const loadAllModeTrades = async () => {
    const modeNow = String(cloudCfg.executionMode || 'PAPER').toUpperCase();
    if (!env?.DB) return { modeNow, all: [], open: [], closed: [], todayNet: 0, overallNet: 0, tradesToday: 0, equity: 200000 };
    const rows = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC LIMIT 500').all();
    const all = (rows.results || []).map((r) => wSanitizeTradeObj(JSON.parse(r.payload_json)).trade)
      .filter((t) => String(t.executionMode || 'PAPER').toUpperCase() === modeNow);
    const todayKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const open = all.filter((t) => t.status === 'OPEN' || t.status === 'REVERSAL_PENDING');
    const closed = all.filter((t) => t.status === 'CLOSED');
    let todayNet = 0, overallNet = 0, tradesToday = 0;
    for (const t of all) {
      const oD = t.timestamps?.openedAt ? new Date(t.timestamps.openedAt + 19800000).toISOString().slice(0, 10) : '';
      const cD = t.timestamps?.closedAt ? new Date(t.timestamps.closedAt + 19800000).toISOString().slice(0, 10) : '';
      if (oD === todayKey && !t.isHeroZero) tradesToday++;
      if (t.status === 'CLOSED') {
        const nVal = Number(t.netPnL ?? t.realizedPnL ?? 0) || 0;
        overallNet += nVal;
        if (cD === todayKey) todayNet += nVal;
      }
    }
    const startCap = Number(cloudCfg.riskCfg?.availableCapital) || 200000;
    return { modeNow, all, open, closed, todayNet, overallNet, tradesToday, startCap, equity: startCap + overallNet };
  };

  const getLiveLtpForTrade = async (t) => {
    const upTok = await getUpstoxToken(env);
    if (upTok && t.symbolToken) {
      const b = await fetchUpstoxBatchLtp(env, [t.symbolToken]).catch(() => null);
      const val = b?.[t.symbolToken]?.ltp;
      if (Number.isFinite(val) && val > 0) return val;
    }
    return Number(t.lastMarkedPrice || t.originalEntry || 0);
  };

  const executePendingSignalFromTg = async (sigId, chatId) => {
    const pending = await kvGet(env, sigId === 'LATEST' ? 'latest_pending_sig' : `pending_sig_${sigId}`, null);
    if (!pending) return { ok: false, msg: 'Signal expired or not found.' };
    if (Date.now() - (pending.savedAt || 0) > 15 * 60 * 1000) return { ok: false, msg: 'Signal older than 15m — blocked for safety.' };

    const snap = await loadAllModeTrades();
    if (snap.open.some((t) => t.latestSignalId === pending.signalId)) return { ok: false, msg: 'Trade already open for this signal.' };
    const maxO = cloudCfg.riskCfg?.maxOpenPositions || 3, maxD = cloudCfg.riskCfg?.maxDailyTrades || 15;
    if (!pending.isHeroZero && snap.open.length >= maxO) return { ok: false, msg: `Max open positions (${snap.open.length}/${maxO}) reached.` };
    if (!pending.isHeroZero && snap.tradesToday >= maxD) return { ok: false, msg: `Max daily trades (${snap.tradesToday}/${maxD}) reached.` };

    const sym = String(pending.symbol || 'NIFTY').toUpperCase();
    const meta = INDEX_META[sym] || { lotSize: 65, strikeStep: 50 };
    let liveOptPx = Number(pending.optEntry) || 100;
    const upTok = await getUpstoxToken(env);
    if (upTok && pending.symbolToken) {
      const b = await fetchUpstoxBatchLtp(env, [pending.symbolToken]).catch(() => null);
      if (Number.isFinite(b?.[pending.symbolToken]?.ltp) && b[pending.symbolToken].ltp > 0) liveOptPx = b[pending.symbolToken].ltp;
    }
    const optSL = Number.isFinite(Number(pending.optSL)) && Number(pending.optSL) > 0 ? Number(pending.optSL) : Number(Math.max(1, liveOptPx * 0.8).toFixed(2));
    const optRisk = Math.max(4, liveOptPx - optSL);
    const lots = pending.isHeroZero
      ? Math.max(1, Math.min(2, Math.floor((Number(cloudCfg.heroZero?.maxRiskINR) || 2500) / Math.max(100, liveOptPx * meta.lotSize)) || 1))
      : (cloudCfg.riskCfg?.quantityMode === 'FIXED'
          ? Math.max(1, Math.floor(Number(cloudCfg.riskCfg?.globalFixedLots) || 1))
          : Math.max(1, Math.floor(((cloudCfg.riskCfg?.availableCapital || 200000) * ((cloudCfg.riskCfg?.maxRiskPerTradePct || 1.5) / 100)) / (optRisk * meta.lotSize))));
    const qty = lots * meta.lotSize, now = Date.now();
    const newT = {
      tradeId: `TRD_TG_${now}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      strategyId: pending.strategyId || 'SUPERTREND_PRO_V2',
      signalTier: pending.tier || 'NORMAL', signalStrength: pending.strength || '', signalSetup: pending.setup || '',
      entryTimeframe: pending.entryTimeframe || '', isHeroZero: Boolean(pending.isHeroZero), isExpiryTrade: Boolean(pending.isExpiryTrade),
      exitRule: pending.isHeroZero ? 'HERO_ZERO' : (cloudCfg.exitRule || 'PARTIAL_T1_TRAIL'),
      executionMode: snap.modeNow, structureType: 'SINGLE_OPT',
      instrument: pending.tradingSymbol || `${sym}_${pending.refStrike}${pending.optionType}`,
      symbolToken: pending.symbolToken || null, expiry: pending.expiry || null,
      underlying: sym, underlyingDirection: pending.direction, underlyingEntryRef: pending.spotEntry,
      strike: pending.refStrike, optionType: pending.optionType, direction: 'LONG',
      originalEntry: liveOptPx, averagePrice: liveOptPx, executedQuantity: qty, remainingQuantity: qty,
      lots, lotSize: meta.lotSize, quantityMode: cloudCfg.riskCfg?.quantityMode || 'RISK_BASED',
      initialSL: optSL, currentSL: optSL,
      targets: { t1: pending.optT1 || Number((liveOptPx + optRisk).toFixed(2)), t2: pending.optT2 || Number((liveOptPx + optRisk * 2).toFixed(2)), t3: pending.optT3 || Number((liveOptPx + optRisk * 3).toFixed(2)) },
      achievedMilestones: { t1: false, t2: false, t3: false }, latestSignalId: pending.signalId,
      orderIds: [`TG_1TAP_${now}`],
      executions: [{ orderId: `TG_1TAP_${now}`, side: 'BUY', qty, price: liveOptPx, time: now, tag: 'TG_EXECUTE_NOW' }],
      status: 'OPEN', exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0,
      lastMarkedPrice: liveOptPx, peakOptPrice: liveOptPx,
      greeks: { delta: pending.delta ?? (pending.direction === 'LONG' ? 0.55 : -0.55), gamma: pending.gamma ?? 0.0004, theta: pending.theta ?? -12, iv: pending.iv ?? 14 },
      spotTracking: { spotEntry: pending.spotEntry, initialSpotSL: pending.spotSL, currentSpotSL: pending.spotSL, spotTargets: { t1: pending.spotT1, t2: pending.spotT2, t3: pending.spotT3 }, lastSpot: pending.spotEntry },
      timestamps: { openedAt: now, updatedAt: now, closedAt: null }
    };
    await env.DB.prepare('INSERT OR IGNORE INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(newT.tradeId, newT.strategyId, newT.instrument, newT.direction, newT.status, JSON.stringify(newT), now).run();
    const entMsg = wBuildCloudTradeMsg({ kind: 'ENTRY', trade: newT, price: liveOptPx, activeCount: snap.open.length + 1, maxOpen: maxO, tradesToday: snap.tradesToday + 1, maxDailyTrades: maxD, mode: snap.modeNow });
    await sendTelegram(env, chatId, entMsg.telegramHtml, { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${newT.tradeId}` }, { text: '🛡️ SL → Cost', callback_data: `slbe:${newT.tradeId}` }]] });
    return { ok: true, trade: newT, msg: `Executed @ ₹${liveOptPx.toFixed(2)}` };
  };

  if (update?.callback_query) {
    const cq = update.callback_query, chatId = String(cq.message?.chat?.id || '').trim(), msgId = cq.message?.message_id, data = String(cq.data || '');
    if (allowedChat && chatId !== allowedChat) { await answerTelegramCallback(env, cq.id, 'Unauthorized chat.', true); return { ok: false, error: 'Unauthorized' }; }
    const [action, targetId] = data.split(':');
    if (action === 'skip') {
      await answerTelegramCallback(env, cq.id, 'Signal skipped.');
      await editTelegramReplyMarkup(env, chatId, msgId, { inline_keyboard: [[{ text: '⏭️ Skipped', callback_data: 'noop:0' }]] });
      return { ok: true, action: 'SKIPPED' };
    }
    if (action === 'exec') {
      const res = await executePendingSignalFromTg(targetId, chatId);
      await answerTelegramCallback(env, cq.id, res.msg, !res.ok);
      if (res.ok) await editTelegramReplyMarkup(env, chatId, msgId, { inline_keyboard: [[{ text: `✅ ${res.msg}`, callback_data: 'noop:0' }]] });
      return res;
    }
    if (action === 'book' || action === 'book50' || action === 'slbe') {
      if (!env?.DB) { await answerTelegramCallback(env, cq.id, 'D1 not bound.', true); return { ok: false }; }
      const row = await env.DB.prepare('SELECT payload_json FROM trades WHERE trade_id = ?').bind(targetId).first();
      if (!row?.payload_json) { await answerTelegramCallback(env, cq.id, 'Trade not found.', true); return { ok: false }; }
      const t = wSanitizeTradeObj(JSON.parse(row.payload_json)).trade;
      if (t.status === 'CLOSED') {
        await answerTelegramCallback(env, cq.id, `Already closed @ ₹${Number(t.exitPrice || t.lastMarkedPrice || 0).toFixed(2)}`);
        await editTelegramReplyMarkup(env, chatId, msgId, { inline_keyboard: [[{ text: '✅ Already Closed', callback_data: 'noop:0' }]] });
        return { ok: true, alreadyClosed: true };
      }
      if (action === 'slbe') {
        t.currentSL = Math.max(Number(t.currentSL || 0), Number(t.originalEntry || 0));
        if (t.spotTracking) {
          const isL = (t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction)) === 'LONG';
          t.spotTracking.currentSpotSL = isL ? Math.max(t.spotTracking.currentSpotSL, t.spotTracking.spotEntry) : Math.min(t.spotTracking.currentSpotSL, t.spotTracking.spotEntry);
        }
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        await env.DB.prepare('UPDATE trades SET payload_json = ?, updated_at = ? WHERE trade_id = ?').bind(JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
        await answerTelegramCallback(env, cq.id, `🛡️ SL moved to Cost (${t.spotTracking ? t.spotTracking.currentSpotSL : t.currentSL})`);
        return { ok: true, action: 'SL_TO_BE' };
      }
      const livePx = await getLiveLtpForTrade(t), snap = await loadAllModeTrades(), lotStp = Math.max(1, Number(t.lotSize) || 65), curLots = Math.round((t.remainingQuantity || 0) / lotStp);
      if (action === 'book50' && curLots >= 2) {
        const bQty = Math.floor(curLots / 2) * lotStp;
        const pGross = Number(((livePx - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * bQty).toFixed(2));
        t.realizedPnL = Number(((t.realizedPnL || 0) + pGross).toFixed(2));
        t.remainingQuantity = Math.max(0, t.remainingQuantity - bQty);
        t.currentSL = Math.max(Number(t.currentSL || 0), Number(t.originalEntry || 0));
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        await env.DB.prepare('UPDATE trades SET payload_json = ?, updated_at = ? WHERE trade_id = ?').bind(JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
        await answerTelegramCallback(env, cq.id, `Booked 50% (${bQty} qty) @ ₹${livePx.toFixed(2)} (${wFmtRsSigned(pGross)})`);
        const pMsg = wBuildCloudTradeMsg({ kind: 'T1_PARTIAL', trade: t, price: livePx, bookedQty: bQty, bookedPnl: pGross, todayNet: snap.todayNet + pGross, overallEquity: snap.equity + pGross, mode: snap.modeNow });
        await sendTelegram(env, chatId, pMsg.telegramHtml, { inline_keyboard: [[{ text: '💰 Book Remaining Now', callback_data: `book:${t.tradeId}` }]] });
        return { ok: true, action: 'BOOK50' };
      }
      const remQty = Number(t.remainingQuantity || 0);
      const gross = Number(((livePx - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * remQty).toFixed(2));
      const isBse = (t.underlying || '').toUpperCase() === 'SENSEX';
      const exR = isBse ? (cloudCfg.riskCfg?.bseOptExchTxnPct ?? 0.000355) : (cloudCfg.riskCfg?.nseOptExchTxnPct ?? 0.0003503);
      const fBrok = (cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * 2;
      const sttA = (livePx * remQty) * (cloudCfg.riskCfg?.sttAndTaxesPct ?? 0.0015);
      const exA = ((t.originalEntry + livePx) * remQty) * exR;
      const chg = Number((fBrok + sttA + exA + (fBrok + exA) * 0.18).toFixed(2));
      t.status = 'CLOSED'; t.exitPrice = livePx; t.exitReason = 'TG_BOOK_NOW';
      t.realizedPnL = Number(((t.realizedPnL || 0) + gross).toFixed(2));
      t.charges = Number(((t.charges || 0) + chg).toFixed(2));
      t.netPnL = Number((t.realizedPnL - t.charges).toFixed(2));
      t.remainingQuantity = 0; t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
      await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?')
        .bind('CLOSED', JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
      await answerTelegramCallback(env, cq.id, `✅ Booked @ ₹${livePx.toFixed(2)} (${wFmtRsSigned(t.netPnL)})`);
      await editTelegramReplyMarkup(env, chatId, msgId, { inline_keyboard: [[{ text: `✅ Booked @ ₹${livePx.toFixed(2)} (${wFmtRsSigned(t.netPnL)})`, callback_data: 'noop:0' }]] });
      const bMsg = wBuildCloudTradeMsg({ kind: 'CLOSED', trade: t, price: livePx, reason: 'TG_BOOK_NOW', todayNet: snap.todayNet + t.netPnL, overallEquity: snap.equity + t.netPnL, mode: snap.modeNow });
      await sendTelegram(env, chatId, bMsg.telegramHtml);
      return { ok: true, action: 'BOOKED' };
    }
    await answerTelegramCallback(env, cq.id, 'Done');
    return { ok: true };
  }

  const msg = update?.message;
  if (!msg?.text) return { ok: true, ignored: true };
  const chatId = String(msg.chat?.id || '').trim();
  if (allowedChat && chatId !== allowedChat) return { ok: false, error: 'Unauthorized chat' };

  const [cmdRaw, arg1] = String(msg.text || '').trim().split(/\s+/);
  const cmd = cmdRaw.toLowerCase().split('@')[0];

  if (cmd === '/pnl') {
    const snap = await loadAllModeTrades();
    let openMtm = 0;
    for (const t of snap.open) {
      const ltp = await getLiveLtpForTrade(t);
      openMtm += (ltp - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * (t.remainingQuantity || 0);
    }
    const todayTotal = snap.todayNet + openMtm, eqLive = snap.equity + openMtm;
    await sendTelegram(env, chatId, [
      `${todayTotal >= 0 ? '🟢' : '🔴'} <b>TODAY NET: ${wFmtRsSigned(todayTotal)}</b> (MTM ${wFmtRsSigned(openMtm)})`,
      `💼 <b>OVERALL NET: ${wFmtRsSigned(snap.overallNet + openMtm)} · EQUITY: ₹${Math.round(eqLive).toLocaleString('en-IN')}</b>`,
      `────────────────────`,
      `Open: <code>${snap.open.length}/${cloudCfg.riskCfg?.maxOpenPositions || 3}</code> · Today: <code>${snap.tradesToday}/${cloudCfg.riskCfg?.maxDailyTrades || 15}</code> · Mode: <code>${snap.modeNow}</code>`,
      `Auto-Trade: <code>${cloudCfg.enabled === false ? 'PAUSED' : 'ON'}</code>`
    ].join('\n'));
    return { ok: true, cmd };
  }
  if (cmd === '/open') {
    const snap = await loadAllModeTrades();
    if (!snap.open.length) { await sendTelegram(env, chatId, `📋 <b>No Open Positions</b> (${snap.modeNow}) · Today Net: <code>${wFmtRsSigned(snap.todayNet)}</code>`); return { ok: true, cmd }; }
    for (const t of snap.open.slice(0, 5)) {
      const ltp = await getLiveLtpForTrade(t);
      const upnl = (ltp - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * (t.remainingQuantity || 0);
      await sendTelegram(env, chatId, [
        `${upnl >= 0 ? '🟢' : '🔴'} <b>${t.instrument} · ${wFmtRsSigned(upnl)}</b>`,
        `<b>${wFmtStrength(t.signalTier || 'NORMAL', t.signalStrength || '')}</b> · <code>${wFmtStratShort(t.strategyId)}</code> · Qty <code>${t.remainingQuantity}</code>`,
        `Avg <code>₹${Number(t.originalEntry).toFixed(2)}</code> → LTP <code>₹${ltp.toFixed(2)}</code> · SL <code>${t.spotTracking ? t.spotTracking.currentSpotSL : t.currentSL}</code>`
      ].join('\n'), { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${t.tradeId}` }, { text: '🛡️ SL → Cost', callback_data: `slbe:${t.tradeId}` }]] });
    }
    return { ok: true, cmd };
  }
  if (cmd === '/pause' || cmd === '/resume') {
    cloudCfg.enabled = (cmd === '/resume'); cloudCfg.updatedAt = Date.now();
    await kvSet(env, 'cloud_auto_config', cloudCfg);
    await sendTelegram(env, chatId, cmd === '/pause' ? `⏸️ <b>AUTO-TRADING PAUSED</b> (Cloud entries halted; SL monitoring continues).` : `▶️ <b>AUTO-TRADING RESUMED</b> (Cloud 24×7 active).`);
    return { ok: true, cmd };
  }
  if (cmd === '/exitall') {
    const snap = await loadAllModeTrades();
    if (!snap.open.length) { await sendTelegram(env, chatId, `✅ No open positions to exit.`); return { ok: true, cmd }; }
    let totPnl = 0;
    for (const t of snap.open) {
      const ltp = await getLiveLtpForTrade(t);
      const gross = Number(((ltp - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * (t.remainingQuantity || 0)).toFixed(2));
      t.status = 'CLOSED'; t.exitPrice = ltp; t.exitReason = 'TG_EXITALL';
      t.realizedPnL = Number(((t.realizedPnL || 0) + gross).toFixed(2)); t.netPnL = t.realizedPnL;
      t.remainingQuantity = 0; t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
      totPnl += t.netPnL;
      await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?').bind('CLOSED', JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
    }
    await sendTelegram(env, chatId, `🛑 <b>EMERGENCY EXIT ALL COMPLETE</b>\nClosed <code>${snap.open.length}</code> trade(s) · Net: <code>${wFmtRsSigned(totPnl)}</code>`);
    return { ok: true, cmd };
  }
  if (cmd === '/chart') {
    const sym = String(arg1 || cloudCfg.tradingInstruments?.[0] || 'NIFTY').toUpperCase();
    const dateKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const istMins = new Date(Date.now() + 19800000).getUTCHours() * 60 + new Date(Date.now() + 19800000).getUTCMinutes();
    await sendCloudTradeListCharts(env, { ...cloudCfg, tradingInstruments: [INDEX_META[sym] ? sym : 'NIFTY'], notif: { ...(cloudCfg.notif || {}), telegramChatId: chatId } }, { phase: istMins >= 915 ? 'POST' : 'PRE', dateKey, force: true });
    return { ok: true, cmd };
  }
  if (cmd === '/strat') {
    const parts = String(msg.text || '').trim().split(/\s+/);
    const sym = String(parts[1] || cloudCfg.tradingInstruments?.[0] || 'NIFTY').toUpperCase();
    const stratF = String(parts[2] || cloudCfg.notif?.postStrategyChartFilter || 'ALL').toUpperCase();
    const dateKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    await sendCloudStrategyCharts(env, { ...cloudCfg, tradingInstruments: [INDEX_META[sym] ? sym : 'NIFTY'], notif: { ...(cloudCfg.notif || {}), telegramChatId: chatId } }, { dateKey, strategyFilter: stratF, force: true });
    return { ok: true, cmd };
  }
  if (cmd === '/exec') {
    const res = await executePendingSignalFromTg('LATEST', chatId);
    if (!res.ok) await sendTelegram(env, chatId, `⚠️ <b>Execute Blocked:</b> ${res.msg}`);
    return res;
  }
  await sendTelegram(env, chatId, [
    `🤖 <b>SUPERTREND PRO BOT COMMANDS (v4.7.1)</b>`,
    `/pnl — Today + Overall Net P&amp;L &amp; Equity`,
    `/open — Live Open Positions (with Book Now buttons)`,
    `/pause · /resume — Pause or Resume Auto-Trading`,
    `/exitall — Emergency Exit All Open Positions`,
    `/chart NIFTY — Send 75-Candle Levels Chart PNG`,
    `/strat NIFTY ALL — Send Strategy SL/TP Boxes Chart PNG`,
    `/exec — Execute Latest Pending Signal`
  ].join('\n'));
  return { ok: true, cmd: '/help' };
}

export default {
  async fetch(request, env) {
    const cors = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
      'Access-Control-Max-Age': '86400'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const u = new URL(request.url);

    // Health check
    if (u.pathname === '/api/health') {
      const upstoxTok = await getUpstoxToken(env);
      const cloudStatus = await kvGet(env, 'cloud_auto_status', null);
      return new Response(JSON.stringify({
        ok: true,
        version: '4.7.1',
        d1Bound: Boolean(env?.DB),
        durableObjectBound: Boolean(env?.TRADE_COORDINATOR),
        telegramConfigured: Boolean(env?.TELEGRAM_BOT_TOKEN),
        emailConfigured: Boolean(env?.RESEND_API_KEY),
        webPushConfigured: Boolean(env?.VAPID_PUBLIC_KEY && env?.VAPID_PRIVATE_KEY),
        brokerConfigured: Boolean(getSahiToken(env)),
        upstoxConfigured: Boolean(upstoxTok),
        sahiConfigured: Boolean(getSahiToken(env)),
        sahiStaticIpGatewayConfigured: Boolean(env?.SAHI_EXECUTION_GATEWAY_URL),
        sahiStaticIpVerified: env?.SAHI_STATIC_IP_VERIFIED === 'true',
        cloudLastRunAt: cloudStatus?.ranAt || null,
        cloudEngineReady: Boolean(env?.DB),
        timestamp: Date.now()
      }), { status: 200, headers: cors });
    }

    // Zero-Preflight Ultra-Fast Read-Only Upstox V3 Batch LTP (350ms edge cache, no custom headers needed!)
    if (u.pathname === '/api/upstox/quotes' && request.method === 'GET') {
      const tStart = Date.now();
      const keys = (u.searchParams.get('keys') || 'NSE_INDEX|Nifty 50,BSE_INDEX|SENSEX').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 100);
      const cacheKey = keys.join(',');
      const force = u.searchParams.get('force') === '1';
      if (!force) {
        const hit = UPSTOX_QUOTE_CACHE.get(cacheKey);
        if (hit && (Date.now() - hit.ts) < 350) {
          return new Response(JSON.stringify({ ...hit.payload, cached: true, workerLatencyMs: Date.now() - tStart }), { status: 200, headers: cors });
        }
      }
      const quotes = await fetchUpstoxBatchLtp(env, keys);
      if (!quotes) return new Response(JSON.stringify({ ok: false, error: 'Upstox batch LTP unavailable or token not configured.' }), { status: 503, headers: cors });
      const payload = { ok: true, source: 'LIVE (Upstox Free API)', quotes, workerLatencyMs: Date.now() - tStart, timestamp: Date.now() };
      UPSTOX_QUOTE_CACHE.set(cacheKey, { ts: Date.now(), payload });
      return new Response(JSON.stringify(payload), { status: 200, headers: cors });
    }

    // Ultra-Fast Scoped Batch Quotes (1-call Upstox V3 if configured, else cached parallel Yahoo with 2.2s timeout)
    if (u.pathname === '/api/quotes' && request.method === 'GET') {
      const tStart = Date.now();
      const rawSyms = (u.searchParams.get('symbols') || '^NSEI,^BSESN')
        .split(',').map((s) => s.trim()).filter(Boolean).slice(0, 15);
      const force = u.searchParams.get('manual') === '1';
      const cacheKey = rawSyms.join(',');
      if (!force) {
        const cached = QUOTE_CACHE.get(cacheKey);
        if (cached && (Date.now() - cached.ts) < 600) {
          return new Response(JSON.stringify({ ...cached.payload, cached: true, workerLatencyMs: Date.now() - tStart }), { status: 200, headers: cors });
        }
      }

      // Fast Path 1: Single GET via Upstox Free API V3 Batch LTP if token is configured
      const quotes = {};
      const upstoxTok = await getUpstoxToken(env);
      if (upstoxTok) {
        const keyToYahoo = new Map(), keysToFetch = [];
        for (const ySym of rawSyms) {
          const ikey = YAHOO_TO_UPSTOX[ySym];
          if (ikey) { keysToFetch.push(ikey); keyToYahoo.set(ikey, ySym); }
        }
        if (keysToFetch.length > 0) {
          try {
            const byKey = await fetchUpstoxBatchLtp(env, keysToFetch);
            if (byKey) {
              for (const [ikey, q] of Object.entries(byKey)) {
                const ySym = keyToYahoo.get(ikey);
                if (!ySym) continue;
                quotes[ySym] = { yahoo: ySym, ltp: q.ltp, prevClose: q.prevClose, change: q.change, changePct: q.changePct, volume: q.volume, marketTime: q.marketTime };
              }
            }
          } catch (_) {}
        }
      }

      // Fast Path 2: Parallel Yahoo fallback ONLY for symbols not already filled by Upstox
      const toFetchYahoo = rawSyms.filter((s) => !quotes[s]);
      if (toFetchYahoo.length) {
        const settled = await Promise.allSettled(toFetchYahoo.map((s) => fetchYahooFastQuote(s, force)));
        settled.forEach((res, idx) => { if (res.status === 'fulfilled') quotes[toFetchYahoo[idx]] = res.value; });
      }

      const srcLabel = (toFetchYahoo.length === 0 && Object.keys(quotes).length > 0)
        ? 'WORKER (Upstox 1-Shot)'
        : 'WORKER (Fast Scoped)';
      const payload = {
        ok: true,
        source: srcLabel,
        quotes,
        symbolCount: Object.keys(quotes).length,
        workerLatencyMs: Date.now() - tStart,
        timestamp: Date.now()
      };
      QUOTE_CACHE.set(cacheKey, { ts: Date.now(), payload });
      return new Response(JSON.stringify(payload), { status: 200, headers: cors });
    }

    // Public latest alert read for Service Worker push wake-up
    if (u.pathname === '/api/cloud/latest-alert' && request.method === 'GET') {
      const latest = await kvGet(env, 'latest_push_alert', { title: 'Supertrend Pro Alert', body: 'Open app to view latest trading update.' });
      return new Response(JSON.stringify({ ok: true, alert: latest }), { status: 200, headers: cors });
    }

    // 2-Way Telegram Bot Webhook (Public endpoint authenticated strictly via authorized TELEGRAM_CHAT_ID)
    if (u.pathname === '/api/telegram/webhook' && request.method === 'POST') {
      const update = await request.json().catch(() => null);
      const out = await handleTelegramWebhook(env, update).catch((e) => ({ ok: false, error: e.message }));
      return new Response(JSON.stringify(out), { status: 200, headers: cors });
    }

    // VAPID Public Key for PWA Push Subscription
    if (u.pathname === '/api/push/vapid-public' && request.method === 'GET') {
      return new Response(JSON.stringify({ ok: Boolean(env?.VAPID_PUBLIC_KEY), publicKey: env?.VAPID_PUBLIC_KEY || null }), { status: 200, headers: cors });
    }

    if (u.pathname.startsWith('/api/')) {
      if (!checkAuth(request, env)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized (invalid X-API-Key)' }), { status: 401, headers: cors });
      }
    }

    // Save Browser Push Subscription for Closed-App VAPID Push
    if (u.pathname === '/api/push/subscribe' && request.method === 'POST') {
      const sub = await request.json().catch(() => null);
      if (!sub?.endpoint) return new Response(JSON.stringify({ ok: false, error: 'Invalid push subscription' }), { status: 400, headers: cors });
      await kvSet(env, 'web_push_subscription', sub);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: cors });
    }

    // Cloud 24x7 Background Engine Config, Status & Manual Run-Now
    if (u.pathname === '/api/cloud/config' && request.method === 'POST') {
      const cfg = await request.json().catch(() => ({}));
      const saved = await kvSet(env, 'cloud_auto_config', { ...cfg, updatedAt: Date.now() });
      return new Response(JSON.stringify({ ok: saved, d1Bound: Boolean(env?.DB) }), { status: saved ? 200 : 503, headers: cors });
    }

    if (u.pathname === '/api/cloud/status' && request.method === 'GET') {
      const status = await kvGet(env, 'cloud_auto_status', null);
      const config = await kvGet(env, 'cloud_auto_config', null);
      return new Response(JSON.stringify({ ok: true, d1Bound: Boolean(env?.DB), status, config }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/cloud/run-now' && request.method === 'POST') {
      const report = await runCloudBackgroundEngine(env, { manualTrigger: true });
      return new Response(JSON.stringify({ ok: true, report }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/cloud/send-levels-charts' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const phase = String(body.phase || u.searchParams.get('phase') || 'PRE').toUpperCase() === 'POST' ? 'POST' : 'PRE';
      const cloudCfg = await kvGet(env, 'cloud_auto_config', { tradingInstruments: ['NIFTY', 'SENSEX'], notif: { telegramEnabled: true } });
      if (body.chatId) cloudCfg.notif = { ...(cloudCfg.notif || {}), telegramChatId: body.chatId };
      if (Array.isArray(body.symbols) && body.symbols.length) cloudCfg.tradingInstruments = body.symbols;
      const dateKey = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      const results = await sendCloudTradeListCharts(env, cloudCfg, { phase, dateKey, force: true });
      const okCount = results.filter((r) => r.ok).length;
      return new Response(JSON.stringify({ ok: okCount > 0, phase, sent: okCount, total: results.length, results }), { status: okCount > 0 ? 200 : 502, headers: cors });
    }

    // Upstox Free API (1-Year Analytics Token / Access Token): Save Token, Status, Quotes V3, Candles V3, Option Chain V2
    if (u.pathname === '/api/upstox/token' && request.method === 'POST') {
      const { token, clear } = await request.json().catch(() => ({}));
      if (clear) {
        runtimeUpstoxToken = null;
        await kvSet(env, 'upstox_token_store', null);
        return new Response(JSON.stringify({ ok: true, state: 'DISCONNECTED', message: 'Saved Upstox token cleared.' }), { status: 200, headers: cors });
      }
      const cleanTok = String(token || '').trim();
      if (!cleanTok || cleanTok.length < 20) {
        return new Response(JSON.stringify({ ok: false, error: 'Paste a valid Upstox Analytics Token or Access Token.' }), { status: 400, headers: cors });
      }
      try {
        const testRes = await fetch(`${UPSTOX_BASE}/v3/market-quote/ltp?instrument_key=${encodeURIComponent('NSE_INDEX|Nifty 50')}`, { headers: upstoxHeaders(cleanTok) });
        const td = await testRes.json().catch(() => ({}));
        if (!testRes.ok || td.status !== 'success') {
          return new Response(JSON.stringify({ ok: false, state: 'AUTH_EXPIRED', error: td?.errors?.[0]?.message || td?.message || `Upstox rejected token (HTTP ${testRes.status})` }), { status: 401, headers: cors });
        }
        const entry = { token: cleanTok, savedAt: Date.now(), expiresAt: Date.now() + 365 * 86400000 };
        runtimeUpstoxToken = entry;
        await kvSet(env, 'upstox_token_store', entry);
        const firstVal = Object.values(td.data || {})[0];
        return new Response(JSON.stringify({ ok: true, state: 'CONNECTED', niftyLtp: firstVal?.last_price ?? null, message: 'Upstox Free API token verified & saved in Worker D1.' }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/upstox/status') {
      const token = await getUpstoxToken(env);
      if (!token) return new Response(JSON.stringify({ ok: false, state: 'DISCONNECTED', error: 'Upstox token not configured.' }), { status: 200, headers: cors });
      try {
        const r = await fetch(`${UPSTOX_BASE}/v3/market-quote/ltp?instrument_key=${encodeURIComponent('NSE_INDEX|Nifty 50')}`, { headers: upstoxHeaders(token) });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401 || r.status === 403) return new Response(JSON.stringify({ ok: false, state: 'AUTH_EXPIRED', error: d?.errors?.[0]?.message || 'Upstox token expired or invalid.' }), { status: 200, headers: cors });
        const ok = Boolean(r.ok && d.status === 'success');
        const firstVal = Object.values(d.data || {})[0];
        return new Response(JSON.stringify({ ok, state: ok ? 'CONNECTED' : 'ERROR', niftyLtp: firstVal?.last_price ?? null, error: ok ? null : (d?.errors?.[0]?.message || `HTTP ${r.status}`) }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, state: 'ERROR', error: err.message }), { status: 200, headers: cors });
      }
    }



    if (u.pathname === '/api/upstox/ws-authorize' && request.method === 'GET') {
      const tok = await getUpstoxToken(env);
      if (!tok) return new Response(JSON.stringify({ ok: false, error: 'Upstox token not configured in Worker.' }), { status: 503, headers: cors });
      try {
        const r = await fetch(`${UPSTOX_BASE}/v3/feed/market-data-feed/authorize`, { method: 'GET', headers: upstoxHeaders(tok) });
        const d = await r.json().catch(() => ({}));
        const uri = d?.data?.authorized_redirect_uri || d?.data?.authorizedRedirectUri || '';
        if (!r.ok || d?.status !== 'success' || !uri) {
          return new Response(JSON.stringify({ ok: false, error: d?.errors?.[0]?.message || d?.message || `Upstox WS Authorize HTTP ${r.status}` }), { status: r.status || 502, headers: cors });
        }
        return new Response(JSON.stringify({ ok: true, authorizedRedirectUri: uri, timestamp: Date.now() }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/upstox/depth' && request.method === 'GET') {
      const tok = await getUpstoxToken(env);
      const ikey = (u.searchParams.get('instrument_key') || '').trim();
      if (!tok) return new Response(JSON.stringify({ ok: false, error: 'Upstox token not configured.' }), { status: 503, headers: cors });
      if (!ikey) return new Response(JSON.stringify({ ok: false, error: 'Missing instrument_key.' }), { status: 400, headers: cors });
      try {
        let r = await fetch(`${UPSTOX_BASE}/v3/market-quote/quotes?instrument_key=${encodeURIComponent(ikey)}`, { headers: upstoxHeaders(tok) });
        if (!r.ok) {
          r = await fetch(`${UPSTOX_BASE}/v2/market-quote/quotes?instrument_key=${encodeURIComponent(ikey)}`, { headers: upstoxHeaders(tok) });
        }
        const d = await r.json().catch(() => ({}));
        const firstVal = Object.values(d?.data || {})[0];
        if (!r.ok || d?.status !== 'success' || !firstVal) {
          return new Response(JSON.stringify({ ok: false, error: d?.errors?.[0]?.message || `Depth HTTP ${r.status}` }), { status: 200, headers: cors });
        }
        const buys = Array.isArray(firstVal.depth?.buy) ? firstVal.depth.buy : [];
        const sells = Array.isArray(firstVal.depth?.sell) ? firstVal.depth.sell : [];
        const levels = [];
        for (let i = 0; i < 5; i++) {
          levels.push({
            bidP: Number(buys[i]?.price) || 0,
            bidQ: Number(buys[i]?.quantity) || 0,
            askP: Number(sells[i]?.price) || 0,
            askQ: Number(sells[i]?.quantity) || 0
          });
        }
        return new Response(JSON.stringify({
          ok: true,
          ltp: Number(firstVal.last_price) || 0,
          atp: Number(firstVal.average_price) || 0,
          oi: Number(firstVal.oi) || 0,
          tbq: Number(firstVal.total_buy_quantity) || 0,
          tsq: Number(firstVal.total_sell_quantity) || 0,
          ctsVwap: Number(firstVal.cts_vwap || firstVal.ctsVwap) || null,
          levels,
          timestamp: Date.now()
        }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/upstox/global-brief' && request.method === 'GET') {
      const force = u.searchParams.get('force') === '1';
      const out = await fetchUpstoxGlobalBrief(env, force);
      return new Response(JSON.stringify(out), { status: out.ok ? 200 : 503, headers: cors });
    }

    if (u.pathname === '/api/upstox/expired/expiries' && request.method === 'GET') {
      const tok = await getUpstoxToken(env);
      const ikey = (u.searchParams.get('instrument_key') || 'NSE_INDEX|Nifty 50').trim();
      if (!tok) return new Response(JSON.stringify({ ok: false, error: 'Upstox token not configured.' }), { status: 503, headers: cors });
      try {
        const r = await fetch(`${UPSTOX_BASE}/v2/expired-instruments/expiries?instrument_key=${encodeURIComponent(ikey)}`, { headers: upstoxHeaders(tok) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d?.status !== 'success') {
          return new Response(JSON.stringify({ ok: false, error: d?.errors?.[0]?.message || `Expired Expiries HTTP ${r.status} (Requires Upstox Plus plan)` }), { status: 200, headers: cors });
        }
        const expiries = (Array.isArray(d.data) ? d.data : []).sort().reverse();
        return new Response(JSON.stringify({ ok: true, expiries }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/upstox/expired/contracts' && request.method === 'GET') {
      const tok = await getUpstoxToken(env);
      const ikey = (u.searchParams.get('instrument_key') || 'NSE_INDEX|Nifty 50').trim();
      const expDate = (u.searchParams.get('expiry_date') || '').trim();
      if (!tok) return new Response(JSON.stringify({ ok: false, error: 'Upstox token not configured.' }), { status: 503, headers: cors });
      if (!expDate) return new Response(JSON.stringify({ ok: false, error: 'Missing expiry_date (YYYY-MM-DD).' }), { status: 400, headers: cors });
      try {
        const r = await fetch(`${UPSTOX_BASE}/v2/expired-instruments/option/contract?instrument_key=${encodeURIComponent(ikey)}&expiry_date=${encodeURIComponent(expDate)}`, { headers: upstoxHeaders(tok) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d?.status !== 'success') {
          return new Response(JSON.stringify({ ok: false, error: d?.errors?.[0]?.message || `Expired Contracts HTTP ${r.status}` }), { status: 200, headers: cors });
        }
        return new Response(JSON.stringify({ ok: true, contracts: Array.isArray(d.data) ? d.data : [] }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/upstox/expired/candles' && request.method === 'GET') {
      const tok = await getUpstoxToken(env);
      const expKey = (u.searchParams.get('expired_key') || '').trim();
      const interval = (u.searchParams.get('interval') || '1minute').trim();
      const toDate = (u.searchParams.get('to') || '').trim();
      const fromDate = (u.searchParams.get('from') || '').trim();
      if (!tok) return new Response(JSON.stringify({ ok: false, error: 'Upstox token not configured.' }), { status: 503, headers: cors });
      if (!expKey || !toDate || !fromDate) return new Response(JSON.stringify({ ok: false, error: 'Missing expired_key / from / to.' }), { status: 400, headers: cors });
      try {
        const r = await fetch(`${UPSTOX_BASE}/v2/expired-instruments/historical-candle/${encodeURIComponent(expKey)}/${encodeURIComponent(interval)}/${encodeURIComponent(toDate)}/${encodeURIComponent(fromDate)}`, { headers: upstoxHeaders(tok) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d?.status !== 'success' || !Array.isArray(d?.data?.candles)) {
          return new Response(JSON.stringify({ ok: false, error: d?.errors?.[0]?.message || `Expired Candles HTTP ${r.status}` }), { status: 200, headers: cors });
        }
        const bars = d.data.candles
          .map((row) => ({ time: Date.parse(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]) || 0, oi: Number(row[6]) || 0 }))
          .filter((b) => Number.isFinite(b.time) && Number.isFinite(b.close))
          .sort((a, b) => a.time - b.time);
        return new Response(JSON.stringify({ ok: true, bars }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/upstox/candles' && request.method === 'GET') {
      const out = await fetchUpstoxCandlesV3(env, {
        instrumentKey: u.searchParams.get('instrument_key') || '',
        interval: u.searchParams.get('interval') || '5m',
        days: u.searchParams.get('days') ? Number(u.searchParams.get('days')) : null,
        fromDateOverride: u.searchParams.get('from') || '',
        toDateOverride: u.searchParams.get('to') || '',
        intradayOnly: u.searchParams.get('intraday_only') === '1'
      });
      return new Response(JSON.stringify(out), { status: out.status || 200, headers: cors });
    }

    if (u.pathname === '/api/upstox/expiries' && request.method === 'GET') {
      const out = await fetchUpstoxLiveExpiries(env, (u.searchParams.get('symbol') || 'NIFTY').toUpperCase());
      return new Response(JSON.stringify(out), { status: out.status || 200, headers: cors });
    }

    if (u.pathname === '/api/upstox/futures-keys' && request.method === 'GET') {
      const force = u.searchParams.get('refresh') === '1';
      const out = await resolveUpstoxNearFuturesMap(env, force);
      return new Response(JSON.stringify({ ok: true, ...out }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/upstox/futures-candles' && request.method === 'GET') {
      const sym = (u.searchParams.get('symbol') || 'NIFTY').toUpperCase();
      const interval = u.searchParams.get('interval') || '5m';
      const days = u.searchParams.get('days') ? Number(u.searchParams.get('days')) : 25;
      const from = u.searchParams.get('from') || '';
      const to = u.searchParams.get('to') || '';

      // Tier 1: Real Near-Month Index Futures Candles via Upstox V3
      const fmap = await resolveUpstoxNearFuturesMap(env, false, sym);
      const futContract = fmap?.contracts?.[sym] || null;
      if (futContract?.instrumentKey) {
        const res = await fetchUpstoxCandlesV3(env, { instrumentKey: futContract.instrumentKey, interval, days, fromDateOverride: from, toDateOverride: to });
        if (res.ok && res.bars?.length) {
          return new Response(JSON.stringify({
            ...res,
            proxyType: 'FUTURES',
            proxySymbol: futContract.tradingSymbol,
            proxyExpiry: futContract.expiryDate,
            proxyInstrumentKey: futContract.instrumentKey
          }), { status: 200, headers: cors });
        }
      }

      // Tier 2: Real NSE Liquid Index ETF Volume Proxy via Upstox V3 (e.g. NIFTYBEES / BANKBEES)
      const etf = ETF_VOLUME_PROXY_UPSTOX[sym];
      if (etf?.key) {
        const res = await fetchUpstoxCandlesV3(env, { instrumentKey: etf.key, interval, days, fromDateOverride: from, toDateOverride: to });
        if (res.ok && res.bars?.length) {
          return new Response(JSON.stringify({
            ...res,
            proxyType: 'ETF_PROXY',
            proxySymbol: etf.symbol,
            proxyInstrumentKey: etf.key
          }), { status: 200, headers: cors });
        }
      }
      return new Response(JSON.stringify({ ok: false, error: `No Upstox Futures or ETF volume proxy available for ${sym}.` }), { status: 503, headers: cors });
    }


    if (u.pathname === '/api/upstox/option-chain' && request.method === 'GET') {
      const out = await buildUpstoxOptionChain(env, {
        symbol: (u.searchParams.get('symbol') || 'NIFTY').toUpperCase(),
        expiry: (u.searchParams.get('expiry') || '').toUpperCase(),
        expiryDateIso: u.searchParams.get('expiry_date') || '',
        spotHint: Number(u.searchParams.get('spot') || 0),
        strikeStep: Number(u.searchParams.get('step') || 50),
        strikesEachSide: Number(u.searchParams.get('strikes') || 10)
      });
      return new Response(JSON.stringify(out), { status: out.status || 200, headers: cors });
    }

    if (u.pathname === '/api/nse/option-chain' && request.method === 'GET') {
      const out = await buildNseOptionChain((u.searchParams.get('symbol') || 'NIFTY').toUpperCase(), {
        expiry: (u.searchParams.get('expiry') || '').toUpperCase(),
        strikeStep: Number(u.searchParams.get('step') || 50),
        strikesEachSide: Number(u.searchParams.get('strikes') || 10)
      });
      return new Response(JSON.stringify(out), { status: out.status || 200, headers: cors });
    }

    if (u.pathname === '/api/notify' && request.method === 'POST') {
      return new Response(JSON.stringify(await dispatchNotifications(env, await request.json())), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/telegram/set-webhook' && request.method === 'POST') {
      const token = env?.TELEGRAM_BOT_TOKEN;
      if (!token) return new Response(JSON.stringify({ ok: false, error: 'TELEGRAM_BOT_TOKEN secret missing in Worker.' }), { status: 503, headers: cors });
      const webhookUrl = `${u.origin}/api/telegram/webhook`;
      const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: webhookUrl, allowed_updates: ['message', 'callback_query'] })
      });
      const d = await r.json().catch(() => ({}));
      return new Response(JSON.stringify({ ok: Boolean(r.ok && d.ok), webhookUrl, description: d.description || null }), { status: r.ok ? 200 : 502, headers: cors });
    }

    if (u.pathname === '/api/telegram/send-photo' && request.method === 'POST') {
      try {
        const ct = request.headers.get('content-type') || '';
        let photoBlob = null, caption = '', chatId = '', filename = 'levels.png';
        if (ct.includes('multipart/form-data')) {
          const form = await request.formData();
          photoBlob = form.get('photo');
          caption = String(form.get('caption') || '');
          chatId = String(form.get('chatId') || '');
          filename = photoBlob?.name || 'levels.png';
        } else {
          const body = await request.json().catch(() => ({}));
          caption = String(body.caption || '');
          chatId = String(body.chatId || '');
          filename = String(body.filename || 'levels.png');
          const b64 = String(body.pngBase64 || '').replace(/^data:image\/\w+;base64,/, '');
          if (b64) {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
            photoBlob = new Blob([bytes], { type: 'image/png' });
          }
        }
        if (!photoBlob) return new Response(JSON.stringify({ ok: false, error: 'Missing photo PNG payload.' }), { status: 400, headers: cors });
        const out = await sendTelegramPhoto(env, chatId, photoBlob, caption, filename);
        return new Response(JSON.stringify(out), { status: out.ok ? 200 : (out.status || 502), headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 500, headers: cors });
      }
    }

    if (u.pathname === '/api/backup' && request.method === 'GET') {
      if (!env?.DB) return new Response(JSON.stringify({ error: 'D1 DB not bound' }), { status: 503, headers: cors });
      const trades = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC').all();
      const errors = await env.DB.prepare('SELECT * FROM error_logs ORDER BY created_at DESC LIMIT 50').all();
      return new Response(JSON.stringify({
        exportedAt: new Date().toISOString(),
        trades: (trades.results || []).map((r) => JSON.parse(r.payload_json)),
        recentErrors: errors.results || []
      }), { status: 200, headers: cors });
    }

    // Mode-separated, Timestamp-Guarded D1 Trades endpoints (Browser NEVER overwrites newer Cloud Cron exits!)
    if (u.pathname === '/api/trades' && request.method === 'GET') {
      if (!env?.DB) return new Response(JSON.stringify({ trades: [], d1Bound: false, warning: 'D1 DB not bound' }), { status: 200, headers: cors });
      const modeFilter = (u.searchParams.get('mode') || '').toUpperCase();
      const rows = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC LIMIT 300').all();
      let trades = (rows.results || []).map((r) => wSanitizeTradeObj(JSON.parse(r.payload_json)).trade);
      if (modeFilter === 'PAPER' || modeFilter === 'LIVE') {
        trades = trades.filter((t) => (t.executionMode || 'PAPER').toUpperCase() === modeFilter);
      }
      return new Response(JSON.stringify({ trades, d1Bound: true }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/trades/sync' && request.method === 'POST') {
      if (!env?.DB) return new Response(JSON.stringify({ ok: false, d1Bound: false, error: 'D1 DB not bound' }), { status: 503, headers: cors });
      const { trades = [], mode = null } = await request.json();
      const stmt = env.DB.prepare(
        'INSERT INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(trade_id) DO UPDATE SET status=excluded.status, payload_json=excluded.payload_json, updated_at=excluded.updated_at ' +
        'WHERE excluded.updated_at >= trades.updated_at'
      );
      const batch = trades.map((t) => {
        const enriched = mode && !t.executionMode ? { ...t, executionMode: mode } : t;
        return stmt.bind(enriched.tradeId, enriched.strategyId, enriched.instrument, enriched.direction, enriched.status, JSON.stringify(enriched), enriched.timestamps?.updatedAt || Date.now());
      });
      if (batch.length) await env.DB.batch(batch);
      return new Response(JSON.stringify({ ok: true, synced: batch.length }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/trades/clear' && (request.method === 'POST' || request.method === 'DELETE')) {
      if (!env?.DB) return new Response(JSON.stringify({ ok: true, d1Bound: false, cleared: 0 }), { status: 200, headers: cors });
      const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
      const mode = String(body.mode || u.searchParams.get('mode') || '').toUpperCase();
      if (mode !== 'PAPER' && mode !== 'LIVE') return new Response(JSON.stringify({ ok: false, error: 'Specify mode=PAPER or mode=LIVE.' }), { status: 400, headers: cors });
      const rows = await env.DB.prepare('SELECT trade_id, payload_json FROM trades').all();
      const toDelete = (rows.results || []).filter((r) => {
        try { return (JSON.parse(r.payload_json).executionMode || 'PAPER').toUpperCase() === mode; } catch (_) { return false; }
      }).map((r) => r.trade_id);
      if (toDelete.length) {
        const delStmt = env.DB.prepare('DELETE FROM trades WHERE trade_id = ?');
        await env.DB.batch(toDelete.map((id) => delStmt.bind(id)));
      }
      return new Response(JSON.stringify({ ok: true, mode, cleared: toDelete.length }), { status: 200, headers: cors });
    }

    // Sahi Broker Gateway
    if (u.pathname === '/api/broker/status') {
      const hasToken = Boolean(getSahiToken(env));
      const gwConfigured = Boolean(env?.SAHI_EXECUTION_GATEWAY_URL);
      const ipVerified = env?.SAHI_STATIC_IP_VERIFIED === 'true';
      if (!hasToken) return new Response(JSON.stringify({ ok: false, state: 'DISCONNECTED', staticIpVerified: ipVerified, gatewayConfigured: gwConfigured, error: 'SAHI_ACCESS_TOKEN not configured.' }), { status: 200, headers: cors });
      const probe = await callSahiRead(env, '/profile');
      return new Response(JSON.stringify({ ok: probe.ok, state: probe.ok ? 'CONNECTED' : (probe.authExpired ? 'AUTH_EXPIRED' : 'ERROR'), staticIpVerified: ipVerified, gatewayConfigured: gwConfigured, profile: probe.ok ? probe.data : null, error: probe.ok ? null : probe.error }), { status: 200, headers: cors });
    }
    if (u.pathname === '/api/broker/positions' && request.method === 'GET') {
      const r = await callSahiRead(env, '/positions');
      return new Response(JSON.stringify(r.ok ? { ok: true, positions: r.data?.positions || r.data || [] } : { ok: false, error: r.error }), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/orders' && request.method === 'GET') {
      const r = await callSahiRead(env, '/orders');
      return new Response(JSON.stringify(r.ok ? { ok: true, orders: r.data?.orders || r.data || [] } : { ok: false, error: r.error }), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/trades' && request.method === 'GET') {
      const r = await callSahiRead(env, '/trades');
      return new Response(JSON.stringify(r.ok ? { ok: true, trades: r.data?.trades || r.data || [] } : { ok: false, error: r.error }), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/funds' && request.method === 'GET') {
      const r = await callSahiRead(env, '/funds');
      return new Response(JSON.stringify(r.ok ? { ok: true, funds: r.data } : { ok: false, error: r.error }), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/order-status' && request.method === 'GET') {
      const oid = u.searchParams.get('orderId') || '';
      const r = await callSahiRead(env, `/orders/${encodeURIComponent(oid)}`);
      return new Response(JSON.stringify(r.ok ? { ok: true, order: r.data } : { ok: false, error: r.error }), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/order' && request.method === 'POST') {
      const body = await request.json();
      const sahiPayload = {
        exchange_segment: body.exchange || 'NFO', symbol: body.symbol, transaction_type: body.side,
        quantity: Math.floor(Number(body.quantity) || 0), order_type: body.orderType || 'LIMIT',
        product: body.product || 'INTRADAY', validity: 'DAY',
        price: Math.round((Number(body.referencePrice) || 0) * 100), tag: body.orderTag || 'ST_PRO'
      };
      const r = await callSahiStaticIpGateway(env, '/sahi/v1/orders', sahiPayload);
      return new Response(JSON.stringify(r), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/modify' && request.method === 'POST') {
      const r = await callSahiStaticIpGateway(env, '/sahi/v1/orders/modify', await request.json());
      return new Response(JSON.stringify(r), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/cancel' && request.method === 'POST') {
      const r = await callSahiStaticIpGateway(env, '/sahi/v1/orders/cancel', await request.json());
      return new Response(JSON.stringify(r), { status: r.status || 200, headers: cors });
    }
    if (u.pathname === '/api/broker/cancel-all' && request.method === 'POST') {
      const r = await callSahiStaticIpGateway(env, '/sahi/v1/orders/cancel-all', {});
      return new Response(JSON.stringify(r), { status: r.status || 200, headers: cors });
    }

    // Yahoo OHLC proxy
    const symbol = u.searchParams.get('symbol') || '^NSEI';
    const fast = u.searchParams.get('fast') === '1';
    const range = fast ? '1d' : (u.searchParams.get('range') || '5d');
    const interval = fast ? '1m' : (u.searchParams.get('interval') || '5m');
    const p1 = u.searchParams.get('period1'), p2 = u.searchParams.get('period2');
    try {
      const timeQs = (p1 && p2) ? `period1=${encodeURIComponent(p1)}&period2=${encodeURIComponent(p2)}` : `range=${encodeURIComponent(range)}`;
      const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${timeQs}&interval=${encodeURIComponent(interval)}`;
      const res = await fetch(upstream, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      return new Response(await res.text(), { status: res.status, headers: cors });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), { status: 502, headers: cors });
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      // Align 2.6s past the minute boundary so Upstox V3 has 100% finalized the just-closed 1m/5m candle!
      const secNow = new Date().getUTCSeconds();
      if (secNow < 3) {
        await new Promise((r) => setTimeout(r, 2600));
      }
      const rep = await runCloudBackgroundEngine(env, { manualTrigger: false });
      // If market is open and ANY trade is active, run lightweight 5-second SL/T1/T2/T3 watchdog until :54s!
      if (rep?.marketOpen && (rep.monitoredOpenTrades > 0 || (rep.actions || []).some((a) => a.includes('Auto-Entry') || a.includes('Spread') || a.includes('Hero-Zero')))) {
        const cfg = await kvGet(env, 'cloud_auto_config', { autoMonitorTrades: true });
        const wd = await runCloudFastOpenWatchdog(env, cfg, { maxTicks: 8, intervalMs: 5000 }).catch(() => ({ ticks: 0, exits: 0 }));
        if (wd.ticks > 0) {
          rep.watchdogTicks = wd.ticks;
          rep.watchdogExits = wd.exits;
          await kvSet(env, 'cloud_auto_status', rep).catch(() => {});
        }
      }
      return rep;
    })());
  }
};
