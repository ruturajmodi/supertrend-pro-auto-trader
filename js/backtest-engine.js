// js/backtest-engine.js — v2.5.0
// Multi-Condition Historical Signal Backtester & SL Strategy Comparison Lab
// - Evaluates ALL selected SL models simultaneously on the exact same confirmed 5m Supertrend signals
// - Strict conservative intra-bar tie-breaking (SL checked BEFORE targets if both touched in same candle)
// - Supports exact trailing progression (T1->Cost, T2->T1, T3->Exit) OR fixed target comparison
// - Supports 15:15 IST intraday square-off, opposite-signal close-first exit, R-multiple vs Fixed-ATR targets
// - Computes Spot Points + realistic 1-Lot ATM Option Net ₹ (after brokerage/STT/slippage)

import {
  DEFAULT_STRATEGY_CONFIG,
  SL_MODELS,
  evaluateSupertrendStrategy,
  evaluateORB930Strategy,
  evaluateVwapPriceActionStrategy,
  computeStopLossForModel
} from './strategy-supertrend.js';
import { resampleToHTF } from './market-data.js';

export { SL_MODELS };

function getISTParts(tsMs) {
  const d = new Date(tsMs + 19800000);
  return {
    dateKey: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes()
  };
}

/**
 * Simulate a single SL strategy model across all confirmed signals on `bars`.
 */
