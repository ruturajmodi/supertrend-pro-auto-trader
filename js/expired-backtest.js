// js/expired-backtest.js — Lazy-Loaded Real Expired Option Historical Backtester (v4.6.0)
// Connects to Upstox V2 Expired Instruments API via Cloudflare Worker:
//   - GET /api/upstox/expired/expiries
//   - GET /api/upstox/expired/contracts
//   - GET /api/upstox/expired/candles
// Zero initial boot cost — dynamically imported ONLY inside the Backtester page!

import {
  evaluateSupertrendStrategy,
  evaluateORB930Strategy,
  evaluateVwapPriceActionStrategy,
  evaluateHeroZeroExpirySignal
} from './strategy-supertrend.js';
import { estimateTransactionCosts } from './quantity-risk.js';

export async function fetchExpiredExpiries({ workerUrl, instrumentKey, apiSecret = '' }) {
  const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
  const url = `${workerUrl.replace(/\/+$/, '')}/api/upstox/expired/expiries?instrument_key=${encodeURIComponent(instrumentKey)}`;
  const res = await fetch(url, { headers, cache: 'no-store' });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.ok) throw new Error(d.error || `Expired Expiries HTTP ${res.status}`);
  return d.expiries || [];
}

export async function fetchExpiredContracts({ workerUrl, instrumentKey, expiryDate, apiSecret = '' }) {
  const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
  const url = `${workerUrl.replace(/\/+$/, '')}/api/upstox/expired/contracts?instrument_key=${encodeURIComponent(instrumentKey)}&expiry_date=${encodeURIComponent(expiryDate)}`;
  const res = await fetch(url, { headers, cache: 'no-store' });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.ok) throw new Error(d.error || `Expired Contracts HTTP ${res.status}`);
  return d.contracts || [];
}

export async function fetchExpiredOptionCandles({ workerUrl, expiredKey, interval = '5minute', toDate, fromDate, apiSecret = '' }) {
  const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
  const url = `${workerUrl.replace(/\/+$/, '')}/api/upstox/expired/candles?expired_key=${encodeURIComponent(expiredKey)}&interval=${encodeURIComponent(interval)}&to=${encodeURIComponent(toDate)}&from=${encodeURIComponent(fromDate)}`;
  const res = await fetch(url, { headers, cache: 'no-store' });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.ok) throw new Error(d.error || `Expired Candles HTTP ${res.status}`);
  return d.bars || [];
}

/**
 * Align real historical Spot 5m signals with ACTUAL expired ATM CE/PE option OHLC candles!
 * Computes exact option-traded entry, T1/T2/T3/SL/EOD exits, brokerage+STT+exchange txn charges, and Net ₹.
 */
