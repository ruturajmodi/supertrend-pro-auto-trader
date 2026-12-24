// Cloudflare Worker (Production v2.6.0):
// - Real Angel One SmartAPI Option Chain + Option Greeks + Batch Quote + Daily TOTP Login
// - Mode-separated Cloudflare D1 Trade Persistence (PAPER vs LIVE never clash) + Clear endpoint
// - Sahi Trade API v1 Read-Only Direct + Mandatory Static-IP VPS Execution Gateway
// - Fast Batch Index Quotes (/api/quotes) + Extended 5m Historical Candles + Cron Monitor + Durable Object

const SAHI_DIRECT_BASE = 'https://direct.sahi.com/v1';
const ANGEL_BASE = 'https://apiconnect.angelone.in';

const QUOTE_CACHE = new Map();
const QUOTE_CACHE_TTL_MS = 350;
const SCRIP_CACHE = new Map(); // key -> { ts, items }
const SCRIP_CACHE_TTL_MS = 10 * 60 * 1000;
let runtimeAngelSession = null; // { jwtToken, feedToken, clientName, expiresAt }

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

async function logAudit(env, source, message) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare('INSERT INTO error_logs (source, message, created_at) VALUES (?, ?, ?)')
      .bind(source, String(message).slice(0, 500), Date.now()).run();
  } catch (_) {}
}

async function getAngelJwt(env) {
  if (runtimeAngelSession?.jwtToken && runtimeAngelSession.expiresAt > Date.now()) {
    return runtimeAngelSession.jwtToken;
  }
  if (env?.DB) {
    try {
      const row = await env.DB.prepare("SELECT v FROM app_kv WHERE k = 'angel_session'").first();
      if (row?.v) {
        const parsed = JSON.parse(row.v);
        if (parsed.jwtToken && parsed.expiresAt > Date.now()) {
          runtimeAngelSession = parsed;
          return parsed.jwtToken;
        }
      }
    } catch (_) {}
  }
  return env?.ANGEL_JWT_TOKEN || '';
}

function angelHeaders(env, jwt) {
  return {
    'Authorization': `Bearer ${jwt}`,
    'X-PrivateKey': env.ANGEL_API_KEY,
    'X-UserType': 'USER',
    'X-SourceID': 'WEB',
    'X-ClientLocalIP': '127.0.0.1',
    'X-ClientPublicIP': '127.0.0.1',
    'X-MACAddress': '00:00:00:00:00:00',
    'Content-Type': 'application/json',
    'Accept': 'application/json'
  };
}

async function sendTelegram(env, chatId, text) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  const targetChat = chatId || env?.TELEGRAM_CHAT_ID;
  if (!token || !targetChat) return { ok: false, reason: 'Telegram secret/chatId not configured' };
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: targetChat, text, parse_mode: 'HTML' })
  });
  return { ok: res.ok, status: res.status };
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
  const { eventId, type, title, body, telegram, email } = payload;
  if (env?.DB && eventId) {
    const exists = await env.DB.prepare('SELECT event_id FROM notifications_sent WHERE event_id = ?').bind(eventId).first();
    if (exists) return { ok: true, duplicate: true };
  }
  const msg = `<b>${title}</b>\n${body}`;
  const results = { ok: true, telegram: null, email: null };
  const channels = [];
  if (telegram) {
    results.telegram = await sendTelegram(env, telegram.chatId, msg);
    if (results.telegram.ok) channels.push('TELEGRAM');
  }
  if (email && email.to) {
    results.email = await sendEmail(env, email.to, title, body);
    if (results.email.ok) channels.push('EMAIL');
  }
  if (env?.DB && eventId) {
    await env.DB.prepare('INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)')
      .bind(eventId, type || 'EVENT', channels.join(',') || 'NONE', Date.now()).run();
  }
  return results;
}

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
      error: 'Sahi order placement/modification/cancellation requires a registered Static IP (403 IP_NOT_ALLOWED on dynamic Cloudflare IPs). Configure SAHI_EXECUTION_GATEWAY_URL and SAHI_STATIC_IP_VERIFIED=true.'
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

