// js/quantity-risk.js
// Preserved Phase 3 Quantity Management (Fixed & Risk-Based) + Capital & Risk Controls

export const DEFAULT_RISK_CONFIG = Object.freeze({
  availableCapital: 200000,
  availableMargin: 200000,
  maxCapitalAllocationPct: 50,
  maxRiskPerTradePct: 1.5,
  maxDailyTrades: 6,
  maxDailyLoss: 6000,
  maxOpenPositions: 3,
  maxPerInstrumentExposure: 100000,
  maxPerStrategyExposure: 150000,
  quantityMode: 'RISK_BASED',
  globalFixedLots: 1,
  globalFixedShares: 10,
  categoryOverrides: {},
  strategyOverrides: {},
  instrumentOverrides: {},
  brokeragePerOrder: 20,
  sttAndTaxesPct: 0.0015,
  bseOptExchTxnPct: 0.000355,
  nseOptExchTxnPct: 0.0003503,
  spreadBps: 5,
  slippageBps: 5,
  profitLockEnabled: true,
  profitLockTriggerINR: 5000,
  profitLockFloorINR: 3000,
  cooldownAfterLosses: 2,
  cooldownMinutes: 30,
  spreadGuardEnabled: true,
  maxSpreadPct: 2.5,
  maxSpreadINR: 3.5,
  smartLimitBufferINR: 0.5,
  manualT3Book: false,
  // v4.7.1 Instant Anti-Chase Execution Protection (Zero Late/Inflated Premium Entries!)
  autoExecMaxAgeSec5m: 45,
  autoExecMaxAgeSec1m: 25,
  maxChaseT1Pct: 35,
  maxOptSpikePct: 6.0,
  maxSlDriftPct: 65
});

/**
 * Deterministic canonical key shared identically across Browser AND Cloud Worker!
 * Guarantees 1 Signal = Max 1 Trade EVER (eliminates _PB vs _PUL cross-engine duplicates).
 */
