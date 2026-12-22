// js/trade-manager.js
// Central Trade & Position Management Engine (Phase 2)
// Rules:
// - T1 reached -> Trail SL to original entry cost
// - T2 reached -> Trail SL to T1
// - T3 reached -> Exit all remaining quantity
// - SL reached -> Exit all remaining quantity
// - Default: NO partial profit booking at T1/T2 (configurable optional flag)
// - Same-direction signal during open trade: update future SL/targets, preserve entry/qty,
//   NEVER loosen trailing SL, NEVER reset achieved milestones, reject invalid SL/target configs.
// - Opposite-direction signal: trigger close-first reversal workflow (never open opposite while old is open).

const LOCAL_TRADES_KEY = 'st_pro_trades_v2';

export function validateTradeLevels(direction, referencePrice, sl, t1, t2, t3) {
  if (![referencePrice, sl, t1, t2, t3].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return { ok: false, reason: 'All price levels (entry, SL, T1, T2, T3) must be finite numbers.' };
  }
  if (direction === 'LONG') {
    if (!(sl < referencePrice)) return { ok: false, reason: 'Invalid LONG SL: must be below reference price.' };
    if (!(t1 > referencePrice && t2 > t1 && t3 > t2)) {
      return { ok: false, reason: 'Invalid LONG targets: must satisfy entry < T1 < T2 < T3.' };
    }
  } else if (direction === 'SHORT') {
    if (!(sl > referencePrice)) return { ok: false, reason: 'Invalid SHORT SL: must be above reference price.' };
    if (!(t1 < referencePrice && t2 < t1 && t3 < t2)) {
      return { ok: false, reason: 'Invalid SHORT targets: must satisfy entry > T1 > T2 > T3.' };
    }
  } else {
    return { ok: false, reason: `Unknown direction: ${direction}` };
  }
  return { ok: true };
}

export class CentralTradeManager {
  constructor(options = {}) {
    this.workerUrl = options.workerUrl || '';
    this.partialBookingEnabled = Boolean(options.partialBookingEnabled || false);
    this.trades = [];
    this.events = [];
    this.persistenceSource = 'LOCAL_FALLBACK';
  }

  setWorkerUrl(url) {
    this.workerUrl = (url || '').replace(/\/+$/, '');
  }