async function fetchYahooFastQuote(ySym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=1d&interval=1m`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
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
  return {
    yahoo: ySym,
    ltp: Number.isFinite(ltp) ? ltp : null,
    prevClose: Number.isFinite(prevClose) ? prevClose : null,
    change, changePct,
    volume: vols.length ? vols[vols.length - 1] : (Number(meta.regularMarketVolume) || 0),
    marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now()
  };
}

async function fetchAngelBatchQuotes(env, exchangeTokens) {
  const jwt = await getAngelJwt(env);
  if (!env?.ANGEL_API_KEY || !jwt) return null;
  const res = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/market/v1/quote/`, {
    method: 'POST',
    headers: angelHeaders(env, jwt),
    body: JSON.stringify({ mode: 'FULL', exchangeTokens })
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.status || !Array.isArray(d.data?.fetched)) return null;
  return d.data.fetched;
}

/**
 * Assemble a REAL Angel One Option Chain (Live FULL Quotes + Live Option Greeks)
 * using official SmartAPI endpoints:
 * 1) /rest/secure/angelbroking/marketData/v1/optionGreek
 * 2) /rest/secure/angelbroking/order/v1/searchScrip (cached 10m to resolve exact NFO/BFO strike tokens)
 * 3) /rest/secure/angelbroking/market/v1/quote/ (mode: FULL for LTP, OI, Volume, Bid/Ask depth)
 */
