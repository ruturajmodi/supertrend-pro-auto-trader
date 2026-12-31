// js/strategy-supertrend.js
// Exact 1:1 JavaScript port of Supertrend_Pro_Nifty_Signal_V2 (Final).pine
// All calculation logic, thresholds, and non-repainting rules preserved unchanged.
// v2.1.0 addition: `computeChartIndicators()` computes EMA 8, EMA 13, EMA 21, EMA 50, EMA 200,
// Supertrend, Session VWAP, Bollinger Bands (20,2), and RSI (14) on ANY timeframe (5m/15m/60m/1D).

export const DEFAULT_STRATEGY_CONFIG = Object.freeze({
  stLen: 10,
  stMult: 3.0,
  useFlip: true,
  usePB: true,
  pbLen: 21,
  useBrk: true,
  brkLen: 10,
  useRev: true,
  revLen: 20,
  gapBars: 5,

  useTrendEma: true,
  emaLen: 200,
  useHtf: true,
  htfMinutes: 60,
  htfEmaLen: 50,
  adxLen: 14,
  adxMin: 18.0,

  atrLen: 14,
  atrAvgLen: 50,
  atrLowR: 0.6,
  atrHighR: 1.5,
  atrExtR: 3.0,
  blockLow: true,
  blockExt: true,

  useVwap: true,
  bodyMinPct: 50.0,
  closeLocPct: 65.0,
  extMult: 2.0,
  minScore: 5,
  strongScore: 6,

  useSess: true,
  sessStartMin: 9 * 60 + 30,
  sessEndMin: 15 * 60 + 15,
  skipExpiry: false,
  expiryDow: 3,

  slMult: 1.5,
  t1R: 1.0,
  t2R: 2.0,
  t3R: 3.0,
  strikeStp: 50,
  strikeMode: 'ATM',
  basisAdj: 0.0,

  minWarmupBars: 205,
  slModel: 'ATR_BASELINE',
  targetMode: 'R_MULTIPLE',
  strictVolumeGate: false,
  minBreakoutVolRatio: 1.10,
  orbUse1mEntry: true,
  orbSlMode: 'WICK_STRUCT', // 'WICK_STRUCT' | 'ATR'
  orbAtrSlMult: 1.2,
  orbMinRR: 2.0
});

// Stop-Loss Strategy Models shared identically between Backtester & Live/Paper Engine
export const SL_MODELS = Object.freeze([
  { id: 'ATR_BASELINE',    group: 'Core',      name: '1. As of Now (1.5× ATR14)',          short: 'As of Now (1.5×ATR)', desc: 'Original Pine V2 volatility-adaptive SL: Entry ± 1.5 × ATR(14).' },
  { id: 'PREV3_INC',       group: 'Core',      name: '2a. Prev 3 Candles Low/High (incl. signal)', short: '3-Bar Swing (i-2..i)', desc: 'Lowest Low of bars [i-2, i-1, i] for LONG; Highest High for SHORT.' },
  { id: 'PREV3_STRICT',    group: 'Core',      name: '2b. Strictly Prior 3 Candles (i-3..i-1)',   short: 'Prior 3 Bars (i-3..i-1)', desc: 'Lowest Low of the 3 candles strictly before signal bar [i-3, i-2, i-1].' },
  { id: 'PREV3_BUF',       group: 'Suggested', name: '2c. 3-Candle Swing + Wick Buffer (0.15×ATR)', short: '3-Bar + Buffer',     desc: 'Last 3 candles Low/High plus 0.15×ATR buffer to avoid 1-tick stop hunts.' },
  { id: 'HALF_SIG_HL',     group: 'Core',      name: '3a. Half of Signal Candle (H+L)/2',         short: 'Half Signal Bar',    desc: 'Exact midpoint (High + Low) / 2 of the confirmed signal candle.' },
  { id: 'HALF_SIG_BODY',   group: 'Suggested', name: '3b. Half of Signal Body (O+C)/2',           short: 'Half Signal Body',   desc: 'Tight momentum invalidation at 50% of the signal candle body.' },
  { id: 'HALF_PREV_HL',    group: 'Core',      name: '3c. Half of Previous Candle (i-1 Mid)',     short: 'Half Prev Bar (i-1)', desc: 'Midpoint (High + Low) / 2 of the candle prior to the signal bar.' },
  { id: 'SIG_CANDLE_HL',   group: 'Suggested', name: '4. Signal Candle Low / High',               short: 'Signal Bar Low/High', desc: 'Breakout candle invalidation: Low[i] for LONG, High[i] for SHORT.' },
  { id: 'SUPERTREND_LINE', group: 'Suggested', name: '5. Active Supertrend(10,3) Line',           short: 'Supertrend Line',    desc: 'Uses the live Supertrend band at bar i as trend invalidation SL.' },
  { id: 'HYBRID_CLAMPED',  group: 'Suggested', name: '6. Clamped 3-Candle (0.5×–1.5× ATR)',       short: 'Clamped 3-Bar',      desc: '3-candle Low/High clamped between 0.5×ATR floor and 1.5×ATR cap.' },
  { id: 'ATR_TIGHT_1X',    group: 'Suggested', name: '7. Tight Volatility (1.0× ATR14)',          short: 'Tight 1.0×ATR',      desc: 'Tighter ATR stop for faster 1R/2R/3R target achievement.' },
  { id: 'EMA21_STRUCT',    group: 'Suggested', name: '8. EMA 21 Structural SL (+0.1×ATR)',        short: 'EMA 21 Structure',   desc: 'Dynamic structural invalidation just beyond EMA 21.' }
]);

/**
 * Compute Stop-Loss price & risk distance for any SL_MODELS id on bar index i.
 * Never mutates entry or signal detection rules.
 */
export function computeStopLossForModel({
  slModel = 'ATR_BASELINE',
  bars,
  i,
  isLong,
  atrVal,
  stVal = NaN,
  emaFastVal = NaN,
  slMult = 1.5,
  invalidPolicy = 'FALLBACK' // 'FALLBACK' | 'SKIP'
}) {
  const b = bars[i];
  const entry = b.close;
  const atr = Number.isFinite(atrVal) && atrVal > 0 ? atrVal : Math.max(1, (b.high - b.low));
  const baselineDist = atr * slMult;
  const minFloor = Math.max(0.5, atr * 0.15);

  const swingExtremum = (fromIdx, toIdx) => {
    const start = Math.max(0, fromIdx);
    const end = Math.max(start, Math.min(bars.length - 1, toIdx));
    let val = isLong ? Infinity : -Infinity;
    for (let k = start; k <= end; k++) {
      val = isLong ? Math.min(val, bars[k].low) : Math.max(val, bars[k].high);
    }
    return val;
  };

  let rawSL = isLong ? entry - baselineDist : entry + baselineDist;

  switch (slModel) {
    case 'ATR_BASELINE':
      rawSL = isLong ? entry - baselineDist : entry + baselineDist;
      break;
    case 'ATR_TIGHT_1X':
      rawSL = isLong ? entry - atr * 1.0 : entry + atr * 1.0;
      break;
    case 'PREV3_INC':
      rawSL = swingExtremum(i - 2, i);
      break;
    case 'PREV3_STRICT':
      rawSL = swingExtremum(i - 3, i - 1);
      break;
    case 'PREV3_BUF': {
      const sw = swingExtremum(i - 2, i);
      rawSL = isLong ? sw - atr * 0.15 : sw + atr * 0.15;
      break;
    }
    case 'HALF_SIG_HL':
      rawSL = (b.high + b.low) / 2;
      break;
    case 'HALF_SIG_BODY':
      rawSL = (b.open + b.close) / 2;
      break;
    case 'HALF_PREV_HL': {
      const p = bars[Math.max(0, i - 1)];
      rawSL = (p.high + p.low) / 2;
      break;
    }
    case 'SIG_CANDLE_HL':
      rawSL = isLong ? b.low : b.high;
      break;
    case 'SUPERTREND_LINE':
      rawSL = Number.isFinite(stVal) ? stVal : (isLong ? entry - baselineDist : entry + baselineDist);
      break;
    case 'HYBRID_CLAMPED': {
      const sw = swingExtremum(i - 2, i);
      const rawDist = isLong ? (entry - sw) : (sw - entry);
      const clamped = Math.max(atr * 0.5, Math.min(atr * 1.5, Number.isFinite(rawDist) ? rawDist : baselineDist));
      rawSL = isLong ? entry - clamped : entry + clamped;
      break;
    }
    case 'EMA21_STRUCT': {
      if (Number.isFinite(emaFastVal)) {
        rawSL = isLong ? emaFastVal - atr * 0.1 : emaFastVal + atr * 0.1;
      } else {
        rawSL = isLong ? entry - baselineDist : entry + baselineDist;
      }
      break;
    }
    default:
      rawSL = isLong ? entry - baselineDist : entry + baselineDist;
  }

  let dist = isLong ? (entry - rawSL) : (rawSL - entry);
  let fallbackUsed = false;

  if (!Number.isFinite(dist) || dist < minFloor) {
    if (invalidPolicy === 'SKIP') {
      return { ok: false, reason: `SL (${Number.isFinite(rawSL) ? rawSL.toFixed(2) : 'NaN'}) invalid or tighter than noise floor (${minFloor.toFixed(1)} pts)` };
    }
    // Conservative fallback: signal bar Low/High if valid, else 0.5x ATR
    const barExt = isLong ? b.low : b.high;
    const barDist = isLong ? (entry - barExt) : (barExt - entry);
    dist = barDist >= minFloor ? barDist : Math.max(minFloor, atr * 0.5);
    rawSL = isLong ? entry - dist : entry + dist;
    fallbackUsed = true;
  }

  return { ok: true, sl: rawSL, dist, baselineDist, fallbackUsed };
}


const SETUP_NAMES = ['FLIP', 'PULLBACK', 'BREAKOUT', 'REVERSAL'];
const SETUP_SHORT = ['FLIP', 'PB', 'BRK', 'REV'];

function calcSMA(src, len) {
  const out = new Array(src.length).fill(NaN);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isFinite(v)) { sum += v; valid++; }
    if (i >= len) {
      const old = src[i - len];
      if (Number.isFinite(old)) { sum -= old; valid--; }
    }
    if (i >= len - 1 && valid === len) out[i] = sum / len;
  }
  return out;
}

function calcEMA(src, len) {
  const out = new Array(src.length).fill(NaN);
  const alpha = 2 / (len + 1);
  let sum = 0;
  let count = 0;
  let prev = NaN;

  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    if (Number.isNaN(prev)) {
      sum += v;
      count++;
      if (count === len) {
        prev = sum / len;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

function calcRMA(src, len) {
  const out = new Array(src.length).fill(NaN);
  const alpha = 1 / len;
  let sum = 0;
  let count = 0;
  let prev = NaN;

  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    if (Number.isNaN(prev)) {
      sum += v;
      count++;
      if (count === len) {
        prev = sum / len;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

function calcRSI(closes, len = 14) {
  const n = closes.length;
  const gains = new Array(n).fill(0);
  const losses = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    gains[i] = diff > 0 ? diff : 0;
    losses[i] = diff < 0 ? -diff : 0;
  }
  const avgGain = calcRMA(gains, len);
  const avgLoss = calcRMA(losses, len);
  const rsi = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(avgGain[i]) || !Number.isFinite(avgLoss[i])) continue;
    if (avgLoss[i] === 0) rsi[i] = 100;
    else {
      const rs = avgGain[i] / avgLoss[i];
      rsi[i] = 100 - (100 / (1 + rs));
    }
  }
  return rsi;
}

function calcBollinger(closes, len = 20, mult = 2.0) {
  const mid = calcSMA(closes, len);
  const upper = new Array(closes.length).fill(NaN);
  const lower = new Array(closes.length).fill(NaN);
  for (let i = len - 1; i < closes.length; i++) {
    if (!Number.isFinite(mid[i])) continue;
    let sumSq = 0;
    for (let j = i - len + 1; j <= i; j++) {
      const d = closes[j] - mid[i];
      sumSq += d * d;
    }
    const sd = Math.sqrt(sumSq / len);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { upper, mid, lower };
}

function calcTrueRange(bars) {
  const tr = new Array(bars.length).fill(NaN);
  for (let i = 0; i < bars.length; i++) {
    const { high, low } = bars[i];
    if (i === 0) {
      tr[i] = high - low;
    } else {
      const pc = bars[i - 1].close;
      tr[i] = Math.max(high - low, Math.abs(high - pc), Math.abs(low - pc));
    }
  }
  return tr;
}

function calcATR(bars, len) {
  return calcRMA(calcTrueRange(bars), len);
}

function calcSupertrend(bars, factor, atrLen) {
  const n = bars.length;
  const atr = calcATR(bars, atrLen);
  const st = new Array(n).fill(NaN);
  const dir = new Array(n).fill(NaN);
  const upperBand = new Array(n).fill(NaN);
  const lowerBand = new Array(n).fill(NaN);

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(atr[i])) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    let ub = hl2 + factor * atr[i];
    let lb = hl2 - factor * atr[i];

    const prevLB = i > 0 ? lowerBand[i - 1] : NaN;
    const prevUB = i > 0 ? upperBand[i - 1] : NaN;
    const prevClose = i > 0 ? bars[i - 1].close : NaN;

    if (Number.isFinite(prevLB)) {
      lb = (lb > prevLB || prevClose < prevLB) ? lb : prevLB;
    }
    if (Number.isFinite(prevUB)) {
      ub = (ub < prevUB || prevClose > prevUB) ? ub : prevUB;
    }
    lowerBand[i] = lb;
    upperBand[i] = ub;

    const prevST = i > 0 ? st[i - 1] : NaN;
    let d;
    if (!Number.isFinite(prevST)) {
      d = 1;
    } else if (prevST === prevUB) {
      d = bars[i].close > ub ? -1 : 1;
    } else {
      d = bars[i].close < lb ? 1 : -1;
    }

    dir[i] = d;
    st[i] = d === -1 ? lb : ub;
  }
  return { st, dir };
}

function calcDMI(bars, len) {
  const n = bars.length;
  const plusDM = new Array(n).fill(0);
  const minusDM = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const down = bars[i - 1].low - bars[i].low;
    plusDM[i] = (up > down && up > 0) ? up : 0;
    minusDM[i] = (down > up && down > 0) ? down : 0;
  }

  const trRma = calcRMA(calcTrueRange(bars), len);
  const pRma = calcRMA(plusDM, len);
  const mRma = calcRMA(minusDM, len);

  const diP = new Array(n).fill(NaN);
  const diM = new Array(n).fill(NaN);
  const dx = new Array(n).fill(NaN);

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(trRma[i]) || trRma[i] === 0) continue;
    diP[i] = (100 * pRma[i]) / trRma[i];
    diM[i] = (100 * mRma[i]) / trRma[i];
    const sum = diP[i] + diM[i];
    dx[i] = sum === 0 ? 0 : (100 * Math.abs(diP[i] - diM[i])) / sum;
  }

  const adx = calcRMA(dx, len);
  return { diP, diM, adx };
}

