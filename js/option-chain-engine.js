// js/option-chain-engine.js — v2.9.0
// Broker-Grade Option Chain, Greeks & Customisable Column Engine
// - Real Upstox Free API V2 Put/Call Option Chain + Live Greeks via Worker
// - Full Black-Scholes Greeks & IV solver when broker Greeks unavailable
// - Full Customisable Column Catalogue matching Sahi/modern broker terminal:
//   LTP, OI (K/Lots), OI Chg, OI Chg%, Delta, Gamma, IV, Theta, Vega,
//   Ask/Ask Size, Bid/Bid Size, Open/High/Low/Prev Close, LTP Chg/%, Volume,
//   OI Buildups (5m / 15m / 1d), Breakeven/%, Intrinsic Value, Strike PCR, Time Value.

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.068;
const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export const DEFAULT_GREEKS_ENTRY_CONFIG = Object.freeze({
  targetDelta: 0.55,
  minDelta: 0.42,
  maxDelta: 0.72,
  maxIV: 45,
  maxThetaPct: 12,
  preferUpstoxLive: true
});

export const OC_COLUMN_DEFS = Object.freeze([
  // Core default columns (exact order from broker mobile terminal)
  { id: 'ltp',         label: 'LTP',                     short: 'LTP',        cat: 'Price volume data', width: 78 },
  { id: 'oi',          label: 'OI (in thousands)',       short: 'OI (K)',     cat: 'Price volume data', width: 76, lotLabel: 'OI (Lots)' },
  { id: 'oiChg',       label: 'OI Chg (in thousands)',   short: 'OI Chg (K)', cat: 'Price volume data', width: 82, lotLabel: 'OI Chg (L)' },
  { id: 'oiChgPct',    label: 'OI Chg%',                 short: 'OI Chg%',    cat: 'Price volume data', width: 70 },
  { id: 'delta',       label: 'Delta',                   short: 'Delta',      cat: 'Greeks',            width: 62, isGreek: true },
  { id: 'gamma',       label: 'Gamma',                   short: 'Gamma',      cat: 'Greeks',            width: 68, isGreek: true },
  { id: 'iv',          label: 'IV',                      short: 'IV',         cat: 'Greeks',            width: 60, isGreek: true },
  { id: 'theta',       label: 'Theta',                   short: 'Theta',      cat: 'Greeks',            width: 66, isGreek: true },

  // More columns — Price volume data
  { id: 'ask',         label: 'Ask',                     short: 'Ask',        cat: 'Price volume data', width: 72 },
  { id: 'askSize',     label: 'Ask size (in thousands)', short: 'Ask Qty',    cat: 'Price volume data', width: 76, lotLabel: 'Ask (Lots)' },
  { id: 'bid',         label: 'Bid',                     short: 'Bid',        cat: 'Price volume data', width: 72 },
  { id: 'bidSize',     label: 'Bid size (in thousands)', short: 'Bid Qty',    cat: 'Price volume data', width: 76, lotLabel: 'Bid (Lots)' },
  { id: 'high',        label: "Today's high",            short: 'High',       cat: 'Price volume data', width: 72 },
  { id: 'ltpChg',      label: 'LTP Chg',                 short: 'LTP Chg',    cat: 'Price volume data', width: 72 },
  { id: 'ltpChgPct',   label: 'LTP Chg%',                short: 'LTP Chg%',   cat: 'Price volume data', width: 74 },
  { id: 'low',         label: "Today's low",             short: 'Low',        cat: 'Price volume data', width: 72 },
  { id: 'open',        label: 'Open',                    short: 'Open',       cat: 'Price volume data', width: 72 },
  { id: 'prevClose',   label: 'Previous close',          short: 'Prev Cls',   cat: 'Price volume data', width: 74 },
  { id: 'volume',      label: 'Volume (in thousands)',   short: 'Vol (K)',    cat: 'Price volume data', width: 74, lotLabel: 'Vol (Lots)' },

  // More columns — Greeks
  { id: 'vega',        label: 'Vega',                    short: 'Vega',       cat: 'Greeks',            width: 64, isGreek: true },

  // More columns — OI Buildups
  { id: 'buildup15m',  label: 'OI Buildup - 15 min',     short: 'Bld 15m',    cat: 'OI Buildups',       width: 86 },
  { id: 'buildup1d',   label: 'OI Buildup - 1 day',      short: 'Bld 1D',     cat: 'OI Buildups',       width: 86 },
  { id: 'buildup5m',   label: 'OI Buildup - 5 min',      short: 'Bld 5m',     cat: 'OI Buildups',       width: 86 },

  // More columns — Other metrics
  { id: 'breakeven',   label: 'Breakeven',               short: 'BE',         cat: 'Other metrics',     width: 78 },
  { id: 'breakevenPct',label: 'Breakeven%',              short: 'BE%',        cat: 'Other metrics',     width: 68 },
  { id: 'intrinsic',   label: 'Intrinsic value',         short: 'Intrinsic',  cat: 'Other metrics',     width: 74 },
  { id: 'strikePcr',   label: 'PCR',                     short: 'PCR',        cat: 'Other metrics',     width: 60 },
  { id: 'timeValue',   label: 'Time value',              short: 'Time Val',   cat: 'Other metrics',     width: 74 }
]);

export const GREEK_COLUMN_IDS = ['delta', 'gamma', 'iv', 'theta', 'vega'];

export const DEFAULT_OC_CUSTOMISE = Object.freeze({
  showOiBars: true,
  showOpenPositions: true,
  showPctChange: true,
  showInLots: false,
  showOiSupportRes: true,
  showMaxPain: true,
  highlightItm: false,
  showAnalytics: true,
  sideMode: 'BOTH', // 'CALL' | 'PUT' | 'BOTH'
  columns: ['ltp', 'oi', 'oiChg', 'oiChgPct', 'delta', 'gamma', 'iv', 'theta']
});

