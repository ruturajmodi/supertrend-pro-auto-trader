// js/option-chain-engine.js — v2.6.0
// Institutional Option Chain & Greeks Engine:
// - Fetches real live Option Chain (LTP, OI, Volume, Bid/Ask + Delta/Gamma/Theta/Vega/IV) from Angel One SmartAPI via Worker
// - Computes Black-Scholes Greeks & Implied Volatility when Angel One returns LTP without Greeks (e.g. BSE SENSEX)
// - Clearly distinguishes LIVE (Angel One) vs ESTIMATED (Demo / Preview when Angel One disconnected)
// - Selects optimal CE/PE strike strictly on Greeks (Target Delta, IV Cap, Theta Burn Guard, Liquidity)
// - Projects Spot SL & T1/T2/T3 onto Option Premium via Delta-Gamma approximation for accurate lot sizing

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.068; // ~6.8% Indian 91-day T-Bill yield

const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export const DEFAULT_GREEKS_ENTRY_CONFIG = Object.freeze({
  targetDelta: 0.55,    // Slightly ITM / ATM sweet spot for momentum option buying
  minDelta: 0.42,       // Avoid cheap far-OTM decay traps
  maxDelta: 0.72,       // Avoid illiquid deep-ITM wide spreads
  maxIV: 45,            // Reject extreme IV crush zones (%)
  maxThetaPct: 12,      // Warn/skip if daily theta exceeds % of option premium
  preferAngelLive: true
});

