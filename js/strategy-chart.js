// js/strategy-chart.js — Lazy-Loaded Strategy-Wise Visual Chart & SL/TP Risk-Reward Box Engine (v4.7.0)
// Dynamically imported ONLY when viewing Strategy Centre / Signals Replay or exporting a Strategy PNG (0KB boot cost!).

export const STRATEGY_CHART_META = Object.freeze({
  SUPERTREND_PRO_V2: { label: 'Supertrend Pro V2 (5m)', short: 'ST V2',     accent: '#1D4ED8', indicators: ['supertrend', 'ema8', 'ema21', 'ema200'] },
  ORB_930_935:       { label: '09:30–09:35 ORB (1m)',   short: 'ORB 1m',    accent: '#D97706', indicators: ['orb', 'ema8', 'ema13'] },
  VWAP_PRICE_ACTION: { label: 'VWAP Price Action (5m)', short: 'VWAP PA',   accent: '#7C3AED', indicators: ['vwap', 'ema8', 'ema13'] },
  HERO_ZERO_EXPIRY:  { label: '⚡ Hero-Zero 0-DTE',     short: 'Hero-Zero', accent: '#059669', indicators: ['vwap', 'ema8'] },
  ALL:               { label: 'All Strategies Combined', short: 'ALL STRAT', accent: '#0284C7', indicators: ['supertrend', 'vwap', 'ema8', 'orb'] }
});

