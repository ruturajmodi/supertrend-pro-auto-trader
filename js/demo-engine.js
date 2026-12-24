// js/demo-engine.js — v2.1.0
// Completely Isolated Demo Simulation & Market Playback Engine
// Uses strictly isolated storage keys (`st_pro_demo_*`) and `disableWorkerSync: true`.

import { evaluateSupertrendStrategy } from './strategy-supertrend.js';
import { computeDailyATR14, selectCompletedDailyBar, computeCleanLevels, buildIntradayPlaybook, buildSwingSetups, evaluateLevelConfluence } from './clean-levels.js';
import { CentralTradeManager } from './trade-manager.js';
import { UnifiedExecutionEngine } from './execution-engine.js';
import { getInstrumentBySymbol, resampleToHTF, resampleToDaily } from './market-data.js';

export const DEMO_SCENARIOS = [
  {
    id: 'BULLISH_TREND_RUN',
    name: 'Bullish Breakout & T1 → T2 → T3 Run',
    symbol: 'NIFTY',
    description: 'Strong upward momentum above EMA 200 & 60m HTF triggering confirmed LONG breakout signals and full target progression.'
  },
  {
    id: 'BEARISH_BREAKDOWN',
    name: 'Bearish Breakdown Cascade',
    symbol: 'BANKNIFTY',
    description: 'Sustained selling pressure below Supertrend & VWAP producing confirmed SHORT signals with trailing SL protection.'
  },
  {
    id: 'OPPOSITE_REVERSAL_TEST',
    name: 'Opposite Signal Close-First Reversal',
    symbol: 'HDFCBANK',
    description: 'Bullish impulse followed by sharp structural reversal to test the 15-step close-first opposite-signal reversal workflow.'
  },
  {
    id: 'RANGE_SWING_STOCK',
    name: 'Equity Pullback & Clean Levels Bounce',
    symbol: 'RELIANCE',
    description: 'Clean Levels support bounce + EMA 21 pullback entry on NSE equity with risk-based share sizing.'
  }
];

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function generateScenarioBars(scenarioId, symbolOverride = null) {
  const sc = DEMO_SCENARIOS.find((x) => x.id === scenarioId) || DEMO_SCENARIOS[0];
  const symbol = symbolOverride || sc.symbol;
  const baseMap = { NIFTY: 25650, BANKNIFTY: 57400, FINNIFTY: 26800, SENSEX: 84200, INDIAVIX: 14.2, HDFCBANK: 1735, RELIANCE: 1295, ICICIBANK: 1320, INFY: 1860, TCS: 4120, SBIN: 845 };
  const basePrice = baseMap[symbol] || 1500;
  const volScale = basePrice * 0.0011;
  const rand = seededRand(scenarioId.length * 1337 + symbol.charCodeAt(0) * 97);

  const bars = [];
  const totalSessions = 5;
  const barsPerDay = 75;
  const nowIST = new Date(Date.now() + 19800000);
  const startDay = new Date(Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate() - 6, 3, 45));

  let price = basePrice;
  let totalIdx = 0;

  for (let d = 0; d < totalSessions; d++) {
    const dayStartMs = startDay.getTime() + d * 86400000;
    for (let b = 0; b < barsPerDay; b++) {
      const ts = dayStartMs + b * 5 * 60 * 1000;
      let drift = 0;
      const isLastDay = d === totalSessions - 1;

      if (scenarioId === 'BULLISH_TREND_RUN') {
        drift = d < 3 ? 0.12 * volScale : (b < 20 ? -0.15 * volScale : 0.45 * volScale);
      } else if (scenarioId === 'BEARISH_BREAKDOWN') {
        drift = d < 3 ? -0.12 * volScale : (b < 18 ? 0.12 * volScale : -0.45 * volScale);
      } else if (scenarioId === 'OPPOSITE_REVERSAL_TEST') {
        if (d < 4) drift = 0.14 * volScale;
        else drift = b < 32 ? 0.42 * volScale : -0.68 * volScale;
      } else {
        drift = Math.sin(totalIdx / 18) * 0.25 * volScale + (isLastDay && b > 20 ? 0.28 * volScale : 0);
      }

      const noise = (rand() - 0.5) * 1.3 * volScale;
      const open = Number(price.toFixed(2));
      const close = Number(Math.max(basePrice * 0.7, open + drift + noise).toFixed(2));
      const wickUp = Math.abs(rand() * 0.55 * volScale);
      const wickDn = Math.abs(rand() * 0.55 * volScale);
      const high = Number((Math.max(open, close) + wickUp).toFixed(2));
      const low = Number((Math.min(open, close) - wickDn).toFixed(2));
      const volume = Math.round(45000 + rand() * 140000 + (Math.abs(close - open) / volScale) * 60000);

      bars.push({
        time: ts,
        date: new Date(ts + 19800000).toISOString().slice(0, 10),
        open, high, low, close, volume, confirmed: true
      });
      price = close;
      totalIdx++;
    }
  }
  return { scenario: sc, symbol, bars };
}

