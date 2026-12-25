// js/spread-engine.js — v3.0.0
// Institutional Option Spread Strategy Engine & Single+Spread Co-Execution Router

export const DEFAULT_SPREAD_CONFIG = Object.freeze({
  singleOptEnabled: true,
  spreadEnabled: true,
  coExecMode: 'SMART_AUTO',         // 'SMART_AUTO' | 'PARALLEL' | 'PER_INDEX'
  spreadPreference: 'AUTO_BEST',    // 'AUTO_BEST' | 'CREDIT_ONLY' | 'DEBIT_ONLY' | 'IRON_CONDOR_ONLY'
  legPickMode: 'DELTA',             // 'DELTA' | 'FIXED_WIDTH'
  creditShortDelta: 0.40,
  creditHedgeDelta: 0.15,
  debitLongDelta: 0.55,
  debitShortDelta: 0.25,
  ironCondorShortDelta: 0.22,
  ironCondorHedgeDelta: 0.08,
  fixedWidthBySymbol: { NIFTY: 150, SENSEX: 400, BANKNIFTY: 400, FINNIFTY: 150, MIDCPNIFTY: 100 },
  ironCondorEnabled: true,
  ironCondorLiveAllowed: false,
  creditTargetPct: 60,
  creditStopLossMult: 1.5,
  debitTargetPct: 75,
  parallelSingleRiskPct: 40,
  parallelSpreadRiskPct: 60,
  ivCreditThreshold: 16.5,
  adxStrongThreshold: 26,
  adxSidewaysMax: 18,
  perIndexMode: { NIFTY: 'SPREAD', SENSEX: 'SINGLE_OPT', BANKNIFTY: 'SPREAD', FINNIFTY: 'SPREAD', MIDCPNIFTY: 'SINGLE_OPT' }
});

export const SPREAD_PRESETS = Object.freeze([
  { id: 'BULL_PUT_CREDIT',  name: 'Bull Put Spread',  kind: 'CREDIT', bias: 'BULLISH',  desc: 'Sell ATM/OTM PE + Buy lower PE hedge · Earns on up/flat move + Theta' },
  { id: 'BEAR_CALL_CREDIT', name: 'Bear Call Spread', kind: 'CREDIT', bias: 'BEARISH',  desc: 'Sell ATM/OTM CE + Buy higher CE hedge · Earns on down/flat move + Theta' },
  { id: 'BULL_CALL_DEBIT',  name: 'Bull Call Spread', kind: 'DEBIT',  bias: 'BULLISH',  desc: 'Buy ATM CE + Sell OTM CE · Cuts cost & Theta decay ~40%' },
  { id: 'BEAR_PUT_DEBIT',   name: 'Bear Put Spread',  kind: 'DEBIT',  bias: 'BEARISH',  desc: 'Buy ATM PE + Sell OTM PE · Defined-risk bearish trend play' },
  { id: 'IRON_CONDOR',      name: 'Iron Condor',      kind: 'CREDIT', bias: 'NEUTRAL',  desc: 'Bull Put + Bear Call · Earns Theta inside sideways S/R range' },
  { id: 'IRON_FLY',         name: 'Iron Fly',         kind: 'CREDIT', bias: 'NEUTRAL',  desc: 'Sell ATM Straddle + Buy OTM Wings · High credit pinned range' },
  { id: 'STRADDLE',         name: 'Long Straddle',    kind: 'DEBIT',  bias: 'VOLATILE', desc: 'Buy ATM CE + Buy ATM PE · Big breakout volatility play' },
  { id: 'STRANGLE',         name: 'Long Strangle',    kind: 'DEBIT',  bias: 'VOLATILE', desc: 'Buy OTM CE + Buy OTM PE · Cheaper directional breakout play' }
]);

function pickLegByTargetDelta(rows, optType, targetAbsDelta, excludeStrikes = new Set()) {
  const key = optType === 'PE' ? 'pe' : 'ce';
  let best = null, bestDiff = Infinity;
  for (const r of rows) {
    if (excludeStrikes.has(r.strike)) continue;
    const leg = r[key];
    if (!leg || !Number.isFinite(leg.ltp) || leg.ltp <= 0.5) continue;
    const diff = Math.abs(Math.abs(Number(leg.delta) || 0) - targetAbsDelta);
    if (diff < bestDiff) { bestDiff = diff; best = { row: r, leg }; }
  }
  return best;
}

function pickLegNearStrike(rows, optType, targetStrike) {
  const key = optType === 'PE' ? 'pe' : 'ce';
  let best = null, bestDist = Infinity;
  for (const r of rows) {
    const leg = r[key];
    if (!leg || !Number.isFinite(leg.ltp) || leg.ltp <= 0.5) continue;
    const d = Math.abs(r.strike - targetStrike);
    if (d < bestDist) { bestDist = d; best = { row: r, leg }; }
  }
  return best;
}

