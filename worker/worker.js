// Cloudflare Worker (Production v3.6.3):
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
  SENSEX:     { yahoo: '^BSESN',               exchange: 'BSE', fnoExch: 'BFO', lotSize: 20,  strikeStep: 100 },
  MIDCPNIFTY: { yahoo: 'NIFTY_MID_SELECT.NS',  exchange: 'NSE', fnoExch: 'NFO', lotSize: 120, strikeStep: 25 }
};


const INDIAN_MARKET_HOLIDAYS = {
  '2026-01-26': 'Republic Day', '2026-03-03': 'Holi', '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti', '2026-04-03': 'Good Friday', '2026-04-14': 'Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day', '2026-05-28': 'Bakri Id', '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi', '2026-10-02': 'Gandhi Jayanti', '2026-10-20': 'Dussehra',
  '2026-11-10': 'Diwali-Balipratipada', '2026-11-24': 'Guru Nanak Jayanti', '2026-12-25': 'Christmas',
  '2027-01-26': 'Republic Day', '2027-03-06': 'Mahashivratri', '2027-03-22': 'Holi',
  '2027-03-26': 'Good Friday', '2027-04-14': 'Ambedkar Jayanti', '2027-04-15': 'Shri Ram Navami',
  '2027-04-19': 'Mahavir Jayanti', '2027-05-01': 'Maharashtra Day', '2027-05-18': 'Bakri Id',
  '2027-06-16': 'Muharram', '2027-08-15': 'Independence Day', '2027-09-04': 'Ganesh Chaturthi',
  '2027-10-02': 'Gandhi Jayanti', '2027-10-10': 'Dussehra', '2027-10-29': 'Diwali-Balipratipada',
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

function upstoxHeaders(token) {
  return { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' };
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

async function sendTelegram(env, chatId, text) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  const targetChat = String(chatId || env?.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !targetChat) return { ok: false, reason: 'Telegram TELEGRAM_BOT_TOKEN secret or Chat ID not configured.' };
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: targetChat, text, parse_mode: 'HTML', disable_web_page_preview: true })
  });
  const d = await res.json().catch(() => ({}));
  return { ok: Boolean(res.ok && d.ok), status: res.status, error: d.description || null, messageId: d.result?.message_id || null };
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
  const { eventId, type, title, body, telegramHtml = '', telegram, email, ntfyTopic, includeWebPush = true } = payload;
  if (env?.DB && eventId) {
    const exists = await env.DB.prepare('SELECT event_id FROM notifications_sent WHERE event_id = ?').bind(eventId).first();
    if (exists) return { ok: true, duplicate: true };
  }

  // Save latest alert in D1 so SW background push wakes up and displays the exact message!
  await kvSet(env, 'latest_push_alert', { eventId, type, title, body, timestamp: Date.now() });

  const msg = telegramHtml ? telegramHtml : `<b>${title}</b>\n${body}`;
  const results = { ok: true, telegram: null, email: null, ntfy: null, webPush: null };
  const channels = [];

  if (telegram) {
    results.telegram = await sendTelegram(env, telegram.chatId, msg);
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
    await env.DB.prepare('INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)')
      .bind(eventId, type || 'EVENT', channels.join(',') || 'NONE', Date.now()).run();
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
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i] ?? 0;
    if ([o, h, l, c].some((x) => x == null || !Number.isFinite(x))) continue;
    bars.push({ time: ts[i] * 1000, open: o, high: h, low: l, close: c, volume: Number.isFinite(v) ? v : 0, confirmed: i < ts.length - 1 });
  }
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

