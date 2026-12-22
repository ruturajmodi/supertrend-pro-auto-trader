// Cloudflare Worker (Phase 1 + Phase 2):
// - GET /?symbol=...&range=...&interval=... -> Yahoo Finance OHLC proxy
// - GET /api/trades -> Restore persisted trades from Cloudflare D1 (binding: DB)
// - POST /api/trades/sync -> Upsert trades into Cloudflare D1

export default {
  async fetch(request, env) {
    const cors = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const u = new URL(request.url);

    // Phase 2 Trade Persistence API (requires D1 binding named DB)
    if (u.pathname === '/api/trades' && request.method === 'GET') {
      if (!env || !env.DB) {
        return new Response(JSON.stringify({ trades: [], warning: 'D1 binding DB not configured' }), { status: 200, headers: cors });
      }
      const rows = await env.DB.prepare('SELECT payload_json FROM trades ORDER BY updated_at DESC LIMIT 200').all();
      const trades = (rows.results || []).map((r) => JSON.parse(r.payload_json));
      return new Response(JSON.stringify({ trades }), { status: 200, headers: cors });
    }

    if (u.pathname === '/api/trades/sync' && request.method === 'POST') {
      if (!env || !env.DB) {
        return new Response(JSON.stringify({ ok: false, error: 'D1 binding DB not configured' }), { status: 503, headers: cors });
      }
      const body = await request.json();
      const trades = Array.isArray(body.trades) ? body.trades : [];
      const stmt = env.DB.prepare(
        'INSERT INTO trades (trade_id, strategy_id, instrument, direction, status, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(trade_id) DO UPDATE SET status=excluded.status, payload_json=excluded.payload_json, updated_at=excluded.updated_at'
      );
      const batch = trades.map((t) =>
        stmt.bind(t.tradeId, t.strategyId, t.instrument, t.direction, t.status, JSON.stringify(t), t.timestamps?.updatedAt || Date.now())
      );
      if (batch.length) await env.DB.batch(batch);
      return new Response(JSON.stringify({ ok: true, synced: batch.length }), { status: 200, headers: cors });
    }

    // Phase 1 Market Data Proxy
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
