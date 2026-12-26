// js/analytics-engine.js — v2.1.0
// Institutional Trading Analytics Engine (Gross vs Net P&L, Equity Curve, Drawdown, Streaks, Breakdowns)

function istDateKey(tsMs) {
  return new Date((tsMs || Date.now()) + 19800000).toISOString().slice(0, 10);
}

function getNet(t) {
  if (typeof t.netPnL === 'number' && Number.isFinite(t.netPnL)) return t.netPnL;
  const gross = Number(t.realizedPnL) || 0;
  const chg = Number(t.charges) || 0;
  return Number((gross - chg).toFixed(2));
}

function getGross(t) {
  return Number((Number(t.realizedPnL) || 0).toFixed(2));
}

function getCharges(t) {
  return Number((Number(t.charges) || 0).toFixed(2));
}

function getCanvasTheme() {
  if (typeof getComputedStyle === 'undefined' || typeof document === 'undefined') {
    return { bg: '#FFFFFF', grid: '#EEF1F5', text: '#64748B', bull: '#059669', bear: '#DC2626' };
  }
  const cs = getComputedStyle(document.documentElement);
  const g = (v, fb) => (cs.getPropertyValue(v) || '').trim() || fb;
  return {
    bg: g('--chart-bg', '#FFFFFF'),
    grid: g('--chart-grid', '#EEF1F5'),
    text: g('--chart-axis-text', '#64748B'),
    bull: g('--bull', '#059669'),
    bear: g('--bear', '#DC2626')
  };
}