async function buildAngelOptionChain(env, { symbol, expiry, spotHint, strikeStep = 50, strikesEachSide = 8 }) {
  const jwt = await getAngelJwt(env);
  if (!env?.ANGEL_API_KEY || !jwt) {
    return { ok: false, status: 503, error: 'Angel One SmartAPI not authenticated. Configure ANGEL_API_KEY + ANGEL_JWT_TOKEN or sign in via Settings -> Angel One TOTP Login.' };
  }

  const headers = angelHeaders(env, jwt);
  const fnoExch = symbol === 'SENSEX' ? 'BFO' : 'NFO';
  const spotMap = {
    NIFTY: { ex: 'NSE', tok: '99926000' },
    BANKNIFTY: { ex: 'NSE', tok: '99926009' },
    FINNIFTY: { ex: 'NSE', tok: '99926037' },
    MIDCPNIFTY: { ex: 'NSE', tok: '99926074' },
    SENSEX: { ex: 'BSE', tok: '99919000' }
  };

  // 1. Live Spot LTP from Angel One (falls back to spotHint if needed)
  let spot = Number(spotHint) || 0;
  const sm = spotMap[symbol];
  if (sm) {
    try {
      const sq = await fetchAngelBatchQuotes(env, { [sm.ex]: [sm.tok] });
      if (sq?.[0]?.ltp) spot = Number(sq[0].ltp);
    } catch (_) {}
  }
  if (!Number.isFinite(spot) || spot <= 0) {
    return { ok: false, status: 400, error: `Unable to determine live Spot price for ${symbol}.` };
  }

  const atmStrike = Math.round(spot / strikeStep) * strikeStep;
  const targetStrikes = [];
  const half = Math.max(4, Math.min(10, Number(strikesEachSide) || 8));
  for (let k = -half; k <= half; k++) targetStrikes.push(atmStrike + k * strikeStep);

  // 2. Fetch official Angel One Option Greeks (POST /marketData/v1/optionGreek)
  const greeksByKey = new Map();
  let greeksFromAngel = false;
  try {
    const grRes = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/marketData/v1/optionGreek`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: symbol, expirydate: expiry })
    });
    const grJson = await grRes.json().catch(() => ({}));
    if (grRes.ok && grJson.status && Array.isArray(grJson.data)) {
      greeksFromAngel = true;
      for (const item of grJson.data) {
        const st = Math.round(Number(item.strikePrice));
        const ot = String(item.optionType || '').toUpperCase();
        if (!Number.isFinite(st) || (ot !== 'CE' && ot !== 'PE')) continue;
        greeksByKey.set(`${st}_${ot}`, {
          delta: Number(item.delta),
          gamma: Number(item.gamma),
          theta: Number(item.theta),
          vega: Number(item.vega),
          iv: Number(item.impliedVolatility),
          tradeVolume: Number(item.tradeVolume) || 0
        });
      }
    }
  } catch (_) {}

  // 3. Resolve exact NFO/BFO symboltokens for ATM ± half strikes via searchScrip (cached 10 min)
  const shortExp = expiry.slice(0, 5) + expiry.slice(-2); // e.g. 29DEC26
  const scripKey = `${fnoExch}:${symbol}${shortExp}`;
  let scripList = SCRIP_CACHE.get(scripKey);
  if (!scripList || (Date.now() - scripList.ts) > SCRIP_CACHE_TTL_MS) {
    const srRes = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/order/v1/searchScrip`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ exchange: fnoExch, searchscrip: `${symbol}${shortExp}` })
    });
    const srJson = await srRes.json().catch(() => ({}));
    if (srRes.ok && srJson.status && Array.isArray(srJson.data)) {
      scripList = { ts: Date.now(), items: srJson.data };
      SCRIP_CACHE.set(scripKey, scripList);
    } else {
      scripList = { ts: Date.now(), items: [] };
    }
  }

  const tokenByKey = new Map();
  const symByToken = new Map();
  const batchTokens = [];

  for (const st of targetStrikes) {
    for (const ot of ['CE', 'PE']) {
      const exactTsym = `${symbol}${shortExp}${st}${ot}`;
      const found = scripList.items.find((x) => String(x.tradingsymbol || '').toUpperCase() === exactTsym)
        || scripList.items.find((x) => {
          const ts = String(x.tradingsymbol || '').toUpperCase();
          return ts.startsWith(symbol) && ts.endsWith(`${st}${ot}`);
        });
      if (found && found.symboltoken) {
        const tok = String(found.symboltoken);
        tokenByKey.set(`${st}_${ot}`, { token: tok, tradingSymbol: found.tradingsymbol });
        symByToken.set(tok, { strike: st, optionType: ot, tradingSymbol: found.tradingsymbol });
        if (batchTokens.length < 50) batchTokens.push(tok);
      }
    }
  }

  // 4. Fetch real FULL quotes (LTP, OI, Volume, Bid/Ask) in ONE 50-symbol batch call
  const quoteByKey = new Map();
  if (batchTokens.length) {
    const fetched = await fetchAngelBatchQuotes(env, { [fnoExch]: batchTokens });
    if (Array.isArray(fetched)) {
      for (const q of fetched) {
        const meta = symByToken.get(String(q.symbolToken));
        if (!meta) continue;
        const bestBid = Number(q.depth?.buy?.[0]?.price) || null;
        const bestAsk = Number(q.depth?.sell?.[0]?.price) || null;
        quoteByKey.set(`${meta.strike}_${meta.optionType}`, {
          tradingSymbol: meta.tradingSymbol,
          symbolToken: String(q.symbolToken),
          ltp: Number(q.ltp),
          bid: bestBid,
          ask: bestAsk,
          oi: Number(q.opnInterest) || 0,
          volume: Number(q.tradeVolume) || 0,
          netChange: Number(q.netChange) || 0,
          percentChange: Number(q.percentChange) || 0
        });
      }
    }
  }

  if (!quoteByKey.size && !greeksByKey.size) {
    return {
      ok: false,
      status: 404,
      error: `No live Angel One option contracts returned for ${symbol} expiry ${expiry}. Verify expiry date or Angel One JWT session.`
    };
  }

  const rows = targetStrikes.map((st) => {
    const buildLeg = (ot) => {
      const k = `${st}_${ot}`;
      const q = quoteByKey.get(k);
      const g = greeksByKey.get(k);
      const tk = tokenByKey.get(k);
      return {
        tradingSymbol: q?.tradingSymbol || tk?.tradingSymbol || `${symbol}${shortExp}${st}${ot}`,
        symbolToken: q?.symbolToken || tk?.token || null,
        strike: st,
        optionType: ot,
        ltp: q?.ltp ?? null,
        bid: q?.bid ?? null,
        ask: q?.ask ?? null,
        oi: q?.oi ?? null,
        volume: q?.volume ?? g?.tradeVolume ?? null,
        netChange: q?.netChange ?? null,
        percentChange: q?.percentChange ?? null,
        iv: g?.iv ?? null,
        delta: g?.delta ?? null,
        gamma: g?.gamma ?? null,
        theta: g?.theta ?? null,
        vega: g?.vega ?? null
      };
    };
    return { strike: st, ce: buildLeg('CE'), pe: buildLeg('PE') };
  });

  return {
    ok: true,
    status: 200,
    source: greeksFromAngel ? 'LIVE (Angel One SmartAPI + Greeks)' : 'LIVE LTP (Angel One + BS Greeks)',
    symbol,
    expiry,
    spot,
    atmStrike,
    rows,
    timestamp: Date.now()
  };
}