async function fetchUpstoxCandlesV3(env, { instrumentKey, interval = '5m', days = null, fromDateOverride = '', toDateOverride = '' }) {
  const token = await getUpstoxToken(env);
  if (!token) return { ok: false, status: 503, error: 'Upstox token not configured. Add your free Analytics Token in Settings -> 2. Upstox Free API.' };
  if (!instrumentKey) return { ok: false, status: 400, error: 'Missing instrument_key.' };

  const iv = String(interval || '5m').toLowerCase();
  let unit = 'minutes', step = 5, defDays = 25, chunkDays = 27, includeIntraday = true;
  if (iv === '1m') { unit = 'minutes'; step = 1; defDays = 7; chunkDays = 25; }
  else if (iv === '5m') { unit = 'minutes'; step = 5; defDays = 25; chunkDays = 27; }
  else if (iv === '15m') { unit = 'minutes'; step = 15; defDays = 60; chunkDays = 27; }
  else if (iv === '60m' || iv === '1h') { unit = 'hours'; step = 1; defDays = 180; chunkDays = 84; }
  else if (iv === '1d' || iv === 'day') { unit = 'days'; step = 1; defDays = 500; chunkDays = 360; includeIntraday = false; }

  const istNow = new Date(Date.now() + 19800000);
  const toUtc = toDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(toDateOverride)
    ? new Date(`${toDateOverride}T00:00:00Z`)
    : new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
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

  const encKey = encodeURIComponent(instrumentKey);
  const hdrs = upstoxHeaders(token);
  const allRaw = [];
  let lastErr = '';

  for (let b = 0; b < chunks.length; b += 5) {
    const batch = chunks.slice(b, b + 5);
    const settled = await Promise.all(batch.map(async (ch) => {
      try {
        const r = await fetch(`${UPSTOX_BASE}/v3/historical-candle/${encKey}/${unit}/${step}/${ch.to}/${ch.from}`, { headers: hdrs });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d?.status === 'success' && Array.isArray(d?.data?.candles)) return { ok: true, candles: d.data.candles };
        return { ok: false, error: d?.errors?.[0]?.message || d?.message || `HTTP ${r.status}` };
      } catch (e) { return { ok: false, error: e.message }; }
    }));
    for (const item of settled) {
      if (item.ok) allRaw.push(...item.candles);
      else if (item.error) lastErr = item.error;
    }
  }

  if (includeIntraday && !toDateOverride) {
    try {
      const ir = await fetch(`${UPSTOX_BASE}/v3/historical-candle/intraday/${encKey}/${unit}/${step}`, { headers: hdrs });
      const id = await ir.json().catch(() => ({}));
      if (ir.ok && id?.status === 'success' && Array.isArray(id?.data?.candles)) allRaw.push(...id.data.candles);
    } catch (_) {}
  }

  if (!allRaw.length) return { ok: false, status: 502, error: lastErr || 'No Upstox V3 candles returned.' };

  const byTs = new Map();
  for (const row of allRaw) {
    const ts = Date.parse(row[0]);
    if (!Number.isFinite(ts)) continue;
    byTs.set(ts, { time: ts, date: new Date(ts + 19800000).toISOString().slice(0, 10), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]) || 0, oi: Number(row[6]) || 0 });
  }
  const bars = Array.from(byTs.values()).sort((a, b) => a.time - b.time).map((b, idx, arr) => ({ ...b, confirmed: idx < arr.length - 1 }));
  return { ok: true, status: 200, source: 'LIVE (Upstox Free API V3)', bars, chunksFetched: chunks.length, ltp: bars[bars.length - 1]?.close ?? null, timestamp: Date.now() };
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

  // Query current_month first; if today is expiry or empty, automatically check next_month!
  for (const expFilter of ['current_month', 'next_month']) {
    try {
      const qs = new URLSearchParams({
        query: sym,
        exchanges: meta.exchange,
        segments: 'FO',
        instrument_types: 'FUT',
        expiry: expFilter,
        page_number: '1',
        records: '20'
      });
      const r = await fetch(`${UPSTOX_BASE}/v2/instruments/search?${qs.toString()}`, { headers: hdrs });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d?.status !== 'success' || !Array.isArray(d?.data) || !d.data.length) continue;

      const matches = d.data
        .filter((item) => {
          const itype = String(item.instrument_type || '').toUpperCase();
          const und = String(item.underlying_symbol || '').toUpperCase();
          const seg = String(item.segment || '').toUpperCase();
          const expIso = String(item.expiry || '').slice(0, 10);
          return itype === 'FUT' && und === meta.underlying && seg === meta.segment && (!expIso || expIso >= todayIso);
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
          discoveredVia: `UPSTOX_SEARCH_${expFilter.toUpperCase()}`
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
    const saved = await kvGet(env, 'upstox_futures_keys', null);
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
    await kvSet(env, 'upstox_futures_keys', entry);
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
  const r = await fetch(`${UPSTOX_BASE}/v2/option/contract?instrument_key=${encodeURIComponent(instKey)}`, { headers: upstoxHeaders(token) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d?.status !== 'success' || !Array.isArray(d?.data)) return { ok: false, status: r.status || 502, error: d?.errors?.[0]?.message || `Upstox expiries HTTP ${r.status}` };
  const isoSet = new Set();
  for (const item of d.data) { if (item?.expiry && /^\d{4}-\d{2}-\d{2}$/.test(item.expiry)) isoSet.add(item.expiry); }
  const payload = { ok: true, status: 200, symbol: sym, expiries: Array.from(isoSet).sort().slice(0, 8).map((iso) => ({ isoDate: iso, expiryCode: isoToExpiryCode(iso) })), timestamp: Date.now() };
  UPSTOX_EXPIRY_CACHE.set(sym, { ts: Date.now(), payload });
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

  // Evaluate only the latest CLOSED bar (index n - 2)
  const i = n - 2;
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
  const buyL = setupL && htfBull && trendBullOk && scoreL >= (cfg.minScore - 1);
  const buyS = setupS && htfBear && trendBearOk && scoreS >= (cfg.minScore - 1);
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

  return {
    id: `${symbol}_${b.time}_${isL ? 'LONG' : 'SHORT'}_${setup.slice(0, 3)}`,
    strategyId: 'SUPERTREND_PRO_V2',
    instrument: symbol,
    direction: isL ? 'LONG' : 'SHORT',
    optionBias: optBias,
    tier: (isL ? scoreL : scoreS) >= (cfg.strongScore - 1) ? 'STRONG' : 'NORMAL',
    setup,
    timestamp: b.time,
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


  // 09:00–09:14 IST Pre-Market Briefing: Send Trade-List Clean Levels & 5m Intraday Playbook to Telegram (once daily!)
  const isPreMarketMorning = !holidayName && dow >= 1 && dow <= 5 && mins >= 540 && mins <= 554;
  if (isPreMarketMorning && cloudCfg?.notif?.telegramEnabled !== false) {
    const symsMorning = (Array.isArray(cloudCfg.tradingInstruments) && cloudCfg.tradingInstruments.length ? cloudCfg.tradingInstruments : ['NIFTY', 'SENSEX']).filter((s) => INDEX_META[s]);
    for (const sym of symsMorning) {
      const evId = `MORNING_LVL_${dateKey}_${sym}`;
      const already = await env.DB.prepare('SELECT event_id FROM notifications_sent WHERE event_id = ?').bind(evId).first();
      if (already) continue;
      try {
        const meta = INDEX_META[sym];
        const dRes = await fetchYahooBars(meta.yahoo, '1d', '1mo');
        const dbars = dRes?.bars || [];
        if (dbars.length < 2) continue;
        const prev = dbars[dbars.length - 1];
        const range = Math.max(10, prev.high - prev.low);
        const P = (prev.high + prev.low + prev.close) / 3;
        const lvls = [
          { id: 'L6', p: Math.round(P + range) },
          { id: 'L5', p: Math.round(prev.high) },
          { id: 'L4', p: Math.round(2 * P - prev.low) },
          { id: 'L3', p: Math.round(P) },
          { id: 'L2', p: Math.round(2 * P - prev.high) },
          { id: 'L1', p: Math.round(prev.low) }
        ].sort((a, b) => b.p - a.p);
        const cmp = prev.close;
        const r1 = lvls.filter((x) => x.p >= cmp).slice(-1)[0] || lvls[2];
        const r2 = lvls.filter((x) => x.p > r1.p).slice(-1)[0] || lvls[1];
        const s1 = lvls.find((x) => x.p < cmp) || lvls[3];
        const s2 = lvls.find((x) => x.p < s1.p) || lvls[4];
        const slBuf = Math.max(15, Math.round(range * 0.22));
        const tgHtml = [
          `📊 <b>${sym} · PRE-MARKET LEVELS &amp; 5m PLAYBOOK</b>`,
          `📅 <code>${dateKey}</code> · Prev Close <code>${cmp.toFixed(1)}</code> · Range <code>${Math.round(range)} pts</code>`,
          '',
          `<b>KEY LEVELS &amp; ZONES</b>`,
          ...lvls.map((x) => `${x.p >= cmp ? '🔴' : '🟢'} <b>${x.id}</b> <code>${x.p}</code>  <i>(Zone ${x.p - 12}–${x.p + 12})</i>`),
          '',
          `<b>5-MINUTE INTRADAY PLAYBOOK</b>`,
          `🔴 <b>SHORT · Resistance Rejection at ${r1.id}</b>`,
          `Bearish 5m wick/close at ${r1.p} → Entry <code>${r1.p}</code> · SL <code>${r1.p + slBuf}</code> · T1 <code>${s1.p}</code>`,
          `🟢 <b>LONG · Resistance Breakout above ${r1.id}</b>`,
          `Clean 5m body close above ${r1.p} → Entry <code>${r1.p}</code> · SL <code>${r1.p - slBuf}</code> · T1 <code>${r2.p}</code>`,
          `🟢 <b>LONG · Support Bounce at ${s1.id}</b>`,
          `Bullish 5m reversal candle at ${s1.p} → Entry <code>${s1.p}</code> · SL <code>${s1.p - slBuf}</code> · T1 <code>${r1.p}</code>`,
          `🔴 <b>SHORT · Support Breakdown below ${s1.id}</b>`,
          `Clean 5m body close below ${s1.p} → Entry <code>${s1.p}</code> · SL <code>${s1.p + slBuf}</code> · T1 <code>${s2.p}</code>`
        ].join('\n');
        await dispatchNotifications(env, {
          eventId: evId,
          type: 'MORNING_LEVELS',
          title: `${sym} Pre-Market Levels & 5m Playbook`,
          body: `Spot ${cmp.toFixed(1)} | R1 ${r1.p} | S1 ${s1.p}`,
          telegramHtml: tgHtml,
          telegram: { chatId: cloudCfg.notif?.telegramChatId || env.TELEGRAM_CHAT_ID || '' }
        });
        report.actions.push(`MORNING_LEVELS_SENT:${sym}`);
      } catch (_) {}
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
  const openRows = await env.DB.prepare("SELECT payload_json FROM trades WHERE status IN ('OPEN','REVERSAL_PENDING')").all();
  const openTrades = (openRows.results || []).map((r) => JSON.parse(r.payload_json));
  report.monitoredOpenTrades = openTrades.length;

  const spotCache = new Map();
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

      const isLong = (t.underlyingDirection || t.direction) === 'LONG';
      const st = t.spotTracking;
      const curSL = st ? st.currentSpotSL : t.currentSL;
      const tgts = st ? st.spotTargets : t.targets;
      const refEntry = st ? st.spotEntry : t.originalEntry;

      // Estimate Option Mark from Delta-Gamma if Spot-tracked option trade
      let optMark = spotLtp;
      if (st) {
        const dS = spotLtp - st.spotEntry;
        const delta = Number.isFinite(t.greeks?.delta) ? t.greeks.delta : (isLong ? 0.55 : -0.55);
        const gamma = Number.isFinite(t.greeks?.gamma) ? t.greeks.gamma : 0;
        optMark = Math.max(0.5, Number((t.originalEntry + delta * dS + 0.5 * gamma * dS * dS).toFixed(2)));
        st.lastSpot = spotLtp;
      }
      t.lastMarkedPrice = optMark;

      let changed = false;
      let alertEvent = null;

      const closeTradeCloud = (reason, exitPx) => {
        const gross = Number(((exitPx - t.originalEntry) * (t.direction === 'SHORT' ? -1 : 1) * t.remainingQuantity).toFixed(2));
        const brok = ((cloudCfg.riskCfg?.brokeragePerOrder ?? 20) * 2) + ((t.originalEntry + exitPx) * t.remainingQuantity * (cloudCfg.riskCfg?.sttAndTaxesPct ?? 0.0015));
        t.status = 'CLOSED';
        t.exitPrice = exitPx;
        t.exitReason = reason;
        t.realizedPnL = gross;
        t.charges = Number(brok.toFixed(2));
        t.netPnL = Number((gross - t.charges).toFixed(2));
        t.remainingQuantity = 0;
        t.timestamps = { ...(t.timestamps || {}), closedAt: Date.now(), updatedAt: Date.now() };
        changed = true;
      };

      if (isLong ? spotLtp <= curSL : spotLtp >= curSL) {
        const reason = t.achievedMilestones?.t1 ? 'CLOUD_TRAILING_SL' : 'CLOUD_SL_HIT';
        closeTradeCloud(reason, optMark);
        alertEvent = { type: 'SL_HIT', title: `SL Hit [Cloud]: ${t.instrument}`, body: `Spot ${spotLtp} hit SL ${curSL} · Exited @ ₹${optMark} | Net ₹${t.netPnL}` };
      } else if (isLong ? spotLtp >= tgts.t3 : spotLtp <= tgts.t3) {
        t.achievedMilestones = { t1: true, t2: true, t3: true };
        closeTradeCloud('CLOUD_T3_TARGET', optMark);
        alertEvent = { type: 'T3', title: `T3 Full Exit [Cloud]: ${t.instrument}`, body: `Spot ${spotLtp} hit T3 ${tgts.t3} · Exited @ ₹${optMark} | Net ₹${t.netPnL}` };
      } else if (mins >= 915 && dow >= 1 && dow <= 5) {
        closeTradeCloud('CLOUD_EOD_1515', optMark);
        alertEvent = { type: 'EXIT', title: `15:15 EOD Exit [Cloud]: ${t.instrument}`, body: `Intraday square-off @ ₹${optMark} | Net ₹${t.netPnL}` };
      } else if ((isLong ? spotLtp >= tgts.t2 : spotLtp <= tgts.t2) && !t.achievedMilestones?.t2) {
        t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true, t2: true };
        if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, tgts.t1) : Math.min(st.currentSpotSL, tgts.t1);
        t.currentSL = Math.max(t.currentSL, t.targets.t1);
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        changed = true;
        alertEvent = { type: 'T2', title: `T2 Hit [Cloud]: ${t.instrument}`, body: `Spot ${spotLtp} reached T2 · Spot SL trailed to T1 (${st ? st.currentSpotSL : t.currentSL})` };
      } else if ((isLong ? spotLtp >= tgts.t1 : spotLtp <= tgts.t1) && !t.achievedMilestones?.t1) {
        t.achievedMilestones = { ...(t.achievedMilestones || {}), t1: true };
        if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, refEntry) : Math.min(st.currentSpotSL, refEntry);
        t.currentSL = Math.max(t.currentSL, t.originalEntry);
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        changed = true;
        alertEvent = { type: 'T1', title: `T1 Hit [Cloud]: ${t.instrument}`, body: `Spot ${spotLtp} reached T1 · Spot SL trailed to Cost (${st ? st.currentSpotSL : t.currentSL})` };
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

  // 2. Evaluate Confirmed 5m Signals on Synced Index Spot Trading List & Auto-Execute in Background!
  const tradeList = (cloudCfg.tradingInstruments || ['NIFTY', 'SENSEX']).filter((s) => Boolean(INDEX_META[s])).slice(0, 5);
  const currentOpenCount = openTrades.filter((t) => t.status !== 'CLOSED').length;
  const maxOpen = cloudCfg.riskCfg?.maxOpenPositions || 3;

  if (cloudCfg.enabled !== false && tradeList.length) {
    for (const sym of tradeList) {
      try {
        const meta = INDEX_META[sym];
        const fetched = await fetchYahooBars(meta.yahoo, '5m', '5d');
        report.evaluatedSymbols.push(sym);
        const sig = wEvaluateLatestClosedSignal(sym, fetched.bars, cloudCfg.strategyCfg || {});
        if (!sig) continue;

        // Freshness check: within 20 min of candle close
        const closeMs = sig.timestamp + 5 * 60 * 1000;
        if (!manualTrigger && (Date.now() - closeMs) > 20 * 60 * 1000) continue;

        // Deduplicate signal across Cron runs via notifications_sent
        const sigEvtId = `CLD_SIG_${sig.id}`;
        const seen = await env.DB.prepare('SELECT event_id FROM notifications_sent WHERE event_id = ?').bind(sigEvtId).first();
        if (seen) continue;

        // Notify Signal immediately (even when phone screen is off / app closed!)
        await dispatchNotifications(env, {
          eventId: sigEvtId,
          type: sig.tier === 'STRONG' ? 'STRONG_SIGNAL' : 'NEW_SIGNAL',
          title: `[Cloud Signal] ${sig.tier} ${sig.direction} ${sym}`,
          body: `${sig.setup} @ ${sig.entry} | Spot SL ${sig.sl} | T1 ${sig.t1} | Strike ${sig.refStrike}${sig.optionBias}`,
          ...notifTarget
        });
        report.actions.push(`Signal ${sym} ${sig.direction} @ ${sig.entry}`);

        const spCfg = cloudCfg.spreadCfg || { singleOptEnabled: true, spreadEnabled: true, coExecMode: 'SMART_AUTO', spreadPreference: 'AUTO_BEST', creditTargetPct: 60, creditStopLossMult: 1.5, debitTargetPct: 75 };
        const singleOn = spCfg.singleOptEnabled !== false, spreadOn = Boolean(spCfg.spreadEnabled);
        const alreadyOpenSingle = openTrades.some((t) => t.status !== 'CLOSED' && (t.structureType || 'SINGLE_OPT') === 'SINGLE_OPT' && (t.underlying === sym || t.instrument === sym));
        const alreadyOpenSpread = openTrades.some((t) => t.status !== 'CLOSED' && t.structureType === 'SPREAD' && t.underlying === sym);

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

        if (cloudCfg.autoExecuteSignals && wantSpread && !alreadyOpenSpread && currentOpenCount < maxOpen && (cloudCfg.executionMode || 'PAPER') === 'PAPER') {
          const width = spCfg.fixedWidthBySymbol?.[sym] || (meta.strikeStep * 3);
          const isBull = sig.direction === 'LONG';
          const optType = preferCredit ? (isBull ? 'PE' : 'CE') : (isBull ? 'CE' : 'PE');
          const presetType = preferCredit ? (isBull ? 'BULL_PUT_CREDIT' : 'BEAR_CALL_CREDIT') : (isBull ? 'BULL_CALL_DEBIT' : 'BEAR_PUT_DEBIT');
          const sMain = sig.refStrike;
          const sHedge = preferCredit ? (isBull ? sMain - width : sMain + width) : (isBull ? sMain + width : sMain - width);
          const mainPrem = Math.max(45, Number((Math.max(20, sig.riskDistance) * 1.75).toFixed(2)));
          const hedgePrem = Math.max(12, Number((mainPrem * 0.42).toFixed(2)));
          const netCash = preferCredit ? Number((mainPrem - hedgePrem).toFixed(2)) : Number(-(mainPrem - hedgePrem).toFixed(2));
          const maxPUnit = preferCredit ? Math.abs(netCash) : Math.max(10, width - Math.abs(netCash));
          const maxLUnit = preferCredit ? Math.max(10, width - Math.abs(netCash)) : Math.abs(netCash);
          const lots = Math.max(1, Number(cloudCfg.riskCfg?.globalFixedLots) || 1);
          const qty = lots * meta.lotSize;
          const nowSp = Date.now();
          const legs = preferCredit
            ? [{ legIndex: 1, side: 'BUY', optionType: optType, role: 'HEDGE', strike: sHedge, tradingSymbol: `${sym}_${sHedge}${optType}`, entryPrice: hedgePrem, lastLtp: hedgePrem, delta: isBull ? -0.15 : 0.15, gamma: 0.0002, theta: -3.5 }, { legIndex: 2, side: 'SELL', optionType: optType, role: 'SHORT_INCOME', strike: sMain, tradingSymbol: `${sym}_${sMain}${optType}`, entryPrice: mainPrem, lastLtp: mainPrem, delta: isBull ? -0.40 : 0.40, gamma: 0.0004, theta: -8.5 }]
            : [{ legIndex: 1, side: 'BUY', optionType: optType, role: 'MAIN_BUY', strike: sMain, tradingSymbol: `${sym}_${sMain}${optType}`, entryPrice: mainPrem, lastLtp: mainPrem, delta: isBull ? 0.55 : -0.55, gamma: 0.0004, theta: -8.5 }, { legIndex: 2, side: 'SELL', optionType: optType, role: 'CAP_SELL', strike: sHedge, tradingSymbol: `${sym}_${sHedge}${optType}`, entryPrice: hedgePrem, lastLtp: hedgePrem, delta: isBull ? 0.25 : -0.25, gamma: 0.0002, theta: -4.2 }];
          const spLabel = `${sym} ${presetType.replace('_CREDIT', '').replace('_DEBIT', '').replace('_', ' ')} ${sMain}/${sHedge}${optType}`;
          const newSp = {
            tradeId: `SPD_CLD_${nowSp}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`, strategyId: `SPREAD_${presetType}`, executionMode: 'PAPER', structureType: 'SPREAD',
            instrument: spLabel, underlying: sym, underlyingDirection: sig.direction, underlyingEntryRef: sig.entry, direction: preferCredit ? 'CREDIT' : 'DEBIT',
            originalEntry: Math.abs(netCash), averagePrice: Math.abs(netCash), netCashPerUnit: netCash, executedQuantity: qty, remainingQuantity: qty, lots, lotSize: meta.lotSize,
            quantityMode: cloudCfg.riskCfg?.quantityMode || 'RISK_BASED', initialSL: sig.sl, currentSL: sig.sl, targets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 },
            achievedMilestones: { t1: false, t2: false, t3: false }, latestSignalId: sig.id, orderIds: [`CLD_SPD_BUY_${nowSp}`, `CLD_SPD_SELL_${nowSp}`], legs,
            spreadMeta: { presetType, name: presetType.replace(/_/g, ' '), spreadKind: preferCredit ? 'CREDIT' : 'DEBIT', bias: isBull ? 'BULLISH' : 'BEARISH', isCredit: preferCredit, maxProfitPerUnit: maxPUnit, maxLossPerUnit: maxLUnit, maxProfitTotal: Number((maxPUnit * qty).toFixed(2)), maxLossTotal: Number((maxLUnit * qty).toFixed(2)), exitRules: { creditTargetPct: spCfg.creditTargetPct || 60, creditStopLossMult: spCfg.creditStopLossMult || 1.5, debitTargetPct: spCfg.debitTargetPct || 75 } },
            greeks: { delta: preferCredit ? (isBull ? 0.25 : -0.25) : (isBull ? 0.30 : -0.30), theta: preferCredit ? 5.0 : -4.3, thetaPerDayINR: Number(((preferCredit ? 5.0 : -4.3) * meta.lotSize).toFixed(2)) },
            spotTracking: { spotEntry: sig.entry, initialSpotSL: sig.sl, currentSpotSL: sig.sl, spotTargets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 }, lastSpot: sig.entry },
            executions: legs.map((l) => ({ orderId: `CLD_SPD_${l.side}_${nowSp}`, side: l.side, qty, price: l.entryPrice, time: nowSp, tag: `CLOUD_SPREAD_${l.role}` })),
            status: 'OPEN', exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0, lastMarkedPrice: Math.abs(netCash), lastProfitPctOfMax: 0,
            timestamps: { openedAt: nowSp, updatedAt: nowSp, closedAt: null }
          };
          await env.DB.prepare('INSERT OR IGNORE INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(newSp.tradeId, newSp.strategyId, newSp.instrument, newSp.direction, newSp.status, JSON.stringify(newSp), nowSp).run();
          const tag = preferCredit ? 'CREDIT SPREAD' : 'DEBIT SPREAD';
          report.actions.push(`Cloud [${tag}]: ${spLabel}`);
          await dispatchNotifications(env, { eventId: `CLD_SP_ENT_${newSp.tradeId}`, type: 'ENTRY', title: `[${tag} · Cloud] ${spLabel}`, body: `Paper ${lots}L (${qty} qty) · BUY ${sHedge}${optType}@₹${hedgePrem} + SELL ${sMain}${optType}@₹${mainPrem} | Spot SL ${sig.sl}`, ...notifTarget });
        }

        if (cloudCfg.autoExecuteSignals && wantSingle && !alreadyOpenSingle && currentOpenCount < maxOpen && (cloudCfg.executionMode || 'PAPER') === 'PAPER') {
          const estDelta = sig.direction === 'LONG' ? 0.55 : -0.55;
          const estPrem = Math.max(45, Number((Math.max(20, sig.riskDistance) * 1.8).toFixed(2)));
          const optRisk = Math.max(5, Number((sig.riskDistance * 0.55).toFixed(2)));
          const optSL = Math.max(2, Number((estPrem - optRisk).toFixed(2)));
          const lots = cloudCfg.riskCfg?.quantityMode === 'FIXED'
            ? Math.max(1, Math.floor(Number(cloudCfg.riskCfg?.globalFixedLots) || 1))
            : Math.max(1, Math.floor(((cloudCfg.riskCfg?.availableCapital || 200000) * ((cloudCfg.riskCfg?.maxRiskPerTradePct || 1.5) / 100)) / (optRisk * meta.lotSize)));
          const qty = lots * meta.lotSize;
          const now = Date.now();
          const contractSym = `${sym}_${sig.refStrike}${sig.optionBias}`;
          const newTrade = {
            tradeId: `TRD_CLD_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
            strategyId: 'SUPERTREND_PRO_V2',
            executionMode: 'PAPER',
            structureType: 'SINGLE_OPT',
            instrument: contractSym,
            underlying: sym,
            underlyingDirection: sig.direction,
            underlyingEntryRef: sig.entry,
            strike: sig.refStrike,
            optionType: sig.optionBias,
            direction: 'LONG',
            originalEntry: estPrem,
            averagePrice: estPrem,
            executedQuantity: qty,
            remainingQuantity: qty,
            lots,
            quantityMode: cloudCfg.riskCfg?.quantityMode || 'RISK_BASED',
            initialSL: optSL,
            currentSL: optSL,
            targets: { t1: Number((estPrem + optRisk).toFixed(2)), t2: Number((estPrem + optRisk * 2).toFixed(2)), t3: Number((estPrem + optRisk * 3).toFixed(2)) },
            achievedMilestones: { t1: false, t2: false, t3: false },
            latestSignalId: sig.id,
            orderIds: [`CLOUD_PAPER_${now}`],
            executions: [{ orderId: `CLOUD_PAPER_${now}`, side: 'BUY', qty, price: estPrem, time: now, tag: 'CLOUD_AUTO_ENTRY' }],
            status: 'OPEN',
            exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0,
            lastMarkedPrice: estPrem,
            greeks: { delta: estDelta, gamma: 0.0004, theta: -8.5, vega: 6.0, iv: 14.5, source: 'CLOUD_ESTIMATE' },
            spotTracking: { spotEntry: sig.entry, initialSpotSL: sig.sl, currentSpotSL: sig.sl, spotTargets: { t1: sig.t1, t2: sig.t2, t3: sig.t3 }, lastSpot: sig.entry },
            timestamps: { openedAt: now, updatedAt: now, closedAt: null }
          };

          await env.DB.prepare(
            'INSERT OR IGNORE INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).bind(newTrade.tradeId, newTrade.strategyId, newTrade.instrument, newTrade.direction, newTrade.status, JSON.stringify(newTrade), now).run();

          report.actions.push(`Cloud Auto-Entry: BUY ${contractSym} x${qty} @ ₹${estPrem}`);
          await dispatchNotifications(env, {
            eventId: `CLD_ENT_${newTrade.tradeId}`,
            type: 'ENTRY',
            title: `[SINGLE OPT · Cloud] BUY ${contractSym}`,
            body: `Paper Qty ${qty} (${lots} lot) @ ₹${estPrem} | Spot SL ${sig.sl} | Spot T1 ${sig.t1}`,
            ...notifTarget
          });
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
  return { ok: true, status: 200, source: 'LIVE (Upstox Free API + Greeks)', symbol: sym, expiry: usedExpiryCode, isoExpiry: isoExp, spot, atmStrike, rows, timestamp: Date.now() };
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
        version: '3.6.3',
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
      const keys = (u.searchParams.get('keys') || 'NSE_INDEX|Nifty 50,BSE_INDEX|SENSEX').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 25);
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



    if (u.pathname === '/api/upstox/candles' && request.method === 'GET') {
      const out = await fetchUpstoxCandlesV3(env, {
        instrumentKey: u.searchParams.get('instrument_key') || '',
        interval: u.searchParams.get('interval') || '5m',
        days: u.searchParams.get('days') ? Number(u.searchParams.get('days')) : null,
        fromDateOverride: u.searchParams.get('from') || '',
        toDateOverride: u.searchParams.get('to') || ''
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
      let trades = (rows.results || []).map((r) => JSON.parse(r.payload_json));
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
    ctx.waitUntil(runCloudBackgroundEngine(env, { manualTrigger: false }));
  }
};