export function computeAnalytics(closedTrades = [], startingCapital = 200000) {
  const sorted = [...closedTrades]
    .filter((t) => t && t.status === 'CLOSED')
    .sort((a, b) => (a.timestamps?.closedAt || 0) - (b.timestamps?.closedAt || 0));

  const totalTrades = sorted.length;
  let grossPnL = 0;
  let totalCharges = 0;
  let netPnL = 0;

  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let sumWins = 0;
  let sumLosses = 0;
  let rrSum = 0;
  let rrCount = 0;

  let curWinStreak = 0;
  let maxConsecutiveWins = 0;
  let curLossStreak = 0;
  let maxConsecutiveLosses = 0;

  let equity = startingCapital;
  let peakEquity = startingCapital;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;

  const equityCurve = [{ label: 'Start', timestamp: 0, netEquity: startingCapital, grossEquity: startingCapital }];
  let grossEquity = startingCapital;

  const dailyMap = new Map();
  const weeklyMap = new Map();
  const monthlyMap = new Map();
  const byStrategy = new Map();
  const byInstrument = new Map();
  const byDirection = {
    LONG: { trades: 0, wins: 0, grossPnL: 0, netPnL: 0, charges: 0 },
    SHORT: { trades: 0, wins: 0, grossPnL: 0, netPnL: 0, charges: 0 }
  };

  const nowMs = Date.now();
  const todayKey = istDateKey(nowMs);
  const weekCutoff = nowMs - 7 * 86400000;
  const monthPrefix = todayKey.slice(0, 7);

  let dailyNetPnL = 0;
  let weeklyNetPnL = 0;
  let monthlyNetPnL = 0;

  for (const t of sorted) {
    const gross = getGross(t);
    const chg = getCharges(t);
    const net = getNet(t);
    const closeTs = t.timestamps?.closedAt || t.timestamps?.updatedAt || Date.now();
    const dKey = istDateKey(closeTs);

    grossPnL += gross;
    totalCharges += chg;
    netPnL += net;

    if (dKey === todayKey) dailyNetPnL += net;
    if (closeTs >= weekCutoff) weeklyNetPnL += net;
    if (dKey.startsWith(monthPrefix)) monthlyNetPnL += net;

    if (net > 0) {
      wins++;
      sumWins += net;
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxConsecutiveWins) maxConsecutiveWins = curWinStreak;
    } else if (net < 0) {
      losses++;
      sumLosses += Math.abs(net);
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxConsecutiveLosses) maxConsecutiveLosses = curLossStreak;
    } else {
      breakeven++;
      curWinStreak = 0;
      curLossStreak = 0;
    }

    const initRiskPerUnit = Math.abs((t.originalEntry || 0) - (t.initialSL || 0));
    if (initRiskPerUnit > 0 && Number.isFinite(t.exitPrice)) {
      const move = t.direction === 'LONG' ? (t.exitPrice - t.originalEntry) : (t.originalEntry - t.exitPrice);
      rrSum += move / initRiskPerUnit;
      rrCount++;
    }

    equity += net;
    grossEquity += gross;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    equityCurve.push({
      label: `${dKey.slice(5)} ${t.instrument}`,
      timestamp: closeTs,
      netEquity: Number(equity.toFixed(2)),
      grossEquity: Number(grossEquity.toFixed(2)),
      tradeNet: net
    });

    dailyMap.set(dKey, Number(((dailyMap.get(dKey) || 0) + net).toFixed(2)));
    const mKey = dKey.slice(0, 7);
    monthlyMap.set(mKey, Number(((monthlyMap.get(mKey) || 0) + net).toFixed(2)));

    const dObj = new Date(closeTs + 19800000);
    const jan1 = new Date(Date.UTC(dObj.getUTCFullYear(), 0, 1));
    const wk = Math.ceil((((dObj - jan1) / 86400000) + jan1.getUTCDay() + 1) / 7);
    const wKey = `${dObj.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
    weeklyMap.set(wKey, Number(((weeklyMap.get(wKey) || 0) + net).toFixed(2)));

    const sKey = t.strategyId || 'UNKNOWN';
    if (!byStrategy.has(sKey)) byStrategy.set(sKey, { key: sKey, trades: 0, wins: 0, grossPnL: 0, charges: 0, netPnL: 0 });
    const sr = byStrategy.get(sKey);
    sr.trades++;
    if (net > 0) sr.wins++;
    sr.grossPnL = Number((sr.grossPnL + gross).toFixed(2));
    sr.charges = Number((sr.charges + chg).toFixed(2));
    sr.netPnL = Number((sr.netPnL + net).toFixed(2));

    const iKey = t.instrument || 'UNKNOWN';
    if (!byInstrument.has(iKey)) byInstrument.set(iKey, { key: iKey, trades: 0, wins: 0, grossPnL: 0, charges: 0, netPnL: 0 });
    const ir = byInstrument.get(iKey);
    ir.trades++;
    if (net > 0) ir.wins++;
    ir.grossPnL = Number((ir.grossPnL + gross).toFixed(2));
    ir.charges = Number((ir.charges + chg).toFixed(2));
    ir.netPnL = Number((ir.netPnL + net).toFixed(2));

    const dirBucket = t.direction === 'SHORT' ? byDirection.SHORT : byDirection.LONG;
    dirBucket.trades++;
    if (net > 0) dirBucket.wins++;
    dirBucket.grossPnL = Number((dirBucket.grossPnL + gross).toFixed(2));
    dirBucket.charges = Number((dirBucket.charges + chg).toFixed(2));
    dirBucket.netPnL = Number((dirBucket.netPnL + net).toFixed(2));
  }

  const winRate = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(2)) : 0;
  const avgWin = wins > 0 ? Number((sumWins / wins).toFixed(2)) : 0;
  const avgLoss = losses > 0 ? Number((sumLosses / losses).toFixed(2)) : 0;
  const profitFactor = sumLosses > 0 ? Number((sumWins / sumLosses).toFixed(2)) : (sumWins > 0 ? Infinity : 0);
  const avgRR = rrCount > 0 ? Number((rrSum / rrCount).toFixed(2)) : 0;

  return {
    totalTrades, wins, losses, breakeven,
    grossPnL: Number(grossPnL.toFixed(2)),
    totalCharges: Number(totalCharges.toFixed(2)),
    netPnL: Number(netPnL.toFixed(2)),
    dailyNetPnL: Number(dailyNetPnL.toFixed(2)),
    weeklyNetPnL: Number(weeklyNetPnL.toFixed(2)),
    monthlyNetPnL: Number(monthlyNetPnL.toFixed(2)),
    winRate, profitFactor, avgWin, avgLoss, avgRR,
    maxDrawdown: Number(maxDrawdown.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    maxConsecutiveWins, maxConsecutiveLosses,
    equityCurve,
    dailySeries: Array.from(dailyMap.entries()).map(([date, pnl]) => ({ date, pnl })),
    weeklySeries: Array.from(weeklyMap.entries()).map(([week, pnl]) => ({ week, pnl })),
    monthlySeries: Array.from(monthlyMap.entries()).map(([month, pnl]) => ({ month, pnl })),
    byStrategy: Array.from(byStrategy.values()).sort((a, b) => b.netPnL - a.netPnL),
    byInstrument: Array.from(byInstrument.values()).sort((a, b) => b.netPnL - a.netPnL),
    byDirection
  };
}

export function renderEquityCanvas(canvas, equityCurve = []) {
  if (!canvas) return;
  const th = getCanvasTheme();
  const ctx = canvas.getContext('2d');
  const w = Math.max(280, canvas.parentElement?.clientWidth || 500);
  const h = 220;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, w, h);

  if (equityCurve.length < 2) {
    ctx.fillStyle = th.text;
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Close at least 1 trade to render Equity Curve.', w / 2, h / 2);
    return;
  }

  const padL = 62, padR = 16, padT = 16, padB = 26;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const vals = equityCurve.flatMap((p) => [p.netEquity, p.grossEquity]);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (maxV === minV) { minV -= 500; maxV += 500; }
  const margin = (maxV - minV) * 0.1;
  minV -= margin;
  maxV += margin;

  const yOf = (v) => padT + ((maxV - v) / (maxV - minV)) * ph;
  const xOf = (i) => padL + (i / (equityCurve.length - 1)) * pw;

  ctx.strokeStyle = th.grid;
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = th.text;
  ctx.textAlign = 'right';
  for (let r = 0; r <= 4; r++) {
    const y = padT + (ph / 4) * r;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    const v = maxV - ((maxV - minV) / 4) * r;
    ctx.fillText(`₹${Math.round(v).toLocaleString('en-IN')}`, padL - 6, y + 3);
  }

  ctx.save();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  equityCurve.forEach((p, i) => {
    const x = xOf(i), y = yOf(p.grossEquity);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();

  const lastNet = equityCurve[equityCurve.length - 1].netEquity;
  const startNet = equityCurve[0].netEquity;
  const strokeCol = lastNet >= startNet ? th.bull : th.bear;
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 2;
  ctx.beginPath();
  equityCurve.forEach((p, i) => {
    const x = xOf(i), y = yOf(p.netEquity);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.lineTo(xOf(equityCurve.length - 1), padT + ph);
  ctx.lineTo(xOf(0), padT + ph);
  ctx.closePath();
  ctx.fillStyle = lastNet >= startNet ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)';
  ctx.fill();
}

export function renderDailyPnLCanvas(canvas, dailySeries = []) {
  if (!canvas) return;
  const th = getCanvasTheme();
  const ctx = canvas.getContext('2d');
  const w = Math.max(280, canvas.parentElement?.clientWidth || 500);
  const h = 220;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, w, h);

  if (!dailySeries.length) {
    ctx.fillStyle = th.text;
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No closed daily P&L records yet.', w / 2, h / 2);
    return;
  }

  const padL = 58, padR = 16, padT = 16, padB = 28;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const maxAbs = Math.max(100, ...dailySeries.map((d) => Math.abs(d.pnl)));
  const zeroY = padT + ph / 2;

  ctx.strokeStyle = th.grid;
  ctx.beginPath();
  ctx.moveTo(padL, zeroY);
  ctx.lineTo(w - padR, zeroY);
  ctx.stroke();

  const barStep = pw / dailySeries.length;
  const barW = Math.max(6, Math.min(36, barStep * 0.62));
  ctx.font = '500 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';

  dailySeries.forEach((d, idx) => {
    const cx = padL + (idx + 0.5) * barStep;
    const bh = (Math.abs(d.pnl) / maxAbs) * (ph / 2 - 8);
    ctx.fillStyle = d.pnl >= 0 ? th.bull : th.bear;
    const y = d.pnl >= 0 ? zeroY - bh : zeroY;
    ctx.fillRect(cx - barW / 2, y, barW, Math.max(2, bh));
    ctx.fillStyle = th.text;
    ctx.fillText(d.date.slice(5), cx, h - 8);
  });
}

const _csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function _fmtCsvIST(ts, includeSec = true) {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts + 19800000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return includeSec ? `${dd}-${mm}-${yyyy} ${hh}:${mi}:${ss}` : `${dd}-${mm}-${yyyy} ${hh}:${mi}`;
}

function _fmtCsvISTDate(ts) {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts + 19800000);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
}

function _fmtCsvISTTime(ts) {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts + 19800000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

export function buildTradesCSV(trades = [], liveMarkFn = null) {
  const headers = [
    'Opened (IST)', 'Closed (IST)', 'Trade ID', 'Mode', 'Structure',
    'Underlying', 'Instrument', 'Strategy', 'Direction',
    'Entry', 'Exit / LTP', 'Qty (Exec)', 'Qty (Rem)',
    'Spot Entry', 'Spot SL', 'Spread Legs',
    'Gross / Live P&L', 'Charges', 'Net P&L', 'Status / Exit Reason'
  ];
  const rows = trades.map((t) => {
    const isClosed = t.status === 'CLOSED';
    const markPx = !isClosed && typeof liveMarkFn === 'function' ? liveMarkFn(t) : (t.exitPrice ?? t.lastMarkedPrice ?? '');
    const grossVal = isClosed ? getGross(t) : (t.liveUnrealizedPnL ?? 0);
    const chargesVal = getCharges(t);
    const netVal = isClosed ? getNet(t) : Number((grossVal - chargesVal).toFixed(2));
    const legsStr = Array.isArray(t.legs) && t.legs.length
      ? t.legs.map((l) => `${l.side} ${l.strike}${l.optionType} @${l.entryPrice}->${l.exitPrice ?? l.lastLtp ?? ''}`).join(' | ')
      : '';
    return [
      _fmtCsvIST(t.timestamps?.openedAt),
      isClosed ? _fmtCsvIST(t.timestamps?.closedAt) : 'OPEN',
      t.tradeId,
      t.executionMode || 'PAPER',
      t.structureType || 'SINGLE_OPT',
      t.underlying || t.instrument,
      t.instrument,
      t.strategyId,
      t.direction,
      t.originalEntry,
      markPx,
      t.executedQuantity,
      t.remainingQuantity ?? 0,
      t.spotTracking?.spotEntry ?? t.underlyingEntryRef ?? '',
      t.spotTracking?.currentSpotSL ?? t.currentSL ?? '',
      legsStr,
      grossVal,
      chargesVal,
      netVal,
      t.exitReason || t.status
    ].map(_csvEsc).join(',');
  });
  return '\uFEFF' + [headers.map(_csvEsc).join(','), ...rows].join('\r\n');
}

export function buildSignalsCSV(signals = [], enrichFn = null) {
  const headers = [
    'Signal Date (IST)', 'Candle Close (IST)', 'Entry Time (IST)',
    'Instrument', 'Strategy', 'Setup', 'Direction', 'Tier', 'Quality',
    'Spot Entry', 'Spot SL', 'Spot T1', 'Spot T2', 'Spot T3', 'Spot R:R',
    'Option Contract', 'Option Live LTP', 'Option Entry (Greeks)', 'Option SL',
    'Option T1', 'Option T2', 'Option T3', 'Est Risk/Lot (INR)',
    'Delta', 'Gamma', 'Theta', 'IV%', 'Vol Ratio', 'OI Confirm', 'Scenario', 'Status'
  ];
  const rows = signals.map((s) => {
    const closeMs = s.signalCloseTime || (s.timestamp + 300000);
    const entryMs = s.entryTime || (closeMs + 1000);
    const extra = typeof enrichFn === 'function' ? (enrichFn(s) || {}) : {};
    const gk = extra.gk || null;
    return [
      _fmtCsvISTDate(entryMs),
      _fmtCsvISTTime(closeMs),
      _fmtCsvISTTime(entryMs),
      s.instrument,
      s.strategyId || 'SUPERTREND_PRO_V2',
      s.setup || '',
      s.direction,
      s.tier || '',
      s.quality?.label || '',
      s.entry,
      s.sl,
      s.t1,
      s.t2,
      s.t3,
      s.riskReward || '',
      gk ? `${gk.leg.strike} ${gk.leg.optionType}` : `${s.refStrike || ''} ${s.optionBias || ''}`.trim(),
      gk ? gk.ltp : '',
      gk ? gk.optEntry : '',
      gk ? gk.optSL : '',
      gk ? gk.optT1 : '',
      gk ? gk.optT2 : '',
      gk ? gk.optT3 : '',
      gk ? gk.estRiskPerLot : '',
      gk ? gk.delta : '',
      gk ? gk.gamma : '',
      gk ? gk.theta : '',
      gk ? gk.iv : '',
      s.quality?.volRatio ?? '',
      gk?.oiConfirm?.label || '',
      extra.scenario || '',
      extra.status || (s.confirmed ? 'CONFIRMED' : 'EARLY')
    ].map(_csvEsc).join(',');
  });
  return '\uFEFF' + [headers.map(_csvEsc).join(','), ...rows].join('\r\n');
}

export function buildScorecardCSV(rows = [], periodInfo = {}) {
  const headers = [
    'Entry Date & Time (IST)', 'Instrument', 'Strategy', 'Setup', 'Direction', 'Tier',
    'Spot Entry', 'Spot SL', 'Spot T1', 'Spot T2', 'Spot T3',
    'Spot Outcome', 'Spot Exit', 'Actual Spot Pts', 'Actual R', 'Spot MFE', 'Spot MAE',
    'Option Contract', 'DTE (d)', 'Delta', 'Theta/day',
    'Option Entry (INR)', 'Option Exit (INR)', 'Option Gross Pts',
    'Theta Decay (INR)', 'Charges+STT (INR)', 'Net Option P&L (INR)', 'Option ROI%',
    'Theta Trap', 'Duration (min)'
  ];
  const lines = rows.map((r) => [
    _fmtCsvIST(r.entryTime || r.timestamp),
    r.instrument,
    r.strategyId || 'SUPERTREND_PRO_V2',
    r.setup,
    r.direction,
    r.tier,
    r.predictedEntry,
    r.predictedSL,
    r.predictedT1,
    r.predictedT2,
    r.predictedT3,
    r.outcome,
    r.actualExitPrice,
    r.actualPts,
    r.actualR,
    r.mfePts,
    r.maePts,
    r.optContract,
    r.dteEntry,
    r.optDelta,
    r.optThetaDay,
    r.optEntryPx,
    r.optExitPx,
    r.optGrossPts,
    r.thetaBurnINR,
    r.optCostsINR,
    r.optNetINR,
    r.optRoiPct,
    r.isThetaTrap ? 'YES' : 'NO',
    r.durationMin
  ].map(_csvEsc).join(','));
  return '\uFEFF' + [headers.map(_csvEsc).join(','), ...lines].join('\r\n');
}

export function buildExecutionLogsCSV(logs = []) {
  const headers = ['Date & Time (IST)', 'Mode', 'Level', 'Action', 'Message'];
  const rows = logs.map((l) => [
    _fmtCsvIST(l.timestamp),
    l.mode || '',
    l.level || 'INFO',
    l.action || '',
    l.message || ''
  ].map(_csvEsc).join(','));
  return '\uFEFF' + [headers.map(_csvEsc).join(','), ...rows].join('\r\n');
}

export function buildOptionChainCSV(chain = null) {
  if (!chain || !Array.isArray(chain.rows)) return '';
  const headers = [
    'Symbol', 'Expiry', 'Spot',
    'CE OI', 'CE OI Chg', 'CE Vol', 'CE IV', 'CE Delta', 'CE Gamma', 'CE Theta', 'CE Bid', 'CE Ask', 'CE LTP',
    'STRIKE',
    'PE LTP', 'PE Bid', 'PE Ask', 'PE Theta', 'PE Gamma', 'PE Delta', 'PE IV', 'PE Vol', 'PE OI Chg', 'PE OI'
  ];
  const rows = chain.rows.map((r) => {
    const ce = r.ce || {}, pe = r.pe || {};
    return [
      chain.symbol, chain.expiry, chain.spot,
      ce.oi ?? '', ce.oiChg ?? '', ce.volume ?? '', ce.iv ?? '', ce.delta ?? '', ce.gamma ?? '', ce.theta ?? '', ce.bid ?? '', ce.ask ?? '', ce.ltp ?? '',
      r.strike,
      pe.ltp ?? '', pe.bid ?? '', pe.ask ?? '', pe.theta ?? '', pe.gamma ?? '', pe.delta ?? '', pe.iv ?? '', pe.volume ?? '', pe.oiChg ?? '', pe.oi ?? ''
    ].map(_csvEsc).join(',');
  });
  return '\uFEFF' + [headers.map(_csvEsc).join(','), ...rows].join('\r\n');
}