function normPDF(x) {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

function normCDF(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

export function calcBlackScholesGreeks({ spot, strike, dteDays, ivPct, optionType = 'CE', rate = RISK_FREE_RATE }) {
  const S = Number(spot);
  const K = Number(strike);
  const T = Math.max(0.0005, (Number(dteDays) || 1) / 365);
  const sigma = Math.max(0.03, Math.min(2.5, (Number(ivPct) || 14) / 100));
  const isCall = String(optionType).toUpperCase() === 'CE';

  if (!Number.isFinite(S) || !Number.isFinite(K) || S <= 0 || K <= 0) {
    return { price: 0, delta: isCall ? 0.5 : -0.5, gamma: 0, theta: 0, vega: 0, iv: ivPct || 14 };
  }

  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (rate + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const pdfD1 = normPDF(d1);
  const disc = Math.exp(-rate * T);

  const price = isCall
    ? Math.max(0.05, S * normCDF(d1) - K * disc * normCDF(d2))
    : Math.max(0.05, K * disc * normCDF(-d2) - S * normCDF(-d1));

  const delta = isCall ? normCDF(d1) : (normCDF(d1) - 1);
  const gamma = pdfD1 / (S * sigma * sqrtT);
  const thetaAnnual = isCall
    ? (-(S * pdfD1 * sigma) / (2 * sqrtT) - rate * K * disc * normCDF(d2))
    : (-(S * pdfD1 * sigma) / (2 * sqrtT) + rate * K * disc * normCDF(-d2));
  const theta = thetaAnnual / 365;
  const vega = (S * pdfD1 * sqrtT) / 100;

  return {
    price: Number(price.toFixed(2)),
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    theta: Number(theta.toFixed(2)),
    vega: Number(vega.toFixed(2)),
    iv: Number((sigma * 100).toFixed(2))
  };
}

export function solveImpliedVolatility({ marketPrice, spot, strike, dteDays, optionType = 'CE' }) {
  const target = Number(marketPrice);
  if (!Number.isFinite(target) || target <= 0.1) return 15;
  const intrinsic = optionType === 'CE' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  if (target <= intrinsic + 0.05) return 8;

  let lo = 3, hi = 180;
  for (let iter = 0; iter < 28; iter++) {
    const mid = (lo + hi) / 2;
    const est = calcBlackScholesGreeks({ spot, strike, dteDays, ivPct: mid, optionType }).price;
    if (Math.abs(est - target) < 0.05) return Number(mid.toFixed(2));
    if (est < target) lo = mid; else hi = mid;
  }
  return Number(((lo + hi) / 2).toFixed(2));
}

// Known major NSE/BSE weekday trading holidays that shift Tuesday/Thursday expiries to the preceding trading day
const INDIAN_EXCHANGE_HOLIDAYS = new Set([
  '2026-12-25', '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26',
  '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29'
]);

function shiftForHoliday(utcDate) {
  let d = new Date(utcDate.getTime());
  for (let guard = 0; guard < 5; guard++) {
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !INDIAN_EXCHANGE_HOLIDAYS.has(iso)) return d;
    d = new Date(d.getTime() - 86400000);
  }
  return d;
}

/**
 * Exact 2026 SEBI Index Expiry Calendar:
 * - NIFTY: Weekly + Monthly every Tuesday
 * - SENSEX: Weekly + Monthly every Thursday
 * - BANKNIFTY, FINNIFTY, MIDCPNIFTY: Monthly ONLY (Last Tuesday of each month)
 * Holiday-adjusted to preceding trading day.
 */
export function getUpcomingExpiries(symbol = 'NIFTY', count = 5, nowMs = Date.now()) {
  const sym = String(symbol || 'NIFTY').toUpperCase();
  const isWeekly = sym === 'NIFTY' || sym === 'SENSEX';
  const targetDow = sym === 'SENSEX' ? 4 : 2; // BSE = Thursday (4), NSE = Tuesday (2)
  const istNow = new Date(nowMs + 19800000);
  const todayUtc = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
  const mins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();

  const fmtEntry = (d, isMonthly) => {
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mmm = MONTHS_SHORT[d.getUTCMonth()];
    const mmmTitle = mmm[0] + mmm.slice(1).toLowerCase();
    const yyyy = d.getUTCFullYear();
    const yy = String(yyyy).slice(-2);
    const offsetDays = Math.round((d.getTime() - todayUtc.getTime()) / 86400000);
    const dteDays = Math.max(0.25, offsetDays + (mins < 930 ? (930 - mins) / 1440 : 0.15));
    return {
      expiryCode: `${dd}${mmm}${yyyy}`,
      shortExpiry: `${dd}${mmm}${yy}`,
      displayLabel: `${dd} ${mmmTitle}${isMonthly ? ' (M)' : ''}`,
      isoDate: d.toISOString().slice(0, 10),
      isMonthly,
      dteDays: Number(dteDays.toFixed(2))
    };
  };

  const seenIso = new Set();
  const list = [];

  if (isWeekly) {
    for (let offset = 0; offset < 120 && list.length < count; offset++) {
      const raw = new Date(todayUtc.getTime() + offset * 86400000);
      if (raw.getUTCDay() !== targetDow) continue;
      // Check if this is the last targetDow of its month
      const nextWeek = new Date(raw.getTime() + 7 * 86400000);
      const isMonthly = nextWeek.getUTCMonth() !== raw.getUTCMonth();
      const adj = shiftForHoliday(raw);
      const adjOffset = Math.round((adj.getTime() - todayUtc.getTime()) / 86400000);
      if (adjOffset < 0 || (adjOffset === 0 && mins > 930)) continue;
      const iso = adj.toISOString().slice(0, 10);
      if (seenIso.has(iso)) continue;
      seenIso.add(iso);
      list.push(fmtEntry(adj, isMonthly));
    }
  } else {
    // Monthly-only NSE indices (BANKNIFTY, FINNIFTY, MIDCPNIFTY): Last Tuesday of each month
    let yr = todayUtc.getUTCFullYear();
    let mo = todayUtc.getUTCMonth();
    for (let step = 0; step < 12 && list.length < count; step++) {
      const lastDayOfMonth = new Date(Date.UTC(yr, mo + 1, 0));
      let d = lastDayOfMonth;
      while (d.getUTCDay() !== targetDow) d = new Date(d.getTime() - 86400000);
      const adj = shiftForHoliday(d);
      const adjOffset = Math.round((adj.getTime() - todayUtc.getTime()) / 86400000);
      if (adjOffset > 0 || (adjOffset === 0 && mins <= 930)) {
        const iso = adj.toISOString().slice(0, 10);
        if (!seenIso.has(iso)) {
          seenIso.add(iso);
          list.push(fmtEntry(adj, true));
        }
      }
      mo++;
      if (mo > 11) { mo = 0; yr++; }
    }
  }

  return list;
}

export function expiryCodeToIso(expiryStr) {
  if (!expiryStr) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiryStr)) return expiryStr;
  if (expiryStr.length >= 9) {
    const dd = expiryStr.slice(0, 2);
    const mIdx = MONTHS_SHORT.indexOf(expiryStr.slice(2, 5).toUpperCase());
    const yyyy = expiryStr.slice(5, 9);
    if (mIdx >= 0) return `${yyyy}-${String(mIdx + 1).padStart(2, '0')}-${dd}`;
  }
  return '';
}

export function getDteFromExpiry(expiryStr, nowMs = Date.now()) {
  const iso = expiryCodeToIso(expiryStr);
  if (!iso) return 3;
  const [yyyy, mm, dd] = iso.split('-').map(Number);
  if (!Number.isFinite(yyyy) || !Number.isFinite(mm) || !Number.isFinite(dd)) return 3;
  const expUtcMs = Date.UTC(yyyy, mm - 1, dd, 10, 0, 0);
  return Math.max(0.25, Number(((expUtcMs - nowMs) / 86400000).toFixed(2)));
}

function classifyBuildup(priceChg, oiChg) {
  if (!Number.isFinite(priceChg) || !Number.isFinite(oiChg) || oiChg === 0) return null;
  if (priceChg >= 0 && oiChg > 0) return { label: 'Long Bld', cls: 'bull' };
  if (priceChg < 0 && oiChg > 0) return { label: 'Short Bld', cls: 'bear' };
  if (priceChg >= 0 && oiChg < 0) return { label: 'Short Cov', cls: 'bull' };
  return { label: 'Long Unw', cls: 'warn' };
}

