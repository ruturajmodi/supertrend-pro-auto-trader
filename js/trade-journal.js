// js/trade-journal.js — Lazy-Loaded Trade Manager Pro Journal & Analytics Module (v4.5.0)
// Loaded on-demand via dynamic import() ONLY when opening the Trade Manager page.

export const JOURNAL_RULE_TAGS = Object.freeze([
  { id: 'FOLLOWED_PLAN',  label: 'Followed Plan',  tone: 'bull' },
  { id: 'PERFECT_RETEST', label: 'Perfect Retest', tone: 'bull' },
  { id: 'EARLY_EXIT',     label: 'Early Exit',     tone: 'warn' },
  { id: 'EXPIRY_CHOP',    label: 'Expiry Chop',    tone: 'warn' },
  { id: 'NEWS_SPIKE',     label: 'News Spike',     tone: 'neutral' },
  { id: 'REVENGE_FOMO',   label: 'Revenge / FOMO', tone: 'bear' }
]);

function fmtCompactINR(val, signed = false) {
  const n = Number(val) || 0;
  const abs = Math.abs(n);
  const sign = n > 0 ? (signed ? '+' : '') : (n < 0 ? '-' : '');
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

/**
 * Compute Time-of-Day (4 IST sessions), Trade Strength (STRONG / NORMAL / REVERSAL),
 * and Rule Tag performance matrices from closed trades.
 */
export function computeJournalBreakdowns(closedTrades = []) {
  const windows = [
    { id: 'OPEN_IMPULSE', label: '09:15–10:30', sub: 'Opening / ORB', minA: 555, minB: 630, count: 0, wins: 0, losses: 0, net: 0 },
    { id: 'MID_MORNING',  label: '10:30–12:00', sub: 'Trend Follow',  minA: 630, minB: 720, count: 0, wins: 0, losses: 0, net: 0 },
    { id: 'MIDDAY_THETA', label: '12:00–13:30', sub: 'Midday Chop',   minA: 720, minB: 810, count: 0, wins: 0, losses: 0, net: 0 },
    { id: 'CLOSE_GAMMA',  label: '13:30–15:30', sub: 'Gamma / Close', minA: 810, minB: 960, count: 0, wins: 0, losses: 0, net: 0 }
  ];

  const strengths = new Map([
    ['STRONG',   { id: 'STRONG',   label: '🔥 STRONG',   count: 0, wins: 0, losses: 0, net: 0 }],
    ['NORMAL',   { id: 'NORMAL',   label: '✅ NORMAL',   count: 0, wins: 0, losses: 0, net: 0 }],
    ['REVERSAL', { id: 'REVERSAL', label: '🔄 REVERSAL', count: 0, wins: 0, losses: 0, net: 0 }]
  ]);

  const tagStats = new Map();

  for (const t of (closedTrades || [])) {
    if (!t || t.status !== 'CLOSED') continue;
    const net = Number(t.netPnL ?? t.realizedPnL ?? 0) || 0;
    const ts = t.timestamps?.openedAt || t.timestamps?.closedAt || 0;
    if (ts > 0) {
      const ist = new Date(ts + 19800000);
      const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      const bucket = windows.find((w) => mins >= w.minA && mins < w.minB) || windows[windows.length - 1];
      bucket.count++;
      if (net > 0) bucket.wins++; else if (net < 0) bucket.losses++;
      bucket.net += net;
    }

    const tierRaw = String(t.signalTier || (t.isHeroZero ? 'STRONG' : 'NORMAL')).toUpperCase();
    const sKey = strengths.has(tierRaw) ? tierRaw : 'NORMAL';
    const sb = strengths.get(sKey);
    sb.count++;
    if (net > 0) sb.wins++; else if (net < 0) sb.losses++;
    sb.net += net;

    const tags = Array.isArray(t.journal?.tags) ? t.journal.tags : [];
    for (const tagId of tags) {
      if (!tagStats.has(tagId)) tagStats.set(tagId, { id: tagId, count: 0, wins: 0, net: 0 });
      const tb = tagStats.get(tagId);
      tb.count++;
      if (net > 0) tb.wins++;
      tb.net += net;
    }
  }

  const fin = (arr) => arr.map((x) => ({
    ...x,
    net: Number(x.net.toFixed(2)),
    winPct: x.count ? Number(((x.wins / x.count) * 100).toFixed(0)) : 0
  }));

  return {
    byTimeWindow: fin(windows),
    byStrength: fin(Array.from(strengths.values())),
    byTag: fin(Array.from(tagStats.values())).sort((a, b) => b.count - a.count)
  };
}

/**
 * Render Cumulative Equity Curve + Docked Drawdown Strip on a HiDPI HTML5 Canvas
 * directly inside the Trade Manager view.
 */
export function renderLedgerEquityDrawdownCanvas(canvas, summary) {
  if (!canvas || !summary) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(300, Math.round(rect.width || 680));
  const H = Math.max(190, Math.round(rect.height || 215));
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cs = getComputedStyle(document.documentElement);
  const getVar = (v, fb) => (cs.getPropertyValue(v) || '').trim() || fb;
  const bg = getVar('--chart-bg', '#FFFFFF');
  const grid = getVar('--chart-grid', '#E2E8F0');
  const muted = getVar('--text-muted', '#64748B');
  const bull = getVar('--bull', '#059669');
  const bear = getVar('--bear', '#DC2626');
  const accent = getVar('--accent', '#1D4ED8');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const startCap = Number(summary.startingCapital) || 200000;
  const days = Array.isArray(summary.daysAsc) ? summary.daysAsc : [];
  const pts = [{ label: 'Start', equity: startCap, ddPct: 0, ddINR: 0 }];
  let peak = startCap, maxDdINR = 0, maxDdPct = 0;

  for (const d of days) {
    const eq = Number(d.closingEquity) || startCap;
    if (eq > peak) peak = eq;
    const ddINR = Math.min(0, eq - peak);
    const ddPct = peak > 0 ? (ddINR / peak) * 100 : 0;
    if (Math.abs(ddINR) > maxDdINR) maxDdINR = Math.abs(ddINR);
    if (Math.abs(ddPct) > maxDdPct) maxDdPct = Math.abs(ddPct);
    pts.push({ label: d.date.slice(5), equity: eq, ddPct, ddINR });
  }

  if (pts.length < 2) {
    ctx.fillStyle = muted;
    ctx.font = '600 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Close trades across trading days to plot your cumulative Equity & Drawdown curve.', W / 2, H / 2);
    return;
  }

  const padL = 12, padR = 66, padT = 18, padB = 22;
  const plotW = Math.max(120, W - padL - padR);
  const totalH = Math.max(100, H - padT - padB);
  const eqH = Math.round(totalH * 0.68);
  const ddTop = padT + eqH + 10;
  const ddH = Math.max(28, totalH - eqH - 10);

  const equities = pts.map((p) => p.equity);
  let minE = Math.min(startCap, ...equities);
  let maxE = Math.max(startCap, ...equities);
  const spanE = Math.max(500, maxE - minE);
  minE -= spanE * 0.1;
  maxE += spanE * 0.1;

  const xOf = (i) => padL + (i / Math.max(1, pts.length - 1)) * plotW;
  const yEq = (v) => padT + ((maxE - v) / (maxE - minE)) * eqH;
  const maxDdScale = Math.max(1, maxDdPct * 1.15);
  const yDd = (pct) => ddTop + (Math.abs(pct) / maxDdScale) * ddH;

  // Horizontal grid + baseline
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  for (let g = 0; g <= 3; g++) {
    const gy = Math.round(padT + (eqH * g) / 3) + 0.5;
    ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(padL + plotW, gy); ctx.stroke();
    const val = maxE - ((maxE - minE) * g) / 3;
    ctx.fillStyle = muted; ctx.font = '600 10px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
    ctx.fillText(fmtCompactINR(val, false), padL + plotW + 6, gy + 3);
  }

  // Starting Capital dashed line
  const yBase = Math.round(yEq(startCap)) + 0.5;
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = muted;
  ctx.beginPath(); ctx.moveTo(padL, yBase); ctx.lineTo(padL + plotW, yBase); ctx.stroke();
  ctx.restore();

  // Equity area fill + stroke
  const finalEq = pts[pts.length - 1].equity;
  const isUp = finalEq >= startCap;
  const lineCol = isUp ? bull : bear;

  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = xOf(i), y = yEq(p.equity);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.lineTo(xOf(pts.length - 1), padT + eqH);
  ctx.lineTo(xOf(0), padT + eqH);
  ctx.closePath();
  ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.13)';
  ctx.fill();

  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = xOf(i), y = yEq(p.equity);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = lineCol;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Points
  pts.forEach((p, i) => {
    ctx.fillStyle = i === 0 ? accent : (p.equity >= startCap ? bull : bear);
    ctx.beginPath();
    ctx.arc(xOf(i), yEq(p.equity), 3, 0, Math.PI * 2);
    ctx.fill();
  });

  // Drawdown Pane Separator & Fill
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(padL, ddTop); ctx.lineTo(padL + plotW, ddTop); ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(xOf(0), ddTop);
  pts.forEach((p, i) => ctx.lineTo(xOf(i), yDd(p.ddPct)));
  ctx.lineTo(xOf(pts.length - 1), ddTop);
  ctx.closePath();
  ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
  ctx.fill();

  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = xOf(i), y = yDd(p.ddPct);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = bear;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Drawdown right label & header stats
  ctx.fillStyle = bear;
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`-${maxDdPct.toFixed(1)}% DD`, padL + plotW + 6, ddTop + ddH - 2);

  ctx.fillStyle = muted;
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText(`EQUITY CURVE · Max DD: -₹${Math.round(maxDdINR).toLocaleString('en-IN')} (-${maxDdPct.toFixed(2)}%)`, padL + 4, 12);

  // Sparse X-axis dates
  const stepLbl = Math.max(1, Math.ceil(pts.length / 6));
  ctx.fillStyle = muted;
  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < pts.length; i += stepLbl) {
    ctx.fillText(pts[i].label, xOf(i), H - 6);
  }
  if ((pts.length - 1) % stepLbl !== 0) {
    ctx.fillText(pts[pts.length - 1].label, xOf(pts.length - 1), H - 6);
  }
}

