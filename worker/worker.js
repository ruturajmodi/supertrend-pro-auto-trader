// Cloudflare Worker (Production v2.2.0):
// - Preserves ALL existing endpoints: /api/health, /api/notify, /api/backup, /api/trades,
//   /api/trades/sync, /api/angel/*, /api/broker/*, /?symbol=..., TradeCoordinator DO, Cron monitor.
// - Adds ultra-fast batch quote endpoint `/api/quotes?symbols=...` (350ms micro-cache) for
//   sub-second (0.5s / 1s) broker-style live index & watchlist streaming.

const SAHI_DIRECT_BASE = 'https://direct.sahi.com/v1';
const ANGEL_BASE = 'https://apiconnect.angelone.in';

// Short isolate micro-cache so rapid 0.5s/1s polling stays fast and avoids hammering upstreams
const QUOTE_CACHE = new Map(); // key -> { ts, payload }
const QUOTE_CACHE_TTL_MS = 350;

export class TradeCoordinator {
  constructor(state) {
    this.state = state;
  }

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
  const provided = request.headers.get('X-API-Key') || '';
  return provided === env.APP_API_SECRET;
}

async function logAudit(env, source, message) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare('INSERT INTO error_logs (source, message, created_at) VALUES (?, ?, ?)')
      .bind(source, String(message).slice(0, 500), Date.now()).run();
  } catch (_) {}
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
    return { ok: false, reason: 'Email provider secrets (RESEND_API_KEY / EMAIL_FROM) not configured' };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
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
    await env.DB.prepare(
      'INSERT OR IGNORE INTO notifications_sent (event_id, event_type, channel_summary, sent_at) VALUES (?, ?, ?, ?)'
    ).bind(eventId, type || 'EVENT', channels.join(',') || 'NONE', Date.now()).run();
  }
  return results;
}

function getSahiToken(env) {
  return env?.SAHI_ACCESS_TOKEN || env?.BROKER_ACCESS_TOKEN || '';
}