function enrichLegDerivedMetrics(leg, strike, spot, optType, pairOtherOi = null) {
  if (!leg) return null;
  const ltp = Number(leg.ltp);
  const validLtp = Number.isFinite(ltp) && ltp > 0;
  const validSpot = Number.isFinite(spot) && spot > 0;

  const intrinsic = validSpot
    ? Number((optType === 'CE' ? Math.max(0, spot - strike) : Math.max(0, strike - spot)).toFixed(2))
    : null;
  const timeValue = (validLtp && intrinsic !== null)
    ? Number(Math.max(0, ltp - intrinsic).toFixed(2))
    : null;
  const breakeven = validLtp
    ? Number((optType === 'CE' ? (strike + ltp) : (strike - ltp)).toFixed(2))
    : null;
  const breakevenPct = (breakeven !== null && validSpot)
    ? Number((((breakeven - spot) / spot) * 100).toFixed(2))
    : null;

  const ltpChg = Number.isFinite(leg.ltpChg) ? leg.ltpChg
    : (validLtp && Number.isFinite(leg.prevClose) ? Number((ltp - leg.prevClose).toFixed(2)) : null);
  const ltpChgPct = Number.isFinite(leg.ltpChgPct) ? leg.ltpChgPct
    : (ltpChg !== null && Number.isFinite(leg.prevClose) && leg.prevClose > 0 ? Number(((ltpChg / leg.prevClose) * 100).toFixed(1)) : null);

  let strikePcr = null;
  if (optType === 'CE' && Number(leg.oi) > 0 && Number(pairOtherOi) >= 0) {
    strikePcr = Number((Number(pairOtherOi) / Number(leg.oi)).toFixed(2));
  } else if (optType === 'PE' && Number(pairOtherOi) > 0 && Number(leg.oi) >= 0) {
    strikePcr = Number((Number(leg.oi) / Number(pairOtherOi)).toFixed(2));
  }

  return {
    ...leg,
    ltpChg,
    ltpChgPct,
    intrinsic,
    timeValue,
    breakeven,
    breakevenPct,
    strikePcr,
    buildup1d: classifyBuildup(ltpChg, leg.oiChg),
    buildup15m: classifyBuildup(ltpChg, leg.oiChg15m ?? leg.oiChg),
    buildup5m: classifyBuildup(ltpChg, leg.oiChg5m ?? leg.oiChg)
  };
}

export async function fetchUpstoxOptionChain({ workerUrl, apiSecret = '', symbol, expiry, spot, strikeStep = 50, strikesEachSide = 10 }) {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) throw new Error('Cloudflare Worker URL not configured.');
  const headers = {};
  if (apiSecret) headers['X-API-Key'] = apiSecret;

  const isoExp = expiryCodeToIso(expiry);
  const qs = new URLSearchParams({
    symbol, expiry: expiry || '', expiry_date: isoExp || '', spot: String(spot || ''), step: String(strikeStep), strikes: String(strikesEachSide), _t: String(Date.now())
  });
  const res = await fetch(`${cleanUrl}/api/upstox/option-chain?${qs.toString()}`, { headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || `Upstox Option Chain HTTP ${res.status}`);

  const refSpot = Number(data.spot) || Number(spot);
  const dteDays = getDteFromExpiry(data.expiry || expiry);

  const rows = (data.rows || []).map((row) => {
    const enrichGreeks = (leg, optType) => {
      if (!leg) return null;
      const hasBrokerGreeks = Number.isFinite(leg.delta) && Math.abs(leg.delta) > 0;
      if (hasBrokerGreeks) return { ...leg, greeksSource: 'UPSTOX_LIVE' };
      const ltp = Number(leg.ltp);
      if (Number.isFinite(ltp) && ltp > 0 && Number.isFinite(refSpot)) {
        const iv = Number.isFinite(leg.iv) && leg.iv > 0 ? leg.iv : solveImpliedVolatility({ marketPrice: ltp, spot: refSpot, strike: row.strike, dteDays, optionType: optType });
        const bs = calcBlackScholesGreeks({ spot: refSpot, strike: row.strike, dteDays, ivPct: iv, optionType: optType });
        return { ...leg, iv: bs.iv, delta: bs.delta, gamma: bs.gamma, theta: bs.theta, vega: bs.vega, greeksSource: 'BS_FROM_UPSTOX_LTP' };
      }
      return leg;
    };
    const ceBase = enrichGreeks(row.ce, 'CE');
    const peBase = enrichGreeks(row.pe, 'PE');
    return {
      strike: row.strike,
      isATM: row.strike === data.atmStrike,
      ce: enrichLegDerivedMetrics(ceBase, row.strike, refSpot, 'CE', peBase?.oi),
      pe: enrichLegDerivedMetrics(peBase, row.strike, refSpot, 'PE', ceBase?.oi)
    };
  });

  const analytics = calcChainAnalytics(rows, data.atmStrike, refSpot);
  return {
    ok: true,
    isLiveBrokerData: true,
    feedTier: 'UPSTOX_LIVE',
    source: data.source || 'LIVE (Upstox Free API + Greeks)',
    symbol,
    expiry: data.expiry || expiry,
    dteDays,
    spot: refSpot,
    atmStrike: data.atmStrike,
    rows,
    analytics,
    fetchedAt: Date.now()
  };
}

/**
 * Transparent Black-Scholes Model Option Chain (strictly labelled ESTIMATED when Upstox is disconnected or in Demo Mode).
 * Notice: OI & Volume are left `null` outside Demo Mode so zero fake OI numbers are ever fabricated!
 */

/**
 * Fetch REAL live NSE India Option Chain via Worker (`/api/nse/option-chain`) for NSE indices
 * (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY) when Upstox Free API token isn't configured yet.
 * Solves exact Black-Scholes Delta/Gamma/Theta/Vega from real live NSE LTP & IV!
 */
export async function fetchNseOptionChain({ workerUrl, apiSecret = '', symbol, expiry = '', spot = null, strikeStep = 50, strikesEachSide = 10 }) {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) throw new Error('Cloudflare Worker URL not configured.');
  if (symbol === 'SENSEX') throw new Error('NSE Option Chain does not cover BSE SENSEX (connect Upstox Free API for live SENSEX chain).');

  const headers = {};
  if (apiSecret) headers['X-API-Key'] = apiSecret;
  const qs = new URLSearchParams({
    symbol,
    expiry: expiry || '',
    step: String(strikeStep),
    strikes: String(strikesEachSide),
    _t: String(Date.now())
  });
  const res = await fetch(`${cleanUrl}/api/nse/option-chain?${qs.toString()}`, { headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !Array.isArray(data.rows) || !data.rows.length) {
    throw new Error(data.error || `NSE Option Chain HTTP ${res.status}`);
  }

  const refSpot = Number(data.spot) || Number(spot);
  const usedExpiry = data.expiry || expiry;
  const dteDays = getDteFromExpiry(usedExpiry);

  const rows = data.rows.map((row) => {
    const enrichGreeks = (leg, optType) => {
      if (!leg) return null;
      const ltp = Number(leg.ltp);
      if (Number.isFinite(ltp) && ltp > 0 && Number.isFinite(refSpot)) {
        const iv = Number.isFinite(leg.iv) && leg.iv > 0
          ? leg.iv
          : solveImpliedVolatility({ marketPrice: ltp, spot: refSpot, strike: row.strike, dteDays, optionType: optType });
        const bs = calcBlackScholesGreeks({ spot: refSpot, strike: row.strike, dteDays, ivPct: iv, optionType: optType });
        return { ...leg, iv: bs.iv, delta: bs.delta, gamma: bs.gamma, theta: bs.theta, vega: bs.vega, greeksSource: 'BS_FROM_NSE_LIVE' };
      }
      return leg;
    };
    const ceBase = enrichGreeks(row.ce, 'CE');
    const peBase = enrichGreeks(row.pe, 'PE');
    return {
      strike: row.strike,
      isATM: row.strike === data.atmStrike,
      ce: enrichLegDerivedMetrics(ceBase, row.strike, refSpot, 'CE', peBase?.oi),
      pe: enrichLegDerivedMetrics(peBase, row.strike, refSpot, 'PE', ceBase?.oi)
    };
  });

  const analytics = calcChainAnalytics(rows, data.atmStrike, refSpot);
  return {
    ok: true,
    isLiveBrokerData: true,
    feedTier: 'NSE_LIVE',
    source: 'LIVE (NSE India Option Chain)',
    symbol,
    expiry: usedExpiry,
    availableExpiries: data.availableExpiries || null,
    dteDays,
    spot: refSpot,
    atmStrike: data.atmStrike,
    rows,
    analytics,
    fetchedAt: Date.now()
  };
}

