// js/execution-engine.js
// Phase 3: Unified Execution Engine (Paper + Live Broker Gateway),
// Option Contract Resolution, 15-Step Automatic Reversal State Machine, Emergency Controls

import {
  DEFAULT_RISK_CONFIG,
  calculateTradeQuantity,
  checkRiskControls,
  applySpreadAndSlippage,
  estimateTransactionCosts
} from './quantity-risk.js';

const EXEC_STATE_KEY = 'st_pro_exec_state_v3';

/**
 * Paper Broker Adapter — genuine simulation with bid/ask spread, slippage,
 * brokerage/taxes, partial-fill simulation support, and clear PAPER tagging.
 */
export class PaperBrokerAdapter {
  constructor(riskCfg) {
    this.mode = 'PAPER';
    this.riskCfg = riskCfg;
    this.orders = new Map();
    this.positions = new Map(); // symbol -> netQty
    this.simulatePartialFillOnce = false;
    this.simulateExitFailureOnce = false;
    this.disconnected = false;
  }

  async placeOrder({ symbol, side, quantity, referencePrice, orderTag }) {
    if (this.disconnected) return { ok: false, status: 'FAILED', reason: 'Simulated broker disconnected.' };
    if (side === 'SELL' && this.simulateExitFailureOnce) {
      this.simulateExitFailureOnce = false;
      return { ok: false, status: 'REJECTED', reason: 'Simulated exit order rejection.' };
    }

    const orderId = `PAPER_ORD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const fillPrice = applySpreadAndSlippage(referencePrice, side, this.riskCfg);

    let filledQty = quantity;
    let status = 'COMPLETE';
    if (this.simulatePartialFillOnce && quantity > 1) {
      this.simulatePartialFillOnce = false;
      filledQty = Math.floor(quantity / 2);
      status = 'PARTIAL';
    }

    const curPos = this.positions.get(symbol) || 0;
    const nextPos = side === 'BUY' ? curPos + filledQty : Math.max(0, curPos - filledQty);
    this.positions.set(symbol, nextPos);

    const order = {
      orderId,
      mode: 'PAPER',
      symbol,
      side,
      requestedQty: quantity,
      filledQty,
      pendingQty: quantity - filledQty,
      fillPrice,
      status,
      orderTag,
      timestamp: Date.now()
    };
    this.orders.set(orderId, order);
    return { ok: true, ...order };
  }

  async cancelOrder(orderId) {
    const ord = this.orders.get(orderId);
    if (!ord) return { ok: false, reason: 'Order not found' };
    ord.status = 'CANCELLED';
    ord.pendingQty = 0;
    return { ok: true, orderId };
  }

  async getOrderStatus(orderId) {
    return this.orders.get(orderId) || null;
  }

  async getPositions() {
    if (this.disconnected) throw new Error('Broker disconnected');
    return Array.from(this.positions.entries()).map(([symbol, qty]) => ({ symbol, qty }));
  }
}

/**
 * Live Broker Gateway Adapter — routes ALL broker API calls through the Cloudflare Worker.
 * NEVER stores broker API secrets in frontend JavaScript or GitHub.
 */
export class LiveBrokerWorkerAdapter {
  constructor(workerUrl, brokerName = 'UPSTOX') {
    this.mode = 'LIVE';
    this.workerUrl = (workerUrl || '').replace(/\/+$/, '');
    this.brokerName = brokerName;
  }

  async _call(path, payload = null, method = 'POST') {
    if (!this.workerUrl) {
      return { ok: false, status: 'FAILED', reason: 'Cloudflare Worker URL not configured for Live Broker Gateway.' };
    }
    try {
      const res = await fetch(`${this.workerUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify({ broker: this.brokerName, ...payload }) : undefined
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, status: 'FAILED', reason: data.error || `HTTP ${res.status}` };
      return { ok: true, mode: 'LIVE', ...data };
    } catch (err) {
      return { ok: false, status: 'FAILED', reason: `Broker gateway unreachable: ${err.message}` };
    }
  }

  placeOrder(params) { return this._call('/api/broker/order', params, 'POST'); }
  cancelOrder(orderId) { return this._call('/api/broker/cancel', { orderId }, 'POST'); }
  getOrderStatus(orderId) { return this._call(`/api/broker/order-status?orderId=${encodeURIComponent(orderId)}`, null, 'GET'); }
  async getPositions() {
    const res = await this._call('/api/broker/positions', null, 'GET');
    if (!res.ok) throw new Error(res.reason || 'Failed to retrieve broker positions');
    return res.positions || [];
  }
}