function calcHighest(src, len) {
  const out = new Array(src.length).fill(NaN);
  for (let i = len - 1; i < src.length; i++) {
    let m = -Infinity;
    for (let j = i - len + 1; j <= i; j++) if (src[j] > m) m = src[j];
    out[i] = m;
  }
  return out;
}

function calcLowest(src, len) {
  const out = new Array(src.length).fill(NaN);
  for (let i = len - 1; i < src.length; i++) {
    let m = Infinity;
    for (let j = i - len + 1; j <= i; j++) if (src[j] < m) m = src[j];
    out[i] = m;
  }
  return out;
}

function getISTInfo(tsMs) {
  const d = new Date(tsMs + 19800000);
  const dateKey = d.toISOString().slice(0, 10);
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const pineDow = d.getUTCDay() + 1;
  return { dateKey, minutes, pineDow };
}

function calcVolumeMetrics(bars, smaLen = 20) {
  const vols = bars.map((b) => Number(b.volume) || 0);
  const volSma = calcSMA(vols, smaLen);
  const volRatio = new Array(bars.length).fill(NaN);
  let volSource = null;
  let volProxySymbol = null;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].volumeSource) { volSource = bars[i].volumeSource; volProxySymbol = bars[i].volumeProxySymbol || null; }
    if (vols[i] > 0 && Number.isFinite(volSma[i]) && volSma[i] > 0) {
      volRatio[i] = Number((vols[i] / volSma[i]).toFixed(2));
    }
  }
  return { vols, volSma, volRatio, volSource, volProxySymbol };
}

function calcSessionVWAP(bars) {
  const hasMapped = bars.some((b) => Number.isFinite(b.mappedVwap));
  if (hasMapped) {
    return bars.map((b) => (Number.isFinite(b.mappedVwap) ? b.mappedVwap : NaN));
  }
  const out = new Array(bars.length).fill(NaN);
  let curDay = null, cumPV = 0, cumV = 0;
  for (let i = 0; i < bars.length; i++) {
    const { dateKey } = getISTInfo(bars[i].time);
    if (dateKey !== curDay) { curDay = dateKey; cumPV = 0; cumV = 0; }
    const v = Number(bars[i].volume) || 0;
    if (v > 0) {
      const hlc3 = (bars[i].high + bars[i].low + bars[i].close) / 3;
      cumPV += hlc3 * v;
      cumV += v;
    }
    out[i] = cumV > 0 ? cumPV / cumV : NaN;
  }
  return out;
}

/**
 * Chart-display Session VWAP:
 *  - Uses Basis-Adjusted Real Near-Month Futures VWAP (`FUTURES_VWAP`) or ETF VWAP (`ETF_VWAP`) when proxy is attached
 *  - Uses real Exchange VWAP (`REAL_VWAP`) on stocks/futures
 *  - Falls back transparently to Intraday Session TWAP (`TWAP`) only when volume is completely unavailable
 */
function calcChartSessionVWAP(bars) {
  const realVwap = calcSessionVWAP(bars);
  const hasAnyVol = realVwap.some((v) => Number.isFinite(v));
  if (hasAnyVol) {
    const srcBar = bars.find((b) => b.volumeSource);
    const vwapMode = srcBar?.volumeSource === 'FUTURES' ? 'FUTURES_VWAP' : srcBar?.volumeSource === 'ETF_PROXY' ? 'ETF_VWAP' : 'REAL_VWAP';
    return { values: realVwap, isTwapFallback: false, vwapMode, proxySymbol: srcBar?.volumeProxySymbol || null };
  }

  const out = new Array(bars.length).fill(NaN);
  let curDay = null, cumP = 0, count = 0;
  for (let i = 0; i < bars.length; i++) {
    const { dateKey } = getISTInfo(bars[i].time);
    if (dateKey !== curDay) { curDay = dateKey; cumP = 0; count = 0; }
    const hlc3 = (bars[i].high + bars[i].low + bars[i].close) / 3;
    if (Number.isFinite(hlc3)) { cumP += hlc3; count++; out[i] = cumP / count; }
  }
  return { values: out, isTwapFallback: true, vwapMode: 'TWAP', proxySymbol: null };
}

function alignCompletedHTF(bars, htfBars, htfMinutes, htfEmaLen) {
  const n = bars.length;
  const htfCloseAligned = new Array(n).fill(NaN);
  const htfEmaAligned = new Array(n).fill(NaN);
  if (!htfBars || !htfBars.length) return { htfCloseAligned, htfEmaAligned };

  const htfCloses = htfBars.map((b) => b.close);
  const htfEma = calcEMA(htfCloses, htfEmaLen);
  const htfMs = htfMinutes * 60 * 1000;

  let hIdx = -1;
  for (let i = 0; i < n; i++) {
    const barTime = bars[i].time;
    while (hIdx + 1 < htfBars.length && (htfBars[hIdx + 1].time + htfMs) <= barTime) {
      hIdx++;
    }
    if (hIdx >= 0) {
      htfCloseAligned[i] = htfBars[hIdx].close;
      htfEmaAligned[i] = htfEma[hIdx];
    }
  }
  return { htfCloseAligned, htfEmaAligned };
}

/**
 * Compute full chart indicator overlays on ANY timeframe (5m, 15m, 60m, 1D).
 * Does not alter Pine V2 signal evaluation rules.
 */
export function computeChartIndicators(bars, userCfg = {}) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const cfg = { ...DEFAULT_STRATEGY_CONFIG, ...userCfg };
  const closes = bars.map((b) => b.close);
  const { st, dir } = calcSupertrend(bars, cfg.stMult, cfg.stLen);
  const ema8 = calcEMA(closes, 8);
  const ema13 = calcEMA(closes, 13);
  const emaFast = calcEMA(closes, cfg.pbLen);
  const ema50 = calcEMA(closes, 50);
  const emaTrend = calcEMA(closes, cfg.emaLen);
  const chartVwap = calcChartSessionVWAP(bars);
  const volM = calcVolumeMetrics(bars, 20);
  const bb = calcBollinger(closes, 20, 2.0);
  const rsi = calcRSI(closes, 14);
  const { adx } = calcDMI(bars, cfg.adxLen);
  const atr = calcATR(bars, cfg.atrLen);

  return {
    st, dir, ema8, ema13, emaFast, ema50, emaTrend,
    vwap: chartVwap.values,
    vwapIsTwap: chartVwap.isTwapFallback,
    vwapMode: chartVwap.vwapMode,
    volSma: volM.volSma,
    volRatio: volM.volRatio,
    volSource: volM.volSource,
    volProxySymbol: volM.volProxySymbol,
    bbUpper: bb.upper, bbMid: bb.mid, bbLower: bb.lower,
    rsi, adx, atr
  };
}