export function calcSpreadExpiryPayoffAtSpot(legs, spotPrice, quantity = 1) {
  let total = 0;
  for (const l of legs) {
    const intrinsic = l.optionType === 'CE' ? Math.max(0, spotPrice - l.strike) : Math.max(0, l.strike - spotPrice);
    const px = Number(l.entryPrice ?? l.ltp) || 0;
    total += (l.side === 'BUY' ? (intrinsic - px) : (px - intrinsic)) * quantity;
  }
  return Number(total.toFixed(2));
}

export function buildSpreadFromChain({ chain, instrument, presetType = 'BULL_PUT_CREDIT', spreadCfg = {}, signal = null, cleanLevels = null }) {
  const cfg = { ...DEFAULT_SPREAD_CONFIG, ...spreadCfg };
  if (!chain || !Array.isArray(chain.rows) || chain.rows.length < 5) {
    return { ok: false, reason: 'Option chain has insufficient strikes to construct spread.' };
  }
  const rows = chain.rows;
  const spot = Number(chain.spot) || rows[Math.floor(rows.length / 2)].strike;
  const lotSize = instrument?.lotSize || 65;
  const step = instrument?.strikeStep || 50;
  const widthPts = cfg.fixedWidthBySymbol?.[instrument?.symbol] || (step * 3);
  const useFixed = cfg.legPickMode === 'FIXED_WIDTH';

  let rawLegs = [], spreadKind = 'CREDIT', bias = 'BULLISH';

  if (presetType === 'BULL_PUT_CREDIT') {
    spreadKind = 'CREDIT'; bias = 'BULLISH';
    const shortPick = pickLegByTargetDelta(rows, 'PE', cfg.creditShortDelta);
    if (!shortPick) return { ok: false, reason: 'No tradable short PE strike found.' };
    const cand = useFixed
      ? pickLegNearStrike(rows, 'PE', shortPick.row.strike - widthPts)
      : pickLegByTargetDelta(rows, 'PE', cfg.creditHedgeDelta, new Set([shortPick.row.strike]));
    const hedgePick = (cand && cand.row.strike < shortPick.row.strike) ? cand : pickLegNearStrike(rows, 'PE', shortPick.row.strike - widthPts);
    if (!hedgePick || hedgePick.row.strike >= shortPick.row.strike) return { ok: false, reason: 'Could not find lower PE protective hedge.' };
    rawLegs = [{ side: 'BUY', optionType: 'PE', leg: hedgePick.leg, role: 'HEDGE' }, { side: 'SELL', optionType: 'PE', leg: shortPick.leg, role: 'SHORT_INCOME' }];
  } else if (presetType === 'BEAR_CALL_CREDIT') {
    spreadKind = 'CREDIT'; bias = 'BEARISH';
    const shortPick = pickLegByTargetDelta(rows, 'CE', cfg.creditShortDelta);
    if (!shortPick) return { ok: false, reason: 'No tradable short CE strike found.' };
    const cand = useFixed
      ? pickLegNearStrike(rows, 'CE', shortPick.row.strike + widthPts)
      : pickLegByTargetDelta(rows, 'CE', cfg.creditHedgeDelta, new Set([shortPick.row.strike]));
    const hedgePick = (cand && cand.row.strike > shortPick.row.strike) ? cand : pickLegNearStrike(rows, 'CE', shortPick.row.strike + widthPts);
    if (!hedgePick || hedgePick.row.strike <= shortPick.row.strike) return { ok: false, reason: 'Could not find higher CE protective hedge.' };
    rawLegs = [{ side: 'BUY', optionType: 'CE', leg: hedgePick.leg, role: 'HEDGE' }, { side: 'SELL', optionType: 'CE', leg: shortPick.leg, role: 'SHORT_INCOME' }];
  } else if (presetType === 'BULL_CALL_DEBIT') {
    spreadKind = 'DEBIT'; bias = 'BULLISH';
    const longPick = pickLegByTargetDelta(rows, 'CE', cfg.debitLongDelta);
    if (!longPick) return { ok: false, reason: 'No tradable long CE strike found.' };
    const cand = useFixed
      ? pickLegNearStrike(rows, 'CE', longPick.row.strike + widthPts)
      : pickLegByTargetDelta(rows, 'CE', cfg.debitShortDelta, new Set([longPick.row.strike]));
    const shortPick = (cand && cand.row.strike > longPick.row.strike) ? cand : pickLegNearStrike(rows, 'CE', longPick.row.strike + widthPts);
    if (!shortPick || shortPick.row.strike <= longPick.row.strike) return { ok: false, reason: 'Could not find higher CE short cap leg.' };
    rawLegs = [{ side: 'BUY', optionType: 'CE', leg: longPick.leg, role: 'MAIN_BUY' }, { side: 'SELL', optionType: 'CE', leg: shortPick.leg, role: 'CAP_SELL' }];
  } else if (presetType === 'BEAR_PUT_DEBIT') {
    spreadKind = 'DEBIT'; bias = 'BEARISH';
    const longPick = pickLegByTargetDelta(rows, 'PE', cfg.debitLongDelta);
    if (!longPick) return { ok: false, reason: 'No tradable long PE strike found.' };
    const cand = useFixed
      ? pickLegNearStrike(rows, 'PE', longPick.row.strike - widthPts)
      : pickLegByTargetDelta(rows, 'PE', cfg.debitShortDelta, new Set([longPick.row.strike]));
    const shortPick = (cand && cand.row.strike < longPick.row.strike) ? cand : pickLegNearStrike(rows, 'PE', longPick.row.strike - widthPts);
    if (!shortPick || shortPick.row.strike >= longPick.row.strike) return { ok: false, reason: 'Could not find lower PE short cap leg.' };
    rawLegs = [{ side: 'BUY', optionType: 'PE', leg: longPick.leg, role: 'MAIN_BUY' }, { side: 'SELL', optionType: 'PE', leg: shortPick.leg, role: 'CAP_SELL' }];
  } else if (presetType === 'IRON_CONDOR') {
    spreadKind = 'CREDIT'; bias = 'NEUTRAL';
    const s1 = cleanLevels?.supports?.[0]?.price;
    const r1 = cleanLevels?.resistances?.[0]?.price;
    const shortPE = (Number.isFinite(s1) && s1 < spot - step) ? pickLegNearStrike(rows, 'PE', Math.floor(s1 / step) * step) : pickLegByTargetDelta(rows, 'PE', cfg.ironCondorShortDelta);
    const shortCE = (Number.isFinite(r1) && r1 > spot + step) ? pickLegNearStrike(rows, 'CE', Math.ceil(r1 / step) * step) : pickLegByTargetDelta(rows, 'CE', cfg.ironCondorShortDelta);
    if (!shortPE || !shortCE || shortPE.row.strike >= shortCE.row.strike) return { ok: false, reason: 'Cannot form valid Iron Condor wings around current Spot.' };
    const wingW = Math.max(step * 2, widthPts);
    const buyPE = pickLegNearStrike(rows, 'PE', shortPE.row.strike - wingW);
    const buyCE = pickLegNearStrike(rows, 'CE', shortCE.row.strike + wingW);
    if (!buyPE || !buyCE || buyPE.row.strike >= shortPE.row.strike || buyCE.row.strike <= shortCE.row.strike) return { ok: false, reason: 'Insufficient outer wing strikes for Iron Condor hedges.' };
    rawLegs = [
      { side: 'BUY',  optionType: 'PE', leg: buyPE.leg, role: 'PUT_HEDGE' },
      { side: 'BUY',  optionType: 'CE', leg: buyCE.leg, role: 'CALL_HEDGE' },
      { side: 'SELL', optionType: 'PE', leg: shortPE.leg, role: 'PUT_INCOME' },
      { side: 'SELL', optionType: 'CE', leg: shortCE.leg, role: 'CALL_INCOME' }
    ];
  } else if (presetType === 'IRON_FLY') {
    spreadKind = 'CREDIT'; bias = 'NEUTRAL';
    const atm = chain.atmStrike || Math.round(spot / step) * step;
    const sPE = pickLegNearStrike(rows, 'PE', atm), sCE = pickLegNearStrike(rows, 'CE', atm);
    const wingW = Math.max(step * 3, widthPts);
    const bPE = pickLegNearStrike(rows, 'PE', atm - wingW), bCE = pickLegNearStrike(rows, 'CE', atm + wingW);
    if (!sPE || !sCE || !bPE || !bCE) return { ok: false, reason: 'Unable to construct Iron Fly at ATM.' };
    rawLegs = [
      { side: 'BUY',  optionType: 'PE', leg: bPE.leg, role: 'PUT_HEDGE' },
      { side: 'BUY',  optionType: 'CE', leg: bCE.leg, role: 'CALL_HEDGE' },
      { side: 'SELL', optionType: 'PE', leg: sPE.leg, role: 'ATM_SHORT_PE' },
      { side: 'SELL', optionType: 'CE', leg: sCE.leg, role: 'ATM_SHORT_CE' }
    ];
  } else if (presetType === 'STRADDLE') {
    spreadKind = 'DEBIT'; bias = 'VOLATILE';
    const atm = chain.atmStrike || Math.round(spot / step) * step;
    const bCE = pickLegNearStrike(rows, 'CE', atm), bPE = pickLegNearStrike(rows, 'PE', atm);
    if (!bCE || !bPE) return { ok: false, reason: 'ATM Straddle legs unavailable.' };
    rawLegs = [{ side: 'BUY', optionType: 'CE', leg: bCE.leg, role: 'STRADDLE_CE' }, { side: 'BUY', optionType: 'PE', leg: bPE.leg, role: 'STRADDLE_PE' }];
  } else if (presetType === 'STRANGLE') {
    spreadKind = 'DEBIT'; bias = 'VOLATILE';
    const bCE = pickLegByTargetDelta(rows, 'CE', 0.30), bPE = pickLegByTargetDelta(rows, 'PE', 0.30);
    if (!bCE || !bPE) return { ok: false, reason: 'OTM Strangle legs unavailable.' };
    rawLegs = [{ side: 'BUY', optionType: 'CE', leg: bCE.leg, role: 'STRANGLE_CE' }, { side: 'BUY', optionType: 'PE', leg: bPE.leg, role: 'STRANGLE_PE' }];
  } else {
    return { ok: false, reason: `Unknown spread preset: ${presetType}` };
  }

  rawLegs.sort((a, b) => (a.side === 'BUY' ? 0 : 1) - (b.side === 'BUY' ? 0 : 1));
  const legs = rawLegs.map((r, idx) => ({
    legIndex: idx + 1, side: r.side, optionType: r.optionType, role: r.role,
    strike: r.leg.strike, tradingSymbol: r.leg.tradingSymbol, symbolToken: r.leg.symbolToken || null,
    entryPrice: Number(r.leg.ltp), lastLtp: Number(r.leg.ltp),
    delta: Number(r.leg.delta) || 0, gamma: Number(r.leg.gamma) || 0, theta: Number(r.leg.theta) || 0, vega: Number(r.leg.vega) || 0, iv: Number(r.leg.iv) || 0
  }));

  const netCashPerUnit = Number(legs.reduce((s, l) => s + (l.side === 'SELL' ? l.entryPrice : -l.entryPrice), 0).toFixed(2));
  const isCredit = netCashPerUnit > 0;
  const strikes = legs.map((l) => l.strike);
  const minK = Math.min(...strikes), maxK = Math.max(...strikes);
  const span = Math.max(step * 6, (maxK - minK) * 1.8);
  const loS = Math.max(step, minK - span), hiS = maxK + span;
  const sampleStep = Math.max(5, Math.round(step / 5));

  let maxProfitPerUnit = -Infinity, maxLossPerUnit = Infinity;
  const breakevens = [];
  let prevP = null, prevS = null;
  for (let s = loS; s <= hiS; s += sampleStep) {
    const p = calcSpreadExpiryPayoffAtSpot(legs, s, 1);
    if (p > maxProfitPerUnit) maxProfitPerUnit = p;
    if (p < maxLossPerUnit) maxLossPerUnit = p;
    if (prevP !== null && ((prevP < 0 && p >= 0) || (prevP > 0 && p <= 0))) {
      const frac = Math.abs(prevP) / Math.max(1e-6, Math.abs(p - prevP));
      breakevens.push(Number((prevS + frac * sampleStep).toFixed(1)));
    }
    prevP = p; prevS = s;
  }

  const hasShortLeg = legs.some((l) => l.side === 'SELL');
  const maxProfitPerLot = Number((Math.max(0, maxProfitPerUnit) * lotSize).toFixed(2));
  const maxLossPerLot = Number((Math.max(1, Math.abs(Math.min(0, maxLossPerUnit))) * lotSize).toFixed(2));
  const riskReward = maxLossPerLot > 0 ? Number((maxProfitPerLot / maxLossPerLot).toFixed(2)) : 0;

  const netDelta = Number(legs.reduce((s, l) => s + (l.side === 'BUY' ? 1 : -1) * l.delta, 0).toFixed(4));
  const netGamma = Number(legs.reduce((s, l) => s + (l.side === 'BUY' ? 1 : -1) * l.gamma, 0).toFixed(6));
  const netTheta = Number(legs.reduce((s, l) => s + (l.side === 'BUY' ? 1 : -1) * l.theta, 0).toFixed(2));
  const netVega  = Number(legs.reduce((s, l) => s + (l.side === 'BUY' ? 1 : -1) * l.vega, 0).toFixed(2));
  const netThetaPerLotINR = Number((netTheta * lotSize).toFixed(2));

  const isExpiryDay = (Number(chain.dteDays) || 3) <= 1.05;
  const expiryExtraMargin = (hasShortLeg && isExpiryDay) ? (spot * lotSize * 0.02) : 0;
  let estHedgedMarginPerLot = !hasShortLeg
    ? Math.abs(netCashPerUnit) * lotSize
    : Math.max(maxLossPerLot * 1.35, spot * lotSize * 0.018) + expiryExtraMargin;
  estHedgedMarginPerLot = Number(estHedgedMarginPerLot.toFixed(0));

  const returnOnMarginPct = estHedgedMarginPerLot > 0 ? Number(((maxProfitPerLot / estHedgedMarginPerLot) * 100).toFixed(1)) : 0;
  const presetMeta = SPREAD_PRESETS.find((p) => p.id === presetType) || { name: presetType };
  const strikeSummary = legs.length === 2 ? `${legs[1].strike}/${legs[0].strike}${legs[0].optionType}` : `${legs[2].strike}PE/${legs[3].strike}CE`;
  const displaySymbol = `${instrument.symbol} ${presetMeta.name.replace(' Spread', '').toUpperCase()} ${strikeSummary}`;

  const isBull = bias === 'BULLISH';
  const atrFallback = Math.max(step, Number((spot * 0.003).toFixed(2)));
  let spotTracking = null;
  if (bias === 'BULLISH' || bias === 'BEARISH') {
    const sE = Number(signal?.entry || spot);
    const sSL = Number(signal?.sl ?? (isBull ? sE - atrFallback : sE + atrFallback));
    const sT1 = Number(signal?.t1 ?? (isBull ? sE + atrFallback : sE - atrFallback));
    const sT2 = Number(signal?.t2 ?? (isBull ? sE + atrFallback * 2 : sE - atrFallback * 2));
    const sT3 = Number(signal?.t3 ?? (isBull ? sE + atrFallback * 3 : sE - atrFallback * 3));
    spotTracking = { spotEntry: sE, initialSpotSL: sSL, currentSpotSL: sSL, spotTargets: { t1: sT1, t2: sT2, t3: sT3 }, lastSpot: spot };
  } else if (presetType === 'IRON_CONDOR' || presetType === 'IRON_FLY') {
    const shortPEStrike = legs.find((l) => l.side === 'SELL' && l.optionType === 'PE')?.strike || (spot - step * 3);
    const shortCEStrike = legs.find((l) => l.side === 'SELL' && l.optionType === 'CE')?.strike || (spot + step * 3);
    spotTracking = { spotEntry: spot, rangeLowerSL: shortPEStrike, rangeUpperSL: shortCEStrike, initialSpotSL: shortPEStrike, currentSpotSL: shortPEStrike, spotTargets: { t1: spot, t2: spot, t3: spot }, lastSpot: spot };
  }

  const benefitScore = Number(((returnOnMarginPct * 1.4) + (riskReward * 18) + (netThetaPerLotINR > 0 ? Math.min(25, netThetaPerLotINR / 100) : Math.max(-15, netThetaPerLotINR / 150)) + (isCredit ? 8 : 4)).toFixed(2));

  return {
    ok: true, structureType: 'SPREAD', presetType, name: presetMeta.name, spreadKind, bias, isCredit,
    symbol: instrument.symbol, displaySymbol, expiry: chain.expiry, dteDays: chain.dteDays, isLiveBrokerData: chain.isLiveBrokerData,
    lotSize, spot, legs, netCashPerUnit, netCashPerLot: Number((netCashPerUnit * lotSize).toFixed(2)),
    maxProfitPerUnit: Number(Math.max(0, maxProfitPerUnit).toFixed(2)),
    maxLossPerUnit: Number(Math.max(0.5, Math.abs(Math.min(0, maxLossPerUnit))).toFixed(2)),
    maxProfitPerLot, maxLossPerLot, riskReward, breakevens,
    netGreeks: { delta: netDelta, gamma: netGamma, theta: netTheta, thetaPerDayINR: netThetaPerLotINR, vega: netVega },
    estHedgedMarginPerLot, returnOnMarginPct, isExpiryDay,
    expiryDayMarginNote: (hasShortLeg && isExpiryDay) ? 'Expiry day: SEBI +2% short option exposure margin included.' : null,
    spotTracking,
    exitRules: { creditTargetPct: cfg.creditTargetPct ?? 60, creditStopLossMult: cfg.creditStopLossMult ?? 1.5, debitTargetPct: cfg.debitTargetPct ?? 75 },
    benefitScore
  };
}

