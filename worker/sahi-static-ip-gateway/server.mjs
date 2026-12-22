// worker/sahi-static-ip-gateway/server.mjs
// Zero-dependency Node.js (v18+) execution proxy for Sahi Trade API v1.
// Deploy ONLY on a VPS / cloud VM whose static public IPv4 is whitelisted in Sahi API Dashboard.
// Why: Sahi enforces SEBI's static-IP rule on order place/modify/cancel (403 IP_NOT_ALLOWED otherwise).
//
// Run:
//   SAHI_GATEWAY_SECRET=your-secret PORT=8788 node server.mjs

import http from 'node:http';

const PORT = Number(process.env.PORT || 8788);
const GATEWAY_SECRET = process.env.SAHI_GATEWAY_SECRET || '';
const SAHI_BASE = 'https://direct.sahi.com/v1';

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    return send(res, 200, { ok: true, service: 'sahi-static-ip-gateway', timestamp: Date.now() });
  }

  if (GATEWAY_SECRET && req.headers['x-gateway-secret'] !== GATEWAY_SECRET) {
    return send(res, 401, { ok: false, error: 'Unauthorized gateway secret' });
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return send(res, 401, { ok: false, error: 'Missing Sahi Bearer token' });
  }

  try {
    const body = await readJson(req);

    if (req.url === '/sahi/v1/orders' && req.method === 'POST') {
      const upstream = await fetch(`${SAHI_BASE}/orders`, {
        method: 'POST',
        headers: { 'Authorization': authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await upstream.json().catch(() => ({}));
      return send(res, upstream.status, { ok: upstream.ok, ...data });
    }

    if (req.url === '/sahi/v1/orders/modify' && req.method === 'POST') {
      const { orderId, ...rest } = body;
      const upstream = await fetch(`${SAHI_BASE}/orders/${encodeURIComponent(orderId)}`, {
        method: 'PUT',
        headers: { 'Authorization': authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(rest)
      });
      const data = await upstream.json().catch(() => ({}));
      return send(res, upstream.status, { ok: upstream.ok, ...data });
    }

    if (req.url === '/sahi/v1/orders/cancel' && req.method === 'POST') {
      const { orderId } = body;
      const upstream = await fetch(`${SAHI_BASE}/orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
        headers: { 'Authorization': authHeader }
      });
      const data = upstream.status === 204 ? { cancelled: true } : await upstream.json().catch(() => ({}));
      return send(res, upstream.ok ? 200 : upstream.status, { ok: upstream.ok, ...data });
    }

    if (req.url === '/sahi/v1/orders/cancel-all' && req.method === 'POST') {
      const obRes = await fetch(`${SAHI_BASE}/orders`, { headers: { 'Authorization': authHeader } });
      const ob = await obRes.json().catch(() => ({}));
      const open = (ob.orders || ob || []).filter((o) => ['OPEN', 'PENDING', 'PARTIAL'].includes(String(o.status || '').toUpperCase()));
      let cancelled = 0;
      const errors = [];
      for (const o of open) {
        const oid = o.order_id || o.orderId;
        const c = await fetch(`${SAHI_BASE}/orders/${encodeURIComponent(oid)}`, {
          method: 'DELETE',
          headers: { 'Authorization': authHeader }
        });
        if (c.ok) cancelled++; else errors.push({ orderId: oid, status: c.status });
      }
      return send(res, 200, { ok: errors.length === 0, cancelled, errors });
    }

    return send(res, 404, { ok: false, error: 'Route not found' });
  } catch (err) {
    return send(res, 502, { ok: false, error: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`[sahi-static-ip-gateway] listening on :${PORT}`);
});