function normPDF(x) {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

function normCDF(x) {
  // Abramowitz & Stegun 7.1.26 approximation (max error < 7.5e-8)
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

/**
 * Exact Black-Scholes Option Price & Greeks (Delta, Gamma, Theta/day, Vega per 1% IV).
 */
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
  const theta = thetaAnnual / 365; // Per calendar day in ₹
  const vega = (S * pdfD1 * sqrtT) / 100; // Per 1% IV change

  return {
    price: Number(price.toFixed(2)),
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    theta: Number(theta.toFixed(2)),
    vega: Number(vega.toFixed(2)),
    iv: Number((sigma * 100).toFixed(2))
  };
}

/**
 * Solve Implied Volatility from live Option LTP using bisection (robust across deep ITM/OTM).
 */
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

/**
 * Generate upcoming Indian NSE/BSE expiry dates formatted as Angel One SmartAPI expects (`DDMMMYYYY`, e.g. `29DEC2026`).
 * NIFTY/BANKNIFTY/FINNIFTY -> Tuesday (dow 2), SENSEX -> Thursday (dow 4), MIDCPNIFTY -> Monday (dow 1).
 */
export function getUpcomingExpiries(symbol = 'NIFTY', count = 4, nowMs = Date.now()) {
  const targetDow = symbol === 'SENSEX' ? 4 : symbol === 'MIDCPNIFTY' ? 1 : 2;
  const istNow = new Date(nowMs + 19800000);
  const startUtc = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
  const mins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();

  const list = [];
  for (let offset = 0; offset < 90 && list.length < count; offset++) {
    const d = new Date(startUtc.getTime() + offset * 86400000);
    if (offset === 0 && mins > 930) continue; // Past 15:30 IST today -> skip today's expiry
    if (d.getUTCDay() === targetDow) {
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mmm = MONTHS_SHORT[d.getUTCMonth()];
      const yyyy = d.getUTCFullYear();
      const yy = String(yyyy).slice(-2);
      const dteDays = Math.max(0.35, offset + (mins < 930 ? (930 - mins) / 1440 : 0.2));
      list.push({
        angelExpiry: `${dd}${mmm}${yyyy}`,
        shortExpiry: `${dd}${mmm}${yy}`,
        isoDate: d.toISOString().slice(0, 10),
        dteDays: Number(dteDays.toFixed(2))
      });
    }
  }
  return list;
}

export function getDteFromAngelExpiry(angelExpiry, nowMs = Date.now()) {
  if (!angelExpiry || angelExpiry.length < 9) return 3;
  const dd = Number(angelExpiry.slice(0, 2));
  const mmm = angelExpiry.slice(2, 5).toUpperCase();
  const yyyy = Number(angelExpiry.slice(5, 9));
  const mIdx = MONTHS_SHORT.indexOf(mmm);
  if (!Number.isFinite(dd) || mIdx < 0 || !Number.isFinite(yyyy)) return 3;
  // 15:30 IST = 10:00 UTC
  const expUtcMs = Date.UTC(yyyy, mIdx, dd, 10, 0, 0);
  return Math.max(0.25, Number(((expUtcMs - nowMs) / 86400000).toFixed(2)));
}

/**
 * Fetch REAL Option Chain + Greeks from Angel One SmartAPI via Cloudflare Worker.
 */
export async function fetchAngelOptionChain({ workerUrl, apiSecret = '', symbol, expiry, spot, strikeStep = 50, strikesEachSide = 8 }) {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) throw new Error('Cloudflare Worker URL not configured.');
  const headers = {};
  if (apiSecret) headers['X-API-Key'] = apiSecret;

  const qs = new URLSearchParams({
    symbol,
    expiry,
    spot: String(spot || ''),
    step: String(strikeStep),
    strikes: String(strikesEachSide),
    _t: String(Date.now())
  });
  const res = await fetch(`${cleanUrl}/api/angel/option-chain?${qs.toString()}`, { headers, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Angel One Option Chain HTTP ${res.status}`);
  }

  const refSpot = Number(data.spot) || Number(spot);
  const dteDays = getDteFromAngelExpiry(data.expiry || expiry);

  // Fill any missing Greeks (e.g., BSE SENSEX where Angel optionGreek returns AB9019) using Black-Scholes solved from REAL live LTP!
  const rows = (data.rows || []).map((row) => {
    const enrichLeg = (leg, optType) => {
      if (!leg) return null;
      const hasBrokerGreeks = Number.isFinite(leg.delta) && Math.abs(leg.delta) > 0;
      if (hasBrokerGreeks) return { ...leg, greeksSource: 'ANGEL_ONE' };
      const ltp = Number(leg.ltp);
      if (Number.isFinite(ltp) && ltp > 0 && Number.isFinite(refSpot)) {
        const iv = Number.isFinite(leg.iv) && leg.iv > 0 ? leg.iv : solveImpliedVolatility({ marketPrice: ltp, spot: refSpot, strike: row.strike, dteDays, optionType: optType });
        const bs = calcBlackScholesGreeks({ spot: refSpot, strike: row.strike, dteDays, ivPct: iv, optionType: optType });
        return {
          ...leg,
          iv: bs.iv,
          delta: bs.delta,
          gamma: bs.gamma,
          theta: bs.theta,
          vega: bs.vega,
          greeksSource: 'BS_FROM_LIVE_LTP'
        };
      }
      return leg;
    };
    return {
      strike: row.strike,
      isATM: row.strike === data.atmStrike,
      ce: enrichLeg(row.ce, 'CE'),
      pe: enrichLeg(row.pe, 'PE')
    };
  });

  const analytics = calcChainAnalytics(rows, data.atmStrike, refSpot);
  return {
    ok: true,
    isLiveBrokerData: true,
    source: data.source || 'LIVE (Angel One SmartAPI)',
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
 * Build a transparent Black-Scholes Model Option Chain (strictly labelled ESTIMATED — for Demo mode
 * or Paper Greeks planning when Angel One SmartAPI is not connected yet).
 */
export function buildEstimatedOptionChain({ symbol, spot, strikeStep = 50, expiry, vix = 14.5, strikesEachSide = 8, isDemo = false }) {
  const refSpot = Number(spot);
  if (!Number.isFinite(refSpot) || refSpot <= 0) return null;
  const atmStrike = Math.round(refSpot / strikeStep) * strikeStep;
  const expObj = expiry ? { angelExpiry: expiry, shortExpiry: expiry.slice(0, 5) + expiry.slice(-2), dteDays: getDteFromAngelExpiry(expiry) } : getUpcomingExpiries(symbol, 1)[0];
  const baseIV = Math.max(9, Math.min(38, Number(vix) || 14.5));
  const dteDays = expObj.dteDays;

  const rows = [];
  for (let k = -strikesEachSide; k <= strikesEachSide; k++) {
    const strike = atmStrike + k * strikeStep;
    // Volatility smile skew: OTM puts slightly higher IV
    const moneyness = (strike - refSpot) / refSpot;
    const ceIv = Number((baseIV + Math.abs(moneyness) * 35 - (moneyness < 0 ? 0.5 : 0)).toFixed(2));
    const peIv = Number((baseIV + Math.abs(moneyness) * 42 + (moneyness < 0 ? 1.2 : 0)).toFixed(2));
    const ceBS = calcBlackScholesGreeks({ spot: refSpot, strike, dteDays, ivPct: ceIv, optionType: 'CE' });
    const peBS = calcBlackScholesGreeks({ spot: refSpot, strike, dteDays, ivPct: peIv, optionType: 'PE' });

    const spread = (px) => Math.max(0.05, Number((px * 0.0025).toFixed(2)));
    rows.push({
      strike,
      isATM: strike === atmStrike,
      ce: {
        tradingSymbol: `${symbol}${expObj.shortExpiry}${strike}CE`,
        symbolToken: null,
        strike,
        optionType: 'CE',
        ltp: ceBS.price,
        bid: Number(Math.max(0.05, ceBS.price - spread(ceBS.price)).toFixed(2)),
        ask: Number((ceBS.price + spread(ceBS.price)).toFixed(2)),
        oi: null,
        volume: null,
        iv: ceBS.iv,
        delta: ceBS.delta,
        gamma: ceBS.gamma,
        theta: ceBS.theta,
        vega: ceBS.vega,
        greeksSource: 'BLACK_SCHOLES_MODEL'
      },
      pe: {
        tradingSymbol: `${symbol}${expObj.shortExpiry}${strike}PE`,
        symbolToken: null,
        strike,
        optionType: 'PE',
        ltp: peBS.price,
        bid: Number(Math.max(0.05, peBS.price - spread(peBS.price)).toFixed(2)),
        ask: Number((peBS.price + spread(peBS.price)).toFixed(2)),
        oi: null,
        volume: null,
        iv: peBS.iv,
        delta: peBS.delta,
        gamma: peBS.gamma,
        theta: peBS.theta,
        vega: peBS.vega,
        greeksSource: 'BLACK_SCHOLES_MODEL'
      }
    });
  }

  const analytics = calcChainAnalytics(rows, atmStrike, refSpot);
  return {
    ok: true,
    isLiveBrokerData: false,
    source: isDemo ? 'DEMO (Black-Scholes Greeks)' : 'MODEL ESTIMATE (Connect Angel One for Live Chain)',
    symbol,
    expiry: expObj.angelExpiry,
    dteDays,
    spot: refSpot,
    atmStrike,
    rows,
    analytics,
    fetchedAt: Date.now()
  };
}

/**
 * Compute institutional Option Chain analytics: PCR, Max Pain, ATM Straddle, Call/Put OI Walls.
 */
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

  const pcr = totalCallOI > 0 ? Number((totalPutOI / totalCallOI).toFixed(2)) : null;

  // Max Pain calculation (only meaningful when OI is populated)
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
    pcr,
    maxPain,
    maxCallWall,
    maxPutWall,
    atmStraddle,
    atmIV,
    expectedMovePct: (atmStraddle && spot > 0) ? Number(((atmStraddle / spot) * 100).toFixed(2)) : null
  };
}

/**
 * Select the optimal CE or PE strike from an Option Chain strictly on Greeks criteria
 * (Target Delta, Min/Max Delta band, IV Cap, Theta Burn Guard).
 */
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

  if (!candidates.length) {
    return { ok: false, reason: `No tradable ${optType} strikes found in option chain.` };
  }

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

/**
 * Project Spot-calculated Entry, SL, T1, T2, T3 onto the selected Option Strike
 * using 2nd-order Delta-Gamma Taylor expansion:
 *   ΔOption ≈ (Delta × ΔSpot) + (0.5 × Gamma × ΔSpot²)
 * Returns both exact Spot trigger levels AND projected Option Premium levels for accurate risk/lot sizing.
 */
export function projectOptionLevelsFromSpot({ spotEntry, spotSL, spotT1, spotT2, spotT3, optionLeg, lotSize = 65 }) {
  const prem = Number(optionLeg?.ltp);
  const delta = Number(optionLeg?.delta);
  const gamma = Number(optionLeg?.gamma) || 0;
  const theta = Number(optionLeg?.theta) || 0;
  const vega = Number(optionLeg?.vega) || 0;
  const iv = Number(optionLeg?.iv) || 0;

  if (!Number.isFinite(prem) || prem <= 0 || !Number.isFinite(spotEntry)) {
    return null;
  }

  const project = (targetSpot) => {
    const dS = targetSpot - spotEntry;
    const dOpt = (delta * dS) + (0.5 * gamma * dS * dS);
    return Math.max(0.5, Number((prem + dOpt).toFixed(2)));
  };

  let estOptionSL = project(spotSL);
  // Guarantee option SL is strictly below entry premium for option buying
  if (estOptionSL >= prem - 0.5) {
    const fallbackRisk = Math.max(2, Math.abs(spotEntry - spotSL) * Math.max(0.35, Math.abs(delta || 0.5)));
    estOptionSL = Math.max(0.5, Number((prem - fallbackRisk).toFixed(2)));
  }

  const estOptionT1 = Math.max(prem + 1, project(spotT1));
  const estOptionT2 = Math.max(estOptionT1 + 1, project(spotT2));
  const estOptionT3 = Math.max(estOptionT2 + 1, project(spotT3));
  const riskPerUnit = Number((prem - estOptionSL).toFixed(2));
  const estRiskPerLot = Number((riskPerUnit * lotSize).toFixed(2));

  return {
    contractSymbol: optionLeg.tradingSymbol,
    symbolToken: optionLeg.symbolToken || null,
    strike: optionLeg.strike,
    optionType: optionLeg.optionType,
    premium: prem,
    sl: estOptionSL,
    t1: estOptionT1,
    t2: estOptionT2,
    t3: estOptionT3,
    lotSize,
    riskPerUnit,
    estRiskPerLot,
    greeks: { delta, gamma, theta, vega, iv, source: optionLeg.greeksSource || 'MODEL' },
    spotTracking: {
      spotEntry,
      initialSpotSL: spotSL,
      currentSpotSL: spotSL,
      spotTargets: { t1: spotT1, t2: spotT2, t3: spotT3 }
    }
  };
}