export function evaluateSupertrendStrategy(instrument, bars, htfBars, userCfg = {}) {
  const cfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    strikeStp: instrument.strikeStep || DEFAULT_STRATEGY_CONFIG.strikeStp,
    ...userCfg
  };
  const n = bars.length;
  if (n === 0) return { warmedUp: false, barsEvaluated: 0, signals: [], latest: null, series: null };

  const closes = bars.map((b) => b.close);
  const highs = bars.map((b) => b.high);
  const lows = bars.map((b) => b.low);

  const { st, dir } = calcSupertrend(bars, cfg.stMult, cfg.stLen);
  const ema8 = calcEMA(closes, 8);
  const ema13 = calcEMA(closes, 13);
  const ema50 = calcEMA(closes, 50);
  const emaTrend = calcEMA(closes, cfg.emaLen);
  const emaFast = calcEMA(closes, cfg.pbLen);
  const { adx } = calcDMI(bars, cfg.adxLen);
  const atrV = calcATR(bars, cfg.atrLen);
  const atrAvg = calcSMA(atrV, cfg.atrAvgLen);
  const hiN = calcHighest(highs, cfg.brkLen);
  const loN = calcLowest(lows, cfg.brkLen);
  const hiRev = calcHighest(highs, cfg.revLen);
  const loRev = calcLowest(lows, cfg.revLen);
  const vwapV = calcSessionVWAP(bars);
  const chartVwap = calcChartSessionVWAP(bars);
  const volM = calcVolumeMetrics(bars, 20);
  const bb = calcBollinger(closes, 20, 2.0);
  const rsiV = calcRSI(closes, 14);
  const { htfCloseAligned, htfEmaAligned } = alignCompletedHTF(bars, htfBars, cfg.htfMinutes, cfg.htfEmaLen);

  let lastLongBar = -100000;
  let lastShortBar = -100000;
  let lastRevLBar = -100000;
  let lastRevSBar = -100000;

  const signals = [];
  const seenSignalIds = new Set();
  let latestSnapshot = null;

  for (let i = 1; i < n; i++) {
    const b = bars[i];
    const isConfirmed = b.confirmed !== false;
    const { minutes, pineDow } = getISTInfo(b.time);

    const upTrend = dir[i] < 0;
    const dnTrend = dir[i] > 0;
    const flipUp = upTrend && dir[i - 1] > 0;
    const flipDn = dnTrend && dir[i - 1] < 0;

    const adxOk = Number.isFinite(adx[i]) && adx[i] > cfg.adxMin;
    const atrRatio = (Number.isFinite(atrV[i]) && Number.isFinite(atrAvg[i]) && atrAvg[i] > 0)
      ? atrV[i] / atrAvg[i]
      : NaN;

    const volLow = Number.isFinite(atrRatio) && atrRatio < cfg.atrLowR;
    const volExt = Number.isFinite(atrRatio) && atrRatio > cfg.atrExtR;
    const volHigh = Number.isFinite(atrRatio) && atrRatio > cfg.atrHighR && !volExt;
    const volNormal = Number.isFinite(atrRatio) && !volLow && !volHigh && !volExt;
    const volGateOk = !(cfg.blockLow && volLow) && !(cfg.blockExt && volExt);

    const htfBull = Number.isFinite(htfCloseAligned[i]) && Number.isFinite(htfEmaAligned[i]) && htfCloseAligned[i] > htfEmaAligned[i];
    const htfBear = Number.isFinite(htfCloseAligned[i]) && Number.isFinite(htfEmaAligned[i]) && htfCloseAligned[i] < htfEmaAligned[i];
    const htfBullOk = !cfg.useHtf || htfBull;
    const htfBearOk = !cfg.useHtf || htfBear;

    const vwapAvail = Number.isFinite(vwapV[i]);
    const vwapScoreOn = cfg.useVwap && vwapAvail;
    const vwapAbove = !vwapAvail || b.close > vwapV[i];
    const vwapBelow = !vwapAvail || b.close < vwapV[i];

    const inSess = !cfg.useSess || (minutes >= cfg.sessStartMin && minutes <= cfg.sessEndMin);
    const expiryBlock = cfg.skipExpiry && pineDow === cfg.expiryDow;
    const trendBullOk = !cfg.useTrendEma || (Number.isFinite(emaTrend[i]) && b.close > emaTrend[i]);
    const trendBearOk = !cfg.useTrendEma || (Number.isFinite(emaTrend[i]) && b.close < emaTrend[i]);

    const touchUp = b.low <= emaFast[i] && bars[i - 1].low > emaFast[i - 1] && b.close > emaFast[i] && b.close > b.open;
    const touchDn = b.high >= emaFast[i] && bars[i - 1].high < emaFast[i - 1] && b.close < emaFast[i] && b.close < b.open;
    const crossUp = b.close > emaFast[i] && bars[i - 1].close <= emaFast[i - 1];
    const crossDn = b.close < emaFast[i] && bars[i - 1].close >= emaFast[i - 1];

    const pullL = upTrend && (touchUp || crossUp);
    const pullS = dnTrend && (touchDn || crossDn);
    const brkL = upTrend && Number.isFinite(hiN[i - 1]) && b.close > hiN[i - 1] && b.close > b.open;
    const brkS = dnTrend && Number.isFinite(loN[i - 1]) && b.close < loN[i - 1] && b.close < b.open;

    const setupL = (cfg.useFlip && flipUp) || (cfg.usePB && pullL) || (cfg.useBrk && brkL);
    const setupS = (cfg.useFlip && flipDn) || (cfg.usePB && pullS) || (cfg.useBrk && brkS);
    const setupIdL = (cfg.useFlip && flipUp) ? 0 : (cfg.usePB && pullL) ? 1 : 2;
    const setupIdS = (cfg.useFlip && flipDn) ? 0 : (cfg.usePB && pullS) ? 1 : 2;

    const rng = b.high - b.low;
    const bodyPct = rng > 0 ? (Math.abs(b.close - b.open) / rng) * 100 : 0;
    const locBull = rng > 0 ? ((b.close - b.low) / rng) * 100 : 0;
    const locBear = rng > 0 ? ((b.high - b.close) / rng) * 100 : 0;
    const momBull = b.close > b.open && bodyPct >= cfg.bodyMinPct && locBull >= cfg.closeLocPct;
    const momBear = b.close < b.open && bodyPct >= cfg.bodyMinPct && locBear >= cfg.closeLocPct;
    const extOk = Number.isFinite(emaFast[i]) && Number.isFinite(atrV[i]) && Math.abs(b.close - emaFast[i]) <= cfg.extMult * atrV[i];

    const gateL = inSess && !expiryBlock && volGateOk && adxOk && htfBullOk && trendBullOk;
    const gateS = inSess && !expiryBlock && volGateOk && adxOk && htfBearOk && trendBearOk;
    const maxScore = 6 + (vwapScoreOn ? 1 : 0);
    const needBuy = cfg.minScore - (vwapScoreOn ? 0 : 1);
    const needStrong = cfg.strongScore - (vwapScoreOn ? 0 : 1);

    const scoreL = 3 + (vwapScoreOn && b.close > vwapV[i] ? 1 : 0) + (volNormal ? 1 : 0) + (momBull ? 1 : 0) + (extOk ? 1 : 0);
    const scoreS = 3 + (vwapScoreOn && b.close < vwapV[i] ? 1 : 0) + (volNormal ? 1 : 0) + (momBear ? 1 : 0) + (extOk ? 1 : 0);

    const cdL = flipUp || (i - lastLongBar > cfg.gapBars);
    const cdS = flipDn || (i - lastShortBar > cfg.gapBars);

    const rawL = setupL && gateL && cdL && isConfirmed;
    const rawS = setupS && gateS && cdS && isConfirmed;
    const buyL = rawL && scoreL >= needBuy;
    const buyS = rawS && scoreS >= needBuy;
    const strongL = buyL && scoreL >= needStrong;
    const strongS = buyS && scoreS >= needStrong;

    const counterL = !trendBullOk || !htfBullOk;
    const counterS = !trendBearOk || !htfBearOk;
    const revStructL = Number.isFinite(hiRev[i - 1]) && b.close > hiRev[i - 1] && b.close > emaFast[i] && vwapAbove && momBull;
    const revStructS = Number.isFinite(loRev[i - 1]) && b.close < loRev[i - 1] && b.close < emaFast[i] && vwapBelow && momBear;
    const revFlipL = flipUp && b.close > emaFast[i] && vwapAbove;
    const revFlipS = flipDn && b.close < emaFast[i] && vwapBelow;
    const revBaseL = cfg.useRev && counterL && (revStructL || revFlipL) && inSess && !expiryBlock && volGateOk;
    const revBaseS = cfg.useRev && counterS && (revStructS || revFlipS) && inSess && !expiryBlock && volGateOk;
    const revL = revBaseL && isConfirmed && !buyL && (i - lastRevLBar > cfg.gapBars);
    const revS = revBaseS && isConfirmed && !buyS && (i - lastRevSBar > cfg.gapBars);

    if (buyL) lastLongBar = i;
    if (buyS) lastShortBar = i;
    if (revL) lastRevLBar = i;
    if (revS) lastRevSBar = i;

    const reasonOf = (isL) => {
      if (!inSess) return 'OUT OF SESSION';
      if (expiryBlock) return 'EXPIRY WEEKDAY (user rule)';
      if (cfg.blockLow && volLow) return 'LOW VOLATILITY';
      if (cfg.blockExt && volExt) return 'EXTREME VOLATILITY';
      if (!adxOk) return 'WEAK TREND (ADX)';
      if (isL ? !htfBullOk : !htfBearOk) return 'HTF CONFLICT';
      if (isL ? !trendBullOk : !trendBearOk) return 'AGAINST TREND EMA';
      if (isL ? (setupL && scoreL < needBuy) : (setupS && scoreS < needBuy)) return 'LOW QUALITY SETUP';
      return 'WAITING FOR SETUP';
    };

    const anyL = buyL || revL;
    const anyS = buyS || revS;

    if ((anyL || anyS) && Number.isFinite(atrV[i])) {
      const isL = anyL;
      const isRv = isL ? revL : revS;
      const isStrong = isL ? strongL : strongS;
      const sc = isL ? scoreL : scoreS;
      const setupIdx = isRv ? 3 : (isL ? setupIdL : setupIdS);
      const vrNow = volM.volRatio[i];
      const isBreakoutOrFlip = setupIdx === 0 || setupIdx === 2;
      if (cfg.strictVolumeGate && isBreakoutOrFlip && Number.isFinite(vrNow) && vrNow < (cfg.minBreakoutVolRatio || 1.1)) continue;
      const baselineDist = atrV[i] * cfg.slMult;
      const slCalc = (cfg.slModel && cfg.slModel !== 'ATR_BASELINE')
        ? computeStopLossForModel({
            slModel: cfg.slModel, bars, i, isLong: isL,
            atrVal: atrV[i], stVal: st[i], emaFastVal: emaFast[i],
            slMult: cfg.slMult, invalidPolicy: 'FALLBACK'
          })
        : { ok: true, sl: isL ? b.close - baselineDist : b.close + baselineDist, dist: baselineDist, baselineDist, fallbackUsed: false };
      const sigDist = slCalc.dist;
      const targetUnit = cfg.targetMode === 'FIXED_ATR' ? baselineDist : sigDist;
      const precision = instrument.precision ?? 2;
      const r = (v) => Number(v.toFixed(precision));

      // Next-Candle Open Entry Rule: signal on 09:30–09:35 candle close enters at 09:35:01 (next bar Open)
      const nextBar = (i + 1 < n) ? bars[i + 1] : null;
      const sameDayNext = nextBar && (getISTInfo(nextBar.time).dateKey === getISTInfo(b.time).dateKey);
      const rawEntryPx = sameDayNext ? nextBar.open : b.close;
      const entryBarIndex = sameDayNext ? (i + 1) : i;
      const signalCloseTime = b.time + 5 * 60 * 1000;
      const entryTime = signalCloseTime + 1000;

      let finalSlVal = slCalc.sl;
      let finalDist = isL ? (rawEntryPx - finalSlVal) : (finalSlVal - rawEntryPx);
      if (!Number.isFinite(finalDist) || finalDist < Math.max(0.5, (atrV[i] || 1) * 0.2)) {
        finalDist = Math.max(sigDist, (atrV[i] || 1) * 0.5);
        finalSlVal = isL ? (rawEntryPx - finalDist) : (rawEntryPx + finalDist);
      }
      const effTargetUnit = cfg.targetMode === 'FIXED_ATR' ? baselineDist : finalDist;

      const entry = r(rawEntryPx);
      const sl = r(finalSlVal);
      const t1 = r(isL ? rawEntryPx + effTargetUnit * cfg.t1R : rawEntryPx - effTargetUnit * cfg.t1R);
      const t2 = r(isL ? rawEntryPx + effTargetUnit * cfg.t2R : rawEntryPx - effTargetUnit * cfg.t2R);
      const t3 = r(isL ? rawEntryPx + effTargetUnit * cfg.t3R : rawEntryPx - effTargetUnit * cfg.t3R);

      const baseStrike = Math.round((rawEntryPx - cfg.basisAdj) / cfg.strikeStp) * cfg.strikeStp;
      const shift = cfg.strikeMode === '1-step ITM' ? -1 : cfg.strikeMode === '1-step OTM' ? 1 : 0;
      const refStrike = isL ? baseStrike + shift * cfg.strikeStp : baseStrike - shift * cfg.strikeStp;

      const signalId = `${instrument.symbol}_${b.time}_${isL ? 'LONG' : 'SHORT'}_${SETUP_SHORT[setupIdx]}`;
      if (!seenSignalIds.has(signalId)) {
        seenSignalIds.add(signalId);
        signals.push({
          id: signalId,
          strategyId: 'SUPERTREND_PRO_V2',
          strategyTag: 'ST',
          instrument: instrument.symbol,
          category: instrument.category,
          direction: isL ? 'LONG' : 'SHORT',
          optionBias: isL ? 'CE' : 'PE',
          tier: isRv ? 'REVERSAL' : (isStrong ? 'STRONG' : 'NORMAL'),
          setup: SETUP_NAMES[setupIdx],
          timestamp: b.time,
          signalCloseTime,
          entryTime,
          barIndex: i,
          entryBarIndex,
          confirmed: isConfirmed,
          signalClosePrice: r(b.close),
          entry,
          sl,
          t1,
          t2,
          t3,
          riskDistance: r(sigDist),
          slModel: cfg.slModel || 'ATR_BASELINE',
          riskReward: `1:${cfg.t1R} / 1:${cfg.t2R} / 1:${cfg.t3R}`,
          refStrike,
          quality: {
            score: isRv ? null : sc,
            maxScore,
            label: isRv ? 'Reversal (not scored)' : `${sc}/${maxScore}`,
            trendOk: isL ? trendBullOk : trendBearOk,
            htfOk: isL ? htfBullOk : htfBearOk,
            adx: Number(adx[i]?.toFixed(2)),
            atr: Number(atrV[i]?.toFixed(2)),
            rsi: Number.isFinite(rsiV[i]) ? Number(rsiV[i].toFixed(1)) : null,
            ema8Bias: Number.isFinite(ema8[i]) && Number.isFinite(ema13[i]) ? (ema8[i] >= ema13[i] ? 'BULL' : 'BEAR') : 'N/A',
            atrState: volLow ? 'LOW' : volExt ? 'EXTREME' : volHigh ? 'HIGH' : 'NORMAL',
            vwapState: !vwapAvail ? 'N/A' : (b.close > vwapV[i] ? 'BULLISH' : 'BEARISH'),
            momentumOk: isL ? momBull : momBear,
            extOk,
            volRatio: Number.isFinite(volM.volRatio[i]) ? volM.volRatio[i] : null,
            volSource: volM.volSource,
            volState: !Number.isFinite(volM.volRatio[i]) ? 'N/A' : (volM.volRatio[i] >= 1.25 ? 'SURGE' : volM.volRatio[i] < 0.75 ? 'LOW' : 'NORMAL')
          }
        });
      }
    }

    if (i === n - 1) {
      latestSnapshot = {
        time: b.time,
        close: b.close,
        supertrend: st[i],
        supertrendDir: upTrend ? 'BULLISH' : 'BEARISH',
        ema8: ema8[i],
        ema13: ema13[i],
        emaFast: emaFast[i],
        ema50: ema50[i],
        emaTrend: emaTrend[i],
        vwap: vwapV[i],
        rsi: rsiV[i],
        adx: adx[i],
        atr: atrV[i],
        atrState: volLow ? 'LOW' : volExt ? 'EXTREME' : volHigh ? 'HIGH' : 'NORMAL',
        htfState: !cfg.useHtf ? 'OFF' : htfBull ? 'BULLISH' : htfBear ? 'BEARISH' : 'WARMING',
        vwapState: !vwapAvail ? 'N/A (no volume)' : (b.close > vwapV[i] ? 'BULLISH' : 'BEARISH'),
        scoreL,
        scoreS,
        maxScore,
        needBuy,
        needStrong,
        rejectionL: reasonOf(true),
        rejectionS: reasonOf(false)
      };
    }
  }

  return {
    warmedUp: n >= cfg.minWarmupBars,
    barsEvaluated: n,
    signals,
    latest: latestSnapshot,
    series: {
      st, dir, ema8, ema13, emaFast, ema50, emaTrend,
      vwap: chartVwap.values,
      vwapIsTwap: chartVwap.isTwapFallback,
      vwapMode: chartVwap.vwapMode,
      volSma: volM.volSma,
      volRatio: volM.volRatio,
      volSource: volM.volSource,
      volProxySymbol: volM.volProxySymbol,
      bbUpper: bb.upper, bbMid: bb.mid, bbLower: bb.lower, rsi: rsiV, atr: atrV
    }
  };
}


/**
 * STRATEGY 2: 09:30–09:35 5-Min ORB Strategy (`ORB_930_935`)
 * 3 Setups:
 *  1) ORB_BREAKOUT         — Clean momentum candle closing above ORB_HIGH (LONG) / below ORB_LOW (SHORT)
 *  2) ORB_RETEST_REJECTION — Rejection at the ORB line AFTER breakout (pullback retest & bounce off ORB_HIGH/ORB_LOW)
 *  3) ORB_LINE_REJECTION   — Rejection at the ORB line BEFORE momentum holds (liquidity sweep / fakeout reversal)
 * Entry executes strictly on next candle open (HH:MM:01).
 */