export async function runRealExpiredOptionBacktest({
  workerUrl,
  apiSecret = '',
  instrument,
  expiryDate,
  strategyId = 'SUPERTREND_PRO_V2',
  exitRule = 'PARTIAL_T1_TRAIL',
  lots = 1,
  riskCfg = {},
  strategyCfg = {},
  onProgress = null
}) {
  const report = (msg) => { if (typeof onProgress === 'function') onProgress(msg); };
  const cleanUrl = String(workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl || !instrument?.upstoxKey || !expiryDate) {
    throw new Error('Missing Worker URL, instrument, or expiry date.');
  }

  // 1. Fetch 12-day Spot window ending on `expiryDate` (gives indicator warmup + expiry week!)
  report(`Fetching ${instrument.symbol} Spot 5m candles up to ${expiryDate}…`);
  const toMs = Date.parse(`${expiryDate}T00:00:00Z`);
  const fromDate = new Date(toMs - 14 * 86400000).toISOString().slice(0, 10);
  const hdrs = apiSecret ? { 'X-API-Key': apiSecret } : {};
  const spotRes = await fetch(
    `${cleanUrl}/api/upstox/candles?instrument_key=${encodeURIComponent(instrument.upstoxKey)}&interval=5m&from=${fromDate}&to=${expiryDate}`,
    { headers: hdrs, cache: 'no-store' }
  );
  const spotData = await spotRes.json().catch(() => ({}));
  if (!spotRes.ok || !spotData.ok || !spotData.bars?.length) {
    throw new Error(spotData.error || 'Could not load historical Spot 5m candles for selected expiry.');
  }
  const spotBars = spotData.bars;

  // 2. Fetch expired option contracts for `expiryDate`
  report(`Loading expired ${instrument.symbol} option contracts for ${expiryDate}…`);
  const contracts = await fetchExpiredContracts({ workerUrl: cleanUrl, instrumentKey: instrument.upstoxKey, expiryDate, apiSecret });
  if (!contracts.length) {
    throw new Error(`No expired option contracts returned for ${instrument.symbol} (${expiryDate}). Requires Upstox Plus plan.`);
  }

  // 3. Evaluate selected strategy on Spot 5m bars
  report(`Evaluating ${strategyId} signals on real Spot candles…`);
  let allSignals = [];
  if (strategyId === 'ORB_930_935') {
    allSignals = evaluateORB930Strategy(instrument, spotBars, strategyCfg)?.signals || [];
  } else if (strategyId === 'VWAP_PRICE_ACTION') {
    allSignals = evaluateVwapPriceActionStrategy(instrument, spotBars, strategyCfg)?.signals || [];
  } else if (strategyId === 'HERO_ZERO_EXPIRY') {
    const expDayBars = spotBars.filter((b) => (b.date || new Date(b.time + 19800000).toISOString().slice(0, 10)) === expiryDate);
    for (let k = 22; k < expDayBars.length; k++) {
      const hz = evaluateHeroZeroExpirySignal({ instrument, bars5m: expDayBars.slice(0, k + 1), isExpiryToday: true, minVolRatio: 1.2 });
      if (hz?.signal && !allSignals.some((x) => x.id === hz.signal.id)) allSignals.push(hz.signal);
    }
  } else {
    allSignals = evaluateSupertrendStrategy(instrument, spotBars, null, strategyCfg)?.signals || [];
  }

  // Restrict trades to last 5 trading days of that expiry contract (most liquid option window!)
  const daysSet = Array.from(new Set(spotBars.map((b) => b.date || new Date(b.time + 19800000).toISOString().slice(0, 10)))).sort();
  const activeDays = new Set(daysSet.slice(-5));
  const targetSignals = allSignals.filter((s) => activeDays.has(new Date(s.timestamp + 19800000).toISOString().slice(0, 10)));
  if (!targetSignals.length) {
    return {
      ok: true, symbol: instrument.symbol, expiryDate, strategyId, exitRule,
      trades: [], summary: { total: 0, wins: 0, losses: 0, winPct: 0, grossINR: 0, chargesINR: 0, netINR: 0, profitFactor: 0, maxDrawdownINR: 0 }
    };
  }

  // 4. Match each signal to its real ATM expired contract & cache expired option 5m candles per contract!
  const optCandleCache = new Map();
  const step = instrument.strikeStep || 50;
  const optFromDate = daysSet[Math.max(0, daysSet.length - 6)] || fromDate;
  const exchange = instrument.symbol === 'SENSEX' ? 'BSE' : 'NSE';
  const results = [];
  let fetchedContractsCount = 0;

  for (const sig of targetSignals.slice(-18)) {
    const isLong = sig.direction === 'LONG';
    const optType = isLong ? 'CE' : 'PE';
    const wantStrike = Math.round(sig.entry / step) * step;
    // Find exact or nearest strike matching optionType
    const matching = contracts
      .filter((c) => String(c.instrument_type || c.optionType || '').toUpperCase() === optType)
      .sort((a, b) => Math.abs((Number(a.strike_price ?? a.strike) || 0) - wantStrike) - Math.abs((Number(b.strike_price ?? b.strike) || 0) - wantStrike));
    const contract = matching[0];
    if (!contract?.instrument_key) continue;

    let optBars = optCandleCache.get(contract.instrument_key);
    if (!optBars) {
      fetchedContractsCount++;
      report(`Fetching real option candles (${fetchedContractsCount}) — ${contract.trading_symbol || `${wantStrike} ${optType}`}…`);
      // Upstox V2 Expired Candles supports `1minute` & `30minute` reliably; try `1minute` & resample to 5m!
      try {
        const raw1m = await fetchExpiredOptionCandles({
          workerUrl: cleanUrl, expiredKey: contract.instrument_key, interval: '1minute',
          toDate: expiryDate, fromDate: optFromDate, apiSecret
        });
        optBars = raw1m;
      } catch (_) {
        optBars = [];
      }
      optCandleCache.set(contract.instrument_key, optBars);
    }
    if (!optBars.length) continue;

    // Build fast minute lookup map on real expired option candles
    const optByMin = new Map();
    for (const ob of optBars) optByMin.set(Math.floor(ob.time / 60000), ob);
    const findOptBarAt = (tsMs) => {
      const m0 = Math.floor(tsMs / 60000);
      for (let off = 0; off <= 5; off++) {
        if (optByMin.has(m0 + off)) return optByMin.get(m0 + off);
        if (off > 0 && optByMin.has(m0 - off)) return optByMin.get(m0 - off);
      }
      return null;
    };

    const sigIdx = spotBars.findIndex((b) => b.time >= sig.timestamp);
    if (sigIdx < 0 || sigIdx + 1 >= spotBars.length) continue;
    const entrySpotBar = spotBars[sigIdx + 1];
    const entryOptBar = findOptBarAt(entrySpotBar.time);
    if (!entryOptBar || !Number.isFinite(entryOptBar.open) || entryOptBar.open <= 0) continue;

    const optEntry = Number(entryOptBar.open.toFixed(2));
    const lotSize = Number(contract.lot_size) || instrument.lotSize || 65;
    const qty = Math.max(1, Math.floor(Number(lots) || 1)) * lotSize;
    const sigDay = new Date(entrySpotBar.time + 19800000).toISOString().slice(0, 10);

    let curSpotSL = sig.sl, hitT1 = false, hitT2 = false;
    let partialGross = 0, remQty = qty;
    let exitSpotBar = entrySpotBar, exitOptPx = optEntry, exitReason = 'EOD';

    for (let j = sigIdx + 1; j < spotBars.length; j++) {
      const sb = spotBars[j];
      const dKey = new Date(sb.time + 19800000).toISOString().slice(0, 10);
      const mins = new Date(sb.time + 19800000).getUTCHours() * 60 + new Date(sb.time + 19800000).getUTCMinutes();
      const ob = findOptBarAt(sb.time);
      const curOptPx = ob ? ob.close : exitOptPx;

      if (dKey !== sigDay) { exitReason = 'EOD'; break; }
      exitSpotBar = sb;
      exitOptPx = curOptPx;

      // Conservative SL check first
      if (isLong ? sb.low <= curSpotSL : sb.high >= curSpotSL) {
        exitOptPx = ob ? (hitT1 ? ob.close : ob.low) : curOptPx;
        exitReason = hitT2 ? 'TRAIL_T1_SL' : hitT1 ? 'TRAIL_BE_SL' : 'SL_HIT';
        break;
      }
      // T3 exit
      if (isLong ? sb.high >= sig.t3 : sb.low <= sig.t3) {
        exitOptPx = ob ? ob.high : curOptPx;
        exitReason = 'T3_TARGET';
        break;
      }
      // T2 trail
      if ((isLong ? sb.high >= sig.t2 : sb.low <= sig.t2) && !hitT2) {
        hitT1 = true; hitT2 = true;
        curSpotSL = isLong ? Math.max(curSpotSL, sig.t1) : Math.min(curSpotSL, sig.t1);
      }
      // T1 hit -> apply selected exitRule
      if ((isLong ? sb.high >= sig.t1 : sb.low <= sig.t1) && !hitT1) {
        hitT1 = true;
        const t1OptPx = ob ? ob.high : curOptPx;
        if (exitRule === 'BOOK_T1') {
          exitOptPx = t1OptPx;
          exitReason = 'BOOKED_T1';
          break;
        }
        if (exitRule === 'PARTIAL_T1_TRAIL' && Math.round(remQty / lotSize) >= 2) {
          const halfQty = Math.floor(Math.round(remQty / lotSize) / 2) * lotSize;
          partialGross += (t1OptPx - optEntry) * halfQty;
          remQty -= halfQty;
        }
        curSpotSL = isLong ? Math.max(curSpotSL, sig.entry) : Math.min(curSpotSL, sig.entry);
      }
      if (mins >= 915) {
        exitReason = hitT1 ? 'EOD_IN_PROFIT' : 'EOD_1515';
        break;
      }
    }

    const finalGross = Number((partialGross + (exitOptPx - optEntry) * remQty).toFixed(2));
    const charges = estimateTransactionCosts(optEntry, exitOptPx, qty, riskCfg, exchange);
    const netINR = Number((finalGross - charges).toFixed(2));
    results.push({
      entryTime: entrySpotBar.time,
      exitTime: exitSpotBar.time,
      direction: sig.direction,
      contract: contract.trading_symbol || `${wantStrike}${optType}`,
      qty,
      optEntry,
      optExit: Number(exitOptPx.toFixed(2)),
      optPts: Number((exitOptPx - optEntry).toFixed(2)),
      reason: exitReason,
      grossINR: finalGross,
      chargesINR: charges,
      netINR
    });
  }

  let wins = 0, losses = 0, winSum = 0, lossSum = 0, grossSum = 0, chgSum = 0, netSum = 0, eq = 0, peak = 0, maxDd = 0;
  for (const r of results) {
    grossSum += r.grossINR; chgSum += r.chargesINR; netSum += r.netINR;
    eq += r.netINR; if (eq > peak) peak = eq; if (peak - eq > maxDd) maxDd = peak - eq;
    if (r.netINR > 0) { wins++; winSum += r.netINR; }
    else if (r.netINR < 0) { losses++; lossSum += Math.abs(r.netINR); }
  }
  return {
    ok: true,
    symbol: instrument.symbol,
    expiryDate,
    strategyId,
    exitRule,
    trades: results,
    summary: {
      total: results.length,
      wins,
      losses,
      winPct: results.length ? Number(((wins / results.length) * 100).toFixed(1)) : 0,
      grossINR: Number(grossSum.toFixed(2)),
      chargesINR: Number(chgSum.toFixed(2)),
      netINR: Number(netSum.toFixed(2)),
      profitFactor: lossSum > 0 ? Number((winSum / lossSum).toFixed(2)) : (winSum > 0 ? 99.9 : 0),
      maxDrawdownINR: Number(maxDd.toFixed(2))
    }
  };
}