async function runScheduledReconciliation(env) {
  if (!env?.DB) return;
  const rows = await env.DB.prepare("SELECT payload_json FROM trades WHERE status IN ('OPEN','REVERSAL_PENDING')").all();
  const openTrades = (rows.results || []).map((r) => JSON.parse(r.payload_json));
  if (!openTrades.length) return;
  const yahooMap = { NIFTY: '^NSEI', BANKNIFTY: '^NSEBANK', FINNIFTY: 'NIFTY_FIN_SERVICE.NS', SENSEX: '^BSESN', MIDCPNIFTY: 'NIFTY_MID_SELECT.NS' };

  for (const t of openTrades) {
    try {
      const refSym = t.underlying || t.instrument;
      const ySym = yahooMap[refSym] || (refSym.includes('_') ? null : `${refSym}.NS`);
      if (!ySym) continue;
      const q = await fetchYahooFastQuote(ySym);
      const ltp = q.ltp;
      if (!Number.isFinite(ltp)) continue;

      const isLong = (t.underlyingDirection || t.direction) === 'LONG';
      const st = t.spotTracking;
      const curSL = st ? st.currentSpotSL : t.currentSL;
      const tgts = st ? st.spotTargets : t.targets;
      const refEntry = st ? st.spotEntry : t.originalEntry;
      let changed = false;
      let alertEvent = null;

      if (isLong ? ltp <= curSL : ltp >= curSL) {
        t.status = 'CLOSED'; t.exitPrice = t.lastMarkedPrice || t.currentSL;
        t.exitReason = t.achievedMilestones?.t1 ? 'TRAILING_SL_HIT' : 'SL_HIT';
        t.remainingQuantity = 0; changed = true;
        alertEvent = { type: 'SL_HIT', title: `SL Hit: ${t.instrument}`, body: `Spot ${ltp} hit SL ${curSL}` };
      } else if (isLong ? ltp >= tgts.t3 : ltp <= tgts.t3) {
        t.status = 'CLOSED'; t.exitPrice = t.lastMarkedPrice || t.targets.t3;
        t.exitReason = 'T3_TARGET'; t.achievedMilestones = { t1: true, t2: true, t3: true };
        t.remainingQuantity = 0; changed = true;
        alertEvent = { type: 'T3', title: `T3 Full Exit: ${t.instrument}`, body: `Spot ${ltp} hit T3 ${tgts.t3}` };
      } else if ((isLong ? ltp >= tgts.t2 : ltp <= tgts.t2) && !t.achievedMilestones?.t2) {
        t.achievedMilestones.t1 = true; t.achievedMilestones.t2 = true;
        if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, tgts.t1) : Math.min(st.currentSpotSL, tgts.t1);
        t.currentSL = Math.max(t.currentSL, t.targets.t1);
        changed = true;
        alertEvent = { type: 'SL_TO_T1', title: `T2 Hit: ${t.instrument}`, body: `SL trailed to T1` };
      } else if ((isLong ? ltp >= tgts.t1 : ltp <= tgts.t1) && !t.achievedMilestones?.t1) {
        t.achievedMilestones.t1 = true;
        if (st) st.currentSpotSL = isLong ? Math.max(st.currentSpotSL, refEntry) : Math.min(st.currentSpotSL, refEntry);
        t.currentSL = Math.max(t.currentSL, t.originalEntry);
        changed = true;
        alertEvent = { type: 'SL_TO_COST', title: `T1 Hit: ${t.instrument}`, body: `SL trailed to Cost` };
      }

      if (changed) {
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?')
          .bind(t.status, JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
        if (alertEvent) {
          await dispatchNotifications(env, { eventId: `CRON_${t.tradeId}_${alertEvent.type}`, ...alertEvent, telegram: { chatId: env.TELEGRAM_CHAT_ID } });
        }
      }
    } catch (err) {
      await logAudit(env, 'CRON_MONITOR', `${t.tradeId}: ${err.message}`);
    }
  }
}