export function evaluateORB930Strategy(instrument, bars, userCfg = {}, bars1m = null) {
  const cfg = {
    ...DEFAULT_STRATEGY_CONFIG,
    strikeStp: instrument?.strikeStep || 50,
    maxOrbTradesPerSide: 2,
    wideRangeAtrMult: 1.8,
    orbUse1mEntry: true,
    orbSlMode: 'WICK_STRUCT', // 'WICK_STRUCT' | 'ATR'
    orbAtrSlMult: 1.2,
    orbMinRR: 2.0,
    ...userCfg
  };
  const n5 = Array.isArray(bars) ? bars.length : 0;
  if (n5 < 5) return { signals: [], orbRanges: [], latestOrb: null };

  const atr5mArr = calcATR(bars, cfg.atrLen || 14);
  const precision = instrument?.precision ?? 2;
  const r = (v) => Number(v.toFixed(precision));

  // Step 1: Lock the 09:30–09:35 5-minute Opening Range (ORB High / Low / Mid / Range) per trading day
  const orbByDay = new Map();
  const atr5mByDay = new Map();
  for (let i = 0; i < n5; i++) {
    const b = bars[i];
    const info = getISTInfo(b.time);
    if (Number.isFinite(atr5mArr[i]) && atr5mArr[i] > 0) atr5mByDay.set(info.dateKey, atr5mArr[i]);
    if (info.minutes === 570) {
      const mid = (b.high + b.low) / 2;
      orbByDay.set(info.dateKey, {
        date: info.dateKey, barIndex: i, barTime: b.time,
        high: r(b.high), low: r(b.low), mid: r(mid), range: r(b.high - b.low),
        atr5m: Number.isFinite(atr5mArr[i]) && atr5mArr[i] > 0 ? atr5mArr[i] : Math.max(12, (b.high - b.low) * 0.5)
      });
    }
  }

  // Also build today's 09:30–09:35 ORB directly from 1m candles (09:30..09:34) if 5m bar hasn't closed/arrived yet
  const has1m = Boolean(cfg.orbUse1mEntry && Array.isArray(bars1m) && bars1m.length >= 10);
  const daysWith1m = new Set();
  if (has1m) {
    const orb1mBuckets = new Map();
    for (const b1 of bars1m) {
      const info1 = getISTInfo(b1.time);
      daysWith1m.add(info1.dateKey);
      if (info1.minutes >= 570 && info1.minutes <= 574) {
        let bk = orb1mBuckets.get(info1.dateKey);
        if (!bk) { bk = { high: b1.high, low: b1.low, barTime: b1.time, count: 0 }; orb1mBuckets.set(info1.dateKey, bk); }
        bk.high = Math.max(bk.high, b1.high);
        bk.low = Math.min(bk.low, b1.low);
        bk.barTime = Math.min(bk.barTime, b1.time);
        bk.count++;
      }
    }
    for (const [dKey, bk] of orb1mBuckets.entries()) {
      if (!orbByDay.has(dKey) && bk.count >= 5) {
        const mid = (bk.high + bk.low) / 2;
        const fallbackAtr = atr5mByDay.get(dKey) || atr5mArr[n5 - 1] || Math.max(12, (bk.high - bk.low) * 0.5);
        orbByDay.set(dKey, {
          date: dKey, barIndex: -1, barTime: bk.barTime,
          high: r(bk.high), low: r(bk.low), mid: r(mid), range: r(bk.high - bk.low),
          atr5m: fallbackAtr
        });
      }
    }
  }

  /**
   * 2-Step ORB Price-Action Engine (`1m` entry timeframe on live/recent days, `5m` on older history):
   * 1. Arm: Any closed candle after 09:35 closes OUTSIDE the ORB range (`close > ORB High` for LONG; `close < ORB Low` for SHORT).
   * 2. Trigger: A subsequent closed candle TOUCHES that ORB line, forms a REJECTION WICK (`>= 30%` of candle range),
   *    and CLOSES CLEANLY OUTSIDE the ORB line (`close > ORB High` for LONG; `close < ORB Low` for SHORT).
   * 3. Strength Grading: `STRONG` vs `NORMAL` based on wick %, close location, and VWAP / EMA 8-13 alignment.
   * 4. SL Mode:
   *    - `WICK_STRUCT` (default): Valid candle/wick low (LONG) or high (SHORT) of rejection bar + previous 1-2 closed candles (+ tiny buffer).
   *    - `ATR`: `5m ATR × orbAtrSlMult` (configurable, default 1.2×).
   * 5. Targets: Minimum `1:2` (`T1 = orbMinRR`, `T2 = orbMinRR + 1`, `T3 = orbMinRR + 2`).
   */
  const evaluateOnStream = (streamBars, tfMinutes, filterDayFn) => {
    const n = streamBars.length;
    if (n < 5) return [];
    const closes = streamBars.map((b) => b.close);
    const ema8 = calcEMA(closes, 8);
    const ema13 = calcEMA(closes, 13);
    const atrLocal = calcATR(streamBars, cfg.atrLen || 14);
    const { adx } = calcDMI(streamBars, cfg.adxLen || 14);
    const rsiV = calcRSI(closes, 14);
    const chartVwap = calcChartSessionVWAP(streamBars);
    const volM = calcVolumeMetrics(streamBars, 20);

    const out = [];
    const seenIds = new Set();
    const dayState = new Map();
    const is1m = tfMinutes === 1;
    const minSigGap = is1m ? 5 : 2;
    const minRR = Math.max(2.0, Number(cfg.orbMinRR) || 2.0);
    const useAtrSl = String(cfg.orbSlMode || 'WICK_STRUCT').toUpperCase() === 'ATR';
    const atrSlMult = Math.max(0.5, Math.min(3.0, Number(cfg.orbAtrSlMult) || 1.2));

    for (let i = 1; i < n; i++) {
      const b = streamBars[i];
      if (b.confirmed === false) continue;
      const info = getISTInfo(b.time);
      if (!filterDayFn(info.dateKey)) continue;
      const orb = orbByDay.get(info.dateKey);
      if (!orb || info.minutes < 575 || info.minutes > 885) continue;
      if (!is1m && orb.barIndex >= 0 && i <= orb.barIndex) continue;

      let ds = dayState.get(info.dateKey);
      if (!ds) {
        ds = { longCount: 0, shortCount: 0, armedUp: false, armedDn: false, armedUpBar: -1, armedDnBar: -1, lastSigBar: -999 };
        dayState.set(info.dateKey, ds);
      }

      const atr5 = Number.isFinite(orb.atr5m) && orb.atr5m > 0
        ? orb.atr5m
        : (Number.isFinite(atrLocal[i]) && atrLocal[i] > 0 ? atrLocal[i] * (is1m ? 2.1 : 1) : Math.max(12, orb.range * 0.5));
      const barRng = Math.max(0.05, b.high - b.low);
      const bodyPct = (Math.abs(b.close - b.open) / barRng) * 100;
      const upperWickPct = ((b.high - Math.max(b.open, b.close)) / barRng) * 100;
      const lowerWickPct = ((Math.min(b.open, b.close) - b.low) / barRng) * 100;
      const closeLoc = ((b.close - b.low) / barRng) * 100;
      const bullBar = b.close > b.open;
      const bearBar = b.close < b.open;
      const touchTol = Math.max(2, atr5 * (is1m ? 0.14 : 0.20));
      const vwapVal = chartVwap.values[i];

      let chosen = null;

      // Step 2: Check for Line-Touch Wick Rejection + Close Outside on an ALREADY-ARMED side!
      if ((i - ds.lastSigBar) >= minSigGap) {
        // LONG: Previously closed above ORB High -> Current candle touches ORB High, leaves lower wick >= 30%, closes cleanly above ORB High
        const longTouch = ds.armedUp && i > ds.armedUpBar
          && b.low <= (orb.high + touchTol)
          && b.close > orb.high
          && lowerWickPct >= 30
          && (bullBar || closeLoc >= 58);

        // SHORT: Previously closed below ORB Low -> Current candle touches ORB Low, leaves upper wick >= 30%, closes cleanly below ORB Low
        const shortTouch = ds.armedDn && i > ds.armedDnBar
          && b.high >= (orb.low - touchTol)
          && b.close < orb.low
          && upperWickPct >= 30
          && (bearBar || closeLoc <= 42);

        if (longTouch && ds.longCount < cfg.maxOrbTradesPerSide) {
          const vwapOk = !Number.isFinite(vwapVal) || b.close >= vwapVal;
          const emaOk = !Number.isFinite(ema8[i]) || !Number.isFinite(ema13[i]) || ema8[i] >= ema13[i];
          const strongWick = lowerWickPct >= 45 && closeLoc >= 65;
          const isStrong = strongWick && (vwapOk || emaOk);
          // Valid candle/wick SL from current rejection bar & previous 1-2 closed candles
          const lookbackLows = [b.low];
          if (i >= 1 && getISTInfo(streamBars[i - 1].time).dateKey === info.dateKey) lookbackLows.push(streamBars[i - 1].low);
          if (i >= 2 && getISTInfo(streamBars[i - 2].time).dateKey === info.dateKey) lookbackLows.push(streamBars[i - 2].low);
          const structLow = Math.min(...lookbackLows);
          const structBuf = Math.max(2, Math.min(6, atr5 * 0.08));
          chosen = {
            isLong: true,
            setup: 'ORB_WICK_RETEST',
            tier: isStrong ? 'STRONG' : 'NORMAL',
            rawStructSL: structLow - structBuf,
            qualityScore: isStrong ? 6 : 5,
            wickPct: Number(lowerWickPct.toFixed(0)),
            note: `ORB High Touch + ${lowerWickPct.toFixed(0)}% Lower Rejection Wick (${tfMinutes}m)`
          };
        } else if (shortTouch && ds.shortCount < cfg.maxOrbTradesPerSide) {
          const vwapOk = !Number.isFinite(vwapVal) || b.close <= vwapVal;
          const emaOk = !Number.isFinite(ema8[i]) || !Number.isFinite(ema13[i]) || ema8[i] <= ema13[i];
          const strongWick = upperWickPct >= 45 && closeLoc <= 35;
          const isStrong = strongWick && (vwapOk || emaOk);
          const lookbackHighs = [b.high];
          if (i >= 1 && getISTInfo(streamBars[i - 1].time).dateKey === info.dateKey) lookbackHighs.push(streamBars[i - 1].high);
          if (i >= 2 && getISTInfo(streamBars[i - 2].time).dateKey === info.dateKey) lookbackHighs.push(streamBars[i - 2].high);
          const structHigh = Math.max(...lookbackHighs);
          const structBuf = Math.max(2, Math.min(6, atr5 * 0.08));
          chosen = {
            isLong: false,
            setup: 'ORB_WICK_RETEST',
            tier: isStrong ? 'STRONG' : 'NORMAL',
            rawStructSL: structHigh + structBuf,
            qualityScore: isStrong ? 6 : 5,
            wickPct: Number(upperWickPct.toFixed(0)),
            note: `ORB Low Touch + ${upperWickPct.toFixed(0)}% Upper Rejection Wick (${tfMinutes}m)`
          };
        }
      }

      // Step 1: Arm breakout side whenever any closed candle finishes cleanly outside ORB High or ORB Low
      if (b.close > orb.high) {
        if (!ds.armedUp) { ds.armedUp = true; ds.armedUpBar = i; }
      } else if (b.close < orb.low) {
        if (!ds.armedDn) { ds.armedDn = true; ds.armedDnBar = i; }
      }

      if (!chosen) continue;

      const orbVr = volM.volRatio[i];
      const nextBar = (i + 1 < n) ? streamBars[i + 1] : null;
      const sameDayNext = nextBar && (getISTInfo(nextBar.time).dateKey === info.dateKey);
      const rawEntry = sameDayNext ? nextBar.open : b.close;
      const signalCloseTime = b.time + tfMinutes * 60 * 1000;
      const entryTime = signalCloseTime + 1000;

      let mappedBarIdx = i;
      let mappedEntryIdx = sameDayNext ? (i + 1) : i;
      if (is1m) {
        const bucket5mTs = Math.floor(b.time / 300000) * 300000;
        const idx5 = bars.findIndex((x) => x.time >= bucket5mTs);
        mappedBarIdx = idx5 >= 0 ? idx5 : (n5 - 1);
        mappedEntryIdx = mappedBarIdx;
      }

      // Compute Stop-Loss distance from selected ORB SL Mode (`WICK_STRUCT` vs `ATR`)
      let dist;
      if (useAtrSl) {
        dist = Math.max(8, atr5 * atrSlMult);
      } else {
        dist = chosen.isLong ? (rawEntry - chosen.rawStructSL) : (chosen.rawStructSL - rawEntry);
        const minSlDist = Math.max(8, atr5 * 0.30);
        const maxSlDist = Math.max(minSlDist + 5, atr5 * 1.85);
        if (!Number.isFinite(dist) || dist < minSlDist) dist = minSlDist;
        if (dist > maxSlDist) dist = maxSlDist;
      }

      const finalSL = chosen.isLong ? (rawEntry - dist) : (rawEntry + dist);
      // Minimum Target 1:2 (T1 = minRR, T2 = minRR+1, T3 = minRR+2)
      const r1 = minRR, r2 = minRR + 1, r3 = minRR + 2;
      const t1 = chosen.isLong ? (rawEntry + dist * r1) : (rawEntry - dist * r1);
      const t2 = chosen.isLong ? (rawEntry + dist * r2) : (rawEntry - dist * r2);
      const t3 = chosen.isLong ? (rawEntry + dist * r3) : (rawEntry - dist * r3);
      const baseStrike = Math.round(rawEntry / cfg.strikeStp) * cfg.strikeStp;
      const sigId = `${instrument.symbol}_${b.time}_ORB${tfMinutes}M_${chosen.isLong ? 'LONG' : 'SHORT'}_${chosen.setup}`;
      if (seenIds.has(sigId)) continue;
      seenIds.add(sigId);

      if (chosen.isLong) ds.longCount++; else ds.shortCount++;
      ds.lastSigBar = i;

      const vwapAligned = Number.isFinite(vwapVal) ? (chosen.isLong ? b.close >= vwapVal : b.close <= vwapVal) : true;
      const emaAligned = Number.isFinite(ema8[i]) && Number.isFinite(ema13[i]) ? (chosen.isLong ? ema8[i] >= ema13[i] : ema8[i] <= ema13[i]) : true;
      const score = Math.min(6, chosen.qualityScore + (vwapAligned ? 1 : 0));

      out.push({
        id: sigId, strategyId: 'ORB_930_935', strategyTag: is1m ? 'ORB 1m' : 'ORB', entryTimeframe: `${tfMinutes}m`,
        instrument: instrument.symbol, category: instrument.category,
        direction: chosen.isLong ? 'LONG' : 'SHORT', optionBias: chosen.isLong ? 'CE' : 'PE',
        tier: chosen.tier, setup: chosen.setup, timestamp: b.time, signalCloseTime, entryTime,
        barIndex: mappedBarIdx, entryBarIndex: mappedEntryIdx, confirmed: true, signalClosePrice: r(b.close),
        entry: r(rawEntry), sl: r(finalSL), t1: r(t1), t2: r(t2), t3: r(t3),
        riskDistance: r(dist), slModel: useAtrSl ? `ORB_ATR_${atrSlMult}x` : 'ORB_WICK_STRUCT',
        riskReward: `1:${r1} / 1:${r2} / 1:${r3}`, refStrike: baseStrike, orbRef: orb,
        quality: {
          score, maxScore: 6, label: `${score}/6`, trendOk: emaAligned, htfOk: vwapAligned,
          adx: Number((adx[i] || 0).toFixed(2)), atr: Number(atr5.toFixed(2)), rsi: Number.isFinite(rsiV[i]) ? Number(rsiV[i].toFixed(1)) : null,
          ema8Bias: Number.isFinite(ema8[i]) && Number.isFinite(ema13[i]) ? (ema8[i] >= ema13[i] ? 'BULL' : 'BEAR') : 'N/A',
          atrState: useAtrSl ? `ATR_${atrSlMult}x` : `WICK_${chosen.wickPct}%`,
          vwapState: !Number.isFinite(vwapVal) ? 'N/A' : (b.close >= vwapVal ? 'BULLISH' : 'BEARISH'),
          momentumOk: true, extOk: true, note: chosen.note,
          volRatio: Number.isFinite(orbVr) ? orbVr : null,
          volSource: volM.volSource,
          volState: !Number.isFinite(orbVr) ? 'N/A' : (orbVr >= 1.25 ? 'SURGE' : orbVr < 0.75 ? 'LOW' : 'NORMAL')
        }
      });
    }
    return out;
  };

  const sigs5mOlder = evaluateOnStream(bars, 5, (dKey) => !has1m || !daysWith1m.has(dKey));
  const sigs1mLive = has1m ? evaluateOnStream(bars1m, 1, (dKey) => daysWith1m.has(dKey)) : [];
  const signals = [...sigs5mOlder, ...sigs1mLive].sort((a, b) => a.timestamp - b.timestamp);

  const orbRanges = Array.from(orbByDay.values()).sort((a, b) => a.barTime - b.barTime);
  return { signals, orbRanges, latestOrb: orbRanges.length ? orbRanges[orbRanges.length - 1] : null, uses1mEntry: has1m };
}