  _log(type, tradeId, message, meta = {}) {
    this.events.unshift({
      id: `EVT_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      type,
      tradeId,
      message,
      meta
    });
    if (this.events.length > 200) this.events.length = 200;
  }

  getOpenTrades() {
    return this.trades.filter((t) => t.status === 'OPEN' || t.status === 'REVERSAL_PENDING');
  }

  getClosedTrades() {
    return this.trades.filter((t) => t.status === 'CLOSED');
  }

  getActiveTradeForInstrument(instrument) {
    return this.trades.find(
      (t) => t.instrument === instrument && (t.status === 'OPEN' || t.status === 'REVERSAL_PENDING')
    ) || null;
  }

  /**
   * Open a new position from a confirmed signal.
   * Rejects if an open position already exists on the same instrument.
   */
  openTradeFromSignal(signal, quantity, orderId = null) {
    if (!signal || !signal.confirmed) {
      return { ok: false, reason: 'Signal must be confirmed on a closed candle.' };
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { ok: false, reason: 'Quantity must be positive.' };
    }

    const existing = this.getActiveTradeForInstrument(signal.instrument);
    if (existing) {
      return this.handleSignalDuringOpenTrade(existing.tradeId, signal);
    }

    const check = validateTradeLevels(signal.direction, signal.entry, signal.sl, signal.t1, signal.t2, signal.t3);
    if (!check.ok) return check;

    const now = Date.now();
    const trade = {
      tradeId: `TRD_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      strategyId: signal.strategyId || 'SUPERTREND_PRO_V2',
      instrument: signal.instrument,
      direction: signal.direction,
      originalEntry: signal.entry,
      executedQuantity: quantity,
      remainingQuantity: quantity,
      initialSL: signal.sl,
      currentSL: signal.sl,
      targets: { t1: signal.t1, t2: signal.t2, t3: signal.t3 },
      achievedMilestones: { t1: false, t2: false, t3: false },
      latestSignalId: signal.id,
      orderIds: orderId ? [orderId] : [`PAPER_${now}`],
      status: 'OPEN', // OPEN | REVERSAL_PENDING | CLOSED
      exitPrice: null,
      exitReason: null,
      realizedPnL: 0,
      pendingOppositeSignal: null,
      timestamps: {
        openedAt: now,
        updatedAt: now,
        closedAt: null
      }
    };

    this.trades.unshift(trade);
    this._log('ENTRY', trade.tradeId, `Opened ${trade.direction} ${trade.instrument} x${quantity} @ ${trade.originalEntry}`);
    this.persist();
    return { ok: true, action: 'OPENED', trade };
  }

  /**
   * Process live market price update (LTP) for an open trade.
   * Enforces exact T1 -> SL to cost, T2 -> SL to T1, T3 -> Full Exit, SL -> Full Exit.
   */
  updateMarketPrice(tradeId, marketPrice) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade not active' };
    if (!Number.isFinite(marketPrice)) return { ok: false, reason: 'Invalid market price' };

    const isLong = trade.direction === 'LONG';
    const actions = [];

    // 1. Check SL first (conservative protection)
    const slHit = isLong ? marketPrice <= trade.currentSL : marketPrice >= trade.currentSL;
    if (slHit) {
      const reason = trade.achievedMilestones.t1 ? 'TRAILING_SL_HIT' : 'SL_HIT';
      return this._closeTrade(trade, trade.currentSL, reason);
    }

    // 2. Check T3 (full exit of all remaining quantity)
    const t3Hit = isLong ? marketPrice >= trade.targets.t3 : marketPrice <= trade.targets.t3;
    if (t3Hit) {
      trade.achievedMilestones.t1 = true;
      trade.achievedMilestones.t2 = true;
      trade.achievedMilestones.t3 = true;
      return this._closeTrade(trade, trade.targets.t3, 'T3_TARGET');
    }

    // 3. Check T2 -> Trail SL to T1 (never loosen)
    const t2Hit = isLong ? marketPrice >= trade.targets.t2 : marketPrice <= trade.targets.t2;
    if (t2Hit && !trade.achievedMilestones.t2) {
      trade.achievedMilestones.t1 = true;
      trade.achievedMilestones.t2 = true;
      const trailed = isLong
        ? Math.max(trade.currentSL, trade.targets.t1)
        : Math.min(trade.currentSL, trade.targets.t1);
      trade.currentSL = trailed;
      trade.timestamps.updatedAt = Date.now();
      actions.push('T2_REACHED_SL_TO_T1');
      this._log('T2_TRAIL', trade.tradeId, `T2 hit on ${trade.instrument}. SL trailed to T1 (${trade.currentSL}).`);
    }

    // 4. Check T1 -> Trail SL to original entry cost (never loosen)
    const t1Hit = isLong ? marketPrice >= trade.targets.t1 : marketPrice <= trade.targets.t1;
    if (t1Hit && !trade.achievedMilestones.t1) {
      trade.achievedMilestones.t1 = true;
      const trailed = isLong
        ? Math.max(trade.currentSL, trade.originalEntry)
        : Math.min(trade.currentSL, trade.originalEntry);
      trade.currentSL = trailed;
      trade.timestamps.updatedAt = Date.now();
      actions.push('T1_REACHED_SL_TO_COST');
      this._log('T1_TRAIL', trade.tradeId, `T1 hit on ${trade.instrument}. SL trailed to Entry (${trade.currentSL}).`);
    }

    if (actions.length) this.persist();
    return { ok: true, actions, trade };
  }

