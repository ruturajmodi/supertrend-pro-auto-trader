// js/order-depth.js — Lazy-Loaded On-Demand 5-Level Bid/Ask Depth Ladder (v4.6.0)
// Streams live 5-level depth via Upstox V3 `full` WebSocket ONLY while the Order Ticket modal is open,
// with automatic REST `/api/upstox/depth` hydration and immediate cleanup on modal close.

export function renderDepthLadderHTML(depthData = null, { onPriceClick = false } = {}) {
  if (!depthData || !Array.isArray(depthData.levels) || !depthData.levels.length) {
    return '<div class="muted" style="font-size:11px;padding:8px;text-align:center;">Loading 5-Level Bid/Ask Market Depth…</div>';
  }
  const levels = depthData.levels.slice(0, 5);
  const bestBid = Number(levels[0]?.bidP) || 0;
  const bestAsk = Number(levels[0]?.askP) || 0;
  const spreadRs = (bestAsk > 0 && bestBid > 0) ? Math.max(0, bestAsk - bestBid) : 0;
  const mid = (bestAsk + bestBid) / 2;
  const spreadPct = mid > 0 ? (spreadRs / mid) * 100 : 0;
  const wideWarn = spreadRs > 3.5 && spreadPct > 2.5;

  const tbq = Number(depthData.tbq) || levels.reduce((s, r) => s + (Number(r.bidQ) || 0), 0);
  const tsq = Number(depthData.tsq) || levels.reduce((s, r) => s + (Number(r.askQ) || 0), 0);
  const totQ = Math.max(1, tbq + tsq);
  const buyPct = Math.round((tbq / totQ) * 100);
  const sellPct = 100 - buyPct;
  const maxLvlQ = Math.max(1, ...levels.map((r) => Math.max(Number(r.bidQ) || 0, Number(r.askQ) || 0)));

  const rowsHtml = levels.map((r) => {
    const bq = Number(r.bidQ) || 0, bp = Number(r.bidP) || 0;
    const aq = Number(r.askQ) || 0, ap = Number(r.askP) || 0;
    const bBar = Math.min(100, Math.round((bq / maxLvlQ) * 100));
    const aBar = Math.min(100, Math.round((aq / maxLvlQ) * 100));
    return `
      <div class="depth-row num">
        <div class="depth-cell depth-bid" data-depth-px="${bp > 0 ? bp.toFixed(2) : ''}" title="Tap to fill Limit Price ₹${bp.toFixed(2)}">
          <span class="depth-bg-bar is-bid" style="width:${bBar}%"></span>
          <span class="depth-q muted">${bq.toLocaleString('en-IN')}</span>
          <span class="bull" style="font-weight:700;">${bp > 0 ? bp.toFixed(2) : '--'}</span>
        </div>
        <div class="depth-cell depth-ask" data-depth-px="${ap > 0 ? ap.toFixed(2) : ''}" title="Tap to fill Limit Price ₹${ap.toFixed(2)}">
          <span class="depth-bg-bar is-ask" style="width:${aBar}%"></span>
          <span class="bear" style="font-weight:700;">${ap > 0 ? ap.toFixed(2) : '--'}</span>
          <span class="depth-q muted">${aq.toLocaleString('en-IN')}</span>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="depth-hdr">
      <span class="muted" style="font-size:10px;font-weight:700;">5-LEVEL DEPTH (${depthData.source || 'LIVE'}) · Tap price to fill</span>
      <span class="badge ${wideWarn ? 'b-bear' : 'b-bull'} num" style="font-size:9.5px;">Spread ₹${spreadRs.toFixed(2)} (${spreadPct.toFixed(2)}%)</span>
    </div>
    <div class="depth-cols-hdr muted num">
      <span>BID QTY</span><span>BID ₹</span><span>ASK ₹</span><span>ASK QTY</span>
    </div>
    <div class="depth-rows">${rowsHtml}</div>
    <div class="depth-pressure">
      <div class="depth-pbar"><span class="is-buy" style="width:${buyPct}%"></span><span class="is-sell" style="width:${sellPct}%"></span></div>
      <div class="row num" style="font-size:10px;margin-top:3px;">
        <span class="bull">Buy ${buyPct}% (${Math.round(tbq).toLocaleString('en-IN')})</span>
        <span class="muted">${Number.isFinite(depthData.atp) && depthData.atp > 0 ? `ATP ₹${depthData.atp.toFixed(2)}` : ''}${Number.isFinite(depthData.oi) && depthData.oi > 0 ? ` · OI ${Math.round(depthData.oi / 1000)}K` : ''}</span>
        <span class="bear">Sell ${sellPct}% (${Math.round(tsq).toLocaleString('en-IN')})</span>
      </div>
    </div>`;
}

/**
 * Mounts on-demand 5-Level Depth inside the Option Order Ticket and returns a cleanup function
 * that MUST be called when the modal closes (so WS reverts to lightweight `ltpc`!).
 */
export function mountOrderTicketDepth({
  containerEl,
  instrumentKey,
  workerUrl = '',
  apiSecret = '',
  upstoxWS = null,
  onSelectPrice = null
}) {
  if (!containerEl || !instrumentKey) return () => {};
  let active = true;
  let pollTimer = null;

  const paint = (data) => {
    if (!active || !containerEl) return;
    containerEl.innerHTML = renderDepthLadderHTML(data);
    containerEl.querySelectorAll('[data-depth-px]').forEach((el) => {
      const px = Number(el.dataset.depthPx);
      if (Number.isFinite(px) && px > 0 && typeof onSelectPrice === 'function') {
        el.onclick = () => onSelectPrice(px);
      }
    });
  };

  // 1. Instant REST snapshot hydration via Worker `/api/upstox/depth`
  const fetchSnapshot = async () => {
    if (!active || !workerUrl) return;
    try {
      const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
      const res = await fetch(`${workerUrl.replace(/\/+$/, '')}/api/upstox/depth?instrument_key=${encodeURIComponent(instrumentKey)}`, { headers, cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (active && res.ok && d.ok && Array.isArray(d.levels) && d.levels.length) {
        paint({ levels: d.levels, tbq: d.tbq, tsq: d.tsq, atp: d.atp, oi: d.oi, source: 'UPSTOX V3' });
      } else if (active && !containerEl.querySelector('.depth-row')) {
        containerEl.innerHTML = `<div class="muted" style="font-size:11px;padding:6px;text-align:center;">${d.error || '5-Level depth available during live Upstox market hours.'}</div>`;
      }
    } catch (_) {}
  };

  fetchSnapshot();

  // 2. Live WebSocket `full` stream ONLY while ticket is open (zero overhead once closed!)
  if (upstoxWS && upstoxWS.isLiveConnected()) {
    upstoxWS.subscribeFullDepth(instrumentKey, (fd) => {
      if (!active || !Array.isArray(fd?.depth) || !fd.depth.length) return;
      paint({
        levels: fd.depth,
        tbq: fd.tbq,
        tsq: fd.tsq,
        atp: fd.atp,
        oi: fd.oi,
        source: 'WS FULL'
      });
    });
  } else if (workerUrl) {
    pollTimer = setInterval(() => { if (active) fetchSnapshot(); }, 2500);
  }

  return () => {
    active = false;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (upstoxWS) upstoxWS.unsubscribeFullDepth(instrumentKey);
  };
}