/**
 * STRATEGY 3: VWAP Price Action Strategy (`VWAP_PRICE_ACTION`)
 * 3 Setups: VWAP_EMA_CONFLUENCE, VWAP_PULLBACK, VWAP_RECLAIM
 */
export function evaluateVwapPriceActionStrategy(instrument, bars, userCfg = {}) {
  const cfg = { ...DEFAULT_STRATEGY_CONFIG, strikeStp: instrument?.strikeStep || 50, gapBars: 4, ...userCfg };
  const n = Array.isArray(bars) ? bars.length : 0;
  if (n < 15) return { signals: [], vwapIsTwap: false };

  const closes = bars.map((b) => b.close);
  const ema8 = calcEMA(closes, 8);
  const ema13 = calcEMA(closes, 13);
  const atrV = calcATR(bars, cfg.atrLen || 14);
  const { adx } = calcDMI(bars, cfg.adxLen || 14);
  const rsiV = calcRSI(closes, 14);
  const chartVwap = calcChartSessionVWAP(bars);
  const volM = calcVolumeMetrics(bars, 20);
  const vwap = chartVwap.values;
  const precision = instrument?.precision ?? 2;
  const r = (v) => Number(v.toFixed(precision));

  const signals = [];
  const seenIds = new Set();
  let lastLongBar = -999, lastShortBar = -999;

  for (let i = 3; i < n; i++) {
    const b = bars[i];
    if (b.confirmed === false) continue;
    const info = getISTInfo(b.time);
    if (info.minutes < 570 || info.minutes > 900) continue;
    const vw = vwap[i];
    if (!Number.isFinite(vw) || !Number.isFinite(atrV[i]) || atrV[i] <= 0) continue;
    if (getISTInfo(bars[i - 1].time).dateKey !== info.dateKey) continue;

    const atr = atrV[i];
    const barRng = Math.max(0.05, b.high - b.low);
    const bodyPct = (Math.abs(b.close - b.open) / barRng) * 100;
    const upperWickPct = ((b.high - Math.max(b.open, b.close)) / barRng) * 100;
    const lowerWickPct = ((Math.min(b.open, b.close) - b.low) / barRng) * 100;
    const closeLoc = ((b.close - b.low) / barRng) * 100;
    const bullBar = b.close > b.open, bearBar = b.close < b.open;
    const adxVal = adx[i] || 0;
    const e8 = ema8[i], e13 = ema13[i];
    const emaBull = Number.isFinite(e8) && Number.isFinite(e13) && e8 > e13;
    const emaBear = Number.isFinite(e8) && Number.isFinite(e13) && e8 < e13;
    const vwapNearEma = Number.isFinite(e8) && Number.isFinite(e13) && Math.abs(vw - ((e8 + e13) / 2)) <= atr * 0.30;

    const prev1Above = Number.isFinite(vwap[i - 1]) && bars[i - 1].close > vwap[i - 1];
    const prev2Above = Number.isFinite(vwap[i - 2]) && bars[i - 2].close > vwap[i - 2];
    const prev1Below = Number.isFinite(vwap[i - 1]) && bars[i - 1].close < vwap[i - 1];
    const prev2Below = Number.isFinite(vwap[i - 2]) && bars[i - 2].close < vwap[i - 2];

    let chosen = null;
    if (vwapNearEma && emaBull && b.low <= vw + atr * 0.15 && b.close > vw && (bullBar || lowerWickPct >= 38) && closeLoc >= 58 && (i - lastLongBar) >= cfg.gapBars) {
      chosen = { isLong: true, setup: 'VWAP_EMA_CONFLUENCE', tier: 'STRONG', rawSL: Math.min(b.low, vw) - atr * 0.15, score: 6 };
    } else if (vwapNearEma && emaBear && b.high >= vw - atr * 0.15 && b.close < vw && (bearBar || upperWickPct >= 38) && closeLoc <= 42 && (i - lastShortBar) >= cfg.gapBars) {
      chosen = { isLong: false, setup: 'VWAP_EMA_CONFLUENCE', tier: 'STRONG', rawSL: Math.max(b.high, vw) + atr * 0.15, score: 6 };
    } else if (emaBull && prev1Above && b.low <= vw + atr * 0.15 && b.close > vw && ((bullBar && bodyPct >= 40) || lowerWickPct >= 40) && closeLoc >= 60 && (i - lastLongBar) >= cfg.gapBars) {
      chosen = { isLong: true, setup: 'VWAP_PULLBACK', tier: adxVal >= 20 ? 'STRONG' : 'NORMAL', rawSL: b.low - atr * 0.15, score: 5 };
    } else if (emaBear && prev1Below && b.high >= vw - atr * 0.15 && b.close < vw && ((bearBar && bodyPct >= 40) || upperWickPct >= 40) && closeLoc <= 40 && (i - lastShortBar) >= cfg.gapBars) {
      chosen = { isLong: false, setup: 'VWAP_PULLBACK', tier: adxVal >= 20 ? 'STRONG' : 'NORMAL', rawSL: b.high + atr * 0.15, score: 5 };
    } else if (prev1Below && prev2Below && b.close > vw && bullBar && bodyPct >= 50 && closeLoc >= 68 && adxVal >= 17 && (i - lastLongBar) >= cfg.gapBars) {
      chosen = { isLong: true, setup: 'VWAP_RECLAIM', tier: adxVal >= 22 ? 'STRONG' : 'NORMAL', rawSL: Math.min(b.low, vw - atr * 0.25) - atr * 0.12, score: 5 };
    } else if (prev1Above && prev2Above && b.close < vw && bearBar && bodyPct >= 50 && closeLoc <= 32 && adxVal >= 17 && (i - lastShortBar) >= cfg.gapBars) {
      chosen = { isLong: false, setup: 'VWAP_RECLAIM', tier: adxVal >= 22 ? 'STRONG' : 'NORMAL', rawSL: Math.max(b.high, vw + atr * 0.25) + atr * 0.12, score: 5 };
    }

    if (!chosen) continue;
    const vwVr = volM.volRatio[i];
    if (cfg.strictVolumeGate && chosen.setup === 'VWAP_RECLAIM' && Number.isFinite(vwVr) && vwVr < (cfg.minBreakoutVolRatio || 1.1)) continue;

    const nextBar = (i + 1 < n) ? bars[i + 1] : null;
    const sameDayNext = nextBar && (getISTInfo(nextBar.time).dateKey === info.dateKey);
    const rawEntry = sameDayNext ? nextBar.open : b.close;
    const entryBarIndex = sameDayNext ? (i + 1) : i;
    const signalCloseTime = b.time + 5 * 60 * 1000;
    const entryTime = signalCloseTime + 1000;

    let dist = chosen.isLong ? (rawEntry - chosen.rawSL) : (chosen.rawSL - rawEntry);
    const minDist = Math.max(1, atr * 0.5), maxDist = Math.max(minDist + 1, atr * 1.5);
    if (!Number.isFinite(dist) || dist < minDist) dist = Math.max(minDist, atr * 0.8);
    if (dist > maxDist) dist = maxDist;

    const finalSL = chosen.isLong ? (rawEntry - dist) : (rawEntry + dist);
    const t1 = chosen.isLong ? (rawEntry + dist * cfg.t1R) : (rawEntry - dist * cfg.t1R);
    const t2 = chosen.isLong ? (rawEntry + dist * cfg.t2R) : (rawEntry - dist * cfg.t2R);
    const t3 = chosen.isLong ? (rawEntry + dist * cfg.t3R) : (rawEntry - dist * cfg.t3R);
    const baseStrike = Math.round(rawEntry / cfg.strikeStp) * cfg.strikeStp;
    const sigId = `${instrument.symbol}_${b.time}_VWAP_${chosen.isLong ? 'LONG' : 'SHORT'}_${chosen.setup}`;
    if (seenIds.has(sigId)) continue;
    seenIds.add(sigId);

    if (chosen.isLong) lastLongBar = i; else lastShortBar = i;

    signals.push({
      id: sigId, strategyId: 'VWAP_PRICE_ACTION', strategyTag: 'VWAP', instrument: instrument.symbol, category: instrument.category,
      direction: chosen.isLong ? 'LONG' : 'SHORT', optionBias: chosen.isLong ? 'CE' : 'PE',
      tier: chosen.tier, setup: chosen.setup, timestamp: b.time, signalCloseTime, entryTime,
      barIndex: i, entryBarIndex, confirmed: true, signalClosePrice: r(b.close),
      entry: r(rawEntry), sl: r(finalSL), t1: r(t1), t2: r(t2), t3: r(t3),
      riskDistance: r(dist), slModel: 'VWAP_STRUCT',
      riskReward: `1:${cfg.t1R} / 1:${cfg.t2R} / 1:${cfg.t3R}`, refStrike: baseStrike, vwapIsTwap: chartVwap.isTwapFallback,
      quality: {
        score: chosen.score, maxScore: 6, label: `${chosen.score}/6`, trendOk: chosen.isLong ? emaBull : emaBear, htfOk: true,
        adx: Number(adxVal.toFixed(2)), atr: Number(atr.toFixed(2)), rsi: Number.isFinite(rsiV[i]) ? Number(rsiV[i].toFixed(1)) : null,
        ema8Bias: emaBull ? 'BULL' : emaBear ? 'BEAR' : 'N/A', atrState: 'NORMAL',
        vwapState: chartVwap.isTwapFallback ? (chosen.isLong ? 'TWAP_BULL' : 'TWAP_BEAR') : (chosen.isLong ? 'VWAP_BULL' : 'VWAP_BEAR'),
        momentumOk: true, extOk: true,
        volRatio: Number.isFinite(vwVr) ? vwVr : null,
        volSource: volM.volSource,
        volState: !Number.isFinite(vwVr) ? 'N/A' : (vwVr >= 1.25 ? 'SURGE' : vwVr < 0.75 ? 'LOW' : 'NORMAL')
      }
    });
  }

  return { signals, vwapIsTwap: chartVwap.isTwapFallback };
}

// Lightweight Black-Scholes Greeks helper for exact Prediction vs. Actual Option Valuation
const _SQRT_2PI = Math.sqrt(2 * Math.PI);
function _bsNormPDF(x) { return Math.exp(-0.5 * x * x) / _SQRT_2PI; }
function _bsNormCDF(x) {
  const s = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + s * y);
}

function _bsOptionPriceAndGreeks(spot, strike, dteDays, ivPct, optType = 'CE', r = 0.068) {
  const S = Math.max(1, Number(spot) || 1);
  const K = Math.max(1, Number(strike) || 1);
  const T = Math.max(0.0004, (Number(dteDays) || 0.25) / 365);
  const sig = Math.max(0.05, Math.min(2.0, (Number(ivPct) || 14.5) / 100));
  const isCall = optType === 'CE';
  const sqT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sig * sig) * T) / (sig * sqT);
  const d2 = d1 - sig * sqT;
  const pdf = _bsNormPDF(d1);
  const disc = Math.exp(-r * T);
  const price = isCall
    ? Math.max(0.5, S * _bsNormCDF(d1) - K * disc * _bsNormCDF(d2))
    : Math.max(0.5, K * disc * _bsNormCDF(-d2) - S * _bsNormCDF(-d1));
  const delta = isCall ? _bsNormCDF(d1) : (_bsNormCDF(d1) - 1);
  const gamma = pdf / (S * sig * sqT);
  const thetaAnnual = isCall
    ? (-(S * pdf * sig) / (2 * sqT) - r * K * disc * _bsNormCDF(d2))
    : (-(S * pdf * sig) / (2 * sqT) + r * K * disc * _bsNormCDF(-d2));
  const thetaPerDay = thetaAnnual / 365;
  const vega = (S * pdf * sqT) / 100;
  return {
    price: Number(price.toFixed(2)),
    delta: Number(delta.toFixed(3)),
    gamma: Number(gamma.toFixed(5)),
    thetaPerDay: Number(thetaPerDay.toFixed(2)),
    vega: Number(vega.toFixed(2))
  };
}

/**
 * Compute realistic DTE (in trading-calendar days) at a historical signal timestamp
 * following SEBI 2026 expiry weekdays (NIFTY Tue weekly, SENSEX Thu weekly, others Monthly Last Tue).
 */
function _estimateDteAtTimestamp(tsMs, symbol = 'NIFTY') {
  const sym = String(symbol || 'NIFTY').toUpperCase();
  const ist = new Date(tsMs + 19800000);
  const dow = ist.getUTCDay(); // 0 Sun..6 Sat
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const remToday = Math.max(0.05, Math.min(1, (930 - mins) / 375));
  const targetDow = sym === 'SENSEX' ? 4 : 2;
  const isWeekly = sym === 'NIFTY' || sym === 'SENSEX';

  if (isWeekly) {
    let diff = (targetDow - dow + 7) % 7;
    if (diff === 0) return Number(Math.max(0.18, remToday * 0.75).toFixed(2));
    return Number((diff - 1 + remToday).toFixed(2));
  }
  // Monthly-only NSE indices: days until last Tuesday of the current/next month
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth();
  let lastD = new Date(Date.UTC(y, m + 1, 0));
  while (lastD.getUTCDay() !== 2) lastD = new Date(lastD.getTime() - 86400000);
  let days = Math.round((lastD.getTime() - Date.UTC(y, m, ist.getUTCDate())) / 86400000);
  if (days < 0) days += 28;
  return Number(Math.max(0.35, days + remToday).toFixed(2));
}

function _pickStrikeForDelta(spot, dteDays, ivPct, optType, targetAbsDelta, step = 50) {
  const atm = Math.round(spot / step) * step;
  let bestK = atm, bestDiff = Infinity;
  for (let k = -8; k <= 8; k++) {
    const strike = atm + k * step;
    const bs = _bsOptionPriceAndGreeks(spot, strike, dteDays, ivPct, optType);
    const diff = Math.abs(Math.abs(bs.delta) - targetAbsDelta);
    if (diff < bestDiff) { bestDiff = diff; bestK = strike; }
  }
  return bestK;
}