export function simulateSLModel({
  slModelId,
  instrument,
  bars,
  signals,
  series,
  strategyCfg = {},
  options = {}
}) {
  const cfg = { ...DEFAULT_STRATEGY_CONFIG, ...strategyCfg };
  const targetMode = options.targetMode || 'R_MULTIPLE'; // 'R_MULTIPLE' | 'FIXED_ATR'
  const exitStyle = options.exitStyle || 'TRAIL_T1_T2_T3'; // 'TRAIL_T1_T2_T3' | 'FIXED_T1' | 'FIXED_T2' | 'FIXED_T3'
  const invalidPolicy = options.invalidPolicy || 'FALLBACK'; // 'FALLBACK' | 'SKIP'
  const eodSquareOff = options.eodSquareOff !== false;
  const eodMinutes = Number.isFinite(options.eodMinutes) ? options.eodMinutes : (15 * 60 + 15);
  const exitOnOpposite = options.exitOnOpposite !== false;
  const optionDelta = Number.isFinite(options.optionDelta) ? options.optionDelta : 0.50;
  const lots = Math.max(1, Number(options.lots) || 1);
  const lotSize = instrument?.lotSize || 65;
  const qty = lots * lotSize;
  const slippagePts = Number.isFinite(options.slippagePts) ? options.slippagePts : 1.0; // Round-trip spot-equivalent slippage
  const brokeragePerTrade = Number.isFinite(options.brokeragePerTrade) ? options.brokeragePerTrade : 65; // Brokerage + STT/taxes per round-trip lot

  const precision = instrument?.precision ?? 2;
  const r = (v) => Number(v.toFixed(precision));

  const trades = [];
  let skippedInvalid = 0;
  let skippedOverlap = 0;
  let fallbackCount = 0;
  let busyUntilBar = -1;

  // Map barIndex -> signal for opposite-signal lookup
  const sigByBar = new Map();
  for (const s of signals) sigByBar.set(s.barIndex, s);

  for (const sig of signals) {
    const i = sig.barIndex;
    if (!Number.isInteger(i) || i < 0 || i >= bars.length - 1) continue;
    if (i <= busyUntilBar) {
      skippedOverlap++;
      continue;
    }

    const isLong = sig.direction === 'LONG';
    const atrVal = series?.atr?.[i] ?? (sig.riskDistance / Math.max(0.1, cfg.slMult));
    const stVal = series?.st?.[i] ?? NaN;
    const emaFastVal = series?.emaFast?.[i] ?? NaN;

    const slCalc = computeStopLossForModel({
      slModel: slModelId,
      bars,
      i,
      isLong,
      atrVal,
      stVal,
      emaFastVal,
      slMult: cfg.slMult,
      invalidPolicy
    });

    if (!slCalc.ok) {
      skippedInvalid++;
      continue;
    }
    if (slCalc.fallbackUsed) fallbackCount++;

    const nextBar = bars[i + 1];
    const sameDayNext = nextBar && (getISTParts(nextBar.time).dateKey === getISTParts(bars[i].time).dateKey);
    const entryIdx = sameDayNext ? (i + 1) : i;
    const entry = r(sameDayNext ? nextBar.open : bars[i].close);
    let initialSL = r(slCalc.sl);
    let riskPts = r(isLong ? (entry - initialSL) : (initialSL - entry));
    if (!Number.isFinite(riskPts) || riskPts < Math.max(0.5, (atrVal || 1) * 0.2)) {
      riskPts = r(Math.max(slCalc.dist, (atrVal || 1) * 0.5));
      initialSL = r(isLong ? (entry - riskPts) : (entry + riskPts));
    }
    const targetUnit = targetMode === 'FIXED_ATR' ? slCalc.baselineDist : riskPts;

    const t1 = r(isLong ? entry + targetUnit * cfg.t1R : entry - targetUnit * cfg.t1R);
    const t2 = r(isLong ? entry + targetUnit * cfg.t2R : entry - targetUnit * cfg.t2R);
    const t3 = r(isLong ? entry + targetUnit * cfg.t3R : entry - targetUnit * cfg.t3R);

    let currentSL = initialSL;
    let hitT1 = false, hitT2 = false, hitT3 = false;
    let exitPrice = null, exitReason = null, exitBarIdx = bars.length - 1;
    const entryDay = getISTParts(bars[entryIdx].time).dateKey;
    const scanStart = sameDayNext ? entryIdx : (i + 1);

    for (let j = scanStart; j < bars.length; j++) {
      const b = bars[j];
      const { dateKey, minutes } = getISTParts(b.time);

      // Next-day gap safeguard if EOD square-off enabled
      if (eodSquareOff && dateKey !== entryDay) {
        exitPrice = r(bars[j - 1].close);
        exitReason = 'EOD_SQUARE_OFF';
        exitBarIdx = j - 1;
        break;
      }

      // 1. Conservative tie-breaker: ALWAYS check Stop-Loss BEFORE targets within the same bar
      const slHit = isLong ? b.low <= currentSL : b.high >= currentSL;
      if (slHit) {
        exitPrice = currentSL;
        exitReason = hitT2 ? 'TRAIL_SL_T1' : hitT1 ? 'TRAIL_SL_COST' : 'SL_HIT';
        exitBarIdx = j;
        break;
      }

      // 2. Check Target hits according to selected exitStyle
      if (exitStyle === 'FIXED_T1') {
        if (isLong ? b.high >= t1 : b.low <= t1) {
          hitT1 = true; exitPrice = t1; exitReason = 'T1_FIXED_EXIT'; exitBarIdx = j; break;
        }
      } else if (exitStyle === 'FIXED_T2') {
        if (isLong ? b.high >= t1 : b.low <= t1) hitT1 = true;
        if (isLong ? b.high >= t2 : b.low <= t2) {
          hitT1 = true; hitT2 = true; exitPrice = t2; exitReason = 'T2_FIXED_EXIT'; exitBarIdx = j; break;
        }
      } else if (exitStyle === 'FIXED_T3') {
        if (isLong ? b.high >= t1 : b.low <= t1) hitT1 = true;
        if (isLong ? b.high >= t2 : b.low <= t2) hitT2 = true;
        if (isLong ? b.high >= t3 : b.low <= t3) {
          hitT1 = true; hitT2 = true; hitT3 = true; exitPrice = t3; exitReason = 'T3_TARGET'; exitBarIdx = j; break;
        }
      } else {
        // Default exact Central Trade Manager rules: T1 -> Cost, T2 -> T1, T3 -> Full Exit
        if (isLong ? b.high >= t3 : b.low <= t3) {
          hitT1 = true; hitT2 = true; hitT3 = true;
          exitPrice = t3; exitReason = 'T3_TARGET'; exitBarIdx = j; break;
        }
        if ((isLong ? b.high >= t2 : b.low <= t2) && !hitT2) {
          hitT1 = true; hitT2 = true;
          currentSL = isLong ? Math.max(currentSL, t1) : Math.min(currentSL, t1);
        } else if ((isLong ? b.high >= t1 : b.low <= t1) && !hitT1) {
          hitT1 = true;
          currentSL = isLong ? Math.max(currentSL, entry) : Math.min(currentSL, entry);
        }
      }

      // 3. Opposite confirmed signal exit (close-first reversal rule)
      if (exitOnOpposite) {
        const opp = sigByBar.get(j);
        if (opp && opp.direction !== sig.direction) {
          exitPrice = r(b.close);
          exitReason = 'OPPOSITE_SIGNAL';
          exitBarIdx = j;
          break;
        }
      }

      // 4. Intraday 15:15 IST square-off
      if (eodSquareOff && minutes >= eodMinutes) {
        exitPrice = r(b.close);
        exitReason = 'EOD_SQUARE_OFF';
        exitBarIdx = j;
        break;
      }
    }

    if (exitPrice === null) {
      exitBarIdx = bars.length - 1;
      exitPrice = r(bars[exitBarIdx].close);
      exitReason = 'END_OF_DATA';
    }

    // If exited on opposite signal at bar j, allow that opposite signal at bar j to enter next!
    busyUntilBar = exitReason === 'OPPOSITE_SIGNAL' ? (exitBarIdx - 1) : exitBarIdx;

    const rawSpotPts = isLong ? (exitPrice - entry) : (entry - exitPrice);
    const netSpotPts = Number((rawSpotPts - slippagePts).toFixed(2));
    const rMultiple = riskPts > 0 ? Number((netSpotPts / riskPts).toFixed(2)) : 0;
    const grossINR = Number((rawSpotPts * optionDelta * qty).toFixed(2));
    const slipINR = Number((slippagePts * optionDelta * qty).toFixed(2));
    const chargesINR = Number((brokeragePerTrade * lots + slipINR).toFixed(2));
    const netINR = Number((grossINR - chargesINR).toFixed(2));

    trades.push({
      signalId: sig.id,
      entryBarIdx: i,
      exitBarIdx,
      entryTime: bars[i].time,
      exitTime: bars[exitBarIdx].time,
      barsHeld: Math.max(1, exitBarIdx - i),
      instrument: instrument.symbol,
      direction: sig.direction,
      optionBias: sig.optionBias,
      tier: sig.tier,
      setup: sig.setup,
      quality: sig.quality?.label || '--',
      entry,
      initialSL,
      finalSL: currentSL,
      riskPts,
      t1, t2, t3,
      hitT1, hitT2, hitT3,
      exitPrice,
      exitReason,
      rawSpotPts: Number(rawSpotPts.toFixed(2)),
      netSpotPts,
      rMultiple,
      grossINR,
      chargesINR,
      netINR,
      fallbackUsed: slCalc.fallbackUsed
    });
  }

  // Aggregate institutional metrics
  const totalTrades = trades.length;
  let wins = 0, losses = 0, breakeven = 0;
  let t1Hits = 0, t2Hits = 0, t3Hits = 0, slHits = 0;
  let sumNetPts = 0, sumNetINR = 0, sumGrossINR = 0, sumCharges = 0;
  let sumWinINR = 0, sumLossINR = 0, sumR = 0, sumSLPts = 0;
  let maxWinStreak = 0, maxLossStreak = 0, curW = 0, curL = 0;
  let eq = 0, peakEq = 0, maxDD = 0;
  const equityCurve = [{ idx: 0, time: bars[0]?.time || 0, cumINR: 0, cumPts: 0 }];
  let cumPts = 0;

  for (let k = 0; k < trades.length; k++) {
    const t = trades[k];
    if (t.hitT1) t1Hits++;
    if (t.hitT2) t2Hits++;
    if (t.hitT3) t3Hits++;
    if (t.exitReason === 'SL_HIT') slHits++;

    sumNetPts += t.netSpotPts;
    sumGrossINR += t.grossINR;
    sumCharges += t.chargesINR;
    sumNetINR += t.netINR;
    sumR += t.rMultiple;
    sumSLPts += t.riskPts;

    if (t.netINR > 1) {
      wins++; sumWinINR += t.netINR; curW++; curL = 0;
      if (curW > maxWinStreak) maxWinStreak = curW;
    } else if (t.netINR < -1) {
      losses++; sumLossINR += Math.abs(t.netINR); curL++; curW = 0;
      if (curL > maxLossStreak) maxLossStreak = curL;
    } else {
      breakeven++; curW = 0; curL = 0;
    }

    eq += t.netINR;
    cumPts += t.netSpotPts;
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq - eq;
    if (dd > maxDD) maxDD = dd;

    equityCurve.push({
      idx: k + 1,
      time: t.exitTime,
      cumINR: Number(eq.toFixed(2)),
      cumPts: Number(cumPts.toFixed(2))
    });
  }

  const winRate = totalTrades ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
  const t1Rate = totalTrades ? Number(((t1Hits / totalTrades) * 100).toFixed(1)) : 0;
  const t2Rate = totalTrades ? Number(((t2Hits / totalTrades) * 100).toFixed(1)) : 0;
  const t3Rate = totalTrades ? Number(((t3Hits / totalTrades) * 100).toFixed(1)) : 0;
  const slRate = totalTrades ? Number(((slHits / totalTrades) * 100).toFixed(1)) : 0;
  const profitFactor = sumLossINR > 0 ? Number((sumWinINR / sumLossINR).toFixed(2)) : (sumWinINR > 0 ? 99.9 : 0);
  const expectancyR = totalTrades ? Number((sumR / totalTrades).toFixed(2)) : 0;
  const avgSLPts = totalTrades ? Number((sumSLPts / totalTrades).toFixed(1)) : 0;

  // Composite robustness score (balances Net P&L, Profit Factor, Expectancy & Drawdown)
  const calmarLike = maxDD > 0 ? (sumNetINR / maxDD) : (sumNetINR > 0 ? 5 : -5);
  const rankScore = totalTrades === 0
    ? -999999
    : Number(((Math.min(5, profitFactor) * 25) + (expectancyR * 35) + (Math.max(-5, Math.min(10, calmarLike)) * 12) + (winRate * 0.25)).toFixed(2));

  const meta = SL_MODELS.find((m) => m.id === slModelId) || { id: slModelId, name: slModelId, short: slModelId, desc: '' };

  return {
    modelId: slModelId,
    name: meta.name,
    short: meta.short,
    group: meta.group,
    desc: meta.desc,
    metrics: {
      totalTrades, wins, losses, breakeven,
      skippedInvalid, skippedOverlap, fallbackCount,
      winRate, t1Rate, t2Rate, t3Rate, slRate,
      profitFactor, expectancyR, avgSLPts,
      netSpotPts: Number(sumNetPts.toFixed(1)),
      grossINR: Number(sumGrossINR.toFixed(2)),
      chargesINR: Number(sumCharges.toFixed(2)),
      netINR: Number(sumNetINR.toFixed(2)),
      maxDrawdownINR: Number(maxDD.toFixed(2)),
      maxWinStreak, maxLossStreak,
      rankScore
    },
    equityCurve,
    trades
  };
}