/**
 * Render Time-of-Day & Trade Strength Heatmap Cards HTML
 */
export function renderJournalHeatmapsHTML(breakdowns) {
  if (!breakdowns) return '';
  const winCards = breakdowns.byTimeWindow.map((w) => {
    const tone = w.count === 0 ? '' : (w.net > 0 ? 'is-bull' : w.net < 0 ? 'is-bear' : '');
    return `
      <div class="j-heat-tile ${tone}">
        <div class="row" style="font-size:10.5px;">
          <strong class="num">${w.label}</strong>
          <span class="muted num">${w.count}T</span>
        </div>
        <div class="num ${w.net > 0 ? 'bull' : w.net < 0 ? 'bear' : 'muted'}" style="font-size:13.5px;font-weight:800;margin:3px 0;">
          ${w.count ? fmtCompactINR(w.net, true) : '--'}
        </div>
        <div class="muted" style="font-size:10px;">${w.sub}${w.count ? ` · ${w.winPct}% W` : ''}</div>
      </div>`;
  }).join('');

  const strCards = breakdowns.byStrength.map((s) => {
    const tone = s.count === 0 ? '' : (s.net > 0 ? 'is-bull' : s.net < 0 ? 'is-bear' : '');
    return `
      <div class="j-heat-tile ${tone}">
        <div class="row" style="font-size:11px;">
          <strong>${s.label}</strong>
          <span class="muted num">${s.wins}W/${s.losses}L</span>
        </div>
        <div class="num ${s.net > 0 ? 'bull' : s.net < 0 ? 'bear' : 'muted'}" style="font-size:13.5px;font-weight:800;margin:3px 0;">
          ${s.count ? fmtCompactINR(s.net, true) : '--'}
        </div>
        <div class="muted" style="font-size:10px;">${s.count ? `${s.count} trade(s) · ${s.winPct}% Win` : 'No trades yet'}</div>
      </div>`;
  }).join('');

  return `
    <div style="margin-bottom:10px;">
      <div class="muted" style="font-size:10.5px;font-weight:800;letter-spacing:0.04em;margin-bottom:6px;">TIME-OF-DAY PERFORMANCE HEATMAP (IST)</div>
      <div class="j-heat-grid-4">${winCards}</div>
    </div>
    <div>
      <div class="muted" style="font-size:10.5px;font-weight:800;letter-spacing:0.04em;margin-bottom:6px;">PERFORMANCE BY TRADE STRENGTH</div>
      <div class="j-heat-grid-3">${strCards}</div>
    </div>`;
}