export function selectBestBenefitExecutionPlan({ chain, instrument, signal = null, regime = {}, cleanLevels = null, spreadCfg = {}, isLiveMode = false }) {
  const cfg = { ...DEFAULT_SPREAD_CONFIG, ...spreadCfg };
  const singleOn = Boolean(cfg.singleOptEnabled);
  const spreadOn = Boolean(cfg.spreadEnabled);
  if (!singleOn && !spreadOn) return { ok: false, reason: 'Both Single Option Engine and Spread Strategy Engine are turned OFF.' };

  const atmIV = Number(regime.atmIV ?? chain?.analytics?.atmIV ?? 14.5);
  const adx = Number(regime.adx ?? 22);
  const dteDays = Number(regime.dteDays ?? chain?.dteDays ?? 3);

  const pickBestDirectionalSpread = (dir) => {
    const creditPreset = dir === 'LONG' ? 'BULL_PUT_CREDIT' : 'BEAR_CALL_CREDIT';
    const debitPreset = dir === 'LONG' ? 'BULL_CALL_DEBIT' : 'BEAR_PUT_DEBIT';
    if (cfg.spreadPreference === 'CREDIT_ONLY') {
      const sp = buildSpreadFromChain({ chain, instrument, presetType: creditPreset, spreadCfg: cfg, signal, cleanLevels });
      return sp.ok ? { spreadPlan: sp, reason: `Credit-Only Mode (${sp.name} · RoM ${sp.returnOnMarginPct}%)` } : null;
    }
    if (cfg.spreadPreference === 'DEBIT_ONLY') {
      const sp = buildSpreadFromChain({ chain, instrument, presetType: debitPreset, spreadCfg: cfg, signal, cleanLevels });
      return sp.ok ? { spreadPlan: sp, reason: `Debit-Only Mode (${sp.name} · R:R 1:${sp.riskReward})` } : null;
    }
    const creditSp = buildSpreadFromChain({ chain, instrument, presetType: creditPreset, spreadCfg: cfg, signal, cleanLevels });
    const debitSp = buildSpreadFromChain({ chain, instrument, presetType: debitPreset, spreadCfg: cfg, signal, cleanLevels });
    const favorCredit = (atmIV > cfg.ivCreditThreshold) || (dteDays <= 2.1) || (adx >= 18 && adx <= cfg.adxStrongThreshold);
    if (favorCredit && creditSp.ok && creditSp.returnOnMarginPct >= 3.5) {
      return { spreadPlan: creditSp, reason: `Auto-Best selected ${creditSp.name} (IV ${atmIV.toFixed(1)}%, DTE ${dteDays.toFixed(1)}d · RoM ${creditSp.returnOnMarginPct}%)` };
    }
    if (debitSp.ok && (!creditSp.ok || debitSp.benefitScore >= creditSp.benefitScore || adx > cfg.adxStrongThreshold)) {
      return { spreadPlan: debitSp, reason: `Auto-Best selected ${debitSp.name} (Strong trend ADX ${adx.toFixed(0)} · R:R 1:${debitSp.riskReward})` };
    }
    if (creditSp.ok) return { spreadPlan: creditSp, reason: `Auto-Best fallback ${creditSp.name}` };
    return null;
  };

  if (!signal) {
    const icAllowed = spreadOn && cfg.ironCondorEnabled && (!isLiveMode || cfg.ironCondorLiveAllowed);
    if (icAllowed && adx < cfg.adxSidewaysMax) {
      const ic = buildSpreadFromChain({ chain, instrument, presetType: 'IRON_CONDOR', spreadCfg: cfg, cleanLevels });
      if (ic.ok && ic.returnOnMarginPct >= 4.0) {
        return { ok: true, routeMode: 'SIDEWAYS_IRON_CONDOR', decisions: [{ structureType: 'SPREAD', budgetSharePct: 100, spreadPlan: ic, reason: `Sideways Regime (ADX ${adx.toFixed(1)}) · Iron Condor` }] };
      }
    }
    return { ok: false, reason: 'No directional signal and sideways Iron Condor conditions not met.' };
  }

  if (singleOn && !spreadOn) return { ok: true, routeMode: 'SINGLE_ONLY', decisions: [{ structureType: 'SINGLE_OPT', budgetSharePct: 100, reason: 'Single Option Engine active (Spreads disabled).' }] };
  if (!singleOn && spreadOn) {
    const bestSp = pickBestDirectionalSpread(signal.direction);
    if (!bestSp) return { ok: false, reason: 'Unable to construct valid Spread from option chain.' };
    return { ok: true, routeMode: 'SPREAD_ONLY', decisions: [{ structureType: 'SPREAD', budgetSharePct: 100, spreadPlan: bestSp.spreadPlan, reason: bestSp.reason }] };
  }

  if (cfg.coExecMode === 'PER_INDEX') {
    const assigned = cfg.perIndexMode?.[instrument.symbol] || 'SPREAD';
    if (assigned === 'SINGLE_OPT') return { ok: true, routeMode: 'PER_INDEX_SINGLE', decisions: [{ structureType: 'SINGLE_OPT', budgetSharePct: 100, reason: `Per-Index Split: ${instrument.symbol} -> Single Option.` }] };
    const bestSp = pickBestDirectionalSpread(signal.direction);
    return bestSp
      ? { ok: true, routeMode: 'PER_INDEX_SPREAD', decisions: [{ structureType: 'SPREAD', budgetSharePct: 100, spreadPlan: bestSp.spreadPlan, reason: bestSp.reason }] }
      : { ok: true, routeMode: 'PER_INDEX_FALLBACK_SINGLE', decisions: [{ structureType: 'SINGLE_OPT', budgetSharePct: 100, reason: 'Spread unavailable; fell back to Single Option.' }] };
  }

  if (cfg.coExecMode === 'PARALLEL') {
    const decisions = [{ structureType: 'SINGLE_OPT', budgetSharePct: cfg.parallelSingleRiskPct || 40, reason: `Parallel Dual-Track (${cfg.parallelSingleRiskPct || 40}% Single Option)` }];
    const bestSp = pickBestDirectionalSpread(signal.direction);
    if (bestSp) decisions.push({ structureType: 'SPREAD', budgetSharePct: cfg.parallelSpreadRiskPct || 60, spreadPlan: bestSp.spreadPlan, reason: `Parallel Dual-Track (${cfg.parallelSpreadRiskPct || 60}% ${bestSp.spreadPlan.name})` });
    return { ok: true, routeMode: 'PARALLEL_DUAL_TRACK', decisions };
  }

  const strongBreakoutLowIV = (signal.tier === 'STRONG' || adx > cfg.adxStrongThreshold) && atmIV <= cfg.ivCreditThreshold && dteDays > 1.5;
  if (strongBreakoutLowIV && cfg.spreadPreference === 'AUTO_BEST') {
    return { ok: true, routeMode: 'SMART_AUTO_SINGLE', decisions: [{ structureType: 'SINGLE_OPT', budgetSharePct: 100, reason: `Smart Auto-Router -> Single Option Buy (Strong ADX ${adx.toFixed(0)}, Low IV ${atmIV.toFixed(1)}%)` }] };
  }
  const bestSp = pickBestDirectionalSpread(signal.direction);
  if (bestSp) return { ok: true, routeMode: 'SMART_AUTO_SPREAD', decisions: [{ structureType: 'SPREAD', budgetSharePct: 100, spreadPlan: bestSp.spreadPlan, reason: bestSp.reason }] };
  return { ok: true, routeMode: 'SMART_AUTO_FALLBACK', decisions: [{ structureType: 'SINGLE_OPT', budgetSharePct: 100, reason: 'Spread unavailable; routed to Single Option.' }] };
}