/**
 * Evaluate EVERY confirmed signal's Prediction vs. Actual Market Outcome with:
 * - Explicit Time Period windowing (`ALL`, `TODAY`, `5D`, `15D`, `30D`) and exact date/bar metadata
 * - Real Black-Scholes Greeks-Adjusted Option Valuation (Delta + Gamma + Theta Decay + IV shift + 2026 0.15% STT & brokerage)
 * - 3 Execution Lenses: `SINGLE_OPT` (Option Buyer), `DEBIT_SPREAD`, and `CREDIT_SPREAD`
 * - "Spot Won, Option Lost" (`THETA_TRAP`) detection & Setup/Session Effectiveness Verdict
 */
/**
 * Historical Greeks Strike & Option Level Estimator for past signals (where today's live chain
 * is at a different Spot level). Anchors the strike cleanly to `sig.entry` instead of today's Spot!
 */
export function estimateHistoricalOptionSetupForSignal(sig, { lotSize = 65, strikeStep = 50, targetDelta = 0.55, ivPct = 14.5 } = {}) {
  const spotEntry = Number(sig?.entry);
  if (!Number.isFinite(spotEntry) || spotEntry <= 0) return null;
  const isLong = sig.direction === 'LONG';
  const ot = isLong ? 'CE' : 'PE';
  const dte = _estimateDteAtTimestamp(sig.entryTime || sig.timestamp || Date.now(), sig.instrument || 'NIFTY');
  const strike = _pickStrikeForDelta(spotEntry, dte, ivPct, ot, targetDelta, strikeStep);
  const atEntry = _bsOptionPriceAndGreeks(spotEntry, strike, dte, ivPct, ot);

  const projectAt = (targetSpot, holdMins = 15) => {
    const dteLater = Math.max(0.03, dte - Math.min(dte * 0.85, holdMins / 375));
    const px = _bsOptionPriceAndGreeks(targetSpot, strike, dteLater, ivPct, ot).price;
    return Number(px.toFixed(2));
  };

  const optEntry = atEntry.price;
  const optSL = Math.max(0.5, Math.min(optEntry - 0.5, projectAt(sig.sl, 15)));
  const optT1 = Math.max(optEntry + 0.5, projectAt(sig.t1, 18));
  const optT2 = Math.max(optT1 + 0.5, projectAt(sig.t2, 35));
  const optT3 = Math.max(optT2 + 0.5, projectAt(sig.t3, 60));
  const riskPerUnit = Number(Math.max(0.5, optEntry - optSL).toFixed(2));

  return {
    strike,
    optionType: ot,
    dte,
    ltp: optEntry,
    optEntry,
    optSL,
    optT1,
    optT2,
    optT3,
    delta: atEntry.delta,
    gamma: atEntry.gamma,
    theta: atEntry.thetaPerDay,
    vega: atEntry.vega,
    iv: Number(ivPct),
    riskPerUnit,
    estRiskPerLot: Number((riskPerUnit * lotSize).toFixed(2)),
    projectAt
  };
}

/**
 * Evaluate EVERY confirmed signal's Prediction vs. Actual Market Outcome with:
 * - Explicit Time Period windowing (`ALL`, `TODAY`, `5D`, `15D`, `30D`, `90D`, `180D`, `365D`, `730D`)
 * - Selectable Exit Rule:
 *     `BOOK_T1`          — Close 100% immediately at T1 or SL (zero T1->BE Theta giveback!)
 *     `PARTIAL_T1_TRAIL` — Book 50% at T1 + Trail 50% (T1->BE, T2->T1, T3)
 *     `BOOK_T2`          — Close 100% at T2 or SL
 *     `FULL_TRAIL`       — Trail 100% (T1->BE, T2->T1, T3)
 * - Clean Black-Scholes Greeks Option Repricing (true time decay without artificial extra IV crush on winners)
 * - Apples-to-apples Spot Exit Win % vs Option Net Win %
 */