export default {
  async fetch(request, env) {
    const cors = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const u = new URL(request.url);

    // Health check
    if (u.pathname === '/api/health') {
      const jwt = await getAngelJwt(env);
      return new Response(JSON.stringify({
        ok: true,
        version: '2.6.0',
        d1Bound: Boolean(env?.DB),
        durableObjectBound: Boolean(env?.TRADE_COORDINATOR),
        telegramConfigured: Boolean(env?.TELEGRAM_BOT_TOKEN),
        emailConfigured: Boolean(env?.RESEND_API_KEY),
        brokerConfigured: Boolean(getSahiToken(env)),
        angelConfigured: Boolean(env?.ANGEL_API_KEY && jwt),
        angelApiKeyBound: Boolean(env?.ANGEL_API_KEY),
        sahiConfigured: Boolean(getSahiToken(env)),
        sahiStaticIpGatewayConfigured: Boolean(env?.SAHI_EXECUTION_GATEWAY_URL),
        sahiStaticIpVerified: env?.SAHI_STATIC_IP_VERIFIED === 'true',
        batchQuotesSupported: true,
        optionChainSupported: true,
        timestamp: Date.now()
      }), { status: 200, headers: cors });
    }

    // Fast Batch Live Quotes
    if (u.pathname === '/api/quotes' && request.method === 'GET') {
      const rawSyms = (u.searchParams.get('symbols') || '^NSEI,^NSEBANK,NIFTY_FIN_SERVICE.NS,^BSESN,^INDIAVIX')
        .split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
      const cacheKey = rawSyms.join(',');
      const cached = QUOTE_CACHE.get(cacheKey);
      if (cached && (Date.now() - cached.ts) < QUOTE_CACHE_TTL_MS) {
        return new Response(JSON.stringify({ ...cached.payload, cached: true }), { status: 200, headers: cors });
      }
      const settled = await Promise.allSettled(rawSyms.map((s) => fetchYahooFastQuote(s)));
      const quotes = {};
      settled.forEach((res, idx) => { if (res.status === 'fulfilled') quotes[rawSyms[idx]] = res.value; });
      const payload = { ok: true, source: 'WORKER (Yahoo Fast)', quotes, timestamp: Date.now() };
      QUOTE_CACHE.set(cacheKey, { ts: Date.now(), payload });
      return new Response(JSON.stringify(payload), { status: 200, headers: cors });
    }

    if (u.pathname.startsWith('/api/')) {
      if (!checkAuth(request, env)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized (invalid X-API-Key)' }), { status: 401, headers: cors });
      }
    }

    // Angel One Daily TOTP Login (stores daily JWT in Worker memory + D1 app_kv — API key remains a Worker secret!)
    if (u.pathname === '/api/angel/login' && request.method === 'POST') {
      if (!env?.ANGEL_API_KEY) {
        return new Response(JSON.stringify({ ok: false, error: 'ANGEL_API_KEY secret is not configured in Cloudflare Worker.' }), { status: 503, headers: cors });
      }
      const { clientcode, password, totp } = await request.json().catch(() => ({}));
      if (!clientcode || !password || !totp) {
        return new Response(JSON.stringify({ ok: false, error: 'Provide clientcode, MPIN (password), and 6-digit TOTP.' }), { status: 400, headers: cors });
      }
      try {
        const res = await fetch(`${ANGEL_BASE}/rest/auth/angelbroking/user/v1/loginByPassword`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-UserType': 'USER',
            'X-SourceID': 'WEB',
            'X-ClientLocalIP': '127.0.0.1',
            'X-ClientPublicIP': '127.0.0.1',
            'X-MACAddress': '00:00:00:00:00:00',
            'X-PrivateKey': env.ANGEL_API_KEY
          },
          body: JSON.stringify({ clientcode, password, totp })
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.status || !d.data?.jwtToken) {
          return new Response(JSON.stringify({ ok: false, error: d.message || `Angel One login failed (HTTP ${res.status})` }), { status: 401, headers: cors });
        }
        // Sessions expire at midnight IST
        const ist = new Date(Date.now() + 19800000);
        const midnightIstUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1, 0, 0, 0) - 19800000;
        const sess = { jwtToken: d.data.jwtToken, feedToken: d.data.feedToken || '', clientcode, expiresAt: midnightIstUtc };
        runtimeAngelSession = sess;
        if (env?.DB) {
          await env.DB.prepare("INSERT OR REPLACE INTO app_kv (k, v, updated_at) VALUES ('angel_session', ?, ?)")
            .bind(JSON.stringify(sess), Date.now()).run().catch(() => {});
        }
        return new Response(JSON.stringify({ ok: true, state: 'CONNECTED', message: 'Angel One SmartAPI authenticated until midnight IST.' }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    // Angel One Real Option Chain + Greeks
    if (u.pathname === '/api/angel/option-chain' && request.method === 'GET') {
      const symbol = (u.searchParams.get('symbol') || 'NIFTY').toUpperCase();
      const expiry = (u.searchParams.get('expiry') || '').toUpperCase();
      const spotHint = Number(u.searchParams.get('spot') || 0);
      const strikeStep = Number(u.searchParams.get('step') || 50);
      const strikesEachSide = Number(u.searchParams.get('strikes') || 8);
      if (!expiry) return new Response(JSON.stringify({ ok: false, error: 'Missing expiry (DDMMMYYYY).' }), { status: 400, headers: cors });
      const out = await buildAngelOptionChain(env, { symbol, expiry, spotHint, strikeStep, strikesEachSide });
      return new Response(JSON.stringify(out), { status: out.status || 200, headers: cors });
    }

    // Angel One Batch Live Quote
    if (u.pathname === '/api/angel/quotes' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const fetched = await fetchAngelBatchQuotes(env, body.exchangeTokens || {});
      if (!fetched) return new Response(JSON.stringify({ ok: false, error: 'Angel One batch quote unavailable' }), { status: 503, headers: cors });
      return new Response(JSON.stringify({ ok: true, source: 'LIVE (Angel One)', fetched, timestamp: Date.now() }), { status: 200, headers: cors });
    }

    // Angel One Status & Candles
    if (u.pathname === '/api/angel/status') {
      const jwt = await getAngelJwt(env);
      if (!env?.ANGEL_API_KEY || !jwt) {
        return new Response(JSON.stringify({ ok: false, state: 'DISCONNECTED', error: 'Angel One SmartAPI not authenticated.' }), { status: 200, headers: cors });
      }
      try {
        const r = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/user/v1/getProfile`, { headers: angelHeaders(env, jwt) });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401 || d.errorcode === 'AG8001' || d.errorcode === 'AG8002') {
          return new Response(JSON.stringify({ ok: false, state: 'AUTH_EXPIRED', error: d.message || 'Angel One JWT expired.' }), { status: 200, headers: cors });
        }
        return new Response(JSON.stringify({
          ok: Boolean(r.ok && d.status),
          state: (r.ok && d.status) ? 'CONNECTED' : 'ERROR',
          clientName: d.data?.name || null,
          error: (r.ok && d.status) ? null : (d.message || `HTTP ${r.status}`)
        }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, state: 'ERROR', error: err.message }), { status: 200, headers: cors });
      }
    }

    if (u.pathname === '/api/angel/candles') {
      const jwt = await getAngelJwt(env);
      if (!env?.ANGEL_API_KEY || !jwt) {
        return new Response(JSON.stringify({ ok: false, error: 'Angel One SmartAPI not authenticated.' }), { status: 503, headers: cors });
      }
      const exchange = u.searchParams.get('exchange') || 'NSE';
      const symboltoken = u.searchParams.get('symboltoken') || '';
      const interval = u.searchParams.get('interval') || 'FIVE_MINUTE';
      if (!symboltoken) return new Response(JSON.stringify({ ok: false, error: 'Missing symboltoken.' }), { status: 400, headers: cors });
      const now = new Date();
      const from = new Date(now.getTime() - 5 * 86400000);
      const fmt = (d) => {
        const ist = new Date(d.getTime() + 19800000);
        return `${ist.toISOString().slice(0, 10)} ${ist.toISOString().slice(11, 16)}`;
      };
      try {
        const r = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/historical/v1/getCandleData`, {
          method: 'POST',
          headers: angelHeaders(env, jwt),
          body: JSON.stringify({ exchange, symboltoken, interval, fromdate: fmt(from), todate: fmt(now) })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.status || !Array.isArray(d.data)) {
          return new Response(JSON.stringify({ ok: false, error: d.message || `Angel One HTTP ${r.status}` }), { status: r.status || 502, headers: cors });
        }
        const bars = d.data.map((row, idx, arr) => {
          const ts = Date.parse(row[0]);
          return {
            time: ts,
            date: new Date(ts + 19800000).toISOString().slice(0, 10),
            open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]),
            volume: Number(row[5]) || 0, confirmed: idx < arr.length - 1
          };
        });
        return new Response(JSON.stringify({ ok: true, bars, ltp: bars[bars.length - 1]?.close ?? null }), { status: 200, headers: cors });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 502, headers: cors });
      }
    }

    if (u.pathname === '/api/notify' && request.method === 'POST') {
      return new Response(JSON.stringify(await dispatchNotifications(env, await request.json())), { status: 200, headers: cors });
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

    // Mode-separated D1 Trades endpoints (PAPER vs LIVE never clash!)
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
        'ON CONFLICT(trade_id) DO UPDATE SET status=excluded.status, payload_json=excluded.payload_json, updated_at=excluded.updated_at'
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
      if (mode !== 'PAPER' && mode !== 'LIVE') {
        return new Response(JSON.stringify({ ok: false, error: 'Specify mode=PAPER or mode=LIVE.' }), { status: 400, headers: cors });
      }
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
      return new Response(JSON.stringify({
        ok: probe.ok, state: probe.ok ? 'CONNECTED' : (probe.authExpired ? 'AUTH_EXPIRED' : 'ERROR'),
        staticIpVerified: ipVerified, gatewayConfigured: gwConfigured,
        profile: probe.ok ? probe.data : null, error: probe.ok ? null : probe.error
      }), { status: 200, headers: cors });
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
        exchange_segment: body.exchange || 'NFO',
        symbol: body.symbol,
        transaction_type: body.side,
        quantity: Math.floor(Number(body.quantity) || 0),
        order_type: body.orderType || 'LIMIT',
        product: body.product || 'INTRADAY',
        validity: 'DAY',
        price: Math.round((Number(body.referencePrice) || 0) * 100),
        tag: body.orderTag || 'ST_PRO'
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

    // Yahoo OHLC proxy (supports range=5d/1mo AND period1/period2 for 55d backtesting)
    const symbol = u.searchParams.get('symbol') || '^NSEI';
    const fast = u.searchParams.get('fast') === '1';
    const range = fast ? '1d' : (u.searchParams.get('range') || '5d');
    const interval = fast ? '1m' : (u.searchParams.get('interval') || '5m');
    const p1 = u.searchParams.get('period1');
    const p2 = u.searchParams.get('period2');
    try {
      const timeQs = (p1 && p2)
        ? `period1=${encodeURIComponent(p1)}&period2=${encodeURIComponent(p2)}`
        : `range=${encodeURIComponent(range)}`;
      const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${timeQs}&interval=${encodeURIComponent(interval)}`;
      const res = await fetch(upstream, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      return new Response(await res.text(), { status: res.status, headers: cors });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), { status: 502, headers: cors });
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledReconciliation(env));
  }
};