/**
 * Smoothly re-price every strike's LTP, LTP Chg%, Intrinsic, and Time Value in-place
 * using Delta-Gamma when live Spot ticks every 0.5s/1s between full Broker/NSE chain polls.
 */
export function repriceChainInPlace(chain, newSpot) {
  if (!chain || !Array.isArray(chain.rows) || !Number.isFinite(newSpot) || newSpot <= 0) return [];
  // NEVER synthetically mutate real broker option LTPs (LIVE UPSTOX / LIVE NSE)!
  // Only Demo Mode or Black-Scholes MODEL EST fallback may reprice synthetically from Spot ticks.
  if (chain.isLiveBrokerData) {
    chain.spot = newSpot;
    return [];
  }
  const prevSpot = Number(chain.spot);
  if (!Number.isFinite(prevSpot) || Math.abs(newSpot - prevSpot) < 0.05) return [];
  const dS = newSpot - prevSpot;
  chain.spot = newSpot;

  const updates = [];
  for (const r of chain.rows) {
    for (const key of ['ce', 'pe']) {
      const leg = r[key];
      if (!leg || !Number.isFinite(leg.ltp) || leg.ltp <= 0) continue;
      const oldLtp = leg.ltp;
      const delta = Number(leg.delta) || 0;
      const gamma = Number(leg.gamma) || 0;
      const dOpt = (delta * dS) + (0.5 * gamma * dS * dS);
      const nextLtp = Math.max(0.05, Number((oldLtp + dOpt).toFixed(2)));
      if (Math.abs(nextLtp - oldLtp) < 0.01) continue;

      const tickDir = nextLtp > oldLtp ? 'up' : 'dn';
      leg.ltp = nextLtp;
      leg.tickDir = tickDir;
      if (Number.isFinite(leg.prevClose) && leg.prevClose > 0) {
        leg.ltpChg = Number((nextLtp - leg.prevClose).toFixed(2));
        leg.ltpChgPct = Number(((leg.ltpChg / leg.prevClose) * 100).toFixed(1));
      }
      const intr = key === 'ce' ? Math.max(0, newSpot - r.strike) : Math.max(0, r.strike - newSpot);
      leg.intrinsic = Number(intr.toFixed(2));
      leg.timeValue = Number(Math.max(0, nextLtp - intr).toFixed(2));
      leg.breakeven = Number((key === 'ce' ? (r.strike + nextLtp) : (r.strike - nextLtp)).toFixed(2));
      leg.breakevenPct = Number((((leg.breakeven - newSpot) / newSpot) * 100).toFixed(2));
      if (Number.isFinite(leg.bid) && Number.isFinite(leg.ask)) {
        const halfSpread = Math.max(0.05, (leg.ask - leg.bid) / 2);
        leg.bid = Number(Math.max(0.05, nextLtp - halfSpread).toFixed(2));
        leg.ask = Number((nextLtp + halfSpread).toFixed(2));
      }
      updates.push({ strike: r.strike, optType: key === 'ce' ? 'CE' : 'PE', leg, tickDir });
    }
  }
  return updates;
}

export function buildEstimatedOptionChain({ symbol, spot, strikeStep = 50, expiry, vix = 14.5, strikesEachSide = 10, isDemo = false, spotChange = 0 }) {
  const refSpot = Number(spot);
  if (!Number.isFinite(refSpot) || refSpot <= 0) return null;
  const atmStrike = Math.round(refSpot / strikeStep) * strikeStep;
  const expObj = expiry ? { expiryCode: expiry, shortExpiry: expiry.slice(0, 5) + expiry.slice(-2), dteDays: getDteFromExpiry(expiry) } : getUpcomingExpiries(symbol, 1)[0];
  const baseIV = Math.max(8.5, Math.min(38, Number(vix) || 14.5));
  const dteDays = expObj.dteDays;
  const prevSpot = refSpot - (Number(spotChange) || 0);

  const rows = [];
  for (let k = -strikesEachSide; k <= strikesEachSide; k++) {
    const strike = atmStrike + k * strikeStep;
    const moneyness = (strike - refSpot) / refSpot;
    const ceIv = Number((baseIV + Math.abs(moneyness) * 35 - (moneyness < 0 ? 0.4 : 0)).toFixed(2));
    const peIv = Number((baseIV + Math.abs(moneyness) * 42 + (moneyness < 0 ? 1.1 : 0)).toFixed(2));
    const ceBS = calcBlackScholesGreeks({ spot: refSpot, strike, dteDays, ivPct: ceIv, optionType: 'CE' });
    const peBS = calcBlackScholesGreeks({ spot: refSpot, strike, dteDays, ivPct: peIv, optionType: 'PE' });
    const cePrev = calcBlackScholesGreeks({ spot: prevSpot, strike, dteDays: dteDays + 0.5, ivPct: ceIv, optionType: 'CE' }).price;
    const pePrev = calcBlackScholesGreeks({ spot: prevSpot, strike, dteDays: dteDays + 0.5, ivPct: peIv, optionType: 'PE' }).price;

    const spread = (px) => Math.max(0.05, Number((px * 0.0025).toFixed(2)));
    // Only populate simulated OI in DEMO mode (never fabricate OI in Paper/Live!)
    const bellWeight = Math.exp(-0.5 * Math.pow(k / 3.2, 2));
    const demoCeOi = isDemo ? Math.round((1200000 + (k >= 0 ? k * 420000 : 0)) * (0.4 + bellWeight)) : null;
    const demoPeOi = isDemo ? Math.round((1150000 + (k <= 0 ? Math.abs(k) * 410000 : 0)) * (0.4 + bellWeight)) : null;
    const demoCeOiChg = isDemo ? Math.round(demoCeOi * (spotChange < 0 ? 0.35 : -0.12)) : null;
    const demoPeOiChg = isDemo ? Math.round(demoPeOi * (spotChange < 0 ? -0.14 : 0.32)) : null;

    const ceRaw = {
      tradingSymbol: `${symbol}${expObj.shortExpiry}${strike}CE`,
      symbolToken: null, strike, optionType: 'CE',
      ltp: ceBS.price,
      prevClose: cePrev,
      open: cePrev,
      high: Number((Math.max(ceBS.price, cePrev) * 1.06).toFixed(2)),
      low: Number((Math.min(ceBS.price, cePrev) * 0.94).toFixed(2)),
      bid: Number(Math.max(0.05, ceBS.price - spread(ceBS.price)).toFixed(2)),
      ask: Number((ceBS.price + spread(ceBS.price)).toFixed(2)),
      bidSize: null, askSize: null,
      oi: demoCeOi,
      oiChg: demoCeOiChg,
      oiChgPct: demoCeOi ? Number(((demoCeOiChg / Math.max(1, demoCeOi - demoCeOiChg)) * 100).toFixed(0)) : null,
      volume: isDemo ? Math.round(demoCeOi * 2.1) : null,
      iv: ceBS.iv, delta: ceBS.delta, gamma: ceBS.gamma, theta: ceBS.theta, vega: ceBS.vega,
      greeksSource: 'BLACK_SCHOLES_MODEL'
    };

    const peRaw = {
      tradingSymbol: `${symbol}${expObj.shortExpiry}${strike}PE`,
      symbolToken: null, strike, optionType: 'PE',
      ltp: peBS.price,
      prevClose: pePrev,
      open: pePrev,
      high: Number((Math.max(peBS.price, pePrev) * 1.06).toFixed(2)),
      low: Number((Math.min(peBS.price, pePrev) * 0.94).toFixed(2)),
      bid: Number(Math.max(0.05, peBS.price - spread(peBS.price)).toFixed(2)),
      ask: Number((peBS.price + spread(peBS.price)).toFixed(2)),
      bidSize: null, askSize: null,
      oi: demoPeOi,
      oiChg: demoPeOiChg,
      oiChgPct: demoPeOi ? Number(((demoPeOiChg / Math.max(1, demoPeOi - demoPeOiChg)) * 100).toFixed(0)) : null,
      volume: isDemo ? Math.round(demoPeOi * 1.9) : null,
      iv: peBS.iv, delta: peBS.delta, gamma: peBS.gamma, theta: peBS.theta, vega: peBS.vega,
      greeksSource: 'BLACK_SCHOLES_MODEL'
    };

    rows.push({
      strike,
      isATM: strike === atmStrike,
      ce: enrichLegDerivedMetrics(ceRaw, strike, refSpot, 'CE', peRaw.oi),
      pe: enrichLegDerivedMetrics(peRaw, strike, refSpot, 'PE', ceRaw.oi)
    });
  }

  const analytics = calcChainAnalytics(rows, atmStrike, refSpot);
  return {
    ok: true,
    isLiveBrokerData: false,
    source: isDemo ? 'DEMO (Simulated Option Chain + BS Greeks)' : 'MODEL ESTIMATE (Add Upstox Analytics Token for Live OI & Greeks)',
    symbol,
    expiry: expObj.expiryCode,
    dteDays,
    spot: refSpot,
    atmStrike,
    rows,
    analytics,
    fetchedAt: Date.now()
  };
}

