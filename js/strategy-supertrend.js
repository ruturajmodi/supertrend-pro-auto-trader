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

  minWarmupBars: 205
});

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

function calcSessionVWAP(bars) {
  const out = new Array(bars.length).fill(NaN);
  let curDay = null;
  let cumPV = 0;
  let cumV = 0;

  for (let i = 0; i < bars.length; i++) {
    const { dateKey } = getISTInfo(bars[i].time);
    if (dateKey !== curDay) {
      curDay = dateKey;
      cumPV = 0;
      cumV = 0;
    }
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
  const vwap = calcSessionVWAP(bars);
  const bb = calcBollinger(closes, 20, 2.0);
  const rsi = calcRSI(closes, 14);
  const { adx } = calcDMI(bars, cfg.adxLen);
  const atr = calcATR(bars, cfg.atrLen);

  return {
    st, dir, ema8, ema13, emaFast, ema50, emaTrend, vwap,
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
      const sigDist = atrV[i] * cfg.slMult;
      const precision = instrument.precision ?? 2;
      const r = (v) => Number(v.toFixed(precision));

      const entry = r(b.close);
      const sl = r(isL ? b.close - sigDist : b.close + sigDist);
      const t1 = r(isL ? b.close + sigDist * cfg.t1R : b.close - sigDist * cfg.t1R);
      const t2 = r(isL ? b.close + sigDist * cfg.t2R : b.close - sigDist * cfg.t2R);
      const t3 = r(isL ? b.close + sigDist * cfg.t3R : b.close - sigDist * cfg.t3R);

      const baseStrike = Math.round((b.close - cfg.basisAdj) / cfg.strikeStp) * cfg.strikeStp;
      const shift = cfg.strikeMode === '1-step ITM' ? -1 : cfg.strikeMode === '1-step OTM' ? 1 : 0;
      const refStrike = isL ? baseStrike + shift * cfg.strikeStp : baseStrike - shift * cfg.strikeStp;

      const signalId = `${instrument.symbol}_${b.time}_${isL ? 'LONG' : 'SHORT'}_${SETUP_SHORT[setupIdx]}`;
      if (!seenSignalIds.has(signalId)) {
        seenSignalIds.add(signalId);
        signals.push({
          id: signalId,
          strategyId: 'SUPERTREND_PRO_V2',
          instrument: instrument.symbol,
          category: instrument.category,
          direction: isL ? 'LONG' : 'SHORT',
          optionBias: isL ? 'CE' : 'PE',
          tier: isRv ? 'REVERSAL' : (isStrong ? 'STRONG' : 'NORMAL'),
          setup: SETUP_NAMES[setupIdx],
          timestamp: b.time,
          barIndex: i,
          confirmed: isConfirmed,
          entry,
          sl,
          t1,
          t2,
          t3,
          riskDistance: r(sigDist),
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
            extOk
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
      st, dir, ema8, ema13, emaFast, ema50, emaTrend, vwap: vwapV,
      bbUpper: bb.upper, bbMid: bb.mid, bbLower: bb.lower, rsi: rsiV
    }
  };
}
