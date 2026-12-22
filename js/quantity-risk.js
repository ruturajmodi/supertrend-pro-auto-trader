// js/quantity-risk.js
// Phase 3: Quantity Management (Fixed & Risk-Based) + Capital & Risk Controls

export const DEFAULT_RISK_CONFIG = Object.freeze({
  availableCapital: 200000,
  availableMargin: 200000,
  maxCapitalAllocationPct: 50,   // Max % of capital allocated across open trades
  maxRiskPerTradePct: 1.5,       // Default risk % per trade for automatic sizing
  maxDailyTrades: 6,
  maxDailyLoss: 6000,
  maxOpenPositions: 3,
  maxPerInstrumentExposure: 100000,
  maxPerStrategyExposure: 150000,
  quantityMode: 'RISK_BASED',    // 'FIXED' | 'RISK_BASED'
  globalFixedLots: 1,
  globalFixedShares: 10,
  categoryOverrides: {},         // e.g. { INDEX_OPT: { mode: 'FIXED', lots: 2 } }
  strategyOverrides: {},         // e.g. { SUPERTREND_PRO_V2: { mode: 'RISK_BASED', riskPct: 1.0 } }
  instrumentOverrides: {},       // e.g. { NIFTY: { mode: 'FIXED', lots: 1 } }
  // Realistic Indian market simulation costs
  brokeragePerOrder: 20,         // Flat Rs. 20 per order (entry + exit = 40)
  sttAndTaxesPct: 0.00125,       // ~0.125% sell-side STT/exchange/SEBI/GST approximation
  spreadBps: 5,                  // 5 bps (0.05%) bid/ask half-spread
  slippageBps: 5                 // 5 bps (0.05%) configurable slippage
});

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

export function estimateTransactionCosts(entryPrice, exitPrice, quantity, riskCfg) {
  const turnover = (entryPrice + exitPrice) * quantity;
  const brokerage = (riskCfg.brokeragePerOrder ?? 20) * 2;
  const taxes = turnover * (riskCfg.sttAndTaxesPct ?? 0.00125);
  return Number((brokerage + taxes).toFixed(2));
}

export function applySpreadAndSlippage(price, side, riskCfg) {
  const totalBps = (riskCfg.spreadBps ?? 5) + (riskCfg.slippageBps ?? 5);
  const factor = totalBps / 10000;
  // BUY fills slightly higher (ask + slippage), SELL fills slightly lower (bid - slippage)
  return side === 'BUY'
    ? Number((price * (1 + factor)).toFixed(2))
    : Number((price * (1 - factor)).toFixed(2));
}

/**
 * Calculate executable quantity for Stocks or Options (never rounds upward).
 * For Options: entryPrice and slPrice MUST be actual option-premium levels (never underlying NIFTY points).
 */
export function calculateTradeQuantity({ instrument, entryPrice, slPrice, strategyId, riskCfg }) {
  const cfg = { ...DEFAULT_RISK_CONFIG, ...riskCfg };
  const policy = resolveQuantityPolicy(cfg, instrument, strategyId);
  const isOption = instrument.category === 'INDEX_OPT' || instrument.category === 'STOCK_OPT';
  const lotSize = isOption ? (instrument.lotSize || 1) : 1;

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
    if (isOption) {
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
    // MODE B: AUTOMATIC RISK-BASED QUANTITY
    const riskBudget = cfg.availableCapital * ((policy.riskPct || cfg.maxRiskPerTradePct) / 100);
    if (isOption) {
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

  // Capital & Margin Validation (never round upward; cap down to affordable lots/shares)
  const requiredCapital = Number((entryPrice * quantity).toFixed(2));
  if (requiredCapital > effectiveMargin) {
    if (policy.mode === 'FIXED') {
      return {
        ok: false,
        reason: `Insufficient margin/capital: required Rs ${requiredCapital.toFixed(2)} exceeds available Rs ${effectiveMargin.toFixed(2)}.`
      };
    }
    // Risk-based mode: floor down to available margin
    if (isOption) {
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
    lots: isOption ? lots : null,
    lotSize,
    quantity,
    requiredCapital: finalNotional,
    estMaxLoss,
    estCosts
  };
}

/**
 * Evaluate all Capital & Risk Controls before allowing an entry.
 */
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