export function calcChainAnalytics(rows = [], atmStrike = null, spot = null) {
  let totalCallOI = 0, totalPutOI = 0;
  let maxCallOI = -1, maxCallWall = null;
  let maxPutOI = -1, maxPutWall = null;

  for (const r of rows) {
    const coi = Number(r.ce?.oi) || 0;
    const poi = Number(r.pe?.oi) || 0;
    totalCallOI += coi;
    totalPutOI += poi;
    if (coi > maxCallOI && coi > 0) { maxCallOI = coi; maxCallWall = r.strike; }
    if (poi > maxPutOI && poi > 0) { maxPutOI = poi; maxPutWall = r.strike; }
  }

  const maxRowOI = Math.max(1, maxCallOI, maxPutOI);
  const pcr = totalCallOI > 0 ? Number((totalPutOI / totalCallOI).toFixed(2)) : null;

  let maxPain = null;
  if (totalCallOI + totalPutOI > 0) {
    let minPainVal = Infinity;
    for (const cand of rows) {
      let pain = 0;
      for (const r of rows) {
        const coi = Number(r.ce?.oi) || 0;
        const poi = Number(r.pe?.oi) || 0;
        if (cand.strike > r.strike) pain += (cand.strike - r.strike) * coi;
        if (cand.strike < r.strike) pain += (r.strike - cand.strike) * poi;
      }
      if (pain < minPainVal) { minPainVal = pain; maxPain = cand.strike; }
    }
  }

  const atmRow = rows.find((r) => r.strike === atmStrike) || rows[Math.floor(rows.length / 2)];
  const atmStraddle = (Number.isFinite(atmRow?.ce?.ltp) && Number.isFinite(atmRow?.pe?.ltp))
    ? Number((atmRow.ce.ltp + atmRow.pe.ltp).toFixed(2))
    : null;
  const atmIV = (Number.isFinite(atmRow?.ce?.iv) && Number.isFinite(atmRow?.pe?.iv))
    ? Number(((atmRow.ce.iv + atmRow.pe.iv) / 2).toFixed(2))
    : null;

  return {
    totalCallOI,
    totalPutOI,
    maxCallOI: maxCallOI > 0 ? maxCallOI : 0,
    maxPutOI: maxPutOI > 0 ? maxPutOI : 0,
    maxRowOI,
    pcr,
    maxPain,
    maxCallWall,
    maxPutWall,
    atmStraddle,
    atmIV,
    expectedMovePct: (atmStraddle && spot > 0) ? Number(((atmStraddle / spot) * 100).toFixed(2)) : null
  };
}

export function selectStrikeByGreeks(chain, direction, userGreeksCfg = {}) {
  const cfg = { ...DEFAULT_GREEKS_ENTRY_CONFIG, ...userGreeksCfg };
  if (!chain || !Array.isArray(chain.rows) || !chain.rows.length) {
    return { ok: false, reason: 'Option chain not loaded.' };
  }
  const optType = direction === 'LONG' ? 'CE' : 'PE';
  const key = optType === 'CE' ? 'ce' : 'pe';

  const candidates = [];
  for (const r of chain.rows) {
    const leg = r[key];
    if (!leg || !Number.isFinite(leg.ltp) || leg.ltp <= 1) continue;
    const absDelta = Math.abs(Number(leg.delta) || 0);
    const iv = Number(leg.iv) || 0;
    const thetaPct = leg.ltp > 0 ? (Math.abs(Number(leg.theta) || 0) / leg.ltp) * 100 : 0;

    const inDeltaBand = absDelta >= cfg.minDelta && absDelta <= cfg.maxDelta;
    const ivOk = !cfg.maxIV || iv <= cfg.maxIV;
    const thetaOk = !cfg.maxThetaPct || thetaPct <= cfg.maxThetaPct;

    const score = Math.abs(absDelta - cfg.targetDelta)
      + (inDeltaBand ? 0 : 0.4)
      + (ivOk ? 0 : 0.5)
      + (thetaOk ? 0 : 0.2);

    candidates.push({ row: r, leg, absDelta, iv, thetaPct, inDeltaBand, ivOk, thetaOk, score });
  }

  if (!candidates.length) return { ok: false, reason: `No tradable ${optType} strikes found in option chain.` };

  candidates.sort((a, b) => a.score - b.score);
  const best = candidates[0];
  const warnings = [];
  if (!best.inDeltaBand) warnings.push(`Delta ${best.absDelta.toFixed(2)} outside [${cfg.minDelta}–${cfg.maxDelta}]`);
  if (!best.ivOk) warnings.push(`High IV ${best.iv.toFixed(1)}% (> ${cfg.maxIV}%)`);
  if (!best.thetaOk) warnings.push(`High Theta burn ${best.thetaPct.toFixed(1)}%/day`);

  return {
    ok: true,
    strike: best.row.strike,
    optionType: optType,
    leg: best.leg,
    absDelta: best.absDelta,
    thetaPct: Number(best.thetaPct.toFixed(2)),
    warnings,
    source: chain.source,
    isLiveBrokerData: chain.isLiveBrokerData,
    expiry: chain.expiry
  };
}