/**
 * Run ALL selected SL models on the exact same historical 5m bars & confirmed signals.
 */

function collectSignalsForBacktest(instrument, bars5m, htf, evalCfg, strategyFilter = 'SUPERTREND_PRO_V2') {
  const stRes = collectSignalsForBacktest(instrument, bars5m, htf, evalCfg, options.strategyFilter || 'SUPERTREND_PRO_V2');
  const sf = String(strategyFilter || 'SUPERTREND_PRO_V2').toUpperCase();
  if (sf === 'SUPERTREND_PRO_V2') return { signals: stRes.signals, series: stRes.series };
  if (sf === 'ORB_930_935') return { signals: evaluateORB930Strategy(instrument, bars5m, evalCfg).signals, series: stRes.series };
  if (sf === 'VWAP_PRICE_ACTION') return { signals: evaluateVwapPriceActionStrategy(instrument, bars5m, evalCfg).signals, series: stRes.series };
  const merged = [...stRes.signals, ...evaluateORB930Strategy(instrument, bars5m, evalCfg).signals, ...evaluateVwapPriceActionStrategy(instrument, bars5m, evalCfg).signals].sort((a, b) => a.timestamp - b.timestamp);
  return { signals: merged, series: stRes.series };
}

export function runMultiModelBacktest({
  instrument,
  bars5m,
  bars60m = null,
  strategyCfg = {},
  modelIds = null,
  options = {}
}) {
  if (!Array.isArray(bars5m) || bars5m.length < 30) {
    return { ok: false, reason: 'Need at least 30 historical 5m bars to run backtest.' };
  }
  const htf = Array.isArray(bars60m) && bars60m.length ? bars60m : resampleToHTF(bars5m, 60);
  // Always evaluate baseline signals once (exact same signal timestamps for every SL model)
  const evalCfg = { ...DEFAULT_STRATEGY_CONFIG, ...strategyCfg, slModel: 'ATR_BASELINE' };
  const stRes = collectSignalsForBacktest(instrument, bars5m, htf, evalCfg, options.strategyFilter || 'SUPERTREND_PRO_V2');

  const selectedIds = Array.isArray(modelIds) && modelIds.length
    ? modelIds
    : SL_MODELS.map((m) => m.id);

  const results = selectedIds.map((id) => simulateSLModel({
    slModelId: id,
    instrument,
    bars: bars5m,
    signals: stRes.signals,
    series: stRes.series,
    strategyCfg: evalCfg,
    options
  }));

  // Rank results by Net INR then Profit Factor
  const ranked = [...results].sort((a, b) => {
    if (b.metrics.netINR !== a.metrics.netINR) return b.metrics.netINR - a.metrics.netINR;
    return b.metrics.profitFactor - a.metrics.profitFactor;
  });

  const firstBar = bars5m[0];
  const lastBar = bars5m[bars5m.length - 1];
  const fromDate = firstBar?.date || new Date((firstBar?.time || 0) + 19800000).toISOString().slice(0, 10);
  const toDate = lastBar?.date || new Date((lastBar?.time || 0) + 19800000).toISOString().slice(0, 10);

  return {
    ok: true,
    instrument: instrument.symbol,
    barsEvaluated: bars5m.length,
    warmedUp: stRes.warmedUp,
    totalRawSignals: stRes.signals.length,
    fromDate,
    toDate,
    options,
    results,
    ranked,
    winner: ranked[0] || null
  };
}

