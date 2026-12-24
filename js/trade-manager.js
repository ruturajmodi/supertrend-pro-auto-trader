// js/trade-manager.js — v2.6.0
// Central Trade & Position Management Engine
// Fixes & Upgrades:
// - FIXED trade persistence bug: loads localStorage FIRST and merges verified D1 trades by newest timestamp
//   (empty/unbound D1 response NEVER wipes saved local trades!).
// - Strict Mode Isolation (`modeTag`: 'DEMO' | 'PAPER' | 'LIVE') + dedicated `clearAllData()`.
// - Dual Spot-SL/TP + Option-Strike Execution (`updateSpotAndOptionPrice`):
//   Evaluates SL, T1, T2, T3 on Index Spot while booking actual fill/exit P&L at live Option Strike LTP.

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
    this.workerUrl = (options.workerUrl || '').replace(/\/+$/, '');
    this.apiSecret = options.apiSecret || '';
    this.modeTag = options.modeTag || 'PAPER'; // 'DEMO' | 'PAPER' | 'LIVE'
    this.storageKey = options.storageKey || LOCAL_TRADES_KEY;
    this.disableWorkerSync = Boolean(options.disableWorkerSync || this.modeTag === 'DEMO');
    this.partialBookingEnabled = Boolean(options.partialBookingEnabled || false);
    this.onTradeEvent = typeof options.onTradeEvent === 'function' ? options.onTradeEvent : null;
    this.trades = [];
    this.events = [];
    this.persistenceSource = this.disableWorkerSync ? 'DEMO_ISOLATED' : 'LOCAL_STORAGE';
  }

  setWorkerUrl(url, apiSecret = null) {
    this.workerUrl = (url || '').replace(/\/+$/, '');
    if (apiSecret !== null) this.apiSecret = apiSecret || '';
  }

  _headers(extra = {}) {
    const h = { ...extra };
    if (this.apiSecret) h['X-API-Key'] = this.apiSecret;
    return h;
  }

  _log(type, tradeId, message, meta = {}) {
    const evt = {
      id: `EVT_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      type,
      tradeId,
      message,
      meta
    };
    this.events.unshift(evt);
    if (this.events.length > 300) this.events.length = 300;
    if (this.onTradeEvent) {
      try { this.onTradeEvent(evt); } catch (_) {}
    }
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

  openTradeFromSignal(signal, quantity, orderId = null) {
    if (!signal || !signal.confirmed) {
      return { ok: false, reason: 'Signal must be confirmed on a closed candle.' };
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { ok: false, reason: 'Quantity must be positive.' };
    }

    if (!signal.allowDuplicateStrike) {
      const existing = this.getActiveTradeForInstrument(signal.instrument);
      if (existing) {
        return this.handleSignalDuringOpenTrade(existing.tradeId, signal);
      }
    }

    const check = validateTradeLevels(signal.direction, signal.entry, signal.sl, signal.t1, signal.t2, signal.t3);
    if (!check.ok) return check;

    const now = Date.now();
    const trade = {
      tradeId: `TRD_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      strategyId: signal.strategyId || 'SUPERTREND_PRO_V2',
      executionMode: this.modeTag,
      instrument: signal.instrument,
      direction: signal.direction,
      originalEntry: signal.entry,
      averagePrice: signal.entry,
      executedQuantity: quantity,
      remainingQuantity: quantity,
      initialSL: signal.sl,
      currentSL: signal.sl,
      targets: { t1: signal.t1, t2: signal.t2, t3: signal.t3 },
      achievedMilestones: { t1: false, t2: false, t3: false },
      latestSignalId: signal.id,
      orderIds: orderId ? [orderId] : [`${this.modeTag}_${now}`],
      executions: [{ orderId: orderId || `${this.modeTag}_${now}`, side: signal.direction === 'LONG' ? 'BUY' : 'SELL', qty: quantity, price: signal.entry, time: now, tag: 'ENTRY' }],
      status: 'OPEN',
      exitPrice: null,
      exitReason: null,
      realizedPnL: 0,
      charges: 0,
      netPnL: 0,
      lastMarkedPrice: signal.entry,
      spotTracking: signal.spotTracking || null,
      greeks: signal.greeks || null,
      pendingOppositeSignal: null,
      timestamps: {
        openedAt: now,
        updatedAt: now,
        closedAt: null
      }
    };

    this.trades.unshift(trade);
    this._log('ENTRY', trade.tradeId, `Opened ${trade.direction} ${trade.instrument} x${quantity} @ ${trade.originalEntry}`, { trade });
    this.persist();
    return { ok: true, action: 'OPENED', trade };
  }

  modifyStopLoss(tradeId, newSL, currentMarketPrice = null, { isSpotSL = false } = {}) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade is not active.' };
    const slNum = Number(newSL);
    if (!Number.isFinite(slNum) || slNum <= 0) return { ok: false, reason: 'Stop-loss must be a valid positive number.' };

    if (isSpotSL && trade.spotTracking) {
      const isSpotLong = (trade.underlyingDirection || trade.direction) === 'LONG';
      const refSpot = Number.isFinite(currentMarketPrice) ? currentMarketPrice : trade.spotTracking.spotEntry;
      if (isSpotLong && slNum >= refSpot) return { ok: false, reason: `Spot LONG SL (${slNum}) must be below Spot (${refSpot}).` };
      if (!isSpotLong && slNum <= refSpot) return { ok: false, reason: `Spot SHORT SL (${slNum}) must be above Spot (${refSpot}).` };
      const prevSL = trade.spotTracking.currentSpotSL;
      trade.spotTracking.currentSpotSL = Number(slNum.toFixed(2));
      trade.timestamps.updatedAt = Date.now();
      this._log('SL_MODIFIED', trade.tradeId, `Spot SL modified on ${trade.instrument}: ${prevSL} -> ${trade.spotTracking.currentSpotSL}`, { prevSL, newSL: trade.spotTracking.currentSpotSL, trade });
      this.persist();
      return { ok: true, trade, prevSL, newSL: trade.spotTracking.currentSpotSL };
    }

    const isLong = trade.direction === 'LONG';
    const refPx = Number.isFinite(currentMarketPrice) ? currentMarketPrice : trade.originalEntry;
    if (isLong && slNum >= refPx) {
      return { ok: false, reason: `LONG stop-loss (${slNum}) must be below reference price (${refPx}).` };
    }
    if (!isLong && slNum <= refPx) {
      return { ok: false, reason: `SHORT stop-loss (${slNum}) must be above reference price (${refPx}).` };
    }

    const prevSL = trade.currentSL;
    trade.currentSL = Number(slNum.toFixed(2));
    trade.timestamps.updatedAt = Date.now();
    this._log('SL_MODIFIED', trade.tradeId, `SL modified on ${trade.instrument}: ${prevSL} -> ${trade.currentSL}`, { prevSL, newSL: trade.currentSL, trade });
    this.persist();
    return { ok: true, trade, prevSL, newSL: trade.currentSL };
  }

  /**
   * Standard price-tick progression (preserved 100% for Phase 2/3 compatibility and non-spot-tracked trades).
   */
  updateMarketPrice(tradeId, marketPrice) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade not active' };
    if (!Number.isFinite(marketPrice)) return { ok: false, reason: 'Invalid market price' };

    trade.lastMarkedPrice = marketPrice;
    const isLong = trade.direction === 'LONG';
    const actions = [];

    const slHit = isLong ? marketPrice <= trade.currentSL : marketPrice >= trade.currentSL;
    if (slHit) {
      const reason = trade.achievedMilestones.t1 ? 'TRAILING_SL_HIT' : 'SL_HIT';
      return this._closeTrade(trade, trade.currentSL, reason);
    }

    const t3Hit = isLong ? marketPrice >= trade.targets.t3 : marketPrice <= trade.targets.t3;
    if (t3Hit) {
      trade.achievedMilestones.t1 = true;
      trade.achievedMilestones.t2 = true;
      trade.achievedMilestones.t3 = true;
      return this._closeTrade(trade, trade.targets.t3, 'T3_TARGET');
    }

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
      this._log('T2_TRAIL', trade.tradeId, `T2 hit on ${trade.instrument}. SL trailed to T1 (${trade.currentSL}).`, { trade });
    }

    const t1Hit = isLong ? marketPrice >= trade.targets.t1 : marketPrice <= trade.targets.t1;
    if (t1Hit && !trade.achievedMilestones.t1) {
      trade.achievedMilestones.t1 = true;
      const trailed = isLong
        ? Math.max(trade.currentSL, trade.originalEntry)
        : Math.min(trade.currentSL, trade.originalEntry);
      trade.currentSL = trailed;
      trade.timestamps.updatedAt = Date.now();
      actions.push('T1_REACHED_SL_TO_COST');
      this._log('T1_TRAIL', trade.tradeId, `T1 hit on ${trade.instrument}. SL trailed to Entry (${trade.currentSL}).`, { trade });
    }

    if (actions.length) this.persist();
    return { ok: true, actions, trade };
  }

  /**
   * Dual Spot-Driven SL/TP + Option-Strike Exit Progression:
   * - Evaluates SL, T1, T2, T3 strictly on live Index Spot price (`trade.spotTracking`)
   * - Books the actual fill/exit at live Option Strike LTP (`optionLtp`)!
   */
  updateSpotAndOptionPrice(tradeId, spotPrice, optionLtp) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade not active' };
    if (!trade.spotTracking || !Number.isFinite(spotPrice)) {
      return Number.isFinite(optionLtp) ? this.updateMarketPrice(tradeId, optionLtp) : { ok: false, reason: 'Invalid prices' };
    }

    const st = trade.spotTracking;
    const isSpotLong = (trade.underlyingDirection || trade.direction) === 'LONG';
    const exitOptPx = Number.isFinite(optionLtp) && optionLtp > 0 ? optionLtp : (trade.lastMarkedPrice || trade.originalEntry);
    trade.lastMarkedPrice = exitOptPx;
    st.lastSpot = spotPrice;
    const actions = [];

    // 1. Check Spot SL first (conservative protection)
    const spotSlHit = isSpotLong ? spotPrice <= st.currentSpotSL : spotPrice >= st.currentSpotSL;
    if (spotSlHit) {
      const reason = trade.achievedMilestones.t1 ? 'SPOT_TRAILING_SL_HIT' : 'SPOT_SL_HIT';
      return this._closeTrade(trade, exitOptPx, reason);
    }

    // 2. Check Spot T3 -> Full exit of Option Strike at live Option LTP
    const spotT3Hit = isSpotLong ? spotPrice >= st.spotTargets.t3 : spotPrice <= st.spotTargets.t3;
    if (spotT3Hit) {
      trade.achievedMilestones.t1 = true;
      trade.achievedMilestones.t2 = true;
      trade.achievedMilestones.t3 = true;
      return this._closeTrade(trade, exitOptPx, 'SPOT_T3_TARGET');
    }

    // 3. Check Spot T2 -> Trail Spot SL to Spot T1 & Option SL to Option T1
    const spotT2Hit = isSpotLong ? spotPrice >= st.spotTargets.t2 : spotPrice <= st.spotTargets.t2;
    if (spotT2Hit && !trade.achievedMilestones.t2) {
      trade.achievedMilestones.t1 = true;
      trade.achievedMilestones.t2 = true;
      st.currentSpotSL = isSpotLong
        ? Math.max(st.currentSpotSL, st.spotTargets.t1)
        : Math.min(st.currentSpotSL, st.spotTargets.t1);
      trade.currentSL = Math.max(trade.currentSL, trade.targets.t1);
      trade.timestamps.updatedAt = Date.now();
      actions.push('T2_REACHED_SL_TO_T1');
      this._log('T2_TRAIL', trade.tradeId, `Spot T2 (${st.spotTargets.t2}) hit on ${trade.underlying}. Spot SL trailed to T1 (${st.currentSpotSL}).`, { trade });
    }

    // 4. Check Spot T1 -> Trail Spot SL to Spot Entry Cost & Option SL to Option Cost
    const spotT1Hit = isSpotLong ? spotPrice >= st.spotTargets.t1 : spotPrice <= st.spotTargets.t1;
    if (spotT1Hit && !trade.achievedMilestones.t1) {
      trade.achievedMilestones.t1 = true;
      st.currentSpotSL = isSpotLong
        ? Math.max(st.currentSpotSL, st.spotEntry)
        : Math.min(st.currentSpotSL, st.spotEntry);
      trade.currentSL = Math.max(trade.currentSL, trade.originalEntry);
      trade.timestamps.updatedAt = Date.now();
      actions.push('T1_REACHED_SL_TO_COST');
      this._log('T1_TRAIL', trade.tradeId, `Spot T1 (${st.spotTargets.t1}) hit on ${trade.underlying}. Spot SL trailed to Cost (${st.currentSpotSL}).`, { trade });
    }

    if (actions.length) this.persist();
    return { ok: true, actions, trade };
  }

  handleSignalDuringOpenTrade(tradeId, newSignal) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'No active trade found.' };
    if (!newSignal || !newSignal.confirmed) return { ok: false, reason: 'Signal must be confirmed.' };