export function projectOptionLevelsFromSpot({
  spotEntry,
  spotSL,
  spotT1,
  spotT2,
  spotT3,
  currentSpot = null,
  optionLeg,
  lotSize = 65,
  side = 'BUY',
  includeTheta = true
}) {
  const liveLtp = Number(optionLeg?.ltp);
  const rawDelta = Number(optionLeg?.delta);
  const optType = optionLeg?.optionType === 'PE' ? 'PE' : 'CE';
  const deltaNow = Number.isFinite(rawDelta) && Math.abs(rawDelta) > 0.01 ? rawDelta : (optType === 'PE' ? -0.52 : 0.52);
  const gamma = Number(optionLeg?.gamma) || 0;
  const theta = Number(optionLeg?.theta) || 0;
  const vega = Number(optionLeg?.vega) || 0;
  const iv = Number(optionLeg?.iv) || 0;

  if (!Number.isFinite(liveLtp) || liveLtp <= 0 || !Number.isFinite(spotEntry)) return null;

  // Step 1: Project Option Entry price at exact given `spotEntry` from live (currentSpot, liveLtp) using Delta + 2nd-order Gamma
  const refSpot = Number.isFinite(Number(currentSpot)) && Number(currentSpot) > 0 ? Number(currentSpot) : Number(spotEntry);
  const dSEntry = Number(spotEntry) - refSpot;
  const clampedDeltaNow = optType === 'PE'
    ? Math.max(-0.98, Math.min(-0.05, deltaNow))
    : Math.max(0.05, Math.min(0.98, deltaNow));

  let optEntry = Number(liveLtp.toFixed(2));
  let deltaAtEntry = clampedDeltaNow;
  if (Math.abs(dSEntry) >= 0.5) {
    const dOptEntry = (clampedDeltaNow * dSEntry) + (0.5 * gamma * dSEntry * dSEntry);
    optEntry = Math.max(1.0, Number((liveLtp + dOptEntry).toFixed(2)));
    const adjD = clampedDeltaNow + (gamma * dSEntry);
    deltaAtEntry = optType === 'PE'
      ? Math.max(-0.98, Math.min(-0.05, adjD))
      : Math.max(0.05, Math.min(0.98, adjD));
  }

  // Step 2: Project Option SL, T1, T2, T3 from (spotEntry, optEntry) using Delta + Gamma + expected Theta hold-time
  const projectAtSpot = (targetSpot, holdMins = 0) => {
    if (!Number.isFinite(Number(targetSpot))) return optEntry;
    const dS = Number(targetSpot) - Number(spotEntry);
    const thetaTerm = includeTheta ? (theta * (holdMins / 375)) : 0;
    const dOpt = (deltaAtEntry * dS) + (0.5 * gamma * dS * dS) + thetaTerm;
    return Math.max(0.5, Number((optEntry + dOpt).toFixed(2)));
  };

  const isSell = String(side || 'BUY').toUpperCase() === 'SELL';
  const rawSL = projectAtSpot(spotSL, 15);
  const rawT1 = projectAtSpot(spotT1, 20);
  const rawT2 = projectAtSpot(spotT2, 40);
  const rawT3 = projectAtSpot(spotT3, 65);

  let estOptionSL, estOptionT1, estOptionT2, estOptionT3;
  if (isSell) {
    estOptionSL = rawSL > optEntry + 0.5
      ? rawSL
      : Number((optEntry + Math.max(2, Math.abs(spotEntry - spotSL) * Math.max(0.30, Math.abs(deltaAtEntry)))).toFixed(2));
    estOptionT1 = Math.max(0.5, Math.min(optEntry - 0.5, rawT1));
    estOptionT2 = Math.max(0.5, Math.min(estOptionT1 - 0.5, rawT2));
    estOptionT3 = Math.max(0.5, Math.min(estOptionT2 - 0.5, rawT3));
  } else {
    estOptionSL = rawSL < optEntry - 0.5
      ? rawSL
      : Math.max(0.5, Number((optEntry - Math.max(2, Math.abs(spotEntry - spotSL) * Math.max(0.30, Math.abs(deltaAtEntry)))).toFixed(2)));
    estOptionT1 = Math.max(optEntry + 0.5, rawT1);
    estOptionT2 = Math.max(estOptionT1 + 0.5, rawT2);
    estOptionT3 = Math.max(estOptionT2 + 0.5, rawT3);
  }

  const riskPerUnit = Number(Math.max(0.5, Math.abs(optEntry - estOptionSL)).toFixed(2));
  const rewardT1Unit = Number(Math.max(0, Math.abs(estOptionT1 - optEntry)).toFixed(2));
  const rewardT2Unit = Number(Math.max(0, Math.abs(estOptionT2 - optEntry)).toFixed(2));
  const rewardT3Unit = Number(Math.max(0, Math.abs(estOptionT3 - optEntry)).toFixed(2));
  const estRiskPerLot = Number((riskPerUnit * lotSize).toFixed(2));
  const rr1 = Number((rewardT1Unit / riskPerUnit).toFixed(2));
  const rr2 = Number((rewardT2Unit / riskPerUnit).toFixed(2));
  const rr3 = Number((rewardT3Unit / riskPerUnit).toFixed(2));

  return {
    contractSymbol: optionLeg.tradingSymbol,
    symbolToken: optionLeg.symbolToken || null,
    strike: optionLeg.strike,
    optionType: optType,
    liveLtp,
    premium: optEntry,
    optionEntry: optEntry,
    sl: estOptionSL,
    t1: estOptionT1,
    t2: estOptionT2,
    t3: estOptionT3,
    lotSize,
    riskPerUnit,
    estRiskPerLot,
    optionRR: `1:${rr1} / 1:${rr2} / 1:${rr3}`,
    projectAtSpot,
    greeks: { delta: Number(deltaAtEntry.toFixed(3)), deltaNow: clampedDeltaNow, gamma, theta, vega, iv, source: optionLeg.greeksSource || 'MODEL' },
    spotTracking: {
      spotEntry: Number(spotEntry),
      initialSpotSL: Number(spotSL),
      currentSpotSL: Number(spotSL),
      spotTargets: { t1: Number(spotT1), t2: Number(spotT2), t3: Number(spotT3) },
      lastSpot: refSpot
    }
  };
}

/**
 * Accurate Non-Linear Option Support & Resistance (S/R) Calculator Mapped from Spot S/R (`Clean Levels L6–L1`).
 * Uses Anchored Full Black-Scholes Repricing against real live Upstox LTP + Live IV + DTE:
 *   OptPrice(L_k) = LiveLTP + [ BS(L_k, K, T_adj, IV_live) - BS(Spot_live, K, T, IV_live) ]
 * - Exact 0-offset match to live market LTP at current Spot
 * - Preserves full Delta + Gamma curvature across 100–400pt moves (never drifts linearly or goes negative)
 * - Automatically inverts CE vs PE (Spot Resistance -> CE Resistance / PE Support; Spot Support -> CE Support / PE Resistance)
 * - Supports optional intraday Theta time-shift (`thetaShiftMins`: 0, 30, 60 mins)
 */
