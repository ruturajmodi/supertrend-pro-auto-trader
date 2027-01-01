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

  updateTradeJournal(tradeId, { tags = [], note = '' } = {}) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade) return { ok: false, reason: 'Trade not found.' };
    const cleanTags = Array.isArray(tags) ? Array.from(new Set(tags.map((x) => String(x || '').trim()).filter(Boolean))).slice(0, 8) : [];
    const cleanNote = String(note || '').trim().slice(0, 500);
    trade.journal = { tags: cleanTags, note: cleanNote, updatedAt: Date.now() };
    trade.timestamps = { ...(trade.timestamps || {}), updatedAt: Date.now() };
    this._log('JOURNAL_UPDATED', trade.tradeId, `Updated journal tags (${cleanTags.length}) & note for ${trade.instrument}.`, { trade });
    this.persist();
    return { ok: true, trade };
  }

  getTodayAuthoritativeStats(nowMs = Date.now()) {
    const todayIST = new Date(nowMs + 19800000).toISOString().slice(0, 10);
    let tradesToday = 0, normalTradesToday = 0, realizedPnL = 0, totalCharges = 0, wins = 0, losses = 0;
    let overallRealizedNet = 0, overallGross = 0, overallCharges = 0;
    const todayClosedAsc = [];

    for (const t of this.trades) {
      const openDay = t.timestamps?.openedAt ? new Date(t.timestamps.openedAt + 19800000).toISOString().slice(0, 10) : '';
      const closeDay = t.timestamps?.closedAt ? new Date(t.timestamps.closedAt + 19800000).toISOString().slice(0, 10) : '';
      if (openDay === todayIST) {
        tradesToday++;
        if (!t.isHeroZero) normalTradesToday++;
      }
      if (t.status === 'CLOSED') {
        const net = Number(t.netPnL ?? t.realizedPnL ?? 0) || 0;
        const gross = Number(t.realizedPnL ?? net) || 0;
        const chg = Number(t.charges || 0) || 0;
        overallRealizedNet += net; overallGross += gross; overallCharges += chg;
        if (closeDay === todayIST) {
          realizedPnL += net; totalCharges += chg;
          if (net > 0) wins++; else if (net < 0) losses++;
          todayClosedAsc.push({ ts: t.timestamps?.closedAt || 0, net });
        }
      }
    }

    todayClosedAsc.sort((a, b) => a.ts - b.ts);
    let runNet = 0, peakTodayNet = 0, consecutiveLossesToday = 0, lastLossClosedAt = 0;
    for (const item of todayClosedAsc) {
      runNet += item.net;
      if (runNet > peakTodayNet) peakTodayNet = runNet;
      if (item.net < 0) { consecutiveLossesToday++; lastLossClosedAt = item.ts; }
      else if (item.net > 0) { consecutiveLossesToday = 0; }
    }

    return {
      date: todayIST, tradesToday, normalTradesToday,
      realizedPnL: Number(realizedPnL.toFixed(2)),
      peakTodayNet: Number(peakTodayNet.toFixed(2)),
      consecutiveLossesToday, lastLossClosedAt,
      totalCharges: Number(totalCharges.toFixed(2)), wins, losses,
      overallRealizedNet: Number(overallRealizedNet.toFixed(2)),
      overallGross: Number(overallGross.toFixed(2)),
      overallCharges: Number(overallCharges.toFixed(2))
    };
  }

  getDailyLedgerSummary(startingCapital = 200000, { strategyFilter = 'ALL' } = {}) {
    const startCap = Math.max(1000, Number(startingCapital) || 200000);
    const closed = this.getClosedTrades().filter((t) => {
      if (strategyFilter === 'ALL') return true;
      return String(t.strategyId || 'SUPERTREND_PRO_V2').toUpperCase() === strategyFilter;
    });

    const byDate = new Map();
    const byStrategy = new Map();
    for (const t of closed) {
      const ts = t.timestamps?.closedAt || t.timestamps?.openedAt || Date.now();
      const dk = new Date(ts + 19800000).toISOString().slice(0, 10);
      if (!byDate.has(dk)) {
        byDate.set(dk, { date: dk, trades: [], count: 0, wins: 0, losses: 0, gross: 0, charges: 0, net: 0 });
      }
      const row = byDate.get(dk);
      const net = Number(t.netPnL ?? t.realizedPnL ?? 0) || 0;
      const gross = Number(t.realizedPnL ?? net) || 0;
      const chg = Number(t.charges || 0) || 0;
      row.trades.push(t);
      row.count++;
      if (net > 0) row.wins++; else if (net < 0) row.losses++;
      row.gross += gross;
      row.charges += chg;
      row.net += net;

      const sKey = String(t.strategyId || 'SUPERTREND_PRO_V2');
      if (!byStrategy.has(sKey)) byStrategy.set(sKey, { strategyId: sKey, count: 0, wins: 0, losses: 0, net: 0 });
      const stAgg = byStrategy.get(sKey);
      stAgg.count++;
      if (net > 0) stAgg.wins++; else if (net < 0) stAgg.losses++;
      stAgg.net += net;
    }

    const ascDays = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    let runningCap = startCap;
    let greenDays = 0, redDays = 0, bestDay = null, worstDay = null;
    let winSum = 0, lossSum = 0, totGross = 0, totChg = 0, totNet = 0, totWins = 0, totLosses = 0;

    for (const d of ascDays) {
      d.gross = Number(d.gross.toFixed(2));
      d.charges = Number(d.charges.toFixed(2));
      d.net = Number(d.net.toFixed(2));
      d.winPct = d.count ? Number(((d.wins / d.count) * 100).toFixed(1)) : 0;
      runningCap = Number((runningCap + d.net).toFixed(2));
      d.closingEquity = runningCap;
      if (d.net > 0) { greenDays++; winSum += d.net; }
      else if (d.net < 0) { redDays++; lossSum += Math.abs(d.net); }
      if (!bestDay || d.net > bestDay.net) bestDay = { date: d.date, net: d.net };
      if (!worstDay || d.net < worstDay.net) worstDay = { date: d.date, net: d.net };
      totGross += d.gross; totChg += d.charges; totNet += d.net;
      totWins += d.wins; totLosses += d.losses;
    }

    return {
      startingCapital: startCap,
      currentEquity: runningCap,
      overallGross: Number(totGross.toFixed(2)),
      overallCharges: Number(totChg.toFixed(2)),
      overallNet: Number(totNet.toFixed(2)),
      totalTrades: closed.length,
      totalWins: totWins,
      totalLosses: totLosses,
      winPct: closed.length ? Number(((totWins / closed.length) * 100).toFixed(1)) : 0,
      tradingDays: ascDays.length,
      greenDays,
      redDays,
      bestDay,
      worstDay,
      dayProfitFactor: lossSum > 0 ? Number((winSum / lossSum).toFixed(2)) : (winSum > 0 ? 99.9 : 0),
      daysAsc: ascDays,
      daysDesc: [...ascDays].reverse(),
      byDateMap: byDate,
      byStrategy: Array.from(byStrategy.values()).map((x) => ({ ...x, net: Number(x.net.toFixed(2)) })).sort((a, b) => b.net - a.net)
    };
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
      signalTier: signal.tier || 'NORMAL',
      signalStrength: signal.quality?.label || '',
      signalSetup: signal.setup || '',
      entryTimeframe: signal.entryTimeframe || '',
      executionMode: this.modeTag,
      structureType: signal.structureType || 'SINGLE_OPT',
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
      canonicalSignalKey: signal.canonicalSignalKey || null,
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

  modifyTradeLevels(tradeId, {
    spotSL = null, spotT1 = null, spotT2 = null, spotT3 = null,
    optSL = null, optT1 = null, optT2 = null, optT3 = null,
    rangeLowerSL = null, rangeUpperSL = null,
    currentSpot = null, currentOptLtp = null
  } = {}) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade is not active.' };

    // 1. Iron Condor / Neutral Spread Range Guardrails
    if (trade.structureType === 'SPREAD' && trade.spreadMeta?.bias === 'NEUTRAL' && trade.spotTracking) {
      const lo = Number(rangeLowerSL);
      const hi = Number(rangeUpperSL);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
        return { ok: false, reason: 'Range guardrails must have Lower < Upper.' };
      }
      trade.spotTracking.rangeLowerSL = Number(lo.toFixed(2));
      trade.spotTracking.rangeUpperSL = Number(hi.toFixed(2));
      trade.spotTracking.currentSpotSL = Number(lo.toFixed(2));
      trade.timestamps.updatedAt = Date.now();
      this._log('SL_TP_MODIFIED', trade.tradeId, `Neutral Spread Range updated: ${lo} – ${hi}`, { trade });
      this.persist();
      return { ok: true, trade };
    }

    // 2. Spot-Tracked Option Position (Modify Spot SL + Spot T1/T2/T3, plus optional synced Option levels)
    if (trade.spotTracking && (spotSL != null || spotT1 != null || spotT2 != null || spotT3 != null)) {
      const st = trade.spotTracking;
      const inferredSpotDir = trade.underlyingDirection
        || (Number.isFinite(st.spotTargets?.t1) && Number.isFinite(st.spotEntry)
            ? (st.spotTargets.t1 >= st.spotEntry ? 'LONG' : 'SHORT')
            : (trade.optionType === 'PE' ? 'SHORT' : trade.direction));
      const isSpotLong = inferredSpotDir === 'LONG';
      const refSpot = Number.isFinite(Number(currentSpot)) ? Number(currentSpot) : st.spotEntry;

      const nextSL = spotSL != null && spotSL !== '' ? Number(spotSL) : st.currentSpotSL;
      const nextT1 = spotT1 != null && spotT1 !== '' ? Number(spotT1) : st.spotTargets?.t1;
      const nextT2 = spotT2 != null && spotT2 !== '' ? Number(spotT2) : st.spotTargets?.t2;
      const nextT3 = spotT3 != null && spotT3 !== '' ? Number(spotT3) : st.spotTargets?.t3;

      if (!Number.isFinite(nextSL) || nextSL <= 0) return { ok: false, reason: 'Invalid Spot SL.' };
      if (isSpotLong && nextSL >= refSpot) return { ok: false, reason: `Spot LONG SL (${nextSL}) must be below Spot (${refSpot.toFixed(2)}).` };
      if (!isSpotLong && nextSL <= refSpot) return { ok: false, reason: `Spot SHORT SL (${nextSL}) must be above Spot (${refSpot.toFixed(2)}).` };

      if (Number.isFinite(nextT1) && Number.isFinite(nextT2) && Number.isFinite(nextT3)) {
        if (isSpotLong && !(nextT1 > nextSL && nextT2 >= nextT1 && nextT3 >= nextT2)) {
          return { ok: false, reason: 'Spot LONG targets must satisfy SL < T1 <= T2 <= T3.' };
        }
        if (!isSpotLong && !(nextT1 < nextSL && nextT2 <= nextT1 && nextT3 <= nextT2)) {
          return { ok: false, reason: 'Spot SHORT targets must satisfy SL > T1 >= T2 >= T3.' };
        }
        st.spotTargets = { t1: Number(nextT1.toFixed(2)), t2: Number(nextT2.toFixed(2)), t3: Number(nextT3.toFixed(2)) };
      }

      st.currentSpotSL = Number(nextSL.toFixed(2));
      if (Number.isFinite(Number(optSL)) && Number(optSL) > 0) trade.currentSL = Number(Number(optSL).toFixed(2));
      if (Number.isFinite(Number(optT1)) && Number(optT1) > 0) trade.targets.t1 = Number(Number(optT1).toFixed(2));
      if (Number.isFinite(Number(optT2)) && Number(optT2) > 0) trade.targets.t2 = Number(Number(optT2).toFixed(2));
      if (Number.isFinite(Number(optT3)) && Number(optT3) > 0) trade.targets.t3 = Number(Number(optT3).toFixed(2));
      trade.timestamps.updatedAt = Date.now();
      this._log('SL_TP_MODIFIED', trade.tradeId, `Spot SL/TP updated on ${trade.instrument}: SL ${st.currentSpotSL} | T1 ${st.spotTargets?.t1} / T2 ${st.spotTargets?.t2} / T3 ${st.spotTargets?.t3}`, { trade });
      this.persist();
      return { ok: true, trade };
    }

    // 3. Direct Option / Equity SL & Targets
    const isLong = trade.direction === 'LONG';
    const refPx = Number.isFinite(Number(currentOptLtp)) ? Number(currentOptLtp) : trade.originalEntry;
    const nextSL = optSL != null && optSL !== '' ? Number(optSL) : trade.currentSL;
    const nextT1 = optT1 != null && optT1 !== '' ? Number(optT1) : trade.targets?.t1;
    const nextT2 = optT2 != null && optT2 !== '' ? Number(optT2) : trade.targets?.t2;
    const nextT3 = optT3 != null && optT3 !== '' ? Number(optT3) : trade.targets?.t3;

    if (!Number.isFinite(nextSL) || nextSL <= 0) return { ok: false, reason: 'Invalid Stop-Loss.' };
    if (isLong && nextSL >= refPx) return { ok: false, reason: `LONG SL (${nextSL}) must be below LTP (${refPx.toFixed(2)}).` };
    if (!isLong && nextSL <= refPx) return { ok: false, reason: `SHORT SL (${nextSL}) must be above LTP (${refPx.toFixed(2)}).` };

    if (Number.isFinite(nextT1) && Number.isFinite(nextT2) && Number.isFinite(nextT3)) {
      if (isLong && !(nextT1 > nextSL && nextT2 >= nextT1 && nextT3 >= nextT2)) {
        return { ok: false, reason: 'LONG targets must satisfy SL < T1 <= T2 <= T3.' };
      }
      if (!isLong && !(nextT1 < nextSL && nextT2 <= nextT1 && nextT3 <= nextT2)) {
        return { ok: false, reason: 'SHORT targets must satisfy SL > T1 >= T2 >= T3.' };
      }
      trade.targets = { t1: Number(nextT1.toFixed(2)), t2: Number(nextT2.toFixed(2)), t3: Number(nextT3.toFixed(2)) };
    }
    trade.currentSL = Number(nextSL.toFixed(2));
    trade.timestamps.updatedAt = Date.now();
    this._log('SL_TP_MODIFIED', trade.tradeId, `SL/TP updated on ${trade.instrument}: SL ${trade.currentSL} | T1 ${trade.targets?.t1} / T2 ${trade.targets?.t2} / T3 ${trade.targets?.t3}`, { trade });
    this.persist();
    return { ok: true, trade };
  }

  modifyStopLoss(tradeId, newSL, currentMarketPrice = null, { isSpotSL = false } = {}) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade is not active.' };
    const slNum = Number(newSL);
    if (!Number.isFinite(slNum) || slNum <= 0) return { ok: false, reason: 'Stop-loss must be a valid positive number.' };

    if (isSpotSL && trade.spotTracking) {
      const inferredSpotDir = trade.underlyingDirection
      || (trade.spotTracking && Number.isFinite(trade.spotTracking.spotTargets?.t1) && Number.isFinite(trade.spotTracking.spotEntry)
          ? (trade.spotTracking.spotTargets.t1 >= trade.spotTracking.spotEntry ? 'LONG' : 'SHORT')
          : (trade.optionType === 'PE' ? 'SHORT' : trade.direction));
    const isSpotLong = inferredSpotDir === 'LONG';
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
  _bookPartialTrade(trade, exitPrice, qtyToBook, reason) {
    const qty = Math.max(0, Math.min(trade.remainingQuantity, Math.floor(qtyToBook)));
    if (qty <= 0) return 0;
    const isLong = trade.direction === 'LONG';
    const pnl = Number(((isLong ? (exitPrice - trade.originalEntry) : (trade.originalEntry - exitPrice)) * qty).toFixed(2));
    trade.realizedPnL = Number(((trade.realizedPnL || 0) + pnl).toFixed(2));
    trade.remainingQuantity = Math.max(0, trade.remainingQuantity - qty);
    trade.executions = trade.executions || [];
    trade.executions.push({
      orderId: `${this.modeTag}_PART_${Date.now()}`,
      side: isLong ? 'SELL' : 'BUY',
      qty, price: Number(exitPrice.toFixed(2)), time: Date.now(), tag: reason
    });
    trade.timestamps.updatedAt = Date.now();
    this._log(reason, trade.tradeId, `Booked partial ${qty} qty of ${trade.instrument} @ ₹${exitPrice} (Realized ${pnl >= 0 ? '+' : ''}₹${pnl})`, { trade, qty, pnl });
    trade._lastPartial = { qty, pnl, price: Number(exitPrice.toFixed(2)), reason };
    return pnl;
  }

  updateSpotAndOptionPrice(tradeId, spotPrice, optionLtp, opts = {}) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Trade not active' };
    if (!trade.spotTracking || !Number.isFinite(spotPrice)) {
      return Number.isFinite(optionLtp) ? this.updateMarketPrice(tradeId, optionLtp) : { ok: false, reason: 'Invalid prices' };
    }

    const st = trade.spotTracking;
    const inferredSpotDir = trade.underlyingDirection
      || (Number.isFinite(st.spotTargets?.t1) && Number.isFinite(st.spotEntry)
          ? (st.spotTargets.t1 >= st.spotEntry ? 'LONG' : 'SHORT')
          : (trade.optionType === 'PE' ? 'SHORT' : trade.direction));
    const isSpotLong = inferredSpotDir === 'LONG';
    const exitOptPx = Number.isFinite(optionLtp) && optionLtp > 0 ? optionLtp : (trade.lastMarkedPrice || trade.originalEntry);
    trade.lastMarkedPrice = exitOptPx;
    st.lastSpot = spotPrice;
    const actions = [];

    if (trade.isHeroZero) {
      const entryOpt = Math.max(0.5, Number(trade.originalEntry) || 1);
      const mult = exitOptPx / entryOpt;
      trade.peakOptPrice = Math.max(Number(trade.peakOptPrice) || entryOpt, exitOptPx);
      const lotStep = Math.max(1, Number(trade.lotSize) || Math.round((trade.executedQuantity || 1) / Math.max(1, trade.lots || 1)));

      if (mult >= 2.0 && !trade.achievedMilestones.t1) {
        trade.achievedMilestones.t1 = true;
        const curLots = Math.round(trade.remainingQuantity / lotStep);
        if (curLots >= 2) this._bookPartialTrade(trade, exitOptPx, Math.floor(curLots / 2) * lotStep, 'HZ_2X_FREE_ROLL');
        trade.currentSL = Math.max(trade.currentSL, entryOpt);
        st.currentSpotSL = isSpotLong ? Math.max(st.currentSpotSL, st.spotEntry) : Math.min(st.currentSpotSL, st.spotEntry);
        actions.push('HZ_2X_FREE_ROLL');
      }
      if (mult >= 4.0 && !trade.achievedMilestones.t2) {
        trade.achievedMilestones.t2 = true;
        const curLots = Math.round(trade.remainingQuantity / lotStep);
        if (curLots >= 2) this._bookPartialTrade(trade, exitOptPx, Math.floor(curLots / 2) * lotStep, 'HZ_4X_PARTIAL');
        trade.currentSL = Math.max(trade.currentSL, Number((entryOpt * 2.5).toFixed(2)));
        actions.push('HZ_4X_PARTIAL');
      }
      if (trade.peakOptPrice >= entryOpt * 2.5 && exitOptPx <= Number((trade.peakOptPrice * 0.72).toFixed(2))) {
        trade.achievedMilestones.t3 = true;
        return this._closeTrade(trade, exitOptPx, 'HZ_TRAIL_PROFIT_EXIT');
      }
      const spotSlHit = isSpotLong ? spotPrice <= st.currentSpotSL : spotPrice >= st.currentSpotSL;
      if (spotSlHit || (trade.achievedMilestones.t1 && exitOptPx <= trade.currentSL)) {
        return this._closeTrade(trade, exitOptPx, trade.achievedMilestones.t1 ? 'HZ_FREE_ROLL_EXIT' : 'HZ_SPOT_SL_HIT');
      }
      if (actions.length) this.persist();
      return { ok: true, actions, trade };
    }

    const exitRule = String(opts.exitRule || trade.exitRule || 'PARTIAL_T1_TRAIL').toUpperCase();
    const lotStep = Math.max(1, Number(trade.lotSize) || Math.round((trade.executedQuantity || 1) / Math.max(1, trade.lots || 1)));

    const spotSlHit = isSpotLong ? spotPrice <= st.currentSpotSL : spotPrice >= st.currentSpotSL;
    if (spotSlHit) return this._closeTrade(trade, exitOptPx, trade.achievedMilestones.t1 ? 'SPOT_TRAILING_SL_HIT' : 'SPOT_SL_HIT');

    const timeStopMin = Number(opts.expiryTimeStopMins || 0);
    if (timeStopMin > 0 && trade.isExpiryTrade && !trade.achievedMilestones.t1 && trade.timestamps?.openedAt) {
      const heldMin = (Date.now() - trade.timestamps.openedAt) / 60000;
      const riskPts = Math.max(1, Math.abs((st.spotEntry || spotPrice) - (st.initialSpotSL || st.currentSpotSL)));
      const favPts = isSpotLong ? (spotPrice - st.spotEntry) : (st.spotEntry - spotPrice);
      if (heldMin >= timeStopMin && favPts < riskPts * 0.5) return this._closeTrade(trade, exitOptPx, 'EXPIRY_TIME_STOP_EXIT');
    }

    const spotT3Hit = isSpotLong ? spotPrice >= st.spotTargets.t3 : spotPrice <= st.spotTargets.t3;
    if (spotT3Hit) {
      if (opts.manualT3Book) {
        if (!trade.achievedMilestones.t3) {
          trade.achievedMilestones.t1 = true; trade.achievedMilestones.t2 = true; trade.achievedMilestones.t3 = true;
          st.currentSpotSL = isSpotLong ? Math.max(st.currentSpotSL, st.spotTargets.t2) : Math.min(st.currentSpotSL, st.spotTargets.t2);
          trade.currentSL = Math.max(trade.currentSL, trade.targets.t2);
          trade.timestamps.updatedAt = Date.now();
          actions.push('T3_REACHED_MANUAL_BOOK');
          this._log('T3_TRAIL', trade.tradeId, `Spot T3 (${st.spotTargets.t3}) hit — Manual T3 Book ON. SL trailed tightly to T2 (${st.currentSpotSL}).`, { trade });
        }
      } else {
        trade.achievedMilestones.t1 = true; trade.achievedMilestones.t2 = true; trade.achievedMilestones.t3 = true;
        return this._closeTrade(trade, exitOptPx, 'SPOT_T3_TARGET');
      }
    }

    const spotT2Hit = isSpotLong ? spotPrice >= st.spotTargets.t2 : spotPrice <= st.spotTargets.t2;
    if (spotT2Hit && !trade.achievedMilestones.t2) {
      trade.achievedMilestones.t1 = true; trade.achievedMilestones.t2 = true;
      st.currentSpotSL = isSpotLong ? Math.max(st.currentSpotSL, st.spotTargets.t1) : Math.min(st.currentSpotSL, st.spotTargets.t1);
      trade.currentSL = Math.max(trade.currentSL, trade.targets.t1);
      trade.timestamps.updatedAt = Date.now();
      actions.push('T2_REACHED_SL_TO_T1');
      this._log('T2_TRAIL', trade.tradeId, `Spot T2 (${st.spotTargets.t2}) hit on ${trade.underlying}. Spot SL trailed to T1 (${st.currentSpotSL}).`, { trade });
    }

    const spotT1Hit = isSpotLong ? spotPrice >= st.spotTargets.t1 : spotPrice <= st.spotTargets.t1;
    if (spotT1Hit && !trade.achievedMilestones.t1) {
      trade.achievedMilestones.t1 = true;
      if (exitRule === 'BOOK_T1') return this._closeTrade(trade, exitOptPx, 'SPOT_T1_BOOKED');
      if (exitRule === 'PARTIAL_T1_TRAIL') {
        const curLots = Math.round(trade.remainingQuantity / lotStep);
        if (curLots >= 2) {
          this._bookPartialTrade(trade, exitOptPx, Math.floor(curLots / 2) * lotStep, 'T1_PARTIAL_BOOK_50');
          actions.push('T1_PARTIAL_BOOK_50');
        }
      }
      st.currentSpotSL = isSpotLong ? Math.max(st.currentSpotSL, st.spotEntry) : Math.min(st.currentSpotSL, st.spotEntry);
      trade.currentSL = Math.max(trade.currentSL, trade.originalEntry);
      trade.timestamps.updatedAt = Date.now();
      actions.push('T1_REACHED_SL_TO_COST');
      this._log('T1_TRAIL', trade.tradeId, `Spot T1 (${st.spotTargets.t1}) hit on ${trade.underlying}. Spot SL trailed to Cost (${st.currentSpotSL}).`, { trade });
    }

    if (actions.length) this.persist();
    return { ok: true, actions, trade };
  }


  openSpreadTrade(spreadPlan, lots, filledLegs = [], meta = {}) {
    if (!spreadPlan || !spreadPlan.ok || !Array.isArray(filledLegs) || !filledLegs.length) {
      return { ok: false, reason: 'Invalid spread legs.' };
    }
    const now = Date.now();
    const qty = lots * (spreadPlan.lotSize || 65);
    const netEntryPerUnit = Number(filledLegs.reduce((s, l) => s + (l.side === 'SELL' ? l.entryPrice : -l.entryPrice), 0).toFixed(2));
    const isCredit = netEntryPerUnit > 0;
    const dir = spreadPlan.bias === 'BEARISH' ? 'SHORT' : (spreadPlan.bias === 'NEUTRAL' ? 'NEUTRAL' : 'LONG');

    const trade = {
      tradeId: `SPD_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      strategyId: meta.signalStrategyId || meta.strategyId || `SPREAD_${spreadPlan.presetType}`,
      signalTier: meta.signalTier || 'NORMAL',
      signalStrength: meta.signalStrength || '',
      executionMode: this.modeTag,
      structureType: 'SPREAD',
      instrument: spreadPlan.displaySymbol,
      underlying: spreadPlan.symbol,
      underlyingDirection: dir,
      underlyingEntryRef: spreadPlan.spot,
      direction: isCredit ? 'CREDIT' : 'DEBIT',
      originalEntry: Number(Math.abs(netEntryPerUnit).toFixed(2)),
      averagePrice: Number(Math.abs(netEntryPerUnit).toFixed(2)),
      netCashPerUnit: netEntryPerUnit,
      executedQuantity: qty,
      remainingQuantity: qty,
      lots,
      lotSize: spreadPlan.lotSize || 65,
      quantityMode: meta.quantityMode || 'RISK_BASED',
      initialSL: spreadPlan.spotTracking?.initialSpotSL ?? 0,
      currentSL: spreadPlan.spotTracking?.currentSpotSL ?? 0,
      targets: { t1: spreadPlan.spotTracking?.spotTargets?.t1 ?? 0, t2: spreadPlan.spotTracking?.spotTargets?.t2 ?? 0, t3: spreadPlan.spotTracking?.spotTargets?.t3 ?? 0 },
      achievedMilestones: { t1: false, t2: false, t3: false },
      latestSignalId: meta.signalId || `SPD_SIG_${now}`,
      canonicalSignalKey: meta.canonicalSignalKey || null,
      orderIds: filledLegs.map((l) => l.entryOrderId).filter(Boolean),
      legs: filledLegs.map((l) => ({ ...l })),
      spreadMeta: {
        presetType: spreadPlan.presetType, name: spreadPlan.name, spreadKind: spreadPlan.spreadKind, bias: spreadPlan.bias, isCredit,
        expiry: spreadPlan.expiry, dteDays: spreadPlan.dteDays,
        maxProfitPerUnit: spreadPlan.maxProfitPerUnit, maxLossPerUnit: spreadPlan.maxLossPerUnit,
        maxProfitTotal: Number((spreadPlan.maxProfitPerUnit * qty).toFixed(2)), maxLossTotal: Number((spreadPlan.maxLossPerUnit * qty).toFixed(2)),
        breakevens: spreadPlan.breakevens || [], estHedgedMargin: Number(((spreadPlan.estHedgedMarginPerLot || 0) * lots).toFixed(0)),
        returnOnMarginPct: spreadPlan.returnOnMarginPct || 0,
        exitRules: spreadPlan.exitRules || { creditTargetPct: 60, creditStopLossMult: 1.5, debitTargetPct: 75 },
        routeReason: meta.reason || ''
      },
      greeks: spreadPlan.netGreeks || null,
      spotTracking: spreadPlan.spotTracking ? JSON.parse(JSON.stringify(spreadPlan.spotTracking)) : null,
      executions: filledLegs.map((l) => ({ orderId: l.entryOrderId || `${this.modeTag}_${now}`, side: l.side, qty, price: l.entryPrice, time: now, tag: `SPREAD_ENTRY_${l.role || l.side} (${l.tradingSymbol})` })),
      status: 'OPEN', exitPrice: null, exitReason: null, realizedPnL: 0, charges: 0, netPnL: 0,
      lastMarkedPrice: Number(Math.abs(netEntryPerUnit).toFixed(2)), lastProfitPctOfMax: 0,
      timestamps: { openedAt: now, updatedAt: now, closedAt: null }
    };
    this.trades.unshift(trade);
    this._log('ENTRY', trade.tradeId, `Opened ${spreadPlan.name} ${trade.instrument} (${lots}L / ${qty} qty) | Net ${isCredit ? 'Credit' : 'Debit'} ₹${Math.abs(netEntryPerUnit)}`, { trade });
    this.persist();
    return { ok: true, action: 'OPENED_SPREAD', trade };
  }

  evaluateSpreadBracket(tradeId, spotPrice, spreadMark) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED' || trade.structureType !== 'SPREAD') return { ok: false, reason: 'Spread trade not active.' };
    const sm = trade.spreadMeta || {};
    const rules = sm.exitRules || { creditTargetPct: 60, creditStopLossMult: 1.5, debitTargetPct: 75 };
    const st = trade.spotTracking;
    if (st && Number.isFinite(spotPrice)) st.lastSpot = spotPrice;
    if (spreadMark) {
      trade.lastMarkedPrice = Number(Math.abs(spreadMark.currentNetValue).toFixed(2));
      trade.lastProfitPctOfMax = spreadMark.profitPctOfMax;
    }
    const actions = [];
    const upnl = spreadMark ? spreadMark.unrealizedPnL : this.calcUnrealizedPnL(trade, spotPrice);
    const pctMax = spreadMark ? spreadMark.profitPctOfMax : 0;

    if (sm.isCredit) {
      if (pctMax >= (rules.creditTargetPct || 60)) return { ok: true, shouldExit: true, exitReason: `SPREAD_PROFIT_${rules.creditTargetPct || 60}PCT`, trade };
      const maxCreditLoss = Math.abs(trade.netCashPerUnit || trade.originalEntry) * (trade.remainingQuantity || 1) * (rules.creditStopLossMult || 1.5);
      if (maxCreditLoss > 0 && upnl <= -maxCreditLoss) return { ok: true, shouldExit: true, exitReason: 'SPREAD_CREDIT_SL_CAP', trade };
      if (st && Number.isFinite(spotPrice)) {
        if (sm.bias === 'NEUTRAL' && Number.isFinite(st.rangeLowerSL) && Number.isFinite(st.rangeUpperSL)) {
          if (spotPrice <= st.rangeLowerSL || spotPrice >= st.rangeUpperSL) return { ok: true, shouldExit: true, exitReason: 'IRON_CONDOR_WING_BREACH', trade };
        } else if (sm.bias === 'BULLISH' && spotPrice <= st.currentSpotSL) return { ok: true, shouldExit: true, exitReason: 'SPREAD_SPOT_SL', trade };
        else if (sm.bias === 'BEARISH' && spotPrice >= st.currentSpotSL) return { ok: true, shouldExit: true, exitReason: 'SPREAD_SPOT_SL', trade };
      }
    } else {
      if (pctMax >= (rules.debitTargetPct || 75)) return { ok: true, shouldExit: true, exitReason: `SPREAD_DEBIT_${rules.debitTargetPct || 75}PCT_TARGET`, trade };
      if (st && Number.isFinite(spotPrice) && (sm.bias === 'BULLISH' || sm.bias === 'BEARISH')) {
        const isBull = sm.bias === 'BULLISH';
        if (isBull ? spotPrice <= st.currentSpotSL : spotPrice >= st.currentSpotSL) return { ok: true, shouldExit: true, exitReason: trade.achievedMilestones?.t1 ? 'SPREAD_TRAILING_SL' : 'SPREAD_SPOT_SL', trade };
        if (isBull ? spotPrice >= st.spotTargets.t3 : spotPrice <= st.spotTargets.t3) { trade.achievedMilestones = { t1: true, t2: true, t3: true }; return { ok: true, shouldExit: true, exitReason: 'SPREAD_SPOT_T3', trade }; }
        if ((isBull ? spotPrice >= st.spotTargets.t2 : spotPrice <= st.spotTargets.t2) && !trade.achievedMilestones?.t2) {
          trade.achievedMilestones.t1 = true; trade.achievedMilestones.t2 = true;
          st.currentSpotSL = isBull ? Math.max(st.currentSpotSL, st.spotTargets.t1) : Math.min(st.currentSpotSL, st.spotTargets.t1);
          trade.currentSL = st.currentSpotSL; trade.timestamps.updatedAt = Date.now();
          actions.push('T2_REACHED_SL_TO_T1');
          this._log('T2_TRAIL', trade.tradeId, `Spread Spot T2 hit on ${trade.instrument}. Spot SL -> T1 (${st.currentSpotSL}).`, { trade });
        } else if ((isBull ? spotPrice >= st.spotTargets.t1 : spotPrice <= st.spotTargets.t1) && !trade.achievedMilestones?.t1) {
          trade.achievedMilestones.t1 = true;
          st.currentSpotSL = isBull ? Math.max(st.currentSpotSL, st.spotEntry) : Math.min(st.currentSpotSL, st.spotEntry);
          trade.currentSL = st.currentSpotSL; trade.timestamps.updatedAt = Date.now();
          actions.push('T1_REACHED_SL_TO_COST');
          this._log('T1_TRAIL', trade.tradeId, `Spread Spot T1 hit on ${trade.instrument}. Spot SL -> Cost (${st.currentSpotSL}).`, { trade });
        }
      }
    }
    if (actions.length) this.persist();
    return { ok: true, shouldExit: false, actions, trade };
  }

  closeSpreadTrade(tradeId, exitLegRecords = [], reason = 'MANUAL_SPREAD_EXIT') {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'Spread trade already closed.' };
    const closedQty = trade.remainingQuantity || trade.executedQuantity || 0;
    let pnlPerUnit = 0, exitNetCash = 0;
    const now = Date.now();
    for (const leg of trade.legs || []) {
      const rec = exitLegRecords.find((x) => x.tradingSymbol === leg.tradingSymbol && x.side !== leg.side);
      const exitPx = Number.isFinite(rec?.exitPrice) ? rec.exitPrice : (Number.isFinite(leg.lastLtp) ? leg.lastLtp : leg.entryPrice);
      leg.exitPrice = exitPx; leg.exitOrderId = rec?.orderId || `EXIT_${now}`;
      pnlPerUnit += leg.side === 'BUY' ? (exitPx - leg.entryPrice) : (leg.entryPrice - exitPx);
      exitNetCash += leg.side === 'SELL' ? exitPx : -exitPx;
    }
    trade.realizedPnL = Number(((trade.realizedPnL || 0) + (pnlPerUnit * closedQty)).toFixed(2));
    trade.remainingQuantity = 0; trade.exitPrice = Number(Math.abs(exitNetCash).toFixed(2));
    trade.exitReason = reason; trade.status = 'CLOSED';
    trade.timestamps.closedAt = now; trade.timestamps.updatedAt = now;
    if (!Array.isArray(trade.executions)) trade.executions = [];
    for (const rec of exitLegRecords) {
      trade.executions.push({ orderId: rec.orderId || `EXIT_${now}`, side: rec.side, qty: closedQty, price: rec.exitPrice, time: now, tag: `SPREAD_EXIT_${reason} (${rec.tradingSymbol})` });
    }
    this._log('EXIT', trade.tradeId, `Closed Spread ${trade.instrument} (${reason}) | Gross P&L: ${trade.realizedPnL}`, { trade, reason });
    this.persist();
    return { ok: true, action: 'CLOSED', reason, trade };
  }

  handleSignalDuringOpenTrade(tradeId, newSignal) {
    const trade = this.trades.find((t) => t.tradeId === tradeId);
    if (!trade || trade.status === 'CLOSED') return { ok: false, reason: 'No active trade found.' };
    if (!newSignal || !newSignal.confirmed) return { ok: false, reason: 'Signal must be confirmed.' };

    // CRITICAL: For Index Option positions (e.g. LONG PE when underlying Spot is SHORT),
    // compare against underlyingDirection so PE->PE is same-direction and PE->CE is opposite reversal!
    const effectiveDir = trade.underlyingDirection || trade.direction;

    if (newSignal.direction === effectiveDir) {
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
    this._log('REVERSAL_PENDING', trade.tradeId, `Opposite signal ${newSignal.id} (${newSignal.direction}) detected. Must close existing ${effectiveDir} first.`, { trade });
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

  _sanitizeTrade(t) {
    if (!t || typeof t !== 'object') return false;
    let healed = false;
    const und = String(t.underlying || String(t.instrument || '').split('_')[0] || 'NIFTY').toUpperCase();
    const defLot = und === 'SENSEX' ? 25 : und === 'BANKNIFTY' ? 30 : und === 'FINNIFTY' ? 60 : und === 'MIDCPNIFTY' ? 120 : 65;
    const lotSize = (Number.isFinite(Number(t.lotSize)) && Number(t.lotSize) > 0) ? Number(t.lotSize) : defLot;
    if (t.lotSize !== lotSize) { t.lotSize = lotSize; healed = true; }

    const lots = (Number.isFinite(Number(t.lots)) && Number(t.lots) >= 1)
      ? Math.floor(Number(t.lots))
      : ((Number.isFinite(Number(t.executedQuantity)) && Number(t.executedQuantity) > 0) ? Math.max(1, Math.round(Number(t.executedQuantity) / lotSize)) : 1);
    if (!Number.isFinite(Number(t.lots)) || Number(t.lots) < 1) { t.lots = lots; healed = true; }

    if (!Number.isFinite(Number(t.executedQuantity)) || Number(t.executedQuantity) <= 0) {
      t.executedQuantity = lots * lotSize;
      healed = true;
    }
    if (t.status !== 'CLOSED' && (!Number.isFinite(Number(t.remainingQuantity)) || Number(t.remainingQuantity) <= 0)) {
      t.remainingQuantity = t.executedQuantity;
      healed = true;
    }
    if (!Number.isFinite(Number(t.originalEntry)) || Number(t.originalEntry) <= 0) {
      const fb = (Number.isFinite(Number(t.lastMarkedPrice)) && Number(t.lastMarkedPrice) > 0)
        ? Number(t.lastMarkedPrice)
        : ((Number.isFinite(Number(t.averagePrice)) && Number(t.averagePrice) > 0) ? Number(t.averagePrice) : 100);
      t.originalEntry = Number(fb.toFixed(2));
      healed = true;
    }
    if (!Number.isFinite(Number(t.averagePrice)) || Number(t.averagePrice) <= 0) {
      t.averagePrice = t.originalEntry;
      healed = true;
    }
    if (!Number.isFinite(Number(t.lastMarkedPrice)) || Number(t.lastMarkedPrice) <= 0) {
      t.lastMarkedPrice = t.originalEntry;
      healed = true;
    }
    if (!Number.isFinite(Number(t.currentSL)) || Number(t.currentSL) <= 0) {
      t.currentSL = Number(Math.max(1, t.originalEntry * 0.8).toFixed(2));
      healed = true;
    }
    if (!Number.isFinite(Number(t.initialSL)) || Number(t.initialSL) <= 0) {
      t.initialSL = t.currentSL;
      healed = true;
    }
    if (!t.targets || !Number.isFinite(Number(t.targets.t1))) {
      const r = Math.max(5, Math.abs(t.originalEntry - t.currentSL) || 20);
      t.targets = {
        t1: Number((t.originalEntry + r).toFixed(2)),
        t2: Number((t.originalEntry + r * 2).toFixed(2)),
        t3: Number((t.originalEntry + r * 3).toFixed(2))
      };
      healed = true;
    }
    if (healed) {
      t.timestamps = { ...(t.timestamps || {}), updatedAt: Date.now() };
    }
    return healed;
  }

  calcUnrealizedPnL(trade, cmp) {
    if (!trade || trade.status === 'CLOSED') return 0;
    if (trade.structureType === 'SPREAD' && Array.isArray(trade.legs) && trade.legs.length) {
      let pnlPerUnit = 0;
      for (const leg of trade.legs) {
        const cur = Number.isFinite(leg.lastLtp) ? leg.lastLtp : leg.entryPrice;
        pnlPerUnit += leg.side === 'BUY' ? (cur - leg.entryPrice) : (leg.entryPrice - cur);
      }
      return Number((pnlPerUnit * (trade.remainingQuantity || 0)).toFixed(2));
    }
    const entry = Number(trade.originalEntry);
    const remQty = Number(trade.remainingQuantity);
    if (!Number.isFinite(cmp) || !Number.isFinite(entry) || !Number.isFinite(remQty) || remQty <= 0) return 0;
    const diff = trade.direction === 'LONG' ? (cmp - entry) : (entry - cmp);
    return Number((diff * remQty).toFixed(2));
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

    let anyHealed = false;
    this.trades.forEach((t) => { if (this._sanitizeTrade(t)) anyHealed = true; });
    if (anyHealed) this.persist();
    else this.saveLocalSync();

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