/**
 * Render compact tag pills + Note button for any closed trade inside the Day Drill-Down
 */
export function renderTradeJournalBadgesHTML(trade) {
  const tags = Array.isArray(trade?.journal?.tags) ? trade.journal.tags : [];
  const note = String(trade?.journal?.note || '').trim();
  const tagMap = new Map(JOURNAL_RULE_TAGS.map((t) => [t.id, t]));
  const pills = tags.map((id) => {
    const def = tagMap.get(id) || { label: id, tone: 'neutral' };
    return `<span class="badge b-${def.tone}" style="font-size:9.5px;padding:2px 6px;">${def.label}</span>`;
  }).join('');
  const noteSnippet = note
    ? `<div class="muted" style="font-size:10.5px;margin-top:3px;font-style:italic;">📝 ${note.replace(/</g, '&lt;').slice(0, 120)}</div>`
    : '';
  return `
    <div class="flex" style="gap:4px;flex-wrap:wrap;margin-top:4px;align-items:center;">
      ${pills}
      <button class="btn btn-sm btn-ghost" style="padding:1px 7px;font-size:10px;" data-journal-edit="${trade.tradeId}">${(tags.length || note) ? '✎ Edit Note' : '+ Tag / Note'}</button>
    </div>
    ${noteSnippet}`;
}

