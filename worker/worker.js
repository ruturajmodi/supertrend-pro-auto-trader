// Cloudflare Worker (Phase 1 + Phase 2 + Phase 3 Broker Gateway)
// Secrets (set via `wrangler secret put` or Cloudflare Dashboard — NEVER in frontend):
// - BROKER_ACCESS_TOKEN (Upstox / Dhan / Kite token)
// - BROKER_CLIENT_ID

export default {
  async fetch(request, env) {
    const cors = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const u = new URL(request.url);

    // Phase 2: D1 Trade Persistence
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

    // Phase 3: Secure Live Broker Gateway (requires BROKER_ACCESS_TOKEN secret)
    if (u.pathname.startsWith('/api/broker/')) {
      if (!env?.BROKER_ACCESS_TOKEN) {
        return new Response(JSON.stringify({
          ok: false,
          error: 'BROKER_ACCESS_TOKEN secret is not configured in Cloudflare Worker. Use PAPER mode until broker credentials are bound.'
        }), { status: 503, headers: cors });
      }
      // Ready for Upstox v2 / Dhan v2 / Kite Connect upstream order routing
      return new Response(JSON.stringify({
        ok: false,
        error: 'Broker adapter upstream endpoint awaiting broker selection (Upstox/Dhan/Kite) and live token verification.'
      }), { status: 501, headers: cors });
    }

    // Phase 1: Market Data OHLC Proxy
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
  }
};