export function computeOptionSRFromSpotLevels({
  spotLevels = [],
  optionLeg = null,
  spot = null,
  dteDays = 3,
  thetaShiftMins = 0,
  fallbackIvPct = 14.5
}) {
  if (!optionLeg || !Array.isArray(spotLevels) || !spotLevels.length) return null;
  const S = Number(spot);
  const K = Number(optionLeg.strike);
  const liveLtp = Number(optionLeg.ltp);
  const optType = String(optionLeg.optionType || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';

  if (!Number.isFinite(S) || S <= 0 || !Number.isFinite(K) || K <= 0 || !Number.isFinite(liveLtp) || liveLtp <= 0) {
    return null;
  }

  const dteNow = Math.max(0.08, Number(dteDays) || 2);
  const shiftDayFrac = Math.max(0, Number(thetaShiftMins) || 0) / 375;
  const dteTarget = Math.max(0.03, dteNow - Math.min(dteNow * 0.75, shiftDayFrac));

  // Anchor to live Upstox IV if present and sensible; otherwise solve exact IV directly from live LTP!
  let ivLive = Number(optionLeg.iv);
  if (!Number.isFinite(ivLive) || ivLive < 4 || ivLive > 160) {
    ivLive = solveImpliedVolatility({ marketPrice: liveLtp, spot: S, strike: K, dteDays: dteNow, optionType: optType });
    if (!Number.isFinite(ivLive) || ivLive < 4) ivLive = Math.max(7, Number(fallbackIvPct) || 14.5);
  }

  const bsAtSpot = calcBlackScholesGreeks({ spot: S, strike: K, dteDays: dteNow, ivPct: ivLive, optionType: optType });
  const intrinsicAt = (spotPx) => (optType === 'CE' ? Math.max(0, spotPx - K) : Math.max(0, K - spotPx));

  const priceAtSpot = (targetSpot) => {
    const tS = Number(targetSpot);
    if (!Number.isFinite(tS) || tS <= 0) return liveLtp;
    const bsTarget = calcBlackScholesGreeks({ spot: tS, strike: K, dteDays: dteTarget, ivPct: ivLive, optionType: optType });
    const anchored = liveLtp + (bsTarget.price - bsAtSpot.price);
    const floorPx = Math.max(0.5, intrinsicAt(tS));
    return Number(Math.max(floorPx, anchored).toFixed(2));
  };

  const mapped = spotLevels.map((lv) => {
    const pMid = priceAtSpot(lv.price);
    const pA = priceAtSpot(lv.low ?? lv.price);
    const pB = priceAtSpot(lv.high ?? lv.price);
    const optLow = Number(Math.min(pA, pB, pMid).toFixed(2));
    const optHigh = Number(Math.max(pA, pB, pMid).toFixed(2));
    const diffRs = Number((pMid - liveLtp).toFixed(2));
    const diffPct = liveLtp > 0 ? Number(((diffRs / liveLtp) * 100).toFixed(1)) : 0;
    const spotDistPts = Number((Number(lv.price) - S).toFixed(1));
    return {
      spotId: lv.id,
      spotPrice: Number(lv.price),
      spotLow: Number(lv.low ?? lv.price),
      spotHigh: Number(lv.high ?? lv.price),
      spotDistPts,
      optPrice: pMid,
      optLow,
      optHigh,
      diffRs,
      diffPct,
      isResistance: pMid >= liveLtp
    };
  });

  // Sort strictly High Option Price -> Low Option Price (Resistance on top, Support below!)
  mapped.sort((a, b) => b.optPrice - a.optPrice);

  const resistances = mapped.filter((x) => x.optPrice >= liveLtp); // High -> Low
  const supports = mapped.filter((x) => x.optPrice < liveLtp);     // High -> Low

  // Assign intuitive OPT R1 (nearest above), R2, R3 and OPT S1 (nearest below), S2, S3
  const resCount = resistances.length;
  resistances.forEach((x, idx) => { x.optRole = `OPT R${resCount - idx}`; });
  supports.forEach((x, idx) => { x.optRole = `OPT S${idx + 1}`; });

  const nearestResistance = resistances.length ? resistances[resistances.length - 1] : null;
  const secondResistance = resistances.length >= 2 ? resistances[resistances.length - 2] : null;
  const thirdResistance = resistances.length >= 3 ? resistances[resistances.length - 3] : null;
  const nearestSupport = supports.length ? supports[0] : null;
  const secondSupport = supports.length >= 2 ? supports[1] : null;

  return {
    tradingSymbol: optionLeg.tradingSymbol || `${K}${optType}`,
    strike: K,
    optionType: optType,
    spot: S,
    liveLtp,
    delta: Number.isFinite(Number(optionLeg.delta)) ? Number(optionLeg.delta) : bsAtSpot.delta,
    gamma: Number.isFinite(Number(optionLeg.gamma)) ? Number(optionLeg.gamma) : bsAtSpot.gamma,
    theta: Number.isFinite(Number(optionLeg.theta)) ? Number(optionLeg.theta) : bsAtSpot.theta,
    iv: Number(ivLive.toFixed(1)),
    dteDays: dteNow,
    thetaShiftMins: Number(thetaShiftMins) || 0,
    levels: mapped,
    resistances,
    supports,
    nearestResistance,
    secondResistance,
    thirdResistance,
    nearestSupport,
    secondSupport
  };
}

/**
 * Fast O(1) mapping of Spot Clean Levels (L6–L1) onto matching Option Chain strikes + OI Wall Confluence detection.
 * Returns Map<strikeNumber, { levelIds, isRes, isSup, isConfluence, badgeText, badgeCls, tooltip }>
 */
export function mapSpotSRToOptionChainStrikes(spotLevels = [], chainRows = [], spot = null, strikeStep = 50, analytics = {}) {
  const out = new Map();
  if (!Array.isArray(spotLevels) || !spotLevels.length || !Array.isArray(chainRows) || !chainRows.length) return out;

  const refSpot = Number(spot);
  const step = Math.max(10, Number(strikeStep) || 50);
  const maxDist = step * 0.55;
  const maxCallWall = Number(analytics?.maxCallWall);
  const maxPutWall = Number(analytics?.maxPutWall);

  for (const lv of spotLevels) {
    const p = Number(lv.price);
    if (!Number.isFinite(p)) continue;
    // Find nearest strike row in the visible chain
    let bestRow = null, bestDiff = Infinity;
    for (const r of chainRows) {
      const d = Math.abs(r.strike - p);
      if (d < bestDiff) { bestDiff = d; bestRow = r; }
    }
    if (!bestRow || bestDiff > maxDist) continue;

    const isRes = Number.isFinite(refSpot) ? p >= refSpot : ['L4', 'L5', 'L6'].includes(lv.id);
    const existing = out.get(bestRow.strike);
    if (existing) {
      if (!existing.levelIds.includes(lv.id)) existing.levelIds.push(lv.id);
      existing.spotPrices.push(p);
    } else {
      out.set(bestRow.strike, {
        strike: bestRow.strike,
        levelIds: [lv.id],
        spotPrices: [p],
        isRes,
        isSup: !isRes
      });
    }
  }

  // Finalize badge labels & detect Spot S/R + OI Wall Institutional Confluence!
  for (const [strike, item] of out.entries()) {
    const lbl = item.levelIds.join('/');
    const hasCallWall = Number.isFinite(maxCallWall) && strike === maxCallWall;
    const hasPutWall = Number.isFinite(maxPutWall) && strike === maxPutWall;

    if (item.isRes && hasCallWall) {
      item.isConfluence = true;
      item.badgeText = `★ ${lbl}+OI RES`;
      item.badgeCls = 'oc-tag-conf-res';
      item.tooltip = `High-Confluence Resistance: Spot ${lbl} (${item.spotPrices.join(', ')}) aligns with Max Call OI Wall at ${strike}`;
    } else if (item.isSup && hasPutWall) {
      item.isConfluence = true;
      item.badgeText = `★ ${lbl}+OI SUP`;
      item.badgeCls = 'oc-tag-conf-sup';
      item.tooltip = `High-Confluence Support: Spot ${lbl} (${item.spotPrices.join(', ')}) aligns with Max Put OI Wall at ${strike}`;
    } else {
      item.isConfluence = false;
      item.badgeText = `${lbl} ${item.isRes ? 'RES' : 'SUP'}`;
      item.badgeCls = item.isRes ? 'oc-tag-spot-res' : 'oc-tag-spot-sup';
      item.tooltip = `Spot Clean Level ${lbl} @ ${item.spotPrices.join(', ')}`;
    }
  }
  return out;
}

export function buildOptionSRCSV(ceSR = null, peSR = null, symbol = 'NIFTY', expiry = '') {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    'Underlying', 'Expiry', 'Spot', 'Option Contract', 'Type', 'Strike',
    'Live Option LTP', 'Delta', 'IV%', 'Theta Shift (min)',
    'Option Role', 'Option Level (INR)', 'Option Zone Low', 'Option Zone High',
    'Move vs LTP (INR)', 'Move vs LTP (%)', 'Mapped Spot Level', 'Spot Price'
  ];
  const rows = [];
  for (const sr of [ceSR, peSR]) {
    if (!sr || !Array.isArray(sr.levels)) continue;
    for (const lv of sr.levels) {
      rows.push([
        symbol, expiry, sr.spot, sr.tradingSymbol, sr.optionType, sr.strike,
        sr.liveLtp, sr.delta, sr.iv, sr.thetaShiftMins,
        lv.optRole, lv.optPrice, lv.optLow, lv.optHigh,
        lv.diffRs, lv.diffPct, lv.spotId, lv.spotPrice
      ].map(esc).join(','));
    }
  }
  return '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\r\n');
}