export function canonicalSignalKey(signal, fallbackSymbol = '') {
  if (!signal) return '';
  const sym = String(signal.instrument || fallbackSymbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const strat = String(signal.strategyId || 'SUPERTREND_PRO_V2').toUpperCase();
  const dir = String(signal.direction || 'LONG').toUpperCase();
  const ts = Number(signal.timestamp) || 0;
  return `SIG_${sym}_${strat}_${dir}_${ts}`;
}

/**
 * Dual Anti-Chase Execution Gate (v4.7.1):
 * 1) Strict Time Cutoff (45s for 5m candles, 25s for 1m ORB)
 * 2) Hard Spot Chase Limit (<= 35% of Entry->T1 distance so move isn't already gone!)
 * 3) Hard Spot SL-Invalidation Guard (<= 65% toward SL before entry)
 * 4) Option Premium Spike Cap (<= 6% above signal-close option price)
 */
export function evaluateAntiChaseGuard({
  signal,
  liveSpot = null,
  liveOptPx = null,
  refOptPx = null,
  nowMs = Date.now(),
  riskCfg = {}
} = {}) {
  if (!signal) return { ok: false, code: 'NO_SIGNAL', reason: 'Missing signal.' };
  const cfg = { ...DEFAULT_RISK_CONFIG, ...riskCfg };
  const is1m = String(signal.entryTimeframe || '').toLowerCase() === '1m' || signal.strategyId === 'ORB_930_935';
  const maxAgeSec = is1m ? Math.max(10, Number(cfg.autoExecMaxAgeSec1m) || 25) : Math.max(15, Number(cfg.autoExecMaxAgeSec5m) || 45);
  const closeMs = Number.isFinite(signal.signalCloseTime)
    ? signal.signalCloseTime
    : (Number.isFinite(signal.timestamp) ? (signal.timestamp + (is1m ? 60000 : 300000)) : nowMs);
  const ageSec = Math.max(0, (nowMs - closeMs) / 1000);

  if (ageSec > maxAgeSec) {
    return {
      ok: false,
      code: 'LATE_WINDOW',
      ageSec: Number(ageSec.toFixed(1)),
      reason: `Late signal blocked (${Math.round(ageSec)}s > ${maxAgeSec}s instant cutoff) — avoids chasing inflated premiums.`
    };
  }

  const entry = Number(signal.entry);
  const sl = Number(signal.sl);
  const t1 = Number(signal.t1);
  const spot = Number(liveSpot);
  const isLong = String(signal.direction || 'LONG').toUpperCase() === 'LONG';

  if (Number.isFinite(spot) && spot > 0 && Number.isFinite(entry) && Number.isFinite(t1) && Number.isFinite(sl)) {
    const t1Span = Math.abs(t1 - entry);
    const slSpan = Math.abs(entry - sl);
    const favorableMove = isLong ? (spot - entry) : (entry - spot);
    const adverseMove = -favorableMove;

    const maxChasePct = Math.max(10, Math.min(80, Number(cfg.maxChaseT1Pct) || 35));
    if (t1Span > 0 && favorableMove > 0) {
      const chasePct = (favorableMove / t1Span) * 100;
      if (chasePct > maxChasePct) {
        return {
          ok: false,
          code: 'CHASE_GUARD',
          chasePct: Number(chasePct.toFixed(1)),
          reason: `Chase Guard blocked: Spot already moved +${favorableMove.toFixed(1)} pts (${chasePct.toFixed(0)}% of T1 > ${maxChasePct}% cap).`
        };
      }
    }

    const maxSlPct = Math.max(25, Math.min(95, Number(cfg.maxSlDriftPct) || 65));
    if (slSpan > 0 && adverseMove > 0) {
      const slDriftPct = (adverseMove / slSpan) * 100;
      if (slDriftPct > maxSlPct) {
        return {
          ok: false,
          code: 'SL_DRIFT_GUARD',
          slDriftPct: Number(slDriftPct.toFixed(1)),
          reason: `SL-Invalidation Guard blocked: Spot already drifted -${adverseMove.toFixed(1)} pts (${slDriftPct.toFixed(0)}% toward SL).`
        };
      }
    }
  }

  const maxOptSpike = Math.max(2, Math.min(30, Number(cfg.maxOptSpikePct) || 6));
  if (Number.isFinite(Number(liveOptPx)) && Number.isFinite(Number(refOptPx)) && Number(refOptPx) > 0) {
    const spikePct = ((Number(liveOptPx) - Number(refOptPx)) / Number(refOptPx)) * 100;
    if (spikePct > maxOptSpike) {
      return {
        ok: false,
        code: 'OPT_SPIKE_GUARD',
        spikePct: Number(spikePct.toFixed(1)),
        reason: `Option Premium Spike blocked (+${spikePct.toFixed(1)}% above signal-close premium > ${maxOptSpike}% cap).`
      };
    }
  }

  return { ok: true, ageSec: Number(ageSec.toFixed(1)) };
}

export function resolveQuantityPolicy(riskCfg, instrument, strategyId) {
  const base = {
    mode: riskCfg.quantityMode || 'RISK_BASED',
    lots: riskCfg.globalFixedLots || 1,
    shares: riskCfg.globalFixedShares || 1,
    riskPct: riskCfg.maxRiskPerTradePct || 1.0
  };
  const catOv = riskCfg.categoryOverrides?.[instrument.category] || {};
  const stratOv = riskCfg.strategyOverrides?.[strategyId] || {};
  const instOv = riskCfg.instrumentOverrides?.[instrument.symbol] || {};
  return { ...base, ...catOv, ...stratOv, ...instOv };
}

export function estimateTransactionCosts(entryPrice, exitPrice, quantity, riskCfg, exchange = 'NSE') {
  const turnover = (entryPrice + exitPrice) * quantity;
  const sellTurnover = exitPrice * quantity;
  const brokerage = (riskCfg.brokeragePerOrder ?? 20) * 2;
  const isBse = String(exchange || '').toUpperCase().startsWith('B');
  const exchTxnRate = isBse ? (riskCfg.bseOptExchTxnPct ?? 0.000355) : (riskCfg.nseOptExchTxnPct ?? 0.0003503);
  const stt = sellTurnover * (riskCfg.sttAndTaxesPct ?? 0.0015);
  const exchTxn = turnover * exchTxnRate;
  const gst = (brokerage + exchTxn) * 0.18;
  return Number((brokerage + stt + exchTxn + gst).toFixed(2));
}

export function evaluateSpreadAndLimitGuard(quote = null, riskCfg = {}) {
  const cfg = { ...DEFAULT_RISK_CONFIG, ...riskCfg };
  if (!cfg.spreadGuardEnabled || !quote) return { ok: true, limitCap: null };
  const bid = Number(quote.bid ?? quote.bestBid ?? NaN);
  const ask = Number(quote.ask ?? quote.bestAsk ?? NaN);
  const refPx = Number(quote.premium ?? quote.ltp ?? NaN);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0 || ask < bid) {
    const cap = Number.isFinite(refPx) && refPx > 0 ? Number((refPx + (Number(cfg.smartLimitBufferINR) || 0.5)).toFixed(2)) : null;
    return { ok: true, limitCap: cap };
  }
  const spreadRs = Number((ask - bid).toFixed(2));
  const mid = (ask + bid) / 2;
  const spreadPct = mid > 0 ? Number(((spreadRs / mid) * 100).toFixed(2)) : 0;
  const maxPct = Number(cfg.maxSpreadPct) || 2.5;
  const maxRs = Number(cfg.maxSpreadINR) || 3.5;
  if (spreadRs > maxRs && spreadPct > maxPct) {
    return { ok: false, spreadRs, spreadPct, reason: `Wide Bid-Ask spread blocked (₹${spreadRs} / ${spreadPct}% > limit ₹${maxRs} & ${maxPct}%).` };
  }
  return { ok: true, spreadRs, spreadPct, limitCap: Number((ask + (Number(cfg.smartLimitBufferINR) || 0.5)).toFixed(2)) };
}