/**
 * Render Comparative Multi-Curve Equity Chart (Baseline vs Top Models + Highlighted Selected Model).
 */
export function renderBacktestCurvesCanvas(canvas, results = [], selectedModelId = null) {
  if (!canvas) return;
  const cs = typeof getComputedStyle !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const g = (v, fb) => (cs?.getPropertyValue(v) || '').trim() || fb;
  const bg = g('--chart-bg', '#FFFFFF');
  const grid = g('--chart-grid', '#EEF1F5');
  const textCol = g('--chart-axis-text', '#64748B');

  const ctx = canvas.getContext('2d');
  const w = Math.max(280, canvas.parentElement?.clientWidth || 600);
  const h = 240;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const ranked = [...results].sort((a, b) => b.metrics.netINR - a.metrics.netINR);
  const toPlot = [];
  const addUnique = (r) => { if (r && !toPlot.some((x) => x.modelId === r.modelId)) toPlot.push(r); };
  addUnique(ranked.find((r) => r.modelId === selectedModelId));
  addUnique(ranked[0]);
  addUnique(ranked[1]);
  addUnique(results.find((r) => r.modelId === 'ATR_BASELINE'));
  addUnique(ranked[2]);
  const curves = toPlot.slice(0, 4);

  if (!curves.length || curves.every((c) => c.equityCurve.length < 2)) {
    ctx.fillStyle = textCol;
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Run a backtest with historical signals to compare SL equity curves.', w / 2, h / 2);
    return;
  }

  const padL = 66, padR = 16, padT = 26, padB = 26;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  let minV = 0, maxV = 0, maxLen = 1;
  curves.forEach((c) => {
    if (c.equityCurve.length - 1 > maxLen) maxLen = c.equityCurve.length - 1;
    c.equityCurve.forEach((p) => {
      if (p.cumINR < minV) minV = p.cumINR;
      if (p.cumINR > maxV) maxV = p.cumINR;
    });
  });
  if (maxV === minV) { minV -= 500; maxV += 500; }
  const pad = (maxV - minV) * 0.12;
  minV -= pad; maxV += pad;

  const yOf = (v) => padT + ((maxV - v) / (maxV - minV)) * ph;
  const xOf = (idx, len) => padL + (len <= 1 ? 0 : (idx / (len - 1)) * pw);

  // Grid + Zero line
  ctx.strokeStyle = grid;
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = textCol;
  ctx.textAlign = 'right';
  for (let r = 0; r <= 4; r++) {
    const y = padT + (ph / 4) * r;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    const val = maxV - ((maxV - minV) / 4) * r;
    ctx.fillText(`₹${Math.round(val).toLocaleString('en-IN')}`, padL - 6, y + 3);
  }
  const zeroY = yOf(0);
  if (zeroY >= padT && zeroY <= padT + ph) {
    ctx.save();
    ctx.strokeStyle = '#94A3B8';
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(padL, zeroY); ctx.lineTo(w - padR, zeroY); ctx.stroke();
    ctx.restore();
  }

  const palette = ['#059669', '#2563EB', '#D97706', '#94A3B8'];
  let legX = padL;
  curves.forEach((c, idx) => {
    const col = c.modelId === selectedModelId ? '#2563EB' : (c.modelId === 'ATR_BASELINE' ? '#94A3B8' : palette[idx % palette.length]);
    const isSel = c.modelId === selectedModelId;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = isSel ? 2.6 : 1.6;
    if (c.modelId === 'ATR_BASELINE' && !isSel) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    c.equityCurve.forEach((p, k) => {
      const x = xOf(k, c.equityCurve.length);
      const y = yOf(p.cumINR);
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // Compact legend item at top
    ctx.fillStyle = col;
    ctx.fillRect(legX, 8, 10, 4);
    ctx.fillStyle = textCol;
    ctx.font = `${isSel ? '700' : '500'} 10px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'left';
    const lbl = `${c.short} (${c.metrics.netINR >= 0 ? '+' : ''}₹${Math.round(c.metrics.netINR).toLocaleString('en-IN')})`;
    ctx.fillText(lbl, legX + 14, 13);
    legX += Math.min(185, ctx.measureText(lbl).width + 24);
  });
}

export function buildBacktestCSV(modelResult) {
  const headers = [
    'Entry Time (IST)', 'Exit Time (IST)', 'Instrument', 'SL Strategy', 'Direction',
    'Tier', 'Setup', 'Entry', 'Initial SL', 'Final SL', 'Risk (Pts)',
    'T1', 'T2', 'T3', 'Exit Price', 'Exit Reason', 'Bars Held',
    'Net Spot Pts', 'R Multiple', 'Est Gross INR', 'Est Charges INR', 'Est Net INR'
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const fmtIST = (ts) => {
    if (!ts) return '';
    const d = new Date(ts + 19800000);
    return `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };
  const rows = (modelResult?.trades || []).map((t) => [
    fmtIST(t.entryTime), fmtIST(t.exitTime), t.instrument, modelResult.name, t.direction,
    t.tier, t.setup, t.entry, t.initialSL, t.finalSL, t.riskPts,
    t.t1, t.t2, t.t3, t.exitPrice, t.exitReason, t.barsHeld,
    t.netSpotPts, t.rMultiple, t.grossINR, t.chargesINR, t.netINR
  ].map(esc).join(','));

  return '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\r\n');
}

export function runStructureComparisonBacktest({ instrument, bars5m, bars60m = null, strategyCfg = {}, slModelId = 'ATR_BASELINE', options = {} }) {
  if (!Array.isArray(bars5m) || bars5m.length < 30) return { ok: false, reason: 'Need at least 30 historical 5m bars.' };
  const htf = Array.isArray(bars60m) && bars60m.length ? bars60m : resampleToHTF(bars5m, 60);
  const evalCfg = { ...DEFAULT_STRATEGY_CONFIG, ...strategyCfg, slModel: 'ATR_BASELINE' };
  const stRes = collectSignalsForBacktest(instrument, bars5m, htf, evalCfg, options.strategyFilter || 'SUPERTREND_PRO_V2');
  const baseSim = simulateSLModel({ slModelId, instrument, bars: bars5m, signals: stRes.signals, series: stRes.series, strategyCfg: evalCfg, options: { ...options, optionDelta: 0.55 } });

  const lots = Math.max(1, Number(options.lots) || 1);
  const lotSize = instrument?.lotSize || 65;
  const qty = lots * lotSize;
  const step = instrument?.strikeStep || 50;
  const widthPts = instrument?.symbol === 'SENSEX' || instrument?.symbol === 'BANKNIFTY' ? 400 : 150;

  const evalStructure = (structId, label, desc, tradeEvalFn) => {
    let wins = 0, losses = 0, netINR = 0, grossINR = 0, chargesINR = 0, winSum = 0, lossSum = 0, eq = 0, peak = 0, maxDD = 0;
    let singleCnt = 0, creditCnt = 0, debitCnt = 0;
    for (const t of baseSim.trades) {
      const r = tradeEvalFn(t);
      if (r.tag === 'SINGLE') singleCnt++; else if (r.tag === 'CREDIT') creditCnt++; else debitCnt++;
      grossINR += r.gross; chargesINR += r.charges; netINR += r.net;
      if (r.net > 1) { wins++; winSum += r.net; } else if (r.net < -1) { losses++; lossSum += Math.abs(r.net); }
      eq += r.net; if (eq > peak) peak = eq; if (peak - eq > maxDD) maxDD = peak - eq;
    }
    const total = baseSim.trades.length;
    return {
      id: structId, label, desc, trades: total, mix: total ? `${singleCnt}S / ${debitCnt}D / ${creditCnt}C` : '--',
      winRate: total ? Number(((wins / total) * 100).toFixed(1)) : 0,
      profitFactor: lossSum > 0 ? Number((winSum / lossSum).toFixed(2)) : (winSum > 0 ? 99.9 : 0),
      grossINR: Number(grossINR.toFixed(2)), chargesINR: Number(chargesINR.toFixed(2)),
      netINR: Number(netINR.toFixed(2)), maxDrawdownINR: Number(maxDD.toFixed(2))
    };
  };

  const calcSingle = (t) => {
    const gross = ((t.rawSpotPts * 0.55) - Math.min(8, t.barsHeld * 0.18) - 1.0) * qty;
    const charges = (40 * lots) + (Math.max(80, t.riskPts * 2.2) * qty * 0.0015);
    return { tag: 'SINGLE', gross, charges, net: gross - charges };
  };
  const calcDebit = (t) => {
    const rawOpt = Math.max(-(widthPts * 0.36), Math.min(widthPts * 0.55, (t.rawSpotPts * 0.32) - Math.min(3.2, t.barsHeld * 0.07) - 0.8));
    const gross = rawOpt * qty;
    const charges = (80 * lots) + (widthPts * 0.45 * qty * 0.0015);
    return { tag: 'DEBIT', gross, charges, net: gross - charges };
  };
  const calcCredit = (t) => {
    const creditPts = Math.max(18, widthPts * 0.32);
    const thetaBonus = Math.min(creditPts * 0.35, t.barsHeld * 0.42);
    const rawOpt = (t.hitT1 || t.rawSpotPts >= -t.riskPts * 0.15)
      ? Math.min(creditPts * 0.60, Math.max(thetaBonus * 0.7, (t.rawSpotPts * 0.26) + thetaBonus))
      : -Math.min(creditPts * 1.50, Math.abs(t.rawSpotPts) * 0.30);
    const gross = (rawOpt - 0.8) * qty;
    const charges = (80 * lots) + (creditPts * 1.4 * qty * 0.0015);
    return { tag: 'CREDIT', gross, charges, net: gross - charges };
  };
  const calcSmartAuto = (t) => {
    if (t.tier === 'STRONG' && t.riskPts <= step * 1.6) return calcSingle(t);
    if (t.riskPts > step * 1.8 || t.setup === 'PULLBACK') return calcCredit(t);
    return calcDebit(t);
  };

  const structures = [
    evalStructure('SINGLE_OPT', '1. Single Option Buy (0.55Δ)', 'Uncapped breakout upside · Negative Theta · 2 orders', calcSingle),
    evalStructure('DEBIT_SPREAD', '2. Debit Spread (Bull Call / Bear Put)', 'Cuts premium & Theta ~45% · Defined max loss · 4 orders', calcDebit),
    evalStructure('CREDIT_SPREAD', '3. Credit Spread (Bull Put / Bear Call)', 'Earns Theta + flat moves · 60% Max Profit book · 4 orders', calcCredit),
    evalStructure('SMART_AUTO', '4. Smart Auto-Router (Single + Spread)', 'Auto-picks Single on strong breakouts, Credit/Debit on pullbacks/high-vol', calcSmartAuto)
  ].sort((a, b) => b.netINR - a.netINR);
  return { ok: true, slModelId, structures, winner: structures[0] || null };
}