<<<<<<< HEAD
    // CRITICAL: For Index Option positions (e.g. LONG PE when underlying Spot is SHORT),
    // compare against underlyingDirection so PE->PE is same-direction and PE->CE is opposite reversal!
    const effectiveDir = trade.underlyingDirection || trade.direction;

    if (newSignal.direction === effectiveDir) {
=======
    if (newSignal.direction === trade.direction) {
>>>>>>> 3b6210e7e0bac20bef716ba7a28d3bd31d770dde
      const check = validateTradeLevels(newSignal.direction, newSignal.entry, newSignal.sl, newSignal.t1, newSignal.t2, newSignal.t3);
      if (!check.ok) {
        this._log('UPDATE_REJECTED', trade.tradeId, `Rejected same-direction update: ${check.reason}`);
        return { ok: false, action: 'REJECTED', reason: check.reason };
      }

      // If this is a Spot-tracked Option position and newSignal is in Spot points, update spotTracking safely
      // WITHOUT overwriting Option-premium SL/Targets with Spot index prices!
      if (trade.spotTracking && trade.underlying && newSignal.instrument === trade.underlying) {
        const st = trade.spotTracking;
        const isSpotLong = effectiveDir === 'LONG';
        let minSpotSL = st.currentSpotSL;
        if (trade.achievedMilestones.t1) {
          minSpotSL = isSpotLong ? Math.max(minSpotSL, st.spotEntry) : Math.min(minSpotSL, st.spotEntry);
        }
        if (trade.achievedMilestones.t2) {
          minSpotSL = isSpotLong ? Math.max(minSpotSL, st.spotTargets.t1) : Math.min(minSpotSL, st.spotTargets.t1);
        }
        st.currentSpotSL = isSpotLong ? Math.max(minSpotSL, newSignal.sl) : Math.min(minSpotSL, newSignal.sl);
        const nextSpotTargets = {
          t1: trade.achievedMilestones.t1 ? st.spotTargets.t1 : newSignal.t1,
          t2: trade.achievedMilestones.t2 ? st.spotTargets.t2 : newSignal.t2,
          t3: newSignal.t3
        };
        const spotOrderOk = isSpotLong
          ? (nextSpotTargets.t1 < nextSpotTargets.t2 && nextSpotTargets.t2 < nextSpotTargets.t3)
          : (nextSpotTargets.t1 > nextSpotTargets.t2 && nextSpotTargets.t2 > nextSpotTargets.t3);
        if (spotOrderOk) st.spotTargets = nextSpotTargets;
        trade.latestSignalId = newSignal.id;
        trade.timestamps.updatedAt = Date.now();
        this._log('PLAN_UPDATED', trade.tradeId, `Same-direction spot signal ${newSignal.id} tightened Spot SL -> ${st.currentSpotSL}.`, { trade });
        this.persist();
        return { ok: true, action: 'UPDATED_SAME_DIRECTION', trade };
      }

      const isLong = trade.direction === 'LONG';
      let minProtectedSL = trade.currentSL;
      if (trade.achievedMilestones.t1) {
        minProtectedSL = isLong ? Math.max(minProtectedSL, trade.originalEntry) : Math.min(minProtectedSL, trade.originalEntry);
      }
      if (trade.achievedMilestones.t2) {
        minProtectedSL = isLong ? Math.max(minProtectedSL, trade.targets.t1) : Math.min(minProtectedSL, trade.targets.t1);
      }
      const tightenedSL = isLong ? Math.max(minProtectedSL, newSignal.sl) : Math.min(minProtectedSL, newSignal.sl);

      const updatedTargets = {
        t1: trade.achievedMilestones.t1 ? trade.targets.t1 : newSignal.t1,
        t2: trade.achievedMilestones.t2 ? trade.targets.t2 : newSignal.t2,
        t3: newSignal.t3
      };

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
      this._log('PLAN_UPDATED', trade.tradeId, `Same-direction signal ${newSignal.id} updated SL -> ${trade.currentSL}, T3 -> ${trade.targets.t3}.`, { trade });
      this.persist();
      return { ok: true, action: 'UPDATED_SAME_DIRECTION', trade };
    }

    trade.status = 'REVERSAL_PENDING';
    trade.pendingOppositeSignal = newSignal;
    trade.timestamps.updatedAt = Date.now();
<<<<<<< HEAD
    this._log('REVERSAL_PENDING', trade.tradeId, `Opposite signal ${newSignal.id} (${newSignal.direction}) detected. Must close existing ${effectiveDir} first.`, { trade });
=======
    this._log('REVERSAL_PENDING', trade.tradeId, `Opposite signal ${newSignal.id} (${newSignal.direction}) detected. Must close existing ${trade.direction} first.`, { trade });
>>>>>>> 3b6210e7e0bac20bef716ba7a28d3bd31d770dde
    this.persist();
    return { ok: true, action: 'REVERSAL_PENDING', trade, requiresCloseFirst: true };
  }

  manualExit(tradeId, exitPrice, reason = 'MANUAL_EXIT') {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade already closed' };
    return this._closeTrade(trade, exitPrice, reason);
  }

  _closeTrade(trade, exitPrice, reason) {
    const isLong = trade.direction === 'LONG';
    const closedQty = trade.remainingQuantity;
    const pnlPerUnit = isLong ? (exitPrice - trade.originalEntry) : (trade.originalEntry - exitPrice);
    trade.realizedPnL = Number((pnlPerUnit * closedQty).toFixed(2));
    trade.remainingQuantity = 0;
    trade.exitPrice = exitPrice;
    trade.exitReason = reason;
    trade.status = 'CLOSED';
    trade.timestamps.closedAt = Date.now();
    trade.timestamps.updatedAt = trade.timestamps.closedAt;
    if (!Array.isArray(trade.executions)) trade.executions = [];
    trade.executions.push({
      orderId: `EXIT_${trade.timestamps.closedAt}`,
      side: isLong ? 'SELL' : 'BUY',
      qty: closedQty,
      price: exitPrice,
      time: trade.timestamps.closedAt,
      tag: reason
    });
    this._log('EXIT', trade.tradeId, `Closed ${trade.instrument} (${reason}) @ ${exitPrice} | Gross P&L: ${trade.realizedPnL}`, { trade, reason });
    this.persist();
    return { ok: true, action: 'CLOSED', reason, trade };
  }

  calcUnrealizedPnL(trade, cmp) {
    if (!trade || trade.status === 'CLOSED' || !Number.isFinite(cmp)) return 0;
    const diff = trade.direction === 'LONG' ? (cmp - trade.originalEntry) : (trade.originalEntry - cmp);
    return Number((diff * trade.remainingQuantity).toFixed(2));
  }

  /* ---------- Bulletproof Local + Mode-Separated Cloudflare D1 Persistence ---------- */

  saveLocalSync() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.storageKey, JSON.stringify({
          modeTag: this.modeTag,
          savedAt: Date.now(),
          trades: this.trades,
          events: this.events
        }));
      }
    } catch (_) {}
  }

  async persist() {
    this.saveLocalSync();

    if (!this.disableWorkerSync && this.workerUrl && typeof fetch === 'function') {
      try {
        const res = await fetch(`${this.workerUrl}/api/trades/sync`, {
          method: 'POST',
          headers: this._headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ mode: this.modeTag, trades: this.trades })
        });
        if (res.ok) {
          const d = await res.json().catch(() => ({}));
          if (d.ok) this.persistenceSource = 'CLOUDFLARE_D1';
        }
      } catch (_) {
        this.persistenceSource = 'LOCAL_STORAGE';
      }
    }
  }

  async restoreAndReconcile() {
    // 1. ALWAYS restore from localStorage FIRST so trades are NEVER lost on reload or unbound D1!
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(this.storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.trades)) this.trades = parsed.trades;
          if (Array.isArray(parsed.events)) this.events = parsed.events;
          this.persistenceSource = this.disableWorkerSync ? 'DEMO_ISOLATED' : 'LOCAL_STORAGE';
        }
      } catch (_) {}
    }

    // 2. Merge with Cloudflare D1 ONLY when D1 is genuinely bound and returns trades for THIS mode
    if (!this.disableWorkerSync && this.workerUrl && typeof fetch === 'function') {
      try {
        const res = await fetch(`${this.workerUrl}/api/trades?mode=${encodeURIComponent(this.modeTag)}`, {
          cache: 'no-store',
          headers: this._headers()
        });
        if (res.ok) {
          const data = await res.json();
          const d1Active = data.d1Bound !== false && !data.warning;
          if (d1Active && Array.isArray(data.trades)) {
            if (data.trades.length > 0) {
              // Merge by tradeId keeping newest updatedAt (never lose local unsynced trades)
              const byId = new Map();
              for (const t of this.trades) byId.set(t.tradeId, t);
              for (const rt of data.trades) {
                const existing = byId.get(rt.tradeId);
                const rTs = rt.timestamps?.updatedAt || 0;
                const lTs = existing?.timestamps?.updatedAt || 0;
                if (!existing || rTs >= lTs) byId.set(rt.tradeId, rt);
              }
              this.trades = Array.from(byId.values()).sort((a, b) => (b.timestamps?.openedAt || 0) - (a.timestamps?.openedAt || 0));
              this.saveLocalSync();
            } else if (this.trades.length > 0) {
              // Push existing local trades up to empty bound D1
              this.persist();
            }
            this.persistenceSource = 'CLOUDFLARE_D1';
          }
        }
      } catch (_) {}
    }

    return {
      source: this.persistenceSource,
      openCount: this.getOpenTrades().length,
      totalCount: this.trades.length
    };
  }

  /**
   * Completely clear ONLY this mode's trade data (Demo / Paper / Live stay 100% isolated).
   */
  async clearAllData({ clearWorkerD1 = false } = {}) {
    this.trades = [];
    this.events = [];
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(this.storageKey);
    } catch (_) {}

    if (clearWorkerD1 && !this.disableWorkerSync && this.workerUrl && typeof fetch === 'function') {
      try {
        await fetch(`${this.workerUrl}/api/trades/clear`, {
          method: 'POST',
          headers: this._headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ mode: this.modeTag })
        });
      } catch (_) {}
    }
    return { ok: true, mode: this.modeTag };
  }
}