async function callSahiRead(env, path) {
  const token = getSahiToken(env);
  if (!token) {
    return { ok: false, status: 503, error: 'SAHI_ACCESS_TOKEN secret is not configured in Cloudflare Worker.' };
  }
  try {
    const res = await fetch(`${SAHI_DIRECT_BASE}${path}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' }
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      return { ok: false, status: 401, authExpired: true, error: 'Sahi access token expired (tokens reset daily at 06:00 AM IST).' };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.message || data.error || `Sahi HTTP ${res.status}`, raw: data };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 502, error: `Sahi upstream error: ${err.message}` };
  }
}

async function callSahiStaticIpGateway(env, actionPath, body) {
  const token = getSahiToken(env);
  if (!token) {
    return { ok: false, status: 503, error: 'SAHI_ACCESS_TOKEN secret is not configured in Cloudflare Worker.' };
  }
  if (!env?.SAHI_EXECUTION_GATEWAY_URL || env?.SAHI_STATIC_IP_VERIFIED !== 'true') {
    return {
      ok: false,
      status: 412,
      error: 'Sahi order placement/modification/cancellation requires a registered Static IP (403 IP_NOT_ALLOWED on dynamic Cloudflare IPs). Configure SAHI_EXECUTION_GATEWAY_URL on a static-IP VPS and set SAHI_STATIC_IP_VERIFIED=true.'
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
      return { ok: false, status: res.status, error: data.error || data.message || `Static-IP Gateway HTTP ${res.status}`, raw: data };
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
    change,
    changePct,
    high: Number.isFinite(Number(meta.regularMarketDayHigh)) ? Number(meta.regularMarketDayHigh) : null,
    low: Number.isFinite(Number(meta.regularMarketDayLow)) ? Number(meta.regularMarketDayLow) : null,
    volume: vols.length ? vols[vols.length - 1] : (Number(meta.regularMarketVolume) || 0),
    marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now()
  };
}

async function fetchAngelBatchQuotes(env, exchangeTokens) {
  if (!env?.ANGEL_API_KEY || !env?.ANGEL_JWT_TOKEN) return null;
  const res = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/market/v1/quote/`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.ANGEL_JWT_TOKEN}`,
      'X-PrivateKey': env.ANGEL_API_KEY,
      'X-UserType': 'USER',
      'X-SourceID': 'WEB',
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: JSON.stringify({ mode: 'FULL', exchangeTokens })
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.status || !Array.isArray(d.data?.fetched)) return null;
  return d.data.fetched;
}

async function runScheduledReconciliation(env) {
  if (!env?.DB) return;
  const rows = await env.DB.prepare("SELECT payload_json FROM trades WHERE status IN ('OPEN','REVERSAL_PENDING')").all();
  const openTrades = (rows.results || []).map((r) => JSON.parse(r.payload_json));
  if (!openTrades.length) return;

  const yahooMap = { NIFTY: '^NSEI', BANKNIFTY: '^NSEBANK', FINNIFTY: 'NIFTY_FIN_SERVICE.NS', SENSEX: '^BSESN', MIDCPNIFTY: 'NIFTY_MID_SELECT.NS' };

  for (const t of openTrades) {
    try {
      const ySym = yahooMap[t.instrument] || (t.instrument.includes('_') ? null : `${t.instrument}.NS`);
      if (!ySym) continue;
      const q = await fetchYahooFastQuote(ySym);
      const ltp = q.ltp;
      if (!Number.isFinite(ltp)) continue;

      const isLong = t.direction === 'LONG';
      let changed = false;
      let alertEvent = null;

      if (isLong ? ltp <= t.currentSL : ltp >= t.currentSL) {
        t.status = 'CLOSED';
        t.exitPrice = t.currentSL;
        t.exitReason = t.achievedMilestones?.t1 ? 'TRAILING_SL_HIT' : 'SL_HIT';
        t.remainingQuantity = 0;
        changed = true;
        alertEvent = { type: 'SL_HIT', title: `SL Hit: ${t.instrument}`, body: `Closed @ ${t.currentSL} (LTP ${ltp})` };
      } else if (isLong ? ltp >= t.targets.t3 : ltp <= t.targets.t3) {
        t.status = 'CLOSED';
        t.exitPrice = t.targets.t3;
        t.exitReason = 'T3_TARGET';
        t.achievedMilestones = { t1: true, t2: true, t3: true };
        t.remainingQuantity = 0;
        changed = true;
        alertEvent = { type: 'T3', title: `T3 Full Exit: ${t.instrument}`, body: `Exited @ ${t.targets.t3}` };
      } else if ((isLong ? ltp >= t.targets.t2 : ltp <= t.targets.t2) && !t.achievedMilestones?.t2) {
        t.achievedMilestones.t1 = true;
        t.achievedMilestones.t2 = true;
        t.currentSL = isLong ? Math.max(t.currentSL, t.targets.t1) : Math.min(t.currentSL, t.targets.t1);
        changed = true;
        alertEvent = { type: 'SL_TO_T1', title: `T2 Hit: ${t.instrument}`, body: `SL trailed to T1 (${t.currentSL})` };
      } else if ((isLong ? ltp >= t.targets.t1 : ltp <= t.targets.t1) && !t.achievedMilestones?.t1) {
        t.achievedMilestones.t1 = true;
        t.currentSL = isLong ? Math.max(t.currentSL, t.originalEntry) : Math.min(t.currentSL, t.originalEntry);
        changed = true;
        alertEvent = { type: 'SL_TO_COST', title: `T1 Hit: ${t.instrument}`, body: `SL trailed to Entry (${t.currentSL})` };
      }

      if (changed) {
        t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
        await env.DB.prepare('UPDATE trades SET status = ?, payload_json = ?, updated_at = ? WHERE trade_id = ?')
          .bind(t.status, JSON.stringify(t), t.timestamps.updatedAt, t.tradeId).run();
        if (alertEvent) {
          await dispatchNotifications(env, {
            eventId: `CRON_${t.tradeId}_${alertEvent.type}`,
            ...alertEvent,
            telegram: { chatId: env.TELEGRAM_CHAT_ID }
          });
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
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const u = new URL(request.url);

    // Health check
    if (u.pathname === '/api/health') {
      return new Response(JSON.stringify({
        ok: true,
        version: '2.5.0',
        d1Bound: Boolean(env?.DB),
        durableObjectBound: Boolean(env?.TRADE_COORDINATOR),
        telegramConfigured: Boolean(env?.TELEGRAM_BOT_TOKEN),
        emailConfigured: Boolean(env?.RESEND_API_KEY),
        brokerConfigured: Boolean(getSahiToken(env)),
        angelConfigured: Boolean(env?.ANGEL_API_KEY && env?.ANGEL_JWT_TOKEN),
        sahiConfigured: Boolean(getSahiToken(env)),
        sahiStaticIpGatewayConfigured: Boolean(env?.SAHI_EXECUTION_GATEWAY_URL),
        sahiStaticIpVerified: env?.SAHI_STATIC_IP_VERIFIED === 'true',
        batchQuotesSupported: true,
        timestamp: Date.now()
      }), { status: 200, headers: cors });
    }

    // Fast Batch Live Quotes (Public read-only market quotes for 0.5s/1s live ticker)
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
      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled') quotes[rawSyms[idx]] = res.value;
      });
      const payload = { ok: true, source: 'WORKER (Yahoo Fast)', quotes, timestamp: Date.now() };
      QUOTE_CACHE.set(cacheKey, { ts: Date.now(), payload });
      return new Response(JSON.stringify(payload), { status: 200, headers: cors });
    }

    if (u.pathname.startsWith('/api/')) {
      if (!checkAuth(request, env)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized (invalid X-API-Key)' }), { status: 401, headers: cors });
      }
    }

    // Angel One Batch Live Quote (when Angel One JWT is bound)
    if (u.pathname === '/api/angel/quotes' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const fetched = await fetchAngelBatchQuotes(env, body.exchangeTokens || {});
      if (!fetched) {
        return new Response(JSON.stringify({ ok: false, error: 'Angel One batch quote unavailable' }), { status: 503, headers: cors });
      }
      return new Response(JSON.stringify({ ok: true, source: 'LIVE (Angel One)', fetched, timestamp: Date.now() }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/notify' && request.method === 'POST') {
      const payload = await request.json();
      const res = await dispatchNotifications(env, payload);
      return new Response(JSON.stringify(res), { status: 200, headers: cors });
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

    if (u.pathname === '/api/trades' && request.method === 'GET') {
      if (!env?.DB) return new Response(JSON.stringify({ trades: [], warning: 'D1 DB not bound' }), { status: 200, headers: cors });
      const rows = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC LIMIT 200').all();
      return new Response(JSON.stringify({ trades: (rows.results || []).map((r) => JSON.parse(r.payload_json)) }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/trades/sync' && request.method === 'POST') {
      if (!env?.DB) return new Response(JSON.stringify({ ok: false, error: 'D1 DB not bound' }), { status: 503, headers: cors });
      const { trades = [] } = await request.json();
      const stmt = env.DB.prepare(
        'INSERT INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(trade_id) DO UPDATE SET status=excluded.status, payload_json=excluded.payload_json, updated_at=excluded.updated_at'
      );
      const batch = trades.map((t) => stmt.bind(t.tradeId, t.strategyId, t.instrument, t.direction, t.status, JSON.stringify(t), t.timestamps?.updatedAt || Date.now()));
      if (batch.length) await env.DB.batch(batch);
      return new Response(JSON.stringify({ ok: true, synced: batch.length }), { status: 200, headers: cors });
    }

    // Angel One Status & Candles
    if (u.pathname === '/api/angel/status') {
      if (!env?.ANGEL_API_KEY || !env?.ANGEL_JWT_TOKEN) {
        return new Response(JSON.stringify({ ok: false, state: 'DISCONNECTED', error: 'Angel One SmartAPI secrets not configured in Worker.' }), { status: 200, headers: cors });
      }
      try {
        const r = await fetch(`${ANGEL_BASE}/rest/secure/angelbroking/user/v1/getProfile`, {
          headers: {
            'Authorization': `Bearer ${env.ANGEL_JWT_TOKEN}`,
            'X-PrivateKey': env.ANGEL_API_KEY,
            'X-UserType': 'USER', 'X-SourceID': 'WEB', 'Accept': 'application/json'
          }
        });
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
      if (!env?.ANGEL_API_KEY || !env?.ANGEL_JWT_TOKEN) {
        return new Response(JSON.stringify({ ok: false, error: 'Angel One SmartAPI secrets not configured in Worker.' }), { status: 503, headers: cors });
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
          headers: {
            'Authorization': `Bearer ${env.ANGEL_JWT_TOKEN}`,
            'X-PrivateKey': env.ANGEL_API_KEY,
            'X-UserType': 'USER', 'X-SourceID': 'WEB',
            'Content-Type': 'application/json', 'Accept': 'application/json'
          },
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

    // Sahi Broker Gateway
    if (u.pathname === '/api/broker/status') {
      const hasToken = Boolean(getSahiToken(env));
      const gwConfigured = Boolean(env?.SAHI_EXECUTION_GATEWAY_URL);
      const ipVerified = env?.SAHI_STATIC_IP_VERIFIED === 'true';
      if (!hasToken) {
        return new Response(JSON.stringify({ ok: false, state: 'DISCONNECTED', staticIpVerified: ipVerified, gatewayConfigured: gwConfigured, error: 'SAHI_ACCESS_TOKEN not configured in Worker.' }), { status: 200, headers: cors });
      }
      const probe = await callSahiRead(env, '/profile');
      return new Response(JSON.stringify({
        ok: probe.ok,
        state: probe.ok ? 'CONNECTED' : (probe.authExpired ? 'AUTH_EXPIRED' : 'ERROR'),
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

    // Single-symbol Yahoo OHLC proxy (supports both range=5d/1mo AND period1/period2 for up to 55d 5m backtesting)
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
