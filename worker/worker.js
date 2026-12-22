// Cloudflare Worker (Phase 4 Production):
// - Fetch API: Market-data OHLC proxy, D1 Trade Persistence, Broker Gateway,
//              Notification Dispatcher (Telegram + Resend Email with D1 dedup), Backup/Health
// - Scheduled Cron Handler: Background trade monitoring (T1->Cost, T2->T1, T3->Exit, SL->Exit)
// - Durable Object (TradeCoordinator): Serialized position state lock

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

  // D1 Deduplication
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

/**
 * Scheduled Background Trade Monitor (runs even when browser is closed).
 * Reconciles open D1 trades against latest market price and enforces T1->Cost, T2->T1, T3/SL exit.
 */
async function runScheduledReconciliation(env) {
  if (!env?.DB) return;
  const rows = await env.DB.prepare("SELECT payload_json FROM trades WHERE status IN ('OPEN','REVERSAL_PENDING')").all();
  const openTrades = (rows.results || []).map((r) => JSON.parse(r.payload_json));
  if (!openTrades.length) return;

  const yahooMap = { NIFTY: '^NSEI', BANKNIFTY: '^NSEBANK', SENSEX: '^BSESN' };

  for (const t of openTrades) {
    try {
      const ySym = yahooMap[t.instrument] || (t.instrument.includes('_') ? null : `${t.instrument}.NS`);
      if (!ySym) continue;
      const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=1d&interval=1m`, {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      if (!res.ok) continue;
      const json = await res.json();
      const ltp = Number(json?.chart?.result?.[0]?.meta?.regularMarketPrice);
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
      await env.DB.prepare('INSERT INTO error_logs (source, message, created_at) VALUES (?, ?, ?)')
        .bind('CRON_MONITOR', `${t.tradeId}: ${err.message}`, Date.now()).run();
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
        d1Bound: Boolean(env?.DB),
        telegramConfigured: Boolean(env?.TELEGRAM_BOT_TOKEN),
        emailConfigured: Boolean(env?.RESEND_API_KEY),
        brokerConfigured: Boolean(env?.BROKER_ACCESS_TOKEN),
        timestamp: Date.now()
      }), { status: 200, headers: cors });
    }

    // Protected write/state endpoints
    if (u.pathname.startsWith('/api/')) {
      if (!checkAuth(request, env)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized (invalid X-API-Key)' }), { status: 401, headers: cors });
      }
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

    if (u.pathname.startsWith('/api/broker/')) {
      if (!env?.BROKER_ACCESS_TOKEN) {
        return new Response(JSON.stringify({
          ok: false,
          error: 'BROKER_ACCESS_TOKEN secret is not configured in Cloudflare Worker. Use PAPER mode until broker credentials are bound.'
        }), { status: 503, headers: cors });
      }
      return new Response(JSON.stringify({
        ok: false,
        error: 'Live broker upstream adapter ready — bind broker-specific endpoint (Upstox/Dhan/Kite) and verify token.'
      }), { status: 501, headers: cors });
    }

    // Market Data OHLC Proxy
    const symbol = u.searchParams.get('symbol') || '^NSEI';
    const fast = u.searchParams.get('fast') === '1';
    const range = fast ? '1d' : (u.searchParams.get('range') || '5d');
    const interval = fast ? '1m' : (u.searchParams.get('interval') || '5m');

    try {
      const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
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