/**
 * Build interactive modal HTML for 1-Tap Rule Tagging + Quick Trade Note
 */
export function buildJournalEditorModalHTML(trade) {
  const activeTags = new Set(Array.isArray(trade?.journal?.tags) ? trade.journal.tags : []);
  const noteVal = String(trade?.journal?.note || '').replace(/</g, '&lt;');
  const tagBtns = JOURNAL_RULE_TAGS.map((tg) => `
    <button type="button" class="chip-toggle ${activeTags.has(tg.id) ? 'on' : ''}" data-jtag-toggle="${tg.id}" style="font-size:11.5px;padding:5px 10px;">
      ${tg.label}
    </button>`).join('');
  return `
    <div style="margin-bottom:10px;">
      <div class="field-lbl" style="margin-bottom:6px;">1-Tap Rule &amp; Execution Tags (Saved to Cloudflare D1)</div>
      <div class="flex" style="flex-wrap:wrap;gap:6px;" id="j-tag-group">${tagBtns}</div>
    </div>
    <div>
      <label class="field-lbl">Trade Review Note</label>
      <textarea id="j-note-input" class="inp" rows="3" placeholder="e.g., Clean ORB wick retest with 1.8x Futures vol, booked 50% at T1...">${noteVal}</textarea>
    </div>`;
}