export class DemoTradingEngine {
  constructor(options = {}) {
    this.onNotify = typeof options.onNotify === 'function' ? options.onNotify : null;
    this.tradeManager = new CentralTradeManager({
      modeTag: 'DEMO',
      storageKey: 'st_pro_demo_trades_v3',
      disableWorkerSync: true
    });
    this.execEngine = new UnifiedExecutionEngine(this.tradeManager, {
      storageKey: 'st_pro_demo_exec_v3',
      defaultMode: 'DEMO',
      signalMaxAgeMs: 0,
      onNotify: (p) => { if (this.onNotify) this.onNotify({ ...p, localOnly: true }); }
    });
    this.tradeManager.restoreAndReconcile();
    this.execEngine.restoreConfig();

    this.scenarioId = 'BULLISH_TREND_RUN';
    this.symbol = 'NIFTY';
    this.strategyCfg = {};
    this.allBars = [];
    this.cursor = 0;
    this.playing = false;
    this.speed = 1;
    this.autoExecuteSignals = true;
    this._timer = null;
    this.onUpdate = null;

    this.lastResult = null;
    this.cleanLevels = null;
    this.playbook = null;
    this.swings = [];
    this.dailyATR = null;
    this.ohlcDate = null;
    this.prevDayClose = null;

    this.loadScenario(this.scenarioId, this.symbol, false);
  }

  setStrategyConfig(cfg = {}) {
    this.strategyCfg = { ...cfg };
    this._evaluateCurrentSlice(false);
    if (this.onUpdate) this.onUpdate();
  }

  loadScenario(scenarioId, symbolOverride = null, clearTrades = false) {
    this.pause();
    const gen = generateScenarioBars(scenarioId, symbolOverride);
    this.scenarioId = gen.scenario.id;
    this.symbol = gen.symbol;
    this.allBars = gen.bars;
    this.cursor = Math.max(230, this.allBars.length - 65);
    if (clearTrades) this.resetDemo(this.execEngine.riskCfg.availableCapital, false);
    this._evaluateCurrentSlice(false);
    if (this.onUpdate) this.onUpdate();
  }

  getVisibleBars() {
    return this.allBars.slice(0, this.cursor);
  }

  getCurrentLTP() {
    const vis = this.getVisibleBars();
    return vis.length ? vis[vis.length - 1].close : null;
  }

  getQuoteSnapshot() {
    const ltp = this.getCurrentLTP();
    const prev = this.prevDayClose ?? this.allBars[0]?.open ?? ltp;
    const change = (Number.isFinite(ltp) && Number.isFinite(prev)) ? Number((ltp - prev).toFixed(2)) : null;
    const changePct = (Number.isFinite(change) && prev > 0) ? Number(((change / prev) * 100).toFixed(2)) : null;
    return { ltp, prevClose: prev, change, changePct, updatedAt: Date.now(), source: 'DEMO SIMULATION' };
  }

  setCapital(amount) {
    const cap = Math.max(10000, Number(amount) || 200000);
    this.execEngine.riskCfg.availableCapital = cap;
    this.execEngine.riskCfg.availableMargin = cap;
    this.execEngine.saveConfig();
    if (this.onUpdate) this.onUpdate();
  }

  start() {
    if (this.playing) return;
    if (this.cursor >= this.allBars.length) {
      this.cursor = Math.max(230, this.allBars.length - 65);
    }
    this.playing = true;
    const ms = Math.max(180, Math.round(900 / this.speed));
    this._timer = setInterval(() => this.stepBar(), ms);
    if (this.onUpdate) this.onUpdate();
  }

  pause() {
    this.playing = false;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    if (this.onUpdate) this.onUpdate();
  }

  setSpeed(mult) {
    this.speed = Number(mult) || 1;
    if (this.playing) {
      this.pause();
      this.start();
    }
  }

  async stepBar() {
    if (this.cursor >= this.allBars.length) {
      this.pause();
      return;
    }
    this.cursor++;
    await this._evaluateCurrentSlice(true);
    if (this.onUpdate) this.onUpdate();
  }