export function applySpreadAndSlippage(price, side, riskCfg) {
  const totalBps = (riskCfg.spreadBps ?? 5) + (riskCfg.slippageBps ?? 5);
  const factor = totalBps / 10000;
  return side === 'BUY'
    ? Number((price * (1 + factor)).toFixed(2))
    : Number((price * (1 - factor)).toFixed(2));
}

export function calculateTradeQuantity({ instrument, entryPrice, slPrice, strategyId, riskCfg }) {
  const cfg = { ...DEFAULT_RISK_CONFIG, ...riskCfg };
  const policy = resolveQuantityPolicy(cfg, instrument, strategyId);
  const isLotInstrument = (
    instrument.category === 'INDEX_OPT' ||
    instrument.category === 'STOCK_OPT' ||
    instrument.category === 'INDEX_FUT' ||
    instrument.category === 'STOCK_FUT'
  );
  const lotSize = isLotInstrument ? (instrument.lotSize || 1) : 1;

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return { ok: false, reason: 'Invalid entry price for quantity calculation.' };
  }
  const slDist = Math.abs(entryPrice - slPrice);
  if (!Number.isFinite(slDist) || slDist <= 0) {
    return { ok: false, reason: 'Stop-loss distance must be greater than zero.' };
  }

  const maxAllocValue = cfg.availableCapital * ((cfg.maxCapitalAllocationPct || 100) / 100);
  const effectiveMargin = Math.min(cfg.availableMargin, maxAllocValue);

  let lots = 0;
  let quantity = 0;

  if (policy.mode === 'FIXED') {
    if (isLotInstrument) {
      lots = Math.floor(Number(policy.lots) || 0);
      quantity = lots * lotSize;
    } else {
      quantity = Math.floor(Number(policy.shares) || 0);
      lots = 0;
    }
    if (quantity <= 0) {
      return { ok: false, reason: 'Fixed quantity/lots must be at least 1.' };
    }
  } else {
    const riskBudget = cfg.availableCapital * ((policy.riskPct || cfg.maxRiskPerTradePct) / 100);
    if (isLotInstrument) {
      const costPerLot = estimateTransactionCosts(entryPrice, slPrice, lotSize, cfg);
      const estLossPerLot = (slDist * lotSize) + costPerLot;
      if (estLossPerLot > riskBudget) {
        return {
          ok: false,
          reason: `Minimum 1 lot (${lotSize} qty) estimated loss (Rs ${estLossPerLot.toFixed(2)}) exceeds risk budget (Rs ${riskBudget.toFixed(2)}).`
        };
      }
      lots = Math.floor(riskBudget / estLossPerLot);
      quantity = lots * lotSize;
    } else {
      const estCostPerShare = (entryPrice + slPrice) * (cfg.sttAndTaxesPct ?? 0.00125);
      const estLossPerShare = slDist + estCostPerShare;
      const flatBrokerage = (cfg.brokeragePerOrder ?? 20) * 2;
      const netRiskBudget = riskBudget - flatBrokerage;
      if (netRiskBudget < estLossPerShare) {
        return {
          ok: false,
          reason: `Minimum 1 share estimated loss + brokerage exceeds risk budget (Rs ${riskBudget.toFixed(2)}).`
        };
      }
      quantity = Math.floor(netRiskBudget / estLossPerShare);
    }
  }

  const requiredCapital = Number((entryPrice * quantity).toFixed(2));
  if (requiredCapital > effectiveMargin) {
    if (policy.mode === 'FIXED') {
      return {
        ok: false,
        reason: `Insufficient margin/capital: required Rs ${requiredCapital.toFixed(2)} exceeds available Rs ${effectiveMargin.toFixed(2)}.`
      };
    }
    if (isLotInstrument) {
      lots = Math.floor(effectiveMargin / (entryPrice * lotSize));
      quantity = lots * lotSize;
    } else {
      quantity = Math.floor(effectiveMargin / entryPrice);
    }
    if (quantity <= 0) {
      return {
        ok: false,
        reason: `Insufficient margin for minimum tradable unit (required Rs ${(entryPrice * lotSize).toFixed(2)}, available Rs ${effectiveMargin.toFixed(2)}).`
      };
    }
  }

  const finalNotional = Number((entryPrice * quantity).toFixed(2));
  const estCosts = estimateTransactionCosts(entryPrice, slPrice, quantity, cfg);
  const estMaxLoss = Number(((slDist * quantity) + estCosts).toFixed(2));

  return {
    ok: true,
    mode: policy.mode,
    lots: isLotInstrument ? lots : null,
    lotSize,
    quantity,
    requiredCapital: finalNotional,
    estMaxLoss,
    estCosts
  };
}