export function markSpreadTrade(trade, chain, spotLtp) {
  if (!trade || !Array.isArray(trade.legs) || !trade.legs.length) return null;
  const qty = trade.remainingQuantity || trade.executedQuantity || 0;
  const refSpot = trade.spotTracking?.spotEntry ?? trade.underlyingEntryRef ?? spotLtp;
  const dS = Number.isFinite(spotLtp) && Number.isFinite(refSpot) ? (spotLtp - refSpot) : 0;

  let pnlPerUnit = 0, currentNetValue = 0;
  const legMarks = [];
  for (const leg of trade.legs) {
    let curPx = null;
    if (chain && chain.isLiveBrokerData) {
      const r = chain.rows?.find((x) => x.strike === leg.strike);
      const liveLeg = leg.optionType === 'PE' ? r?.pe : r?.ce;
      if (liveLeg && Number.isFinite(liveLeg.ltp) && liveLeg.ltp > 0) curPx = liveLeg.ltp;
    }
    if (!Number.isFinite(curPx)) {
      const dOpt = (Number(leg.delta || 0) * dS) + (0.5 * Number(leg.gamma || 0) * dS * dS);
      curPx = Math.max(0.05, Number((leg.entryPrice + dOpt).toFixed(2)));
    }
    leg.lastLtp = curPx;
    pnlPerUnit += leg.side === 'BUY' ? (curPx - leg.entryPrice) : (leg.entryPrice - curPx);
    currentNetValue += (leg.side === 'SELL' ? curPx : -curPx);
    legMarks.push({ ...leg, curPx });
  }
  const unrealizedPnL = Number((pnlPerUnit * qty).toFixed(2));
  const maxProfitTotal = (trade.spreadMeta?.maxProfitPerUnit || 0) * qty;
  const profitPctOfMax = maxProfitTotal > 0 ? Number(((unrealizedPnL / maxProfitTotal) * 100).toFixed(1)) : 0;
  return { pnlPerUnit: Number(pnlPerUnit.toFixed(2)), currentNetValue: Number(currentNetValue.toFixed(2)), unrealizedPnL, profitPctOfMax, legMarks };
}