/**
 * Apply REAL exchange option LTPs (from Upstox V3 `/v3/market-quote/ltp` batch poll) directly onto
 * an existing Option Chain in place — zero synthetic Delta-Gamma drift, 100% broker-matching LTPs!
 */
export function applyLiveOptionQuotesToChain(chain, quotesByKey = {}, newSpot = null) {
  if (!chain || !Array.isArray(chain.rows) || !quotesByKey) return [];
  if (Number.isFinite(Number(newSpot)) && Number(newSpot) > 0) {
    chain.spot = Number(newSpot);
  }
  const refSpot = Number(chain.spot) || 0;
  const updates = [];

  for (const r of chain.rows) {
    for (const key of ['ce', 'pe']) {
      const leg = r[key];
      if (!leg?.symbolToken) continue;
      const q = quotesByKey[leg.symbolToken];
      if (!q || !Number.isFinite(Number(q.ltp)) || Number(q.ltp) <= 0) continue;

      const oldLtp = Number(leg.ltp) || 0;
      const nextLtp = Number(Number(q.ltp).toFixed(2));
      const changed = Math.abs(nextLtp - oldLtp) >= 0.01;
      const tickDir = nextLtp > oldLtp ? 'up' : nextLtp < oldLtp ? 'dn' : null;

      leg.ltp = nextLtp;
      if (tickDir) leg.tickDir = tickDir;
      if (Number.isFinite(Number(q.prevClose)) && Number(q.prevClose) > 0) {
        leg.prevClose = Number(Number(q.prevClose).toFixed(2));
      }
      if (Number.isFinite(leg.prevClose) && leg.prevClose > 0) {
        leg.ltpChg = Number((nextLtp - leg.prevClose).toFixed(2));
        leg.ltpChgPct = Number(((leg.ltpChg / leg.prevClose) * 100).toFixed(1));
      }
      if (Number.isFinite(Number(q.volume)) && Number(q.volume) > 0) {
        leg.volume = Number(q.volume);
      }
      if (refSpot > 0) {
        const intr = key === 'ce' ? Math.max(0, refSpot - r.strike) : Math.max(0, r.strike - refSpot);
        leg.intrinsic = Number(intr.toFixed(2));
        leg.timeValue = Number(Math.max(0, nextLtp - intr).toFixed(2));
        leg.breakeven = Number((key === 'ce' ? (r.strike + nextLtp) : (r.strike - nextLtp)).toFixed(2));
        leg.breakevenPct = Number((((leg.breakeven - refSpot) / refSpot) * 100).toFixed(2));
      }
      if (changed) {
        updates.push({ strike: r.strike, optType: key.toUpperCase(), leg, tickDir });
      }
    }
  }
  return updates;
}

export function isSymbolExpiryToday(symbol = 'NIFTY', chain = null, nowMs = Date.now()) {
  const todayIso = new Date(nowMs + 19800000).toISOString().slice(0, 10);
  if (chain?.expiry) {
    const expIso = expiryCodeToIso(chain.expiry);
    if (expIso) return expIso === todayIso;
  }
  const upcoming = getUpcomingExpiries(symbol, 1, nowMs);
  return Boolean(upcoming[0]?.isoDate === todayIso);
}

export function detectOiUnwindingGammaBlast(chain, spot, direction = 'LONG') {
  if (!chain || !Array.isArray(chain.rows) || !chain.rows.length || !Number.isFinite(Number(spot))) {
    return { active: false, label: '', score: 0 };
  }
  const isLong = String(direction).toUpperCase() === 'LONG';
  const an = chain.analytics || {};
  const wallStrike = isLong ? Number(an.maxCallWall) : Number(an.maxPutWall);
  if (!Number.isFinite(wallStrike)) return { active: false, label: '', score: 0 };
  const wallRow = chain.rows.find((r) => r.strike === wallStrike);
  const sellerLeg = isLong ? wallRow?.ce : wallRow?.pe;
  if (!sellerLeg) return { active: false, label: '', score: 0 };

  const S = Number(spot);
  const step = Math.abs((chain.rows[1]?.strike || wallStrike + 50) - (chain.rows[0]?.strike || wallStrike)) || 50;
  const nearOrBrokenWall = isLong ? (S >= wallStrike - step * 0.45) : (S <= wallStrike + step * 0.45);
  const oi5m = Number(sellerLeg.oiChg5m);
  const oiDay = Number(sellerLeg.oiChg);
  const isUnwinding = (Number.isFinite(oi5m) && oi5m < 0) || (Number.isFinite(oiDay) && oiDay < 0);

  if (nearOrBrokenWall && isUnwinding) {
    return {
      active: true,
      wallStrike,
      oiChg5m: Number.isFinite(oi5m) ? oi5m : null,
      label: `⚡ GAMMA BLAST (${wallStrike}${isLong ? 'CE' : 'PE'} Unwinding)`,
      score: 2
    };
  }
  return { active: false, wallStrike, label: '', score: 0 };
}

export function selectHeroZeroOptionLeg(chain, direction = 'LONG', symbol = 'NIFTY') {
  if (!chain || !Array.isArray(chain.rows) || !chain.rows.length) {
    return { ok: false, reason: 'Option chain unavailable for Hero-Zero strike selection.' };
  }
  const sym = String(symbol || chain.symbol || 'NIFTY').toUpperCase();
  const isLong = String(direction).toUpperCase() === 'LONG';
  const optKey = isLong ? 'ce' : 'pe';
  const S = Number(chain.spot || chain.atmStrike || 0);
  const step = sym === 'SENSEX' || sym === 'BANKNIFTY' ? 100 : sym === 'MIDCPNIFTY' ? 25 : 50;
  const minPrem = sym === 'SENSEX' ? 35 : sym === 'BANKNIFTY' ? 25 : 14;
  const maxPrem = sym === 'SENSEX' ? 135 : sym === 'BANKNIFTY' ? 85 : 48;
  const idealPrem = sym === 'SENSEX' ? 75 : sym === 'BANKNIFTY' ? 50 : 26;

  const candidates = [];
  for (const r of chain.rows) {
    const leg = r[optKey];
    if (!leg || !Number.isFinite(leg.ltp) || leg.ltp < minPrem || leg.ltp > maxPrem) continue;
    const otmSteps = isLong ? ((r.strike - S) / step) : ((S - r.strike) / step);
    if (otmSteps < -0.6 || otmSteps > 2.6) continue;
    candidates.push({ row: r, leg, strike: r.strike, otmSteps, score: Math.abs(leg.ltp - idealPrem) + Math.abs(otmSteps - 1.0) * 8 });
  }
  candidates.sort((a, b) => a.score - b.score);
  if (!candidates.length) {
    const fb = chain.rows
      .map((r) => ({ row: r, leg: r[optKey], strike: r.strike, otmSteps: isLong ? ((r.strike - S) / step) : ((S - r.strike) / step) }))
      .filter((x) => x.leg && Number.isFinite(x.leg.ltp) && x.leg.ltp >= 8 && x.otmSteps >= -0.5 && x.otmSteps <= 3.0)
      .sort((a, b) => Math.abs(a.leg.ltp - idealPrem) - Math.abs(b.leg.ltp - idealPrem));
    if (!fb.length) return { ok: false, reason: `No Hero-Zero strike in ₹${minPrem}–₹${maxPrem} band for ${sym}.` };
    return { ok: true, strike: fb[0].strike, leg: fb[0].leg, idealBand: `₹${minPrem}–₹${maxPrem}` };
  }
  return { ok: true, strike: candidates[0].strike, leg: candidates[0].leg, idealBand: `₹${minPrem}–₹${maxPrem}` };
}