export function checkRiskControls({
  instrument,
  strategyId,
  requiredCapital,
  estMaxLoss,
  openTrades,
  dailyStats,
  riskCfg
}) {
  const cfg = { ...DEFAULT_RISK_CONFIG, ...riskCfg };

  if (dailyStats.tradesToday >= cfg.maxDailyTrades) {
    return { ok: false, reason: `Max daily trades limit reached (${dailyStats.tradesToday}/${cfg.maxDailyTrades}).` };
  }
  if (dailyStats.realizedPnL <= -Math.abs(cfg.maxDailyLoss)) {
    return { ok: false, reason: `Max daily loss limit breached (Rs ${dailyStats.realizedPnL.toFixed(2)} <= -Rs ${cfg.maxDailyLoss}).` };
  }
  if (cfg.profitLockEnabled && Number(cfg.profitLockTriggerINR) > 0) {
    const peakNet = Number(dailyStats.peakTodayNet ?? dailyStats.realizedPnL ?? 0);
    const curNet = Number(dailyStats.realizedPnL ?? 0);
    const floorNet = Number(cfg.profitLockFloorINR ?? 0);
    if (dailyStats.profitLockedToday || (peakNet >= Number(cfg.profitLockTriggerINR) && curNet <= floorNet)) {
      return { ok: false, reason: `Daily Profit Shield active (Peak ₹${Math.round(peakNet)} → Floor ₹${Math.round(floorNet)} protected).` };
    }
  }
  const cdLosses = Math.max(0, Number(cfg.cooldownAfterLosses) || 0);
  const cdMins = Math.max(0, Number(cfg.cooldownMinutes) || 0);
  if (cdLosses > 0 && cdMins > 0 && Number(dailyStats.consecutiveLossesToday || 0) >= cdLosses && Number(dailyStats.lastLossClosedAt || 0) > 0) {
    const elapsedMin = (Date.now() - Number(dailyStats.lastLossClosedAt)) / 60000;
    if (elapsedMin < cdMins) {
      return { ok: false, reason: `Cooldown active after ${dailyStats.consecutiveLossesToday} consecutive losses (${Math.ceil(cdMins - elapsedMin)}m remaining).` };
    }
  }
  if (openTrades.length >= cfg.maxOpenPositions) {
    return { ok: false, reason: `Max open positions limit reached (${openTrades.length}/${cfg.maxOpenPositions}).` };
  }

  const maxRiskAllowed = cfg.availableCapital * (cfg.maxRiskPerTradePct / 100);
  if (estMaxLoss > maxRiskAllowed * 1.05 && cfg.quantityMode !== 'FIXED') {
    return { ok: false, reason: `Estimated trade loss (Rs ${estMaxLoss}) exceeds max risk per trade (Rs ${maxRiskAllowed.toFixed(2)}).` };
  }

  const currentAllocated = openTrades.reduce((s, t) => s + (t.originalEntry * t.remainingQuantity), 0);
  const maxAlloc = cfg.availableCapital * (cfg.maxCapitalAllocationPct / 100);
  if (currentAllocated + requiredCapital > maxAlloc) {
    return { ok: false, reason: `Capital allocation limit exceeded (Rs ${(currentAllocated + requiredCapital).toFixed(2)} > Rs ${maxAlloc.toFixed(2)}).` };
  }

  const instExposure = openTrades
    .filter((t) => t.instrument === instrument.symbol)
    .reduce((s, t) => s + (t.originalEntry * t.remainingQuantity), 0);
  if (instExposure + requiredCapital > cfg.maxPerInstrumentExposure) {
    return { ok: false, reason: `Per-instrument exposure limit exceeded for ${instrument.symbol}.` };
  }

  const stratExposure = openTrades
    .filter((t) => t.strategyId === strategyId)
    .reduce((s, t) => s + (t.originalEntry * t.remainingQuantity), 0);
  if (stratExposure + requiredCapital > cfg.maxPerStrategyExposure) {
    return { ok: false, reason: `Per-strategy exposure limit exceeded for ${strategyId}.` };
  }

  return { ok: true };
}