/**
 * Resolve execution instrument for Indices vs Stocks vs Options.
 * Indices are NEVER directly traded; they map to a configured option contract with independent option-premium levels.
 */
export function resolveExecutionContract(signal, instrument, optionQuote = null) {
  if (instrument.category === 'INDEX') {
    if (!optionQuote || !Number.isFinite(optionQuote.premium) || optionQuote.premium <= 0) {
      return {
        ok: false,
        reason: `Index ${instrument.symbol} is not directly tradable. Supply a valid option contract quote (CE/PE premium) to execute.`
      };
    }
    const optType = signal.direction === 'LONG' ? 'CE' : 'PE';
    const optSL = Number.isFinite(optionQuote.sl) ? optionQuote.sl : Number((optionQuote.premium * 0.85).toFixed(2));
    const risk = Math.max(1, Number((optionQuote.premium - optSL).toFixed(2)));
    return {
      ok: true,
      execInstrument: {
        symbol: optionQuote.contractSymbol || `${instrument.symbol}_${signal.refStrike}${optType}`,
        underlying: instrument.symbol,
        category: 'INDEX_OPT',
        exchange: instrument.exchange === 'BSE' ? 'BFO' : 'NFO',
        lotSize: optionQuote.lotSize || instrument.lotSize,
        optionType: optType,
        strike: optionQuote.strike || signal.refStrike,
        expiry: optionQuote.expiry || instrument.expiry
      },
      // Option buying is always LONG on the CE or PE premium, independent of underlying NIFTY points
      execDirection: 'LONG',
      execSide: 'BUY',
      entryPrice: optionQuote.premium,
      slPrice: optSL,
      t1: Number((optionQuote.premium + risk * 1.0).toFixed(2)),
      t2: Number((optionQuote.premium + risk * 2.0).toFixed(2)),
      t3: Number((optionQuote.premium + risk * 3.0).toFixed(2))
    };
  }

  return {
    ok: true,
    execInstrument: instrument,
    execDirection: signal.direction,
    execSide: signal.direction === 'LONG' ? 'BUY' : 'SELL',
    entryPrice: signal.entry,
    slPrice: signal.sl,
    t1: signal.t1,
    t2: signal.t2,
    t3: signal.t3
  };
}

export class UnifiedExecutionEngine {
  constructor(tradeManager, options = {}) {
    this.tradeManager = tradeManager;
    this.riskCfg = { ...DEFAULT_RISK_CONFIG, ...(options.riskCfg || {}) };

    // SAFETY: Paper mode by default; Live mode requires explicit activation and NEVER auto-reactivates on restart
    this.executionMode = 'PAPER';
    this.automationPaused = false;
    this.autoReversalEnabled = true;
    this.signalMaxAgeMs = options.signalMaxAgeMs ?? 5 * 60 * 1000;

    this.paperAdapter = new PaperBrokerAdapter(this.riskCfg);
    this.liveAdapter = new LiveBrokerWorkerAdapter(options.workerUrl || '', options.brokerName || 'UPSTOX');

    this.processedEventIds = new Set();
    this.blockedInstruments = new Set();
    this.executionLogs = [];
    this.dailyStats = this._freshDailyStats();
  }