  /**
   * Handle a new confirmed signal while a trade is already open on the same instrument.
   */
  handleSignalDuringOpenTrade(tradeId, newSignal) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') {
      return { ok: false, reason: 'No active trade found.' };
    }
    if (!newSignal || !newSignal.confirmed) {
      return { ok: false, reason: 'Signal must be confirmed.' };
    }

    // Same-direction signal: tighten/update plan safely without loosening SL or resetting milestones
    if (newSignal.direction === trade.direction) {
      const check = validateTradeLevels(
        newSignal.direction,
        newSignal.entry,
        newSignal.sl,
        newSignal.t1,
        newSignal.t2,
        newSignal.t3
      );
      if (!check.ok) {
        this._log('UPDATE_REJECTED', trade.tradeId, `Rejected same-direction update: ${check.reason}`);
        return { ok: false, action: 'REJECTED', reason: check.reason };
      }

      const isLong = trade.direction === 'LONG';

      // NEVER loosen existing trailing SL; enforce milestone floor
      let minProtectedSL = trade.currentSL;
      if (trade.achievedMilestones.t1) {
        minProtectedSL = isLong
          ? Math.max(minProtectedSL, trade.originalEntry)
          : Math.min(minProtectedSL, trade.originalEntry);
      }
      if (trade.achievedMilestones.t2) {
        minProtectedSL = isLong
          ? Math.max(minProtectedSL, trade.targets.t1)
          : Math.min(minProtectedSL, trade.targets.t1);
      }

      const tightenedSL = isLong
        ? Math.max(minProtectedSL, newSignal.sl)
        : Math.min(minProtectedSL, newSignal.sl);

      // Preserve original entry, quantity, and achieved milestones; update only unachieved targets
      const updatedTargets = {
        t1: trade.achievedMilestones.t1 ? trade.targets.t1 : newSignal.t1,
        t2: trade.achievedMilestones.t2 ? trade.targets.t2 : newSignal.t2,
        t3: newSignal.t3
      };

      // Validate monotonicity of merged targets
      const targetOrderOk = isLong
        ? (updatedTargets.t1 < updatedTargets.t2 && updatedTargets.t2 < updatedTargets.t3)
        : (updatedTargets.t1 > updatedTargets.t2 && updatedTargets.t2 > updatedTargets.t3);

      if (!targetOrderOk) {
        const reason = 'Merged targets violate monotonic order relative to achieved milestones.';
        this._log('UPDATE_REJECTED', trade.tradeId, reason);
        return { ok: false, action: 'REJECTED', reason };
      }

      trade.currentSL = tightenedSL;
      trade.targets = updatedTargets;
      trade.latestSignalId = newSignal.id;
      trade.timestamps.updatedAt = Date.now();
      this._log(
        'PLAN_UPDATED',
        trade.tradeId,
        `Same-direction signal ${newSignal.id} updated SL -> ${trade.currentSL}, T3 -> ${trade.targets.t3} (entry & qty preserved).`
      );
      this.persist();
      return { ok: true, action: 'UPDATED_SAME_DIRECTION', trade };
    }

    // Opposite-direction signal: NEVER open opposite before closing existing position
    trade.status = 'REVERSAL_PENDING';
    trade.pendingOppositeSignal = newSignal;
    trade.timestamps.updatedAt = Date.now();
    this._log(
      'REVERSAL_PENDING',
      trade.tradeId,
      `Opposite signal ${newSignal.id} (${newSignal.direction}) detected. Marked REVERSAL_PENDING — must close existing ${trade.direction} first.`
    );
    this.persist();
    return {
      ok: true,
      action: 'REVERSAL_PENDING',
      trade,
      requiresCloseFirst: true
    };
  }

  manualExit(tradeId, exitPrice, reason = 'MANUAL_EXIT') {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade already closed' };
    return this._closeTrade(trade, exitPrice, reason);
  }

  _closeTrade(trade, exitPrice, reason) {
    const isLong = trade.direction === 'LONG';
    const pnlPerUnit = isLong ? (exitPrice - trade.originalEntry) : (trade.originalEntry - exitPrice);
    trade.realizedPnL = Number((pnlPerUnit * trade.remainingQuantity).toFixed(2));
    trade.remainingQuantity = 0;
    trade.exitPrice = exitPrice;
    trade.exitReason = reason;
    trade.status = 'CLOSED';
    trade.timestamps.closedAt = Date.now();
    trade.timestamps.updatedAt = trade.timestamps.closedAt;
    this._log('EXIT', trade.tradeId, `Closed ${trade.instrument} (${reason}) @ ${exitPrice} | P&L: ${trade.realizedPnL}`);
    this.persist();
    return { ok: true, action: 'CLOSED', reason, trade };
  }

  calcUnrealizedPnL(trade, cmp) {
    if (!trade || trade.status === 'CLOSED' || !Number.isFinite(cmp)) return 0;
    const diff = trade.direction === 'LONG' ? (cmp - trade.originalEntry) : (trade.originalEntry - cmp);
    return Number((diff * trade.remainingQuantity).toFixed(2));
  }

  /* ---------- Backend & Local Persistence + Restart Reconciliation ---------- */

  async persist() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_TRADES_KEY, JSON.stringify({
          trades: this.trades,
          events: this.events
        }));
      }
    } catch (_) {}

    if (this.workerUrl && typeof fetch === 'function') {
      try {
        const res = await fetch(`${this.workerUrl}/api/trades/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trades: this.trades })
        });
        if (res.ok) this.persistenceSource = 'CLOUDFLARE_D1';
      } catch (_) {
        this.persistenceSource = 'LOCAL_FALLBACK';
      }
    }
  }

  async restoreAndReconcile() {
    let loaded = false;
    if (this.workerUrl && typeof fetch === 'function') {
      try {
        const res = await fetch(`${this.workerUrl}/api/trades`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.trades)) {
            this.trades = data.trades;
            this.persistenceSource = 'CLOUDFLARE_D1';
            loaded = true;
          }
        }
      } catch (_) {}
    }

    if (!loaded && typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(LOCAL_TRADES_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.trades)) this.trades = parsed.trades;
          if (Array.isArray(parsed.events)) this.events = parsed.events;
          this.persistenceSource = 'LOCAL_FALLBACK';
        }
      } catch (_) {}
    }

    return {
      source: this.persistenceSource,
      openCount: this.getOpenTrades().length,
      totalCount: this.trades.length
    };
  }
}