  async _evaluateCurrentSlice(allowExecution) {
    const vis = this.getVisibleBars();
    if (!vis.length) return;
    const inst = getInstrumentBySymbol(this.symbol) || { symbol: this.symbol, category: 'INDEX', exchange: 'NSE', lotSize: 65, strikeStep: 50, precision: 2, levelDecimals: 0 };
    const htf = resampleToHTF(vis, 60);
    const daily = resampleToDaily(vis);
    const ltp = vis[vis.length - 1].close;

    const completed = selectCompletedDailyBar(daily, vis[vis.length - 1].time);
    if (completed?.prevBar) {
      this.ohlcDate = completed.ohlcDate;
      this.prevDayClose = completed.prevBar.close;
      this.dailyATR = computeDailyATR14(daily, ltp);
      this.cleanLevels = computeCleanLevels(completed.prevBar, completed.todayOpen, { levelDecimals: inst.levelDecimals ?? 0 });
      this.playbook = buildIntradayPlaybook(this.cleanLevels.levels, ltp, this.dailyATR, inst.precision ?? 2);
      this.swings = buildSwingSetups(this.cleanLevels.levels, ltp, this.dailyATR, inst.precision ?? 2);
    }

    const stRes = evaluateSupertrendStrategy(inst, vis, htf, this.strategyCfg);
    if (this.cleanLevels) {
      stRes.signals.forEach((s) => { s.levelConfluence = evaluateLevelConfluence(s, this.cleanLevels.levels, this.dailyATR); });
    }
    this.lastResult = stRes;

    // Update open demo trades using accurate option/stock mark price and persist `lastMarkedPrice`
    const bar = vis[vis.length - 1];
    for (const t of this.tradeManager.getOpenTrades()) {
      if (t.instrument === inst.symbol || t.underlying === inst.symbol) {
        const refPrice = t.underlying === inst.symbol && t.instrument !== inst.symbol
          ? Math.max(5, Number((t.originalEntry + ((t.underlyingDirection === 'LONG' ? 1 : -1) * (bar.close - (t.underlyingEntryRef || bar.open)) * 0.5)).toFixed(2)))
          : bar.close;
        t.lastMarkedPrice = refPrice;
        this.execEngine.evaluatePriceTick(t.tradeId, refPrice);
      }
    }

    if (allowExecution && this.autoExecuteSignals && !this.execEngine.automationPaused) {
      const latestBarIndex = vis.length - 1;
      const freshSigs = stRes.signals.filter((s) => s.barIndex === latestBarIndex);
      for (const sig of freshSigs) {
        if (this.onNotify) {
          this.onNotify({
            eventId: `DEMO_SIG_${sig.id}`,
            type: sig.tier === 'STRONG' ? 'STRONG_SIGNAL' : 'NEW_SIGNAL',
            title: `[DEMO] ${sig.tier} ${sig.direction}: ${sig.instrument}`,
            body: `${sig.setup} @ ${sig.entry} | SL ${sig.sl} | T1 ${sig.t1}`,
            localOnly: true
          });
        }
        let optQuote = null;
        if (inst.category === 'INDEX') {
          const prem = Math.max(40, Number((sig.riskDistance * 1.8).toFixed(2)));
          optQuote = {
            contractSymbol: `${inst.symbol}_${sig.refStrike}${sig.optionBias}`,
            premium: prem,
            sl: Number((prem * 0.85).toFixed(2)),
            lotSize: inst.lotSize
          };
        }
        const res = await this.execEngine.processConfirmedSignal(sig, inst, optQuote, sig.timestamp);
        if (res.ok && res.trade) {
          res.trade.underlyingEntryRef = sig.entry;
          res.trade.lastMarkedPrice = res.trade.originalEntry;
          this.tradeManager.persist();
        }
      }
    }
  }

  resetDemo(capital = 200000, reload = true) {
    this.pause();
    this.tradeManager.trades = [];
    this.tradeManager.events = [];
    this.tradeManager.persist();
    this.execEngine.processedEventIds.clear();
    this.execEngine.executionLogs = [];
    this.execEngine.paperAdapter.orders.clear();
    this.execEngine.paperAdapter.positions.clear();
    this.execEngine.dailyStats = this.execEngine._freshDailyStats();
    this.execEngine.riskCfg.availableCapital = Number(capital) || 200000;
    this.execEngine.riskCfg.availableMargin = this.execEngine.riskCfg.availableCapital;
    this.execEngine.saveConfig();
    if (reload) this.loadScenario(this.scenarioId, this.symbol, false);
    if (this.onUpdate) this.onUpdate();
  }
}