export function estimateSpreadTransactionCosts(legs = [], quantity = 0, riskCfg = {}) {
  const brokPerOrd = riskCfg.brokeragePerOrder ?? 20;
  const sttRate = riskCfg.sttAndTaxesPct ?? 0.0015;
  const legCount = Math.max(1, legs.length);
  const brokerage = brokPerOrd * legCount * 2;
  let sellTurnover = 0;
  let totalTurnover = 0;
  for (const leg of legs) {
    const entryPx = Number(leg.entryPrice ?? leg.ltp) || 0;
    const exitPx = Number(leg.exitPrice ?? leg.lastLtp ?? entryPx) || 0;
    totalTurnover += (entryPx + exitPx) * quantity;
    sellTurnover += (leg.side === 'SELL' ? entryPx : exitPx) * quantity;
  }
  const stt = sellTurnover * sttRate;
  const exchAndGst = (totalTurnover * 0.00053) + (brokerage * 0.18);
  return Number((brokerage + stt + exchAndGst).toFixed(2));
}

export function calculateSpreadLots({ spreadPlan, riskCfg = {}, budgetSharePct = 100 }) {
  const cfg = { ...DEFAULT_RISK_CONFIG, ...riskCfg };
  if (!spreadPlan || !spreadPlan.ok) return { ok: false, reason: 'Invalid spread plan.' };
  const lotSize = spreadPlan.lotSize || 65;
  const marginPerLot = Math.max(5000, Number(spreadPlan.estHedgedMarginPerLot) || 35000);
  const maxLossPerLot = Math.max(500, Number(spreadPlan.maxLossPerLot) || 5000);

  const share = Math.max(10, Math.min(100, Number(budgetSharePct) || 100)) / 100;
  const maxAllocValue = cfg.availableCapital * ((cfg.maxCapitalAllocationPct || 50) / 100) * share;
  const effectiveMargin = Math.min(cfg.availableMargin * share, maxAllocValue);

  let lots = 1;
  if (cfg.quantityMode === 'FIXED') {
    lots = Math.max(1, Math.floor(Number(cfg.globalFixedLots) || 1));
  } else {
    const maxRiskINR = cfg.availableCapital * ((cfg.maxRiskPerTradePct || 1.5) / 100) * share;
    const byRisk = Math.floor(maxRiskINR / maxLossPerLot);
    const byMargin = Math.floor(effectiveMargin / marginPerLot);
    lots = Math.max(0, Math.min(byRisk, byMargin));
    if (lots < 1 && effectiveMargin >= marginPerLot && maxLossPerLot <= (cfg.maxDailyLoss || 6000) * 1.5) {
      lots = 1;
    }
  }

  if (lots < 1) {
    return {
      ok: false,
      reason: `Spread risk/margin exceeds allocation (Need ₹${Math.round(marginPerLot).toLocaleString('en-IN')} hedged margin; max loss/lot ₹${Math.round(maxLossPerLot).toLocaleString('en-IN')}).`
    };
  }

  const requiredCapital = Number((lots * marginPerLot).toFixed(2));
  if (requiredCapital > cfg.availableMargin) {
    const affordable = Math.floor(cfg.availableMargin / marginPerLot);
    if (affordable < 1) {
      return { ok: false, reason: `Insufficient margin for 1 hedged spread lot (Need ₹${Math.round(marginPerLot).toLocaleString('en-IN')}).` };
    }
    lots = affordable;
  }

  return {
    ok: true,
    mode: cfg.quantityMode || 'RISK_BASED',
    lots,
    quantity: lots * lotSize,
    lotSize,
    requiredCapital: Number((lots * marginPerLot).toFixed(2)),
    estMaxLoss: Number((lots * maxLossPerLot).toFixed(2)),
    estMaxProfit: Number((lots * (spreadPlan.maxProfitPerLot || 0)).toFixed(2))
  };
}