export function evaluateSignalsPredictionVsActual(signals = [], bars5m = [], options = {}) {
  const eodSquareOff = options.eodSquareOff !== false;
  const eodMinutes = 15 * 60 + 15;
  const periodFilter = String(options.periodFilter || 'ALL').toUpperCase();
  const strategyFilter = String(options.strategyFilter || 'ALL').toUpperCase();
  const executionLens = String(options.executionLens || 'SINGLE_OPT').toUpperCase();
  const exitRule = String(options.exitRule || 'FULL_TRAIL').toUpperCase(); // BOOK_T1 | PARTIAL_T1_TRAIL | BOOK_T2 | FULL_TRAIL
  const symbol = String(options.symbol || signals[0]?.instrument || 'NIFTY').toUpperCase();
  const lotSize = Math.max(1, Number(options.lotSize) || (symbol === 'SENSEX' ? 25 : symbol === 'BANKNIFTY' ? 30 : symbol === 'FINNIFTY' ? 60 : symbol === 'MIDCPNIFTY' ? 120 : 65));
  const strikeStep = Math.max(1, Number(options.strikeStep) || (symbol === 'SENSEX' || symbol === 'BANKNIFTY' ? 100 : symbol === 'MIDCPNIFTY' ? 25 : 50));
  const lots = Math.max(1, Number(options.lots) || 1);
  const qty = lots * lotSize;
  const baseIvPct = Math.max(7, Math.min(60, Number(options.ivPct) || 14.5));
  const targetDelta = Math.max(0.25, Math.min(0.80, Number(options.targetDelta) || 0.55));
  const brokeragePerOrder = Number(options.brokeragePerOrder ?? 20);
  const sttRate = Number(options.sttAndTaxesPct ?? 0.0015);

  const emptyOut = {
    periodInfo: {
      symbol, periodFilter, strategyFilter, executionLens, exitRule, lots, lotSize, qty, targetDelta, ivPct: baseIvPct,
      fromTime: null, toTime: null, tradingDays: 0, barsCount: 0, totalLoadedBars: Array.isArray(bars5m) ? bars5m.length : 0
    },
    rows: [],
    byStrategy: [],
    bySetup: [],
    bySession: [],
    verdict: { grade: '--', badgeCls: 'b-neutral', title: 'Awaiting Signals', detail: 'Fetch 5m candles to evaluate Spot & Greeks-adjusted Option effectiveness.' },
    summary: {
      total: 0, resolved: 0, active: 0, t1PlusHits: 0, t2PlusHits: 0, t3Hits: 0, slHits: 0,
      spotExitWins: 0, spotExitWinPct: 0, accuracyPct: 0, dirWinPct: 0, avgMfePts: 0, avgMaePts: 0, netActualPts: 0,
      optionWins: 0, optionLosses: 0, optionNetWinPct: 0, optionProfitFactor: 0,
      totalOptionGrossINR: 0, totalOptionNetINR: 0, totalThetaBurnINR: 0, totalCostsINR: 0,
      avgOptionRoiPct: 0, thetaTrapCount: 0
    }
  };

  if (!Array.isArray(bars5m) || bars5m.length < 2) return emptyOut;

  const getIST = (ts) => {
    const d = new Date(ts + 19800000);
    return { day: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
  };

  const allDays = Array.from(new Set(bars5m.map((b) => getIST(b.time).day))).sort();
  let allowedDays = new Set(allDays);
  if (periodFilter === 'TODAY' && allDays.length) allowedDays = new Set([allDays[allDays.length - 1]]);
  else if (periodFilter === '5D') allowedDays = new Set(allDays.slice(-5));
  else if (periodFilter === '15D') allowedDays = new Set(allDays.slice(-15));
  else if (periodFilter === '30D') allowedDays = new Set(allDays.slice(-30));
  else if (periodFilter === '90D') allowedDays = new Set(allDays.slice(-90));
  else if (periodFilter === '180D') allowedDays = new Set(allDays.slice(-180));
  else if (periodFilter === '365D' || periodFilter === '1Y') allowedDays = new Set(allDays.slice(-260));
  else if (periodFilter === '730D' || periodFilter === '2Y') allowedDays = new Set(allDays.slice(-520));

  const windowBars = bars5m.filter((b) => allowedDays.has(getIST(b.time).day));
  const periodInfo = {
    symbol, periodFilter, strategyFilter, executionLens, exitRule, lots, lotSize, qty, targetDelta, ivPct: baseIvPct,
    fromTime: windowBars[0]?.time ?? bars5m[0].time,
    toTime: windowBars[windowBars.length - 1]?.time ?? bars5m[bars5m.length - 1].time,
    tradingDays: allowedDays.size,
    barsCount: windowBars.length,
    totalLoadedBars: bars5m.length
  };

  if (!Array.isArray(signals) || !signals.length) return { ...emptyOut, periodInfo };

  const rows = [];
  let resolved = 0, active = 0, t1Plus = 0, t2Plus = 0, t3Hits = 0, slHits = 0, dirCorrect = 0, spotExitWins = 0;
  let sumMfe = 0, sumMae = 0, sumNetPts = 0;
  let optionWins = 0, optionLosses = 0, optWinSum = 0, optLossSum = 0;
  let totalOptionGrossINR = 0, totalOptionNetINR = 0, totalThetaBurnINR = 0, totalCostsINR = 0, sumOptRoi = 0, thetaTrapCount = 0;

  const stratMap = new Map();
  const setupMap = new Map();
  const sessMap = new Map([
    ['Opening (09:30–11:15)', { key: 'Opening (09:30–11:15)', count: 0, t1Hits: 0, spotWins: 0, optWins: 0, optNetINR: 0, spotPts: 0 }],
    ['Midday (11:15–13:30)',  { key: 'Midday (11:15–13:30)',  count: 0, t1Hits: 0, spotWins: 0, optWins: 0, optNetINR: 0, spotPts: 0 }],
    ['Closing (13:30–15:15)', { key: 'Closing (13:30–15:15)', count: 0, t1Hits: 0, spotWins: 0, optWins: 0, optNetINR: 0, spotPts: 0 }]
  ]);

  const widthPts = (symbol === 'SENSEX' || symbol === 'BANKNIFTY') ? (strikeStep * 4) : (strikeStep * 3);

  // Helper to price any Option Strategy leg from (entry -> targetSpot, elapsedMins) with pure BS Greeks
  const priceOptionExit = ({ isLong, entry, targetSpot, dteEntry, holdMins, qtyPart }) => {
    const elapsedDayFrac = Math.min(dteEntry * 0.85, Math.max(5, holdMins) / 375);
    const dteExit = Math.max(0.03, dteEntry - elapsedDayFrac);
    const ivExit = baseIvPct; // Pure time-decay BS repricing without artificial extra IV crush!

    if (executionLens === 'CREDIT_SPREAD') {
      const ot = isLong ? 'PE' : 'CE';
      const shortK = _pickStrikeForDelta(entry, dteEntry, baseIvPct, ot, 0.40, strikeStep);
      const hedgeK = isLong ? (shortK - widthPts) : (shortK + widthPts);
      const sIn = _bsOptionPriceAndGreeks(entry, shortK, dteEntry, baseIvPct, ot);
      const hIn = _bsOptionPriceAndGreeks(entry, hedgeK, dteEntry, baseIvPct, ot);
      const sOut = _bsOptionPriceAndGreeks(targetSpot, shortK, dteExit, ivExit, ot);
      const hOut = _bsOptionPriceAndGreeks(targetSpot, hedgeK, dteExit, ivExit, ot);
      const sNoDec = _bsOptionPriceAndGreeks(targetSpot, shortK, dteEntry, baseIvPct, ot);
      const hNoDec = _bsOptionPriceAndGreeks(targetSpot, hedgeK, dteEntry, baseIvPct, ot);

      const creditIn = Math.max(2, Number((sIn.price - hIn.price).toFixed(2)));
      const debitOut = Math.max(0.5, Number((sOut.price - hOut.price).toFixed(2)));
      const rawPts = Number((creditIn - debitOut).toFixed(2));
      const cappedPts = Math.max(-(creditIn * 1.5), Math.min(creditIn * 0.65, rawPts));
      const noDecayPts = creditIn - (sNoDec.price - hNoDec.price);
      const slipPts = 0.65;
      const grossPts = Number((cappedPts - slipPts).toFixed(2));
      const grossINR = Number((grossPts * qtyPart).toFixed(2));
      const sellTurn = (sIn.price + hOut.price) * qtyPart;
      const costsINR = Number(((brokeragePerOrder * 4) + (sellTurn * sttRate) + ((sIn.price + hIn.price + sOut.price + hOut.price) * qtyPart * 0.00053) + (brokeragePerOrder * 4 * 0.18)).toFixed(2));
      const capitalINR = Math.max(15000, (widthPts - creditIn) * qtyPart * 1.35);
      return {
        contract: `${isLong ? 'Bull Put' : 'Bear Call'} ${shortK}/${hedgeK}${ot}`,
        entryPx: creditIn, exitPx: Number(Math.max(0.5, creditIn - cappedPts).toFixed(2)),
        delta: Number((-(sIn.delta) + hIn.delta).toFixed(2)),
        gamma: Number((-(sIn.gamma) + hIn.gamma).toFixed(5)),
        thetaDay: Number((-(sIn.thetaPerDay) + hIn.thetaPerDay).toFixed(2)),
        thetaBurnPts: Number((rawPts - noDecayPts).toFixed(2)),
        grossPts, grossINR, costsINR, netINR: Number((grossINR - costsINR).toFixed(2)), capitalINR
      };
    }

    if (executionLens === 'DEBIT_SPREAD') {
      const ot = isLong ? 'CE' : 'PE';
      const longK = _pickStrikeForDelta(entry, dteEntry, baseIvPct, ot, targetDelta, strikeStep);
      const shortK = isLong ? (longK + widthPts) : (longK - widthPts);
      const lIn = _bsOptionPriceAndGreeks(entry, longK, dteEntry, baseIvPct, ot);
      const sIn = _bsOptionPriceAndGreeks(entry, shortK, dteEntry, baseIvPct, ot);
      const lOut = _bsOptionPriceAndGreeks(targetSpot, longK, dteExit, ivExit, ot);
      const sOut = _bsOptionPriceAndGreeks(targetSpot, shortK, dteExit, ivExit, ot);
      const lNoDec = _bsOptionPriceAndGreeks(targetSpot, longK, dteEntry, baseIvPct, ot);
      const sNoDec = _bsOptionPriceAndGreeks(targetSpot, shortK, dteEntry, baseIvPct, ot);

      const debitIn = Math.max(2, Number((lIn.price - sIn.price).toFixed(2)));
      const debitOut = Math.max(0.5, Number((lOut.price - sOut.price).toFixed(2)));
      const rawPts = Number((debitOut - debitIn).toFixed(2));
      const noDecayPts = (lNoDec.price - sNoDec.price) - debitIn;
      const slipPts = 0.60;
      const grossPts = Number((rawPts - slipPts).toFixed(2));
      const grossINR = Number((grossPts * qtyPart).toFixed(2));
      const sellTurn = (sIn.price + lOut.price) * qtyPart;
      const costsINR = Number(((brokeragePerOrder * 4) + (sellTurn * sttRate) + ((lIn.price + sIn.price + lOut.price + sOut.price) * qtyPart * 0.00053) + (brokeragePerOrder * 4 * 0.18)).toFixed(2));
      const capitalINR = Math.max(8000, debitIn * qtyPart * 1.25);
      return {
        contract: `${isLong ? 'Bull Call' : 'Bear Put'} ${longK}/${shortK}${ot}`,
        entryPx: debitIn, exitPx: debitOut,
        delta: Number((lIn.delta - sIn.delta).toFixed(2)),
        gamma: Number((lIn.gamma - sIn.gamma).toFixed(5)),
        thetaDay: Number((lIn.thetaPerDay - sIn.thetaPerDay).toFixed(2)),
        thetaBurnPts: Number((rawPts - noDecayPts).toFixed(2)),
        grossPts, grossINR, costsINR, netINR: Number((grossINR - costsINR).toFixed(2)), capitalINR
      };
    }

    // SINGLE_OPT
    const ot = isLong ? 'CE' : 'PE';
    const strikeK = _pickStrikeForDelta(entry, dteEntry, baseIvPct, ot, targetDelta, strikeStep);
    const bIn = _bsOptionPriceAndGreeks(entry, strikeK, dteEntry, baseIvPct, ot);
    const bOut = _bsOptionPriceAndGreeks(targetSpot, strikeK, dteExit, ivExit, ot);
    const bNoDec = _bsOptionPriceAndGreeks(targetSpot, strikeK, dteEntry, baseIvPct, ot);

    const slipPts = Math.max(0.40, Number((bIn.price * 0.0035).toFixed(2)));
    const rawPts = Number((bOut.price - bIn.price).toFixed(2));
    const noDecayPts = bNoDec.price - bIn.price;
    const grossPts = Number((rawPts - slipPts).toFixed(2));
    const grossINR = Number((grossPts * qtyPart).toFixed(2));
    const sellTurn = bOut.price * qtyPart;
    const costsINR = Number(((brokeragePerOrder * 2) + (sellTurn * sttRate) + ((bIn.price + bOut.price) * qtyPart * 0.00053) + (brokeragePerOrder * 2 * 0.18)).toFixed(2));
    const capitalINR = Math.max(2000, bIn.price * qtyPart);
    return {
      contract: `${strikeK} ${ot}`,
      entryPx: bIn.price, exitPx: bOut.price,
      delta: Number(bIn.delta.toFixed(2)),
      gamma: Number(bIn.gamma.toFixed(5)),
      thetaDay: bIn.thetaPerDay,
      thetaBurnPts: Number((rawPts - noDecayPts).toFixed(2)),
      grossPts, grossINR, costsINR, netINR: Number((grossINR - costsINR).toFixed(2)), capitalINR
    };
  };

  for (const sig of signals) {
    if (strategyFilter !== 'ALL' && String(sig.strategyId || 'SUPERTREND_PRO_V2').toUpperCase() !== strategyFilter) continue;
    const sigDay = getIST(sig.timestamp).day;
    if (!allowedDays.has(sigDay)) continue;

    const i = Number.isInteger(sig.barIndex) ? sig.barIndex : bars5m.findIndex((b) => b.time === sig.timestamp);
    if (i < 0 || i >= bars5m.length) continue;

    const entryIdx = Number.isInteger(sig.entryBarIndex) ? sig.entryBarIndex : ((i + 1 < bars5m.length) ? (i + 1) : i);
    const entryBar = bars5m[entryIdx] || bars5m[i];
    const isLong = sig.direction === 'LONG';
    const entry = Number.isFinite(Number(sig.entry)) ? Number(sig.entry) : Number(entryBar.open);
    const riskPts = Math.max(0.5, Math.abs(entry - Number(sig.sl)));
    let curSL = Number(sig.sl);
    let hitT1 = false, hitT2 = false, hitT3 = false;
    let mfe = 0, mae = 0;
    let outcome = 'ACTIVE';
    let exitPrice = bars5m[bars5m.length - 1].close;
    let exitBarIdx = bars5m.length - 1;
    let timeToT1Min = null;
    const entryIST = getIST(entryBar.time);
    const scanStart = (entryIdx > i) ? entryIdx : (i + 1);

    for (let j = scanStart; j < bars5m.length; j++) {
      const b = bars5m[j];
      const { day, mins } = getIST(b.time);

      if (eodSquareOff && day !== entryIST.day) {
        outcome = 'EOD';
        exitPrice = bars5m[j - 1].close;
        exitBarIdx = j - 1;
        break;
      }

      const favMove = isLong ? (b.high - entry) : (entry - b.low);
      const advMove = isLong ? (entry - b.low) : (b.high - entry);
      if (favMove > mfe) mfe = favMove;
      if (advMove > mae) mae = advMove;

      // Conservative SL check first
      if (isLong ? b.low <= curSL : b.high >= curSL) {
        outcome = hitT2 ? 'HIT T2 (TRAIL T1)' : hitT1 ? (exitRule === 'PARTIAL_T1_TRAIL' ? '50% T1 + 50% BE' : 'HIT T1 (TRAIL BE)') : 'SL HIT';
        exitPrice = curSL;
        exitBarIdx = j;
        break;
      }

      // BOOK_T1: Close 100% immediately on T1 touch!
      if (exitRule === 'BOOK_T1' && (isLong ? b.high >= sig.t1 : b.low <= sig.t1)) {
        hitT1 = true;
        timeToT1Min = Math.max(5, Math.round((b.time - entryBar.time) / 60000));
        outcome = 'BOOKED T1 (100%)';
        exitPrice = sig.t1;
        exitBarIdx = j;
        break;
      }

      // BOOK_T2: Close 100% immediately on T2 touch (without trailing SL to BE before T2)
      if (exitRule === 'BOOK_T2') {
        if (!hitT1 && (isLong ? b.high >= sig.t1 : b.low <= sig.t1)) {
          hitT1 = true;
          timeToT1Min = Math.max(5, Math.round((b.time - entryBar.time) / 60000));
        }
        if (isLong ? b.high >= sig.t2 : b.low <= sig.t2) {
          hitT1 = true; hitT2 = true;
          if (timeToT1Min === null) timeToT1Min = Math.max(5, Math.round((b.time - entryBar.time) / 60000));
          outcome = 'BOOKED T2 (100%)';
          exitPrice = sig.t2;
          exitBarIdx = j;
          break;
        }
      } else {
        // FULL_TRAIL or PARTIAL_T1_TRAIL
        if (isLong ? b.high >= sig.t3 : b.low <= sig.t3) {
          hitT1 = true; hitT2 = true; hitT3 = true;
          if (timeToT1Min === null) timeToT1Min = Math.max(5, Math.round((b.time - entryBar.time) / 60000));
          outcome = 'HIT T3';
          exitPrice = sig.t3;
          exitBarIdx = j;
          break;
        }
        if ((isLong ? b.high >= sig.t2 : b.low <= sig.t2) && !hitT2) {
          hitT1 = true; hitT2 = true;
          if (timeToT1Min === null) timeToT1Min = Math.max(5, Math.round((b.time - entryBar.time) / 60000));
          curSL = isLong ? Math.max(curSL, sig.t1) : Math.min(curSL, sig.t1);
        } else if ((isLong ? b.high >= sig.t1 : b.low <= sig.t1) && !hitT1) {
          hitT1 = true;
          timeToT1Min = Math.max(5, Math.round((b.time - entryBar.time) / 60000));
          curSL = isLong ? Math.max(curSL, entry) : Math.min(curSL, entry);
        }
      }

      if (eodSquareOff && mins >= eodMinutes) {
        outcome = hitT2 ? 'HIT T2 (EOD)' : hitT1 ? 'HIT T1 (EOD)' : 'EOD';
        exitPrice = b.close;
        exitBarIdx = j;
        break;
      }
    }

    const durationMin = Math.max(5, Math.round(((bars5m[exitBarIdx]?.time || entryBar.time) - entryBar.time) / 60000));
    const dteEntry = _estimateDteAtTimestamp(entryBar.time, symbol);

    // Blend Spot Pts & Option PnL for PARTIAL_T1_TRAIL (50% booked at T1, 50% runner to final exit!)
    let actualPts, optRes, thetaBurnINR;
    if (exitRule === 'PARTIAL_T1_TRAIL' && hitT1) {
      const t1Pts = isLong ? (sig.t1 - entry) : (entry - sig.t1);
      const runnerPts = isLong ? (exitPrice - entry) : (entry - exitPrice);
      actualPts = Number(((t1Pts * 0.5) + (runnerPts * 0.5)).toFixed(2));
      const p1 = priceOptionExit({ isLong, entry, targetSpot: sig.t1, dteEntry, holdMins: timeToT1Min || 15, qtyPart: qty * 0.5 });
      const p2 = priceOptionExit({ isLong, entry, targetSpot: exitPrice, dteEntry, holdMins: durationMin, qtyPart: qty * 0.5 });
      optRes = {
        contract: p1.contract,
        entryPx: p1.entryPx,
        exitPx: Number(((p1.exitPx + p2.exitPx) / 2).toFixed(2)),
        delta: p1.delta, gamma: p1.gamma, thetaDay: p1.thetaDay,
        grossPts: Number(((p1.grossPts + p2.grossPts) / 2).toFixed(2)),
        grossINR: Number((p1.grossINR + p2.grossINR).toFixed(2)),
        costsINR: Number((p1.costsINR + p2.costsINR * 0.65).toFixed(2)),
        capitalINR: p1.capitalINR * 2
      };
      optRes.netINR = Number((optRes.grossINR - optRes.costsINR).toFixed(2));
      thetaBurnINR = Number(((p1.thetaBurnPts * qty * 0.5) + (p2.thetaBurnPts * qty * 0.5)).toFixed(2));
    } else {
      actualPts = Number((isLong ? (exitPrice - entry) : (entry - exitPrice)).toFixed(2));
      optRes = priceOptionExit({ isLong, entry, targetSpot: exitPrice, dteEntry, holdMins: durationMin, qtyPart: qty });
      thetaBurnINR = Number((optRes.thetaBurnPts * qty).toFixed(2));
    }

    const actualR = Number((actualPts / riskPts).toFixed(2));
    const mfePts = Number(Math.max(0, mfe).toFixed(1));
    const maePts = Number(Math.max(0, mae).toFixed(1));
    const highestTarget = hitT3 ? 'T3' : hitT2 ? 'T2' : hitT1 ? 'T1' : 'NONE';
    const isResolved = outcome !== 'ACTIVE';
    const spotWonAtExit = actualPts > 0;
    const predictedCorrect = hitT1 || actualPts > 0 || mfePts >= riskPts * 0.6;
    const optRoiPct = optRes.capitalINR > 0 ? Number(((optRes.netINR / optRes.capitalINR) * 100).toFixed(1)) : 0;
    const isThetaTrap = (spotWonAtExit || (hitT1 && exitRule === 'FULL_TRAIL')) && optRes.netINR < 0;
    if (isThetaTrap) thetaTrapCount++;

    if (isResolved) resolved++; else active++;
    if (hitT1) t1Plus++;
    if (hitT2) t2Plus++;
    if (hitT3) t3Hits++;
    if (outcome === 'SL HIT') slHits++;
    if (spotWonAtExit) spotExitWins++;
    if (predictedCorrect) dirCorrect++;
    sumMfe += mfePts;
    sumMae += maePts;
    sumNetPts += actualPts;

    totalOptionGrossINR += optRes.grossINR;
    totalOptionNetINR += optRes.netINR;
    totalThetaBurnINR += thetaBurnINR;
    totalCostsINR += optRes.costsINR;
    sumOptRoi += optRoiPct;
    if (optRes.netINR > 0) { optionWins++; optWinSum += optRes.netINR; }
    else if (optRes.netINR < 0) { optionLosses++; optLossSum += Math.abs(optRes.netINR); }

    const stKey = sig.strategyId || 'SUPERTREND_PRO_V2';
    if (!stratMap.has(stKey)) stratMap.set(stKey, { key: stKey, count: 0, t1Hits: 0, spotWins: 0, optWins: 0, optNetINR: 0, spotPts: 0 });
    const stAgg = stratMap.get(stKey);
    stAgg.count++; if (hitT1) stAgg.t1Hits++; if (spotWonAtExit) stAgg.spotWins++; if (optRes.netINR > 0) stAgg.optWins++; stAgg.optNetINR += optRes.netINR; stAgg.spotPts += actualPts;

    const sKey = sig.setup || 'OTHER';
    if (!setupMap.has(sKey)) setupMap.set(sKey, { key: sKey, count: 0, t1Hits: 0, spotWins: 0, optWins: 0, optNetINR: 0, spotPts: 0 });
    const sAgg = setupMap.get(sKey);
    sAgg.count++; if (hitT1) sAgg.t1Hits++; if (spotWonAtExit) sAgg.spotWins++; if (optRes.netINR > 0) sAgg.optWins++; sAgg.optNetINR += optRes.netINR; sAgg.spotPts += actualPts;

    const sessKey = entryIST.mins < (11 * 60 + 15) ? 'Opening (09:30–11:15)' : entryIST.mins < (13 * 60 + 30) ? 'Midday (11:15–13:30)' : 'Closing (13:30–15:15)';
    const hAgg = sessMap.get(sessKey);
    if (hAgg) { hAgg.count++; if (hitT1) hAgg.t1Hits++; if (spotWonAtExit) hAgg.spotWins++; if (optRes.netINR > 0) hAgg.optWins++; hAgg.optNetINR += optRes.netINR; hAgg.spotPts += actualPts; }

    let badgeCls = 'b-neutral';
    if (outcome.startsWith('HIT T3') || outcome.startsWith('HIT T2') || outcome.startsWith('BOOKED')) badgeCls = 'b-bull';
    else if (outcome.startsWith('HIT T1') || outcome.startsWith('50% T1')) badgeCls = 'b-accent';
    else if (outcome === 'SL HIT') badgeCls = 'b-bear';
    else if (outcome === 'ACTIVE') badgeCls = 'b-warn';

    rows.push({
      signalId: sig.id,
      strategyId: stKey,
      strategyTag: sig.strategyTag || 'ST',
      entryTime: sig.entryTime || (sig.timestamp + 301000),
      timestamp: sig.timestamp,
      exitTime: bars5m[exitBarIdx]?.time || sig.timestamp,
      instrument: sig.instrument,
      direction: sig.direction,
      optionBias: sig.optionBias,
      tier: sig.tier,
      setup: sig.setup,
      quality: sig.quality?.label || '--',
      predictedEntry: entry,
      predictedSL: sig.sl,
      predictedT1: sig.t1,
      predictedT2: sig.t2,
      predictedT3: sig.t3,
      outcome,
      badgeCls,
      highestTarget,
      actualExitPrice: Number(exitPrice.toFixed(2)),
      actualPts,
      actualR,
      mfePts,
      maePts,
      barsHeld: Math.max(0, exitBarIdx - i),
      durationMin,
      timeToT1Min,
      predictedCorrect,
      optContract: optRes.contract,
      dteEntry,
      optEntryPx: optRes.entryPx,
      optExitPx: optRes.exitPx,
      optDelta: optRes.delta,
      optGamma: optRes.gamma,
      optThetaDay: optRes.thetaDay,
      thetaBurnINR,
      optGrossPts: optRes.grossPts,
      optGrossINR: optRes.grossINR,
      optCostsINR: optRes.costsINR,
      optNetINR: optRes.netINR,
      optRoiPct,
      isThetaTrap
    });
  }

  const total = rows.length;
  const accuracyPct = total ? Number(((t1Plus / total) * 100).toFixed(1)) : 0;
  const spotExitWinPct = total ? Number(((spotExitWins / total) * 100).toFixed(1)) : 0;
  const optionNetWinPct = total ? Number(((optionWins / total) * 100).toFixed(1)) : 0;
  const optionProfitFactor = optLossSum > 0 ? Number((optWinSum / optLossSum).toFixed(2)) : (optWinSum > 0 ? 99.9 : 0);

  let grade = 'C', verdictBadge = 'b-warn', verdictTitle = 'Marginal After Greeks & Costs', verdictDetail = '';
  if (total === 0) {
    grade = '--'; verdictBadge = 'b-neutral'; verdictTitle = 'No Signals in Selected Period';
    verdictDetail = `0 confirmed signals found in ${periodInfo.tradingDays} trading day(s). Try expanding Period to 30D / 90D.`;
  } else if (totalOptionNetINR > 0 && optionProfitFactor >= 1.5 && optionNetWinPct >= 48) {
    grade = optionProfitFactor >= 2.0 ? 'A+' : 'A';
    verdictBadge = 'b-bull';
    verdictTitle = `Strong Real Option Edge (${exitRule.replace(/_/g, ' ')})`;
    verdictDetail = `Spot Exit Win ${spotExitWinPct}% → Option Net Win ${optionNetWinPct}% (PF ${optionProfitFactor}) · Net ₹${Math.round(totalOptionNetINR).toLocaleString('en-IN')}.`;
  } else if (totalOptionNetINR > 0 && optionProfitFactor >= 1.1) {
    grade = 'B';
    verdictBadge = 'b-accent';
    verdictTitle = `Profitable After Greeks (${exitRule.replace(/_/g, ' ')})`;
    verdictDetail = `Net ₹${Math.round(totalOptionNetINR).toLocaleString('en-IN')} (PF ${optionProfitFactor}). Compare "Book 100% at T1" vs "50% T1 + Trail" below to see which maximizes net ₹.`;
  } else if (sumNetPts > 0 && totalOptionNetINR <= 0) {
    grade = 'C';
    verdictBadge = 'b-warn';
    verdictTitle = 'Spot Won, But Exit Style / Theta Eroded Option Buyers';
    verdictDetail = `Spot gained +${sumNetPts.toFixed(1)} pts (${accuracyPct}% touched T1), yet ${thetaTrapCount} Theta Trap(s) + ₹${Math.round(totalCostsINR)} costs turned Option Net to ₹${Math.round(totalOptionNetINR).toLocaleString('en-IN')}. Switch Exit Rule to "Book 100% at T1" or "50% T1 + Trail" to stop T1→BE givebacks!`;
  } else {
    grade = 'D';
    verdictBadge = 'b-bear';
    verdictTitle = 'Negative Option Expectancy in Selected Window';
    verdictDetail = `Option Net ₹${Math.round(totalOptionNetINR).toLocaleString('en-IN')} (PF ${optionProfitFactor}). Check Strategy-Wise What-If T1 table below to isolate your winning strategy.`;
  }

  const fmtAgg = (list) => list.map((x) => ({
    ...x,
    t1Pct: x.count ? Number(((x.t1Hits / x.count) * 100).toFixed(1)) : 0,
    spotWinPct: x.count ? Number(((x.spotWins / x.count) * 100).toFixed(1)) : 0,
    optWinPct: x.count ? Number(((x.optWins / x.count) * 100).toFixed(1)) : 0,
    optNetINR: Number(x.optNetINR.toFixed(2)),
    spotPts: Number(x.spotPts.toFixed(1))
  }));

  return {
    periodInfo,
    rows: rows.reverse(),
    byStrategy: fmtAgg(Array.from(stratMap.values())).sort((a, b) => b.optNetINR - a.optNetINR),
    bySetup: fmtAgg(Array.from(setupMap.values())).sort((a, b) => b.optNetINR - a.optNetINR),
    bySession: fmtAgg(Array.from(sessMap.values())),
    verdict: { grade, badgeCls: verdictBadge, title: verdictTitle, detail: verdictDetail },
    summary: {
      total, resolved, active, t1PlusHits: t1Plus, t2PlusHits: t2Plus, t3Hits, slHits,
      spotExitWins, spotExitWinPct, accuracyPct,
      dirWinPct: total ? Number(((dirCorrect / total) * 100).toFixed(1)) : 0,
      avgMfePts: total ? Number((sumMfe / total).toFixed(1)) : 0,
      avgMaePts: total ? Number((sumMae / total).toFixed(1)) : 0,
      netActualPts: Number(sumNetPts.toFixed(1)),
      optionWins, optionLosses, optionNetWinPct, optionProfitFactor,
      totalOptionGrossINR: Number(totalOptionGrossINR.toFixed(2)),
      totalOptionNetINR: Number(totalOptionNetINR.toFixed(2)),
      totalThetaBurnINR: Number(totalThetaBurnINR.toFixed(2)),
      totalCostsINR: Number(totalCostsINR.toFixed(2)),
      avgOptionRoiPct: total ? Number((sumOptRoi / total).toFixed(1)) : 0,
      thetaTrapCount
    }
  };
}

/**
 * What-If Exit Rule Comparison Matrix:
 * Compares "Book 100% at T1 / SL" vs "50% T1 + Trail" vs "Full Trail"
 * across ALL Combined AND Strategy-Wise (Supertrend Pro V2, 09:30–09:35 ORB, VWAP Price Action).
 */
export function evaluateWhatIfExitComparison(signals = [], bars5m = [], baseOptions = {}) {
  const buckets = [
    { id: 'ALL', label: 'ALL COMBINED' },
    { id: 'SUPERTREND_PRO_V2', label: 'Supertrend Pro V2' },
    { id: 'ORB_930_935', label: '09:30–09:35 ORB' },
    { id: 'VWAP_PRICE_ACTION', label: 'VWAP Price Action' }
  ];

  const rows = [];
  for (const b of buckets) {
    const rT1 = evaluateSignalsPredictionVsActual(signals, bars5m, { ...baseOptions, strategyFilter: b.id, exitRule: 'BOOK_T1' });
    if (b.id !== 'ALL' && rT1.summary.total === 0) continue;
    const rPart = evaluateSignalsPredictionVsActual(signals, bars5m, { ...baseOptions, strategyFilter: b.id, exitRule: 'PARTIAL_T1_TRAIL' });
    const rTrail = evaluateSignalsPredictionVsActual(signals, bars5m, { ...baseOptions, strategyFilter: b.id, exitRule: 'FULL_TRAIL' });
    rows.push({
      id: b.id,
      label: b.label,
      count: rT1.summary.total,
      t1Book: rT1.summary,
      partialT1: rPart.summary,
      fullTrail: rTrail.summary
    });
  }
  return rows;
}

export function evaluateHeroZeroExpirySignal({
  instrument,
  bars1m = null,
  bars5m = [],
  cleanLevels = null,
  chain = null,
  dailyATR = 150,
  isExpiryToday = false,
  minVolRatio = 1.45
}) {
  if (!isExpiryToday || !instrument || instrument.category !== 'INDEX' || instrument.symbol === 'INDIAVIX') {
    return { signal: null, reason: 'Not expiry day' };
  }
  const stream = (Array.isArray(bars1m) && bars1m.length >= 25) ? bars1m : bars5m;
  const tfMin = (stream === bars1m) ? 1 : 5;
  if (!Array.isArray(stream) || stream.length < 25) return { signal: null, reason: 'Insufficient bars' };
  const confirmedBars = stream.filter((b) => b.confirmed !== false);
  if (confirmedBars.length < 22) return { signal: null, reason: 'Insufficient confirmed bars' };

  const lastIdx = confirmedBars.length - 1;
  const b = confirmedBars[lastIdx];
  const info = getISTInfo(b.time);
  if (info.minutes < 810 || info.minutes > 895) return { signal: null, reason: 'Outside 13:30–14:55 IST window' };

  const prevSlice = confirmedBars.slice(Math.max(0, lastIdx - 15), lastIdx);
  const compHigh = Math.max(...prevSlice.map((x) => x.high));
  const compLow = Math.min(...prevSlice.map((x) => x.low));
  const rng = Math.max(0.05, b.high - b.low);
  const bodyPct = (Math.abs(b.close - b.open) / rng) * 100;
  const bullBreak = b.close > b.open && b.close > compHigh && bodyPct >= 52;
  const bearBreak = b.close < b.open && b.close < compLow && bodyPct >= 52;
  if (!bullBreak && !bearBreak) return { signal: null, reason: 'No compression breakout' };

  const isLong = bullBreak;
  const lvls = cleanLevels?.levels || [];
  const prevC = confirmedBars[lastIdx - 1].close;
  const brokeResLvl = lvls.find((lv) => prevC <= lv.price && b.close > lv.price && bullBreak);
  const brokeSupLvl = lvls.find((lv) => prevC >= lv.price && b.close < lv.price && bearBreak);

  const volM = calcVolumeMetrics(confirmedBars, 20);
  const vr = volM.volRatio[lastIdx];
  if (Number.isFinite(vr) && vr < minVolRatio) return { signal: null, reason: `Volume ${vr.toFixed(1)}× < ${minVolRatio}×` };

  let oiBoost = false;
  let oiLabel = 'MOMENTUM BREAKOUT';
  if (chain?.analytics) {
    const wallK = isLong ? chain.analytics.maxCallWall : chain.analytics.maxPutWall;
    const wallR = chain.rows?.find((x) => x.strike === wallK);
    const sLeg = isLong ? wallR?.ce : wallR?.pe;
    if (sLeg && ((Number.isFinite(sLeg.oiChg5m) && sLeg.oiChg5m < 0) || (Number.isFinite(sLeg.oiChg) && sLeg.oiChg < 0))) {
      oiBoost = true;
      oiLabel = `OI UNWINDING @ ${wallK}${isLong ? 'CE' : 'PE'}`;
    }
  }

  const precision = instrument.precision ?? 2;
  const r = (v) => Number(v.toFixed(precision));
  const atrEst = Math.max(18, Number(dailyATR) ? Number(dailyATR) * 0.14 : 30);
  const entry = r(b.close);
  const dist = r(Math.max(12, Math.min(atrEst * 1.1, Math.abs(entry - (isLong ? compLow : compHigh)) * 0.75 || atrEst * 0.75)));
  const sl = r(isLong ? entry - dist : entry + dist);
  const t1 = r(isLong ? entry + dist * 2 : entry - dist * 2);
  const t2 = r(isLong ? entry + dist * 4 : entry - dist * 4);
  const t3 = r(isLong ? entry + dist * 6 : entry - dist * 6);
  const signalCloseTime = b.time + tfMin * 60000;
  const brokeTag = brokeResLvl ? ` + ${brokeResLvl.id}` : brokeSupLvl ? ` + ${brokeSupLvl.id}` : '';

  return {
    signal: {
      id: `${instrument.symbol}_${b.time}_HEROZERO_${isLong ? 'LONG' : 'SHORT'}`,
      strategyId: 'HERO_ZERO_EXPIRY', strategyTag: '⚡ HERO-ZERO', isHeroZero: true,
      entryTimeframe: `${tfMin}m`, instrument: instrument.symbol, category: instrument.category,
      direction: isLong ? 'LONG' : 'SHORT', optionBias: isLong ? 'CE' : 'PE',
      tier: oiBoost ? 'STRONG' : 'NORMAL', setup: 'HERO_ZERO_GAMMA',
      timestamp: b.time, signalCloseTime, entryTime: signalCloseTime + 1000,
      barIndex: Math.max(0, (bars5m?.length || 1) - 1), entryBarIndex: Math.max(0, (bars5m?.length || 1) - 1),
      confirmed: true, signalClosePrice: entry, entry, sl, t1, t2, t3, riskDistance: dist,
      slModel: 'HERO_ZERO_FREE_ROLL', riskReward: '2× (Free-Roll) / 4× / Trail',
      refStrike: Math.round(entry / (instrument.strikeStep || 50)) * (instrument.strikeStep || 50),
      quality: {
        score: oiBoost ? 6 : 5, maxScore: 6, label: oiBoost ? '6/6 ⚡' : '5/6 ⚡',
        trendOk: true, htfOk: true, adx: 28, atr: Number(atrEst.toFixed(1)),
        atrState: '0-DTE GAMMA', vwapState: isLong ? 'BULLISH' : 'BEARISH',
        momentumOk: true, extOk: true, note: `0-DTE Compression Breakout${brokeTag} · ${oiLabel}`,
        volRatio: Number.isFinite(vr) ? vr : null, volSource: volM.volSource,
        volState: Number.isFinite(vr) ? 'SURGE' : 'N/A'
      }
    }
  };
}
