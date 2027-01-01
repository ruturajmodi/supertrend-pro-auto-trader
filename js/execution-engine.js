// js/execution-engine.js
// Unified Execution Engine (Demo / Paper / Live Sahi Gateway),
// Option Contract Resolution, 15-Step Automatic Reversal State Machine, Emergency Controls

import {
  DEFAULT_RISK_CONFIG,
  calculateTradeQuantity,
  calculateSpreadLots,
  checkRiskControls,
  applySpreadAndSlippage,
  estimateTransactionCosts,
  estimateSpreadTransactionCosts,
  evaluateSpreadAndLimitGuard,
  evaluateAntiChaseGuard,
  canonicalSignalKey
} from './quantity-risk.js';
import { buildTradeEventNotificationMessages } from './levels-poster.js';

const EXEC_STATE_KEY = 'st_pro_exec_state_v3';

export class PaperBrokerAdapter {
  constructor(riskCfg, modeLabel = 'PAPER') {
    this.mode = modeLabel;
    this.riskCfg = riskCfg;
    this.orders = new Map();
    this.positions = new Map();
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

    const orderId = `${this.mode}_ORD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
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
      mode: this.mode,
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

  async modifyOrder(orderId, patch = {}) {
    const ord = this.orders.get(orderId);
    if (!ord) return { ok: false, reason: 'Order not found' };
    Object.assign(ord, patch, { updatedAt: Date.now() });
    return { ok: true, order: ord };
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

  async getOrderBook() {
    return Array.from(this.orders.values()).sort((a, b) => b.timestamp - a.timestamp);
  }

  async getPositions() {
    if (this.disconnected) throw new Error('Broker disconnected');
    return Array.from(this.positions.entries()).map(([symbol, qty]) => ({ symbol, qty }));
  }
}

/**
 * Live Broker Gateway Adapter — routes ALL Sahi broker API calls through the Cloudflare Worker
 * (and for order mutations, through the configured Static-IP VPS Execution Gateway).
 * NEVER stores broker API secrets in frontend JavaScript.
 */
export class LiveBrokerWorkerAdapter {
  constructor(workerUrl, brokerName = 'SAHI', apiSecret = '') {
    this.mode = 'LIVE';
    this.workerUrl = (workerUrl || '').replace(/\/+$/, '');
    this.brokerName = brokerName;
    this.apiSecret = apiSecret || '';
  }

  async _call(path, payload = null, method = 'POST') {
    if (!this.workerUrl) {
      return { ok: false, status: 'FAILED', reason: 'Cloudflare Worker URL not configured for Live Broker Gateway.' };
    }
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (this.apiSecret) headers['X-API-Key'] = this.apiSecret;
      const res = await fetch(`${this.workerUrl}${path}`, {
        method,
        headers,
        body: payload ? JSON.stringify({ broker: this.brokerName, ...payload }) : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, status: 'FAILED', httpStatus: res.status, reason: data.error || data.reason || `HTTP ${res.status}`, raw: data };
      return { ok: true, mode: 'LIVE', ...data };
    } catch (err) {
      return { ok: false, status: 'FAILED', reason: `Broker gateway unreachable: ${err.message}` };
    }
  }

  placeOrder(params) { return this._call('/api/broker/order', params, 'POST'); }
  modifyOrder(orderId, params) { return this._call('/api/broker/modify', { orderId, ...params }, 'POST'); }
  cancelOrder(orderId) { return this._call('/api/broker/cancel', { orderId }, 'POST'); }
  cancelAllPending() { return this._call('/api/broker/cancel-all', {}, 'POST'); }
  getOrderStatus(orderId) { return this._call(`/api/broker/order-status?orderId=${encodeURIComponent(orderId)}`, null, 'GET'); }
  getOrderBook() { return this._call('/api/broker/orders', null, 'GET'); }
  getTradeBook() { return this._call('/api/broker/trades', null, 'GET'); }
  getFunds() { return this._call('/api/broker/funds', null, 'GET'); }
  getStatus() { return this._call('/api/broker/status', null, 'GET'); }
  async getPositions() {
    const res = await this._call('/api/broker/positions', null, 'GET');
    if (!res.ok) throw new Error(res.reason || 'Failed to retrieve broker positions');
    return res.positions || [];
  }
}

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
    const t1Opt = Number.isFinite(optionQuote.t1) ? optionQuote.t1 : Number((optionQuote.premium + risk * 1.0).toFixed(2));
    const t2Opt = Number.isFinite(optionQuote.t2) ? optionQuote.t2 : Number((optionQuote.premium + risk * 2.0).toFixed(2));
    const t3Opt = Number.isFinite(optionQuote.t3) ? optionQuote.t3 : Number((optionQuote.premium + risk * 3.0).toFixed(2));
    const spotTracking = optionQuote.spotTracking || (
      Number.isFinite(signal.entry) && Number.isFinite(signal.sl) && Number.isFinite(signal.t1)
        ? {
            spotEntry: signal.entry,
            initialSpotSL: signal.sl,
            currentSpotSL: signal.sl,
            spotTargets: { t1: signal.t1, t2: signal.t2, t3: signal.t3 }
          }
        : null
    );
    return {
      ok: true,
      execInstrument: {
        symbol: optionQuote.contractSymbol || `${instrument.symbol}_${signal.refStrike}${optType}`,
        symbolToken: optionQuote.symbolToken || null,
        underlying: instrument.symbol,
        category: 'INDEX_OPT',
        exchange: instrument.exchange === 'BSE' ? 'BFO' : 'NFO',
        lotSize: optionQuote.lotSize || instrument.lotSize,
        optionType: optType,
        strike: optionQuote.strike || signal.refStrike,
        expiry: optionQuote.expiry || instrument.expiry
      },
      execDirection: optionQuote.side === 'SELL' ? 'SHORT' : 'LONG',
      execSide: optionQuote.side === 'SELL' ? 'SELL' : 'BUY',
      entryPrice: optionQuote.premium,
      slPrice: optionQuote.side === 'SELL' ? Number((optionQuote.premium + risk).toFixed(2)) : optSL,
      t1: optionQuote.side === 'SELL' ? Number(Math.max(0.5, optionQuote.premium - risk * 0.5).toFixed(2)) : t1Opt,
      t2: optionQuote.side === 'SELL' ? Number(Math.max(0.5, optionQuote.premium - risk * 0.8).toFixed(2)) : t2Opt,
      t3: optionQuote.side === 'SELL' ? Number(Math.max(0.5, optionQuote.premium - risk * 1.2).toFixed(2)) : t3Opt,
      greeks: optionQuote.greeks || null,
      spotTracking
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
    this.storageKey = options.storageKey || EXEC_STATE_KEY;
    this.defaultMode = options.defaultMode || 'PAPER';
    this.isDemoIsolated = this.defaultMode === 'DEMO';

    // SAFETY: Never auto-activate LIVE mode
    this.executionMode = this.defaultMode;
    this.automationPaused = false;
    this.autoReversalEnabled = true;
    this.signalMaxAgeMs = options.signalMaxAgeMs ?? 25 * 60 * 1000;
    this.sahiStaticIpVerified = Boolean(options.sahiStaticIpVerified || false);
    this.requireStaticIpForLive = options.requireStaticIpForLive ?? false;

    this.paperAdapter = new PaperBrokerAdapter(this.riskCfg, this.isDemoIsolated ? 'DEMO' : 'PAPER');
    this.liveAdapter = new LiveBrokerWorkerAdapter(options.workerUrl || '', options.brokerName || 'SAHI', options.apiSecret || '');
    this.onNotify = typeof options.onNotify === 'function' ? options.onNotify : null;

    this.indexSpotOnly = Boolean(options.indexSpotOnly || false);
    this.allowedTradeInstruments = Array.isArray(options.allowedTradeInstruments)
      ? new Set(options.allowedTradeInstruments)
      : null;

    this.processedEventIds = new Set();
    this.inFlightSignalKeys = new Set();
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
    if (this.tradeManager && typeof this.tradeManager.getTodayAuthoritativeStats === 'function') {
      const auth = this.tradeManager.getTodayAuthoritativeStats();
      this.dailyStats.date = auth.date;
      this.dailyStats.tradesToday = auth.normalTradesToday;
      this.dailyStats.realizedPnL = auth.realizedPnL;
      this.dailyStats.totalCharges = auth.totalCharges;
      this.dailyStats.wins = auth.wins;
      this.dailyStats.losses = auth.losses;
      this.dailyStats.overallRealizedNet = auth.overallRealizedNet;
      this.dailyStats.peakTodayNet = Math.max(Number(this.dailyStats.peakTodayNet || 0), auth.peakTodayNet);
      this.dailyStats.consecutiveLossesToday = auth.consecutiveLossesToday;
      this.dailyStats.lastLossClosedAt = auth.lastLossClosedAt;
    }
  }

  get activeAdapter() {
    if (this.isDemoIsolated) return this.paperAdapter;
    return this.executionMode === 'LIVE' ? this.liveAdapter : this.paperAdapter;
  }

  _emitNotification(type, title, body, eventId = null, telegramHtml = '', replyMarkup = null) {
    if (!this.onNotify) return;
    try {
      this.onNotify({ eventId: eventId || `${type}_${Date.now()}`, type, title, body, telegramHtml, replyMarkup, localOnly: this.isDemoIsolated });
    } catch (_) {}
  }

  _emitFormattedTradeEvent(type, eventKind, trade, extra = {}, eventId = null) {
    this._ensureTodayStats();
    const startCap = Number(this.riskCfg?.availableCapital) || 200000;
    const overallNet = Number(this.dailyStats?.overallRealizedNet || 0);
    const fmt = buildTradeEventNotificationMessages({
      eventKind,
      trade,
      todayNet: this.dailyStats?.realizedPnL ?? 0,
      overallEquity: Number((startCap + overallNet).toFixed(2)),
      activeCount: this.tradeManager.getOpenTrades().length,
      maxOpen: this.riskCfg?.maxOpenPositions || 3,
      tradesToday: this.dailyStats?.tradesToday ?? 0,
      maxDailyTrades: this.riskCfg?.maxDailyTrades || 15,
      mode: this.executionMode,
      ...extra
    });
    let replyMarkup = null;
    if (trade?.tradeId && trade.status !== 'CLOSED') {
      if (eventKind === 'ENTRY' || eventKind === 'ENTRY_SPREAD') {
        replyMarkup = { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${trade.tradeId}` }, { text: '🛡️ SL → Cost', callback_data: `slbe:${trade.tradeId}` }]] };
      } else if (['T1_PARTIAL', 'T1_TRAIL', 'T2', 'T3_MANUAL', 'HZ_2X', 'HZ_4X'].includes(eventKind)) {
        replyMarkup = { inline_keyboard: [[{ text: '💰 Book Now', callback_data: `book:${trade.tradeId}` }, { text: '💰 Book 50%', callback_data: `book50:${trade.tradeId}` }]] };
      }
    }
    this._emitNotification(type, fmt.title, fmt.body, eventId || `${eventKind}_${trade.tradeId}`, fmt.telegramHtml, replyMarkup);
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

  enableLiveMode(explicitConfirmation = false, options = {}) {
    if (this.isDemoIsolated) {
      return { ok: false, reason: 'Demo engine is strictly isolated and can never enable Live trading.' };
    }
    if (explicitConfirmation !== true) {
      return { ok: false, reason: 'Live trading requires explicit user confirmation.' };
    }
    const enforceIp = options.requireStaticIp ?? this.requireStaticIpForLive;
    const ipVerified = options.sahiStaticIpVerified ?? this.sahiStaticIpVerified;
    if (enforceIp && !ipVerified) {
      return {
        ok: false,
        reason: 'Sahi Live execution blocked: registered Static IP gateway has not been verified in Worker /api/health.'
      };
    }
    this.executionMode = 'LIVE';
    this._log('WARN', 'LIVE_ENABLED', 'LIVE broker execution explicitly activated by user.');
    return { ok: true, mode: 'LIVE' };
  }

  disableLiveMode() {
    this.executionMode = this.isDemoIsolated ? 'DEMO' : 'PAPER';
    this._log('INFO', 'LIVE_DISABLED', `Switched back to ${this.executionMode} trading mode.`);
    return { ok: true, mode: this.executionMode };
  }

  pauseAutomation() {
    this.automationPaused = true;
    this._log('WARN', 'AUTOMATION_PAUSED', 'Automation paused by emergency control.');
    this._emitNotification('AUTOMATION_PAUSE', 'Automation Paused', 'All automated entries have been paused by user/emergency control.');
  }

  resumeAutomation() {
    this.automationPaused = false;
    this._log('INFO', 'AUTOMATION_RESUMED', 'Automation resumed.');
  }

  async cancelAllPendingOrders() {
    if (this.executionMode === 'LIVE' && !this.isDemoIsolated) {
      const liveRes = await this.liveAdapter.cancelAllPending();
      this._log(liveRes.ok ? 'WARN' : 'ERROR', 'CANCEL_PENDING_LIVE', liveRes.ok ? 'Requested broker cancel of pending orders.' : `Live cancel failed: ${liveRes.reason}`);
      return { ok: liveRes.ok, cancelled: liveRes.cancelled || 0, brokerResponse: liveRes };
    }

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

  /**
   * Evaluate live/simulated market price tick on an active trade, reconciling charges, dailyStats, and notifications.
   */
  evaluatePriceTick(tradeId, marketPrice) {
    const res = this.tradeManager.updateMarketPrice(tradeId, marketPrice);
    if (!res.ok) return res;

    if (res.actions?.includes('T1_REACHED_SL_TO_COST')) {
      this._emitNotification('T1', `T1 Hit: ${res.trade.instrument}`, `SL trailed to Entry (${res.trade.currentSL})`, `T1_${tradeId}`);
    }
    if (res.actions?.includes('T2_REACHED_SL_TO_T1')) {
      this._emitNotification('T2', `T2 Hit: ${res.trade.instrument}`, `SL trailed to T1 (${res.trade.currentSL})`, `T2_${tradeId}`);
    }
    if (res.action === 'CLOSED' && res.trade) {
      const t = res.trade;
      const charges = estimateTransactionCosts(t.originalEntry, t.exitPrice, t.executedQuantity, this.riskCfg, t.underlying === 'SENSEX' ? 'BSE' : 'NSE');
      t.charges = charges;
      t.netPnL = Number((t.realizedPnL - charges).toFixed(2));
      this._ensureTodayStats();
      this.dailyStats.realizedPnL = Number((this.dailyStats.realizedPnL + t.netPnL).toFixed(2));
      this.dailyStats.totalCharges = Number((this.dailyStats.totalCharges + charges).toFixed(2));
      if (t.netPnL >= 0) this.dailyStats.wins++;
      else this.dailyStats.losses++;
      this.tradeManager.persist();
      this.saveConfig();

      const evtType = res.reason === 'T3_TARGET' ? 'T3' : 'SL_HIT';
      this._emitNotification(evtType, `${res.reason}: ${t.instrument}`, `Closed @ ${t.exitPrice} | Net P&L: Rs ${t.netPnL}`, `CLOSE_${tradeId}`);
      if (this.dailyStats.realizedPnL <= -Math.abs(this.riskCfg.maxDailyLoss)) {
        this._emitNotification('DAILY_LOSS_LIMIT', 'Daily Loss Limit Breached', `Net P&L Rs ${this.dailyStats.realizedPnL} reached limit -Rs ${this.riskCfg.maxDailyLoss}`);
      }
    }
    return res;
  }


  /**
   * Evaluate live Index Spot + live Option Strike LTP for dual Spot-SL/TP option trades.
   */
  async checkProfitLockGuard(liveUnrealized = 0, getMarkFn = null) {
    this._ensureTodayStats();
    if (!this.riskCfg?.profitLockEnabled) return false;
    const trig = Number(this.riskCfg.profitLockTriggerINR) || 0;
    const floor = Number(this.riskCfg.profitLockFloorINR) || 0;
    if (trig <= 0) return false;
    const curTotal = Number(((this.dailyStats.realizedPnL || 0) + (Number(liveUnrealized) || 0)).toFixed(2));
    if (curTotal > (this.dailyStats.peakTodayNet || 0)) this.dailyStats.peakTodayNet = curTotal;
    if (!this.dailyStats.profitLockedToday && (this.dailyStats.peakTodayNet || 0) >= trig && curTotal <= floor) {
      this.dailyStats.profitLockedToday = true;
      this.saveConfig();
      const openList = this.tradeManager.getOpenTrades();
      for (const t of openList) {
        const px = typeof getMarkFn === 'function' ? getMarkFn(t) : (t.lastMarkedPrice || t.originalEntry);
        if (t.structureType === 'SPREAD') await this.exitSpreadPosition(t.tradeId, 'PROFIT_SHIELD_LOCK');
        else await this.exitPosition(t.tradeId, px, 'PROFIT_SHIELD_LOCK');
      }
      this._emitNotification(
        'DAILY_LOSS_LIMIT',
        `🛡️ DAILY PROFIT SHIELD TRIGGERED (+₹${Math.round(curTotal)})`,
        `Peak ₹${Math.round(this.dailyStats.peakTodayNet)} → Floor ₹${Math.round(floor)} locked. Open positions squared off & entries paused for today.`,
        `PLOCK_${this.dailyStats.date}`
      );
      return true;
    }
    return false;
  }

  evaluateSpotAndOptionTick(tradeId, spotPrice, optionLtp, tickOpts = {}) {
    const res = this.tradeManager.updateSpotAndOptionPrice(tradeId, spotPrice, optionLtp, { manualT3Book: Boolean(this.riskCfg?.manualT3Book), ...tickOpts });
    if (!res.ok) return res;
    const lpPart = res.trade?._lastPartial || {};
    if (res.actions?.includes('HZ_2X_FREE_ROLL')) {
      this._emitFormattedTradeEvent('T1', 'HZ_2X', res.trade, { price: optionLtp, spotPrice, bookedQty: lpPart.qty || 0, bookedPnl: lpPart.pnl || 0 }, `HZ2X_${tradeId}`);
    }
    if (res.actions?.includes('HZ_4X_PARTIAL')) {
      this._emitFormattedTradeEvent('T2', 'HZ_4X', res.trade, { price: optionLtp, spotPrice, bookedQty: lpPart.qty || 0, bookedPnl: lpPart.pnl || 0 }, `HZ4X_${tradeId}`);
    }
    if (res.actions?.includes('T1_PARTIAL_BOOK_50')) {
      this._emitFormattedTradeEvent('T1', 'T1_PARTIAL', res.trade, { price: optionLtp, spotPrice, bookedQty: lpPart.qty || 0, bookedPnl: lpPart.pnl || 0 }, `T1P_${tradeId}`);
    } else if (res.actions?.includes('T1_REACHED_SL_TO_COST')) {
      this._emitFormattedTradeEvent('T1', 'T1_TRAIL', res.trade, { price: optionLtp, spotPrice }, `T1_${tradeId}`);
    }
    if (res.actions?.includes('T2_REACHED_SL_TO_T1')) {
      this._emitFormattedTradeEvent('T2', 'T2', res.trade, { price: optionLtp, spotPrice }, `T2_${tradeId}`);
    }
    if (res.actions?.includes('T3_REACHED_MANUAL_BOOK')) {
      this._emitFormattedTradeEvent('T3', 'T3_MANUAL', res.trade, { price: optionLtp, spotPrice }, `T3M_${tradeId}`);
    }
    if (res.action === 'CLOSED' && res.trade) {
      const t = res.trade;
      const charges = estimateTransactionCosts(t.originalEntry, t.exitPrice, t.executedQuantity, this.riskCfg, t.underlying === 'SENSEX' ? 'BSE' : 'NSE');
      t.charges = charges;
      t.netPnL = Number((t.realizedPnL - charges).toFixed(2));
      this._ensureTodayStats();
      this.dailyStats.realizedPnL = Number((this.dailyStats.realizedPnL + t.netPnL).toFixed(2));
      this.dailyStats.totalCharges = Number((this.dailyStats.totalCharges + charges).toFixed(2));
      if (t.netPnL >= 0) this.dailyStats.wins++; else this.dailyStats.losses++;
      if (this.executionMode !== 'LIVE' && this.paperAdapter?.positions) {
        const curQty = this.paperAdapter.positions.get(t.instrument) || 0;
        const remQty = Math.max(0, curQty - (t.executedQuantity || 0));
        if (remQty <= 0) this.paperAdapter.positions.delete(t.instrument);
        else this.paperAdapter.positions.set(t.instrument, remQty);
      }
      this.tradeManager.persist();
      this.saveConfig();

      const evtType = /(T3|T1_BOOKED|HZ_TRAIL|FREE_ROLL)/i.test(String(res.reason || '')) ? 'T3' : 'SL_HIT';
      this._emitFormattedTradeEvent(evtType, 'CLOSED', t, { price: t.exitPrice, spotPrice, reason: res.reason }, `CLOSE_${tradeId}`);
    }
    return res;
  }

  async exitPosition(tradeId, marketPrice, reason = 'EMERGENCY_EXIT') {
    const trade = this.tradeManager.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade not active' };
    if (trade.structureType === 'SPREAD') return this.exitSpreadPosition(tradeId, reason);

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
      this._emitNotification('REJECTED_ORDER', `Exit Failed: ${trade.instrument}`, exitOrd.reason || 'Exit rejected by broker');
      return { ok: false, reason: exitOrd.reason || 'Exit order failed', brokerResponse: exitOrd };
    }

    if (exitOrd.filledQty < trade.remainingQuantity) {
      trade.remainingQuantity -= exitOrd.filledQty;
      trade.orderIds.push(exitOrd.orderId);
      this._log('WARN', 'PARTIAL_EXIT', `Partial exit filled ${exitOrd.filledQty}, remaining ${trade.remainingQuantity} on ${trade.instrument}.`);
      this.tradeManager.persist();
      return { ok: false, partial: true, remainingQuantity: trade.remainingQuantity, reason: 'Partial exit fill; position still open.', brokerResponse: exitOrd };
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
      this.saveConfig();
    }
    this._log('INFO', 'POSITION_EXITED', `Exited ${trade.instrument} @ ${exitOrd.fillPrice} (${reason}) Net P&L: ${closed.trade?.netPnL}`);
    this._emitNotification('EXIT', `Trade Closed: ${trade.instrument}`, `${reason} @ ${exitOrd.fillPrice} | Net Rs ${closed.trade?.netPnL}`, `EXIT_${tradeId}`);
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

  setTradeInstrumentScope({ indexSpotOnly = true, allowedSymbols = [] } = {}) {
    this.indexSpotOnly = Boolean(indexSpotOnly);
    this.allowedTradeInstruments = Array.isArray(allowedSymbols) ? new Set(allowedSymbols) : null;
  }

  isInstrumentAllowedForTrade(instrument) {
    if (!instrument || !instrument.symbol) {
      return { ok: false, reason: 'Missing instrument metadata.' };
    }
    if (this.indexSpotOnly) {
      if (instrument.category !== 'INDEX' || instrument.symbol === 'INDIAVIX') {
        return {
          ok: false,
          reason: `Trading restricted to Index Spot only — ${instrument.symbol} (${instrument.category}) is view/analysis only.`
        };
      }
    }
    if (this.allowedTradeInstruments !== null) {
      if (this.allowedTradeInstruments.size === 0) {
        return {
          ok: false,
          reason: 'No instruments selected in Trading Instruments list. Select at least one Index Spot (e.g. NIFTY, SENSEX).'
        };
      }
      if (!this.allowedTradeInstruments.has(instrument.symbol)) {
        const listStr = Array.from(this.allowedTradeInstruments).join(', ');
        return {
          ok: false,
          reason: `${instrument.symbol} is not in your active Trading Instruments list (${listStr}).`
        };
      }
    }
    return { ok: true };
  }

  hasSignalBeenExecuted(signal, fallbackSymbol = '') {
    if (!signal) return false;
    const canonKey = canonicalSignalKey(signal, fallbackSymbol);
    const legacyKey = `${signal.id}_${signal.direction}`;
    if (this.inFlightSignalKeys.has(canonKey)) return true;
    if (this.processedEventIds.has(canonKey) || this.processedEventIds.has(legacyKey)) return true;
    return this.tradeManager.trades.some((t) => {
      if (!t) return false;
      if (signal.id && t.latestSignalId === signal.id) return true;
      if (canonKey && t.canonicalSignalKey === canonKey) return true;
      if (canonKey && t.latestSignalId && t.underlying) {
        const tDir = t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction);
        const tStrat = String(t.strategyId || 'SUPERTREND_PRO_V2').toUpperCase();
        if (String(t.underlying).toUpperCase() === String(signal.instrument || fallbackSymbol || '').toUpperCase() &&
            tDir === signal.direction &&
            tStrat === String(signal.strategyId || 'SUPERTREND_PRO_V2').toUpperCase() &&
            String(t.latestSignalId).includes(`_${signal.timestamp}_`)) {
          return true;
        }
      }
      return false;
    });
  }

  async processConfirmedSignal(signal, instrument, optionQuote = null, nowMs = Date.now(), execOpts = {}) {
    this._ensureTodayStats();
    const isManual = Boolean(execOpts?.isManual);
    const allowMultiple = Boolean(execOpts?.allowMultiple);
    const forceReplace = Boolean(execOpts?.forceReplace);

    if (!isManual && this.automationPaused) {
      return { ok: false, reason: 'Automation is paused.' };
    }
    if (!signal || !signal.confirmed) {
      return { ok: false, reason: 'Only closed-candle confirmed signals can be executed.' };
    }

    const scopeCheck = this.isInstrumentAllowedForTrade(instrument);
    if (!scopeCheck.ok) {
      return scopeCheck;
    }

    const canonKey = canonicalSignalKey(signal, instrument.symbol);
    const eventKey = `${signal.id}_${signal.direction}`;
    if (!isManual && this.hasSignalBeenExecuted(signal, instrument.symbol)) {
      this.processedEventIds.add(canonKey);
      this.processedEventIds.add(eventKey);
      return { ok: false, reason: `Duplicate signal blocked (1 Signal = Max 1 Trade: ${canonKey}).` };
    }

    if (!isManual) {
      const chase = evaluateAntiChaseGuard({
        signal,
        liveSpot: execOpts?.liveSpot ?? null,
        liveOptPx: optionQuote?.ask || optionQuote?.premium || null,
        refOptPx: execOpts?.refOptPx ?? null,
        nowMs,
        riskCfg: this.riskCfg
      });
      if (!chase.ok) {
        this.processedEventIds.add(canonKey);
        this.saveConfig();
        this._log('WARN', chase.code || 'ANTI_CHASE_BLOCK', `${instrument.symbol}: ${chase.reason}`);
        return { ok: false, code: chase.code, reason: chase.reason };
      }
    }

    if (this.blockedInstruments.has(instrument.symbol)) {
      return { ok: false, reason: `New entries temporarily blocked for ${instrument.symbol} during reversal.` };
    }

    this.inFlightSignalKeys.add(canonKey);

    // NEVER KEEP OPPOSITE TRADES OPEN: Close ALL open opposite-direction positions (Single Opt & Directional Spreads)
    // on this underlying before entering the new direction!
    const openOnSymbol = this.tradeManager.getOpenTrades().filter(
      (t) => t.instrument === instrument.symbol || t.underlying === instrument.symbol
    );
    const oppositeTrades = openOnSymbol.filter((t) => {
      if (t.structureType === 'SPREAD' && t.spreadMeta?.bias === 'NEUTRAL') return false;
      const tDir = t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction);
      return tDir && tDir !== signal.direction;
    });
    if (oppositeTrades.length) {
      this.blockedInstruments.add(instrument.symbol);
      try {
        for (const opp of oppositeTrades) {
          if (opp.structureType === 'SPREAD') {
            await this.exitSpreadPosition(opp.tradeId, 'OPPOSITE_SIGNAL_EXIT');
          } else {
            const mark = this.tradeManager.getLastPrice(opp.tradeId) || opp.lastMarkedPrice || opp.originalEntry;
            await this.exitPosition(opp.tradeId, mark, 'OPPOSITE_SIGNAL_EXIT');
          }
        }
      } finally {
        this.blockedInstruments.delete(instrument.symbol);
      }
    }

    try {
      const res = await this._openValidatedPosition(
        { ...signal, canonicalSignalKey: canonKey, allowDuplicateStrike: true },
        instrument,
        optionQuote,
        { overrideLots: Number(execOpts?.overrideLots) || null, isExpiryTrade: Boolean(execOpts?.isExpiryTrade), exitRule: execOpts?.exitRule || null }
      );
      if (res.ok && !isManual) {
        this.processedEventIds.add(canonKey);
        this.processedEventIds.add(eventKey);
        this.saveConfig();
      }
      return res;
    } finally {
      this.inFlightSignalKeys.delete(canonKey);
    }
  }

  async executeReversalWorkflow(existingTrade, oppositeSignal, instrument, optionQuote, nowMs = Date.now(), revOpts = {}) {
    const isManual = Boolean(revOpts?.isManual);
    const revEventId = `REV_${existingTrade.tradeId}_${oppositeSignal.id}`;
    if (!isManual && this.processedEventIds.has(revEventId)) {
      return { ok: false, reason: `Duplicate reversal event blocked (${revEventId}).` };
    }

    if (isManual) {
      existingTrade.status = 'REVERSAL_PENDING';
      existingTrade.pendingOppositeSignal = oppositeSignal;
      existingTrade.timestamps.updatedAt = Date.now();
      this.tradeManager.persist();
    } else {
      const mark = this.tradeManager.handleSignalDuringOpenTrade(existingTrade.tradeId, oppositeSignal);
      if (!mark.ok || mark.action !== 'REVERSAL_PENDING') {
        return { ok: false, reason: 'Failed to mark existing trade as REVERSAL_PENDING.' };
      }
    }
    this.blockedInstruments.add(instrument.symbol);
    this._log('INFO', 'REVERSAL_START', `Starting close-first reversal on ${existingTrade.instrument} -> ${oppositeSignal.direction}`, { revEventId });

    try {
      await this.cancelAllPendingOrders();

      // CRITICAL FIX: For Option positions, exit at Option premium (NOT Spot index price!)
      const isOptionTrade = Boolean(existingTrade.underlying && existingTrade.instrument !== existingTrade.underlying);
      const exitPriceRef = optionQuote?.exitCurrentPremium
        ?? (isOptionTrade ? (existingTrade.lastMarkedPrice ?? existingTrade.originalEntry) : oppositeSignal.entry);

      const exitRes = await this.exitPosition(existingTrade.tradeId, exitPriceRef, isManual ? 'MANUAL_REPLACE_EXIT' : 'OPPOSITE_SIGNAL_REVERSAL');
      if (!exitRes.ok) {
        if (existingTrade.status === 'REVERSAL_PENDING') {
          existingTrade.status = 'OPEN';
          existingTrade.pendingOppositeSignal = null;
          this.tradeManager.persist();
        }
        this._log('ERROR', 'REVERSAL_ABORTED', `Reversal aborted: old position NOT fully closed (${exitRes.reason}).`);
        return { ok: false, stage: 'EXIT_FAILED', reason: `Reversal aborted: ${exitRes.reason}` };
      }

      const brokerPositions = await this.activeAdapter.getPositions();
      const stillOpen = brokerPositions.find((p) => p.symbol === existingTrade.instrument && p.qty > 0);
      if (stillOpen || existingTrade.status !== 'CLOSED' || existingTrade.remainingQuantity > 0) {
        this._log('ERROR', 'REVERSAL_RECONCILE_FAIL', `Old position ${existingTrade.instrument} still open in broker reconciliation.`);
        return { ok: false, stage: 'RECONCILE_FAILED', reason: 'Old position still open after exit verification.' };
      }

      const oppCloseMs = Number.isFinite(oppositeSignal.timestamp) ? (oppositeSignal.timestamp + 5 * 60 * 1000) : nowMs;
      if (!isManual && this.signalMaxAgeMs > 0 && (nowMs - oppCloseMs) > this.signalMaxAgeMs) {
        this._log('WARN', 'REVERSAL_STALE', 'Opposite signal became stale after exit. Reversal cancelled.');
        return { ok: false, stage: 'STALE_SIGNAL', reason: 'Opposite signal became stale before new entry.' };
      }

      const entryRes = await this._openValidatedPosition(oppositeSignal, instrument, optionQuote, {
        isReversal: true,
        previousTradeId: existingTrade.tradeId
      });

      if (!entryRes.ok) {
        this._log('WARN', 'REVERSAL_ENTRY_REJECTED', `Old position closed safely, but opposite entry rejected: ${entryRes.reason}`);
        return { ok: false, stage: 'NEW_ENTRY_REJECTED', oldClosed: true, reason: entryRes.reason };
      }

      this.processedEventIds.add(revEventId);
      this._log('INFO', 'REVERSAL_COMPLETE', `Reversal complete: closed ${existingTrade.tradeId}, opened ${entryRes.trade.tradeId} (${entryRes.trade.instrument}).`);
      this._emitNotification('REVERSAL', `Reversal Complete: ${entryRes.trade.instrument}`, `Closed ${existingTrade.instrument} and opened ${entryRes.trade.direction} x${entryRes.trade.executedQuantity}`, revEventId);
      return { ok: true, action: 'REVERSED', closedTrade: existingTrade, newTrade: entryRes.trade };
    } catch (err) {
      if (existingTrade.status === 'REVERSAL_PENDING' && existingTrade.remainingQuantity > 0) {
        existingTrade.status = 'OPEN';
        existingTrade.pendingOppositeSignal = null;
        this.tradeManager.persist();
      }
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

    const effectiveRiskCfg = (meta?.overrideLots && meta.overrideLots >= 1)
      ? { ...this.riskCfg, quantityMode: 'FIXED', globalFixedLots: Math.floor(meta.overrideLots) }
      : this.riskCfg;
    const spGuard = evaluateSpreadAndLimitGuard(optionQuote, this.riskCfg);
    if (!spGuard.ok) {
      this._log('WARN', 'SPREAD_GUARD_BLOCK', `${contract.execInstrument.symbol}: ${spGuard.reason}`);
      return { ok: false, reason: spGuard.reason };
    }
    const qtyRes = calculateTradeQuantity({
      instrument: contract.execInstrument,
      entryPrice: contract.entryPrice,
      slPrice: contract.slPrice,
      strategyId: signal.strategyId || 'SUPERTREND_PRO_V2',
      riskCfg: effectiveRiskCfg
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
      exchange: contract.execInstrument.exchange,
      side: contract.execSide,
      quantity: qtyRes.quantity,
      referencePrice: contract.entryPrice,
      orderTag: meta.isReversal ? 'REVERSAL_ENTRY' : 'SIGNAL_ENTRY'
    });
    if (!ord.ok || ord.filledQty <= 0) {
      this._log('ERROR', 'ORDER_FAILED', `Entry order failed: ${ord.reason}`);
      this._emitNotification('REJECTED_ORDER', `Order Rejected: ${contract.execInstrument.symbol}`, ord.reason || 'Entry order failed');
      return { ok: false, reason: ord.reason || 'Entry order failed', brokerResponse: ord };
    }

    const execSignal = {
      ...signal,
      instrument: contract.execInstrument.symbol,
      direction: contract.execDirection,
      entry: ord.fillPrice,
      sl: contract.slPrice,
      t1: contract.t1,
      t2: contract.t2,
      t3: contract.t3,
      greeks: contract.greeks || null,
      spotTracking: contract.spotTracking || null
    };

    const opened = this.tradeManager.openTradeFromSignal(execSignal, ord.filledQty, ord.orderId);
    if (!opened.ok) return opened;

    opened.trade.executionMode = this.executionMode;
    opened.trade.underlying = instrument.symbol;
    opened.trade.underlyingDirection = signal.direction;
    opened.trade.quantityMode = qtyRes.mode;
    opened.trade.lots = qtyRes.lots;
    opened.trade.lotSize = contract.execInstrument.lotSize || instrument.lotSize || 1;
    if (signal.isHeroZero) opened.trade.isHeroZero = true;
    if (meta?.isExpiryTrade) opened.trade.isExpiryTrade = true;
    if (meta?.exitRule) opened.trade.exitRule = meta.exitRule;
    if (contract.execInstrument.symbolToken) opened.trade.symbolToken = contract.execInstrument.symbolToken;
    if (contract.execInstrument.strike) opened.trade.strike = contract.execInstrument.strike;
    if (contract.execInstrument.expiry) opened.trade.expiry = contract.execInstrument.expiry;
    if (contract.execInstrument.optionType) opened.trade.optionType = contract.execInstrument.optionType;
    if (contract.greeks) opened.trade.greeks = contract.greeks;
    if (contract.spotTracking) opened.trade.spotTracking = contract.spotTracking;
    if (meta.previousTradeId) opened.trade.reversedFromTradeId = meta.previousTradeId;

    this.dailyStats.tradesToday++;
    this.tradeManager.persist();
    this.saveConfig();
    this._log('INFO', 'ORDER_FILLED', `[${this.executionMode}] Filled ${ord.side} ${ord.symbol} x${ord.filledQty} @ ${ord.fillPrice}`);
    this._emitFormattedTradeEvent('ENTRY', 'ENTRY', opened.trade, { price: ord.fillPrice }, `ENTRY_${ord.orderId}`);
    return { ok: true, action: 'EXECUTED', trade: opened.trade, order: ord };
  }


  async executeSpreadPlan(spreadPlan, instrument, opts = {}) {
    this._ensureTodayStats();
    const isManual = Boolean(opts?.isManual);
    const budgetSharePct = Number(opts?.budgetSharePct) || 100;
    if (!isManual && this.automationPaused) return { ok: false, reason: 'Automation is paused.' };
    if (!spreadPlan || !spreadPlan.ok || !Array.isArray(spreadPlan.legs) || !spreadPlan.legs.length) return { ok: false, reason: spreadPlan?.reason || 'Invalid spread plan.' };
    const scopeCheck = this.isInstrumentAllowedForTrade(instrument);
    if (!isManual && !scopeCheck.ok) return scopeCheck;

    const spCanonKey = opts?.canonicalSignalKey || (opts?.signal ? canonicalSignalKey(opts.signal, instrument.symbol) : (opts?.signalId || ''));
    if (!isManual && spCanonKey) {
      if (this.inFlightSignalKeys.has(spCanonKey) || this.processedEventIds.has(spCanonKey) ||
          this.tradeManager.trades.some((t) => t && (t.canonicalSignalKey === spCanonKey || (opts?.signalId && t.latestSignalId === opts.signalId)))) {
        return { ok: false, reason: `Duplicate spread signal blocked (${spCanonKey}).` };
      }
    }
    if (!isManual && opts?.signal) {
      const spChase = evaluateAntiChaseGuard({
        signal: opts.signal,
        liveSpot: opts?.liveSpot ?? null,
        nowMs: Date.now(),
        riskCfg: this.riskCfg
      });
      if (!spChase.ok) {
        if (spCanonKey) { this.processedEventIds.add(spCanonKey); this.saveConfig(); }
        this._log('WARN', spChase.code || 'ANTI_CHASE_BLOCK', `${instrument.symbol} Spread: ${spChase.reason}`);
        return { ok: false, code: spChase.code, reason: spChase.reason };
      }
    }
    // Close any open opposite-direction positions on this underlying first (never hold conflicting sides open!)
    const spDir = spreadPlan.bias === 'BULLISH' ? 'LONG' : spreadPlan.bias === 'BEARISH' ? 'SHORT' : null;
    if (spDir) {
      const oppList = this.tradeManager.getOpenTrades().filter((t) => {
        if (t.underlying !== instrument.symbol && t.instrument !== instrument.symbol) return false;
        if (t.structureType === 'SPREAD' && t.spreadMeta?.bias === 'NEUTRAL') return false;
        const tDir = t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction);
        return tDir && tDir !== spDir;
      });
      for (const opp of oppList) {
        if (opp.structureType === 'SPREAD') await this.exitSpreadPosition(opp.tradeId, 'OPPOSITE_SIGNAL_EXIT');
        else await this.exitPosition(opp.tradeId, opp.lastMarkedPrice || opp.originalEntry, 'OPPOSITE_SIGNAL_EXIT');
      }
    }

    const qtyRes = calculateSpreadLots({ spreadPlan, riskCfg: this.riskCfg, budgetSharePct });
    if (!qtyRes.ok) { this._log('WARN', 'SPREAD_QTY_REJECTED', qtyRes.reason); return qtyRes; }
    const riskCheck = checkRiskControls({
      instrument: { symbol: spreadPlan.displaySymbol, category: 'INDEX_OPT' },
      strategyId: `SPREAD_${spreadPlan.presetType}`,
      requiredCapital: qtyRes.requiredCapital, estMaxLoss: qtyRes.estMaxLoss,
      openTrades: this.tradeManager.getOpenTrades(), dailyStats: this.dailyStats, riskCfg: this.riskCfg
    });
    if (!riskCheck.ok) { this._log('WARN', 'SPREAD_RISK_REJECTED', riskCheck.reason); return riskCheck; }

    const orderedLegs = [...spreadPlan.legs].sort((a, b) => (a.side === 'BUY' ? 0 : 1) - (b.side === 'BUY' ? 0 : 1));
    const fnoExch = instrument.exchange === 'BSE' ? 'BFO' : 'NFO';
    const filledLegs = [];

    for (const leg of orderedLegs) {
      const ord = await this.activeAdapter.placeOrder({
        symbol: leg.tradingSymbol, exchange: fnoExch, side: leg.side,
        quantity: qtyRes.quantity, referencePrice: leg.entryPrice, orderTag: `SPD_${spreadPlan.presetType}_${leg.side}`
      });
      if (!ord.ok || ord.filledQty <= 0) {
        this._log('ERROR', 'SPREAD_LEG_FAILED', `Spread aborted on ${leg.side} ${leg.tradingSymbol}: ${ord.reason}. Rolling back.`);
        for (const prev of [...filledLegs].reverse()) {
          await this.activeAdapter.placeOrder({ symbol: prev.tradingSymbol, exchange: fnoExch, side: prev.side === 'BUY' ? 'SELL' : 'BUY', quantity: qtyRes.quantity, referencePrice: prev.entryPrice, orderTag: 'SPREAD_ROLLBACK' }).catch(() => {});
        }
        return { ok: false, reason: `Spread leg failed (${leg.side} ${leg.tradingSymbol}): ${ord.reason}` };
      }
      filledLegs.push({ ...leg, entryPrice: ord.fillPrice, lastLtp: ord.fillPrice, entryOrderId: ord.orderId });
    }

    const opened = this.tradeManager.openSpreadTrade(spreadPlan, qtyRes.lots, filledLegs, {
      strategyId: `SPREAD_${spreadPlan.presetType}`, quantityMode: qtyRes.mode, signalId: opts?.signalId || null,
      canonicalSignalKey: spCanonKey || null, reason: opts?.reason || ''
    });
    if (!opened.ok) return opened;
    if (!isManual && spCanonKey) this.processedEventIds.add(spCanonKey);

    this.dailyStats.tradesToday++;
    this.tradeManager.persist();
    this.saveConfig();
    const tag = spreadPlan.presetType === 'IRON_CONDOR' ? 'IRON CONDOR' : (spreadPlan.isCredit ? 'CREDIT SPREAD' : 'DEBIT SPREAD');
    const legsTxt = filledLegs.map((l) => `${l.side} ${l.strike}${l.optionType}@₹${l.entryPrice}`).join(' + ');
    this._log('INFO', 'SPREAD_FILLED', `[${this.executionMode} · ${tag}] ${spreadPlan.displaySymbol} x${qtyRes.lots}L (${legsTxt})`);
    this._emitNotification('ENTRY', `[${tag}] ${spreadPlan.displaySymbol}`, `[${this.executionMode}] ${qtyRes.lots}L (${qtyRes.quantity} qty) · ${legsTxt} | MaxP ₹${Math.round(opened.trade.spreadMeta.maxProfitTotal)} · MaxL ₹${Math.round(opened.trade.spreadMeta.maxLossTotal)}`, `SPD_ENT_${opened.trade.tradeId}`);
    return { ok: true, action: 'EXECUTED_SPREAD', trade: opened.trade };
  }

  async exitSpreadPosition(tradeId, reason = 'MANUAL_SPREAD_EXIT') {
    const trade = this.tradeManager.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Spread trade not active.' };
    const qty = trade.remainingQuantity || trade.executedQuantity || 0;
    const fnoExch = trade.underlying === 'SENSEX' ? 'BFO' : 'NFO';
    const closeOrder = [...(trade.legs || [])].sort((a, b) => (a.side === 'SELL' ? 0 : 1) - (b.side === 'SELL' ? 0 : 1));
    const exitRecords = [];
    for (const leg of closeOrder) {
      const exitSide = leg.side === 'BUY' ? 'SELL' : 'BUY';
      const refPx = Number.isFinite(leg.lastLtp) && leg.lastLtp > 0 ? leg.lastLtp : leg.entryPrice;
      const ord = await this.activeAdapter.placeOrder({ symbol: leg.tradingSymbol, exchange: fnoExch, side: exitSide, quantity: qty, referencePrice: refPx, orderTag: `SPD_EXIT_${reason}` });
      if (!ord.ok) { this._log('ERROR', 'SPREAD_EXIT_FAILED', `Failed closing ${leg.tradingSymbol}: ${ord.reason}`); return { ok: false, reason: `Spread exit failed on ${leg.tradingSymbol}: ${ord.reason}` }; }
      exitRecords.push({ tradingSymbol: leg.tradingSymbol, side: exitSide, exitPrice: ord.fillPrice, orderId: ord.orderId });
    }
    const closed = this.tradeManager.closeSpreadTrade(tradeId, exitRecords, reason);
    if (closed.ok && closed.trade) {
      const t = closed.trade;
      const charges = estimateSpreadTransactionCosts(t.legs, t.executedQuantity, this.riskCfg);
      t.charges = charges;
      t.netPnL = Number((t.realizedPnL - charges).toFixed(2));
      this._ensureTodayStats();
      this.dailyStats.realizedPnL = Number((this.dailyStats.realizedPnL + t.netPnL).toFixed(2));
      this.dailyStats.totalCharges = Number((this.dailyStats.totalCharges + charges).toFixed(2));
      if (t.netPnL >= 0) this.dailyStats.wins++; else this.dailyStats.losses++;
      this.tradeManager.persist();
      this.saveConfig();
      this._emitNotification(t.netPnL >= 0 ? 'T3' : 'SL_HIT', `[SPREAD EXIT] ${t.instrument}`, `Reason: ${reason} (Sell-First Closed) | Gross ₹${t.realizedPnL} | Charges ₹${charges} | Net ₹${t.netPnL}`, `SPD_CLOSE_${t.tradeId}`);
    }
    return closed;
  }

  async evaluateSpreadTick(tradeId, spotPrice, spreadMark) {
    const res = this.tradeManager.evaluateSpreadBracket(tradeId, spotPrice, spreadMark);
    if (!res.ok) return res;
    if (res.actions?.includes('T1_REACHED_SL_TO_COST')) this._emitNotification('T1', `[SPREAD T1] ${res.trade.instrument}`, `Spot SL trailed to Cost (${res.trade.spotTracking?.currentSpotSL})`, `ST1_${tradeId}`);
    if (res.actions?.includes('T2_REACHED_SL_TO_T1')) this._emitNotification('T2', `[SPREAD T2] ${res.trade.instrument}`, `Spot SL trailed to T1 (${res.trade.spotTracking?.currentSpotSL})`, `ST2_${tradeId}`);
    if (res.shouldExit) return this.exitSpreadPosition(tradeId, res.exitReason);
    return res;
  }

  saveConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        const savedOrders = Array.from(this.paperAdapter.orders.values()).slice(-150);
        const savedPositions = Array.from(this.paperAdapter.positions.entries());
        localStorage.setItem(this.storageKey, JSON.stringify({
          riskCfg: this.riskCfg,
          autoReversalEnabled: this.autoReversalEnabled,
          dailyStats: this.dailyStats,
          executionLogs: this.executionLogs.slice(0, 150),
          paperOrders: savedOrders,
          paperPositions: savedPositions,
          processedEventIds: Array.from(this.processedEventIds).slice(-400)
        }));
      }
    } catch (_) {}
  }

  restoreConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(this.storageKey);
        if (raw) {
          const p = JSON.parse(raw);
          if (p.riskCfg) this.riskCfg = { ...DEFAULT_RISK_CONFIG, ...p.riskCfg };
          if (typeof p.autoReversalEnabled === 'boolean') this.autoReversalEnabled = p.autoReversalEnabled;
          if (p.dailyStats) this.dailyStats = p.dailyStats;
          if (Array.isArray(p.executionLogs)) this.executionLogs = p.executionLogs;
          if (Array.isArray(p.processedEventIds)) { p.processedEventIds.slice(-400).forEach((k) => this.processedEventIds.add(k)); }
          if (Array.isArray(p.paperOrders)) {
            this.paperAdapter.orders.clear();
            p.paperOrders.forEach((o) => { if (o?.orderId) this.paperAdapter.orders.set(o.orderId, o); });
          }
          if (Array.isArray(p.paperPositions)) {
            this.paperAdapter.positions = new Map(p.paperPositions);
          }
        }
      }
    } catch (_) {}
    // Enforce safety invariant: NEVER auto-reactivate LIVE mode on restart
    this.executionMode = this.isDemoIsolated ? 'DEMO' : 'PAPER';
    this.paperAdapter.riskCfg = this.riskCfg;
  }

  async clearModeData({ clearWorkerD1 = false } = {}) {
    await this.tradeManager.clearAllData({ clearWorkerD1 });
    this.paperAdapter.orders.clear();
    this.paperAdapter.positions.clear();
    this.processedEventIds.clear();
    this.executionLogs = [];
    this.dailyStats = this._freshDailyStats();
    this.saveConfig();
    return { ok: true, mode: this.tradeManager.modeTag };
  }
}