export function renderSpreadPayoffCanvas(canvas, spreadPlan, spotPrice = null) {
  if (!canvas || !spreadPlan?.legs?.length) return;
  const cs = typeof getComputedStyle !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const g = (v, fb) => (cs?.getPropertyValue(v) || '').trim() || fb;
  const bg = g('--chart-bg', '#FFFFFF'), grid = g('--chart-grid', '#EEF1F5'), textCol = g('--chart-axis-text', '#64748B');
  const bullCol = g('--bull', '#059669'), bearCol = g('--bear', '#DC2626'), accentCol = g('--accent', '#2563EB');

  const ctx = canvas.getContext('2d');
  const w = Math.max(260, canvas.parentElement?.clientWidth || 460), h = 170;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr; canvas.height = h * dpr;
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

  const spot = Number(spotPrice || spreadPlan.spot);
  const strikes = spreadPlan.legs.map((l) => l.strike);
  const minK = Math.min(...strikes, spot), maxK = Math.max(...strikes, spot);
  const padK = Math.max(150, (maxK - minK) * 0.65);
  const loS = minK - padK, hiS = maxK + padK;
  const pts = []; let minY = 0, maxY = 0;
  for (let i = 0; i <= 60; i++) {
    const s = loS + ((hiS - loS) * i) / 60;
    const p = calcSpreadExpiryPayoffAtSpot(spreadPlan.legs, s, spreadPlan.lotSize || 1);
    pts.push({ s, p });
    if (p < minY) minY = p; if (p > maxY) maxY = p;
  }
  if (maxY === minY) { maxY += 1000; minY -= 1000; }
  const yPad = (maxY - minY) * 0.16; minY -= yPad; maxY += yPad;
  const padL = 56, padR = 14, padT = 18, padB = 24, pw = w - padL - padR, ph = h - padT - padB;
  const xOf = (s) => padL + ((s - loS) / Math.max(1, hiS - loS)) * pw;
  const yOf = (p) => padT + ((maxY - p) / Math.max(1, maxY - minY)) * ph;
  const zeroY = yOf(0);

  ctx.strokeStyle = grid; ctx.fillStyle = textCol; ctx.font = '500 9.5px "JetBrains Mono", monospace'; ctx.textAlign = 'right';
  for (let k = 0; k <= 3; k++) {
    const y = padT + (ph / 3) * k;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.fillText(`₹${Math.round(maxY - ((maxY - minY) / 3) * k).toLocaleString('en-IN')}`, padL - 5, y + 3);
  }
  ctx.save(); ctx.strokeStyle = '#94A3B8'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(padL, zeroY); ctx.lineTo(w - padR, zeroY); ctx.stroke(); ctx.restore();

  const fillZone = (isProfit) => {
    ctx.save(); ctx.beginPath();
    ctx.rect(padL, isProfit ? padT : zeroY, pw, isProfit ? Math.max(0, zeroY - padT) : Math.max(0, padT + ph - zeroY));
    ctx.clip();
    ctx.beginPath(); ctx.moveTo(xOf(pts[0].s), zeroY);
    pts.forEach((pt) => ctx.lineTo(xOf(pt.s), yOf(pt.p)));
    ctx.lineTo(xOf(pts[pts.length - 1].s), zeroY); ctx.closePath();
    ctx.fillStyle = isProfit ? 'rgba(16, 185, 129, 0.22)' : 'rgba(239, 68, 68, 0.22)'; ctx.fill();
    ctx.beginPath(); pts.forEach((pt, idx) => { if (idx === 0) ctx.moveTo(xOf(pt.s), yOf(pt.p)); else ctx.lineTo(xOf(pt.s), yOf(pt.p)); });
    ctx.strokeStyle = isProfit ? bullCol : bearCol; ctx.lineWidth = 2.2; ctx.stroke(); ctx.restore();
  };
  fillZone(true); fillZone(false);

  if (Number.isFinite(spot) && spot >= loS && spot <= hiS) {
    const sx = xOf(spot);
    ctx.save(); ctx.strokeStyle = accentCol; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(sx, padT); ctx.lineTo(sx, padT + ph); ctx.stroke();
    ctx.fillStyle = accentCol; ctx.font = '700 9.5px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
    ctx.fillText(`Spot ${Math.round(spot)}`, sx, padT - 5); ctx.restore();
  }
  ctx.fillStyle = textCol; ctx.font = '500 9.5px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
  [loS, (loS + hiS) / 2, hiS].forEach((s) => ctx.fillText(String(Math.round(s)), xOf(s), h - 6));
}