function _drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function _getMinIST(ts) {
  const d = new Date(ts + 19800000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function _slotOfTs(ts, fallbackIdx = 0) {
  const mins = _getMinIST(ts);
  if (mins >= 550 && mins <= 940) return Math.max(0, Math.min(74, Math.floor((mins - 555) / 5)));
  return Math.max(0, Math.min(74, fallbackIdx));
}

function _fmtPx(v, dec = 1) {
  if (!Number.isFinite(Number(v))) return '--';
  return Number(v).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

function _fmtRsSigned(v) {
  const n = Number(v) || 0;
  return `${n >= 0 ? '+' : '-'}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
}

function _calcEma(vals = [], len = 8) {
  const out = [];
  if (!vals.length) return out;
  const k = 2 / (len + 1);
  let prev = vals[0];
  for (let i = 0; i < vals.length; i++) { prev = vals[i] * k + prev * (1 - k); out.push(prev); }
  return out;
}

function _calcVwap(bars = []) {
  const out = []; let cpv = 0, cv = 0, ctp = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (Number.isFinite(b.mappedVwap) && b.mappedVwap > 0) { out.push(b.mappedVwap); continue; }
    const tp = (b.high + b.low + b.close) / 3, v = Number(b.volume) || 0;
    if (v > 0) { cpv += tp * v; cv += v; }
    ctp += tp;
    out.push(cv > 0 ? (cpv / cv) : (ctp / (i + 1)));
  }
  return out;
}

/**
 * Core Strategy Chart Painter — shared between interactive DOM Canvas AND high-HD Portrait PNG Export!
 * Draws all 75 5m candles, auto-matched strategy indicators, and TradingView-style SL/TP Boxes up to T3 (with T1/T2 dashed dividers).
 */
function _paintStrategyChartPlot(ctx, {
  px, py, pw, ph, axisW,
  plotBars = [],
  rows = [],
  strategyId = 'SUPERTREND_PRO_V2',
  series = null,
  orbRange = null,
  precision = 1,
  theme = 'light'
}) {
  const isDark = theme === 'dark';
  const meta = STRATEGY_CHART_META[strategyId] || STRATEGY_CHART_META.ALL;
  const indSet = new Set(meta.indicators);

  const BG = isDark ? '#0F172A' : '#FFFFFF';
  const BORDER = isDark ? '#334155' : '#CBD5E1';
  const GRID = isDark ? '#1E293B' : '#EAF0F8';
  const VGRID = isDark ? '#172235' : '#F1F5F9';
  const MUTED = isDark ? '#94A3B8' : '#64748B';
  const BULL = '#059669';
  const BEAR = '#DC2626';

  const volH = Math.max(66, Math.round(ph * 0.13));
  const priceH = ph - volH - 12;

  _drawRoundedRect(ctx, px, py, pw, ph, 12);
  ctx.fillStyle = BG; ctx.fill();
  ctx.strokeStyle = BORDER; ctx.lineWidth = 1.5; ctx.stroke();

  if (!plotBars.length) {
    ctx.fillStyle = MUTED; ctx.font = '700 13px Inter, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('No 5-minute session bars loaded for this date. Click Fetch & Evaluate first.', px + pw / 2, py + ph / 2);
    return;
  }

  // Price bounds include ALL candle highs/lows AND ALL SL/T3 box bounds!
  const allP = [];
  plotBars.forEach((b) => { allP.push(b.high, b.low); });
  rows.forEach((r) => {
    if (Number.isFinite(r.predictedEntry)) allP.push(r.predictedEntry);
    if (Number.isFinite(r.predictedSL)) allP.push(r.predictedSL);
    if (Number.isFinite(r.predictedT3)) allP.push(r.predictedT3);
    if (Number.isFinite(r.actualExitPrice)) allP.push(r.actualExitPrice);
  });
  let minP = Math.min(...allP), maxP = Math.max(...allP);
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
    const c0 = plotBars[0].close || 25000; minP = c0 - 100; maxP = c0 + 100;
  }
  const padP = (maxP - minP) * 0.08;
  minP -= padP; maxP += padP;
  const yOf = (p) => py + 18 + ((maxP - p) / (maxP - minP)) * (priceH - 28);

  const TOTAL_SLOTS = 75;
  const leftPad = 12, rightPad = 12;
  const stepX = (pw - leftPad - rightPad) / TOTAL_SLOTS;
  const xOfSlot = (s) => px + leftPad + (s + 0.5) * stepX;
  const barSlots = plotBars.map((b, i) => _slotOfTs(b.time, i));
  const xOfBar = (i) => xOfSlot(barSlots[i] ?? i);

  ctx.save();
  _drawRoundedRect(ctx, px, py, pw, ph, 12);
  ctx.clip();

  // Horizontal grid + Volume separator
  ctx.strokeStyle = GRID; ctx.lineWidth = 1;
  for (let g = 1; g < 8; g++) {
    const gy = Math.round(py + (priceH * g) / 8) + 0.5;
    ctx.beginPath(); ctx.moveTo(px, gy); ctx.lineTo(px + pw, gy); ctx.stroke();
  }
  const volTop = py + priceH + 6;
  ctx.strokeStyle = BORDER; ctx.beginPath(); ctx.moveTo(px, volTop); ctx.lineTo(px + pw, volTop); ctx.stroke();

  // Fixed Hourly Vertical Gridlines (09:15..15:15 IST)
  const HOUR_TICKS = [
    { slot: 0, lbl: '09:15' }, { slot: 12, lbl: '10:15' }, { slot: 24, lbl: '11:15' },
    { slot: 36, lbl: '12:15' }, { slot: 48, lbl: '13:15' }, { slot: 60, lbl: '14:15' }, { slot: 72, lbl: '15:15' }
  ];
  ctx.strokeStyle = VGRID;
  HOUR_TICKS.forEach((tk) => {
    const vx = Math.round(xOfSlot(tk.slot)) + 0.5;
    ctx.beginPath(); ctx.moveTo(vx, py); ctx.lineTo(vx, py + ph); ctx.stroke();
  });

  // 1. Optional ORB 09:30-09:35 Shaded Range Box
  if (indSet.has('orb')) {
    const orbIdx = plotBars.findIndex((b) => _getMinIST(b.time) === 570);
    const oHi = Number.isFinite(orbRange?.high) ? orbRange.high : (orbIdx >= 0 ? plotBars[orbIdx].high : null);
    const oLo = Number.isFinite(orbRange?.low) ? orbRange.low : (orbIdx >= 0 ? plotBars[orbIdx].low : null);
    if (Number.isFinite(oHi) && Number.isFinite(oLo)) {
      const startSlot = orbIdx >= 0 ? barSlots[orbIdx] : 3;
      const ox0 = xOfSlot(startSlot) - stepX * 0.45;
      const ox1 = px + pw - rightPad;
      const yOh = yOf(oHi), yOl = yOf(oLo), yMid = yOf((oHi + oLo) / 2);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.10)';
      ctx.fillRect(ox0, yOh, Math.max(8, ox1 - ox0), Math.max(4, yOl - yOh));
      ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(217, 119, 6, 0.72)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(ox0, yOh); ctx.lineTo(ox1, yOh); ctx.moveTo(ox0, yOl); ctx.lineTo(ox1, yOl); ctx.stroke();
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.4)';
      ctx.beginPath(); ctx.moveTo(ox0, yMid); ctx.lineTo(ox1, yMid); ctx.stroke();
      ctx.setLineDash([]);
      _drawRoundedRect(ctx, ox0 + 2, Math.max(py + 34, yOh - 16), 58, 14, 4);
      ctx.fillStyle = '#FEF3C7'; ctx.fill();
      ctx.fillStyle = '#B45309'; ctx.font = '800 9px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
      ctx.fillText('ORB 9:30', ox0 + 31, Math.max(py + 34, yOh - 16) + 10);
    }
  }

  // 2. TRADINGVIEW-STYLE SL / TP RISK-REWARD BOXES (Drawn UNDER Candlesticks so price action shines clearly!)
  const placedOutcomePills = [];
  const boxDescriptors = [];
  for (const r of rows) {
    const entSlot = _slotOfTs(r.timestamp || r.entryTime, 0);
    const rawExSlot = _slotOfTs(r.exitTime || r.timestamp, Math.min(74, entSlot + 4));
    const exSlot = Math.max(entSlot + 2, Math.min(74, rawExSlot));
    const x0 = xOfSlot(entSlot) - stepX * 0.35;
    const x1 = xOfSlot(exSlot) + stepX * 0.35;
    const bw = Math.max(stepX * 2.4, x1 - x0);

    const yE = yOf(r.predictedEntry);
    const ySL = yOf(r.predictedSL);
    const yT1 = yOf(r.predictedT1);
    const yT2 = yOf(r.predictedT2);
    const yT3 = yOf(r.predictedT3);
    const yEx = yOf(r.actualExitPrice ?? r.predictedEntry);

    // Risk Zone (Entry -> SL, translucent red)
    const riskTop = Math.min(yE, ySL), riskH = Math.max(3, Math.abs(ySL - yE));
    ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
    ctx.fillRect(x0, riskTop, bw, riskH);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x0, ySL); ctx.lineTo(x0 + bw, ySL); ctx.stroke();

    // Reward Zone (Entry -> T3, translucent green)
    const rewTop = Math.min(yE, yT3), rewH = Math.max(4, Math.abs(yT3 - yE));
    ctx.fillStyle = 'rgba(16, 185, 129, 0.13)';
    ctx.fillRect(x0, rewTop, bw, rewH);
    ctx.strokeStyle = 'rgba(5, 150, 105, 0.82)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x0, yT3); ctx.lineTo(x0 + bw, yT3); ctx.stroke();

    // Outer subtle vertical brackets
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.3)' : 'rgba(100,116,139,0.28)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, Math.min(riskTop, rewTop)); ctx.lineTo(x0, Math.max(riskTop + riskH, rewTop + rewH));
    ctx.moveTo(x0 + bw, Math.min(riskTop, rewTop)); ctx.lineTo(x0 + bw, Math.max(riskTop + riskH, rewTop + rewH));
    ctx.stroke();

    // Entry midline (blue solid)
    ctx.strokeStyle = '#2563EB'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x0, yE); ctx.lineTo(x0 + bw, yE); ctx.stroke();

    // Internal T1 & T2 dashed milestone dividers inside the T3 Reward Box!
    const hitLvl = String(r.highestTarget || 'NONE').toUpperCase();
    const t1Hit = ['T1', 'T2', 'T3'].includes(hitLvl);
    const t2Hit = ['T2', 'T3'].includes(hitLvl);
    const t3Hit = hitLvl === 'T3';

    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = t1Hit ? 'rgba(5, 150, 105, 0.95)' : 'rgba(16, 185, 129, 0.52)'; ctx.lineWidth = t1Hit ? 1.5 : 1;
    ctx.beginPath(); ctx.moveTo(x0, yT1); ctx.lineTo(x0 + bw, yT1); ctx.stroke();

    ctx.strokeStyle = t2Hit ? 'rgba(5, 150, 105, 0.95)' : 'rgba(16, 185, 129, 0.52)'; ctx.lineWidth = t2Hit ? 1.5 : 1;
    ctx.beginPath(); ctx.moveTo(x0, yT2); ctx.lineTo(x0 + bw, yT2); ctx.stroke();
    ctx.setLineDash([]);

    // Compact inline labels inside box right edge (SL / T1 / T2 / T3)
    if (bw >= 34) {
      ctx.font = '700 8.5px "JetBrains Mono", monospace'; ctx.textAlign = 'right';
      ctx.fillStyle = '#B91C1C'; ctx.fillText('SL', x0 + bw - 3, ySL + (r.direction === 'LONG' ? -3 : 9));
      ctx.fillStyle = t1Hit ? '#047857' : '#10B981'; ctx.fillText(t1Hit ? 'T1✓' : 'T1', x0 + bw - 3, yT1 - 2);
      ctx.fillStyle = t2Hit ? '#047857' : '#10B981'; ctx.fillText(t2Hit ? 'T2✓' : 'T2', x0 + bw - 3, yT2 - 2);
      ctx.fillStyle = t3Hit ? '#047857' : '#059669'; ctx.fillText(t3Hit ? 'T3✓' : 'T3', x0 + bw - 3, yT3 + (r.direction === 'LONG' ? 9 : -3));
    }

    boxDescriptors.push({ r, x0, x1: x0 + bw, yE, yEx, yTop: Math.min(riskTop, rewTop), yBot: Math.max(riskTop + riskH, rewTop + rewH) });
  }

  // 3. Docked Volume Pane
  const hasVol = plotBars.some((b) => (Number(b.volume) || 0) > 0);
  ctx.fillStyle = MUTED; ctx.font = '700 9.5px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
  ctx.fillText(hasVol ? 'VOL' : 'RANGE', px + 8, volTop + 12);
  const volVals = plotBars.map((b) => hasVol ? (Number(b.volume) || 0) : Math.max(1, b.high - b.low));
  const maxV = Math.max(1, ...volVals), vBW = Math.max(2, stepX * 0.62);
  for (let i = 0; i < plotBars.length; i++) {
    const xc = xOfBar(i), vh = Math.max(2, (volVals[i] / maxV) * (volH - 20));
    ctx.fillStyle = plotBars[i].close >= plotBars[i].open ? 'rgba(16, 185, 129, 0.44)' : 'rgba(239, 68, 68, 0.44)';
    ctx.fillRect(xc - vBW / 2, py + ph - 4 - vh, vBW, vh);
  }

  // 4. All 75 5-Min Candlesticks
  const bodyW = Math.max(3, Math.min(9, stepX * 0.64));
  for (let i = 0; i < plotBars.length; i++) {
    const b = plotBars[i], xc = Math.round(xOfBar(i)) + 0.5, col = b.close >= b.open ? BULL : BEAR;
    ctx.strokeStyle = col; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(xc, yOf(b.high)); ctx.lineTo(xc, yOf(b.low)); ctx.stroke();
    const yT = yOf(Math.max(b.open, b.close)), yB = yOf(Math.min(b.open, b.close));
    ctx.fillStyle = col; ctx.fillRect(xc - bodyW / 2, yT, bodyW, Math.max(2, yB - yT));
  }

  // 5. Auto-Matched Strategy Indicators
  const closes = plotBars.map((b) => b.close);
  const drawCurve = (arr, color, lw = 1.7) => {
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath();
    let started = false;
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) { started = false; continue; }
      const xi = xOfBar(i), yi = yOf(arr[i]);
      if (!started) { ctx.moveTo(xi, yi); started = true; } else ctx.lineTo(xi, yi);
    }
    ctx.stroke();
  };
  const legendItems = [];
  if (indSet.has('ema200') && Array.isArray(series?.ema200)) {
    drawCurve(series.ema200, isDark ? '#94A3B8' : '#475569', 1.4);
    legendItems.push({ t: '— EMA200', c: isDark ? '#94A3B8' : '#475569' });
  }
  if (indSet.has('ema21')) {
    drawCurve(Array.isArray(series?.ema21) ? series.ema21 : _calcEma(closes, 21), '#F59E0B', 1.5);
    legendItems.push({ t: '— EMA21', c: '#D97706' });
  }
  if (indSet.has('ema13')) {
    drawCurve(_calcEma(closes, 13), '#0891B2', 1.6);
    legendItems.push({ t: '— EMA13', c: '#0891B2' });
  }
  if (indSet.has('ema8')) {
    drawCurve(_calcEma(closes, 8), '#2563EB', 1.8);
    legendItems.push({ t: '— EMA8', c: '#2563EB' });
  }
  if (indSet.has('vwap')) {
    drawCurve(_calcVwap(plotBars), '#7C3AED', 2.0);
    legendItems.push({ t: '— VWAP', c: '#7C3AED' });
  }
  if (indSet.has('supertrend') && Array.isArray(series?.supertrend) && Array.isArray(series?.stDir)) {
    for (let i = 1; i < plotBars.length; i++) {
      const v0 = series.supertrend[i - 1], v1 = series.supertrend[i];
      if (!Number.isFinite(v0) || !Number.isFinite(v1)) continue;
      ctx.strokeStyle = series.stDir[i] === 1 ? BULL : BEAR;
      ctx.lineWidth = 2.0;
      ctx.beginPath(); ctx.moveTo(xOfBar(i - 1), yOf(v0)); ctx.lineTo(xOfBar(i), yOf(v1)); ctx.stroke();
    }
    legendItems.push({ t: '— ST(10,3)', c: BULL });
  }

  // 6. Entry Triangles, Exit Dots & Staggered Outcome Pills ON TOP of candles!
  boxDescriptors.forEach(({ r, x0, x1, yE, yEx, yTop, yBot }) => {
    const isLong = r.direction === 'LONG';
    const isWin = (Number(r.actualPts) || 0) > 0;
    const fg = isWin ? '#047857' : '#B91C1C';
    const bg = isWin ? '#D1FAE5' : '#FEE2E2';
    const ol = isWin ? '#059669' : '#DC2626';

    // Entry marker triangle
    ctx.fillStyle = isLong ? BULL : BEAR;
    ctx.beginPath();
    if (isLong) {
      ctx.moveTo(x0 + 4, yE - 5); ctx.lineTo(x0 - 1, yE + 5); ctx.lineTo(x0 + 9, yE + 5);
    } else {
      ctx.moveTo(x0 + 4, yE + 5); ctx.lineTo(x0 - 1, yE - 5); ctx.lineTo(x0 + 9, yE - 5);
    }
    ctx.closePath(); ctx.fill();

    // Exit dot
    ctx.fillStyle = ol;
    ctx.beginPath(); ctx.arc(x1 - 2, yEx, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1.2; ctx.stroke();

    // Outcome Pill
    const shortOut = String(r.outcome || 'EXIT').replace('HIT_', '').replace('SL_HIT', 'SL').replace('EOD_CLOSE', 'EOD').slice(0, 10);
    const ptsStr = `${r.actualPts >= 0 ? '+' : ''}${Math.round(r.actualPts)}pt`;
    const rStr = Number.isFinite(r.actualR) ? ` (${r.actualR >= 0 ? '+' : ''}${r.actualR.toFixed(1)}R)` : '';
    const lbl = `${shortOut} ${ptsStr}${rStr}`;
    ctx.font = '800 10px "JetBrains Mono", monospace';
    const tw = ctx.measureText(lbl).width + 14;
    const bx = Math.max(px + 6, Math.min(px + pw - tw - 6, (x0 + x1) / 2 - tw / 2));
    let by = isLong ? Math.max(py + 36, yTop - 22) : Math.min(py + priceH - 22, yBot + 4);
    for (let tries = 0; tries < 5; tries++) {
      const hit = placedOutcomePills.some((p) => !(bx + tw + 4 < p.x || bx > p.x + p.w + 4 || by + 20 < p.y || by > p.y + 20));
      if (!hit) break;
      by = isLong ? Math.max(py + 36, by - 21) : Math.min(py + priceH - 22, by + 21);
    }
    placedOutcomePills.push({ x: bx, y: by, w: tw });
    _drawRoundedRect(ctx, bx, by, tw, 18, 5);
    ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = ol; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = fg; ctx.textAlign = 'left';
    ctx.fillText(lbl, bx + 7, by + 12.5);
  });

  // Top-left Indicator Legend Pill
  let legW = 92;
  ctx.font = '700 10.5px "JetBrains Mono", monospace';
  legendItems.forEach((it) => { legW += ctx.measureText(it.t).width + 14; });
  _drawRoundedRect(ctx, px + 10, py + 8, Math.min(pw - 20, legW), 22, 6);
  ctx.fillStyle = isDark ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.93)'; ctx.fill();
  ctx.strokeStyle = BORDER; ctx.lineWidth = 1; ctx.stroke();
  let lx = px + 18;
  ctx.textAlign = 'left';
  legendItems.forEach((it) => {
    ctx.fillStyle = it.c; ctx.fillText(it.t, lx, py + 23);
    lx += ctx.measureText(it.t).width + 14;
  });
  ctx.fillStyle = MUTED; ctx.fillText(`${plotBars.length}/75 5M`, lx, py + 23);
  ctx.restore();

  // X-Axis Time Labels
  ctx.font = '700 10.5px "JetBrains Mono", monospace'; ctx.fillStyle = MUTED; ctx.textAlign = 'center';
  HOUR_TICKS.forEach((tk) => ctx.fillText(tk.lbl, xOfSlot(tk.slot), py + ph + 15));

  // Right Price Axis Scale + Close Pill
  const axisX = px + pw + 8;
  ctx.font = '700 10.5px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
  for (let g = 0; g <= 7; g++) {
    const val = maxP - ((maxP - minP) * g) / 7;
    const gy = py + 18 + ((priceH - 28) * g) / 7;
    ctx.fillStyle = MUTED;
    ctx.fillText(_fmtPx(val, precision === 0 ? 0 : 1), axisX + 2, gy + 3);
  }
  const lastClose = plotBars[plotBars.length - 1].close;
  const yCls = yOf(lastClose);
  const bullDay = lastClose >= plotBars[0].open;
  _drawRoundedRect(ctx, axisX, yCls - 11, Math.max(76, axisW - 10), 22, 5);
  ctx.fillStyle = bullDay ? BULL : BEAR; ctx.fill();
  ctx.fillStyle = '#FFFFFF'; ctx.font = '800 10.5px "JetBrains Mono", monospace';
  ctx.fillText(`CLS ${_fmtPx(lastClose, 0)}`, axisX + 6, yCls + 3.5);
}

/**
 * Render Interactive Strategy-Wise Replay Canvas inside Strategy Centre DOM
 */
export function renderStrategyReplayCanvas({
  canvas,
  symbol = 'NIFTY',
  strategyId = 'SUPERTREND_PRO_V2',
  sessionDate = '',
  bars5m = [],
  rows = [],
  series = null,
  orbRange = null,
  precision = 1
}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(320, Math.round(rect.width || 900));
  const H = Math.max(340, Math.round(rect.height || 430));
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const curTheme = document.documentElement.getAttribute('data-theme') || 'light';
  const isDark = curTheme === 'dark' || curTheme === 'midnight';
  ctx.fillStyle = isDark ? '#0B1220' : '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  const axisW = 92;
  _paintStrategyChartPlot(ctx, {
    px: 8, py: 8, pw: W - axisW - 16, ph: H - 30, axisW,
    plotBars: bars5m, rows, strategyId, series, orbRange, precision,
    theme: isDark ? 'dark' : 'light'
  });
}

/**
 * Render High-HD Portrait Strategy Review PNG (`960×1420`) with SL/TP Boxes up to T3 & Trade Scorecard
 */
export function renderStrategyPosterPNGBlob({
  symbol = 'NIFTY',
  name = 'NIFTY 50',
  exchange = 'NSE',
  strategyId = 'SUPERTREND_PRO_V2',
  exitRule = 'PARTIAL_T1_TRAIL',
  sessionDate = '',
  bars5m = [],
  rows = [],
  series = null,
  orbRange = null,
  precision = 1,
  mode = 'PAPER'
}) {
  return new Promise((resolve, reject) => {
    try {
      const W = 960, H = 1420;
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      const meta = STRATEGY_CHART_META[strategyId] || STRATEGY_CHART_META.ALL;

      const wins = rows.filter((r) => (Number(r.actualPts) || 0) > 0).length;
      const losses = rows.filter((r) => (Number(r.actualPts) || 0) < 0).length;
      const winPct = rows.length ? Math.round((wins / rows.length) * 100) : 0;
      const sumPts = rows.reduce((s, r) => s + (Number(r.actualPts) || 0), 0);
      const sumNetINR = rows.reduce((s, r) => s + (Number(r.optNetINR) || 0), 0);
      const avgR = rows.length ? (rows.reduce((s, r) => s + (Number(r.actualR) || 0), 0) / rows.length) : 0;

      // Crisp White Outer Card
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);
      _drawRoundedRect(ctx, 10, 10, W - 20, H - 20, 22);
      ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 2; ctx.stroke();
      _drawRoundedRect(ctx, 12, 12, W - 24, 10, 6); ctx.fillStyle = meta.accent; ctx.fill();

      // Header Card
      const hx = 24, hy = 30, hw = W - 48, hh = 136;
      _drawRoundedRect(ctx, hx, hy, hw, hh, 14);
      ctx.fillStyle = '#F8FAFC'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1.6; ctx.stroke();

      const pillTxt = `STRATEGY REPLAY  |  ${meta.short.toUpperCase()} · SL/TP BOXES (UP TO T3)`;
      ctx.font = '800 12.5px Inter, sans-serif';
      const pillW = Math.min(hw - 260, ctx.measureText(pillTxt).width + 30);
      _drawRoundedRect(ctx, hx + 16, hy + 14, pillW, 28, 14);
      ctx.fillStyle = '#E0F2FE'; ctx.fill(); ctx.strokeStyle = meta.accent; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.fillStyle = meta.accent; ctx.textAlign = 'left';
      ctx.fillText(pillTxt, hx + 30, hy + 32.5);

      ctx.textAlign = 'right'; ctx.fillStyle = '#64748B'; ctx.font = '700 12.5px "JetBrains Mono", monospace';
      ctx.fillText(`${sessionDate || 'SESSION'} · ALL ${bars5m.length}/75 (5M) · ${mode}`, hx + hw - 16, hy + 32);

      ctx.textAlign = 'left'; ctx.fillStyle = '#0F172A'; ctx.font = '900 28px Inter, sans-serif';
      ctx.fillText(`${name || symbol} · ${meta.label}`, hx + 16, hy + 78);

      ctx.textAlign = 'right';
      ctx.fillStyle = sumNetINR >= 0 ? '#059669' : '#DC2626';
      ctx.font = '800 21px "JetBrains Mono", monospace';
      ctx.fillText(`${_fmtRsSigned(sumNetINR)}  (${sumPts >= 0 ? '+' : ''}${sumPts.toFixed(0)} pt)`, hx + hw - 16, hy + 78);

      const chips = [
        { t: `SIGNALS: ${rows.length} (${wins}W / ${losses}L · ${winPct}%)`, bg: winPct >= 50 ? '#DCFCE7' : '#FEF3C7', fg: winPct >= 50 ? '#047857' : '#B45309' },
        { t: `AVG R: ${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R`, bg: '#E0F2FE', fg: '#0369A1' },
        { t: `EXIT RULE: ${exitRule}`, bg: '#F1F5F9', fg: '#0F172A' }
      ];
      ctx.textAlign = 'left'; ctx.font = '700 11.5px "JetBrains Mono", monospace';
      let cx = hx + 16;
      for (const ch of chips) {
        const tw = ctx.measureText(ch.t).width + 18;
        _drawRoundedRect(ctx, cx, hy + 98, tw, 24, 7);
        ctx.fillStyle = ch.bg; ctx.fill(); ctx.fillStyle = ch.fg; ctx.fillText(ch.t, cx + 9, hy + 114);
        cx += tw + 8;
      }

      // Main 75-Candle Plot with SL/TP Boxes
      const axisW = 114;
      _paintStrategyChartPlot(ctx, {
        px: 24, py: hy + hh + 14, pw: W - 48 - axisW, ph: 910, axisW,
        plotBars: bars5m, rows, strategyId, series, orbRange, precision, theme: 'light'
      });

      // Bottom Trade-by-Trade Outcome Breakdown Card
      const fx = 24, fy = hy + hh + 14 + 910 + 28, fw = W - 48, fh = H - fy - 28;
      _drawRoundedRect(ctx, fx, fy, fw, fh, 14);
      ctx.fillStyle = '#F8FAFC'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = '#0F172A'; ctx.font = '800 13px Inter, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(`STRATEGY EXECUTION AUDIT (${meta.label.toUpperCase()} · ${rows.length} SIGNAL(S))`, fx + 16, fy + 24);

      if (!rows.length) {
        ctx.fillStyle = '#64748B'; ctx.font = '600 13px Inter, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('No confirmed signals fired by this strategy during this session (clean capital preservation).', fx + fw / 2, fy + fh / 2 + 10);
      } else {
        const shown = rows.slice(0, 6);
        const cw = (fw - 52) / 3, ch = 84;
        shown.forEach((r, idx) => {
          const rI = Math.floor(idx / 3), cI = idx % 3;
          const bx = fx + 16 + cI * (cw + 10), by = fy + 38 + rI * (ch + 10);
          const isWin = (Number(r.actualPts) || 0) > 0;
          _drawRoundedRect(ctx, bx, by, cw, ch, 9);
          ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = isWin ? 'rgba(16,185,129,0.55)' : 'rgba(239,68,68,0.5)'; ctx.lineWidth = 1.2; ctx.stroke();
          const dIst = new Date((r.entryTime || r.timestamp) + 19800000);
          const tmStr = `${String(dIst.getUTCHours()).padStart(2, '0')}:${String(dIst.getUTCMinutes()).padStart(2, '0')}`;
          ctx.fillStyle = r.direction === 'LONG' ? '#047857' : '#B91C1C';
          ctx.font = '800 11.5px "JetBrains Mono", monospace';
          ctx.fillText(`${tmStr} ${r.direction} · ${r.tier || 'NORM'}`, bx + 10, by + 19);
          _drawRoundedRect(ctx, bx + 10, by + 26, cw - 20, 20, 5);
          ctx.fillStyle = isWin ? '#D1FAE5' : '#FEE2E2'; ctx.fill();
          ctx.fillStyle = isWin ? '#047857' : '#B91C1C'; ctx.font = '800 10.5px "JetBrains Mono", monospace';
          ctx.fillText(`${r.outcome} · ${r.actualPts >= 0 ? '+' : ''}${Math.round(r.actualPts)}pt (${r.actualR >= 0 ? '+' : ''}${Number(r.actualR || 0).toFixed(1)}R)`, bx + 15, by + 39.5);
          ctx.fillStyle = '#475569'; ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillText(`E ${_fmtPx(r.predictedEntry, 0)} | SL ${_fmtPx(r.predictedSL, 0)} | T3 ${_fmtPx(r.predictedT3, 0)}`, bx + 10, by + 60);
          ctx.fillStyle = (Number(r.optNetINR) || 0) >= 0 ? '#047857' : '#B91C1C';
          ctx.fillText(`Est Opt Net: ${_fmtRsSigned(r.optNetINR || 0)} (${r.highestTarget || 'NONE'})`, bx + 10, by + 74);
        });
      }

      ctx.textAlign = 'center'; ctx.fillStyle = '#94A3B8'; ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText('SUPERTREND PRO WORKSTATION  ·  STRATEGY-WISE SL/TP BOX REPLAY  ·  ALL 75 × 5M CANDLES', W / 2, H - 14);

      canvas.toBlob((blob) => {
        if (blob) resolve({ blob, summary: { total: rows.length, wins, losses, winPct, sumPts, sumNetINR, avgR } });
        else reject(new Error('Strategy Chart PNG export failed.'));
      }, 'image/png', 1.0);
    } catch (err) {
      reject(err);
    }
  });
}

export function buildStrategyChartTelegramCaption({ symbol = 'NIFTY', strategyId = 'SUPERTREND_PRO_V2', sessionDate = '', exitRule = 'PARTIAL_T1_TRAIL', summary = {} }) {
  const meta = STRATEGY_CHART_META[strategyId] || STRATEGY_CHART_META.ALL;
  const net = Number(summary.sumNetINR) || 0;
  const pts = Number(summary.sumPts) || 0;
  const icon = net > 0 ? '🟢' : net < 0 ? '🔴' : '⚪';
  return [
    `${icon} <b>${symbol} · ${meta.label} · STRATEGY SL/TP CHART</b>`,
    `📊 <b>${summary.total || 0} Signals · ${summary.wins || 0}W/${summary.losses || 0}L (${summary.winPct || 0}%) · ${_fmtRsSigned(net)}</b>`,
    `📍 <b>Spot ${pts >= 0 ? '+' : ''}${pts.toFixed(0)} pts · Avg R ${Number(summary.avgR || 0) >= 0 ? '+' : ''}${Number(summary.avgR || 0).toFixed(2)}R</b>`,
    `────────────────────`,
    `Date: <code>${sessionDate || 'LATEST'}</code> · Exit Rule: <code>${exitRule}</code> · Boxes: <code>SL → T3 (T1/T2 lines)</code>`
  ].join('\n');
}