  _freshDailyStats() {
    return {
      date: new Date(Date.now() + 19800000).toISOString().slice(0, 10),
      tradesToday: 0,
      wins: 0,
      losses: 0,
      realizedPnL: 0,
      totalCharges: 0
    };
  }

  _ensureTodayStats() {
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    if (this.dailyStats.date !== today) this.dailyStats = this._freshDailyStats();
  }

  get activeAdapter() {
    return this.executionMode === 'LIVE' ? this.liveAdapter : this.paperAdapter;
  }

  _log(level, action, message, meta = {}) {
    this.executionLogs.unshift({
      id: `LOG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      mode: this.executionMode,
      level,
      action,
      message,
      meta
    });
    if (this.executionLogs.length > 300) this.executionLogs.length = 300;
    this.saveConfig();
  }

  /* ---------- Mode & Emergency Controls ---------- */

  enableLiveMode(explicitConfirmation = false) {
    if (explicitConfirmation !== true) {
      return { ok: false, reason: 'Live trading requires explicit user confirmation.' };
    }
    this.executionMode = 'LIVE';
    this._log('WARN', 'LIVE_ENABLED', 'LIVE broker execution explicitly activated by user.');
    return { ok: true, mode: 'LIVE' };
  }

  disableLiveMode() {
    this.executionMode = 'PAPER';
    this._log('INFO', 'LIVE_DISABLED', 'Switched back to PAPER trading mode.');
    return { ok: true, mode: 'PAPER' };
  }

  pauseAutomation() {
    this.automationPaused = true;
    this._log('WARN', 'AUTOMATION_PAUSED', 'Automation paused by emergency control.');
  }

  resumeAutomation() {
    this.automationPaused = false;
    this._log('INFO', 'AUTOMATION_RESUMED', 'Automation resumed.');
  }

  async cancelAllPendingOrders() {
    let count = 0;
    for (const [id, ord] of this.paperAdapter.orders.entries()) {
      if (ord.status === 'OPEN' || ord.status === 'PARTIAL') {
        await this.paperAdapter.cancelOrder(id);
        count++;
      }
    }
    this._log('WARN', 'CANCEL_PENDING', `Cancelled ${count} pending orders.`);
    return { ok: true, cancelled: count };
  }

  async exitPosition(tradeId, marketPrice, reason = 'EMERGENCY_EXIT') {
    const trade = this.tradeManager.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade not active' };

    const exitSide = trade.direction === 'LONG' ? 'SELL' : 'BUY';
    const exitOrd = await this.activeAdapter.placeOrder({
      symbol: trade.instrument,
      side: exitSide,
      quantity: trade.remainingQuantity,
      referencePrice: marketPrice,
      orderTag: reason
    });

    if (!exitOrd.ok || exitOrd.filledQty <= 0) {
      this._log('ERROR', 'EXIT_FAILED', `Exit failed for ${trade.instrument}: ${exitOrd.reason}`);
      return { ok: false, reason: exitOrd.reason || 'Exit order failed' };
    }

    if (exitOrd.filledQty < trade.remainingQuantity) {
      trade.remainingQuantity -= exitOrd.filledQty;
      trade.orderIds.push(exitOrd.orderId);
      this._log('WARN', 'PARTIAL_EXIT', `Partial exit filled ${exitOrd.filledQty}, remaining ${trade.remainingQuantity} on ${trade.instrument}.`);
      this.tradeManager.persist();
      return { ok: false, partial: true, remainingQuantity: trade.remainingQuantity, reason: 'Partial exit fill; position still open.' };
    }

    const charges = estimateTransactionCosts(trade.originalEntry, exitOrd.fillPrice, trade.executedQuantity, this.riskCfg);
    const closed = this.tradeManager.manualExit(tradeId, exitOrd.fillPrice, reason);
    if (closed.ok) {
      closed.trade.executionMode = this.executionMode;
      closed.trade.charges = charges;
      closed.trade.netPnL = Number((closed.trade.realizedPnL - charges).toFixed(2));
      this._ensureTodayStats();
      this.dailyStats.realizedPnL = Number((this.dailyStats.realizedPnL + closed.trade.netPnL).toFixed(2));
      this.dailyStats.totalCharges = Number((this.dailyStats.totalCharges + charges).toFixed(2));
      if (closed.trade.netPnL >= 0) this.dailyStats.wins++;
      else this.dailyStats.losses++;
      this.tradeManager.persist();
    }
    this._log('INFO', 'POSITION_EXITED', `Exited ${trade.instrument} @ ${exitOrd.fillPrice} (${reason}) Net P&L: ${closed.trade?.netPnL}`);
    return { ok: true, trade: closed.trade, exitOrder: exitOrd };
  }

  async exitAllPositions(priceLookupFn) {
    const open = this.tradeManager.getOpenTrades();
    const results = [];
    for (const t of open) {
      const px = typeof priceLookupFn === 'function' ? priceLookupFn(t) : t.originalEntry;
      results.push(await this.exitPosition(t.tradeId, px, 'EMERGENCY_EXIT_ALL'));
    }
    this._log('WARN', 'EXIT_ALL', `Emergency Exit All triggered for ${open.length} positions.`);
    return results;
  }

  /* ---------- Unified Signal Execution + 15-Step Automatic Reversal ---------- */

  async processConfirmedSignal(signal, instrument, optionQuote = null, nowMs = Date.now()) {
    this._ensureTodayStats();

    if (this.automationPaused) {
      return { ok: false, reason: 'Automation is paused.' };
    }
    if (!signal || !signal.confirmed) {
      return { ok: false, reason: 'Only closed-candle confirmed signals can be executed.' };
    }

    // Duplicate event protection via unique signal/event ID
    const eventKey = `${signal.id}_${signal.direction}`;
    if (this.processedEventIds.has(eventKey)) {
      return { ok: false, reason: `Duplicate signal event blocked (${eventKey}).` };
    }

    // Signal freshness check
    if (this.signalMaxAgeMs > 0 && Number.isFinite(signal.timestamp) && (nowMs - signal.timestamp) > this.signalMaxAgeMs) {
      return { ok: false, reason: 'Signal is stale and expired before execution.' };
    }

    if (this.blockedInstruments.has(instrument.symbol)) {
      return { ok: false, reason: `New entries temporarily blocked for ${instrument.symbol} during reversal.` };
    }

    // Check if there is an existing active trade on this instrument (or its underlying)
    const existing = this.tradeManager.getOpenTrades().find(
      (t) => t.instrument === instrument.symbol || t.underlying === instrument.symbol
    );

    if (existing) {
      const sameDir = (existing.underlyingDirection || existing.direction) === signal.direction;
      if (sameDir) {
        this.processedEventIds.add(eventKey);
        return this.tradeManager.handleSignalDuringOpenTrade(existing.tradeId, signal);
      }

      // OPPOSITE-DIRECTION SIGNAL -> 15-Step Reversal State Machine
      if (!this.autoReversalEnabled) {
        return { ok: false, reason: 'Opposite signal detected but automatic reversal is disabled.' };
      }
      return this.executeReversalWorkflow(existing, signal, instrument, optionQuote, nowMs);
    }

    // Standard new entry
    const res = await this._openValidatedPosition(signal, instrument, optionQuote);
    if (res.ok) this.processedEventIds.add(eventKey);
    return res;
  }

  /**
   * 15-Step Automatic Opposite-Signal Reversal State Machine
   * CRITICAL: NEVER opens the opposite position while the old position remains open.
   */
  async executeReversalWorkflow(existingTrade, oppositeSignal, instrument, optionQuote, nowMs = Date.now()) {
    const revEventId = `REV_${existingTrade.tradeId}_${oppositeSignal.id}`;
    if (this.processedEventIds.has(revEventId)) {
      return { ok: false, reason: `Duplicate reversal event blocked (${revEventId}).` };
    }

    // Steps 1-4: Validate, mark REVERSAL_PENDING, block new entries on affected instrument
    const mark = this.tradeManager.handleSignalDuringOpenTrade(existingTrade.tradeId, oppositeSignal);
    if (!mark.ok || mark.action !== 'REVERSAL_PENDING') {
      return { ok: false, reason: 'Failed to mark existing trade as REVERSAL_PENDING.' };
    }
    this.blockedInstruments.add(instrument.symbol);
    this._log('INFO', 'REVERSAL_START', `Starting close-first reversal on ${existingTrade.instrument} -> ${oppositeSignal.direction}`, { revEventId });

    try {
      // Step 5: Cancel relevant outstanding entry orders
      await this.cancelAllPendingOrders();

      // Steps 6-7: Submit exit order for complete existing position & handle partial fills
      const exitPriceRef = optionQuote?.exitCurrentPremium ?? oppositeSignal.entry;
      const exitRes = await this.exitPosition(existingTrade.tradeId, exitPriceRef, 'OPPOSITE_SIGNAL_REVERSAL');
      if (!exitRes.ok) {
        this._log('ERROR', 'REVERSAL_ABORTED', `Reversal aborted: old position NOT fully closed (${exitRes.reason}).`);
        return { ok: false, stage: 'EXIT_FAILED', reason: `Reversal aborted: ${exitRes.reason}` };
      }

      // Steps 8-9: Reconcile broker positions & verify old position is 0
      const brokerPositions = await this.activeAdapter.getPositions();
      const stillOpen = brokerPositions.find((p) => p.symbol === existingTrade.instrument && p.qty > 0);
      if (stillOpen || existingTrade.status !== 'CLOSED' || existingTrade.remainingQuantity > 0) {
        this._log('ERROR', 'REVERSAL_RECONCILE_FAIL', `Old position ${existingTrade.instrument} still open in broker reconciliation.`);
        return { ok: false, stage: 'RECONCILE_FAILED', reason: 'Old position still open after exit verification.' };
      }

      // Step 11: Revalidate signal freshness before opening opposite
      if (this.signalMaxAgeMs > 0 && (nowMs - oppositeSignal.timestamp) > this.signalMaxAgeMs) {
        this._log('WARN', 'REVERSAL_STALE', 'Opposite signal became stale after exit. Reversal cancelled.');
        return { ok: false, stage: 'STALE_SIGNAL', reason: 'Opposite signal became stale before new entry.' };
      }

      // Steps 10-14: Fresh quantity, risk checks, execute opposite, new trade ID, SL/target management
      const entryRes = await this._openValidatedPosition(oppositeSignal, instrument, optionQuote, {
        isReversal: true,
        previousTradeId: existingTrade.tradeId
      });

      if (!entryRes.ok) {
        this._log('WARN', 'REVERSAL_ENTRY_REJECTED', `Old position closed safely, but opposite entry rejected: ${entryRes.reason}`);
        return { ok: false, stage: 'NEW_ENTRY_REJECTED', oldClosed: true, reason: entryRes.reason };
      }

      // Step 15: Record completion & emit reversal event
      this.processedEventIds.add(revEventId);
      this._log('INFO', 'REVERSAL_COMPLETE', `Reversal complete: closed ${existingTrade.tradeId}, opened ${entryRes.trade.tradeId} (${entryRes.trade.instrument}).`);
      return { ok: true, action: 'REVERSED', closedTrade: existingTrade, newTrade: entryRes.trade };
    } catch (err) {
      this._log('ERROR', 'REVERSAL_EXCEPTION', `Reversal halted due to broker/system error: ${err.message}`);
      return { ok: false, stage: 'BROKER_ERROR', reason: err.message };
    } finally {
      this.blockedInstruments.delete(instrument.symbol);
    }
  }

  async _openValidatedPosition(signal, instrument, optionQuote, meta = {}) {
    const contract = resolveExecutionContract(signal, instrument, optionQuote);
    if (!contract.ok) {
      this._log('WARN', 'CONTRACT_REJECTED', contract.reason);
      return contract;
    }

    const qtyRes = calculateTradeQuantity({
      instrument: contract.execInstrument,
      entryPrice: contract.entryPrice,
      slPrice: contract.slPrice,
      strategyId: signal.strategyId || 'SUPERTREND_PRO_V2',
      riskCfg: this.riskCfg
    });
    if (!qtyRes.ok) {
      this._log('WARN', 'QTY_REJECTED', qtyRes.reason);
      return qtyRes;
    }

    const riskCheck = checkRiskControls({
      instrument: contract.execInstrument,
      strategyId: signal.strategyId || 'SUPERTREND_PRO_V2',
      requiredCapital: qtyRes.requiredCapital,
      estMaxLoss: qtyRes.estMaxLoss,
      openTrades: this.tradeManager.getOpenTrades(),
      dailyStats: this.dailyStats,
      riskCfg: this.riskCfg
    });
    if (!riskCheck.ok) {
      this._log('WARN', 'RISK_REJECTED', riskCheck.reason);
      return riskCheck;
    }

    const ord = await this.activeAdapter.placeOrder({
      symbol: contract.execInstrument.symbol,
      side: contract.execSide,
      quantity: qtyRes.quantity,
      referencePrice: contract.entryPrice,
      orderTag: meta.isReversal ? 'REVERSAL_ENTRY' : 'SIGNAL_ENTRY'
    });
    if (!ord.ok || ord.filledQty <= 0) {
      this._log('ERROR', 'ORDER_FAILED', `Entry order failed: ${ord.reason}`);
      return { ok: false, reason: ord.reason || 'Entry order failed' };
    }

    const execSignal = {
      ...signal,
      instrument: contract.execInstrument.symbol,
      direction: contract.execDirection,
      entry: ord.fillPrice,
      sl: contract.slPrice,
      t1: contract.t1,
      t2: contract.t2,
      t3: contract.t3
    };

    const opened = this.tradeManager.openTradeFromSignal(execSignal, ord.filledQty, ord.orderId);
    if (!opened.ok) return opened;

    opened.trade.executionMode = this.executionMode;
    opened.trade.underlying = instrument.symbol;
    opened.trade.underlyingDirection = signal.direction;
    opened.trade.quantityMode = qtyRes.mode;
    opened.trade.lots = qtyRes.lots;
    if (meta.previousTradeId) opened.trade.reversedFromTradeId = meta.previousTradeId;

    this.dailyStats.tradesToday++;
    this.tradeManager.persist();
    this._log('INFO', 'ORDER_FILLED', `[${this.executionMode}] Filled ${ord.side} ${ord.symbol} x${ord.filledQty} @ ${ord.fillPrice}`);
    return { ok: true, action: 'EXECUTED', trade: opened.trade, order: ord };
  }

  saveConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        // NOTE: executionMode is intentionally NOT restored as LIVE after restart
        localStorage.setItem(EXEC_STATE_KEY, JSON.stringify({
          riskCfg: this.riskCfg,
          autoReversalEnabled: this.autoReversalEnabled,
          dailyStats: this.dailyStats,
          executionLogs: this.executionLogs.slice(0, 100)
        }));
      }
    } catch (_) {}
  }

  restoreConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(EXEC_STATE_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          if (p.riskCfg) this.riskCfg = { ...DEFAULT_RISK_CONFIG, ...p.riskCfg };
          if (typeof p.autoReversalEnabled === 'boolean') this.autoReversalEnabled = p.autoReversalEnabled;
          if (p.dailyStats) this.dailyStats = p.dailyStats;
          if (Array.isArray(p.executionLogs)) this.executionLogs = p.executionLogs;
        }
      }
    } catch (_) {}
    // Enforce safety invariant: NEVER auto-reactivate LIVE mode on restart
    this.executionMode = 'PAPER';
    this.paperAdapter.riskCfg = this.riskCfg;
  }
}
