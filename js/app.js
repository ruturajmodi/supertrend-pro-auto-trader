// js/app.js — Institutional Workstation Controller (v4.7.1)
// Reactive multi-timeframe workstation with broker-grade adjustable chart, Live Ticker,
// Clean Levels Market Stage & R/S Analyzer, Fit-to-Screen Live Signals with Take/Skip Scenario,
// Real-Market Automation Controls, Global Reactive Propagation, Themes, Animations & Upgraded Mobile UX.

import { NotificationManager } from './notifications.js';
import { SoundEngine } from './sound-engine.js';
import { AppSecurityLock } from './security-lock.js';
import { DEFAULT_STRATEGY_CONFIG, SL_MODELS, evaluateSupertrendStrategy, evaluateORB930Strategy, evaluateVwapPriceActionStrategy, evaluateHeroZeroExpirySignal, evaluateSignalsPredictionVsActual, evaluateWhatIfExitComparison, estimateHistoricalOptionSetupForSignal, computeChartIndicators } from './strategy-supertrend.js';
import { UpstoxV3WebSocketClient } from './upstox-ws.js';
import { renderLevelsPosterPNGBlob, buildLevelsTelegramCaption, renderChartWithLevelsPNGBlob, buildChartTelegramCaption, buildSignalNotificationMessages, formatStrategyShortName, formatTradeStrengthBadge } from './levels-poster.js';
import { runMultiModelBacktest, runStructureComparisonBacktest, renderBacktestCurvesCanvas, buildBacktestCSV } from './backtest-engine.js';
import {
  DEFAULT_SPREAD_CONFIG,
  SPREAD_PRESETS,
  buildSpreadFromChain,
  selectBestBenefitExecutionPlan,
  markSpreadTrade,
  renderSpreadPayoffCanvas
} from './spread-engine.js';
import { MANUAL_BODY_HTML, printManualPDF, downloadOfflineManualHTML } from './user-manual.js';
import {
  DEFAULT_GREEKS_ENTRY_CONFIG,
  OC_COLUMN_DEFS,
  GREEK_COLUMN_IDS,
  DEFAULT_OC_CUSTOMISE,
  getUpcomingExpiries,
  fetchUpstoxOptionChain,
  fetchNseOptionChain,
  repriceChainInPlace,
  applyLiveOptionQuotesToChain,
  buildEstimatedOptionChain,
  selectStrikeByGreeks,
  projectOptionLevelsFromSpot,
  computeOptionSRFromSpotLevels,
  mapSpotSRToOptionChainStrikes,
  buildOptionSRCSV,
  isSymbolExpiryToday,
  detectOiUnwindingGammaBlast,
  selectHeroZeroOptionLeg
} from './option-chain-engine.js';
import {
  computeDailyATR14,
  selectCompletedDailyBar,
  computeCleanLevels,
  buildIntradayPlaybook,
  buildSwingSetups,
  evaluateLevelConfluence
} from './clean-levels.js';
import { CentralTradeManager } from './trade-manager.js';
import { UnifiedExecutionEngine } from './execution-engine.js';
import { calculateTradeQuantity, evaluateAntiChaseGuard, canonicalSignalKey } from './quantity-risk.js';
import {
  INSTRUMENT_MASTER,
  MARKET_OVERVIEW_SYMBOLS,
  getIndianMarketStatus,
  TRADABLE_INDEX_SPOTS,
  TRADABLE_INDEX_SPOT_SYMBOLS,
  isTradableIndexSpot,
  getInstrumentBySymbol,
  searchInstruments,
  fetchWorkerOHLC,
  fetchUpstoxOHLC,
  fetchBatchQuotes,
  fetchHistorical5mRange,
  fetchExtended5mHistory,
  fetchUpstoxExpiries,
  fetchSpotVolumeProxyCandles,
  mergeVolumeProxyOntoSpotBars,
  refreshUpstoxFuturesKeys,
  parseTradingViewCSV,
  getISTIntradayBucketStart,
  normalizeIntradayBars,
  resampleToHTF,
  resampleToDaily
} from './market-data.js';
import { WorkstationChart } from './chart-engine.js';
import { computeAnalytics, renderEquityCanvas, renderDailyPnLCanvas, buildTradesCSV, buildSignalsCSV, buildScorecardCSV, buildExecutionLogsCSV, buildOptionChainCSV } from './analytics-engine.js';
import { DemoTradingEngine, DEMO_SCENARIOS } from './demo-engine.js';

const PREFS_KEY = 'st_pro_ui_prefs_v2';
const STRAT_CFG_KEY = 'st_pro_strategy_cfg_v2';
const SIG_SNAP_KEY = 'st_pro_signal_snapshots_v1';

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}

const uiPrefs = {
  sidebarCollapsed: false,
  theme: 'light', // 'light' | 'dark' | 'midnight'
  density: 'compact',
  animations: true,
  chartGrid: true,
  chartType: 'candles',
  chartHeight: 440,
  chartOverlays: {
    supertrend: true, ema8: true, ema13: false, ema21: true, ema50: false,
    ema200: true, vwap: true, bb: false, rsi: false,
    cleanLevels: true, signals: true, trades: true, volume: true
  },
  dataAdapter: 'UPSTOX_WORKER',
  autoPollEnabled: true,
  pollSeconds: 1,
  autoExecuteSignals: true,
  autoMonitorTrades: true,
  signalFreshnessMin: 25,
  chartHeightCustom: false,
  tradingInstruments: ['NIFTY', 'SENSEX'],
  greeksCfg: { ...DEFAULT_GREEKS_ENTRY_CONFIG },
  ocCustomise: { ...DEFAULT_OC_CUSTOMISE, columns: [...DEFAULT_OC_CUSTOMISE.columns] },
  spreadCfg: { ...DEFAULT_SPREAD_CONFIG, fixedWidthBySymbol: { ...DEFAULT_SPREAD_CONFIG.fixedWidthBySymbol }, perIndexMode: { ...DEFAULT_SPREAD_CONFIG.perIndexMode } },
  sigTradeListOnly: false,
  enforceStaticIpGate: true,
  allowAfterHoursAutoPoll: false,
  useFuturesVolumeProxy: true,
  strictVolumeGate: false,
  upstoxWsEnabled: true,
  liveExitRule: 'PARTIAL_T1_TRAIL',
  expiryThetaShield: true,
  expiryTimeStopMins: 20,
  heroZeroEnabled: false,
  heroZeroMaxRiskINR: 2500,
  heroZeroMaxAttempts: 2,
  heroZeroMinVol: 1.5,
  mobileFocusMode: false,
  ...loadJSON(PREFS_KEY, {})
};
uiPrefs.chartOverlays = {
  supertrend: true, ema8: true, ema13: false, ema21: true, ema50: false,
  ema200: true, vwap: true, bb: false, rsi: false,
  cleanLevels: true, orb: true, signals: true, trades: true, volume: true,
  ...(uiPrefs.chartOverlays || {})
};


// Enforce Index Spot Only invariant on persisted Trading Instruments list (no stocks, no India VIX)
if (uiPrefs.dataAdapter === 'UPSTOX_WORKER') uiPrefs.dataAdapter = 'UPSTOX_WORKER';
uiPrefs.tradingInstruments = Array.isArray(uiPrefs.tradingInstruments)
  ? Array.from(new Set(uiPrefs.tradingInstruments.filter((s) => isTradableIndexSpot(s))))
  : ['NIFTY', 'SENSEX'];


// Sanitize persisted Option Chain Customise settings
(function sanitizeOcCustomise() {
  const validIds = new Set(OC_COLUMN_DEFS.map((c) => c.id));
  const raw = uiPrefs.ocCustomise || {};
  const cols = Array.isArray(raw.columns) ? raw.columns.filter((id) => validIds.has(id)) : [];
  uiPrefs.ocCustomise = {
    ...DEFAULT_OC_CUSTOMISE,
    ...raw,
    sideMode: ['CALL', 'PUT', 'BOTH'].includes(raw.sideMode) ? raw.sideMode : 'BOTH',
    columns: cols.length ? Array.from(new Set(cols)) : [...DEFAULT_OC_CUSTOMISE.columns]
  };
})();

uiPrefs.spreadCfg = {
  ...DEFAULT_SPREAD_CONFIG,
  ...(uiPrefs.spreadCfg || {}),
  fixedWidthBySymbol: { ...DEFAULT_SPREAD_CONFIG.fixedWidthBySymbol, ...(uiPrefs.spreadCfg?.fixedWidthBySymbol || {}) },
  perIndexMode: { ...DEFAULT_SPREAD_CONFIG.perIndexMode, ...(uiPrefs.spreadCfg?.perIndexMode || {}) }
};
let strategyCfgOverrides = loadJSON(STRAT_CFG_KEY, {});

const state = {
  activePage: 'dashboard',
  activeSignalSubtab: 'confirmed',
  workspaceMode: 'PAPER',
  workerUrl: localStorage.getItem('st_worker_url') || '',
  workerApiKey: localStorage.getItem('st_worker_api_key') || '',
  watchlist: loadJSON('st_watchlist', ['NIFTY', 'SENSEX']),
  activeSymbol: 'NIFTY',
  activeTimeframe: '5m',
  engines: { supertrend: true, orb930: true, vwapPA: true, cleanLevelsIntraday: true, cleanLevelsSwing: true, spreadEngine: true, ...loadJSON('st_engines', {}) },

  marketQuotes: new Map(), // symbol -> { ltp, prevClose, change, changePct, volume, updatedAt, source, tickDir }
  scannerRows: new Map(),  // symbol -> evaluated snapshot
  barsBySymbol: new Map(), // symbol -> { bars5m, bars15m, bars60m, bars1d, fetchedAt, source }
  ctsVwapBySymbol: new Map(),
  globalBrief: null,
  lastUpstoxCandleError: null,
  ledgerMonthDate: new Date(Date.now() + 19800000).toISOString().slice(0, 7),
  ledgerSelectedDay: null,

  lastResult: null,
  cleanLevels: null,
  playbook: null,
  swings: [],
  dailyATR: null,
  ohlcDate: null,
  ltp: null,
  dataSource: 'AWAITING DATA',
  lastEvalTime: null,
  loadingSymbol: null,
  lastLatencyMs: null,
  lastWorkerLatencyMs: null,
  lastQuoteSource: null,
  tickCount: 0,
  quoteInFlight: false,

  rejectedSignalIds: new Set(),
  seenAlertSignalIds: new Set(),
  backtestReport: null,
  backtestStructureReport: null,
  backtestSelectedModel: 'ATR_BASELINE',
  backtestBars: null,
  backtestCsvBars: null,
  lastFilteredSignals: [],
  lastScorecardResult: null,
  optionChainSymbol: 'NIFTY',
  optionChainExpiry: '',
  optionChainsBySymbol: new Map(),
  liveExpiriesBySymbol: new Map(),
  spotLevelsCacheBySymbol: new Map(),
  liveOptionLtpByToken: new Map(), // symbolToken -> { ltp, prevClose, updatedAt }
  openOptLtpLastPollAt: 0,
  openOptLtpInFlight: false,
  lockedSignalSnapshots: loadJSON(SIG_SNAP_KEY, {}),
  heroZeroAttemptsByDay: loadJSON('st_pro_hz_att_v1', {}),
  ocStrikesEachSide: 10,
  ocShowSR: true,
  ocSrThetaMins: 0,
  ocSrCeStrike: null,
  ocSrPeStrike: null,
  ocSrLastPair: { ce: null, pe: null },
  ocActivePreset: 'LTP_OI',
  scAutoFetchInFlight: false,
  orbRange: null,
  ocBasketMode: false,
  ocBasketLegs: [],
  ocScrollOffset: 0,
  ocLastLivePollAt: 0,
  ocLastLtpBatchAt: 0,
  ocLtpBatchInFlight: false,
  ocRefreshInFlight: false,
  cloudStatus: null,
  showAllMobileKpis: false,
  signalView: window.innerWidth <= 960 ? 'cards' : 'table',
  scanFilter: 'ALL',
  scanSort: { key: 'symbol', asc: true },

  conn: {
    worker: { state: 'disconnected', detail: 'Not checked', health: null },
    upstox: { state: 'disconnected', detail: 'Not verified' },
    sahi: { state: 'disconnected', detail: 'Not verified', staticIpVerified: false, gatewayConfigured: false }
  }
};

// ---------- Core Engines ----------
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showToast(rec) {
  const bar = document.getElementById('toast-bar');
  if (!bar) return;
  const cls = rec.type === 'SL_HIT' || rec.type === 'REJECTED_ORDER' || rec.type === 'DAILY_LOSS_LIMIT' || rec.type === 'BROKER_FAILURE'
    ? 't-bear' : (rec.type === 'T1' || rec.type === 'T2' || rec.type === 'T3' || rec.type === 'ENTRY' ? 't-bull' : 't-warn');
  const el = document.createElement('div');
  el.className = `toast ${cls}`;
  el.innerHTML = `<strong>${escapeHtml(rec.title)}</strong><div style="opacity:0.86;margin-top:2px;">${escapeHtml(rec.body)}</div>`;
  bar.prepend(el);
  setTimeout(() => el.remove(), 4600);
}

const soundEngine = new SoundEngine();

const notifMgr = new NotificationManager({
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  soundEngine,
  onInApp: (rec) => { showToast(rec); renderNotifBadge(); }
});

// Safe one-time migration from legacy shared key (`st_pro_trades_v2`) into isolated PAPER & LIVE vaults
(function migrateLegacyTradesOnce() {
  try {
    if (localStorage.getItem('st_pro_migrated_v3')) return;
    const raw = localStorage.getItem('st_pro_trades_v2');
    if (raw) {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed.trades) ? parsed.trades : [];
      const paperTrades = list.filter((t) => (t.executionMode || 'PAPER') === 'PAPER');
      const liveTrades = list.filter((t) => t.executionMode === 'LIVE');
      if (paperTrades.length && !localStorage.getItem('st_pro_paper_trades_v3')) {
        localStorage.setItem('st_pro_paper_trades_v3', JSON.stringify({ modeTag: 'PAPER', savedAt: Date.now(), trades: paperTrades, events: parsed.events || [] }));
      }
      if (liveTrades.length && !localStorage.getItem('st_pro_live_trades_v3')) {
        localStorage.setItem('st_pro_live_trades_v3', JSON.stringify({ modeTag: 'LIVE', savedAt: Date.now(), trades: liveTrades, events: [] }));
      }
    }
    localStorage.setItem('st_pro_migrated_v3', '1');
  } catch (_) {}
})();

// STRICTLY SEPARATED 3-MODE VAULTS (DEMO / PAPER / LIVE never clash!)
const tradeManager = new CentralTradeManager({
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  modeTag: 'PAPER',
  storageKey: 'st_pro_paper_trades_v3'
});

const liveTradeManager = new CentralTradeManager({
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  modeTag: 'LIVE',
  storageKey: 'st_pro_live_trades_v3'
});

const execEngine = new UnifiedExecutionEngine(tradeManager, {
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  defaultMode: 'PAPER',
  storageKey: 'st_pro_paper_exec_v3',
  brokerName: 'SAHI',
  signalMaxAgeMs: (Number(uiPrefs.signalFreshnessMin) || 25) * 60 * 1000,
  indexSpotOnly: true,
  allowedTradeInstruments: uiPrefs.tradingInstruments,
  requireStaticIpForLive: uiPrefs.enforceStaticIpGate,
  onNotify: (payload) => notifMgr.notify(payload)
});
execEngine.restoreConfig();

const liveExecEngine = new UnifiedExecutionEngine(liveTradeManager, {
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  defaultMode: 'PAPER',
  storageKey: 'st_pro_live_exec_v3',
  brokerName: 'SAHI',
  signalMaxAgeMs: (Number(uiPrefs.signalFreshnessMin) || 25) * 60 * 1000,
  indexSpotOnly: true,
  allowedTradeInstruments: uiPrefs.tradingInstruments,
  requireStaticIpForLive: uiPrefs.enforceStaticIpGate,
  onNotify: (payload) => notifMgr.notify(payload)
});
liveExecEngine.restoreConfig();
liveExecEngine.riskCfg = { ...execEngine.riskCfg };
liveExecEngine.autoReversalEnabled = execEngine.autoReversalEnabled;

const demoEngine = new DemoTradingEngine({
  onNotify: (payload) => notifMgr.notify(payload)
});


// ---------- Upstox V3 Live WebSocket Client (wss:// Sub-100ms Ticks + Automatic HTTP Fallback) ----------
const UPSTOX_KEY_TO_SYMBOL = new Map(INSTRUMENT_MASTER.filter((i) => i.upstoxKey).map((i) => [i.upstoxKey, i.symbol]));
let _wsPatchRaf = 0;
const _wsPendingSpotSyms = new Set();

function collectDesiredWsInstrumentKeys() {
  const keys = [];
  // Strictly Trade List (+ open trade underlyings) so non-TradeList instruments never tick unnecessarily!
  const syms = getScopedFastFetchSymbols();
  for (const s of syms) {
    const inst = getInstrumentBySymbol(s);
    if (inst?.upstoxKey) keys.push(inst.upstoxKey);
  }
  for (const t of activeTM().getOpenTrades()) {
    if (t.symbolToken) keys.push(t.symbolToken);
    if (Array.isArray(t.legs)) t.legs.forEach((l) => { if (l.symbolToken) keys.push(l.symbolToken); });
  }
  if (state.activePage === 'options') {
    const ch = state.optionChainsBySymbol.get(state.optionChainSymbol || 'NIFTY');
    if (ch?.rows?.length) {
      for (const r of ch.rows) {
        if (r.ce?.symbolToken) keys.push(r.ce.symbolToken);
        if (r.pe?.symbolToken) keys.push(r.pe.symbolToken);
      }
    }
  }
  return Array.from(new Set(keys)).slice(0, 180);
}

function updateUpstoxWsBadgeUI(st) {
  const el = document.getElementById('upstox-ws-badge');
  if (!el) return;
  if (st.state === 'connected') {
    el.textContent = `WS LIVE (${st.tickCount || 0} ticks)`;
    el.className = 'badge b-bull';
  } else if (st.state === 'connecting') {
    el.textContent = 'WS Connecting…';
    el.className = 'badge b-accent';
  } else if (st.state === 'fallback') {
    el.textContent = 'HTTP Fallback';
    el.className = 'badge b-warn';
    el.title = st.detail || '';
  } else {
    el.textContent = 'WS OFF';
    el.className = 'badge b-neutral';
  }
}

const upstoxWS = new UpstoxV3WebSocketClient({
  onStateChange: (st) => {
    updateUpstoxWsBadgeUI(st);
    if (st.state === 'connected') {
      state.lastQuoteSource = 'UPSTOX WS V3';
      state.lastLatencyMs = 45;
      patchHeaderLatencyPill();
    }
  },
  onTicks: (feeds, currentTs) => {
    if (isDemoActive()) return;
    const now = Date.now();
    const mktOpen = getIndianMarketStatus().isOpen;
    const optQuotesBatch = {};
    let hasOptUpdates = false;
    let tradeStateChanged = false;

    for (const [rawKey, ltpc] of Object.entries(feeds || {})) {
      const ikey = String(rawKey || '').replace(':', '|');
      const ltp = Number(ltpc?.ltp);
      if (!Number.isFinite(ltp) || ltp <= 0) continue;
      const cp = Number(ltpc?.cp);

      const spotSym = UPSTOX_KEY_TO_SYMBOL.get(ikey);
      if (spotSym) {
        const prev = state.marketQuotes.get(spotSym);
        const prevClose = (Number.isFinite(cp) && cp > 0) ? cp : (prev?.prevClose || ltp);
        const change = Number((ltp - prevClose).toFixed(2));
        const changePct = prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(2)) : 0;
        const tickDir = Number.isFinite(prev?.ltp) ? (ltp > prev.ltp ? 'up' : ltp < prev.ltp ? 'dn' : null) : null;
        if (Number.isFinite(ltpc?.ctsVwap) && ltpc.ctsVwap > 0) {
          state.ctsVwapBySymbol.set(spotSym, { ctsVwap: ltpc.ctsVwap, updatedAt: now });
        }
        state.marketQuotes.set(spotSym, {
          ...(prev || {}),
          symbol: spotSym, ltp, prevClose, change, changePct, tickDir,
          ctsVwap: (Number.isFinite(ltpc?.ctsVwap) && ltpc.ctsVwap > 0) ? ltpc.ctsVwap : prev?.ctsVwap,
          updatedAt: now, source: 'UPSTOX WS V3'
        });
        _wsPendingSpotSyms.add(spotSym);
        if (uiPrefs.autoMonitorTrades && mktOpen && markAndTrailOpenTrades(spotSym, ltp)) {
          tradeStateChanged = true;
        }
      } else {
        const prevClose = (Number.isFinite(cp) && cp > 0) ? cp : null;
        state.liveOptionLtpByToken.set(ikey, { ltp, prevClose, updatedAt: now });
        optQuotesBatch[ikey] = { ltp, prevClose };
        hasOptUpdates = true;
      }
    }

    if (hasOptUpdates && state.activePage === 'options') {
      const ocSym = state.optionChainSymbol || 'NIFTY';
      const ch = state.optionChainsBySymbol.get(ocSym);
      if (ch && ch.isLiveBrokerData) {
        const ocSpot = state.marketQuotes.get(ocSym)?.ltp ?? ch.spot;
        const ups = applyLiveOptionQuotesToChain(ch, optQuotesBatch, ocSpot);
        if (ups.length) patchOptionChainCellsFromUpdates(ocSym, ch, ups);
      }
    }

    if (tradeStateChanged) { renderAll(); return; }

    // Instant Real-Time Candle-Close Rollover Trigger:
    // As soon as WebSocket ticks cross a new 1m/5m minute boundary during market hours,
    // trigger candle sync + instant Telegram/Execution 1.8s past the close (zero 2s-15s polling delay!)
    if (mktOpen && _wsPendingSpotSyms.size && uiPrefs.autoPollEnabled && !execEngine.automationPaused) {
      const istW = new Date(now + 19800000);
      const wMin = istW.getUTCMinutes();
      const wKey = `${istW.getUTCHours()}:${wMin}`;
      const is5mRoll = (wMin % 5 === 0);
      const want1mRoll = (state.engines.orb930 !== false) || Boolean(uiPrefs.heroZeroEnabled);
      if ((is5mRoll || want1mRoll) && lastBoundaryMinuteKey !== wKey) {
        lastBoundaryMinuteKey = wKey;
        setTimeout(() => runCandleBoundarySync(true), 2800);
      }
    }

    if (!_wsPatchRaf && (_wsPendingSpotSyms.size || hasOptUpdates)) {
      _wsPatchRaf = requestAnimationFrame(() => {
        _wsPatchRaf = 0;
        state.lastQuoteSource = 'UPSTOX WS V3';
        state.lastLatencyMs = 40;
        const symsArr = Array.from(_wsPendingSpotSyms);
        _wsPendingSpotSyms.clear();
        if (symsArr.length) patchLiveQuotesDOM(symsArr);
        else if (hasOptUpdates) patchLivePositionsAndKPIsDOM();
      });
    }
  }
});

function syncUpstoxWebSocketLifecycle() {
  const canStream = Boolean(
    uiPrefs.upstoxWsEnabled !== false &&
    uiPrefs.autoPollEnabled &&
    !isDemoActive() &&
    !execEngine.automationPaused &&
    state.workerUrl &&
    state.conn.upstox.state === 'connected' &&
    isAutoPollPermittedNow() &&
    document.visibilityState === 'visible'
  );
  upstoxWS.setConfig({ workerUrl: state.workerUrl, apiSecret: state.workerApiKey, enabled: canStream });
  if (canStream) {
    const keys = collectDesiredWsInstrumentKeys();
    if (upstoxWS.isLiveConnected()) upstoxWS.syncKeys(keys);
    else upstoxWS.connect(keys);
  }
}

const securityLock = new AppSecurityLock({
  onLockChange: (locked) => renderLockOverlay(locked)
});
demoEngine.setStrategyConfig(strategyCfgOverrides);

const mainChart = new WorkstationChart(
  document.getElementById('main-chart-canvas'),
  document.getElementById('chart-legend')
);
mainChart.setIndicatorRecomputer((bars) => computeChartIndicators(bars, getActiveStrategyConfig()));
mainChart.setTradeLevelDragHandler(({ tradeId, field, lbl, newPrice, isSpot }) => {
  const tm = activeTM();
  const trade = tm.trades.find((t) => t.tradeId === tradeId);
  if (!trade || trade.status === 'CLOSED' || !Number.isFinite(newPrice)) return;
  const payload = {};
  if (field === 'rangeLowerSL') {
    payload.rangeLowerSL = newPrice;
    payload.rangeUpperSL = trade.spotTracking?.rangeUpperSL;
  } else if (field === 'rangeUpperSL') {
    payload.rangeLowerSL = trade.spotTracking?.rangeLowerSL;
    payload.rangeUpperSL = newPrice;
  } else {
    payload[field] = newPrice;
  }
  payload.currentSpot = state.marketQuotes.get(trade.underlying)?.ltp ?? state.ltp;
  payload.currentOptLtp = getTradeMarkPrice(trade);
  const res = tm.modifyTradeLevels(tradeId, payload);
  if (!res.ok) {
    showToast({ type: 'SL_HIT', title: `Cannot Move ${lbl}`, body: res.reason || 'Invalid price level.' });
    syncMainChart(false);
    return;
  }
  showToast({
    type: 'SL_TO_COST',
    title: `${lbl} Updated on Chart`,
    body: `${trade.instrument} · ${isSpot ? 'Spot' : 'Opt'} ${lbl} → ${newPrice.toFixed(1)}`
  });
  renderAll();
  syncMainChart(false);
});

function isDemoActive() { return state.workspaceMode === 'DEMO'; }
function isLiveActive() { return state.workspaceMode === 'LIVE'; }
function activeTM() { return isDemoActive() ? demoEngine.tradeManager : (isLiveActive() ? liveTradeManager : tradeManager); }
function activeExec() { return isDemoActive() ? demoEngine.execEngine : (isLiveActive() ? liveExecEngine : execEngine); }

function fmtINR(val, signed = false) {
  if (!Number.isFinite(val)) return '--';
  const abs = Math.abs(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (val < 0) return `-₹${abs}`;
  return `${signed && val > 0 ? '+' : ''}₹${abs}`;
}

function fmtISTDateTime(ts) {
  if (!Number.isFinite(ts)) return '--';
  const d = new Date(ts + 19800000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(d.getUTCFullYear()).slice(-2);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${dd}-${mm}-${yy} ${hh}:${mi}:${ss}`;
}

const _IST_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtISTDate(ts) {
  if (!Number.isFinite(ts)) return '--';
  const d = new Date(ts + 19800000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mon = _IST_MONTHS[d.getUTCMonth()];
  const yy = String(d.getUTCFullYear()).slice(-2);
  return `${dd} ${mon} ${yy}`;
}

function fmtISTTime(ts) {
  if (!Number.isFinite(ts)) return '--';
  const d = new Date(ts + 19800000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

function downloadFileBlob(content, filename, mimeType = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fmtRelativeAge(ts, refNow = Date.now()) {
  if (!Number.isFinite(ts)) return '--';
  const sec = Math.max(0, Math.floor((refNow - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ${min % 60}m ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function getTradeMarkPrice(t) {
  if (!t) return null;
  if (t.structureType === 'SPREAD') {
    const spot = state.marketQuotes.get(t.underlying)?.ltp ?? t.spotTracking?.lastSpot ?? t.underlyingEntryRef;
    const ch = state.optionChainsBySymbol.get(t.underlying);
    // Inject any freshly polled real Upstox V3 leg LTPs before marking Spread
    if (Array.isArray(t.legs)) {
      t.legs.forEach((l) => {
        const liveLeg = l.symbolToken ? state.liveOptionLtpByToken.get(l.symbolToken) : null;
        if (liveLeg && Number.isFinite(liveLeg.ltp) && liveLeg.ltp > 0) l.lastLtp = liveLeg.ltp;
      });
    }
    const m = markSpreadTrade(t, ch, spot);
    if (m) {
      t.lastMarkedPrice = Number(Math.abs(m.currentNetValue).toFixed(2));
      t.lastProfitPctOfMax = m.profitPctOfMax;
      return t.lastMarkedPrice;
    }
    return t.lastMarkedPrice ?? t.originalEntry;
  }
  if (isDemoActive()) {
    if (Number.isFinite(t.lastMarkedPrice)) return t.lastMarkedPrice;
    if (t.instrument === demoEngine.symbol) return demoEngine.getCurrentLTP() ?? t.originalEntry;
    return t.originalEntry;
  }
  // 1. Live Upstox V3 exact exchange option LTP for this contract token
  if (t.symbolToken) {
    const liveOpt = state.liveOptionLtpByToken.get(t.symbolToken);
    if (liveOpt && Number.isFinite(liveOpt.ltp) && liveOpt.ltp > 0) {
      t.lastMarkedPrice = liveOpt.ltp;
      return liveOpt.ltp;
    }
  }
  // 2. Direct equity/index quote if trading spot directly
  const q = state.marketQuotes.get(t.instrument)?.ltp;
  if (Number.isFinite(q)) return q;
  // 3. Dynamic option mark from live underlying Spot + Greeks (prevents ₹0.00 freeze!)
  if (t.underlying && t.spotTracking) {
    const uSpot = state.marketQuotes.get(t.underlying)?.ltp;
    if (Number.isFinite(uSpot)) {
      const mPx = lookupOptionMarkPrice(t, uSpot);
      t.lastMarkedPrice = mPx;
      return mPx;
    }
  }
  if (Number.isFinite(t.lastMarkedPrice)) return t.lastMarkedPrice;
  return t.originalEntry;
}

// ---------- Global Theme, Appearance & Preferences Propagation ----------
function saveUIPrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(uiPrefs)); } catch (_) {}
}

function applyUIPrefs() {
  const theme = ['light', 'dark', 'midnight'].includes(uiPrefs.theme) ? uiPrefs.theme : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme === 'light' ? '#FFFFFF' : theme === 'dark' ? '#111827' : '#0C1220');

  document.body.classList.toggle('sidebar-collapsed', Boolean(uiPrefs.sidebarCollapsed));
  document.body.classList.toggle('mobile-focus-mode', Boolean(uiPrefs.mobileFocusMode));
  document.body.classList.toggle('density-comfortable', uiPrefs.density === 'comfortable');
  document.body.classList.toggle('reduce-motion', uiPrefs.animations === false);

  const stage = document.getElementById('chart-stage');
  if (stage) {
    if (uiPrefs.chartHeightCustom && Number.isFinite(uiPrefs.chartHeight)) {
      stage.style.height = `${Math.max(280, Math.min(760, uiPrefs.chartHeight))}px`;
    } else {
      stage.style.height = window.innerWidth <= 960 ? '355px' : '440px';
    }
  }

  mainChart.setChartType(uiPrefs.chartType || 'candles');
  mainChart.setOverlay('grid', uiPrefs.chartGrid !== false);
  Object.entries(uiPrefs.chartOverlays || {}).forEach(([k, v]) => {
    mainChart.overlays[k] = Boolean(v);
    document.querySelector(`[data-ov="${k}"]`)?.classList.toggle('on', Boolean(v));
  });
  const ctSel = document.getElementById('chart-type-select');
  if (ctSel) ctSel.value = uiPrefs.chartType || 'candles';

  // Sync theme icon
  const tBtn = document.getElementById('btn-theme-cycle');
  if (tBtn) {
    tBtn.title = `Theme: ${theme.toUpperCase()} (Click to cycle Light / Dark / Midnight)`;
    tBtn.innerHTML = theme === 'light'
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  }
  mainChart.render();
  if (state.activePage === 'analytics') renderAnalytics();
  if (state.activePage === 'backtest') renderBacktestPage();
}
applyUIPrefs();

function cycleTheme() {
  const order = ['light', 'dark', 'midnight'];
  uiPrefs.theme = order[(order.indexOf(uiPrefs.theme) + 1) % order.length];
  saveUIPrefs();
  applyUIPrefs();
  syncSettingsInputs();
  showToast({ type: 'NEW_SIGNAL', title: 'Theme Switched', body: `Active theme: ${uiPrefs.theme.toUpperCase()}` });
}
document.getElementById('btn-theme-cycle')?.addEventListener('click', cycleTheme);

// ---------- IST Clock & Market Session Status ----------
// ---------- Launch Splash Screen Controller (Non-Blocking, Tap-to-Skip) ----------
window.__ST_PRO_BOOTED = true;
const splashCtrl = (() => {
  let dismissed = false;
  const setProgress = (pct, msg) => {
    const fill = document.getElementById('splash-progress-fill');
    const txt = document.getElementById('splash-status-text');
    if (fill) fill.style.width = `${Math.min(100, Math.max(8, pct))}%`;
    if (txt && msg) txt.textContent = msg;
  };
  const hide = () => {
    if (dismissed) return;
    dismissed = true;
    const el = document.getElementById('app-splash-screen');
    if (el) {
      el.classList.add('is-hiding');
      setTimeout(() => { try { el.remove(); } catch (_) {} }, 460);
    }
  };
  document.getElementById('app-splash-screen')?.addEventListener('click', hide);
  setTimeout(hide, 2800); // Hard safety auto-dismiss
  return { setProgress, hide };
})();

let lastMarketOpenFlag = null;

function isAutoPollPermittedNow() {
  if (isDemoActive()) return false;
  if (uiPrefs.allowAfterHoursAutoPoll) return true;
  return getIndianMarketStatus().isAutoFetchAllowed;
}

function updateMarketClock() {
  const ist = new Date(Date.now() + 19800000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mi = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  const clockEl = document.getElementById('hdr-ist-clock');
  if (clockEl) clockEl.textContent = `${hh}:${mi}:${ss} IST`;
  const mobClock = document.getElementById('mob-ist-clock');
  if (mobClock) mobClock.textContent = `${hh}:${mi}:${ss} IST`;

  const mkt = getIndianMarketStatus();
  const targets = [document.getElementById('hdr-market-status'), document.getElementById('mob-market-status')].filter(Boolean);
  const htmlBadge = mkt.isOpen ? '<span class="pulse-dot"></span> NSE LIVE' : mkt.label;
  targets.forEach((el) => {
    el.innerHTML = htmlBadge;
    el.className = mkt.badgeCls;
    el.title = mkt.isOpen ? 'NSE/BSE Live Session (09:15–15:30 IST)' : `Auto-fetch paused · Next open: ${mkt.nextOpen} · Manual Fetch still works`;
  });

  // Update chart countdown timer cleanly every second while on Dashboard
  if (mainChart) {
    mainChart.marketOpen = Boolean(mkt.isOpen || isDemoActive());
    if (state.activePage === 'dashboard' && mainChart.bars.length && mkt.isOpen && (Date.now() - (mainChart._lastRenderTs || 0)) >= 850) {
      mainChart.scheduleRender();
    }
  }

  // Automatically wake up or pause polling when crossing 09:00 / 15:30 IST market boundaries
  const nowAllowed = isAutoPollPermittedNow();
  if (lastMarketOpenFlag !== null && lastMarketOpenFlag !== nowAllowed) {
    configurePolling();
  }
  lastMarketOpenFlag = nowAllowed;
}
updateMarketClock();
setInterval(updateMarketClock, 1000);

// ---------- Navigation & Modals ----------
const PAGES = ['dashboard', 'scanner', 'options', 'signals', 'trades', 'history', 'ledger', 'analytics', 'backtest', 'strategies', 'demo', 'paper', 'settings'];

function navigateTo(page) {
  if (!PAGES.includes(page)) return;
  state.activePage = page;
  PAGES.forEach((p) => {
    document.getElementById(`page-${p}`)?.classList.toggle('hidden', p !== page);
  });
  document.querySelectorAll('[data-page]').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === page);
  });
  renderCurrentPage();
  if (page === 'dashboard') setTimeout(() => mainChart.render(), 40);
}

document.querySelectorAll('[data-page]').forEach((btn) => {
  btn.addEventListener('click', () => navigateTo(btn.dataset.page));
});
document.querySelectorAll('[data-jump]').forEach((btn) => {
  btn.addEventListener('click', () => navigateTo(btn.dataset.jump));
});
document.getElementById('btn-sidebar-toggle')?.addEventListener('click', () => {
  uiPrefs.sidebarCollapsed = !uiPrefs.sidebarCollapsed;
  saveUIPrefs();
  applyUIPrefs();
  setTimeout(() => mainChart.render(), 210);
});

function openModal(title, bodyHtml, footerHtml = '') {
  document.getElementById('modal-generic-title').textContent = title;
  document.getElementById('modal-generic-body').innerHTML = bodyHtml;
  document.getElementById('modal-generic-ftr').innerHTML = footerHtml || '<button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Close</button>';
  document.getElementById('modal-generic').classList.remove('hidden');
  bindModalCloseButtons();
}

let _activeModalCleanup = null;
function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
  if (id === 'modal-generic' && typeof _activeModalCleanup === 'function') {
    try { _activeModalCleanup(); } catch (_) {}
    _activeModalCleanup = null;
  }
}

function bindModalCloseButtons() {
  document.querySelectorAll('[data-close-modal]').forEach((b) => {
    b.onclick = () => closeModal(b.dataset.closeModal);
  });
}
bindModalCloseButtons();

['modal-emergency', 'modal-generic'].forEach((id) => {
  document.getElementById(id)?.addEventListener('click', (e) => {
    if (e.target.id === id) closeModal(id);
  });
});

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'Escape') {
    closeModal('modal-generic');
    closeModal('modal-emergency');
    document.getElementById('oc-customise-backdrop')?.classList.add('hidden');
    document.getElementById('main-chart-panel')?.classList.remove('is-fullscreen');
    mainChart.render();
  } else if (e.key === '[') {
    document.getElementById('btn-sidebar-toggle')?.click();
  } else if (e.key.toLowerCase() === 'f' && state.activePage === 'dashboard') {
    document.getElementById('btn-chart-fs')?.click();
  } else if (e.key >= '1' && e.key <= '9') {
    navigateTo(PAGES[Number(e.key) - 1]);
  } else if (e.key === '0') {
    navigateTo('settings');
  }
});

// ---------- Verified Connection Statuses ----------
const CONN_LABELS = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  connecting: 'Connecting',
  auth_expired: 'Auth Expired',
  data_delayed: 'Data Delayed',
  error: 'Error'
};

function renderTopbarStatuses() {
  const setPill = (id, name, stObj, short = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = `status-pill st-${stObj.state}` + (id === 'pill-worker' ? ' hide-md' : '');
    el.title = `${name}: ${stObj.detail}`;
    el.innerHTML = short
      ? `<span class="status-dot"></span><span>${name}</span>`
      : `<span class="status-dot"></span><span>${name}: ${CONN_LABELS[stObj.state] || stObj.state}</span>`;
  };
  setPill('pill-upstox', 'Upstox', state.conn.upstox);
  setPill('pill-sahi', 'Sahi', state.conn.sahi);
  setPill('pill-worker', 'Worker', state.conn.worker);
  setPill('mob-pill-upstox', 'Upstox', state.conn.upstox, true);
  setPill('mob-pill-sahi', 'Sahi', state.conn.sahi, true);
  setPill('mob-pill-worker', 'Worker', state.conn.worker, true);

  const modeBadge = document.getElementById('hdr-mode-badge');
  const mode = state.workspaceMode;
  modeBadge.textContent = mode;
  modeBadge.className = `badge ${mode === 'LIVE' ? 'b-live' : mode === 'DEMO' ? 'b-demo' : 'b-accent'}`;

  const paused = activeExec().automationPaused;
  [document.getElementById('hdr-auto-badge'), document.getElementById('mob-auto-badge')].filter(Boolean).forEach((el) => {
    el.innerHTML = paused ? 'AUTO PAUSED' : '<span class="pulse-dot"></span> AUTO ON';
    el.className = `badge ${paused ? 'b-warn' : 'b-bull'}`;
  });

  const banner = document.getElementById('global-mode-banner');
  if (mode === 'DEMO') {
    banner.className = 'mode-banner mode-banner-demo';
    banner.innerHTML = `<span><strong>DEMO SIMULATION MODE</strong> — Isolated sandbox (${demoEngine.symbol}). Zero orders reach Upstox, Sahi, or D1.</span>
      <button class="btn btn-sm btn-ghost" id="btn-banner-exit-demo">Return to Paper</button>`;
    document.getElementById('btn-banner-exit-demo').onclick = () => switchWorkspaceMode('PAPER');
  } else if (mode === 'LIVE') {
    banner.className = 'mode-banner mode-banner-live';
    banner.innerHTML = `<span><strong>LIVE BROKER MODE (SAHI)</strong> — Real-money execution via Worker + Verified Static-IP Gateway.</span>
      <button class="btn btn-sm btn-bear" id="btn-banner-kill-live">Disable Live</button>`;
    document.getElementById('btn-banner-kill-live').onclick = () => { execEngine.disableLiveMode();
    liveExecEngine.disableLiveMode(); switchWorkspaceMode('PAPER'); };
  } else {
    banner.className = 'mode-banner hidden';
  }
}

function renderNotifBadge() {
  const el = document.getElementById('hdr-notif-count');
  if (!el) return;
  if (notifMgr.unreadCount > 0) {
    el.textContent = String(Math.min(99, notifMgr.unreadCount));
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

async function verifyWorkerHealth(silent = false) {
  if (!state.workerUrl) {
    state.conn.worker = { state: 'disconnected', detail: 'Worker URL not configured', health: null };
    state.conn.upstox = { state: 'disconnected', detail: 'Requires Worker URL' };
    state.conn.sahi = { state: 'disconnected', detail: 'Requires Worker URL', staticIpVerified: false, gatewayConfigured: false };
    renderTopbarStatuses();
    return null;
  }
  state.conn.worker = { state: 'connecting', detail: 'Checking /api/health...', health: null };
  renderTopbarStatuses();
  try {
    const clean = state.workerUrl.replace(/\/+$/, '');
    const res = await fetch(`${clean}/api/health`, { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
    state.conn.worker = { state: 'connected', detail: `OK v${d.version || '1'} · D1:${d.d1Bound}`, health: d };
    state.conn.sahi.staticIpVerified = Boolean(d.sahiStaticIpVerified);
    state.conn.sahi.gatewayConfigured = Boolean(d.sahiStaticIpGatewayConfigured);
    execEngine.sahiStaticIpVerified = Boolean(d.sahiStaticIpVerified);
    liveExecEngine.sahiStaticIpVerified = Boolean(d.sahiStaticIpVerified);

    const checks = [];
    if (!d.upstoxConfigured) {
      state.conn.upstox = { state: 'disconnected', detail: 'Upstox token not configured in Worker' };
    } else {
      checks.push(verifyUpstoxStatus());
    }
    if (!d.sahiConfigured) {
      state.conn.sahi = { state: 'disconnected', detail: 'SAHI_ACCESS_TOKEN not configured in Worker', staticIpVerified: Boolean(d.sahiStaticIpVerified), gatewayConfigured: Boolean(d.sahiStaticIpGatewayConfigured) };
    } else {
      checks.push(verifySahiStatus());
    }
    if (checks.length) await Promise.allSettled(checks);
    renderTopbarStatuses();
    if (!silent) showToast({ type: 'NEW_SIGNAL', title: 'Worker Verified', body: `D1: ${d.d1Bound} | Upstox: ${d.upstoxConfigured} | Sahi Static IP: ${d.sahiStaticIpVerified}` });
    return d;
  } catch (err) {
    state.conn.worker = { state: 'error', detail: err.message, health: null };
    renderTopbarStatuses();
    if (!silent) showToast({ type: 'BROKER_FAILURE', title: 'Worker Unreachable', body: err.message });
    return null;
  }
}

async function verifyUpstoxStatus() {
  if (!state.workerUrl) return null;
  state.conn.upstox = { state: 'connecting', detail: 'Verifying Upstox Free API...' };
  renderTopbarStatuses();
  try {
    const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/upstox/status`, { headers, cache: 'no-store' });
    const d = await res.json();
    const mapped = String(d.state || 'ERROR').toLowerCase();
    state.conn.upstox = { state: mapped, detail: d.error || (d.niftyLtp ? `Connected (NIFTY ${d.niftyLtp})` : 'Connected') };
    renderTopbarStatuses();
    if (mapped === 'connected') {
      syncUpstoxWebSocketLifecycle();
      if (!isDemoActive() && String(state.dataSource || '').includes('DELAYED')) {
        fetchInstrumentData(state.activeSymbol, true, false).then(() => { renderAll(); syncMainChart(false); }).catch(() => {});
      }
    }
    return d;
  } catch (err) {
    state.conn.upstox = { state: 'error', detail: err.message };
    renderTopbarStatuses();
    return { ok: false, state: 'ERROR', error: err.message };
  }
}

async function verifySahiStatus() {
  if (!state.workerUrl) return null;
  state.conn.sahi = { ...state.conn.sahi, state: 'connecting', detail: 'Verifying Sahi API...' };
  renderTopbarStatuses();
  try {
    const res = await execEngine.liveAdapter.getStatus();
    const mapped = String(res.state || (res.ok ? 'CONNECTED' : 'ERROR')).toLowerCase();
    state.conn.sahi = {
      state: mapped,
      staticIpVerified: Boolean(res.staticIpVerified),
      gatewayConfigured: Boolean(res.gatewayConfigured),
      detail: res.error || res.reason || (res.staticIpVerified ? 'Connected · Static IP Verified' : 'Connected (Read-Only) · Static IP NOT verified')
    };
    execEngine.sahiStaticIpVerified = Boolean(res.staticIpVerified);
    liveExecEngine.sahiStaticIpVerified = Boolean(res.staticIpVerified);
    renderTopbarStatuses();
    return res;
  } catch (err) {
    state.conn.sahi = { ...state.conn.sahi, state: 'error', detail: err.message };
    renderTopbarStatuses();
    return null;
  }
}

['pill-upstox', 'mob-pill-upstox'].forEach((id) => document.getElementById(id)?.addEventListener('click', () => { navigateTo('settings'); selectSettingsSection('upstox'); }));
['pill-sahi', 'mob-pill-sahi'].forEach((id) => document.getElementById(id)?.addEventListener('click', () => { navigateTo('settings'); selectSettingsSection('sahi'); }));
['pill-worker', 'mob-pill-worker'].forEach((id) => document.getElementById(id)?.addEventListener('click', () => { navigateTo('settings'); selectSettingsSection('worker'); }));

// ---------- Unified Symbol Switching (Fixes Stale Watchlist / Clean Levels Bug) ----------
async function selectActiveSymbol(symbol, { autoFetch = true } = {}) {
  if (!symbol) return;
  state.activeSymbol = symbol;

  if (isDemoActive()) {
    if (demoEngine.symbol !== symbol) {
      demoEngine.loadScenario(demoEngine.scenarioId, symbol, false);
    }
    renderAll();
    syncMainChart(true);
    return;
  }

  // Immediately hydrate from cached evaluation OR clear stale previous-symbol levels!
  const snap = state.scannerRows.get(symbol);
  if (snap) {
    state.ltp = snap.ltp;
    state.ohlcDate = snap.ohlcDate || null;
    state.dailyATR = snap.dailyATR || null;
    state.cleanLevels = snap.cleanLevels || null;
    state.orbRange = snap.orbRange || null;
    state.playbook = snap.playbook || null;
    state.swings = snap.swings || [];
    state.lastResult = snap.stRes || null;
    state.dataSource = snap.source || state.dataSource;
    state.lastEvalTime = snap.updatedAt || null;
  } else {
    // NEVER display the previous symbol's Clean Levels or Signals!
    state.ltp = state.marketQuotes.get(symbol)?.ltp ?? null;
    state.ohlcDate = null;
    state.dailyATR = null;
    state.cleanLevels = null;
    state.orbRange = null;
    state.playbook = null;
    state.swings = [];
    state.lastResult = null;
    state.lastEvalTime = null;
  }

  renderAll();
  syncMainChart(true);

  if (autoFetch && !state.barsBySymbol.has(symbol)) {
    const inst = getInstrumentBySymbol(symbol);
    if (inst && (inst.yahoo || inst.upstoxKey)) {
      state.loadingSymbol = symbol;
      renderDashboard();
      try {
        await fetchInstrumentData(symbol, true);
      } catch (_) {}
      state.loadingSymbol = null;
      renderAll();
      syncMainChart(true);
    }
  }
}

// ---------- Global Reactive Change Propagation ----------
function getActiveStrategyConfig() {
  return { ...DEFAULT_STRATEGY_CONFIG, strictVolumeGate: Boolean(uiPrefs.strictVolumeGate), ...strategyCfgOverrides };
}

function reEvaluateAllCachedSymbols() {
  const cfg = getActiveStrategyConfig();
  demoEngine.setStrategyConfig(cfg);
  for (const [sym, cache] of state.barsBySymbol.entries()) {
    const inst = getInstrumentBySymbol(sym);
    if (!inst || !cache.bars5m?.length) continue;
    runUnifiedEvaluation(inst, cache.bars5m, cache.bars60m || resampleToHTF(cache.bars5m, 60), cache.bars1d || resampleToDaily(cache.bars5m), cache.ltp, cache.source, cache.bars1m || null);
  }
  renderAll();
}

function patchHeaderLatencyPill() {
  const latPill = document.getElementById('hdr-latency-pill');
  if (!latPill) return;
  const symsCnt = getScopedFastFetchSymbols().length;
  if (Number.isFinite(state.lastLatencyMs)) {
    const wkPart = Number.isFinite(state.lastWorkerLatencyMs) ? ` · API ${state.lastWorkerLatencyMs}ms` : '';
    latPill.textContent = `${state.lastLatencyMs}ms${wkPart}`;
    latPill.className = `badge num ${state.lastLatencyMs <= 350 ? 'b-bull' : state.lastLatencyMs <= 650 ? 'b-warn' : 'b-bear'}`;
    latPill.title = `Scoped Fetch (${symsCnt} sym): Total RTT ${state.lastLatencyMs}ms${wkPart} · Source: ${state.lastQuoteSource || '--'}`;
  } else {
    latPill.textContent = `${symsCnt} syms`;
    latPill.className = 'badge b-neutral num';
  }
}

function syncAutomationControlsUI() {
  const r = execEngine.riskCfg || {};
  const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };

  setChk('chk-live-autopoll', uiPrefs.autoPollEnabled);
  setVal('sel-autopoll-sec', uiPrefs.pollSeconds);
  setChk('chk-live-autoexec', uiPrefs.autoExecuteSignals);
  setChk('chk-live-automoni', uiPrefs.autoMonitorTrades);

  setChk('cfg-auto-poll', uiPrefs.autoPollEnabled);
  setVal('cfg-poll-sec', uiPrefs.pollSeconds);
  setChk('cfg-auto-exec', uiPrefs.autoExecuteSignals);
  setChk('cfg-auto-moni', uiPrefs.autoMonitorTrades);
  setChk('cfg-auto-rev', execEngine.autoReversalEnabled);
  setChk('cfg-enforce-ip', uiPrefs.enforceStaticIpGate);
  const spc = uiPrefs.spreadCfg || DEFAULT_SPREAD_CONFIG;
  setChk('cfg-single-opt-on', spc.singleOptEnabled !== false);
  setChk('cfg-spread-on', Boolean(spc.spreadEnabled));
  setVal('cfg-coexec-mode', spc.coExecMode || 'SMART_AUTO');
  setVal('cfg-spread-pref', spc.spreadPreference || 'AUTO_BEST');
  setVal('cfg-spread-legpick', spc.legPickMode || 'DELTA');
  setVal('cfg-spread-cr-tp', spc.creditTargetPct ?? 60);
  setVal('cfg-spread-cr-sl', spc.creditStopLossMult ?? 1.5);
  setVal('cfg-peridx-nifty', spc.perIndexMode?.NIFTY || 'SPREAD');
  setVal('cfg-peridx-sensex', spc.perIndexMode?.SENSEX || 'SINGLE_OPT');
  setChk('cfg-spread-ic-on', Boolean(spc.ironCondorEnabled));
  syncTradingListBadges();

  setChk('cfg-poll-afterhours', Boolean(uiPrefs.allowAfterHoursAutoPoll));
  setChk('cfg-futures-vol-proxy', uiPrefs.useFuturesVolumeProxy !== false);
  setChk('cfg-strict-vol-gate', Boolean(uiPrefs.strictVolumeGate));
  setChk('cfg-upstox-ws', uiPrefs.upstoxWsEnabled !== false);
  setVal('cfg-live-exit-rule', uiPrefs.liveExitRule || 'PARTIAL_T1_TRAIL');
  setVal('cfg-expiry-timestop', uiPrefs.expiryTimeStopMins ?? 20);
  setChk('cfg-expiry-theta-shield', uiPrefs.expiryThetaShield !== false);
  setChk('cfg-herozero-on', Boolean(uiPrefs.heroZeroEnabled));
  setVal('cfg-herozero-risk', uiPrefs.heroZeroMaxRiskINR ?? 2500);
  setVal('cfg-herozero-maxatt', uiPrefs.heroZeroMaxAttempts ?? 2);
  setVal('cfg-herozero-vol', uiPrefs.heroZeroMinVol ?? 1.5);
  setChk('cfg-plock-on', r.profitLockEnabled !== false);
  setVal('cfg-plock-trig', r.profitLockTriggerINR ?? 5000);
  setVal('cfg-plock-floor', r.profitLockFloorINR ?? 3000);
  setVal('cfg-cd-losses', r.cooldownAfterLosses ?? 2);
  setVal('cfg-cd-mins', r.cooldownMinutes ?? 30);
  setChk('cfg-manual-t3', Boolean(r.manualT3Book));
  setChk('cfg-spread-guard', r.spreadGuardEnabled !== false);
  setVal('cfg-spread-maxpct', r.maxSpreadPct ?? 2.5);
  setVal('cfg-limit-buf', r.smartLimitBufferINR ?? 0.5);
  setVal('cfg-chase-sec5m', r.autoExecMaxAgeSec5m ?? 45);
  setVal('cfg-chase-sec1m', r.autoExecMaxAgeSec1m ?? 25);
  setVal('cfg-chase-t1pct', r.maxChaseT1Pct ?? 35);
  const hzB = document.getElementById('cfg-herozero-badge');
  if (hzB) {
    hzB.textContent = uiPrefs.heroZeroEnabled ? `ON · Max ₹${uiPrefs.heroZeroMaxRiskINR || 2500} · 2× Free-Roll` : 'OFF · 2× Free-Roll';
    hzB.className = `badge ${uiPrefs.heroZeroEnabled ? 'b-bull' : 'b-neutral'}`;
  }

  const mkt = getIndianMarketStatus();
  const permitted = isAutoPollPermittedNow();
  const hdrAuto = document.getElementById('btn-hdr-auto-toggle');
  if (hdrAuto) {
    if (!uiPrefs.autoPollEnabled || execEngine.automationPaused) {
      hdrAuto.textContent = 'Auto: OFF';
      hdrAuto.className = 'hdr-mini-btn';
    } else if (!permitted) {
      hdrAuto.textContent = mkt.isHoliday ? 'Holiday Pause' : 'Closed Pause';
      hdrAuto.className = 'hdr-mini-btn is-holiday';
      hdrAuto.title = `${mkt.label} — Auto-Fetch paused automatically. Tap ↻ Fetch for manual refresh.`;
    } else {
      hdrAuto.textContent = `Auto: ${uiPrefs.pollSeconds}s`;
      hdrAuto.className = 'hdr-mini-btn is-on';
      hdrAuto.title = `Streaming ${getScopedFastFetchSymbols().length} symbol(s) every ${uiPrefs.pollSeconds}s`;
    }
  }

  patchHeaderLatencyPill();

  const ind = document.getElementById('auto-live-indicator');
  const stTxt = document.getElementById('auto-poll-status');
  const pBtn = document.getElementById('btn-quick-pause-auto');
  const paused = activeExec().automationPaused;

  if (pBtn) pBtn.textContent = paused ? 'Resume Auto' : 'Pause Auto';
  if (ind && stTxt) {
    if (paused) {
      ind.className = 'badge b-warn';
      ind.textContent = 'AUTO PAUSED';
      stTxt.textContent = 'Paused by user';
    } else if (isDemoActive()) {
      ind.className = demoEngine.playing ? 'badge b-bull' : 'badge b-accent';
      ind.innerHTML = demoEngine.playing ? '<span class="pulse-dot"></span> DEMO LIVE' : 'DEMO READY';
      stTxt.textContent = `Demo ${demoEngine.speed}x · Bar ${demoEngine.cursor}/${demoEngine.allBars.length}`;
    } else if (uiPrefs.autoPollEnabled) {
      ind.className = 'badge b-bull';
      ind.innerHTML = `<span class="pulse-dot"></span> LIVE ${uiPrefs.pollSeconds}s`;
      const lat = state.lastLatencyMs != null ? ` · ${state.lastLatencyMs}ms` : '';
      const src = state.lastQuoteSource || (state.workerUrl ? 'Worker' : 'Public Feed');
      stTxt.textContent = `${src}${lat}` + (uiPrefs.autoExecuteSignals ? ' · Auto-Exec ON' : '');
    } else {
      ind.className = 'badge b-neutral';
      ind.textContent = 'PAUSED';
      stTxt.textContent = 'Live Stream OFF — tap Live Stream to resume';
    }
  }
}


// ---------- Index Spot Trading Instruments Allow-List (Strict Execution Scope) ----------
function isSymbolInTradeList(symbol) {
  return isTradableIndexSpot(symbol) && uiPrefs.tradingInstruments.includes(symbol);
}

function updateTradingInstruments(nextSymbols, { silentToast = false } = {}) {
  const clean = Array.from(new Set((nextSymbols || []).filter((s) => isTradableIndexSpot(s))));
  uiPrefs.tradingInstruments = clean;
  saveUIPrefs();
  execEngine.setTradeInstrumentScope({ indexSpotOnly: true, allowedSymbols: clean });
  liveExecEngine.setTradeInstrumentScope({ indexSpotOnly: true, allowedSymbols: clean });
  syncTradingListBadges();
  renderSettingsTradeLists();
  syncCloudAutomationConfig(true);
  syncClearVaultStats();
  renderAll();
  if (!silentToast) {
    showToast({
      type: 'NEW_SIGNAL',
      title: 'Trading Instruments Updated',
      body: clean.length ? `Active Index Spots: ${clean.join(', ')} (Stocks excluded)` : 'Trade list cleared — no trades will execute until an Index Spot is checked.'
    });
  }
}

function toggleTradingInstrument(symbol, checked) {
  if (!isTradableIndexSpot(symbol)) return;
  const set = new Set(uiPrefs.tradingInstruments);
  if (checked) set.add(symbol);
  else set.delete(symbol);
  updateTradingInstruments(Array.from(set), { silentToast: true });
}

function syncTradingListBadges() {
  const list = uiPrefs.tradingInstruments;
  const isEmpty = list.length === 0;
  const summary = isEmpty
    ? 'None Selected'
    : (list.length <= 2 ? list.join(', ') : `${list.slice(0, 2).join(', ')} +${list.length - 2}`);

  const lblDash = document.getElementById('trade-list-btn-label');
  const btnDash = document.getElementById('btn-trade-list-menu');
  if (lblDash) lblDash.textContent = `Trade List (Index): ${summary} (${list.length})`;
  if (btnDash) btnDash.classList.toggle('is-empty', isEmpty);

  const lblSig = document.getElementById('sig-trade-list-label');
  const btnSig = document.getElementById('btn-sig-trade-list-menu');
  if (lblSig) lblSig.textContent = `Trade List: ${summary}`;
  if (btnSig) btnSig.classList.toggle('is-empty', isEmpty);

  const lblTrd = document.getElementById('trades-trade-list-label');
  const btnTrd = document.getElementById('btn-trades-trade-list-menu');
  if (lblTrd) lblTrd.textContent = `Trade List: ${summary}`;
  if (btnTrd) btnTrd.classList.toggle('is-empty', isEmpty);

  const fBtn = document.getElementById('btn-sig-tradelist-only');
  if (fBtn) fBtn.classList.toggle('on', Boolean(uiPrefs.sigTradeListOnly));
}

function buildTradeInstChecklistHtml(prefix) {
  return TRADABLE_INDEX_SPOTS.map((inst) => {
    const checked = uiPrefs.tradingInstruments.includes(inst.symbol);
    const q = state.marketQuotes.get(inst.symbol);
    const pxTxt = Number.isFinite(q?.ltp) ? q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '--';
    const chgCls = (q?.changePct ?? 0) >= 0 ? 'bull' : 'bear';
    const chgTxt = q?.changePct != null ? `${q.changePct >= 0 ? '+' : ''}${q.changePct}%` : '--';
    return `
      <label class="trade-inst-item ${checked ? 'selected' : ''}" data-ti-row="${inst.symbol}">
        <div class="trade-inst-left">
          <input type="checkbox" data-ti-chk="${prefix}" data-ti-sym="${inst.symbol}" ${checked ? 'checked' : ''} />
          <div>
            <div><strong>${inst.symbol}</strong> <span class="muted" style="font-size:11px;">(${inst.name})</span></div>
            <div class="trade-inst-meta">${inst.exchange} Index Spot · Option Lot ${inst.lotSize} · Step ${inst.strikeStep} · ${inst.expiry}</div>
          </div>
        </div>
        <div class="trade-inst-right">
          <div class="num" style="font-weight:700;font-size:12px;">${pxTxt}</div>
          <div class="num ${q?.changePct != null ? chgCls : 'muted'}" style="font-size:10.5px;">${chgTxt}</div>
        </div>
      </label>`;
  }).join('');
}

function bindTradeInstCheckboxes(container, prefix) {
  if (!container) return;
  container.querySelectorAll(`[data-ti-chk="${prefix}"]`).forEach((chk) => {
    chk.addEventListener('change', () => {
      toggleTradingInstrument(chk.dataset.tiSym, chk.checked);
      chk.closest('.trade-inst-item')?.classList.toggle('selected', chk.checked);
    });
  });
}

function renderSettingsTradeLists() {
  const c1 = document.getElementById('settings-auto-tradelist');
  if (c1) {
    c1.innerHTML = buildTradeInstChecklistHtml('setauto');
    bindTradeInstCheckboxes(c1, 'setauto');
  }
  const c2 = document.getElementById('settings-inst-tradelist');
  if (c2) {
    c2.innerHTML = buildTradeInstChecklistHtml('setinst');
    bindTradeInstCheckboxes(c2, 'setinst');
  }
}

function openTradingInstrumentsMenu() {
  openModal(
    'Trading Instruments — Index Spot Only',
    `
      <div class="panel" style="background:var(--bg-subtle);font-size:12px;">
        <strong>Strict Execution Scope (Index Spot Only):</strong><br/>
        Only the Index Spot instruments checked below can execute automatic or manual trades (via ATM CE/PE options). <strong>Stocks &amp; India VIX are excluded from trading</strong> and remain view-only in Charts &amp; Market Scanner.
      </div>
      <div class="flex">
        <button class="btn btn-sm btn-ghost" id="btn-ti-preset-ns">NIFTY + SENSEX</button>
        <button class="btn btn-sm btn-ghost" id="btn-ti-preset-nb">NIFTY + BANKNIFTY</button>
        <button class="btn btn-sm btn-ghost" id="btn-ti-preset-all">Select All 5 Indices</button>
        <button class="btn btn-sm btn-ghost" id="btn-ti-preset-none">Clear All</button>
      </div>
      <div id="modal-ti-list" class="trade-inst-list">${buildTradeInstChecklistHtml('modal')}</div>
    `,
    `<button class="btn btn-sm" data-close-modal="modal-generic">Done</button>`
  );

  const listBox = document.getElementById('modal-ti-list');
  bindTradeInstCheckboxes(listBox, 'modal');

  const applyPreset = (syms) => {
    updateTradingInstruments(syms);
    if (listBox) {
      listBox.innerHTML = buildTradeInstChecklistHtml('modal');
      bindTradeInstCheckboxes(listBox, 'modal');
    }
  };
  document.getElementById('btn-ti-preset-ns').onclick = () => applyPreset(['NIFTY', 'SENSEX']);
  document.getElementById('btn-ti-preset-nb').onclick = () => applyPreset(['NIFTY', 'BANKNIFTY']);
  document.getElementById('btn-ti-preset-all').onclick = () => applyPreset(TRADABLE_INDEX_SPOT_SYMBOLS);
  document.getElementById('btn-ti-preset-none').onclick = () => applyPreset([]);
}

// ---------- Mode Switching ----------
function switchWorkspaceMode(targetMode) {
  if (targetMode === 'DEMO') {
    state.workspaceMode = 'DEMO';
    state.activeSymbol = demoEngine.symbol;
    configurePolling();
    renderAll();
    syncMainChart(true);
    return true;
  }
  if (targetMode === 'PAPER') {
    demoEngine.pause();
    execEngine.disableLiveMode();
    liveExecEngine.disableLiveMode();
    state.workspaceMode = 'PAPER';
    configurePolling();
    selectActiveSymbol(state.activeSymbol, { autoFetch: false });
    return true;
  }
  if (targetMode === 'LIVE') {
    if (!state.workerUrl) {
      alert('Configure and verify your Cloudflare Worker URL first.');
      return false;
    }
    const ok = confirm(
      'LIVE TRADING ACTIVATION WARNING:\n\n' +
      'Real orders will be submitted to Sahi via your Cloudflare Worker & registered Static-IP Execution Gateway.\n' +
      'Confirm you have verified broker authentication, risk limits, and static IP registration.'
    );
    if (!ok) return false;
    const res = liveExecEngine.enableLiveMode(true, {
      requireStaticIp: uiPrefs.enforceStaticIpGate,
      sahiStaticIpVerified: state.conn.sahi.staticIpVerified
    });
    if (!res.ok) {
      alert(`Live Mode Blocked:\n${res.reason}`);
      return false;
    }
    demoEngine.pause();
    state.workspaceMode = 'LIVE';
    configurePolling();
    renderAll();
    return true;
  }
  return false;
}

// ---------- Market Data Evaluation & Real-Market Auto-Execution ----------
function runUnifiedEvaluation(inst, ltfBars, htfBars, dailyBars, ltp, sourceLabel = state.dataSource, bars1m = null) {
  const cmp = ltp ?? ltfBars[ltfBars.length - 1]?.close ?? null;
  let cleanLevels = null, playbook = null, swings = [], dailyATR = null, ohlcDate = null;

  const completed = selectCompletedDailyBar(dailyBars);
  if (completed?.prevBar) {
    ohlcDate = completed.ohlcDate;
    dailyATR = computeDailyATR14(dailyBars, cmp || completed.prevBar.close);
    cleanLevels = computeCleanLevels(completed.prevBar, completed.todayOpen, { levelDecimals: inst.levelDecimals ?? 0 });
    const refCmp = cmp || completed.prevBar.close;
    playbook = buildIntradayPlaybook(cleanLevels.levels, refCmp, dailyATR, inst.precision ?? 2);
    swings = buildSwingSetups(cleanLevels.levels, refCmp, dailyATR, inst.precision ?? 2);
  }

  const activeCfg = getActiveStrategyConfig();
  const stRes = evaluateSupertrendStrategy(inst, ltfBars, htfBars, activeCfg);
  const orbRes = evaluateORB930Strategy(inst, ltfBars, activeCfg, bars1m);
  const vwapRes = evaluateVwapPriceActionStrategy(inst, ltfBars, activeCfg);

  const combinedSignals = [
    ...(state.engines.supertrend !== false ? stRes.signals : []),
    ...(state.engines.orb930 !== false ? orbRes.signals : []),
    ...(state.engines.vwapPA !== false ? vwapRes.signals : [])
  ].sort((a, b) => a.timestamp - b.timestamp);

  if (cleanLevels) {
    combinedSignals.forEach((s) => { s.levelConfluence = evaluateLevelConfluence(s, cleanLevels.levels, dailyATR); });
  }
  stRes.allSignals = combinedSignals;
  stRes.signals = combinedSignals;
  stRes.orbRange = orbRes.latestOrb || null;
  stRes.orbRanges = orbRes.orbRanges || [];

  const prevQuote = state.marketQuotes.get(inst.symbol);
  const tickDir = (Number.isFinite(cmp) && Number.isFinite(prevQuote?.ltp))
    ? (cmp > prevQuote.ltp ? 'up' : cmp < prevQuote.ltp ? 'dn' : null)
    : null;

  const prevC = completed?.prevBar?.close ?? dailyBars?.[dailyBars.length - 2]?.close ?? ltfBars[0]?.open ?? cmp;
  const chg = (Number.isFinite(cmp) && Number.isFinite(prevC)) ? Number((cmp - prevC).toFixed(2)) : null;
  const chgPct = (Number.isFinite(chg) && prevC > 0) ? Number(((chg / prevC) * 100).toFixed(2)) : null;
  const lastVol = ltfBars[ltfBars.length - 1]?.volume ?? 0;

  state.marketQuotes.set(inst.symbol, {
    ltp: cmp, prevClose: prevC, change: chg, changePct: chgPct, volume: lastVol,
    updatedAt: Date.now(), source: sourceLabel, tickDir
  });
  state.scannerRows.set(inst.symbol, {
    symbol: inst.symbol, ltp: cmp, changePct: chgPct, volume: lastVol,
    latest: stRes.latest, signals: stRes.signals, stRes,
    cleanLevels, orbRange: stRes.orbRange || null, playbook, swings, dailyATR, ohlcDate,
    updatedAt: Date.now(), source: sourceLabel
  });

  if (inst.symbol === state.activeSymbol) {
    state.ltp = cmp;
    state.ohlcDate = ohlcDate;
    state.dailyATR = dailyATR;
    state.cleanLevels = cleanLevels;
    state.playbook = playbook;
    state.swings = swings;
    state.lastResult = stRes;
    state.orbRange = stRes.orbRange || null;
    state.dataSource = sourceLabel;
    state.lastEvalTime = Date.now();
  }
  return { stRes, cleanLevels, playbook, swings };
}


/**
 * Update open trades for a symbol (including Paper Index Options tracked via underlying index LTP)
 * and trigger T1->Cost, T2->T1, T3/SL Exit automatically.
 */
async function getOrFetchOptionChain(symbol, { forceRefresh = false, expiryOverride = null } = {}) {
  const inst = getInstrumentBySymbol(symbol);
  if (!inst || inst.category !== 'INDEX' || symbol === 'INDIAVIX') return null;

  const cached = state.optionChainsBySymbol.get(symbol);
  const exp = expiryOverride || cached?.expiry || getUpcomingExpiries(symbol, 1)[0]?.expiryCode;
  const spot = (isDemoActive() && symbol === demoEngine.symbol)
    ? demoEngine.getCurrentLTP()
    : (state.marketQuotes.get(symbol)?.ltp ?? state.barsBySymbol.get(symbol)?.ltp ?? state.ltp);

  if (!forceRefresh && cached && cached.expiry === exp && (Date.now() - cached.fetchedAt) < 12000 && cached.isLiveBrokerData) {
    return cached;
  }

  // Tier 1: Real Upstox Free API V2 Put/Call Option Chain + Live Greeks (all 5 indices including BSE SENSEX)
  if (!isDemoActive() && state.workerUrl && state.conn.upstox.state === 'connected') {
    try {
      const liveChain = await fetchUpstoxOptionChain({
        workerUrl: state.workerUrl,
        apiSecret: state.workerApiKey,
        symbol,
        expiry: exp,
        spot,
        strikeStep: inst.strikeStep || 50,
        strikesEachSide: Number(state.ocStrikesEachSide) || 10
      });
      state.optionChainsBySymbol.set(symbol, liveChain);
      state.ocLastLivePollAt = Date.now();
      return liveChain;
    } catch (_) {}
  }

  // Tier 2: Real NSE India Live Option Chain via Cloudflare Worker (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY)
  if (!isDemoActive() && state.workerUrl && symbol !== 'SENSEX') {
    try {
      const nseChain = await fetchNseOptionChain({
        workerUrl: state.workerUrl,
        apiSecret: state.workerApiKey,
        symbol,
        expiry: exp,
        spot,
        strikeStep: inst.strikeStep || 50,
        strikesEachSide: Number(state.ocStrikesEachSide) || 10
      });
      state.optionChainsBySymbol.set(symbol, nseChain);
      state.ocLastLivePollAt = Date.now();
      return nseChain;
    } catch (_) {}
  }

  // Tier 3: Transparent Black-Scholes Model Fallback (Demo or when both Upstox & NSE are unreachable)
  if (!Number.isFinite(spot) || spot <= 0) return cached || null;
  const vix = state.marketQuotes.get('INDIAVIX')?.ltp || 14.5;
  const estChain = buildEstimatedOptionChain({
    symbol, spot, strikeStep: inst.strikeStep || 50, expiry: exp, vix, strikesEachSide: Number(state.ocStrikesEachSide) || 10, isDemo: isDemoActive(), spotChange: state.marketQuotes.get(symbol)?.change || 0
  });
  if (estChain) state.optionChainsBySymbol.set(symbol, estChain);
  return estChain;
}

async function pollOpenTradeOptionLtps(force = false) {
  if (isDemoActive() || !state.workerUrl || state.conn.upstox.state !== 'connected' || state.openOptLtpInFlight) return;
  const now = Date.now();
  if (!force && (now - (state.openOptLtpLastPollAt || 0)) < 1800) return;

  const openTrades = activeTM().getOpenTrades();
  if (!openTrades.length) return;

  const keys = [];
  for (const t of openTrades) {
    if (t.symbolToken) keys.push(t.symbolToken);
    else if (t.underlying && Number.isFinite(t.strike) && t.optionType) {
      // Backfill symbolToken from cached Option Chain if missing on an older trade
      const ch = state.optionChainsBySymbol.get(t.underlying);
      const r = ch?.rows?.find((x) => x.strike === t.strike);
      const leg = t.optionType === 'PE' ? r?.pe : r?.ce;
      if (leg?.symbolToken) { t.symbolToken = leg.symbolToken; keys.push(leg.symbolToken); }
    }
    if (Array.isArray(t.legs)) {
      t.legs.forEach((l) => { if (l.symbolToken) keys.push(l.symbolToken); });
    }
  }
  const uniqueKeys = Array.from(new Set(keys)).slice(0, 60);
  if (!uniqueKeys.length) return;

  state.openOptLtpInFlight = true;
  state.openOptLtpLastPollAt = now;
  try {
    const cleanUrl = state.workerUrl.replace(/\/+$/, '');
    const res = await fetch(`${cleanUrl}/api/upstox/quotes?keys=${encodeURIComponent(uniqueKeys.join(','))}`);
    if (!res.ok) return;
    const d = await res.json().catch(() => ({}));
    if (d.ok && d.quotes) {
      for (const [k, q] of Object.entries(d.quotes)) {
        if (Number.isFinite(Number(q?.ltp)) && Number(q.ltp) > 0) {
          state.liveOptionLtpByToken.set(k, { ltp: Number(q.ltp), prevClose: Number(q.prevClose) || null, updatedAt: Date.now() });
        }
      }
      // Immediately patch Open Positions & KPIs with real exchange Option LTPs!
      patchLivePositionsAndKPIsDOM();
    }
  } catch (_) {}
  finally { state.openOptLtpInFlight = false; }
}

function lookupOptionMarkPrice(trade, spotLtp) {
  // Tier 1: Exact real-time Upstox V3 exchange LTP for this open contract (< 30s fresh!)
  if (trade.symbolToken) {
    const liveTok = state.liveOptionLtpByToken.get(trade.symbolToken);
    if (liveTok && Number.isFinite(liveTok.ltp) && liveTok.ltp > 0 && (Date.now() - liveTok.updatedAt) <= 30000) {
      return liveTok.ltp;
    }
  }
  // Tier 2: Live Option Chain LTP ONLY if chain was refreshed within last 15s (never stale frozen entry price!)
  const chain = state.optionChainsBySymbol.get(trade.underlying);
  if (chain && chain.isLiveBrokerData && (Date.now() - (chain.fetchedAt || 0)) <= 15000 && Number.isFinite(trade.strike) && trade.optionType) {
    const row = chain.rows.find((r) => r.strike === trade.strike);
    const leg = trade.optionType === 'PE' ? row?.pe : row?.ce;
    if (leg && Number.isFinite(leg.ltp) && leg.ltp > 0) {
      return leg.ltp;
    }
  }
  // Tier 3: Instant Delta-Gamma mark from live underlying Spot (prevents ₹0.00 freeze between V3 option ticks!)
  const refSpot = trade.spotTracking?.spotEntry ?? trade.underlyingEntryRef ?? spotLtp;
  const dS = spotLtp - refSpot;
  const inferredIsLongSpot = trade.underlyingDirection
    ? trade.underlyingDirection === 'LONG'
    : (trade.optionType === 'PE' ? false : true);
  const signedDelta = Number.isFinite(trade.greeks?.delta)
    ? trade.greeks.delta
    : (inferredIsLongSpot ? 0.55 : -0.55);
  const gamma = Number.isFinite(trade.greeks?.gamma) ? trade.greeks.gamma : 0;
  const dOpt = (signedDelta * dS) + (0.5 * gamma * dS * dS);
  return Math.max(0.5, Number((trade.originalEntry + dOpt).toFixed(2)));
}

async function resolveGreeksOptionQuoteForSignal(sig, inst, { requireLiveBrokerChain = false } = {}) {
  const chain = await getOrFetchOptionChain(inst.symbol, { forceRefresh: false });
  if (!chain) return { ok: false, reason: `Option chain unavailable for ${inst.symbol} — fetch live price first.` };
  if (requireLiveBrokerChain && !chain.isLiveBrokerData) {
    return { ok: false, reason: `LIVE Mode requires Upstox live Option Chain for ${inst.symbol}. Add your Upstox Free API token in Settings -> 2. Upstox Free API.` };
  }
  const picked = selectStrikeByGreeks(chain, sig.direction, uiPrefs.greeksCfg);
  if (!picked.ok) return picked;

  const projected = projectOptionLevelsFromSpot({
    spotEntry: sig.entry,
    spotSL: sig.sl,
    spotT1: sig.t1,
    spotT2: sig.t2,
    spotT3: sig.t3,
    currentSpot: chain.spot,
    optionLeg: picked.leg,
    lotSize: inst.lotSize
  });
  if (!projected) return { ok: false, reason: 'Unable to project option risk from Greeks.' };
  return { ok: true, quote: { ...projected, expiry: picked.expiry, isLiveBrokerData: chain.isLiveBrokerData, warnings: picked.warnings }, picked, chain };
}

function markAndTrailOpenTrades(symbol, ltp) {
  let changed = false;
  if (!Number.isFinite(ltp) || isDemoActive()) return false;
  const tm = activeTM();
  const ex = activeExec();
  const istNow = new Date(Date.now() + 19800000);
  const istMins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
  const isEodWindow = getIndianMarketStatus().isOpen && istMins >= (15 * 60 + 15);

  for (const t of tm.getOpenTrades()) {
    // Intraday 15:15 IST Auto Square-Off directly in browser (mirrors 24x7 Cloud Worker!)
    if (isEodWindow && (t.underlying === symbol || t.instrument === symbol)) {
      const eodMark = t.structureType === 'SPREAD' ? null : (t.spotTracking ? lookupOptionMarkPrice(t, ltp) : ltp);
      ex.exitPosition(t.tradeId, eodMark ?? getTradeMarkPrice(t), 'EOD_1515_SQUAREOFF')
        .then((r) => { if (r?.ok) renderAll(); })
        .catch(() => {});
      changed = true;
      continue;
    }
    if (t.structureType === 'SPREAD' && t.underlying === symbol) {
      const chain = state.optionChainsBySymbol.get(symbol);
      const spMark = markSpreadTrade(t, chain, ltp);
      if (spMark) {
        ex.evaluateSpreadTick(t.tradeId, ltp, spMark).then((res) => {
          if (res?.action === 'CLOSED' || (res?.actions && res.actions.length)) renderAll();
        }).catch(() => {});
      }
      continue;
    }
    if (t.underlying === symbol && t.spotTracking) {
      const optMark = lookupOptionMarkPrice(t, ltp);
      t.lastMarkedPrice = optMark;
      const tickRes = ex.evaluateSpotAndOptionTick(t.tradeId, ltp, optMark, { exitRule: uiPrefs.liveExitRule || 'PARTIAL_T1_TRAIL', expiryTimeStopMins: Number(uiPrefs.expiryTimeStopMins) || 0 });
      if (tickRes?.action === 'CLOSED' || (tickRes?.actions && tickRes.actions.length)) changed = true;
    } else if (t.instrument === symbol) {
      t.lastMarkedPrice = ltp;
      const tickRes = ex.evaluatePriceTick(t.tradeId, ltp);
      if (tickRes?.action === 'CLOSED' || (tickRes?.actions && tickRes.actions.length)) changed = true;
    }
  }
  if (!isDemoActive() && ex.riskCfg?.profitLockEnabled) {
    const liveUnr = tm.getOpenTrades().reduce((s, t) => s + tm.calcUnrealizedPnL(t, getTradeMarkPrice(t)), 0);
    ex.checkProfitLockGuard(liveUnr, getTradeMarkPrice).then((locked) => { if (locked) renderAll(); }).catch(() => {});
  }
  return changed;
}

const _execInFlightBySym = new Set();
const _fetchInFlightBySym = new Map();

async function notifyAndAutoExecuteSignals(inst, stRes, { allowAutoExec = false } = {}) {
  if ((!state.engines.supertrend && !state.engines.orb930 && !state.engines.vwapPA) || !stRes?.signals?.length || isDemoActive()) return;
  if (_execInFlightBySym.has(inst.symbol)) return;
  _execInFlightBySym.add(inst.symbol);
  try {
    return await _notifyAndAutoExecuteSignalsLocked(inst, stRes, { allowAutoExec });
  } finally {
    _execInFlightBySym.delete(inst.symbol);
  }
}

async function _notifyAndAutoExecuteSignalsLocked(inst, stRes, { allowAutoExec = false } = {}) {
  const ex = activeExec();
  const tm = activeTM();
  const nowMs = Date.now();
  const maxAgeMs = Math.max(2 * 60 * 1000, (Number(uiPrefs.signalFreshnessMin) || 20) * 60 * 1000);
  const telegramMaxDelayMs = Math.min(maxAgeMs, 4 * 60 * 1000); // Strict 4-min cutoff: zero delayed Telegram alerts!
  ex.signalMaxAgeMs = maxAgeMs;

  const recentSigs = stRes.signals.slice(-4).filter((s) => s && s.confirmed);
  if (!recentSigs.length) return;

  // Ensure Option Chain is warm once for all fresh signals (zero redundant fetches!)
  const hasAnyFresh = recentSigs.some((s) => {
    const closeMs = s.signalCloseTime || (s.timestamp + (s.entryTimeframe === '1m' ? 60000 : 300000));
    return (nowMs - closeMs) <= maxAgeMs;
  });
  if (!hasAnyFresh) return;

  let warmChain = state.optionChainsBySymbol.get(inst.symbol) || null;
  if (inst.category === 'INDEX' && inst.symbol !== 'INDIAVIX' && (!warmChain || !warmChain.isLiveBrokerData || (nowMs - (warmChain.fetchedAt || 0)) >= 15000)) {
    warmChain = await getOrFetchOptionChain(inst.symbol, { forceRefresh: false }).catch(() => warmChain);
  }

  // Helper: execute a single fresh signal immediately (independent trade up to maxOpenPositions, closing opposite first!)
  const runInstantExecForSignal = async (sig, liveSpotRef = null) => {
    if (!allowAutoExec || ex.automationPaused) return;
    if (state.rejectedSignalIds.has(sig.id)) return;
    if (ex.hasSignalBeenExecuted(sig, inst.symbol)) return;
    const scopeCheck = ex.isInstrumentAllowedForTrade(inst);
    if (!scopeCheck.ok) { ex._log('INFO', 'AUTO_EXEC_FILTERED', scopeCheck.reason); return; }

    const chain = warmChain || await getOrFetchOptionChain(inst.symbol, { forceRefresh: false }).catch(() => null);
    if (!chain) { ex._log('WARN', 'CHAIN_SKIP', `Auto-exec skipped ${inst.symbol}: Option chain unavailable.`); return; }
    if (isLiveActive() && !chain.isLiveBrokerData) {
      ex._log('WARN', 'LIVE_CHAIN_REQ', `LIVE auto-exec skipped ${inst.symbol}: Connect Upstox Free API for verified live chain.`);
      return;
    }

    const latestAdx = Number(stRes?.metrics?.adx ?? 22);
    const plan = selectBestBenefitExecutionPlan({
      chain, instrument: inst, signal: sig,
      regime: { adx: latestAdx, atmIV: chain.analytics?.atmIV ?? 14.5, dteDays: chain.dteDays },
      cleanLevels: state.cleanLevels, spreadCfg: uiPrefs.spreadCfg, isLiveMode: isLiveActive()
    });
    if (!plan.ok || !plan.decisions?.length) {
      ex._log('INFO', 'COEXEC_SKIP', `Auto-exec skipped ${inst.symbol}: ${plan.reason || 'Both engines disabled'}`);
      return;
    }

    for (const dec of plan.decisions) {
      if (dec.structureType === 'SPREAD' && dec.spreadPlan) {
        const spRes = await ex.executeSpreadPlan(dec.spreadPlan, inst, {
          budgetSharePct: dec.budgetSharePct || 100, signalId: sig.id,
          signal: sig, canonicalSignalKey: canonicalSignalKey(sig, inst.symbol),
          liveSpot: liveSpotRef ?? state.marketQuotes.get(inst.symbol)?.ltp ?? sig.entry,
          signalStrategyId: sig.strategyId || 'SUPERTREND_PRO_V2',
          signalTier: sig.tier || 'NORMAL', signalStrength: sig.quality?.label || '',
          reason: dec.reason
        });
        if (!spRes.ok && spRes.reason && !spRes.reason.includes('already')) {
          ex._log('WARN', 'AUTO_SPREAD_SKIP', `Auto-Spread skipped ${inst.symbol}: ${spRes.reason}`);
        }
      } else if (dec.structureType === 'SINGLE_OPT') {
        const gk = await resolveGreeksOptionQuoteForSignal(sig, inst, { requireLiveBrokerChain: isLiveActive() });
        if (!gk.ok) { ex._log('WARN', 'GREEKS_STRIKE_SKIP', `Single Option skipped ${inst.symbol}: ${gk.reason}`); continue; }
        const res = await ex.processConfirmedSignal(sig, inst, gk.quote, Date.now(), { isExpiryTrade: isExpToday, exitRule: uiPrefs.liveExitRule || 'PARTIAL_T1_TRAIL', liveSpot: liveSpotRef ?? state.marketQuotes.get(inst.symbol)?.ltp ?? sig.entry, refOptPx: gk.quote?.premium ?? null });
        if (res.ok && res.trade) {
          res.trade.underlyingEntryRef = sig.entry;
          res.trade.lastMarkedPrice = res.trade.originalEntry;
          tm.persist(); ex.saveConfig();
        } else if (!res.ok && res.reason && !res.reason.includes('Duplicate') && !res.reason.includes('already')) {
          ex._log('WARN', 'AUTO_EXEC_SKIP', `Auto-exec skipped ${inst.symbol}: ${res.reason}`);
        }
      }
    }
  };

  const isExpToday = isSymbolExpiryToday(inst.symbol, warmChain, nowMs);
  const istNowExp = new Date(nowMs + 19800000);
  const istMinsExp = istNowExp.getUTCHours() * 60 + istNowExp.getUTCMinutes();
  const todayExpKey = istNowExp.toISOString().slice(0, 10);

  if (uiPrefs.heroZeroEnabled && isExpToday && inst.category === 'INDEX' && inst.symbol !== 'INDIAVIX') {
    const cachePack = state.barsBySymbol.get(inst.symbol);
    const snapPack = state.scannerRows.get(inst.symbol);
    const hzOut = evaluateHeroZeroExpirySignal({
      instrument: inst,
      bars1m: cachePack?.bars1m || null,
      bars5m: cachePack?.bars5m || [],
      cleanLevels: snapPack?.cleanLevels || state.cleanLevels,
      chain: warmChain,
      dailyATR: snapPack?.dailyATR || state.dailyATR || 150,
      isExpiryToday: true,
      minVolRatio: Number(uiPrefs.heroZeroMinVol) || 1.5
    });
    const hzSig = hzOut?.signal;
    if (hzSig && !recentSigs.some((x) => x.id === hzSig.id)) {
      const hzCloseMs = hzSig.signalCloseTime || (hzSig.timestamp + 60000);
      if ((nowMs - hzCloseMs) <= telegramMaxDelayMs) {
        const hzKey = `${todayExpKey}_${inst.symbol}`;
        const usedAtt = Number(state.heroZeroAttemptsByDay?.[hzKey] || 0);
        const maxAtt = Math.max(1, Number(uiPrefs.heroZeroMaxAttempts) || 2);
        const hzCanonId = `SIG_${inst.symbol}_HERO_ZERO_EXPIRY_${hzSig.direction}_${hzSig.timestamp}`;
        const hzTasks = [];

        const hzLegPick = warmChain ? selectHeroZeroOptionLeg(warmChain, hzSig.direction, inst.symbol) : { ok: false };
        let hzGk = null;
        if (hzLegPick.ok && hzLegPick.leg) {
          const ltpHz = Number(hzLegPick.leg.ltp);
          hzGk = {
            leg: hzLegPick.leg, ltp: ltpHz, optEntry: ltpHz,
            optSL: Number((ltpHz * 0.25).toFixed(2)),
            optT1: Number((ltpHz * 2.0).toFixed(2)),
            optT2: Number((ltpHz * 4.0).toFixed(2)),
            optT3: Number((ltpHz * 6.0).toFixed(2)),
            estRiskPerLot: Number((ltpHz * (inst.lotSize || 65)).toFixed(0)),
            delta: Number(hzLegPick.leg.delta) || (hzSig.direction === 'LONG' ? 0.35 : -0.35),
            theta: Number(hzLegPick.leg.theta) || -25,
            iv: Number(hzLegPick.leg.iv) || 15,
            sourceTag: warmChain.isLiveBrokerData ? 'LIVE UPSTOX 0-DTE' : 'MODEL 0-DTE',
            oiConfirm: { label: `HERO-ZERO (${hzLegPick.idealBand})` }
          };
        }

        if (!state.seenAlertSignalIds.has(hzSig.id)) {
          state.seenAlertSignalIds.add(hzSig.id);
          const hzMsg = buildSignalNotificationMessages({ signal: hzSig, gk: hzGk, mode: state.workspaceMode });
          hzTasks.push(notifMgr.notify({
            eventId: hzCanonId, type: 'STRONG_SIGNAL', title: hzMsg.title, body: hzMsg.body, telegramHtml: hzMsg.telegramHtml
          }));
        }

        if (allowAutoExec && !ex.automationPaused && usedAtt < maxAtt && hzLegPick.ok && hzLegPick.leg && ex.isInstrumentAllowedForTrade(inst).ok) {
          const ltpHz = Number(hzLegPick.leg.ltp);
          const maxRiskRs = Math.max(500, Number(uiPrefs.heroZeroMaxRiskINR) || 2500);
          const costPerLot = Math.max(100, ltpHz * (inst.lotSize || 65));
          const hzLots = Math.max(1, Math.min(2, Math.floor(maxRiskRs / costPerLot) || 1));
          const hzQuote = {
            contractSymbol: hzLegPick.leg.tradingSymbol,
            symbolToken: hzLegPick.leg.symbolToken,
            strike: hzLegPick.strike,
            optionType: hzLegPick.leg.optionType,
            expiry: warmChain.expiry,
            lotSize: inst.lotSize || 65,
            premium: ltpHz,
            sl: Number(Math.max(0.5, ltpHz * 0.1).toFixed(2)),
            t1: Number((ltpHz * 2.0).toFixed(2)),
            t2: Number((ltpHz * 4.0).toFixed(2)),
            t3: Number((ltpHz * 6.0).toFixed(2)),
            greeks: { delta: hzLegPick.leg.delta, gamma: hzLegPick.leg.gamma, theta: hzLegPick.leg.theta, iv: hzLegPick.leg.iv }
          };
          hzTasks.push((async () => {
            const hzRes = await ex.processConfirmedSignal(hzSig, inst, hzQuote, Date.now(), { overrideLots: hzLots, isExpiryTrade: true, exitRule: 'HERO_ZERO' });
            if (hzRes.ok && hzRes.trade) {
              state.heroZeroAttemptsByDay[hzKey] = usedAtt + 1;
              try { localStorage.setItem('st_pro_hz_att_v1', JSON.stringify(state.heroZeroAttemptsByDay)); } catch (_) {}
              hzRes.trade.underlyingEntryRef = hzSig.entry;
              hzRes.trade.lastMarkedPrice = hzRes.trade.originalEntry;
              tm.persist(); ex.saveConfig();
            }
          })());
        }
        if (hzTasks.length) await Promise.allSettled(hzTasks);
      }
    }
  }

  // Fire Telegram Notification AND Trade Auto-Execution IN PARALLEL the instant each fresh signal confirms!
  for (const sig of recentSigs) {
    const closeMs = sig.signalCloseTime || (sig.timestamp + (sig.entryTimeframe === '1m' ? 60000 : 300000));
    const ageMs = nowMs - closeMs;
    if (ageMs > maxAgeMs) continue;

    if (isExpToday && warmChain) {
      sig.gammaBlast = detectOiUnwindingGammaBlast(warmChain, sig.entry, sig.direction);
    }
    const inThetaDeadZone = isExpToday && uiPrefs.expiryThetaShield !== false && istMinsExp >= 675 && istMinsExp <= 795;
    const thetaShieldAllows = !inThetaDeadZone || ((sig.quality?.adx || 0) >= 28 && (sig.quality?.volRatio || 0) >= 1.5) || Boolean(sig.gammaBlast?.active);
    const stratKey = sig.strategyId || 'SUPERTREND_PRO_V2';
    // Exact canonical eventId shared with Cloudflare Worker D1 -> ZERO duplicate Telegram messages OR duplicate trades!
    const canonicalEvtId = canonicalSignalKey(sig, inst.symbol);
    const liveSpotNow = state.marketQuotes.get(inst.symbol)?.ltp ?? sig.entry;
    const alreadyDone = ex.hasSignalBeenExecuted(sig, inst.symbol);
    const chaseCheck = evaluateAntiChaseGuard({ signal: sig, liveSpot: liveSpotNow, nowMs, riskCfg: ex.riskCfg });

    const tasks = [];

    if (!state.seenAlertSignalIds.has(canonicalEvtId) && !state.seenAlertSignalIds.has(sig.id)) {
      state.seenAlertSignalIds.add(canonicalEvtId);
      state.seenAlertSignalIds.add(sig.id);
      if (ageMs <= telegramMaxDelayMs) {
        const gkPreview = buildSignalRealOptionGreeksPreview(sig, { allowLock: true });
        const scPreview = evaluateSignalScenario(sig);
        const formatted = buildSignalNotificationMessages({ signal: sig, gk: gkPreview, scenario: scPreview, mode: state.workspaceMode });
        const willAutoNow = Boolean(allowAutoExec && !ex.automationPaused && thetaShieldAllows && !alreadyDone && chaseCheck.ok);
        const sigKeyShort = `B_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        const pendingSigPayload = {
          id: sigKeyShort, signalId: sig.id, canonicalSignalKey: canonicalEvtId, symbol: inst.symbol, strategyId: stratKey,
          direction: sig.direction, tier: sig.tier || 'NORMAL', strength: sig.quality?.label || '',
          setup: sig.setup || '', entryTimeframe: sig.entryTimeframe || '',
          isHeroZero: Boolean(sig.isHeroZero), isExpiryTrade: isExpToday,
          spotEntry: sig.entry, spotSL: sig.sl, spotT1: sig.t1, spotT2: sig.t2, spotT3: sig.t3,
          refStrike: gkPreview?.leg?.strike || sig.refStrike, optionType: gkPreview?.leg?.optionType || sig.optionBias,
          tradingSymbol: gkPreview?.leg?.tradingSymbol || `${inst.symbol}_${sig.refStrike}${sig.optionBias}`,
          symbolToken: gkPreview?.leg?.symbolToken || null, expiry: warmChain?.expiry || null,
          optEntry: gkPreview?.ltp || null, optSL: gkPreview?.optSL || null, optT1: gkPreview?.optT1 || null, optT2: gkPreview?.optT2 || null, optT3: gkPreview?.optT3 || null,
          delta: gkPreview?.delta ?? null, gamma: gkPreview?.gamma ?? null, theta: gkPreview?.theta ?? null, iv: gkPreview?.iv ?? null
        };
        const finalTgHtml = (!chaseCheck.ok && allowAutoExec && !alreadyDone)
          ? `${formatted.telegramHtml}\n⚠️ <i>Auto-Exec Skipped (${chaseCheck.reason}) — tap Execute Now only if setup still valid</i>`
          : formatted.telegramHtml;
        const sigButtons = !willAutoNow
          ? { inline_keyboard: [[{ text: '✅ Execute Now', callback_data: `exec:${sigKeyShort}` }, { text: '⏭️ Skip', callback_data: `skip:${sigKeyShort}` }]] }
          : null;
        tasks.push(
          notifMgr.notify({
            eventId: canonicalEvtId,
            type: sig.tier === 'STRONG' ? 'STRONG_SIGNAL' : 'NEW_SIGNAL',
            title: formatted.title,
            body: !chaseCheck.ok && allowAutoExec ? `${formatted.body} · Auto-Exec Skipped (${chaseCheck.code})` : formatted.body,
            telegramHtml: finalTgHtml,
            replyMarkup: sigButtons,
            pendingSignal: pendingSigPayload
          })
        );
      }
    }

    if (allowAutoExec && !ex.automationPaused && thetaShieldAllows && !alreadyDone && chaseCheck.ok) {
      tasks.push(runInstantExecForSignal(sig, liveSpotNow));
    }

    if (tasks.length) {
      await Promise.allSettled(tasks);
    }
  }
}

async function fetchInstrumentData(symbol, silent = false, fromAutoPoll = false) {
  if (isDemoActive()) {
    demoEngine.loadScenario(demoEngine.scenarioId, symbol, false);
    renderAll();
    return;
  }
  if (_fetchInFlightBySym.has(symbol)) {
    return _fetchInFlightBySym.get(symbol);
  }
  const job = _fetchInstrumentDataImpl(symbol, silent, fromAutoPoll).finally(() => {
    _fetchInFlightBySym.delete(symbol);
  });
  _fetchInFlightBySym.set(symbol, job);
  return job;
}

async function _fetchInstrumentDataImpl(symbol, silent = false, fromAutoPoll = false) {

  const inst = getInstrumentBySymbol(symbol);
  if (!inst || (!inst.yahoo && !inst.upstoxKey)) {
    if (!silent) alert(`${symbol} requires broker option/futures feed or CSV import.`);
    return;
  }

  const existingCache = state.barsBySymbol.get(symbol);
  const nowTs = Date.now();
  const hasWarm5m = Boolean(existingCache?.bars5m?.length >= 180);
  const canReuse60m = Boolean(fromAutoPoll && existingCache?.bars60m?.length >= 60 && (nowTs - (existingCache.fetched60mAt || 0)) < 5 * 60 * 1000);
  const canReuse1d = Boolean(fromAutoPoll && existingCache?.bars1d?.length >= 50 && (nowTs - (existingCache.fetched1dAt || 0)) < 60 * 60 * 1000);
  const useUpstoxNow = Boolean(state.workerUrl && inst.upstoxKey && (state.conn.upstox.state === 'connected' || state.conn.worker.health?.upstoxConfigured));
  const fetchDays5m = (fromAutoPoll && hasWarm5m) ? 5 : 25;

  const mergeIncrementalBars = (oldBars = [], newBars = [], tfMin = 5) => {
    const normOld = normalizeIntradayBars(oldBars, tfMin);
    const normNew = normalizeIntradayBars(newBars, tfMin);
    if (!normOld.length) return normNew.slice(-2400);
    const byTs = new Map();
    for (const b of normOld) byTs.set(b.time, b);
    for (const b of normNew) {
      const prev = byTs.get(b.time);
      if (!prev) {
        byTs.set(b.time, b);
      } else {
        const incFlat = Math.abs(b.high - b.low) < 0.01;
        const prevHasRange = Math.abs(prev.high - prev.low) >= 0.01;
        const merged = (incFlat && prevHasRange)
          ? { ...prev, high: Math.max(prev.high, b.high), low: Math.min(prev.low, b.low), close: b.close, confirmed: b.confirmed }
          : { ...b, high: Math.max(prev.high, b.high), low: Math.min(prev.low, b.low) };
        if ((merged.volume || 0) === 0 && (prev.volume || 0) > 0) {
          merged.volume = prev.volume;
          merged.volumeSource = prev.volumeSource;
          merged.volumeProxySymbol = prev.volumeProxySymbol;
          merged.mappedVwap = prev.mappedVwap;
        }
        byTs.set(b.time, merged);
      }
    }
    return Array.from(byTs.values()).sort((a, b) => a.time - b.time).slice(-2400);
  };

  let ltf, htf, daily;
  let fetched60mAt = existingCache?.fetched60mAt || 0;
  let fetched1dAt = existingCache?.fetched1dAt || 0;

  const want1mOrb = Boolean(state.engines.orb930 !== false && inst.category === 'INDEX' && inst.symbol !== 'INDIAVIX');
  let bars1m = existingCache?.bars1m || null;

  if (useUpstoxNow) {
    const fastIntra = Boolean(fromAutoPoll && hasWarm5m);
    const hasWarm1m = Boolean(existingCache?.bars1m?.length >= 20);
    const fetchU5mWithRetry = async () => {
      try {
        return await fetchUpstoxOHLC(state.workerUrl, inst, '5m', state.workerApiKey, fetchDays5m, { intradayOnly: fastIntra });
      } catch (e1) {
        await new Promise((r) => setTimeout(r, 450));
        return await fetchUpstoxOHLC(state.workerUrl, inst, '5m', state.workerApiKey, Math.min(fetchDays5m, 5), { intradayOnly: false });
      }
    };
    try {
      const [u5m, u60m, u1d, u1m] = await Promise.all([
        fetchU5mWithRetry(),
        canReuse60m ? Promise.resolve({ bars: existingCache.bars60m }) : fetchUpstoxOHLC(state.workerUrl, inst, '60m', state.workerApiKey, 180).catch(() => null),
        canReuse1d ? Promise.resolve({ bars: existingCache.bars1d }) : fetchUpstoxOHLC(state.workerUrl, inst, '1d', state.workerApiKey, 500).catch(() => null),
        want1mOrb ? fetchUpstoxOHLC(state.workerUrl, inst, '1m', state.workerApiKey, 3, { intradayOnly: Boolean(fromAutoPoll && hasWarm1m) }).catch(() => null) : Promise.resolve(null)
      ]);
      ltf = u5m;
      state.lastUpstoxCandleError = null;
      if (u1m?.bars?.length >= 5) bars1m = u1m.bars;
      if (!canReuse60m && u60m?.bars?.length >= 60) fetched60mAt = nowTs;
      if (!canReuse1d && u1d?.bars?.length >= 20) fetched1dAt = nowTs;
      htf = (u60m?.bars?.length >= 60) ? u60m : { bars: resampleToHTF(ltf.bars, 60) };
      daily = (u1d?.bars?.length >= 20) ? u1d : { bars: resampleToDaily(ltf.bars) };
    } catch (uErr) {
      state.lastUpstoxCandleError = uErr?.message || 'Upstox candles failed';
      ltf = null;
    }
  }
  if (!ltf) {
    if (!inst.yahoo) throw new Error(`No Yahoo symbol mapping for ${symbol}`);
    const [y5m, y60m, y1d, y1m] = await Promise.all([
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '5m', (fromAutoPoll && hasWarm5m) ? '5d' : '1mo'),
      canReuse60m ? Promise.resolve({ bars: existingCache.bars60m }) : fetchWorkerOHLC(state.workerUrl, inst.yahoo, '60m', '6mo'),
      canReuse1d ? Promise.resolve({ bars: existingCache.bars1d }) : fetchWorkerOHLC(state.workerUrl, inst.yahoo, '1d', '2y'),
      want1mOrb ? fetchWorkerOHLC(state.workerUrl, inst.yahoo, '1m', '5d').catch(() => null) : Promise.resolve(null)
    ]);
    ltf = y5m; htf = y60m; daily = y1d;
    if (y1m?.bars?.length >= 10) bars1m = y1m.bars;
    if (!canReuse60m) fetched60mAt = nowTs;
    if (!canReuse1d) fetched1dAt = nowTs;
    if (state.conn.upstox.state === 'disconnected') {
      state.conn.upstox = { state: 'data_delayed', detail: 'Using delayed Yahoo feed via Worker' };
      renderTopbarStatuses();
    }
  }

  // Attach Real Near-Month Futures Volume & Basis-Adjusted Futures VWAP onto zero-volume Spot Indices!
  if (uiPrefs.useFuturesVolumeProxy !== false && inst.category === 'INDEX' && inst.symbol !== 'INDIAVIX') {
    const hasOwnVol = ltf.bars.some((b) => (Number(b.volume) || 0) > 0);
    if (!hasOwnVol) {
      try {
        const proxyPack = await fetchSpotVolumeProxyCandles({
          workerUrl: state.workerUrl,
          symbol: inst.symbol,
          days: fetchDays5m,
          useUpstox: true,
          upstoxConnected: state.conn.upstox.state === 'connected',
          apiSecret: state.workerApiKey
        });
        if (proxyPack?.ok) {
          ltf.bars = mergeVolumeProxyOntoSpotBars(ltf.bars, proxyPack);
          ltf.volumeProxyInfo = `${proxyPack.proxyType}:${proxyPack.proxySymbol}`;
        }
      } catch (_) {}
    }
  }

  const final5m = (fromAutoPoll && hasWarm5m) ? mergeIncrementalBars(existingCache.bars5m, ltf.bars, 5) : normalizeIntradayBars(ltf.bars, 5);
  const final1m = bars1m ? mergeIncrementalBars(existingCache?.bars1m || [], bars1m, 1) : (existingCache?.bars1m || null);
  ltf.bars = final5m;

  state.barsBySymbol.set(symbol, {
    bars1m: final1m,
    bars5m: final5m,
    bars15m: resampleToHTF(final5m, 15),
    bars60m: htf.bars,
    bars1d: daily.bars,
    ltp: ltf.ltp,
    volumeProxyInfo: ltf.volumeProxyInfo || existingCache?.volumeProxyInfo || null,
    fetchedAt: nowTs,
    fetched60mAt,
    fetched1dAt,
    source: ltf.source
  });

  const evalOut = runUnifiedEvaluation(inst, ltf.bars, htf.bars, daily.bars, ltf.ltp, ltf.source, final1m);

  // Auto-Monitor open trades (both direct stocks & index options via underlying delta estimate)
  if (uiPrefs.autoMonitorTrades && Number.isFinite(ltf.ltp)) {
    markAndTrailOpenTrades(symbol, ltf.ltp);
  }

  // Emit sound + notification for any newly confirmed signal AND auto-execute when Auto-Execute is ON
  await notifyAndAutoExecuteSignals(inst, evalOut.stRes, { allowAutoExec: uiPrefs.autoExecuteSignals });
}

// ---------- Multi-Timeframe Chart Sync (Fixes EMA/Indicators on ALL Timeframes!) ----------
// ---------- Lazy-Loaded Desktop Dual-Chart Split View (v4.7.1 — 0KB Initial Boot Cost!) ----------
let _splitCtrlPromise = null;
let splitChartCtrl = null;

async function ensureSplitChartController() {
  if (splitChartCtrl) return splitChartCtrl;
  if (!_splitCtrlPromise) {
    _splitCtrlPromise = import('./split-chart.js').then(({ SplitChartController }) => {
      splitChartCtrl = new SplitChartController({
        containerEl: document.getElementById('split-chart-pane'),
        canvasEl: document.getElementById('split-chart-canvas'),
        legendEl: document.getElementById('split-chart-legend'),
        symSelectEl: document.getElementById('split-chart-sym'),
        tfGroupEl: document.getElementById('split-chart-tf-group'),
        recomputeIndicatorsFn: (bars) => computeChartIndicators(bars, getActiveStrategyConfig()),
        onRequestData: async (sym, tf, reset) => {
          if (!isDemoActive() && !state.barsBySymbol.has(sym)) {
            try { await fetchInstrumentData(sym, true, false); } catch (_) {}
          }
          syncSplitChart(reset);
        }
      });
      splitChartCtrl.populateSymbols(INSTRUMENT_MASTER.filter((i) => i.category === 'INDEX' || i.category === 'STOCK'), state.activeSymbol);
      return splitChartCtrl;
    });
  }
  return _splitCtrlPromise;
}

function syncSplitChart(resetView = false) {
  if (!splitChartCtrl || !splitChartCtrl.active) return;
  const sym = splitChartCtrl.symbol || state.activeSymbol;
  const tf = splitChartCtrl.timeframe || '1m';
  const cfg = getActiveStrategyConfig();
  const inst = getInstrumentBySymbol(sym);
  const trades = activeTM().trades;
  let bars = [], series = null, cleanLevels = [], orbRange = null, signals = [];

  if (isDemoActive()) {
    const vis = demoEngine.getVisibleBars();
    bars = tf === '15m' ? resampleToHTF(vis, 15) : tf === '60m' ? resampleToHTF(vis, 60) : tf === '1d' ? resampleToDaily(vis) : vis;
    series = computeChartIndicators(bars, cfg);
    cleanLevels = demoEngine.cleanLevels?.levels || [];
    signals = demoEngine.lastResult?.signals || [];
  } else {
    const cache = state.barsBySymbol.get(sym);
    const snap = state.scannerRows.get(sym);
    if (cache) {
      bars = tf === '1m' ? (cache.bars1m?.length ? cache.bars1m : cache.bars5m)
        : tf === '5m' ? cache.bars5m
        : tf === '15m' ? cache.bars15m
        : tf === '60m' ? cache.bars60m
        : cache.bars1d;
      series = bars?.length ? computeChartIndicators(bars, cfg) : null;
    }
    cleanLevels = snap?.cleanLevels?.levels || (sym === state.activeSymbol ? (state.cleanLevels?.levels || []) : []);
    orbRange = snap?.orbRange || (sym === state.activeSymbol ? state.orbRange : null);
    signals = snap?.signals || (sym === state.activeSymbol ? state.signals : []);
  }
  splitChartCtrl.syncData({
    symbol: sym, timeframe: tf, bars: bars || [], series, cleanLevels, orbRange, signals, trades,
    precision: inst?.precision ?? 2, resetView,
    isMarketOpen: Boolean(isDemoActive() || getIndianMarketStatus().isOpen)
  });
}

async function toggleSplitChartView(forceState = null) {
  const wrap = document.getElementById('chart-split-wrap');
  const btn = document.getElementById('btn-chart-split');
  if (!wrap) return;
  const nextOn = forceState !== null ? Boolean(forceState) : !wrap.classList.contains('is-split');
  if (nextOn) {
    const ctrl = await ensureSplitChartController();
    const defaultTf = state.activeTimeframe === '1m' ? '5m' : '1m';
    wrap.classList.add('is-split');
    btn?.classList.add('is-active');
    ctrl.setActive(true, { symbol: state.activeSymbol, timeframe: defaultTf, overlays: uiPrefs.chartOverlays, chartType: uiPrefs.chartType });
    syncSplitChart(true);
    setTimeout(() => mainChart.render(), 45);
  } else {
    wrap.classList.remove('is-split');
    btn?.classList.remove('is-active');
    if (splitChartCtrl) splitChartCtrl.setActive(false);
    setTimeout(() => mainChart.render(), 45);
  }
}

document.getElementById('btn-chart-split')?.addEventListener('click', () => toggleSplitChartView());
document.getElementById('btn-split-close')?.addEventListener('click', () => toggleSplitChartView(false));

function syncMainChart(resetView = false) {
  let sym = state.activeSymbol;
  let bars = [];
  let series = null;
  let cleanLevels = [];
  let signals = [];
  const trades = activeTM().trades;
  const cfg = getActiveStrategyConfig();

  if (isDemoActive()) {
    sym = demoEngine.symbol;
    const vis = demoEngine.getVisibleBars();
    bars = state.activeTimeframe === '5m' ? vis
      : state.activeTimeframe === '15m' ? resampleToHTF(vis, 15)
      : state.activeTimeframe === '60m' ? resampleToHTF(vis, 60)
      : resampleToDaily(vis);
    series = state.activeTimeframe === '5m'
      ? demoEngine.lastResult?.series
      : computeChartIndicators(bars, cfg);
    cleanLevels = demoEngine.cleanLevels?.levels || [];
    signals = demoEngine.lastResult?.signals || [];
  } else {
    const cache = state.barsBySymbol.get(sym);
    if (cache) {
      bars = state.activeTimeframe === '1m' ? (cache.bars1m?.length ? cache.bars1m : cache.bars5m)
        : state.activeTimeframe === '5m' ? cache.bars5m
        : state.activeTimeframe === '15m' ? cache.bars15m
        : state.activeTimeframe === '60m' ? cache.bars60m
        : cache.bars1d;
    }
    series = state.activeTimeframe === '5m'
      ? (state.lastResult?.series || computeChartIndicators(bars, cfg))
      : computeChartIndicators(bars, cfg);
    cleanLevels = state.cleanLevels?.levels || [];
    var orbRange = state.orbRange || state.lastResult?.orbRange || null;
    signals = state.lastResult?.signals || [];
  }

  const inst = getInstrumentBySymbol(sym);
  mainChart.setData({
    symbol: sym,
    timeframe: state.activeTimeframe,
    bars,
    series,
    cleanLevels,
    orbRange: isDemoActive() ? (demoEngine.lastResult?.orbRange || null) : (typeof orbRange !== 'undefined' ? orbRange : state.orbRange),
    signals,
    trades,
    precision: inst?.precision ?? 2,
    resetView,
    isMarketOpen: Boolean(isDemoActive() || getIndianMarketStatus().isOpen)
  });
  if (splitChartCtrl?.active) syncSplitChart(false);
}

// ---------- Global Live Ticker Strip ----------
/**
 * Returns ONLY the exact set of symbols the user actively tracks (Active Chart + TradeList + Header Watchlist + Open Trade Underlyings).
 * Eliminates fetching 14+ unused symbols every second so Worker latency drops below 250ms!
 */
function getScopedFastFetchSymbols() {
  // Strictly scope live ticking to Trade List (+ any active open position underlying for live SL/Target tracking)
  const openUnderlyings = activeTM().getOpenTrades().map((t) => t.underlying || t.instrument).filter((s) => Boolean(getInstrumentBySymbol(s)));
  const combined = Array.from(new Set([
    ...(uiPrefs.tradingInstruments || []),
    ...openUnderlyings
  ])).filter((s) => Boolean(getInstrumentBySymbol(s)));
  return combined.length ? combined : ['NIFTY'];
}

function renderLiveTicker() {
  const itemsEl = document.getElementById('hdr-wl-items');
  if (!itemsEl) return;
  const symbols = getScopedFastFetchSymbols();
  const tradeSet = new Set(uiPrefs.tradingInstruments || []);
  const mkt = getIndianMarketStatus();
  const streaming = isDemoActive() ? demoEngine.playing : (uiPrefs.autoPollEnabled && !execEngine.automationPaused && isAutoPollPermittedNow());

  const tagLabel = isDemoActive()
    ? 'DEMO'
    : (streaming ? `LIVE ${uiPrefs.pollSeconds}s` : (mkt.isHoliday ? 'HOLIDAY' : (!mkt.isAutoFetchAllowed && uiPrefs.autoPollEnabled ? 'CLOSED' : 'PAUSED')));
  const tagHtml = `<span id="ticker-live-tag" class="ticker-live-tag ${streaming ? '' : 'is-paused'}">${streaming ? '<span class="pulse-dot"></span>' : ''}<span>${tagLabel}</span></span>`;

  itemsEl.innerHTML = tagHtml + symbols.map((sym) => {
    const q = (isDemoActive() && sym === demoEngine.symbol)
      ? demoEngine.getQuoteSnapshot()
      : state.marketQuotes.get(sym);
    const chgCls = (q?.change ?? 0) >= 0 ? 'bull' : 'bear';
    const activeCls = sym === state.activeSymbol ? 'active' : '';
    const isTrade = tradeSet.has(sym);
    return `
      <button class="ticker-item ${activeCls}" data-ticker-sym="${sym}" title="${isTrade ? 'Active TradeList Index Spot' : 'Header Watchlist'} — Click to view chart">
        <span class="wl-role-dot ${isTrade ? 'is-trade' : 'is-watch'}">${isTrade ? 'T' : 'W'}</span>
        <strong>${sym}</strong>
        <span class="num" data-tk-px style="font-weight:700;">${Number.isFinite(q?.ltp) ? q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '--'}</span>
        <span class="num ${q?.changePct != null ? chgCls : 'muted'}" data-tk-chg style="font-size:10.5px;">${q?.changePct != null ? `${q.changePct >= 0 ? '+' : ''}${q.changePct}%` : '--'}</span>
      </button>`;
  }).join('');

  itemsEl.querySelectorAll('[data-ticker-sym]').forEach((b) => {
    b.onclick = () => selectActiveSymbol(b.dataset.tickerSym, { autoFetch: true });
  });
}

/**
 * 1-Tap Header Watchlist & Tradelist Manager Modal:
 * Add or remove Stocks/Indices from Header Watchlist AND toggle TradeList Index Spots in one screen.
 * Keeps Worker fetch scoped ONLY to your chosen symbols for maximum speed!
 */
function openHeaderWatchlistManager() {
  const renderListHtml = (filter = '') => {
    const q = filter.trim().toUpperCase();
    const list = INSTRUMENT_MASTER.filter((i) => i.yahoo && (!q || i.symbol.includes(q) || i.name.toUpperCase().includes(q)));
    return list.map((inst) => {
      const inWL = state.watchlist.includes(inst.symbol);
      const isIdx = isTradableIndexSpot(inst.symbol);
      const inTL = (uiPrefs.tradingInstruments || []).includes(inst.symbol);
      return `
        <div class="row" style="padding:7px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
          <div>
            <strong>${inst.symbol}</strong>
            <span class="badge b-neutral" style="margin-left:4px;">${inst.category}</span>
            <div class="muted" style="font-size:10.5px;">${inst.name} · ${inst.exchange}</div>
          </div>
          <div class="flex" style="gap:5px;">
            ${isIdx ? `<button class="btn btn-sm ${inTL ? 'btn-bull' : 'btn-ghost'}" data-hwl-trade="${inst.symbol}">${inTL ? '✓ TradeList' : '+ Trade'}</button>` : ''}
            <button class="btn btn-sm ${inWL ? '' : 'btn-ghost'}" data-hwl-watch="${inst.symbol}">${inWL ? '★ Watching' : '+ Watch'}</button>
          </div>
        </div>`;
    }).join('');
  };

  openModal('Header Watchlist & Tradelist (Fast Scoped Fetch)', `
    <p class="muted" style="font-size:11.5px;margin-bottom:6px;">
      Only instruments checked in your <strong>TradeList (T)</strong> or <strong>Header Watchlist (W)</strong> are polled by the Worker — keeping latency ultra-fast (&lt;250ms). Currently fetching <strong class="num" id="hwl-count-lbl">${getScopedFastFetchSymbols().length}</strong> symbol(s).
    </p>
    <input id="hwl-search-inp" class="inp" placeholder="Search NIFTY, SENSEX, RELIANCE, HDFCBANK..." style="margin-bottom:8px;" />
    <div id="hwl-list-wrap" style="max-height:330px;overflow-y:auto;">${renderListHtml('')}</div>
  `, `
    <button class="btn btn-sm btn-ghost" id="btn-hwl-fetch-now">↻ Fetch Selected Now</button>
    <button class="btn btn-sm" data-close-modal="modal-generic">Done</button>
  `);

  const bindButtons = () => {
    const wrap = document.getElementById('hwl-list-wrap');
    if (!wrap) return;
    wrap.querySelectorAll('[data-hwl-watch]').forEach((b) => {
      b.onclick = () => {
        const sym = b.dataset.hwlWatch;
        state.watchlist = state.watchlist.includes(sym) ? state.watchlist.filter((s) => s !== sym) : [...state.watchlist, sym];
        localStorage.setItem('st_watchlist', JSON.stringify(state.watchlist));
        wrap.innerHTML = renderListHtml(document.getElementById('hwl-search-inp')?.value || '');
        const cEl = document.getElementById('hwl-count-lbl');
        if (cEl) cEl.textContent = String(getScopedFastFetchSymbols().length);
        bindButtons();
        renderLiveTicker();
        syncAutomationControlsUI();
      };
    });
    wrap.querySelectorAll('[data-hwl-trade]').forEach((b) => {
      b.onclick = () => {
        const sym = b.dataset.hwlTrade;
        const cur = uiPrefs.tradingInstruments || [];
        const next = cur.includes(sym) ? cur.filter((s) => s !== sym) : [...cur, sym];
        updateTradingInstruments(next);
        wrap.innerHTML = renderListHtml(document.getElementById('hwl-search-inp')?.value || '');
        const cEl = document.getElementById('hwl-count-lbl');
        if (cEl) cEl.textContent = String(getScopedFastFetchSymbols().length);
        bindButtons();
        renderLiveTicker();
      };
    });
  };
  bindButtons();

  document.getElementById('hwl-search-inp')?.addEventListener('input', (e) => {
    const wrap = document.getElementById('hwl-list-wrap');
    if (wrap) { wrap.innerHTML = renderListHtml(e.target.value); bindButtons(); }
  });
  document.getElementById('btn-hwl-fetch-now')?.addEventListener('click', async () => {
    closeModal('modal-generic');
    await runLiveQuoteTick({ manual: true });
    showToast({ type: 'NEW_SIGNAL', title: 'Watchlist Refreshed', body: `Fetched ${getScopedFastFetchSymbols().length} symbol(s) in ${state.lastLatencyMs ?? '--'}ms.` });
  });
}

/**
 * High-frequency in-place DOM patcher (runs at 0.5s / 1s without rebuilding buttons or breaking mobile taps).
 */

function updateCachedBarsWithLiveTick(symbol, ltp) {
  const cache = state.barsBySymbol.get(symbol);
  if (!cache || !Number.isFinite(ltp) || ltp <= 0) return;
  const nowMs = Date.now();
  const applyTickToList = (arr, tfMin) => {
    if (!Array.isArray(arr) || !arr.length) return;
    const bTs = getISTIntradayBucketStart(nowMs, tfMin);
    const last = arr[arr.length - 1];
    if (last.time === bTs) {
      last.close = ltp;
      if (ltp > last.high) last.high = ltp;
      if (ltp < last.low) last.low = ltp;
      last.confirmed = false;
    } else if (bTs > last.time) {
      last.confirmed = true;
      const op = Number.isFinite(last.close) ? last.close : ltp;
      arr.push({
        time: bTs,
        date: new Date(bTs + 19800000).toISOString().slice(0, 10),
        open: op, high: Math.max(op, ltp), low: Math.min(op, ltp), close: ltp,
        volume: 0, confirmed: false
      });
      if (arr.length > 2400) arr.shift();
    }
  };
  applyTickToList(cache.bars5m, 5);
  if (cache.bars1m?.length) applyTickToList(cache.bars1m, 1);
  if (cache.bars15m?.length) applyTickToList(cache.bars15m, 15);
  if (cache.bars60m?.length) applyTickToList(cache.bars60m, 60);
  cache.ltp = ltp;
}

function patchLiveQuotesDOM(updatedSymbols = []) {
  for (const sym of updatedSymbols) {
    const q = state.marketQuotes.get(sym);
    if (!q || !Number.isFinite(q.ltp)) continue;
    const pxStr = q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const chgCls = (q.change ?? 0) >= 0 ? 'bull' : 'bear';
    const flash = q.tickDir === 'up' ? 'tick-up' : q.tickDir === 'dn' ? 'tick-dn' : '';

    // 1. Patch Live Ticker item in-place
    const tkEl = document.querySelector(`[data-ticker-sym="${sym}"]`);
    if (tkEl) {
      const pxNode = tkEl.querySelector('[data-tk-px]');
      const chgNode = tkEl.querySelector('[data-tk-chg]');
      if (pxNode) pxNode.textContent = pxStr;
      if (chgNode && q.changePct != null) {
        chgNode.textContent = `${q.changePct >= 0 ? '+' : ''}${q.changePct}%`;
        chgNode.className = `num ${chgCls}`;
      }
      if (flash) {
        tkEl.classList.remove('tick-up', 'tick-dn');
        requestAnimationFrame(() => tkEl.classList.add(flash));
      }
    }

    // 2. Patch Market Overview tile in-place (zero forced layout reflow!)
    const mktEl = document.querySelector(`[data-mkt-sym="${sym}"]`);
    if (mktEl) {
      const pxNode = mktEl.querySelector('[data-mkt-px]');
      const chgNode = mktEl.querySelector('[data-mkt-chg]');
      const tmNode = mktEl.querySelector('[data-mkt-tm]');
      if (pxNode) pxNode.textContent = pxStr;
      if (chgNode && q.change != null) {
        chgNode.textContent = `${q.change >= 0 ? '+' : ''}${q.change} (${q.changePct >= 0 ? '+' : ''}${q.changePct}%)`;
        chgNode.className = `num ${chgCls}`;
      }
      if (tmNode) tmNode.textContent = fmtISTTime(q.updatedAt);
    }
  }

  // 3. Smoothly update active chart forming candle + Clean Levels live price IN-PLACE (zero innerHTML rebuild!)
  const actQ = state.marketQuotes.get(state.activeSymbol);
  if (actQ && Number.isFinite(actQ.ltp) && !isDemoActive()) {
    state.ltp = actQ.ltp;
    if (state.activePage === 'dashboard') {
      const mktLiveNow = getIndianMarketStatus().isOpen;
      if (mktLiveNow) updateCachedBarsWithLiveTick(state.activeSymbol, actQ.ltp);
      mainChart.updateLiveTick(actQ.ltp, Date.now(), mktLiveNow);
      if (splitChartCtrl?.active) {
        const spQ = state.marketQuotes.get(splitChartCtrl.symbol);
        if (spQ && Number.isFinite(spQ.ltp)) splitChartCtrl.handleLiveTick(splitChartCtrl.symbol, spQ.ltp, mktLiveNow);
      }
      const clPx = document.getElementById('cl-live-px-val');
      const clTm = document.getElementById('cl-live-tm-val');
      const clDiv = document.getElementById('cl-live-div-px');
      if (clPx) {
        clPx.textContent = actQ.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (clTm && actQ.updatedAt) clTm.textContent = `${fmtISTTime(actQ.updatedAt)} IST`;
        if (clDiv) clDiv.textContent = actQ.ltp.toFixed(2);
      } else {
        renderCleanLevelsPanel();
      }
    } else if (state.activePage === 'signals') {
      const ltpPill = document.getElementById('sig-live-ltp-pill');
      if (ltpPill) ltpPill.textContent = `${state.activeSymbol} LTP: ${actQ.ltp.toFixed(2)}`;
    } else if (state.activePage === 'options') {
      const ocQ = state.marketQuotes.get(state.optionChainSymbol);
      if (ocQ && Number.isFinite(ocQ.ltp)) {
        const spEl = document.getElementById('oc-hdr-spot');
        const chEl = document.getElementById('oc-hdr-chg');
        const pillEl = document.getElementById('oc-live-spot-pill');
        const chgTxt = ocQ.change != null ? `${ocQ.change >= 0 ? '+' : ''}${ocQ.change.toFixed(2)} (${ocQ.changePct >= 0 ? '+' : ''}${ocQ.changePct}%)` : '';
        const chgCls = (ocQ.change ?? 0) >= 0 ? 'bull' : 'bear';
        if (spEl) spEl.textContent = ocQ.ltp.toFixed(2);
        if (chEl && chgTxt) { chEl.textContent = chgTxt; chEl.className = `num ${chgCls}`; }
        if (pillEl) {
          pillEl.innerHTML = `<span class="num">${ocQ.ltp.toFixed(2)}</span>` + (chgTxt ? `<span class="num ${chgCls}">${chgTxt}</span>` : '');
        }
        patchOptionChainLiveTicks(state.optionChainSymbol, ocQ.ltp);
      }
      if (!isDemoActive() && state.workerUrl && !state.ocRefreshInFlight && (Date.now() - (state.ocLastLivePollAt || 0)) >= 15000) {
        state.ocRefreshInFlight = true;
        getOrFetchOptionChain(state.optionChainSymbol, { forceRefresh: true, expiryOverride: state.optionChainExpiry })
          .then((ch) => { if (ch && state.activePage === 'options') renderOptionChainPage({ centerOnSpot: false, preserveVScroll: true }); })
          .catch(() => {})
          .finally(() => { state.ocRefreshInFlight = false; });
      }
    }
  }

  // 4. Live-patch Realised/Unrealised/Net P&L KPIs & Open Positions in-place at 0.5s/1s!
  patchLivePositionsAndKPIsDOM();
  // 5. Patch ONLY the 2 latency/status spans (zero full-settings DOM thrash!)
  patchHeaderLatencyPill();
  renderExpiryCtsVwapPill();
  const stTxt = document.getElementById('auto-poll-status');
  if (stTxt && Number.isFinite(state.lastLatencyMs)) stTxt.textContent = `${state.lastQuoteSource || 'Live'} · ${state.lastLatencyMs}ms`;
}


// ---------- Cloud 24x7 Background Engine Sync & Foreground Catch-Up ----------
async function syncCloudAutomationConfig(silent = true) {
  if (!state.workerUrl) return false;
  try {
    const clean = state.workerUrl.replace(/\/+$/, '');
    // Also inform active Service Worker of Worker URL so closed-app push can fetch exact alert payload
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then((reg) => {
        if (reg.active) reg.active.postMessage({ type: 'SET_WORKER_URL', workerUrl: clean });
      }).catch(() => {});
    }
    const headers = { 'Content-Type': 'application/json' };
    if (state.workerApiKey) headers['X-API-Key'] = state.workerApiKey;
    const payload = {
      enabled: !execEngine.automationPaused,
      tradingInstruments: uiPrefs.tradingInstruments,
      autoExecuteSignals: Boolean(uiPrefs.autoExecuteSignals),
      autoMonitorTrades: Boolean(uiPrefs.autoMonitorTrades),
      autoReversalEnabled: Boolean(execEngine.autoReversalEnabled),
      executionMode: isLiveActive() ? 'LIVE' : 'PAPER',
      exitRule: uiPrefs.liveExitRule || 'PARTIAL_T1_TRAIL',
      engines: {
        supertrend: state.engines.supertrend !== false,
        orb930: state.engines.orb930 !== false,
        vwapPA: state.engines.vwapPA !== false
      },
      greeksCfg: uiPrefs.greeksCfg,
      expiry: {
        thetaShield: uiPrefs.expiryThetaShield !== false,
        timeStopMins: Number(uiPrefs.expiryTimeStopMins) || 0
      },
      heroZero: {
        enabled: Boolean(uiPrefs.heroZeroEnabled),
        maxRiskINR: Number(uiPrefs.heroZeroMaxRiskINR) || 2500,
        maxAttempts: Number(uiPrefs.heroZeroMaxAttempts) || 2,
        minVol: Number(uiPrefs.heroZeroMinVol) || 1.5
      },
      strategyCfg: getActiveStrategyConfig(),
      spreadCfg: uiPrefs.spreadCfg,
      riskCfg: execEngine.riskCfg,
      notif: {
        telegramEnabled: Boolean(notifMgr.prefs.telegramEnabled),
        telegramChatId: notifMgr.prefs.telegramChatId || '',
        autoChartBriefings: notifMgr.prefs.autoChartBriefings !== false,
        preMarketChartEnabled: notifMgr.prefs.preMarketChartEnabled !== false,
        postMarketChartEnabled: notifMgr.prefs.postMarketChartEnabled !== false,
        postStrategyChartEnabled: Boolean(notifMgr.prefs.postStrategyChartEnabled),
        postStrategyChartFilter: notifMgr.prefs.postStrategyChartFilter || 'ALL',
        preMarketChartTime: notifMgr.prefs.preMarketChartTime || '09:05',
        postMarketChartTime: notifMgr.prefs.postMarketChartTime || '15:35',
        healthCheckEnabled: notifMgr.prefs.healthCheckEnabled !== false,
        dailyDigestEnabled: notifMgr.prefs.dailyDigestEnabled !== false,
        emailEnabled: Boolean(notifMgr.prefs.emailEnabled),
        emailTo: notifMgr.prefs.emailTo || '',
        ntfyTopic: notifMgr.prefs.ntfyTopic || ''
      }
    };
    const res = await fetch(`${clean}/api/cloud/config`, { method: 'POST', headers, body: JSON.stringify(payload) });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.ok) {
      if (!silent) showToast({ type: 'NEW_SIGNAL', title: 'Cloud 24×7 Engine Synced', body: `Background trading synced for: ${uiPrefs.tradingInstruments.join(', ') || 'None'}` });
      return true;
    }
  } catch (_) {}
  return false;
}

async function fetchCloudStatus() {
  if (!state.workerUrl) return null;
  try {
    const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/cloud/status`, { headers, cache: 'no-store' });
    if (!res.ok) return null;
    const d = await res.json();
    if (d.ok) {
      state.cloudStatus = d.status || null;
      renderCloudStatusText();
      return d;
    }
  } catch (_) {}
  return null;
}

function renderCloudStatusText() {
  const box = document.getElementById('cloud-engine-status-text');
  if (!box) return;
  if (!state.workerUrl) {
    box.textContent = 'Worker URL not set. Add Cloudflare Worker + D1 in Settings -> 4. Cloudflare Worker for 24×7 closed-app trading.';
    return;
  }
  const s = state.cloudStatus;
  if (!s) {
    box.textContent = `Worker connected (${state.conn.worker.state}). Tap "Save & Sync to Cloud 24×7 Engine" or "Run Cloud Engine Now" to verify background cron.`;
    return;
  }
  const acts = Array.isArray(s.actions) && s.actions.length ? ` · Actions: ${s.actions.join(' | ')}` : '';
  const wdTxt = s.watchdogTicks ? ` · 5s Watchdog: ${s.watchdogTicks} ticks${s.watchdogExits ? ` (${s.watchdogExits} exit)` : ''}` : '';
  box.textContent = `Last Cloud Run: ${s.istTime || fmtISTTime(s.ranAt)} (${fmtRelativeAge(s.ranAt)}) · Open Monitored: ${s.monitoredOpenTrades ?? 0}${wdTxt} · Symbols: ${(s.evaluatedSymbols || []).join(', ') || '--'}${acts}${s.note ? ' · ' + s.note : ''}`;
}

/**
 * Reconcile any trades opened, trailed, or closed by the Cloudflare Worker Cron while app was closed/backgrounded!
 */
async function reconcileFromCloudOnResume() {
  if (!state.workerUrl || isDemoActive()) return;
  const beforePaperIds = new Set(tradeManager.trades.map((t) => `${t.tradeId}:${t.status}:${t.currentSL}:${t.spotTracking?.currentSpotSL}`));
  const beforeLiveIds = new Set(liveTradeManager.trades.map((t) => `${t.tradeId}:${t.status}:${t.currentSL}:${t.spotTracking?.currentSpotSL}`));

  await Promise.all([tradeManager.restoreAndReconcile(), liveTradeManager.restoreAndReconcile(), fetchCloudStatus()]);

  // Re-sync PaperBrokerAdapter open positions after cloud restore
  execEngine.paperAdapter.positions.clear();
  tradeManager.getOpenTrades().forEach((t) => {
    execEngine.paperAdapter.positions.set(t.instrument, (execEngine.paperAdapter.positions.get(t.instrument) || 0) + t.remainingQuantity);
  });

  const changedPaper = tradeManager.trades.some((t) => !beforePaperIds.has(`${t.tradeId}:${t.status}:${t.currentSL}:${t.spotTracking?.currentSpotSL}`));
  const changedLive = liveTradeManager.trades.some((t) => !beforeLiveIds.has(`${t.tradeId}:${t.status}:${t.currentSL}:${t.spotTracking?.currentSpotSL}`));
  if (upstoxWS.isLiveConnected()) upstoxWS.syncKeys(collectDesiredWsInstrumentKeys());
  if (changedPaper || changedLive) {
    showToast({ type: 'ENTRY', title: 'Synced Background Trades', body: 'Updated open positions & P&L from Cloudflare 24×7 Cloud Engine.' });
    renderAll();
  }
}

document.addEventListener('visibilitychange', () => {
  syncUpstoxWebSocketLifecycle();
  if (document.visibilityState === 'visible') {
    reconcileFromCloudOnResume();
    if (uiPrefs.autoPollEnabled && !isDemoActive() && isAutoPollPermittedNow()) runLiveQuoteTick({ manual: false });
  }
});
window.addEventListener('focus', () => {
  if (state.workerUrl && !isDemoActive()) reconcileFromCloudOnResume();
});

// Keep screen smoothly active on Android while monitoring live ticks if Wake Lock API is supported
let wakeLockSentinel = null;
async function refreshWakeLock() {
  try {
    if (!('wakeLock' in navigator)) return;
    if (document.visibilityState === 'visible' && uiPrefs.autoPollEnabled && !wakeLockSentinel) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
    }
  } catch (_) {}
}

/**
 * Real-Time In-Place P&L, KPI & Active Position Patcher (runs on EVERY 0.5s / 1s live tick!)
 * Updates Today's Net P&L, Realised P&L, Unrealised P&L, Active Trade Bar, Desktop Table & Mobile Cards
 * with zero DOM rebuilds, zero button flicker, and zero scroll jump!
 */
function patchLivePositionsAndKPIsDOM() {
  const tm = activeTM();
  const ex = activeExec();
  const openTrades = tm.getOpenTrades();
  const closedTrades = tm.getClosedTrades();

  const todayIST = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const todayClosed = closedTrades.filter((t) => new Date((t.timestamps?.closedAt || 0) + 19800000).toISOString().slice(0, 10) === todayIST);
  const realisedToday = todayClosed.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);

  let unrealised = 0;
  for (const t of openTrades) {
    const ltp = getTradeMarkPrice(t);
    const upnl = tm.calcUnrealizedPnL(t, ltp);
    unrealised += upnl;

    const ltpStr = Number.isFinite(ltp) ? `₹${ltp.toFixed(2)}` : '--';
    const upnlStr = fmtINR(upnl, true);
    const cls = upnl >= 0 ? 'bull' : 'bear';

    // Patch Above-the-Fold Active Trade Bar + Dashboard Table + Open Trades Desktop & Mobile Cards
    document.querySelectorAll(`[data-live-ltp="${t.tradeId}"]`).forEach((el) => { el.textContent = ltpStr; });
    document.querySelectorAll(`[data-live-upnl="${t.tradeId}"]`).forEach((el) => {
      el.textContent = upnlStr;
      el.classList.remove('bull', 'bear');
      el.classList.add(cls);
    });
    const pill = document.querySelector(`[data-at-pill="${t.tradeId}"]`);
    if (pill) {
      pill.classList.toggle('is-profit', upnl >= 0);
      pill.classList.toggle('is-loss', upnl < 0);
    }
    if (t.structureType === 'SPREAD') {
      document.querySelectorAll(`[data-live-maxp="${t.tradeId}"]`).forEach((el) => {
        el.textContent = `${t.lastProfitPctOfMax ?? 0}% MaxP`;
      });
      (t.legs || []).forEach((l, li) => {
        document.querySelectorAll(`[data-live-leg="${t.tradeId}_${li}"]`).forEach((el) => {
          el.textContent = `${l.side} ${l.strike}${l.optionType} ₹${l.entryPrice}→${(l.lastLtp ?? l.entryPrice).toFixed(1)}`;
        });
      });
    }
  }

  const todayNet = realisedToday + unrealised;
  const dailyLossUsed = Math.max(0, -Math.min(0, todayNet));
  const maxDailyLoss = ex.riskCfg.maxDailyLoss || 6000;
  const remRiskBudget = Math.max(0, maxDailyLoss - dailyLossUsed);

  const patchKpi = (key, text, clsName = null) => {
    const el = document.querySelector(`[data-kpi-val="${key}"]`);
    if (!el) return;
    el.textContent = text;
    if (clsName !== null) {
      el.classList.remove('bull', 'bear', 'warn');
      if (clsName) el.classList.add(clsName);
    }
  };
  const overallClosedNetP = closedTrades.reduce((s, t) => s + (Number(t.netPnL ?? t.realizedPnL) || 0), 0);
  const overallLiveP = overallClosedNetP + unrealised;
  const startCapP = Number(ex.riskCfg.availableCapital) || 200000;
  patchKpi('today_net', fmtINR(todayNet, true), todayNet >= 0 ? 'bull' : 'bear');
  patchKpi('overall_net', fmtINR(overallLiveP, true), overallLiveP >= 0 ? 'bull' : 'bear');
  patchKpi('current_equity', fmtINR(startCapP + overallLiveP), overallLiveP >= 0 ? 'bull' : 'bear');
  patchKpi('realised', fmtINR(realisedToday, true), realisedToday >= 0 ? 'bull' : 'bear');
  patchKpi('unrealised', fmtINR(unrealised, true), unrealised >= 0 ? 'bull' : 'bear');
  patchKpi('risk_used', fmtINR(dailyLossUsed), dailyLossUsed > 0 ? 'warn' : '');
  patchKpi('risk_rem', fmtINR(remRiskBudget), remRiskBudget < maxDailyLoss * 0.25 ? 'bear' : 'bull');
}

// ---------- Clean Levels Live Market Stage & R/S Analyzer ----------
function renderCleanLevelsPanel() {
  const clData = isDemoActive() ? demoEngine.cleanLevels : state.cleanLevels;
  const ohlcDate = isDemoActive() ? demoEngine.ohlcDate : state.ohlcDate;
  const dailyATR = isDemoActive() ? demoEngine.dailyATR : state.dailyATR;
  const quote = isDemoActive()
    ? demoEngine.getQuoteSnapshot()
    : state.marketQuotes.get(state.activeSymbol);
  const cmp = quote?.ltp ?? (isDemoActive() ? demoEngine.getCurrentLTP() : (state.ltp ?? state.lastResult?.latest?.close ?? null));

  const stageBox = document.getElementById('cl-live-stage');
  const clBox = document.getElementById('cl-ladder-body');

  if (state.loadingSymbol === state.activeSymbol) {
    stageBox.innerHTML = `<div class="cl-live-box"><span class="spinner"></span> Fetching live Clean Levels for <strong>${state.activeSymbol}</strong>...</div>`;
    clBox.innerHTML = '';
    return;
  }

  if (!clData?.levels?.length) {
    document.getElementById('cl-ohlc-meta').textContent = `${state.activeSymbol} · Awaiting`;
    stageBox.innerHTML = `<div class="cl-live-box muted" style="font-size:11.5px;"><strong>${state.activeSymbol}</strong>: Fetch OHLC, import CSV, or switch to Demo Mode to compute 6 locked Resistance &amp; Support levels.</div>`;
    clBox.innerHTML = '';
    return;
  }

  document.getElementById('cl-ohlc-meta').textContent = `${state.activeSymbol} · ${ohlcDate || 'Prev'} · ATR14 ${dailyATR ? dailyATR.toFixed(1) : '--'}`;

  const lvls = clData.levels; // Strictly High (L6) -> Low (L1)
  const hi = lvls[0].price;
  const lo = lvls[lvls.length - 1].price;
  const resLevels = lvls.filter((l) => Number.isFinite(cmp) ? l.price >= cmp : false).sort((a, b) => a.price - b.price);
  const supLevels = lvls.filter((l) => Number.isFinite(cmp) ? l.price < cmp : true).sort((a, b) => b.price - a.price);
  const nearestR = resLevels[0] || null;
  const nearestS = supLevels[0] || null;

  // Determine exact live market stage
  const zoneTol = (dailyATR || (cmp || hi) * 0.01) * 0.07;
  let stageLabel = 'AWAITING LIVE TICK';
  let stageBadge = 'b-neutral';
  let stageHint = '';

  if (Number.isFinite(cmp)) {
    const distR = nearestR ? nearestR.price - cmp : Infinity;
    const distS = nearestS ? cmp - nearestS.price : Infinity;
    if (cmp > hi + zoneTol * 0.4) {
      stageLabel = `BREAKOUT ABOVE ${lvls[0].id} (ALL RES CLEARED)`;
      stageBadge = 'b-bull';
      stageHint = `+${(cmp - hi).toFixed(1)} pts above highest level`;
    } else if (cmp < lo - zoneTol * 0.4) {
      stageLabel = `BREAKDOWN BELOW ${lvls[lvls.length - 1].id} (ALL SUP BROKEN)`;
      stageBadge = 'b-bear';
      stageHint = `-${(lo - cmp).toFixed(1)} pts below lowest level`;
    } else if (distR <= zoneTol) {
      stageLabel = `AT RESISTANCE ZONE (R1 · ${nearestR.id})`;
      stageBadge = 'b-bear';
      stageHint = `${distR.toFixed(1)} pts to ${nearestR.price} — watch rejection or breakout`;
    } else if (distS <= zoneTol) {
      stageLabel = `AT SUPPORT ZONE (S1 · ${nearestS.id})`;
      stageBadge = 'b-bull';
      stageHint = `${distS.toFixed(1)} pts above ${nearestS.price} — watch bounce or breakdown`;
    } else if (distR < distS) {
      stageLabel = `APPROACHING RESISTANCE (R1 · ${nearestR.id})`;
      stageBadge = 'b-warn';
      stageHint = `${distR.toFixed(1)} pts below R1 · ${distS.toFixed(1)} pts above S1`;
    } else {
      stageLabel = `MID-RANGE / SUPPORT BIAS (S1 · ${nearestS.id})`;
      stageBadge = 'b-accent';
      stageHint = `${distS.toFixed(1)} pts above S1 · ${distR.toFixed(1)} pts to R1`;
    }
  }

  const pctPos = Number.isFinite(cmp) && hi > lo ? Math.max(0, Math.min(100, ((cmp - lo) / (hi - lo)) * 100)) : 50;
  const chgCls = (quote?.change ?? 0) >= 0 ? 'bull' : 'bear';
  const flashCls = quote?.tickDir === 'up' ? 'tick-up' : quote?.tickDir === 'dn' ? 'tick-dn' : '';

  stageBox.innerHTML = `
    <div class="cl-live-box ${flashCls}">
      <div class="row">
        <div>
          <span class="muted" style="font-size:10.5px;font-weight:700;">LIVE TICKER · ${state.activeSymbol}</span>
          <div class="num" style="font-size:16px;font-weight:800;">
            <span id="cl-live-px-val">${Number.isFinite(cmp) ? cmp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '--'}</span>
            ${quote?.change != null ? `<span class="${chgCls}" style="font-size:11.5px;margin-left:4px;">${quote.change >= 0 ? '+' : ''}${quote.change} (${quote.changePct >= 0 ? '+' : ''}${quote.changePct}%)</span>` : ''}
          </div>
        </div>
        <span id="cl-live-tm-val" class="num muted" style="font-size:10px;">${quote?.updatedAt ? fmtISTTime(quote.updatedAt) + ' IST' : '--'}</span>
      </div>
      <div style="margin-top:6px;">
        <span class="badge ${stageBadge}">${stageLabel}</span>
        ${stageHint ? `<div class="muted" style="font-size:11px;margin-top:3px;">${stageHint}</div>` : ''}
      </div>
      <div class="cl-stage-bar" title="Live price position from L1 Support (${lo}) to L6 Resistance (${hi})">
        <div class="cl-stage-marker" style="left:${pctPos.toFixed(1)}%;"></div>
      </div>
      <div class="row muted num" style="font-size:10px;"><span>S Low: ${lo}</span><span>Pos: ${pctPos.toFixed(0)}%</span><span>R High: ${hi}</span></div>
    </div>`;

  // Map R1/R2/R3... above CMP and S1/S2/S3... below CMP with live pointer row inserted in place
  const rIndexMap = new Map(resLevels.map((l, idx) => [l.id, `R${idx + 1}`]));
  const sIndexMap = new Map(supLevels.map((l, idx) => [l.id, `S${idx + 1}`]));

  let insertedPointer = false;
  const rowsHtml = [];
  for (const l of lvls) {
    const isRes = Number.isFinite(cmp) ? l.price >= cmp : false;
    if (!insertedPointer && Number.isFinite(cmp) && !isRes) {
      insertedPointer = true;
      rowsHtml.push(`<div class="cl-live-divider"><span>▶ LIVE LTP (${state.activeSymbol})</span><span id="cl-live-div-px" class="num">${cmp.toFixed(2)}</span></div>`);
    }
    const rsTag = isRes ? rIndexMap.get(l.id) : sIndexMap.get(l.id);
    const diffPts = Number.isFinite(cmp) ? (l.price - cmp) : null;
    const diffPct = (Number.isFinite(diffPts) && cmp > 0) ? (diffPts / cmp) * 100 : null;
    const inZone = Number.isFinite(cmp) && Math.abs(l.price - cmp) <= zoneTol;
    rowsHtml.push(`
      <div class="cl-row ${inZone ? 'in-zone' : ''}">
        <div>
          <span class="badge ${isRes ? 'b-bear' : 'b-bull'}">${rsTag} · ${isRes ? 'RES' : 'SUP'}</span>
          <strong class="num" style="margin-left:4px;">${l.price}</strong>
          <span class="num muted" style="font-size:10px;">(${l.low}–${l.high})</span>
        </div>
        <div style="text-align:right;">
          <div class="num ${isRes ? 'bear' : 'bull'}" style="font-size:10.5px;font-weight:700;">${diffPts != null ? `${diffPts >= 0 ? '+' : ''}${diffPts.toFixed(1)} (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(2)}%)` : '--'}</div>
          <div class="muted" style="font-size:10px;max-width:135px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(l.tag)}">${escapeHtml(l.tag)}</div>
        </div>
      </div>`);
  }
  if (!insertedPointer && Number.isFinite(cmp)) {
    rowsHtml.push(`<div class="cl-live-divider"><span>▶ LIVE LTP (${state.activeSymbol})</span><span id="cl-live-div-px" class="num">${cmp.toFixed(2)}</span></div>`);
  }
  clBox.innerHTML = rowsHtml.join('');
}

// ---------- Current Scenario Verdict for Live Signals (Take or Skip?) ----------
function evaluateSignalScenario(sig) {
  const tm = activeTM();
  const ex = activeExec();
  const openTrades = tm.getOpenTrades();
  const exactOpen = openTrades.find((t) => t.latestSignalId === sig.id);
  if (exactOpen) {
    return { label: 'ACTIVE TRADE', cls: 'b-accent', detail: `Open ${exactOpen.instrument} @ ₹${exactOpen.originalEntry}` };
  }
  if (state.rejectedSignalIds.has(sig.id)) {
    return { label: 'REJECTED', cls: 'b-neutral', detail: 'Dismissed by trader' };
  }
  if (!isDemoActive()) {
    const instObj = getInstrumentBySymbol(sig.instrument) || { symbol: sig.instrument, category: sig.category || 'STOCK' };
    if (instObj.category !== 'INDEX' || instObj.symbol === 'INDIAVIX') {
      return { label: 'STOCK · VIEW ONLY', cls: 'b-neutral', detail: 'Stocks excluded — Index Spot only for trading' };
    }
    if (!isSymbolInTradeList(instObj.symbol)) {
      return { label: 'NOT IN TRADE LIST', cls: 'b-warn', detail: `Add ${instObj.symbol} in Trade List menu to trade` };
    }
  }
  if (ex.automationPaused) {
    return { label: 'PAUSED', cls: 'b-warn', detail: 'Automation paused' };
  }

  const refNow = isDemoActive() ? (demoEngine.getVisibleBars().slice(-1)[0]?.time || Date.now()) : Date.now();
  const candleCloseMs = sig.timestamp + 5 * 60 * 1000;
  const ageMs = Math.max(0, refNow - candleCloseMs);
  const maxAge = isDemoActive() ? 25 * 60 * 1000 : (ex.signalMaxAgeMs || 25 * 60 * 1000);

  const cmp = (isDemoActive() && sig.instrument === demoEngine.symbol)
    ? demoEngine.getCurrentLTP()
    : (state.marketQuotes.get(sig.instrument)?.ltp ?? state.ltp);

  if (Number.isFinite(cmp)) {
    const isLong = sig.direction === 'LONG';
    const slBroken = isLong ? cmp <= sig.sl : cmp >= sig.sl;
    if (slBroken) {
      return { label: 'SKIP · SL HIT', cls: 'b-bear', detail: `LTP ${cmp} breached SL ${sig.sl}` };
    }
    const t1Hit = isLong ? cmp >= sig.t1 : cmp <= sig.t1;
    if (t1Hit) {
      return { label: 'SKIP · T1 DONE', cls: 'b-neutral', detail: `Price already reached T1 (${sig.t1})` };
    }
    const distToT1 = Math.abs(sig.t1 - sig.entry);
    const moved = isLong ? (cmp - sig.entry) : (sig.entry - cmp);
    if (distToT1 > 0 && moved > distToT1 * 0.55) {
      return { label: 'LATE · CHASED', cls: 'b-warn', detail: `Moved ${((moved / distToT1) * 100).toFixed(0)}% to T1 — poor R:R` };
    }
  }

  if (ageMs > maxAge) {
    return { label: 'SKIP · EXPIRED', cls: 'b-neutral', detail: `Given ${fmtRelativeAge(sig.timestamp, refNow)} (manual ticket still available)` };
  }

  const otherOpen = openTrades.find((t) => t.instrument === sig.instrument || t.underlying === sig.instrument);
  if (otherOpen) {
    const oppDir = (otherOpen.underlyingDirection || otherOpen.direction) !== sig.direction;
    if (oppDir) {
      return { label: 'REVERSAL READY', cls: 'b-warn', detail: `Closes ${otherOpen.instrument} & enters ${sig.optionBias}` };
    }
    return { label: 'OPEN · CAN ADD', cls: 'b-accent', detail: `Holding ${otherOpen.instrument} — tap Execute to replace/add` };
  }

  const conf = sig.levelConfluence?.alignment || '';
  if (conf.startsWith('CAUTION_NEAR')) {
    return { label: 'CAUTION · S/R', cls: 'b-warn', detail: conf.replace(/_/g, ' ') };
  }
  return { label: 'TAKE NOW', cls: 'b-bull', detail: 'Fresh confirmed setup · clear room to T1' };
}

// ---------- PAGE 1: DASHBOARD ----------
function populateSymbolDropdown() {
  const symSel = document.getElementById('chart-sym-select');
  if (!symSel) return;
  const qFilter = (document.getElementById('chart-sym-search')?.value || '').trim().toUpperCase();
  const filteredInsts = INSTRUMENT_MASTER.filter((i) => !qFilter || i.symbol.includes(qFilter) || i.name.toUpperCase().includes(qFilter));
  symSel.innerHTML = filteredInsts.map((i) => `<option value="${i.symbol}" ${i.symbol === state.activeSymbol ? 'selected' : ''}>${i.symbol} (${i.category})</option>`).join('');
}

function renderDashboard() {
  renderLiveTicker();
  syncAutomationControlsUI();

  const tm = activeTM();
  const ex = activeExec();
  const openTrades = tm.getOpenTrades();
  const closedTrades = tm.getClosedTrades();

  const todayIST = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const todayClosed = closedTrades.filter((t) => new Date((t.timestamps?.closedAt || 0) + 19800000).toISOString().slice(0, 10) === todayIST);
  const realisedToday = todayClosed.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);
  const unrealised = openTrades.reduce((s, t) => s + tm.calcUnrealizedPnL(t, getTradeMarkPrice(t)), 0);
  const todayNet = realisedToday + unrealised;
  const winsToday = todayClosed.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) > 0).length;
  const lossesToday = todayClosed.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) < 0).length;
  const dailyLossUsed = Math.max(0, -Math.min(0, todayNet));
  const maxDailyLoss = ex.riskCfg.maxDailyLoss || 6000;
  const remRiskBudget = Math.max(0, maxDailyLoss - dailyLossUsed);

  document.getElementById('dash-feed-meta').textContent =
    `Mode: ${state.workspaceMode} · Active: ${state.activeSymbol} (${state.activeTimeframe}) · Feed: ${isDemoActive() ? 'DEMO SIMULATION' : state.dataSource}${(!isDemoActive() && state.lastUpstoxCandleError && String(state.dataSource || '').includes('DELAYED')) ? ' [' + state.lastUpstoxCandleError.slice(0, 48) + ']' : ''} · Store: ${tm.persistenceSource}` +
    (state.lastEvalTime ? ` · Updated ${fmtISTTime(state.lastEvalTime)} IST` : '');

  ex._ensureTodayStats();
  const overallClosedNet = closedTrades.reduce((s, t) => s + (Number(t.netPnL ?? t.realizedPnL) || 0), 0);
  const overallNetLive = overallClosedNet + unrealised;
  const startCapital = Number(ex.riskCfg.availableCapital) || 200000;
  const currentEquity = startCapital + overallNetLive;
  const totalWinsAll = closedTrades.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) > 0).length;
  const totalLossesAll = closedTrades.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) < 0).length;

  const kpis = [
    { key: 'today_net', primary: true, lbl: "Today's Net P&L", val: fmtINR(todayNet, true), cls: todayNet >= 0 ? 'bull' : 'bear', sub: `Real ${fmtINR(realisedToday, true)} · MTM ${fmtINR(unrealised, true)}` },
    { key: 'overall_net', primary: true, lbl: 'Overall Net P&L', val: fmtINR(overallNetLive, true), cls: overallNetLive >= 0 ? 'bull' : 'bear', sub: `${closedTrades.length} closed (${totalWinsAll}W/${totalLossesAll}L) · Tap P&L Ledger` },
    { key: 'current_equity', primary: true, lbl: 'Current Equity', val: fmtINR(currentEquity), cls: overallNetLive >= 0 ? 'bull' : 'bear', sub: `Start ${fmtINR(startCapital)} (${((overallNetLive / Math.max(1, startCapital)) * 100).toFixed(2)}%)` },
    { key: 'active_pos', primary: true, lbl: 'Active Trades', val: `${openTrades.length} / ${ex.riskCfg.maxOpenPositions}`, cls: openTrades.length ? 'bull' : '', sub: `Today: ${ex.dailyStats.tradesToday}/${ex.riskCfg.maxDailyTrades} · ${ex.riskCfg.quantityMode}` },
    { key: 'realised', primary: false, lbl: "Today's Realised", val: fmtINR(realisedToday, true), cls: realisedToday >= 0 ? 'bull' : 'bear', sub: `${todayClosed.length} closed (${winsToday}W/${lossesToday}L)` },
    { key: 'unrealised', primary: false, lbl: 'Unrealised P&L', val: fmtINR(unrealised, true), cls: unrealised >= 0 ? 'bull' : 'bear', sub: `${openTrades.length} open live MTM` },
    { key: 'capital', primary: false, lbl: 'Starting Capital', val: fmtINR(startCapital), sub: `Margin ${fmtINR(ex.riskCfg.availableMargin)}` },
    { key: 'trades_today', primary: false, lbl: 'Total Trades Today', val: `${ex.dailyStats.tradesToday} / ${ex.riskCfg.maxDailyTrades}`, sub: `Limit: ${ex.riskCfg.maxDailyTrades}/day` },
    { key: 'wins_today', primary: false, lbl: 'Winning Trades', val: String(winsToday), cls: 'bull', sub: 'Closed profitable today' },
    { key: 'losses_today', primary: false, lbl: 'Losing Trades', val: String(lossesToday), cls: lossesToday > 0 ? 'bear' : '', sub: 'Closed loss today' },
    { key: 'risk_used', primary: false, lbl: 'Daily Risk Used', val: fmtINR(dailyLossUsed), cls: dailyLossUsed > 0 ? 'warn' : '', sub: `Limit ${fmtINR(maxDailyLoss)}` },
    { key: 'risk_rem', primary: false, lbl: 'Remaining Risk Budget', val: fmtINR(remRiskBudget), cls: remRiskBudget < maxDailyLoss * 0.25 ? 'bear' : 'bull', sub: `${((remRiskBudget / Math.max(1, maxDailyLoss)) * 100).toFixed(0)}% left` }
  ];

  const kpiStrip = document.getElementById('dash-kpi-strip');
  kpiStrip.classList.toggle('show-all-kpis', Boolean(state.showAllMobileKpis));
  kpiStrip.innerHTML = kpis.map((k) => `
    <div class="kpi-card ${k.primary ? '' : 'kpi-secondary'}">
      <div class="kpi-lbl">${k.lbl}</div>
      <div class="kpi-val num ${k.cls || ''}" data-kpi-val="${k.key}">${k.val}</div>
      <div class="kpi-sub">${k.sub}</div>
    </div>`).join('');

  // Render Above-the-Fold Active Trade Live Bar (visible immediately on Mobile without scrolling!)
  const atBar = document.getElementById('dash-active-trade-bar');
  if (atBar) {
    if (!openTrades.length) {
      const cldOk = Boolean(state.workerUrl && state.conn.worker.health?.d1Bound);
      const cldLbl = cldOk
        ? `Cloud 24×7: ON${state.cloudStatus?.ranAt ? ' (' + fmtRelativeAge(state.cloudStatus.ranAt) + ')' : ''}`
        : 'Cloud 24×7: Connect Worker + D1';
      atBar.innerHTML = `
        <div class="active-trade-pill is-idle">
          <span><strong>Active Trade:</strong> <span class="muted">None open (${state.workspaceMode})</span></span>
          <span class="cloud-status-pill ${cldOk ? '' : 'is-offline'}">${cldLbl}</span>
        </div>`;
    } else {
      atBar.innerHTML = openTrades.map((t) => {
        const ltp = getTradeMarkPrice(t);
        const upnl = tm.calcUnrealizedPnL(t, ltp);
        const isSp = t.structureType === 'SPREAD';
        const slTxt = isSp && t.spreadMeta?.bias === 'NEUTRAL'
          ? `Range ${t.spotTracking?.rangeLowerSL}–${t.spotTracking?.rangeUpperSL}`
          : (t.spotTracking ? `Spot SL ${t.spotTracking.currentSpotSL}` : `SL ₹${t.currentSL}`);
        const m = t.achievedMilestones || {};
        const dirBadgeCls = isSp ? 'b-spread' : (t.direction === 'LONG' ? 'b-bull' : 'b-bear');
        const dirBadgeTxt = isSp ? (t.spreadMeta?.isCredit ? 'CREDIT SPREAD' : 'DEBIT SPREAD') : t.direction;
        const legsChips = isSp && t.legs?.length
          ? `<div class="spread-legs-strip">${t.legs.map((l, li) => `<span class="spread-leg-chip ${l.side === 'BUY' ? 'is-buy' : 'is-sell'} num" data-live-leg="${t.tradeId}_${li}">${l.side} ${l.strike}${l.optionType} ₹${l.entryPrice}→${(l.lastLtp ?? l.entryPrice).toFixed(1)}</span>`).join('')}</div>`
          : '';
        return `
          <div class="active-trade-pill ${upnl >= 0 ? 'is-profit' : 'is-loss'}" data-at-pill="${t.tradeId}">
            <div style="min-width:0;">
              <div class="flex" style="gap:5px;">
                <span class="badge ${dirBadgeCls}">${dirBadgeTxt}</span>
                <strong style="font-size:12.5px;">${t.instrument}</strong>
                <span class="num muted" style="font-size:11px;">x${Number.isFinite(Number(t.remainingQuantity)) ? t.remainingQuantity : '--'}</span>
                ${isSp
                  ? `<span class="badge b-neutral num" data-live-maxp="${t.tradeId}">${t.lastProfitPctOfMax ?? 0}% MaxP</span>`
                  : `<span class="tp-stepper"><span class="tp-step ${m.t1 ? 'hit' : ''}">T1</span><span class="tp-step ${m.t2 ? 'hit' : ''}">T2</span><span class="tp-step ${m.t3 ? 'hit' : ''}">T3</span></span>`}
              </div>
              <div class="num muted" style="font-size:11px;margin-top:2px;">
                ${isSp
                  ? `Net ${t.spreadMeta?.isCredit ? 'Cr' : 'Dr'} ₹${t.originalEntry} · MaxP ₹${Math.round(t.spreadMeta?.maxProfitTotal || 0)} · Θ ${t.greeks?.thetaPerDayINR >= 0 ? '+' : ''}₹${Math.round(t.greeks?.thetaPerDayINR || 0)}/d · <span class="bear">${slTxt}</span>`
                  : `Avg ₹${Number.isFinite(Number(t.originalEntry)) ? Number(t.originalEntry).toFixed(2) : '--'} · LTP <strong data-live-ltp="${t.tradeId}">₹${Number.isFinite(ltp) ? ltp.toFixed(2) : '--'}</strong> · <span class="bear">${slTxt}</span>`}
              </div>
              ${legsChips}
            </div>
            <div class="flex" style="gap:8px;">
              <div class="num ${upnl >= 0 ? 'bull' : 'bear'}" data-live-upnl="${t.tradeId}" style="font-size:14.5px;font-weight:800;">${fmtINR(upnl, true)}</div>
              <button class="btn btn-sm btn-bear" data-at-exit="${t.tradeId}">${isSp ? 'Exit (Sell-1st)' : 'Exit'}</button>
            </div>
          </div>`;
      }).join('');

      atBar.querySelectorAll('[data-at-exit]').forEach((b) => {
        b.onclick = async () => {
          const t = openTrades.find((x) => x.tradeId === b.dataset.atExit);
          if (!t) return;
          if (!confirm(`Confirm instant exit of ${t.instrument} (Qty ${t.remainingQuantity})?`)) return;
          const res = await ex.exitPosition(t.tradeId, getTradeMarkPrice(t), 'QUICK_DASH_EXIT');
          if (!res.ok) alert(`Exit failed: ${res.reason}`);
          renderAll();
        };
      });
    }
  }

  document.getElementById('dash-market-overview').innerHTML = MARKET_OVERVIEW_SYMBOLS.map((sym) => {
    const inst = getInstrumentBySymbol(sym);
    const q = isDemoActive() && sym === demoEngine.symbol
      ? demoEngine.getQuoteSnapshot()
      : state.marketQuotes.get(sym);
    const scan = state.scannerRows.get(sym);
    const dir = scan?.latest?.supertrendDir || (q?.change > 0 ? 'BULLISH' : q?.change < 0 ? 'BEARISH' : 'AWAITING');
    const col = (q?.change ?? 0) >= 0 ? 'bull' : 'bear';
    const flash = q?.tickDir === 'up' ? 'tick-up' : q?.tickDir === 'dn' ? 'tick-dn' : '';
    return `
      <div class="mkt-tile ${sym === state.activeSymbol ? 'active' : ''} ${flash}" data-mkt-sym="${sym}">
        <div class="row">
          <strong style="font-size:12px;">${inst?.name || sym}</strong>
          <span class="badge ${dir === 'BULLISH' ? 'b-bull' : dir === 'BEARISH' ? 'b-bear' : 'b-neutral'}" style="font-size:9.5px;">${dir}</span>
        </div>
        <div class="num" data-mkt-px style="font-size:15px;font-weight:800;margin-top:3px;">${Number.isFinite(q?.ltp) ? q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '--'}</div>
        <div class="row" style="font-size:10.5px;margin-top:2px;">
          <span class="num ${q?.change != null ? col : 'muted'}" data-mkt-chg>${q?.change != null ? `${q.change >= 0 ? '+' : ''}${q.change} (${q.changePct >= 0 ? '+' : ''}${q.changePct}%)` : 'Loading...'}</span>
          <span class="num muted" data-mkt-tm>${q?.updatedAt ? fmtISTTime(q.updatedAt) : '--'}</span>
        </div>
      </div>`;
  }).join('');

  document.querySelectorAll('[data-mkt-sym]').forEach((el) => {
    el.onclick = () => selectActiveSymbol(el.dataset.mktSym, { autoFetch: true });
  });

  populateSymbolDropdown();

  const wlBox = document.getElementById('watchlist-chips');
  wlBox.innerHTML = state.watchlist.map((sym) => `
    <button class="btn btn-sm ${sym === state.activeSymbol ? '' : 'btn-ghost'}" data-wl-pick="${sym}">${sym}</button>
  `).join('');
  wlBox.querySelectorAll('[data-wl-pick]').forEach((b) => {
    b.onclick = () => selectActiveSymbol(b.dataset.wlPick, { autoFetch: true });
  });

  renderCleanLevelsPanel();

  const stRes = isDemoActive() ? demoEngine.lastResult : state.lastResult;
  const rejEl = document.getElementById('dash-rejection');
  if (stRes?.latest) {
    const L = stRes.latest;
    rejEl.innerHTML = `Latest Bar (${fmtISTDateTime(L.time)} IST) — ST: <strong class="${L.supertrendDir === 'BULLISH' ? 'bull' : 'bear'}">${L.supertrendDir}</strong> · EMA8/13: <span class="num">${Number.isFinite(L.ema8) ? L.ema8.toFixed(1) : '--'}/${Number.isFinite(L.ema13) ? L.ema13.toFixed(1) : '--'}</span> · RSI: <span class="num">${Number.isFinite(L.rsi) ? L.rsi.toFixed(1) : '--'}</span> · HTF 60m: <strong>${L.htfState}</strong> · ADX: <span class="num">${Number.isFinite(L.adx) ? L.adx.toFixed(1) : '--'}</span> · L-Gate: <strong>${L.rejectionL}</strong> (${L.scoreL}/${L.maxScore}) · S-Gate: <strong>${L.rejectionS}</strong> (${L.scoreS}/${L.maxScore})`;
  } else {
    rejEl.textContent = `No evaluated bars for ${state.activeSymbol}. Click Fetch & Evaluate, Import CSV, or switch to Demo Mode.`;
  }


  const pb = isDemoActive() ? demoEngine.playbook : state.playbook;
  const sw = isDemoActive() ? demoEngine.swings : state.swings;
  const clData = isDemoActive() ? demoEngine.cleanLevels : state.cleanLevels;
  const ohlcDate = isDemoActive() ? demoEngine.ohlcDate : state.ohlcDate;
  const latestSig = stRes?.signals?.[stRes.signals.length - 1] || null;
  const dataHealth = isDemoActive() ? 'SIMULATED (DEMO)' : (state.barsBySymbol.has(state.activeSymbol) ? state.dataSource : 'AWAITING');
  const stratCards = [
    {
      name: 'Supertrend Pro Engine',
      enabled: state.engines.supertrend,
      dir: stRes?.latest?.supertrendDir || 'NEUTRAL',
      latest: latestSig ? `${latestSig.tier} ${latestSig.direction} @ ${latestSig.entry}` : 'No confirmed signal',
      evalAt: state.lastEvalTime ? fmtISTTime(state.lastEvalTime) : (isDemoActive() ? 'Playback Live' : '--'),
      health: dataHealth,
      quality: latestSig ? latestSig.quality.label : (stRes?.latest ? `L:${stRes.latest.scoreL} / S:${stRes.latest.scoreS} of ${stRes.latest.maxScore}` : '--')
    },
    {
      name: 'Clean Levels Intraday Engine',
      enabled: state.engines.cleanLevelsIntraday,
      dir: pb ? `R1 ${pb.r1.price} / S1 ${pb.s1.price}` : 'NEUTRAL',
      latest: pb ? `${pb.setups.length} active 5m setups` : 'Awaiting daily OHLC',
      evalAt: ohlcDate || '--',
      health: clData ? 'LOCKED DAILY' : 'AWAITING',
      quality: pb ? `SL Dist: ${pb.slDist} (14% ATR)` : '--'
    },
    {
      name: 'Clean Levels Swing Engine',
      enabled: state.engines.cleanLevelsSwing,
      dir: sw?.length ? `${sw.filter((x) => x.direction === 'LONG').length}L / ${sw.filter((x) => x.direction === 'SHORT').length}S` : 'NEUTRAL',
      latest: sw?.length ? sw[0].title : 'Awaiting daily OHLC',
      evalAt: ohlcDate || '--',
      health: sw?.length ? 'DAILY CLOSE' : 'AWAITING',
      quality: sw?.length ? `Best R:R ${sw[0].rr}` : '--'
    }
  ];

  document.getElementById('dash-strategy-cards').innerHTML = stratCards.map((c) => `
    <div class="panel">
      <div class="row" style="margin-bottom:6px;">
        <strong style="font-size:12.5px;">${c.name}</strong>
        <span class="badge ${c.enabled ? 'b-bull' : 'b-neutral'}">${c.enabled ? 'ENABLED' : 'DISABLED'}</span>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 8px;font-size:11.5px;">
        <div><span class="muted">Direction:</span> <strong>${c.dir}</strong></div>
        <div><span class="muted">Health:</span> <strong>${c.health}</strong></div>
        <div><span class="muted">Latest:</span> <strong>${escapeHtml(c.latest)}</strong></div>
        <div><span class="muted">Confluence:</span> <span class="num">${escapeHtml(c.quality)}</span></div>
        <div style="grid-column:1/-1;"><span class="muted">Last Eval:</span> <span class="num">${c.evalAt}</span></div>
      </div>
    </div>`).join('');

  const sigs = (stRes?.signals || []).slice(-5).reverse();
  const dSigBody = document.getElementById('dash-latest-signals');
  if (!sigs.length) {
    dSigBody.innerHTML = '<tr><td colspan="6" class="muted">No confirmed signals in current dataset.</td></tr>';
  } else {
    dSigBody.innerHTML = sigs.map((s) => {
      const sc = evaluateSignalScenario(s);
      const entMs = s.entryTime || (s.timestamp + 301000);
      return `
        <tr>
          <td class="num"><strong>${fmtISTDate(entMs)}</strong><div class="muted" style="font-size:10px;">${fmtISTTime(entMs)}</div></td>
          <td><strong>${s.instrument}</strong></td>
          <td><span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.tier} ${s.optionBias}</span></td>
          <td><span class="badge ${sc.cls}" title="${escapeHtml(sc.detail)}">${sc.label}</span></td>
          <td class="num">${s.entry} / ${s.sl}</td>
          <td><button class="btn btn-sm" data-quick-exec="${s.id}">Exec</button></td>
        </tr>`;
    }).join('');
    dSigBody.querySelectorAll('[data-quick-exec]').forEach((b) => {
      b.onclick = () => executeSignalPrompt(sigs.find((x) => x.id === b.dataset.quickExec));
    });
  }

  const dPosBody = document.getElementById('dash-active-positions');
  if (!openTrades.length) {
    dPosBody.innerHTML = '<tr><td colspan="6" class="muted">No active positions.</td></tr>';
  } else {
    dPosBody.innerHTML = openTrades.map((t) => {
      const ltp = getTradeMarkPrice(t);
      const upnl = tm.calcUnrealizedPnL(t, ltp);
      return `
        <tr>
          <td><strong>${t.instrument}</strong></td>
          <td><span class="badge ${t.structureType === 'SPREAD' ? 'b-spread' : (t.direction === 'LONG' ? 'b-bull' : 'b-bear')}">${t.direction}</span></td>
          <td class="num">${t.originalEntry} / <span data-live-ltp="${t.tradeId}">₹${Number.isFinite(ltp) ? ltp.toFixed(2) : '--'}</span></td>
          <td class="num">${t.remainingQuantity}</td>
          <td class="num ${upnl >= 0 ? 'bull' : 'bear'}" data-live-upnl="${t.tradeId}" style="font-weight:700;">${fmtINR(upnl, true)}</td>
          <td class="num">${t.currentSL} <span class="badge b-warn">${t.status}</span></td>
        </tr>`;
    }).join('');
  }

  syncMainChart(false);
}

// ---------- PAGE 2: MARKET SCANNER ----------
function renderScanner() {
  const q = (document.getElementById('scan-search')?.value || '').trim().toUpperCase();
  const stratF = document.getElementById('scan-strategy-filter')?.value || 'ALL';
  const f = state.scanFilter;

  let rows = INSTRUMENT_MASTER.map((inst) => {
    const snap = state.scannerRows.get(inst.symbol);
    const mq = state.marketQuotes.get(inst.symbol);
    const latestSig = snap?.signals?.[snap.signals.length - 1] || null;
    const lvls = snap?.cleanLevels?.levels || [];
    const ltp = snap?.ltp ?? mq?.ltp ?? null;
    const above = lvls.filter((l) => Number.isFinite(ltp) && l.price >= ltp).sort((a, b) => a.price - b.price);
    const below = lvls.filter((l) => Number.isFinite(ltp) && l.price < ltp).sort((a, b) => b.price - a.price);
    return {
      inst, ltp,
      changePct: snap?.changePct ?? mq?.changePct ?? null,
      volume: snap?.volume ?? mq?.volume ?? null,
      stDir: snap?.latest?.supertrendDir || '--',
      trend: snap?.latest?.htfState || '--',
      clStatus: lvls.length ? '6 Locked' : (inst.strategies?.includes('CLEAN_LEVELS_INTRADAY') ? 'Awaiting' : 'N/A'),
      support: below[0]?.price ?? null,
      resistance: above[0]?.price ?? null,
      quality: latestSig?.quality?.label || (snap?.latest ? `${Math.max(snap.latest.scoreL, snap.latest.scoreS)}/${snap.latest.maxScore}` : '--'),
      latestSig,
      updatedAt: snap?.updatedAt ?? mq?.updatedAt ?? null
    };
  });

  rows = rows.filter((r) => {
    if (q && !r.inst.symbol.includes(q) && !r.inst.name.toUpperCase().includes(q) && !r.inst.exchange.includes(q)) return false;
    if (stratF !== 'ALL' && !(r.inst.strategies || []).includes(stratF)) return false;
    if (f === 'WATCHLIST' && !state.watchlist.includes(r.inst.symbol)) return false;
    if (f === 'BULLISH' && r.stDir !== 'BULLISH') return false;
    if (f === 'BEARISH' && r.stDir !== 'BEARISH') return false;
    if (f === 'STRONG' && r.latestSig?.tier !== 'STRONG') return false;
    if (f === 'STOCK' && r.inst.category !== 'STOCK') return false;
    if (f === 'INDEX' && r.inst.category !== 'INDEX') return false;
    if (f === 'FUTURES' && !r.inst.category.endsWith('_FUT')) return false;
    if (f === 'OPTIONS' && !r.inst.category.endsWith('_OPT')) return false;
    if (f === 'INTRADAY' && !(r.inst.strategies || []).includes('CLEAN_LEVELS_INTRADAY')) return false;
    if (f === 'SWING' && !(r.inst.strategies || []).includes('CLEAN_LEVELS_SWING')) return false;
    return true;
  });

  const { key, asc } = state.scanSort;
  rows.sort((a, b) => {
    const va = key === 'symbol' ? a.inst.symbol : (a[key] ?? -Infinity);
    const vb = key === 'symbol' ? b.inst.symbol : (b[key] ?? -Infinity);
    if (typeof va === 'string') return asc ? va.localeCompare(vb) : vb.localeCompare(va);
    return asc ? va - vb : vb - va;
  });

  const tbody = document.getElementById('scanner-tbody');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="14" class="muted">No instruments match the current scanner filters.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map((r) => {
    const inWL = state.watchlist.includes(r.inst.symbol);
    const chgCls = (r.changePct ?? 0) >= 0 ? 'bull' : 'bear';
    return `
      <tr>
        <td><strong>${r.inst.symbol}</strong><div class="muted" style="font-size:10px;">${r.inst.name}</div></td>
        <td><span class="badge b-neutral">${r.inst.category}</span></td>
        <td class="num">${Number.isFinite(r.ltp) ? r.ltp.toFixed(2) : '--'}</td>
        <td class="num ${r.changePct != null ? chgCls : 'muted'}">${r.changePct != null ? `${r.changePct >= 0 ? '+' : ''}${r.changePct}%` : '--'}</td>
        <td class="num">${Number.isFinite(r.volume) ? r.volume.toLocaleString('en-IN') : '--'}</td>
        <td>${r.trend}</td>
        <td><span class="badge ${r.stDir === 'BULLISH' ? 'b-bull' : r.stDir === 'BEARISH' ? 'b-bear' : 'b-neutral'}">${r.stDir}</span></td>
        <td>${r.clStatus}</td>
        <td class="num bull">${r.support ?? '--'}</td>
        <td class="num bear">${r.resistance ?? '--'}</td>
        <td class="num">${r.quality}</td>
        <td>${r.latestSig ? `<span class="badge ${r.latestSig.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${r.latestSig.tier} ${r.latestSig.setup}</span>` : '--'}</td>
        <td class="num muted">${r.updatedAt ? fmtISTTime(r.updatedAt) : '--'}</td>
        <td>
          <div class="flex">
            <button class="btn btn-sm btn-ghost" data-scan-chart="${r.inst.symbol}">Chart</button>
            <button class="btn btn-sm btn-ghost" data-scan-detail="${r.inst.symbol}">Info</button>
            <button class="btn btn-sm ${inWL ? '' : 'btn-ghost'}" data-scan-wl="${r.inst.symbol}">${inWL ? '★' : '☆'}</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-scan-chart]').forEach((b) => {
    b.onclick = async () => {
      navigateTo('dashboard');
      await selectActiveSymbol(b.dataset.scanChart, { autoFetch: true });
    };
  });
  tbody.querySelectorAll('[data-scan-wl]').forEach((b) => {
    b.onclick = () => {
      const sym = b.dataset.scanWl;
      state.watchlist = state.watchlist.includes(sym) ? state.watchlist.filter((s) => s !== sym) : [...state.watchlist, sym];
      localStorage.setItem('st_watchlist', JSON.stringify(state.watchlist));
      renderAll();
    };
  });
  tbody.querySelectorAll('[data-scan-detail]').forEach((b) => {
    b.onclick = () => showInstrumentDetailModal(b.dataset.scanDetail);
  });
}

function showInstrumentDetailModal(symbol) {
  const inst = getInstrumentBySymbol(symbol);
  const snap = state.scannerRows.get(symbol);
  if (!inst) return;
  openModal(`${inst.symbol} — Instrument & Signal Analysis`, `
    <div class="grid-2">
      <div><span class="muted">Name:</span> <strong>${inst.name}</strong></div>
      <div><span class="muted">Exchange / Cat:</span> <strong>${inst.exchange} · ${inst.category}</strong></div>
      <div><span class="muted">Lot Size:</span> <strong class="num">${inst.lotSize}</strong></div>
      <div><span class="muted">Expiry:</span> <strong class="num">${inst.expiry}</strong></div>
      <div style="grid-column:1/-1;"><span class="muted">Supported Strategies:</span> <strong>${(inst.strategies || []).join(', ') || 'Market Indicator Only'}</strong></div>
    </div>
    ${snap?.latest ? `<div class="panel" style="background:var(--bg-subtle);font-size:12px;">
      <strong>Latest Evaluation (${fmtISTDateTime(snap.updatedAt)} IST)</strong><br/>
      LTP: <span class="num">${snap.ltp}</span> · ST: <strong>${snap.latest.supertrendDir}</strong> · EMA8/13: <span class="num">${snap.latest.ema8?.toFixed(1) ?? '--'}/${snap.latest.ema13?.toFixed(1) ?? '--'}</span> · RSI: <span class="num">${snap.latest.rsi?.toFixed(1) ?? '--'}</span><br/>
      HTF: <strong>${snap.latest.htfState}</strong> · ADX: <span class="num">${snap.latest.adx?.toFixed(1) ?? '--'}</span><br/>
      Long Gate: ${snap.latest.rejectionL} (${snap.latest.scoreL}/${snap.latest.maxScore})<br/>
      Short Gate: ${snap.latest.rejectionS} (${snap.latest.scoreS}/${snap.latest.maxScore})
    </div>` : '<div class="muted">Run Market Scanner or Fetch &amp; Evaluate to inspect live technicals.</div>'}
  `);
}

async function runBatchedScan(symbols) {
  if (isDemoActive()) {
    showToast({ type: 'NEW_SIGNAL', title: 'Demo Mode Active', body: `Demo playback evaluates ${demoEngine.symbol}. Switch to Paper mode to scan live Worker feeds.` });
    return;
  }

  const eligible = symbols.filter((s) => {
    const i = getInstrumentBySymbol(s);
    return i && (i.yahoo || (uiPrefs.dataAdapter === 'UPSTOX_WORKER' && i.upstoxKey));
  });
  const stEl = document.getElementById('scanner-status-txt');
  let done = 0;
  for (const sym of eligible) {
    if (stEl) stEl.textContent = `Scanning ${sym} (${done + 1}/${eligible.length})...`;
    try { await fetchInstrumentData(sym, true); } catch (_) {}
    done++;
    renderLiveTicker();
    if (state.activePage === 'scanner') renderScanner();
    await new Promise((r) => setTimeout(r, 250));
  }
  if (stEl) stEl.textContent = `Scanned ${done} instruments at ${fmtISTTime(Date.now())} IST`;
  renderAll();
}


// ---------- PAGE 12: BROKER-STYLE MIRRORED OPTION CHAIN, CUSTOMISE DRAWER & BASKET ----------
let ocScrollSyncLock = false;
let ocScrollListenersBound = false;

function getOcColDef(id) {
  return OC_COLUMN_DEFS.find((c) => c.id === id) || OC_COLUMN_DEFS[0];
}

function getOcColHeaderLabel(def, showInLots) {
  if (showInLots && def.lotLabel) return def.lotLabel;
  return def.short;
}

function fmtOcQtyVal(val, lotSize, showInLots, signed = false) {
  if (!Number.isFinite(val)) return '--';
  const sign = signed && val > 0 ? '+' : '';
  if (showInLots && lotSize > 0) {
    const lots = Math.round(val / lotSize);
    return `${sign}${lots.toLocaleString('en-IN')}`;
  }
  const k = val / 1000;
  if (Math.abs(k) >= 100) return `${sign}${Math.round(k).toLocaleString('en-IN')}`;
  if (Math.abs(k) >= 10) return `${sign}${k.toFixed(1)}`;
  return `${sign}${k.toFixed(2)}`;
}

function formatOcCell(colId, leg, lotSize, cust) {
  if (!leg) return { main: '--', sub: '', mainCls: 'muted', subCls: 'muted' };
  const pctOn = Boolean(cust.showPctChange);
  const lotsOn = Boolean(cust.showInLots);

  switch (colId) {
    case 'ltp': {
      const main = Number.isFinite(leg.ltp) ? leg.ltp.toFixed(2) : '--';
      let sub = '', subCls = 'muted';
      if (pctOn && Number.isFinite(leg.ltpChgPct)) {
        sub = `${leg.ltpChgPct >= 0 ? '+' : ''}${leg.ltpChgPct.toFixed(0)}%`;
        subCls = leg.ltpChgPct >= 0 ? 'bull' : 'bear';
      }
      return { main, sub, mainCls: '', subCls };
    }
    case 'oi': {
      const main = Number.isFinite(leg.oi) ? fmtOcQtyVal(leg.oi, lotSize, lotsOn, false) : '--';
      let sub = '', subCls = 'muted';
      if (pctOn && Number.isFinite(leg.oiChgPct)) {
        sub = `${leg.oiChgPct >= 0 ? '+' : ''}${leg.oiChgPct.toFixed(0)}%`;
        subCls = leg.oiChgPct >= 0 ? 'bull' : 'bear';
      }
      return { main, sub, mainCls: '', subCls };
    }
    case 'oiChg': {
      const v = leg.oiChg;
      return {
        main: Number.isFinite(v) ? fmtOcQtyVal(v, lotSize, lotsOn, true) : '--',
        sub: '', mainCls: Number.isFinite(v) ? (v >= 0 ? 'bull' : 'bear') : 'muted', subCls: 'muted'
      };
    }
    case 'oiChgPct': {
      const v = leg.oiChgPct;
      return {
        main: Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(0)}%` : '--',
        sub: '', mainCls: Number.isFinite(v) ? (v >= 0 ? 'bull' : 'bear') : 'muted', subCls: 'muted'
      };
    }
    case 'delta': return { main: Number.isFinite(leg.delta) ? leg.delta.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'gamma': return { main: Number.isFinite(leg.gamma) ? leg.gamma.toFixed(4) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'iv':    return { main: Number.isFinite(leg.iv) ? leg.iv.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'theta': return { main: Number.isFinite(leg.theta) ? leg.theta.toFixed(2) : '--', sub: '', mainCls: 'bear', subCls: 'muted' };
    case 'vega':  return { main: Number.isFinite(leg.vega) ? leg.vega.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'ask':   return { main: Number.isFinite(leg.ask) ? leg.ask.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'bid':   return { main: Number.isFinite(leg.bid) ? leg.bid.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'askSize': return { main: Number.isFinite(leg.askSize) ? fmtOcQtyVal(leg.askSize, lotSize, lotsOn, false) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'bidSize': return { main: Number.isFinite(leg.bidSize) ? fmtOcQtyVal(leg.bidSize, lotSize, lotsOn, false) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'high':  return { main: Number.isFinite(leg.high) ? leg.high.toFixed(2) : '--', sub: '', mainCls: 'bull', subCls: 'muted' };
    case 'low':   return { main: Number.isFinite(leg.low) ? leg.low.toFixed(2) : '--', sub: '', mainCls: 'bear', subCls: 'muted' };
    case 'open':  return { main: Number.isFinite(leg.open) ? leg.open.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'prevClose': return { main: Number.isFinite(leg.prevClose) ? leg.prevClose.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'ltpChg': {
      const v = leg.ltpChg;
      return { main: Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}` : '--', sub: '', mainCls: Number.isFinite(v) ? (v >= 0 ? 'bull' : 'bear') : 'muted', subCls: 'muted' };
    }
    case 'ltpChgPct': {
      const v = leg.ltpChgPct;
      return { main: Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(1)}%` : '--', sub: '', mainCls: Number.isFinite(v) ? (v >= 0 ? 'bull' : 'bear') : 'muted', subCls: 'muted' };
    }
    case 'volume': return { main: Number.isFinite(leg.volume) ? fmtOcQtyVal(leg.volume, lotSize, lotsOn, false) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'buildup15m': return { main: leg.buildup15m?.label || '--', sub: '', mainCls: leg.buildup15m?.cls || 'muted', subCls: 'muted' };
    case 'buildup1d':  return { main: leg.buildup1d?.label || '--', sub: '', mainCls: leg.buildup1d?.cls || 'muted', subCls: 'muted' };
    case 'buildup5m':  return { main: leg.buildup5m?.label || '--', sub: '', mainCls: leg.buildup5m?.cls || 'muted', subCls: 'muted' };
    case 'breakeven':  return { main: Number.isFinite(leg.breakeven) ? leg.breakeven.toFixed(1) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'breakevenPct': {
      const v = leg.breakevenPct;
      return { main: Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(1)}%` : '--', sub: '', mainCls: Number.isFinite(v) ? (v >= 0 ? 'bull' : 'bear') : 'muted', subCls: 'muted' };
    }
    case 'intrinsic': return { main: Number.isFinite(leg.intrinsic) ? leg.intrinsic.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'timeValue': return { main: Number.isFinite(leg.timeValue) ? leg.timeValue.toFixed(2) : '--', sub: '', mainCls: '', subCls: 'muted' };
    case 'strikePcr': return { main: Number.isFinite(leg.strikePcr) ? leg.strikePcr.toFixed(2) : '--', sub: '', mainCls: Number.isFinite(leg.strikePcr) ? (leg.strikePcr >= 1 ? 'bull' : 'bear') : 'muted', subCls: 'muted' };
    default: return { main: '--', sub: '', mainCls: 'muted', subCls: 'muted' };
  }
}

function bindOcMirroredScroll() {
  if (ocScrollListenersBound) return;
  const callPane = document.getElementById('oc-pane-call');
  const putPane = document.getElementById('oc-pane-put');
  const hdrCall = document.getElementById('oc-hdr-call');
  const hdrPut = document.getElementById('oc-hdr-put');
  if (!callPane || !putPane || !hdrCall || !hdrPut) return;
  ocScrollListenersBound = true;

  const syncFromCall = (srcEl) => {
    if (ocScrollSyncLock) return;
    ocScrollSyncLock = true;
    const maxC = Math.max(0, srcEl.scrollWidth - srcEl.clientWidth);
    const d = Math.max(0, maxC - srcEl.scrollLeft);
    state.ocScrollOffset = d;
    if (srcEl !== callPane) callPane.scrollLeft = Math.max(0, Math.max(0, callPane.scrollWidth - callPane.clientWidth) - d);
    if (srcEl !== hdrCall) hdrCall.scrollLeft = Math.max(0, Math.max(0, hdrCall.scrollWidth - hdrCall.clientWidth) - d);
    putPane.scrollLeft = d;
    hdrPut.scrollLeft = d;
    requestAnimationFrame(() => { ocScrollSyncLock = false; });
  };

  const syncFromPut = (srcEl) => {
    if (ocScrollSyncLock) return;
    ocScrollSyncLock = true;
    const d = Math.max(0, srcEl.scrollLeft);
    state.ocScrollOffset = d;
    if (srcEl !== putPane) putPane.scrollLeft = d;
    if (srcEl !== hdrPut) hdrPut.scrollLeft = d;
    callPane.scrollLeft = Math.max(0, Math.max(0, callPane.scrollWidth - callPane.clientWidth) - d);
    hdrCall.scrollLeft = Math.max(0, Math.max(0, hdrCall.scrollWidth - hdrCall.clientWidth) - d);
    requestAnimationFrame(() => { ocScrollSyncLock = false; });
  };

  callPane.addEventListener('scroll', () => syncFromCall(callPane), { passive: true });
  hdrCall.addEventListener('scroll', () => syncFromCall(hdrCall), { passive: true });
  putPane.addEventListener('scroll', () => syncFromPut(putPane), { passive: true });
  hdrPut.addEventListener('scroll', () => syncFromPut(hdrPut), { passive: true });

  // PC Mouse Drag-to-Pan Horizontally + Shift+MouseWheel on Call/Put Panes!
  const attachDesktopPan = (pane, isCall) => {
    let dragging = false, startX = 0, startScroll = 0, moved = false;
    pane.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      dragging = true; moved = false; startX = e.clientX; startScroll = pane.scrollLeft;
      pane.classList.add('is-panning');
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 4) moved = true;
      if (moved) pane.scrollLeft = startScroll - dx;
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      pane.classList.remove('is-panning');
      if (moved) {
        // Suppress accidental click right after dragging on PC
        const blockClick = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        pane.addEventListener('click', blockClick, { capture: true, once: true });
        setTimeout(() => pane.removeEventListener('click', blockClick, { capture: true }), 50);
      }
    });
    pane.addEventListener('wheel', (e) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const delta = Math.abs(e.deltaX) > 0 ? e.deltaX : e.deltaY;
        const stepDelta = isCall ? -delta : delta;
        setOcMirrorOffset(state.ocScrollOffset + stepDelta, false);
      }
    }, { passive: false });
  };
  attachDesktopPan(callPane, true);
  attachDesktopPan(putPane, false);
}

function setOcMirrorOffset(offsetPx, smooth = false) {
  const callPane = document.getElementById('oc-pane-call');
  const putPane = document.getElementById('oc-pane-put');
  const hdrCall = document.getElementById('oc-hdr-call');
  const hdrPut = document.getElementById('oc-hdr-put');
  if (!callPane || !putPane) return;
  const maxC = Math.max(0, callPane.scrollWidth - callPane.clientWidth);
  const maxP = Math.max(0, putPane.scrollWidth - putPane.clientWidth);
  const d = Math.max(0, Math.min(Math.max(maxC, maxP), offsetPx));
  state.ocScrollOffset = d;
  ocScrollSyncLock = true;
  const cLeft = Math.max(0, maxC - d);
  if (smooth) {
    callPane.scrollTo({ left: cLeft, behavior: 'smooth' });
    putPane.scrollTo({ left: d, behavior: 'smooth' });
    if (hdrCall) hdrCall.scrollTo({ left: cLeft, behavior: 'smooth' });
    if (hdrPut) hdrPut.scrollTo({ left: d, behavior: 'smooth' });
    setTimeout(() => { ocScrollSyncLock = false; }, 260);
  } else {
    callPane.scrollLeft = cLeft;
    putPane.scrollLeft = d;
    if (hdrCall) hdrCall.scrollLeft = cLeft;
    if (hdrPut) hdrPut.scrollLeft = d;
    requestAnimationFrame(() => { ocScrollSyncLock = false; });
  }
}

function jumpOcToSpotAndLtp(smooth = true) {
  setOcMirrorOffset(0, smooth);
  const vsc = document.getElementById('oc-vscroll');
  const anchor = document.getElementById('oc-spot-divider-anchor');
  if (vsc && anchor) {
    const topPos = Math.max(0, anchor.offsetTop - Math.round(vsc.clientHeight / 2) + 17);
    if (smooth) vsc.scrollTo({ top: topPos, behavior: 'smooth' });
    else vsc.scrollTop = topPos;
  }
}

function patchOptionChainCellsFromUpdates(symbol, chain, updates = []) {
  if (!updates.length) return;
  const inst = getInstrumentBySymbol(symbol) || getInstrumentBySymbol('NIFTY');
  const cust = uiPrefs.ocCustomise;
  const liveColIds = ['ltp', 'ltpChg', 'ltpChgPct', 'bid', 'ask', 'volume', 'intrinsic', 'timeValue', 'breakeven', 'breakevenPct'];
  const activeLiveCols = cust.columns.filter((c) => liveColIds.includes(c));

  for (const u of updates) {
    for (const colId of activeLiveCols) {
      const cells = document.querySelectorAll(`[data-oc-cell="${u.optType}_${u.strike}_${colId}"]`);
      for (const cell of cells) {
        const f = formatOcCell(colId, u.leg, inst.lotSize, cust);
        const mainEl = cell.querySelector('.oc-cell-main');
        const subEl = cell.querySelector('.oc-cell-sub');
        if (mainEl) { mainEl.textContent = f.main; mainEl.className = `oc-cell-main ${f.mainCls}`; }
        if (subEl && f.sub) { subEl.textContent = f.sub; subEl.className = `oc-cell-sub ${f.subCls}`; }
        if (colId === 'ltp' && u.tickDir) {
          const cls = u.tickDir === 'up' ? 'oc-tick-up' : 'oc-tick-dn';
          cell.classList.remove('oc-tick-up', 'oc-tick-dn');
          requestAnimationFrame(() => cell.classList.add(cls));
        }
      }
    }
  }
  if (state.ocShowSR) renderOptionChainSRPanel(symbol, chain);
}

async function pollLiveOptionChainLtpBatch(symbol) {
  const chain = state.optionChainsBySymbol.get(symbol);
  if (!chain || chain.feedTier !== 'UPSTOX_LIVE' || !state.workerUrl || state.ocLtpBatchInFlight) return;
  const keys = [];
  for (const r of chain.rows || []) {
    if (r.ce?.symbolToken) keys.push(r.ce.symbolToken);
    if (r.pe?.symbolToken) keys.push(r.pe.symbolToken);
  }
  if (!keys.length) return;

  state.ocLtpBatchInFlight = true;
  state.ocLastLtpBatchAt = Date.now();
  try {
    const cleanUrl = state.workerUrl.replace(/\/+$/, '');
    const res = await fetch(`${cleanUrl}/api/upstox/quotes?keys=${encodeURIComponent(keys.slice(0, 96).join(','))}`);
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    if (data.ok && data.quotes) {
      const liveSpot = state.marketQuotes.get(symbol)?.ltp ?? chain.spot;
      const updates = applyLiveOptionQuotesToChain(chain, data.quotes, liveSpot);
      if (updates.length) patchOptionChainCellsFromUpdates(symbol, chain, updates);
    }
  } catch (_) {}
  finally { state.ocLtpBatchInFlight = false; }
}

function patchOptionChainLiveTicks(symbol, newSpot) {
  const chain = state.optionChainsBySymbol.get(symbol);
  if (!chain || !Number.isFinite(newSpot)) return;

  // For real broker Option Chains (LIVE UPSTOX / LIVE NSE), NEVER overwrite real option LTPs synthetically!
  // Instead, keep Spot updated and poll real Upstox V3 Batch LTPs during active market hours.
  if (chain.isLiveBrokerData) {
    if (Math.abs((Number(chain.spot) || 0) - newSpot) >= 0.25) {
      chain.spot = newSpot;
      if (state.ocShowSR) renderOptionChainSRPanel(symbol, chain);
    }
    if (chain.feedTier === 'UPSTOX_LIVE' && getIndianMarketStatus().isOpen && (Date.now() - (state.ocLastLtpBatchAt || 0)) >= 2500) {
      pollLiveOptionChainLtpBatch(symbol);
    }
    return;
  }

  // Demo Mode / MODEL EST fallback only: smooth synthetic Delta-Gamma repricing
  const updates = repriceChainInPlace(chain, newSpot);
  if (updates.length) patchOptionChainCellsFromUpdates(symbol, chain, updates);
}

function populateOptionExpirySelect(symbol) {
  const sel = document.getElementById('oc-expiry');
  if (!sel) return;
  const liveExps = state.liveExpiriesBySymbol.get(symbol);
  const exps = (Array.isArray(liveExps) && liveExps.length)
    ? liveExps.map((e) => {
        const d = new Date(`${e.isoDate}T00:00:00Z`);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return { expiryCode: e.expiryCode, displayLabel: `${String(d.getUTCDate()).padStart(2, '0')} ${months[d.getUTCMonth()]} (Live)` };
      })
    : getUpcomingExpiries(symbol, 5);
  const current = state.optionChainExpiry;
  sel.innerHTML = exps.map((e, idx) => `<option value="${e.expiryCode}" ${(current === e.expiryCode || (!current && idx === 0)) ? 'selected' : ''}>${e.displayLabel}</option>`).join('');
  if (!exps.some((e) => e.expiryCode === state.optionChainExpiry)) {
    state.optionChainExpiry = exps[0]?.expiryCode || '';
  }
}

async function ensureLiveExpiriesForSymbol(symbol) {
  if (isDemoActive() || !state.workerUrl || state.conn.upstox.state !== 'connected') return;
  if (state.liveExpiriesBySymbol.has(symbol)) return;
  try {
    const exps = await fetchUpstoxExpiries(state.workerUrl, symbol, state.workerApiKey);
    if (Array.isArray(exps) && exps.length) {
      state.liveExpiriesBySymbol.set(symbol, exps);
      populateOptionExpirySelect(symbol);
    }
  } catch (_) {}
}

async function fetchOptionChainForUI(forceRefresh = true) {
  const sym = document.getElementById('oc-symbol')?.value || state.optionChainSymbol || 'NIFTY';
  state.optionChainSymbol = sym;
  await ensureLiveExpiriesForSymbol(sym);
  populateOptionExpirySelect(sym);
  const exp = document.getElementById('oc-expiry')?.value || state.optionChainExpiry;
  state.optionChainExpiry = exp;

  const btn = document.getElementById('btn-oc-refresh');
  if (btn) btn.disabled = true;
  try {
    if (!isDemoActive() && !state.marketQuotes.has(sym)) {
      await runLiveQuoteTick(true);
    }
    await getOrFetchOptionChain(sym, { forceRefresh, expiryOverride: exp });
    renderOptionChainPage({ centerOnSpot: true });
  } catch (err) {
    alert(`Option Chain Error: ${err.message}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderOcBasketBar() {
  const bar = document.getElementById('oc-basket-bar');
  const sum = document.getElementById('oc-basket-summary');
  const cnt = document.getElementById('oc-basket-count');
  if (cnt) cnt.textContent = String(state.ocBasketLegs.length);
  if (!bar || !sum) return;

  if (!state.ocBasketLegs.length) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const totPrem = state.ocBasketLegs.reduce((s, x) => s + (Number(x.leg.ltp) || 0), 0);
  const netDelta = state.ocBasketLegs.reduce((s, x) => s + (Number(x.leg.delta) || 0), 0);
  const netTheta = state.ocBasketLegs.reduce((s, x) => s + (Number(x.leg.theta) || 0), 0);
  sum.innerHTML = `${state.ocBasketLegs.length} Leg(s) · Prem ₹${totPrem.toFixed(2)} · Net Δ ${netDelta.toFixed(2)} · Θ ${netTheta.toFixed(1)}`;
}

function toggleBasketLeg(chain, inst, leg) {
  const key = `${chain.symbol}_${leg.strike}_${leg.optionType}`;
  const idx = state.ocBasketLegs.findIndex((x) => x.key === key);
  if (idx >= 0) {
    state.ocBasketLegs.splice(idx, 1);
  } else {
    state.ocBasketLegs.push({ key, chain, inst, leg });
  }
  renderOcBasketBar();
  renderOptionChainPage({ centerOnSpot: false });
}

function openOcScalperModal() {
  const chain = state.optionChainsBySymbol.get(state.optionChainSymbol);
  const inst = getInstrumentBySymbol(state.optionChainSymbol);
  const g = uiPrefs.greeksCfg || DEFAULT_GREEKS_ENTRY_CONFIG;
  const pickCE = chain ? selectStrikeByGreeks(chain, 'LONG', g) : null;
  const pickPE = chain ? selectStrikeByGreeks(chain, 'SHORT', g) : null;

  openModal(`Scalper & Greeks Entry Rules — ${state.optionChainSymbol}`, `
    <div class="grid-2">
      <div>
        <label class="field-lbl">Target Entry Delta (0.25–0.80)</label>
        <input id="oc-mod-delta" type="number" step="0.05" min="0.25" max="0.80" value="${g.targetDelta}" class="inp num" />
      </div>
      <div>
        <label class="field-lbl">Max IV % Cap</label>
        <input id="oc-mod-maxiv" type="number" min="15" max="150" value="${g.maxIV}" class="inp num" />
      </div>
    </div>
    <div class="panel" style="background:var(--bg-subtle);font-size:12px;">
      <strong>1-Tap Greeks Scalp Tickets (Spot SL/TP → Option Strike):</strong>
      <div class="grid-2" style="margin-top:8px;">
        <button id="btn-oc-scalp-ce" class="btn btn-bull" ${pickCE?.ok ? '' : 'disabled'}>
          BUY ${pickCE?.ok ? `${pickCE.strike} CE (₹${pickCE.leg.ltp} · Δ${pickCE.leg.delta})` : 'CE N/A'}
        </button>
        <button id="btn-oc-scalp-pe" class="btn btn-bear" ${pickPE?.ok ? '' : 'disabled'}>
          BUY ${pickPE?.ok ? `${pickPE.strike} PE (₹${pickPE.leg.ltp} · Δ${pickPE.leg.delta})` : 'PE N/A'}
        </button>
      </div>
    </div>
  `, `
    <button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Close</button>
    <button class="btn btn-sm" id="btn-oc-mod-save-greeks">Save Greeks Rules</button>
  `);

  document.getElementById('btn-oc-mod-save-greeks').onclick = () => {
    const td = Math.max(0.25, Math.min(0.80, Number(document.getElementById('oc-mod-delta').value) || 0.55));
    const miv = Math.max(15, Math.min(150, Number(document.getElementById('oc-mod-maxiv').value) || 45));
    uiPrefs.greeksCfg = { ...g, targetDelta: td, maxIV: miv };
    saveUIPrefs();
    closeModal('modal-generic');
    renderOptionChainPage({ centerOnSpot: false });
    showToast({ type: 'NEW_SIGNAL', title: 'Greeks Entry Rules Saved', body: `Target Delta ${td.toFixed(2)} · Max IV ${miv}%` });
  };
  document.getElementById('btn-oc-scalp-ce').onclick = () => {
    if (!pickCE?.ok || !inst) return;
    closeModal('modal-generic');
    openBrokerOptionOrderTicket({ inst, leg: pickCE.leg, chain, direction: 'LONG' });
  };
  document.getElementById('btn-oc-scalp-pe').onclick = () => {
    if (!pickPE?.ok || !inst) return;
    closeModal('modal-generic');
    openBrokerOptionOrderTicket({ inst, leg: pickPE.leg, chain, direction: 'SHORT' });
  };
}

function openOcStrategyBasketModal(initialPreset = 'BULL_PUT_CREDIT') {
  const sym = state.optionChainSymbol || 'NIFTY';
  const inst = getInstrumentBySymbol(sym) || getInstrumentBySymbol('NIFTY');
  const chain = state.optionChainsBySymbol.get(sym);
  let activePreset = initialPreset;
  let currentPlan = chain ? buildSpreadFromChain({ chain, instrument: inst, presetType: activePreset, spreadCfg: uiPrefs.spreadCfg, cleanLevels: state.cleanLevels }) : null;

  openModal(
    `Spread Builder & Expiry Payoff — ${sym} (${state.workspaceMode})`,
    `
      <div class="spread-preset-grid" id="oc-sp-preset-grid">
        ${SPREAD_PRESETS.map((p) => `<button class="spread-preset-btn ${p.id === activePreset ? 'active' : ''}" data-sp-preset="${p.id}">${p.name}</button>`).join('')}
      </div>
      <div id="oc-sp-preview-area"></div>
      <div style="margin-top:8px;">
        <canvas id="oc-sp-payoff-canvas" style="width:100%;height:170px;display:block;border:1px solid var(--border-subtle);border-radius:8px;"></canvas>
      </div>
      ${state.ocBasketLegs.length ? `
        <div class="panel" style="margin-top:8px;background:var(--bg-subtle);font-size:11.5px;">
          <div class="row"><strong>Custom Basket Legs (${state.ocBasketLegs.length})</strong><button class="btn btn-sm btn-bull" id="btn-mod-bsk-exec">Execute Custom Basket</button></div>
        </div>` : ''}
    `,
    `
      <button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Close</button>
      <button class="btn btn-sm btn-bull" id="btn-oc-sp-execute">Execute Spread (Buy-First → Sell-Second)</button>
    `
  );

  const renderSpreadPreview = () => {
    const box = document.getElementById('oc-sp-preview-area');
    const execBtn = document.getElementById('btn-oc-sp-execute');
    if (!box) return;
    if (!chain) { box.innerHTML = '<div class="muted">Fetch the Option Chain first to construct spreads.</div>'; if (execBtn) execBtn.disabled = true; return; }
    currentPlan = buildSpreadFromChain({ chain, instrument: inst, presetType: activePreset, spreadCfg: uiPrefs.spreadCfg, cleanLevels: state.cleanLevels });
    if (!currentPlan.ok) { box.innerHTML = `<div class="bear" style="font-size:12px;">${escapeHtml(currentPlan.reason)}</div>`; if (execBtn) execBtn.disabled = true; return; }
    if (execBtn) execBtn.disabled = false;

    const p = currentPlan;
    const legsRows = p.legs.map((l) => `
      <tr>
        <td><span class="badge ${l.side === 'BUY' ? 'b-bull' : 'b-bear'}">${l.side} (#${l.legIndex})</span></td>
        <td class="num"><strong>${l.tradingSymbol}</strong></td>
        <td class="num">₹${l.entryPrice.toFixed(2)}</td>
        <td class="num">${l.delta.toFixed(2)}</td>
        <td class="num bear">${l.theta.toFixed(1)}</td>
        <td class="muted" style="font-size:10.5px;">${l.role}</td>
      </tr>`).join('');

    box.innerHTML = `
      <div class="row" style="margin-bottom:6px;font-size:12px;">
        <strong>${p.displaySymbol}</strong>
        <span class="badge b-spread">${p.isCredit ? `Net Credit +₹${Math.abs(p.netCashPerUnit)}` : `Net Debit -₹${Math.abs(p.netCashPerUnit)}`}</span>
      </div>
      <div class="grid-4" style="font-size:11.5px;margin-bottom:8px;background:var(--bg-subtle);padding:8px;border-radius:8px;">
        <div><span class="muted">Max Profit / Lot</span><div class="num bull" style="font-weight:800;">+₹${Math.round(p.maxProfitPerLot).toLocaleString('en-IN')}</div></div>
        <div><span class="muted">Max Loss / Lot</span><div class="num bear" style="font-weight:800;">-₹${Math.round(p.maxLossPerLot).toLocaleString('en-IN')}</div></div>
        <div><span class="muted">Est. Hedged Margin</span><div class="num" style="font-weight:800;">₹${Math.round(p.estHedgedMarginPerLot).toLocaleString('en-IN')} <span class="bull">(${p.returnOnMarginPct}%)</span></div></div>
        <div><span class="muted">Net Δ / Daily Θ</span><div class="num" style="font-weight:700;">Δ${p.netGreeks.delta.toFixed(2)} · <span class="${p.netGreeks.thetaPerDayINR >= 0 ? 'bull' : 'bear'}">${p.netGreeks.thetaPerDayINR >= 0 ? '+' : ''}₹${Math.round(p.netGreeks.thetaPerDayINR)}/d</span></div></div>
      </div>
      <div class="muted" style="font-size:11px;margin-bottom:6px;">
        Breakeven(s): <strong class="num">${p.breakevens.length ? p.breakevens.join(' / ') : '--'}</strong> ·
        R:R <strong class="num">1:${p.riskReward}</strong> ·
        Execution Order: <strong>BUY Hedge First → SELL Short Second</strong>
        ${p.expiryDayMarginNote ? `<div class="warn" style="margin-top:3px;">⚠ ${escapeHtml(p.expiryDayMarginNote)}</div>` : ''}
      </div>
      <div class="table-wrap"><table><thead><tr><th>Seq / Side</th><th>Contract</th><th>LTP</th><th>Δ</th><th>Θ</th><th>Role</th></tr></thead><tbody>${legsRows}</tbody></table></div>
    `;
    renderSpreadPayoffCanvas(document.getElementById('oc-sp-payoff-canvas'), p, chain.spot);
  };

  document.querySelectorAll('[data-sp-preset]').forEach((btn) => {
    btn.onclick = () => {
      activePreset = btn.dataset.spPreset;
      document.querySelectorAll('[data-sp-preset]').forEach((x) => x.classList.toggle('active', x.dataset.spPreset === activePreset));
      renderSpreadPreview();
    };
  });
  document.getElementById('btn-mod-bsk-exec')?.addEventListener('click', async () => { closeModal('modal-generic'); await executeOcBasketLegs(); });
  document.getElementById('btn-oc-sp-execute').onclick = async () => {
    if (!currentPlan?.ok) return;
    if (isLiveActive()) {
      if (!chain.isLiveBrokerData) { alert('LIVE spread execution blocked: add your Upstox Free API token in Settings -> 2. Upstox Free API first for verified live option chain quotes.'); return; }
      if (!confirm(`Confirm LIVE Sahi Spread (Buy-First -> Sell-Second):\n${currentPlan.displaySymbol}\nEst. Hedged Margin: ₹${currentPlan.estHedgedMarginPerLot}?`)) return;
    }
    const res = await activeExec().executeSpreadPlan(currentPlan, inst, { isManual: true, forceReplace: false, allowMultiple: true, reason: `Manual Spread Builder (${currentPlan.name})` });
    if (res.ok) { closeModal('modal-generic'); showToast({ type: 'ENTRY', title: `Spread Filled [${state.workspaceMode}]`, body: `${currentPlan.displaySymbol} (Buy-First Hedge Protected)` }); renderAll(); }
    else alert(`Spread Rejected: ${res.reason}`);
  };
  renderSpreadPreview();
}

async function executeOcBasketLegs() {
  if (!state.ocBasketLegs.length) return;
  if (!confirm(`Execute all ${state.ocBasketLegs.length} option leg(s) in ${state.workspaceMode} mode?`)) return;
  const ex = activeExec();
  let okCount = 0;
  for (const item of [...state.ocBasketLegs]) {
    const dir = item.leg.optionType === 'PE' ? 'SHORT' : 'LONG';
    const spot = Number(item.chain.spot || item.leg.strike);
    const atr = Math.max(20, Number((spot * 0.0028).toFixed(2)));
    const proj = projectOptionLevelsFromSpot({
      spotEntry: spot,
      spotSL: dir === 'LONG' ? spot - atr : spot + atr,
      spotT1: dir === 'LONG' ? spot + atr : spot - atr,
      spotT2: dir === 'LONG' ? spot + atr * 2 : spot - atr * 2,
      spotT3: dir === 'LONG' ? spot + atr * 3 : spot - atr * 3,
      optionLeg: item.leg,
      lotSize: item.inst.lotSize
    });
    if (!proj) continue;
    const sig = {
      id: `BASKET_${Date.now()}_${item.leg.strike}_${item.leg.optionType}`,
      strategyId: 'OPTION_CHAIN_BASKET',
      instrument: item.inst.symbol,
      category: 'INDEX',
      direction: dir,
      optionBias: item.leg.optionType,
      tier: 'MANUAL',
      setup: 'BASKET',
      timestamp: Date.now(),
      confirmed: true,
      entry: proj.spotTracking.spotEntry,
      sl: proj.spotTracking.initialSpotSL,
      t1: proj.spotTracking.spotTargets.t1,
      t2: proj.spotTracking.spotTargets.t2,
      t3: proj.spotTracking.spotTargets.t3,
      refStrike: item.leg.strike
    };
    const res = await ex.processConfirmedSignal(sig, item.inst, { ...proj, expiry: item.chain.expiry }, Date.now(), { isManual: true, allowMultiple: true });
    if (res.ok) {
      okCount++;
      if (res.trade) { res.trade.underlyingEntryRef = spot; res.trade.lastMarkedPrice = res.trade.originalEntry; }
    }
  }
  activeTM().persist();
  ex.saveConfig();
  state.ocBasketLegs = [];
  renderOcBasketBar();
  showToast({ type: 'ENTRY', title: 'Basket Executed', body: `Filled ${okCount} option leg(s) in ${state.workspaceMode} mode.` });
  renderAll();
}

function renderOcCustomiseDrawer() {
  const body = document.getElementById('oc-customise-body');
  if (!body) return;
  const c = uiPrefs.ocCustomise;
  const allGreeksOn = GREEK_COLUMN_IDS.every((id) => c.columns.includes(id));

  const viewToggles = [
    { key: 'showOiBars',        label: 'Show OI bars' },
    { key: 'showOpenPositions', label: 'Show open positions when available' },
    { key: 'showPctChange',     label: 'Show % change' },
    { key: 'showInLots',        label: 'Show values in lots' },
    { key: 'showOiSupportRes',  label: 'Show OI Support/Resistance' },
    { key: 'showMaxPain',       label: 'Show Max Pain' },
    { key: 'highlightItm',      label: 'Highlight ITM options' },
    { key: 'showAnalytics',     label: 'Show Options analytics' }
  ];

  const selectedHtml = c.columns.map((id, idx) => {
    const def = getOcColDef(id);
    return `
      <div class="oc-col-item">
        <div class="oc-col-left">
          <button class="oc-col-circle-btn oc-col-rm" data-oc-rm-col="${id}" title="Remove column">−</button>
          <span>${escapeHtml(def.label)}</span>
        </div>
        <div class="oc-col-move">
          <button data-oc-mv-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move up">↑</button>
          <button data-oc-mv-dn="${idx}" ${idx === c.columns.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
        </div>
      </div>`;
  }).join('');

  const categories = ['Price volume data', 'Greeks', 'OI Buildups', 'Other metrics'];
  const moreHtml = categories.map((cat) => {
    const avail = OC_COLUMN_DEFS.filter((def) => def.cat === cat && !c.columns.includes(def.id));
    if (!avail.length) return '';
    return `
      <div style="margin-top:8px;">
        <div class="oc-drawer-sec-title">${cat}</div>
        ${avail.map((def) => `
          <div class="oc-col-item">
            <div class="oc-col-left">
              <button class="oc-col-circle-btn oc-col-add" data-oc-add-col="${def.id}" title="Add column">+</button>
              <span>${escapeHtml(def.label)}</span>
            </div>
          </div>`).join('')}
      </div>`;
  }).join('');

  body.innerHTML = `
    <div>
      <div class="oc-drawer-sec-title">View</div>
      ${viewToggles.map((t) => `
        <div class="oc-drawer-row">
          <span>${t.label}</span>
          <label class="pill-switch">
            <input type="checkbox" data-oc-view-key="${t.key}" ${c[t.key] ? 'checked' : ''} />
            <span class="pill-slider"></span>
          </label>
        </div>`).join('')}
      <div class="oc-drawer-row">
        <span>Options</span>
        <div class="oc-seg-group">
          <button class="oc-seg-btn ${c.sideMode === 'CALL' ? 'active' : ''}" data-oc-side="CALL">Call</button>
          <button class="oc-seg-btn ${c.sideMode === 'PUT' ? 'active' : ''}" data-oc-side="PUT">Put</button>
          <button class="oc-seg-btn ${c.sideMode === 'BOTH' ? 'active' : ''}" data-oc-side="BOTH">Both</button>
        </div>
      </div>
    </div>

    <div>
      <div class="oc-drawer-sec-title">Selected columns</div>
      <div class="oc-drawer-row">
        <span>Show all Greeks</span>
        <label class="pill-switch">
          <input type="checkbox" id="chk-oc-all-greeks" ${allGreeksOn ? 'checked' : ''} />
          <span class="pill-slider"></span>
        </label>
      </div>
      ${selectedHtml}
    </div>

    <div>
      <div class="oc-drawer-sec-title" style="font-size:13px;color:var(--text-primary);font-weight:800;">More columns</div>
      ${moreHtml || '<div class="muted" style="font-size:12px;">All available columns are currently selected.</div>'}
    </div>
  `;

  body.querySelectorAll('[data-oc-view-key]').forEach((inp) => {
    inp.onchange = () => {
      uiPrefs.ocCustomise[inp.dataset.ocViewKey] = inp.checked;
      saveUIPrefs();
      renderOptionChainPage({ centerOnSpot: false });
    };
  });
  body.querySelectorAll('[data-oc-side]').forEach((b) => {
    b.onclick = () => {
      uiPrefs.ocCustomise.sideMode = b.dataset.ocSide;
      saveUIPrefs();
      renderOcCustomiseDrawer();
      renderOptionChainPage({ centerOnSpot: false });
    };
  });
  document.getElementById('chk-oc-all-greeks')?.addEventListener('change', (e) => {
    if (e.target.checked) {
      const merged = [...uiPrefs.ocCustomise.columns];
      GREEK_COLUMN_IDS.forEach((id) => { if (!merged.includes(id)) merged.push(id); });
      uiPrefs.ocCustomise.columns = merged;
    } else {
      const filtered = uiPrefs.ocCustomise.columns.filter((id) => !GREEK_COLUMN_IDS.includes(id));
      uiPrefs.ocCustomise.columns = filtered.length ? filtered : ['ltp', 'oi'];
    }
    saveUIPrefs();
    renderOcCustomiseDrawer();
    renderOptionChainPage({ centerOnSpot: false });
  });
  body.querySelectorAll('[data-oc-rm-col]').forEach((b) => {
    b.onclick = () => {
      if (uiPrefs.ocCustomise.columns.length <= 1) { alert('Keep at least 1 column selected.'); return; }
      uiPrefs.ocCustomise.columns = uiPrefs.ocCustomise.columns.filter((x) => x !== b.dataset.ocRmCol);
      saveUIPrefs();
      renderOcCustomiseDrawer();
      renderOptionChainPage({ centerOnSpot: false });
    };
  });
  body.querySelectorAll('[data-oc-add-col]').forEach((b) => {
    b.onclick = () => {
      if (!uiPrefs.ocCustomise.columns.includes(b.dataset.ocAddCol)) {
        uiPrefs.ocCustomise.columns.push(b.dataset.ocAddCol);
        saveUIPrefs();
        renderOcCustomiseDrawer();
        renderOptionChainPage({ centerOnSpot: false });
      }
    };
  });
  body.querySelectorAll('[data-oc-mv-up]').forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.ocMvUp);
      if (i <= 0) return;
      const arr = uiPrefs.ocCustomise.columns;
      [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
      saveUIPrefs();
      renderOcCustomiseDrawer();
      renderOptionChainPage({ centerOnSpot: false });
    };
  });
  body.querySelectorAll('[data-oc-mv-dn]').forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.ocMvDn);
      const arr = uiPrefs.ocCustomise.columns;
      if (i >= arr.length - 1) return;
      [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
      saveUIPrefs();
      renderOcCustomiseDrawer();
      renderOptionChainPage({ centerOnSpot: false });
    };
  });
}


function getSpotCleanLevelsForSymbol(symbol) {
  if (isDemoActive() && symbol === demoEngine.symbol && demoEngine.cleanLevels?.levels?.length) {
    return { levels: demoEngine.cleanLevels.levels, ohlcDate: demoEngine.ohlcDate || 'Demo', dailyATR: demoEngine.dailyATR || null };
  }
  const snap = state.scannerRows.get(symbol);
  if (snap?.cleanLevels?.levels?.length) {
    return { levels: snap.cleanLevels.levels, ohlcDate: snap.ohlcDate || '', dailyATR: snap.dailyATR || null };
  }
  if (symbol === state.activeSymbol && state.cleanLevels?.levels?.length) {
    return { levels: state.cleanLevels.levels, ohlcDate: state.ohlcDate || '', dailyATR: state.dailyATR || null };
  }
  const cached = state.spotLevelsCacheBySymbol.get(symbol);
  if (cached?.levels?.length) return cached;
  return null;
}

const _spotLevelsFetchInFlight = new Set();
async function ensureSpotCleanLevelsForSymbol(symbol) {
  if (isDemoActive() || getSpotCleanLevelsForSymbol(symbol) || _spotLevelsFetchInFlight.has(symbol)) return;
  const inst = getInstrumentBySymbol(symbol);
  if (!inst || (!inst.upstoxKey && !inst.yahoo)) return;
  _spotLevelsFetchInFlight.add(symbol);
  try {
    // Ultra-lightweight 1D-only fetch (single small request, zero 5m/60m/Futures overhead!)
    let dailyBars = null;
    if (state.conn.upstox.state === 'connected' && inst.upstoxKey && state.workerUrl) {
      const u1d = await fetchUpstoxOHLC(state.workerUrl, inst, '1d', state.workerApiKey, 45).catch(() => null);
      if (u1d?.bars?.length >= 2) dailyBars = u1d.bars;
    }
    if (!dailyBars && inst.yahoo && state.workerUrl) {
      const y1d = await fetchWorkerOHLC(state.workerUrl, inst.yahoo, '1d', '3mo').catch(() => null);
      if (y1d?.bars?.length >= 2) dailyBars = y1d.bars;
    }
    if (dailyBars?.length >= 2) {
      const completed = selectCompletedDailyBar(dailyBars);
      if (completed?.prevBar) {
        const cmp = state.marketQuotes.get(symbol)?.ltp ?? completed.prevBar.close;
        const dailyATR = computeDailyATR14(dailyBars, cmp);
        const cl = computeCleanLevels(completed.prevBar, completed.todayOpen, { levelDecimals: inst.levelDecimals ?? 0 });
        if (cl?.levels?.length) {
          state.spotLevelsCacheBySymbol.set(symbol, { levels: cl.levels, ohlcDate: completed.ohlcDate || '', dailyATR });
          if (state.activePage === 'options' && state.optionChainSymbol === symbol) {
            renderOptionChainPage({ centerOnSpot: false, preserveVScroll: true });
          }
        }
      }
    }
  } catch (_) {}
  finally { _spotLevelsFetchInFlight.delete(symbol); }
}

function renderOptionChainSRPanel(symbol, chain) {
  const panel = document.getElementById('oc-sr-panel');
  const grid = document.getElementById('oc-sr-grid');
  const metaEl = document.getElementById('oc-sr-meta');
  const togBtn = document.getElementById('btn-oc-sr-toggle');
  if (togBtn) togBtn.classList.toggle('active', Boolean(state.ocShowSR));
  if (!panel || !grid) return;
  panel.classList.toggle('hidden', !state.ocShowSR);
  if (!state.ocShowSR) return;

  if (!chain || !Array.isArray(chain.rows) || !chain.rows.length) {
    if (metaEl) metaEl.textContent = 'Load Option Chain';
    grid.innerHTML = '<div class="muted" style="font-size:11.5px;grid-column:1/-1;">Load Option Chain to calculate accurate Option S/R levels.</div>';
    return;
  }

  const spotCL = getSpotCleanLevelsForSymbol(symbol);
  if (!spotCL?.levels?.length) {
    if (metaEl) metaEl.textContent = `Fetching ${symbol} 1D Spot S/R…`;
    grid.innerHTML = `<div class="muted" style="font-size:11.5px;grid-column:1/-1;">Loading lightweight 1D Spot S/R levels for <strong>${symbol}</strong>…</div>`;
    ensureSpotCleanLevelsForSymbol(symbol);
    return;
  }

  const inst = getInstrumentBySymbol(symbol) || getInstrumentBySymbol('NIFTY');
  const refSpot = Number(chain.spot || state.marketQuotes.get(symbol)?.ltp || 0);
  const atmIv = Number(chain.analytics?.atmIV) || 14.5;

  // Pick default Target-Delta CE & PE strikes (or user-selected strikes from the dropdowns)
  const defCe = selectStrikeByGreeks(chain, 'LONG', uiPrefs.greeksCfg)?.leg || chain.rows.find((r) => r.strike === chain.atmStrike)?.ce || chain.rows[Math.floor(chain.rows.length / 2)]?.ce;
  const defPe = selectStrikeByGreeks(chain, 'SHORT', uiPrefs.greeksCfg)?.leg || chain.rows.find((r) => r.strike === chain.atmStrike)?.pe || chain.rows[Math.floor(chain.rows.length / 2)]?.pe;

  const ceRow = chain.rows.find((r) => r.strike === state.ocSrCeStrike) || chain.rows.find((r) => r.strike === defCe?.strike);
  const peRow = chain.rows.find((r) => r.strike === state.ocSrPeStrike) || chain.rows.find((r) => r.strike === defPe?.strike);
  const ceLeg = ceRow?.ce || defCe;
  const peLeg = peRow?.pe || defPe;

  const ceSR = computeOptionSRFromSpotLevels({
    spotLevels: spotCL.levels, optionLeg: ceLeg, spot: refSpot, dteDays: chain.dteDays, thetaShiftMins: state.ocSrThetaMins, fallbackIvPct: atmIv
  });
  const peSR = computeOptionSRFromSpotLevels({
    spotLevels: spotCL.levels, optionLeg: peLeg, spot: refSpot, dteDays: chain.dteDays, thetaShiftMins: state.ocSrThetaMins, fallbackIvPct: atmIv
  });
  state.ocSrLastPair = { ce: ceSR, pe: peSR };

  if (metaEl) {
    metaEl.textContent = `${symbol} Spot ${refSpot.toFixed(1)} · ${spotCL.ohlcDate || 'Locked'} · BS Anchored (${state.ocSrThetaMins ? '+' + state.ocSrThetaMins + 'm Θ' : 'Instant'})`;
    metaEl.className = `badge ${chain.isLiveBrokerData ? 'b-bull' : 'b-accent'}`;
  }

  document.querySelectorAll('[data-oc-sr-theta]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.ocSrTheta) === Number(state.ocSrThetaMins || 0));
  });

  const strikeOpts = (curStrike) => chain.rows.map((r) => `<option value="${r.strike}" ${r.strike === curStrike ? 'selected' : ''}>${r.strike.toLocaleString('en-IN')}</option>`).join('');

  const renderCard = (sr, sideKey, legObj) => {
    if (!sr) return `<div class="oc-sr-card muted" style="font-size:11.5px;">${sideKey} option data unavailable.</div>`;
    const isCE = sideKey === 'CE';
    const sideTag = isCE ? 'CE' : 'PE';

    const rowHtml = (lv) => `
      <div class="oc-sr-row ${lv.isResistance ? 'is-res' : 'is-sup'} num">
        <div>
          <strong class="${lv.isResistance ? 'bear' : 'bull'}">${lv.optRole}</strong>
          <span class="muted" style="font-size:10px;margin-left:4px;">← Spot ${lv.spotId} (${lv.spotPrice})</span>
        </div>
        <div style="text-align:right;">
          <strong>₹${lv.optPrice.toFixed(1)}</strong>
          <span class="muted" style="font-size:10px;margin-left:3px;">(${lv.optLow.toFixed(0)}–${lv.optHigh.toFixed(0)})</span>
          <span class="${lv.diffRs >= 0 ? 'bull' : 'bear'}" style="font-size:10px;font-weight:700;margin-left:4px;">${lv.diffRs >= 0 ? '+' : ''}${lv.diffRs.toFixed(1)} (${lv.diffPct >= 0 ? '+' : ''}${lv.diffPct}%)</span>
        </div>
      </div>`;

    const resRows = sr.resistances.map(rowHtml).join('');
    const supRows = sr.supports.map(rowHtml).join('');

    return `
      <div class="oc-sr-card">
        <div class="oc-sr-card-top">
          <div class="flex" style="gap:6px;">
            <span class="badge ${isCE ? 'b-bull' : 'b-bear'}">${isCE ? 'CALL (CE)' : 'PUT (PE)'}</span>
            <select data-oc-sr-sel="${sideTag}" class="sel sel-sm num" style="padding:2px 6px;font-size:11.5px;font-weight:800;">${strikeOpts(sr.strike)}</select>
            <span class="muted num" style="font-size:10.5px;">Δ${sr.delta.toFixed(2)} · IV ${sr.iv}% · Θ${sr.theta.toFixed(1)}</span>
          </div>
          <button data-oc-sr-trade="${sideTag}" class="btn btn-sm ${isCE ? 'btn-bull' : 'btn-bear'}" style="padding:3px 8px;font-size:10.5px;">Trade ${sideKey}</button>
        </div>
        ${resRows}
        <div class="oc-sr-ltp-bar num">
          <span>▶ LIVE ${sr.strike} ${sideKey} LTP</span>
          <span>₹${sr.liveLtp.toFixed(2)}</span>
        </div>
        ${supRows}
      </div>`;
  };

  grid.innerHTML = renderCard(ceSR, 'CE', ceLeg) + renderCard(peSR, 'PE', peLeg);

  grid.querySelector('[data-oc-sr-sel="CE"]')?.addEventListener('change', (e) => {
    state.ocSrCeStrike = Number(e.target.value) || null;
    renderOptionChainSRPanel(symbol, chain);
  });
  grid.querySelector('[data-oc-sr-sel="PE"]')?.addEventListener('change', (e) => {
    state.ocSrPeStrike = Number(e.target.value) || null;
    renderOptionChainSRPanel(symbol, chain);
  });

  const openTradeFromSR = (sr, legObj, isCE) => {
    if (!sr || !legObj) return;
    // Build synthetic Spot signal anchored on nearest Clean Levels S1/R1/R2/R3!
    const spotSL = sr.nearestSupport ? sr.nearestSupport.spotPrice : (isCE ? refSpot - 45 : refSpot + 45);
    const spotT1 = sr.nearestResistance ? sr.nearestResistance.spotPrice : (isCE ? refSpot + 45 : refSpot - 45);
    const spotT2 = sr.secondResistance ? sr.secondResistance.spotPrice : (isCE ? spotT1 + 45 : spotT1 - 45);
    const spotT3 = sr.thirdResistance ? sr.thirdResistance.spotPrice : (isCE ? spotT2 + 45 : spotT2 - 45);
    openBrokerOptionOrderTicket({
      inst, leg: legObj, chain,
      direction: isCE ? 'LONG' : 'SHORT',
      initialSide: 'BUY',
      signal: { entry: refSpot, sl: spotSL, t1: spotT1, t2: spotT2, t3: spotT3, strategyId: 'OPTION_CHAIN_SR', setup: 'SPOT_SR_MAPPED' }
    });
  };
  grid.querySelector('[data-oc-sr-trade="CE"]')?.addEventListener('click', () => openTradeFromSR(ceSR, ceLeg, true));
  grid.querySelector('[data-oc-sr-trade="PE"]')?.addEventListener('click', () => openTradeFromSR(peSR, peLeg, false));
}

function renderOptionChainPage({ centerOnSpot = false, preserveVScroll = false } = {}) {
  const sym = state.optionChainSymbol || 'NIFTY';
  const inst = getInstrumentBySymbol(sym) || getInstrumentBySymbol('NIFTY');
  const cust = uiPrefs.ocCustomise;
  const vscEl = document.getElementById('oc-vscroll');
  const savedVScroll = preserveVScroll && vscEl ? vscEl.scrollTop : null;

  const symSel = document.getElementById('oc-symbol');
  if (symSel) symSel.value = sym;
  populateOptionExpirySelect(sym);

  const basketChk = document.getElementById('chk-oc-basket');
  if (basketChk) basketChk.checked = Boolean(state.ocBasketMode);

  const analyticsWrap = document.getElementById('oc-analytics-wrap');
  const analyticsBtn = document.getElementById('btn-oc-analytics-toggle');
  if (analyticsWrap) analyticsWrap.classList.toggle('hidden', !cust.showAnalytics);
  if (analyticsBtn) analyticsBtn.classList.toggle('active', Boolean(cust.showAnalytics));
  const spTogBtn = document.getElementById('btn-oc-spread-toggle');
  if (spTogBtn) { spTogBtn.textContent = `Auto-Spread: ${uiPrefs.spreadCfg?.spreadEnabled ? 'ON' : 'OFF'}`; spTogBtn.classList.toggle('active', Boolean(uiPrefs.spreadCfg?.spreadEnabled)); }

  const gridEl = document.getElementById('oc-panes-grid');
  const pinnedHdrEl = document.getElementById('oc-pinned-hdr');
  [gridEl, pinnedHdrEl].forEach((el) => {
    if (!el) return;
    el.classList.toggle('mode-call', cust.sideMode === 'CALL');
    el.classList.toggle('mode-put', cust.sideMode === 'PUT');
  });

  const chain = state.optionChainsBySymbol.get(sym);
  const mq = state.marketQuotes.get(sym);
  const liveSpot = mq?.ltp ?? chain?.spot ?? null;
  const chg = mq?.change ?? null;
  const chgPct = mq?.changePct ?? null;
  const chgCls = (chg ?? 0) >= 0 ? 'bull' : 'bear';
  const chgTxt = chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)} (${chgPct >= 0 ? '+' : ''}${chgPct}%)` : '';

  const spEl = document.getElementById('oc-hdr-spot');
  const chEl = document.getElementById('oc-hdr-chg');
  const exEl = document.getElementById('oc-hdr-exch');
  if (spEl) spEl.textContent = Number.isFinite(liveSpot) ? liveSpot.toFixed(2) : '--';
  if (chEl) { chEl.textContent = chgTxt || '--'; chEl.className = `num ${chg != null ? chgCls : 'muted'}`; }
  if (exEl) exEl.textContent = inst?.exchange || 'NSE';

  const badge = document.getElementById('oc-source-badge');
  const updEl = document.getElementById('oc-updated-meta');
  const callInner = document.getElementById('oc-call-inner');
  const strikeInner = document.getElementById('oc-strike-inner');
  const putInner = document.getElementById('oc-put-inner');
  const kpiBox = document.getElementById('oc-kpi-strip');
  const recoBox = document.getElementById('oc-greeks-reco');

  if (!chain) {
    if (badge) { badge.textContent = 'AWAITING'; badge.className = 'badge b-neutral'; }
    if (strikeInner) strikeInner.innerHTML = '<div class="oc-hdr-row oc-strike-hdr">Strike ⇄</div><div class="muted" style="padding:18px;font-size:11px;text-align:center;">Loading...</div>';
    if (callInner) callInner.innerHTML = '';
    if (putInner) putInner.innerHTML = '';
    return;
  }

  if (badge) {
    const expTag = chain.expiry ? ` · ${chain.expiry.slice(0, 5)}` : '';
    badge.textContent = chain.feedTier === 'NSE_LIVE' ? `LIVE NSE${expTag}` : (chain.isLiveBrokerData ? `LIVE UPSTOX${expTag}` : (isDemoActive() ? 'DEMO CHAIN' : `MODEL EST${expTag}`));
    badge.className = `badge ${chain.isLiveBrokerData ? 'b-bull' : 'b-warn'}`;
  }
  if (updEl) updEl.textContent = `${fmtISTTime(chain.fetchedAt)} IST`;

  document.querySelectorAll('[data-oc-idx]').forEach((b) => b.classList.toggle('active', b.dataset.ocIdx === sym));
  const rngSel = document.getElementById('oc-strike-range');
  if (rngSel) rngSel.value = String(state.ocStrikesEachSide || 10);

  const an = chain.analytics || {};
  const refSpot = Number.isFinite(liveSpot) ? liveSpot : chain.spot;
  const spotCLPack = getSpotCleanLevelsForSymbol(sym);
  if (!spotCLPack) ensureSpotCleanLevelsForSymbol(sym);
  const spotSrByStrike = spotCLPack?.levels?.length
    ? mapSpotSRToOptionChainStrikes(spotCLPack.levels, chain.rows, refSpot, inst?.strikeStep || 50, an)
    : new Map();
  renderOptionChainSRPanel(sym, chain);
  if (upstoxWS.isLiveConnected()) upstoxWS.syncKeys(collectDesiredWsInstrumentKeys());
  if (kpiBox) {
    const items = [
      { lbl: 'PCR', val: an.pcr != null ? String(an.pcr) : '--', cls: an.pcr > 1 ? 'bull' : an.pcr < 0.8 ? 'bear' : '' },
      { lbl: 'Max Pain', val: an.maxPain ? an.maxPain.toLocaleString('en-IN') : '--', cls: 'warn' },
      { lbl: 'ATM Straddle', val: an.atmStraddle ? `₹${an.atmStraddle} (±${an.expectedMovePct || '--'}%)` : '--', cls: '' },
      { lbl: 'ATM IV', val: an.atmIV ? `${an.atmIV}% · ${chain.dteDays}d DTE` : `${chain.dteDays}d DTE`, cls: '' },
      { lbl: 'OI Res', val: an.maxCallWall ? `${an.maxCallWall.toLocaleString('en-IN')} (${(an.totalCallOI / 1e5).toFixed(1)}L)` : '--', cls: 'bear' },
      { lbl: 'OI Sup', val: an.maxPutWall ? `${an.maxPutWall.toLocaleString('en-IN')} (${(an.totalPutOI / 1e5).toFixed(1)}L)` : '--', cls: 'bull' }
    ];
    kpiBox.innerHTML = items.map((k) => `<div class="oc-sum-item"><span class="lbl">${k.lbl}</span><span class="val num ${k.cls}">${k.val}</span></div>`).join('');
  }

  const pickCE = selectStrikeByGreeks(chain, 'LONG', uiPrefs.greeksCfg);
  const pickPE = selectStrikeByGreeks(chain, 'SHORT', uiPrefs.greeksCfg);
  if (recoBox) {
    recoBox.innerHTML = `
      <div><strong>Greeks CE:</strong> ${pickCE.ok ? `<span class="badge b-bull">${pickCE.strike} CE</span> <span class="num">₹${pickCE.leg.ltp} · Δ${pickCE.leg.delta}</span>` : '--'}</div>
      <div><strong>Greeks PE:</strong> ${pickPE.ok ? `<span class="badge b-bear">${pickPE.strike} PE</span> <span class="num">₹${pickPE.leg.ltp} · Δ${pickPE.leg.delta}</span>` : '--'}</div>`;
  }

  // Open positions lookup by strike for "Show open positions when available"
  const openPosByStrike = new Map();
  if (cust.showOpenPositions) {
    for (const t of activeTM().getOpenTrades()) {
      if (t.underlying === sym && Number.isFinite(t.strike)) {
        const prev = openPosByStrike.get(t.strike) || [];
        prev.push(`${t.lots || 1}L ${t.optionType || ''}`);
        openPosByStrike.set(t.strike, prev);
      }
    }
  }

  const basketSet = new Set(state.ocBasketLegs.map((x) => x.key));
  const colsPut = cust.columns.map(getOcColDef);
  const colsCall = [...colsPut].reverse(); // Mirrored: LTP sits closest to center Strike!
  const maxRowOI = Math.max(1, an.maxRowOI || 1);

  // Render Permanently Fixed Pinned Headers ABOVE #oc-vscroll (never scrolls off-screen!)
  const hdrCallInner = document.getElementById('oc-hdr-call-inner');
  const hdrPutInner = document.getElementById('oc-hdr-put-inner');
  if (hdrCallInner) hdrCallInner.innerHTML = colsCall.map((d) => `<div class="oc-hdr-cell" style="width:${d.width}px;">${escapeHtml(getOcColHeaderLabel(d, cust.showInLots))}</div>`).join('');
  if (hdrPutInner) hdrPutInner.innerHTML = colsPut.map((d) => `<div class="oc-hdr-cell" style="width:${d.width}px;">${escapeHtml(getOcColHeaderLabel(d, cust.showInLots))}</div>`).join('');

  let spotInsertIdx = chain.rows.findIndex((r) => r.strike > refSpot);
  if (spotInsertIdx === -1) spotInsertIdx = chain.rows.length;

  const callRows = [];
  const strikeRows = [];
  const putRows = [];

  const spotPillRowSide = `<div class="oc-spot-row"><div class="oc-spot-line-bar"></div></div>`;
  const spotPillRowCenter = `
    <div class="oc-spot-center-cell" id="oc-spot-divider-anchor">
      <div class="oc-spot-pill" id="oc-live-spot-pill">
        <span class="num">${Number.isFinite(refSpot) ? refSpot.toFixed(2) : '--'}</span>
        ${chgTxt ? `<span class="num ${chgCls}">${chgTxt}</span>` : ''}
      </div>
    </div>`;

  chain.rows.forEach((r, idx) => {
    if (idx === spotInsertIdx) {
      callRows.push(spotPillRowSide);
      strikeRows.push(spotPillRowCenter);
      putRows.push(spotPillRowSide);
    }

    const ce = r.ce || {};
    const pe = r.pe || {};
    const ceItm = cust.highlightItm && r.strike < refSpot ? 'oc-itm-ce' : '';
    const peItm = cust.highlightItm && r.strike > refSpot ? 'oc-itm-pe' : '';
    const cePick = pickCE.ok && pickCE.strike === r.strike ? 'oc-greeks-pick-ce' : '';
    const pePick = pickPE.ok && pickPE.strike === r.strike ? 'oc-greeks-pick-pe' : '';
    const ceBsk = basketSet.has(`${sym}_${r.strike}_CE`) ? 'oc-in-basket' : '';
    const peBsk = basketSet.has(`${sym}_${r.strike}_PE`) ? 'oc-in-basket' : '';

    const ceOiPct = (cust.showOiBars && Number(ce.oi) > 0) ? Math.min(96, Math.max(4, (ce.oi / maxRowOI) * 96)) : 0;
    const peOiPct = (cust.showOiBars && Number(pe.oi) > 0) ? Math.min(96, Math.max(4, (pe.oi / maxRowOI) * 96)) : 0;

    const ceCells = colsCall.map((d) => {
      const f = formatOcCell(d.id, ce, inst.lotSize, cust);
      return `<div class="oc-cell num" data-oc-cell="CE_${r.strike}_${d.id}" style="width:${d.width}px;"><span class="oc-cell-main ${f.mainCls}">${f.main}</span>${f.sub ? `<span class="oc-cell-sub ${f.subCls}">${f.sub}</span>` : ''}</div>`;
    }).join('');

    const peCells = colsPut.map((d) => {
      const f = formatOcCell(d.id, pe, inst.lotSize, cust);
      return `<div class="oc-cell num" data-oc-cell="PE_${r.strike}_${d.id}" style="width:${d.width}px;"><span class="oc-cell-main ${f.mainCls}">${f.main}</span>${f.sub ? `<span class="oc-cell-sub ${f.subCls}">${f.sub}</span>` : ''}</div>`;
    }).join('');

    callRows.push(`
      <div class="oc-data-row ${ceItm} ${cePick} ${ceBsk}" data-oc-tap="CE" data-oc-strike="${r.strike}">
        ${ceCells}
        ${ceOiPct > 0 ? `<div class="oc-oi-bar oc-oi-bar-ce" style="width:${ceOiPct.toFixed(1)}%;"></div>` : ''}
      </div>`);

    putRows.push(`
      <div class="oc-data-row ${peItm} ${pePick} ${peBsk}" data-oc-tap="PE" data-oc-strike="${r.strike}">
        ${peCells}
        ${peOiPct > 0 ? `<div class="oc-oi-bar oc-oi-bar-pe" style="width:${peOiPct.toFixed(1)}%;"></div>` : ''}
      </div>`);

    // Strike tags: Open Positions, Spot S/R + OI Confluence, Max Pain, OI walls
    const tags = [];
    const posTags = openPosByStrike.get(r.strike);
    if (posTags?.length) tags.push(`<span class="oc-strike-tag oc-tag-pos">${escapeHtml(posTags.join(', '))}</span>`);
    const srTag = spotSrByStrike.get(r.strike);
    if (srTag) tags.push(`<span class="oc-strike-tag ${srTag.badgeCls}" title="${escapeHtml(srTag.tooltip)}">${escapeHtml(srTag.badgeText)}</span>`);
    if (cust.showMaxPain && an.maxPain === r.strike) tags.push('<span class="oc-strike-tag oc-tag-maxpain">Max Pain</span>');
    if (cust.showOiSupportRes && an.maxCallWall === r.strike && !srTag?.isConfluence) tags.push('<span class="oc-strike-tag oc-tag-res">OI Res</span>');
    if (cust.showOiSupportRes && an.maxPutWall === r.strike && !srTag?.isConfluence) tags.push('<span class="oc-strike-tag oc-tag-sup">OI Sup</span>');

    strikeRows.push(`
      <div class="oc-strike-row">
        <span class="oc-strike-num num">${r.strike.toLocaleString('en-IN')}</span>
        ${tags.slice(0, 2).join('')}
      </div>`);
  });

  if (spotInsertIdx >= chain.rows.length) {
    callRows.push(spotPillRowSide);
    strikeRows.push(spotPillRowCenter);
    putRows.push(spotPillRowSide);
  }

  callInner.innerHTML = callRows.join('');
  strikeInner.innerHTML = strikeRows.join('');
  putInner.innerHTML = putRows.join('');

  bindOcMirroredScroll();
  renderOcBasketBar();

  requestAnimationFrame(() => {
    setOcMirrorOffset(centerOnSpot ? 0 : state.ocScrollOffset, false);
    if (centerOnSpot) {
      jumpOcToSpotAndLtp(false);
    } else if (savedVScroll !== null && vscEl) {
      vscEl.scrollTop = savedVScroll;
    }
  });

  // Tap any Call or Put row -> Broker Order Ticket (or Basket toggle when Basket Mode is ON)
  const bindRowTaps = (root) => {
    root.querySelectorAll('[data-oc-tap]').forEach((rowEl) => {
      rowEl.onclick = () => {
        const ot = rowEl.dataset.ocTap;
        const st = Number(rowEl.dataset.ocStrike);
        const rObj = chain.rows.find((x) => x.strike === st);
        const leg = ot === 'PE' ? rObj?.pe : rObj?.ce;
        if (!leg || !inst) return;
        if (state.ocBasketMode) {
          toggleBasketLeg(chain, inst, leg);
        } else {
          openBrokerOptionOrderTicket({ inst, leg, chain, direction: ot === 'PE' ? 'SHORT' : 'LONG' });
        }
      };
    });
  };

  // Redesigned Unified Full-Width Desktop Option Chain Table (PC > 960px)
  const deskThead = document.getElementById('oc-desk-thead');
  const deskTbody = document.getElementById('oc-desk-tbody');
  if (deskThead && deskTbody) {
    const showCe = cust.sideMode !== 'PUT';
    const showPe = cust.sideMode !== 'CALL';
    const ceHdrCells = showCe ? colsCall.map((d) => `<th>${escapeHtml(getOcColHeaderLabel(d, cust.showInLots))}</th>`).join('') + '<th>Act</th>' : '';
    const peHdrCells = showPe ? '<th>Act</th>' + colsPut.map((d) => `<th class="oc-th-put">${escapeHtml(getOcColHeaderLabel(d, cust.showInLots))}</th>`).join('') : '';
    deskThead.innerHTML = `<tr>${ceHdrCells}<th class="oc-th-strike" id="oc-desk-strike-th" title="Click to center on live Spot">STRIKE</th>${peHdrCells}</tr>`;

    const totalCols = (showCe ? colsCall.length + 1 : 0) + 1 + (showPe ? colsPut.length + 1 : 0);
    const deskRows = [];
    const spotTr = `<tr class="oc-spot-tr" id="oc-desk-spot-tr"><td colspan="${totalCols}"><span class="num" style="font-weight:800;">${sym} SPOT ${Number.isFinite(refSpot) ? refSpot.toFixed(2) : '--'}</span> ${chgTxt ? `<span class="num ${chgCls}" style="font-weight:700;margin-left:6px;">${chgTxt}</span>` : ''}</td></tr>`;

    chain.rows.forEach((r, idx) => {
      if (idx === spotInsertIdx) deskRows.push(spotTr);
      const ce = r.ce || {}, pe = r.pe || {};
      const ceItmCls = (cust.highlightItm && r.strike < refSpot) ? 'oc-itm-ce-cell' : '';
      const peItmCls = (cust.highlightItm && r.strike > refSpot) ? 'oc-itm-pe-cell' : '';
      const ceOiPct = (cust.showOiBars && Number(ce.oi) > 0) ? Math.min(100, Math.max(4, (ce.oi / maxRowOI) * 100)) : 0;
      const peOiPct = (cust.showOiBars && Number(pe.oi) > 0) ? Math.min(100, Math.max(4, (pe.oi / maxRowOI) * 100)) : 0;

      const ceTds = showCe ? colsCall.map((d) => {
        const f = formatOcCell(d.id, ce, inst.lotSize, cust);
        const oiBar = (d.id === 'oi' && ceOiPct > 0) ? `<span class="oc-oi-inline-bar oc-oi-inline-ce" style="width:${ceOiPct.toFixed(0)}%;"></span>` : '';
        return `<td class="oc-td-ce num ${ceItmCls}" data-oc-cell="CE_${r.strike}_${d.id}" data-oc-tap="CE" data-oc-strike="${r.strike}"><div class="oc-cell-main ${f.mainCls}">${f.main}</div>${f.sub ? `<div class="oc-cell-sub ${f.subCls}">${f.sub}</div>` : ''}${oiBar}</td>`;
      }).join('') + `<td class="oc-td-ce ${ceItmCls}"><span class="oc-bs-cell"><button class="oc-bs-btn oc-bs-buy" data-oc-quick="CE:${r.strike}:BUY" title="Buy ${r.strike} CE">B</button><button class="oc-bs-btn oc-bs-sell" data-oc-quick="CE:${r.strike}:SELL" title="Sell ${r.strike} CE">S</button></span></td>` : '';

      const peTds = showPe ? `<td class="oc-td-pe oc-td-put ${peItmCls}"><span class="oc-bs-cell"><button class="oc-bs-btn oc-bs-buy" data-oc-quick="PE:${r.strike}:BUY" title="Buy ${r.strike} PE">B</button><button class="oc-bs-btn oc-bs-sell" data-oc-quick="PE:${r.strike}:SELL" title="Sell ${r.strike} PE">S</button></span></td>` + colsPut.map((d) => {
        const f = formatOcCell(d.id, pe, inst.lotSize, cust);
        const oiBar = (d.id === 'oi' && peOiPct > 0) ? `<span class="oc-oi-inline-bar oc-oi-inline-pe" style="width:${peOiPct.toFixed(0)}%;"></span>` : '';
        return `<td class="oc-td-pe oc-td-put num ${peItmCls}" data-oc-cell="PE_${r.strike}_${d.id}" data-oc-tap="PE" data-oc-strike="${r.strike}"><div class="oc-cell-main ${f.mainCls}">${f.main}</div>${f.sub ? `<div class="oc-cell-sub ${f.subCls}">${f.sub}</div>` : ''}${oiBar}</td>`;
      }).join('') : '';

      const tags = [];
      const posTags = openPosByStrike.get(r.strike);
      if (posTags?.length) tags.push(`<span class="oc-strike-tag oc-tag-pos">${escapeHtml(posTags.join(', '))}</span>`);
      const srTag = spotSrByStrike.get(r.strike);
      if (srTag) tags.push(`<span class="oc-strike-tag ${srTag.badgeCls}" title="${escapeHtml(srTag.tooltip)}">${escapeHtml(srTag.badgeText)}</span>`);
      if (cust.showMaxPain && an.maxPain === r.strike) tags.push('<span class="oc-strike-tag oc-tag-maxpain">Max Pain</span>');
      if (cust.showOiSupportRes && an.maxCallWall === r.strike && !srTag?.isConfluence) tags.push('<span class="oc-strike-tag oc-tag-res">OI Res</span>');
      if (cust.showOiSupportRes && an.maxPutWall === r.strike && !srTag?.isConfluence) tags.push('<span class="oc-strike-tag oc-tag-sup">OI Sup</span>');

      deskRows.push(`<tr>${ceTds}<td class="oc-td-strike num"><div>${r.strike.toLocaleString('en-IN')}</div>${tags.slice(0, 2).join(' ')}</td>${peTds}</tr>`);
    });
    if (spotInsertIdx >= chain.rows.length) deskRows.push(spotTr);
    deskTbody.innerHTML = deskRows.join('');

    deskTbody.querySelectorAll('[data-oc-quick]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const [ot, stStr, side] = b.dataset.ocQuick.split(':');
        const rObj = chain.rows.find((x) => x.strike === Number(stStr));
        const leg = ot === 'PE' ? rObj?.pe : rObj?.ce;
        if (!leg || !inst) return;
        openBrokerOptionOrderTicket({ inst, leg, chain, direction: ot === 'PE' ? 'SHORT' : 'LONG', initialSide: side });
      };
    });
    bindRowTaps(deskTbody);

    const deskScr = document.getElementById('oc-desk-scroll');
    const deskSpotTr = document.getElementById('oc-desk-spot-tr');
    if (centerOnSpot && deskScr && deskSpotTr) {
      requestAnimationFrame(() => { deskScr.scrollTop = Math.max(0, deskSpotTr.offsetTop - Math.round(deskScr.clientHeight / 2) + 18); });
    }
    document.getElementById('oc-desk-strike-th')?.addEventListener('click', () => {
      if (deskScr && deskSpotTr) deskScr.scrollTo({ top: Math.max(0, deskSpotTr.offsetTop - Math.round(deskScr.clientHeight / 2) + 18), behavior: 'smooth' });
    });
  }

  bindRowTaps(callInner);
  bindRowTaps(putInner);
}

// ---------- Strict Mode-Separated Clear Data Controller ----------
function syncClearVaultStats() {
  const fmt = (tm) => `${tm.getOpenTrades().length} open · ${tm.getClosedTrades().length} closed`;
  const d = document.getElementById('clear-demo-stats');
  const p = document.getElementById('clear-paper-stats');
  const l = document.getElementById('clear-live-stats');
  if (d) d.textContent = fmt(demoEngine.tradeManager);
  if (p) p.textContent = fmt(tradeManager);
  if (l) l.textContent = fmt(liveTradeManager);
}

async function clearModeDataPrompt(targetMode) {
  const mode = String(targetMode || state.workspaceMode).toUpperCase();
  if (mode === 'DEMO') {
    if (!confirm('CLEAR DEMO DATA?\n\nDeletes ALL Demo open trades, closed history, and logs. Paper and Live vaults remain 100% untouched.')) return;
    demoEngine.resetDemo(Number(document.getElementById('demo-capital')?.value) || 200000);
    showToast({ type: 'NEW_SIGNAL', title: 'Demo Vault Cleared', body: 'All Demo trades & playback state reset cleanly.' });
  } else if (mode === 'PAPER') {
    if (!confirm('CLEAR PAPER TRADING DATA?\n\nDeletes ALL Paper open positions, closed history, order book, daily stats, and logs (including D1 Paper records if bound). Demo and Live vaults remain 100% untouched.')) return;
    await execEngine.clearModeData({ clearWorkerD1: Boolean(state.workerUrl) });
    showToast({ type: 'NEW_SIGNAL', title: 'Paper Vault Cleared', body: 'All Paper trades, orders, and logs cleared cleanly.' });
  } else if (mode === 'LIVE') {
    if (!confirm('CLEAR LIVE LOCAL LOGS & HISTORY?\n\nClears locally cached Live trade journal & logs (does NOT cancel or exit any real broker positions at Sahi).')) return;
    await liveExecEngine.clearModeData({ clearWorkerD1: false });
    showToast({ type: 'NEW_SIGNAL', title: 'Live Local Cache Cleared', body: 'Live local journal cleared without touching Sahi broker orders.' });
  }
  syncClearVaultStats();
  renderAll();
}

// ---------- PAGE 3: LIVE SIGNALS (FIT-TO-SCREEN + SCENARIO VERDICT) ----------
function computeSuggestedQtyPreview(sig) {
  const inst = getInstrumentBySymbol(sig.instrument) || { symbol: sig.instrument, category: sig.category || 'STOCK', lotSize: 1 };
  const ex = activeExec();
  if (inst.category === 'INDEX') {
    return { text: `Option (${sig.refStrike} ${sig.optionBias}) · Lot ${inst.lotSize}`, ok: true };
  }
  const res = calculateTradeQuantity({
    instrument: inst, entryPrice: sig.entry, slPrice: sig.sl, strategyId: sig.strategyId, riskCfg: ex.riskCfg
  });
  return res.ok ? { text: `${res.quantity} qty (${res.mode})`, ok: true } : { text: `Blocked: ${res.reason}`, ok: false };
}

async function executeSignalPrompt(sig) {
  if (!sig) return;
  const inst = getInstrumentBySymbol(sig.instrument) || { symbol: sig.instrument, category: sig.category || 'STOCK', exchange: 'NSE', lotSize: 1 };
  const ex = activeExec();
  if (!isDemoActive()) {
    const scopeCheck = ex.isInstrumentAllowedForTrade(inst);
    if (!scopeCheck.ok) {
      showToast({ type: 'REJECTED_ORDER', title: 'Blocked by Trade List', body: scopeCheck.reason });
      if (isTradableIndexSpot(inst.symbol)) {
        if (confirm(`${scopeCheck.reason}\n\nOpen the Trading Instruments menu to add ${inst.symbol}?`)) {
          openTradingInstrumentsMenu();
        }
      } else {
        alert(scopeCheck.reason);
      }
      return;
    }
  }

  if (inst.category === 'INDEX') {
    const gk = await resolveGreeksOptionQuoteForSignal(sig, inst, { requireLiveBrokerChain: false });
    if (gk.ok) {
      openBrokerOptionOrderTicket({
        inst,
        leg: gk.picked.leg,
        chain: gk.chain,
        signal: sig,
        direction: sig.direction
      });
      return;
    }
  }

  const res = await ex.processConfirmedSignal(sig, inst, null, Date.now(), { isManual: true, forceReplace: true });
  if (res.ok) {
    if (res.trade) { res.trade.lastMarkedPrice = res.trade.originalEntry; activeTM().persist(); ex.saveConfig(); }
    showToast({ type: 'ENTRY', title: `Executed (${ex.executionMode})`, body: `${sig.instrument} ${res.action}` });
  } else {
    alert(`Rejected: ${res.reason}`);
  }
  renderAll();
}

function openBrokerOptionOrderTicket({ inst, leg, chain, signal = null, direction = null, initialSide = 'BUY' }) {
  const dir = direction || (leg.optionType === 'PE' ? 'SHORT' : 'LONG');
  const isSpotLong = dir === 'LONG';
  const spotEntry = Number(signal?.entry || chain.spot || state.marketQuotes.get(inst.symbol)?.ltp || leg.strike);
  const atrEst = Math.max(20, Number((state.dailyATR ? state.dailyATR * 0.14 : spotEntry * 0.0028).toFixed(2)));
  const defSpotSL = Number((signal?.sl ?? (isSpotLong ? spotEntry - atrEst : spotEntry + atrEst)).toFixed(2));
  const defSpotT1 = Number((signal?.t1 ?? (isSpotLong ? spotEntry + atrEst : spotEntry - atrEst)).toFixed(2));
  const defSpotT2 = Number((signal?.t2 ?? (isSpotLong ? spotEntry + atrEst * 2 : spotEntry - atrEst * 2)).toFixed(2));
  const defSpotT3 = Number((signal?.t3 ?? (isSpotLong ? spotEntry + atrEst * 3 : spotEntry - atrEst * 3)).toFixed(2));
  const ex = activeExec();
  const modeLabel = state.workspaceMode;
  let orderSide = initialSide === 'SELL' ? 'SELL' : 'BUY';
  let pickedLots = 0;

  const bidTxt = Number.isFinite(leg.bid) ? `₹${leg.bid.toFixed(2)}` : '--';
  const askTxt = Number.isFinite(leg.ask) ? `₹${leg.ask.toFixed(2)}` : '--';
  const spPts = (Number.isFinite(leg.bid) && Number.isFinite(leg.ask)) ? `(${(leg.ask - leg.bid).toFixed(2)} spread)` : '';

  openModal(
    `Broker Order Ticket [${modeLabel}] — ${leg.tradingSymbol}`,
    `
      <div class="ticket-side-tabs">
        <button id="tk-side-buy" class="ticket-side-btn active-buy">BUY ${leg.optionType} (Long Option)</button>
        <button id="tk-side-sell" class="ticket-side-btn">SELL ${leg.optionType} (Short Option)</button>
      </div>

      <div class="row" style="margin-bottom:4px;">
        <div class="num" style="font-size:11.5px;">
          <strong>${leg.tradingSymbol}</strong> · Bid <span class="bull">${bidTxt}</span> / Ask <span class="bear">${askTxt}</span> <span class="muted">${spPts}</span>
        </div>
        <span class="badge ${chain.isLiveBrokerData ? 'b-bull' : 'b-warn'}">${chain.feedTier === 'NSE_LIVE' ? 'LIVE NSE' : (chain.isLiveBrokerData ? 'LIVE UPSTOX' : 'MODEL EST')}</span>
      </div>

      <div id="tk-sell-warn" class="ticket-conflict-box hidden" style="margin-bottom:6px;">
        <strong>Naked Short Margin Notice:</strong> Unhedged option selling requires full SPAN + Exposure margin (~₹1.1L–1.6L/lot).
        <button id="btn-tk-hedge-spread" class="btn btn-sm btn-bull" style="margin-left:6px;">Hedge as Spread (~70% Less Margin) →</button>
      </div>

      <div class="panel" style="background:var(--bg-subtle);font-size:11.5px;">
        <div class="grid-4">
          <div><span class="muted">Option LTP</span><div class="num" style="font-weight:800;font-size:14px;">₹${leg.ltp ?? '--'}</div></div>
          <div><span class="muted">Delta (Δ)</span><div class="num" style="font-weight:700;">${Number.isFinite(leg.delta) ? leg.delta.toFixed(3) : '--'}</div></div>
          <div><span class="muted">Theta (Θ)</span><div class="num bear" style="font-weight:700;">${Number.isFinite(leg.theta) ? leg.theta.toFixed(2) : '--'}</div></div>
          <div><span class="muted">IV / Gamma</span><div class="num">${Number.isFinite(leg.iv) ? leg.iv.toFixed(1) + '%' : '--'} / ${Number.isFinite(leg.gamma) ? leg.gamma.toFixed(4) : '--'}</div></div>
        </div>
        ${(() => {
          const sCL = getSpotCleanLevelsForSymbol(inst.symbol);
          const tkSR = sCL?.levels?.length ? computeOptionSRFromSpotLevels({ spotLevels: sCL.levels, optionLeg: leg, spot: spotEntry, dteDays: chain.dteDays, thetaShiftMins: 0, fallbackIvPct: chain.analytics?.atmIV || 14.5 }) : null;
          if (!tkSR) return '';
          const s1 = tkSR.nearestSupport, r1 = tkSR.nearestResistance, r2 = tkSR.secondResistance;
          return `<div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11px;">
            <span class="num"><strong>Opt S/R (from Spot):</strong> Sup <span class="bull">${s1 ? '₹' + s1.optPrice.toFixed(1) + ' (' + s1.spotId + ')' : '--'}</span> · Res <span class="bear">${r1 ? '₹' + r1.optPrice.toFixed(1) + ' (' + r1.spotId + ')' : '--'}${r2 ? ' / ₹' + r2.optPrice.toFixed(1) : ''}</span></span>
            <button id="btn-tk-snap-sr" type="button" class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:10px;">Snap to S/R</button>
          </div>`;
        })()}
      </div>

      ${leg.symbolToken && !isDemoActive() ? `<div id="tk-depth-container" class="ticket-depth-box"><div class="muted" style="font-size:11px;text-align:center;">Loading 5-Level Bid/Ask Market Depth…</div></div>` : ''}

      <div>
        <label class="field-lbl">Quantity / Lots (1 Lot = ${inst.lotSize} qty)</label>
        <div class="ticket-lot-pills" id="tk-lot-pills">
          <button class="ticket-lot-pill active" data-tk-lot="0">Auto Risk</button>
          <button class="ticket-lot-pill" data-tk-lot="1">1 Lot (${inst.lotSize})</button>
          <button class="ticket-lot-pill" data-tk-lot="2">2 Lots (${inst.lotSize * 2})</button>
          <button class="ticket-lot-pill" data-tk-lot="3">3 Lots (${inst.lotSize * 3})</button>
          <button class="ticket-lot-pill" data-tk-lot="5">5 Lots (${inst.lotSize * 5})</button>
        </div>
      </div>

      <div class="grid-3">
        <div><label class="field-lbl">Option Limit Price (₹)</label><input id="tk-opt-px" type="number" step="0.05" class="inp num" value="${leg.ask || leg.ltp || 100}" /></div>
        <div><label class="field-lbl">${inst.symbol} Spot Ref</label><input id="tk-spot-entry" type="number" step="0.05" class="inp num" value="${spotEntry}" /></div>
        <div><label class="field-lbl">${inst.symbol} Spot SL</label><input id="tk-spot-sl" type="number" step="0.05" class="inp num" value="${defSpotSL}" /></div>
        <div><label class="field-lbl">Spot T1 (SL→Cost)</label><input id="tk-spot-t1" type="number" step="0.05" class="inp num" value="${defSpotT1}" /></div>
        <div><label class="field-lbl">Spot T2 (SL→T1)</label><input id="tk-spot-t2" type="number" step="0.05" class="inp num" value="${defSpotT2}" /></div>
        <div><label class="field-lbl">Spot T3 (Full Exit)</label><input id="tk-spot-t3" type="number" step="0.05" class="inp num" value="${defSpotT3}" /></div>
      </div>

      ${(() => {
        const curOpen = activeTM().getOpenTrades().find((t) => (t.structureType || 'SINGLE_OPT') === 'SINGLE_OPT' && (t.instrument === inst.symbol || t.underlying === inst.symbol));
        if (!curOpen) return '';
        return `
          <div class="ticket-conflict-box">
            <div style="font-weight:700;margin-bottom:4px;">Existing Single Position on ${inst.symbol}: <span class="num">${curOpen.instrument}</span> (Qty ${curOpen.remainingQuantity})</div>
            <select id="tk-conflict-action" class="sel sel-sm" style="width:100%;">
              <option value="REPLACE" selected>Close ${curOpen.instrument} first &amp; open ${leg.tradingSymbol} (Reverse / Replace)</option>
              <option value="ADD">Keep ${curOpen.instrument} &amp; open ${leg.tradingSymbol} as separate position</option>
            </select>
          </div>`;
      })()}

      <div id="tk-greeks-preview" class="panel" style="background:var(--accent-soft);border-color:var(--accent-border);font-size:11.5px;"></div>
    `,
    `
      <button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Cancel</button>
      <button class="btn btn-sm btn-bull" id="btn-tk-submit">Place ${modeLabel} Order (BUY ${leg.optionType})</button>
    `
  );

  // Lazy-mount On-Demand 5-Level Bid/Ask Market Depth (subscribes `full` mode ONLY while this modal is open!)
  if (leg.symbolToken && !isDemoActive() && state.workerUrl) {
    if (typeof _activeModalCleanup === 'function') { try { _activeModalCleanup(); } catch (_) {} _activeModalCleanup = null; }
    import('./order-depth.js').then(({ mountOrderTicketDepth }) => {
      const box = document.getElementById('tk-depth-container');
      if (!box) return;
      _activeModalCleanup = mountOrderTicketDepth({
        containerEl: box,
        instrumentKey: leg.symbolToken,
        workerUrl: state.workerUrl,
        apiSecret: state.workerApiKey,
        upstoxWS,
        onSelectPrice: (px) => {
          const inp = document.getElementById('tk-opt-px');
          if (inp) { inp.value = px.toFixed(2); computePreview(); }
        }
      });
    }).catch(() => {});
  }

  const computePreview = () => {
    const optPx = Number(document.getElementById('tk-opt-px').value) || leg.ltp;
    const sE = Number(document.getElementById('tk-spot-entry').value);
    const sSL = Number(document.getElementById('tk-spot-sl').value);
    const sT1 = Number(document.getElementById('tk-spot-t1').value);
    const sT2 = Number(document.getElementById('tk-spot-t2').value);
    const sT3 = Number(document.getElementById('tk-spot-t3').value);
    const proj = projectOptionLevelsFromSpot({
      spotEntry: sE, spotSL: sSL, spotT1: sT1, spotT2: sT2, spotT3: sT3,
      currentSpot: chain.spot,
      optionLeg: { ...leg, ltp: optPx }, lotSize: inst.lotSize, side: orderSide
    });
    const box = document.getElementById('tk-greeks-preview');
    if (!proj || !box) return null;

    const effRisk = pickedLots >= 1 ? { ...ex.riskCfg, quantityMode: 'FIXED', globalFixedLots: pickedLots } : ex.riskCfg;
    const qtyRes = calculateTradeQuantity({
      instrument: { ...inst, category: 'INDEX_OPT', symbol: proj.contractSymbol },
      entryPrice: proj.premium, slPrice: proj.sl, strategyId: signal?.strategyId || 'SUPERTREND_PRO_V2', riskCfg: effRisk
    });
    const estCharges = qtyRes.ok ? (40 + (proj.premium * qtyRes.quantity * 0.0015)) : 0;
    const spanMarginEst = qtyRes.ok ? (orderSide === 'SELL' ? Math.round(spotEntry * qtyRes.quantity * 0.115) : qtyRes.requiredCapital) : 0;

    box.innerHTML =
      `<strong>Greeks Projection (${orderSide}):</strong> Opt Entry <strong class="num">₹${proj.optionEntry}</strong> · Opt SL <strong class="num bear">₹${proj.sl}</strong> · ` +
      `Est. Option T1/T2/T3 <strong class="num bull">₹${proj.t1} / ₹${proj.t2} / ₹${proj.t3}</strong><br/>` +
      `Est. Risk/Lot: <strong class="num">₹${proj.estRiskPerLot.toLocaleString('en-IN')}</strong> · Est. Charges (0.15% STT): <strong class="num">₹${estCharges.toFixed(0)}</strong><br/>` +
      (qtyRes.ok
        ? `Sized Quantity: <strong class="num bull">${qtyRes.lots} Lot (${qtyRes.quantity} qty) · Est. ${orderSide === 'SELL' ? 'SPAN Margin' : 'Capital'} ₹${Math.round(spanMarginEst).toLocaleString('en-IN')}</strong>`
        : `<span class="bear"><strong>Sizing Blocked:</strong> ${escapeHtml(qtyRes.reason)}</span>`);
    return proj;
  };

  const syncSideUI = () => {
    const bBtn = document.getElementById('tk-side-buy');
    const sBtn = document.getElementById('tk-side-sell');
    const warn = document.getElementById('tk-sell-warn');
    const sub = document.getElementById('btn-tk-submit');
    const pxInp = document.getElementById('tk-opt-px');
    bBtn.className = `ticket-side-btn ${orderSide === 'BUY' ? 'active-buy' : ''}`;
    sBtn.className = `ticket-side-btn ${orderSide === 'SELL' ? 'active-sell' : ''}`;
    warn.classList.toggle('hidden', orderSide !== 'SELL');
    if (sub) {
      sub.textContent = `Place ${modeLabel} Order (${orderSide} ${leg.optionType})`;
      sub.className = `btn btn-sm ${orderSide === 'BUY' ? 'btn-bull' : 'btn-bear'}`;
    }
    if (pxInp) pxInp.value = orderSide === 'BUY' ? (leg.ask || leg.ltp || 100) : (leg.bid || leg.ltp || 100);
    computePreview();
  };

  document.getElementById('tk-side-buy')?.addEventListener('click', () => { orderSide = 'BUY'; syncSideUI(); });
  document.getElementById('tk-side-sell')?.addEventListener('click', () => { orderSide = 'SELL'; syncSideUI(); });
  document.getElementById('btn-tk-hedge-spread')?.addEventListener('click', () => {
    closeModal('modal-generic');
    openOcStrategyBasketModal(leg.optionType === 'PE' ? 'BULL_PUT_CREDIT' : 'BEAR_CALL_CREDIT');
  });

  document.querySelectorAll('[data-tk-lot]').forEach((pBtn) => {
    pBtn.onclick = () => {
      pickedLots = Number(pBtn.dataset.tkLot) || 0;
      document.querySelectorAll('[data-tk-lot]').forEach((x) => x.classList.toggle('active', Number(x.dataset.tkLot) === pickedLots));
      computePreview();
    };
  });

  ['tk-opt-px', 'tk-spot-entry', 'tk-spot-sl', 'tk-spot-t1', 'tk-spot-t2', 'tk-spot-t3'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', computePreview);
  });
  syncSideUI();

  document.getElementById('btn-tk-snap-sr')?.addEventListener('click', () => {
    const sCL = getSpotCleanLevelsForSymbol(inst.symbol);
    const tkSR = sCL?.levels?.length ? computeOptionSRFromSpotLevels({ spotLevels: sCL.levels, optionLeg: leg, spot: spotEntry, dteDays: chain.dteDays }) : null;
    if (!tkSR) return;
    const isBuy = orderSide === 'BUY';
    const slLvl = isBuy ? tkSR.nearestSupport : tkSR.nearestResistance;
    const t1Lvl = isBuy ? tkSR.nearestResistance : tkSR.nearestSupport;
    const t2Lvl = isBuy ? tkSR.secondResistance : tkSR.secondSupport;
    const t3Lvl = isBuy ? tkSR.thirdResistance : null;
    if (slLvl) document.getElementById('tk-spot-sl').value = slLvl.spotPrice;
    if (t1Lvl) document.getElementById('tk-spot-t1').value = t1Lvl.spotPrice;
    if (t2Lvl) document.getElementById('tk-spot-t2').value = t2Lvl.spotPrice;
    if (t3Lvl) document.getElementById('tk-spot-t3').value = t3Lvl.spotPrice;
    computePreview();
    showToast({ type: 'NEW_SIGNAL', title: 'Snapped to Spot/Option S/R', body: `Updated SL & Targets from anchored ${inst.symbol} Clean Levels.` });
  });

  document.getElementById('btn-tk-submit').onclick = async () => {
    const proj = computePreview();
    if (!proj) { alert('Invalid Spot/Option inputs.'); return; }
    if (isLiveActive()) {
      if (!chain.isLiveBrokerData) {
        alert('LIVE execution blocked: add your Upstox Free API token in Settings -> 2. Upstox Free API first for verified live option chain quotes.');
        return;
      }
      if (!confirm(`Confirm LIVE Sahi order: ${orderSide} ${proj.contractSymbol} @ ₹${proj.premium}?\nSpot SL: ${proj.spotTracking.initialSpotSL}`)) return;
    }
    const orderSignal = signal || {
      id: `MANUAL_OC_${Date.now()}`,
      strategyId: 'OPTION_CHAIN_GREEKS',
      instrument: inst.symbol,
      category: 'INDEX',
      direction: orderSide === 'SELL' ? (dir === 'LONG' ? 'SHORT' : 'LONG') : dir,
      optionBias: leg.optionType,
      tier: 'MANUAL',
      setup: 'GREEKS_CHAIN',
      timestamp: Date.now(),
      confirmed: true,
      entry: proj.spotTracking.spotEntry,
      sl: proj.spotTracking.initialSpotSL,
      t1: proj.spotTracking.spotTargets.t1,
      t2: proj.spotTracking.spotTargets.t2,
      t3: proj.spotTracking.spotTargets.t3,
      refStrike: leg.strike
    };
    const conflictAction = document.getElementById('tk-conflict-action')?.value || 'REPLACE';
    const execOpts = {
      isManual: true,
      forceReplace: conflictAction === 'REPLACE',
      allowMultiple: conflictAction === 'ADD',
      overrideLots: pickedLots >= 1 ? pickedLots : null
    };
    const res = await ex.processConfirmedSignal(orderSignal, inst, { ...proj, side: orderSide, expiry: chain.expiry }, Date.now(), execOpts);
    if (res.ok) {
      if (res.trade) {
        res.trade.underlyingEntryRef = proj.spotTracking.spotEntry;
        res.trade.lastMarkedPrice = res.trade.originalEntry;
        activeTM().persist();
        ex.saveConfig();
      }
      closeModal('modal-generic');
      showToast({ type: 'ENTRY', title: `Order Filled [${modeLabel}]`, body: `${orderSide} ${proj.contractSymbol} x${res.trade?.lots || 1}L @ ₹${res.order?.fillPrice || proj.premium}` });
      renderAll();
    } else {
      alert(`Order Rejected: ${res.reason}`);
    }
  };
}


function saveLockedSignalSnapshots() {
  try {
    const keys = Object.keys(state.lockedSignalSnapshots || {});
    if (keys.length > 260) {
      // Prune oldest snapshots by lockedAt timestamp
      const sorted = keys.sort((a, b) => (state.lockedSignalSnapshots[a]?.lockedAt || 0) - (state.lockedSignalSnapshots[b]?.lockedAt || 0));
      for (let k = 0; k < sorted.length - 220; k++) delete state.lockedSignalSnapshots[sorted[k]];
    }
    localStorage.setItem(SIG_SNAP_KEY, JSON.stringify(state.lockedSignalSnapshots));
  } catch (_) {}
}

function buildSignalRealOptionGreeksPreview(sig, { allowLock = true } = {}) {
  const inst = getInstrumentBySymbol(sig.instrument);
  if (!inst || inst.category !== 'INDEX' || sig.instrument === 'INDIAVIX') return null;

  const chain = state.optionChainsBySymbol.get(sig.instrument);
  const isLong = sig.direction === 'LONG';
  const dS50 = isLong ? 50 : -50;

  // 1. IMMUTABLE LOCKED SNAPSHOT: If this signal already locked its live contract & Option Entry/SL/T1-T3
  //    when it fired, ALWAYS return those exact frozen values (matching Telegram 100%) + live `currentLtp`!
  const locked = !isDemoActive() && state.lockedSignalSnapshots ? state.lockedSignalSnapshots[sig.id] : null;
  if (locked && Number.isFinite(locked.optEntry) && locked.strike) {
    let currentLtp = null;
    if (locked.symbolToken && state.liveOptionLtpByToken.has(locked.symbolToken)) {
      currentLtp = state.liveOptionLtpByToken.get(locked.symbolToken).ltp;
    } else if (chain?.rows?.length) {
      const r = chain.rows.find((x) => x.strike === locked.strike);
      const l = locked.optionType === 'PE' ? r?.pe : r?.ce;
      if (l && Number.isFinite(l.ltp) && l.ltp > 0) currentLtp = l.ltp;
    }
    const projAt = (dS, holdMin = 15) => {
      const dOpt = (locked.delta * dS) + (0.5 * locked.gamma * dS * dS) + (locked.theta * (holdMin / 375));
      const px = Math.max(0.5, Number((locked.optEntry + dOpt).toFixed(2)));
      return { dOpt: Number((px - locked.optEntry).toFixed(2)), px };
    };
    return {
      chain: chain || null,
      leg: { strike: locked.strike, optionType: locked.optionType, ltp: locked.ltp, symbolToken: locked.symbolToken || null },
      inst,
      isLocked: true,
      currentLtp,
      ltp: locked.ltp,
      optEntry: locked.optEntry,
      optSL: locked.optSL,
      optT1: locked.optT1,
      optT2: locked.optT2,
      optT3: locked.optT3,
      riskPerUnit: locked.riskPerUnit,
      estRiskPerLot: locked.estRiskPerLot,
      delta: locked.delta,
      gamma: locked.gamma,
      theta: locked.theta,
      iv: locked.iv,
      refSpot: Number(sig.entry),
      legVol: locked.legVol || 0,
      oiConfirm: locked.oiConfirm || { label: 'LOCKED AT SIGNAL', cls: 'b-neutral', detail: '' },
      sourceTag: locked.sourceTag || 'LOCKED LIVE',
      isLive: Boolean(locked.isLive),
      move50: projAt(dS50, 10),
      moveT1: { px: locked.optT1, dOpt: Number((locked.optT1 - locked.optEntry).toFixed(2)) },
      moveT2: { px: locked.optT2, dOpt: Number((locked.optT2 - locked.optEntry).toFixed(2)) },
      moveT3: { px: locked.optT3, dOpt: Number((locked.optT3 - locked.optEntry).toFixed(2)) },
      moveSL: { px: locked.optSL, dOpt: Number((locked.optSL - locked.optEntry).toFixed(2)) },
      projAt
    };
  }

  const refNow = isDemoActive() ? (demoEngine.getVisibleBars().slice(-1)[0]?.time || Date.now()) : Date.now();
  const closeMs = sig.signalCloseTime || (sig.timestamp + (sig.entryTimeframe === '1m' ? 60000 : 300000));
  const ageMin = (refNow - closeMs) / 60000;
  const maxFreshMin = Math.max(15, Math.min(25, Number(uiPrefs.signalFreshnessMin) || 20));
  const liveSpot = Number(chain?.spot || state.marketQuotes.get(sig.instrument)?.ltp || sig.entry);
  const spotDrift = Math.abs(liveSpot - Number(sig.entry));
  const strikeStep = inst.strikeStep || 50;

  const useLiveChainForSignal = Boolean(
    chain && Array.isArray(chain.rows) && chain.rows.length &&
    ageMin <= maxFreshMin && spotDrift <= strikeStep * 1.8
  );

  if (useLiveChainForSignal) {
    const pick = selectStrikeByGreeks(chain, sig.direction, uiPrefs.greeksCfg);
    if (pick?.ok && pick.leg) {
      const leg = pick.leg;
      const proj = projectOptionLevelsFromSpot({
        spotEntry: sig.entry, spotSL: sig.sl, spotT1: sig.t1, spotT2: sig.t2, spotT3: sig.t3,
        currentSpot: chain.spot, optionLeg: leg, lotSize: inst.lotSize, side: 'BUY', includeTheta: true
      });
      if (proj) {
        const ltp = proj.liveLtp, optEntry = proj.optionEntry;
        const delta = proj.greeks.delta, gamma = proj.greeks.gamma, theta = proj.greeks.theta, iv = proj.greeks.iv;
        const projAt = (dS, holdMin = 15) => {
          const px = proj.projectAtSpot(Number(sig.entry) + dS, holdMin);
          return { dOpt: Number((px - optEntry).toFixed(2)), px };
        };
        const pcr = Number(chain.analytics?.pcr);
        const legVol = Number(leg.volume) || 0;
        let oiConfirm = { label: 'OI NEUTRAL', cls: 'b-neutral', detail: '' };
        if (Number.isFinite(pcr)) {
          if (isLong) {
            if (pcr >= 1.0) oiConfirm = { label: `OI CONFIRMED (PCR ${pcr})`, cls: 'b-bull', detail: `Strong PE support · Vol ${(legVol / 1000).toFixed(0)}K` };
            else if (pcr < 0.78) oiConfirm = { label: `OI CAUTION (PCR ${pcr})`, cls: 'b-warn', detail: 'Heavy CE resistance overhead' };
            else oiConfirm = { label: `OI BALANCED (PCR ${pcr})`, cls: 'b-neutral', detail: `Vol ${(legVol / 1000).toFixed(0)}K` };
          } else {
            if (pcr <= 0.88) oiConfirm = { label: `OI CONFIRMED (PCR ${pcr})`, cls: 'b-bull', detail: `Heavy CE resistance · Vol ${(legVol / 1000).toFixed(0)}K` };
            else if (pcr > 1.18) oiConfirm = { label: `OI CAUTION (PCR ${pcr})`, cls: 'b-warn', detail: 'Strong PE support below' };
            else oiConfirm = { label: `OI BALANCED (PCR ${pcr})`, cls: 'b-neutral', detail: `Vol ${(legVol / 1000).toFixed(0)}K` };
          }
        }
        const sourceTag = chain.feedTier === 'UPSTOX_LIVE' ? 'LIVE UPSTOX' : chain.feedTier === 'NSE_LIVE' ? 'LIVE NSE' : 'BS MODEL';

        // Freeze this exact snapshot permanently so given signal values NEVER drift or change strikes later!
        if (allowLock && !isDemoActive() && sig.id) {
          state.lockedSignalSnapshots[sig.id] = {
            strike: leg.strike,
            optionType: leg.optionType,
            symbolToken: leg.symbolToken || null,
            ltp, optEntry, optSL: proj.sl, optT1: proj.t1, optT2: proj.t2, optT3: proj.t3,
            riskPerUnit: proj.riskPerUnit, estRiskPerLot: proj.estRiskPerLot,
            delta, gamma, theta, iv, legVol, oiConfirm, sourceTag,
            isLive: Boolean(chain.isLiveBrokerData),
            lockedAt: Date.now()
          };
          saveLockedSignalSnapshots();
        }

        return {
          chain, leg, inst, proj,
          isLocked: Boolean(allowLock && !isDemoActive()),
          currentLtp: ltp,
          ltp, optEntry, optSL: proj.sl, optT1: proj.t1, optT2: proj.t2, optT3: proj.t3,
          optionRR: proj.optionRR, riskPerUnit: proj.riskPerUnit, estRiskPerLot: proj.estRiskPerLot,
          delta, gamma, theta, iv, refSpot: Number(sig.entry), legVol, oiConfirm,
          sourceTag, isLive: Boolean(chain.isLiveBrokerData),
          move50: projAt(dS50, 10),
          moveT1: { px: proj.t1, dOpt: Number((proj.t1 - optEntry).toFixed(2)) },
          moveT2: { px: proj.t2, dOpt: Number((proj.t2 - optEntry).toFixed(2)) },
          moveT3: { px: proj.t3, dOpt: Number((proj.t3 - optEntry).toFixed(2)) },
          moveSL: { px: proj.sl, dOpt: Number((proj.sl - optEntry).toFixed(2)) },
          projAt
        };
      }
    }
  }

  const atmIv = Number(chain?.analytics?.atmIV) || Number(state.marketQuotes.get('INDIAVIX')?.ltp) || 13.5;
  const hist = estimateHistoricalOptionSetupForSignal(sig, {
    lotSize: inst.lotSize || 65, strikeStep,
    targetDelta: uiPrefs.greeksCfg?.targetDelta || 0.55, ivPct: atmIv
  });
  if (!hist) return null;
  const projAt = (dS, holdMin = 15) => {
    const px = hist.projectAt(Number(sig.entry) + dS, holdMin);
    return { dOpt: Number((px - hist.optEntry).toFixed(2)), px };
  };
  return {
    chain: chain || null,
    leg: { strike: hist.strike, optionType: hist.optionType, ltp: hist.optEntry },
    inst,
    isLocked: false, currentLtp: null,
    ltp: hist.optEntry, optEntry: hist.optEntry,
    optSL: hist.optSL, optT1: hist.optT1, optT2: hist.optT2, optT3: hist.optT3,
    riskPerUnit: hist.riskPerUnit, estRiskPerLot: hist.estRiskPerLot,
    delta: hist.delta, gamma: hist.gamma, theta: hist.theta, iv: hist.iv,
    refSpot: Number(sig.entry), legVol: 0,
    oiConfirm: { label: `AT-SIGNAL STRIKE (${hist.dte}d DTE)`, cls: 'b-neutral', detail: `Strike anchored to signal Spot ${sig.entry}` },
    sourceTag: 'HIST GREEKS',
    isLive: false,
    move50: projAt(dS50, 10),
    moveT1: { px: hist.optT1, dOpt: Number((hist.optT1 - hist.optEntry).toFixed(2)) },
    moveT2: { px: hist.optT2, dOpt: Number((hist.optT2 - hist.optEntry).toFixed(2)) },
    moveT3: { px: hist.optT3, dOpt: Number((hist.optT3 - hist.optEntry).toFixed(2)) },
    moveSL: { px: hist.optSL, dOpt: Number((hist.optSL - hist.optEntry).toFixed(2)) },
    projAt
  };
}

function renderSignals() {
  const stRes = isDemoActive() ? demoEngine.lastResult : state.lastResult;
  const stratF = document.getElementById('sig-filter-strat')?.value || 'ALL';
  const dirF = document.getElementById('sig-filter-dir')?.value || 'ALL';
  const tierF = document.getElementById('sig-filter-tier')?.value || 'ALL';
  const curLtp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(state.activeSymbol)?.ltp ?? state.ltp);
  const refNow = isDemoActive() ? (demoEngine.getVisibleBars().slice(-1)[0]?.time || Date.now()) : Date.now();

  const ltpPill = document.getElementById('sig-live-ltp-pill');
  if (ltpPill) ltpPill.textContent = `${state.activeSymbol} LTP: ${Number.isFinite(curLtp) ? curLtp.toFixed(2) : '--'}`;

  // Sub-tab visibility
  ['confirmed', 'scorecard', 'playbook', 'swing'].forEach((tab) => {
    document.getElementById(`sig-pane-${tab}`)?.classList.toggle('hidden', state.activeSignalSubtab !== tab);
    document.querySelector(`[data-sigtab="${tab}"]`)?.classList.toggle('on', state.activeSignalSubtab === tab);
  });

  let sigs = [...(stRes?.signals || [])].reverse();
  sigs = sigs.filter((s) => {
    if (stratF !== 'ALL' && (s.strategyId || 'SUPERTREND_PRO_V2') !== stratF) return false;
    if (dirF !== 'ALL' && s.direction !== dirF) return false;
    if (tierF !== 'ALL' && s.tier !== tierF) return false;
    if (!isDemoActive() && uiPrefs.sigTradeListOnly && !isSymbolInTradeList(s.instrument)) return false;
    return true;
  });

  const tm = activeTM();
  const statusOf = (s) => {
    if (state.rejectedSignalIds.has(s.id)) return { label: 'REJECTED', cls: 'b-neutral' };
    const matched = tm.trades.find((t) => t.latestSignalId === s.id);
    if (matched) return { label: matched.status === 'CLOSED' ? 'CLOSED' : 'OPEN', cls: 'b-bull' };
    return { label: s.confirmed ? 'CONFIRMED' : 'EARLY', cls: s.confirmed ? 'b-accent' : 'b-warn' };
  };

  const tWrap = document.getElementById('signals-table-wrap');
  const cWrap = document.getElementById('signals-cards-wrap');
  tWrap.classList.toggle('hidden', state.signalView !== 'table');
  cWrap.classList.toggle('hidden', state.signalView !== 'cards');
  document.getElementById('btn-sig-view-table')?.classList.toggle('on', state.signalView === 'table');
  document.getElementById('btn-sig-view-cards')?.classList.toggle('on', state.signalView === 'cards');

  state.lastFilteredSignals = sigs;
  const tbody = document.getElementById('signals-tbody');
  if (!sigs.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="muted">No confirmed signals match the active filters.</td></tr>';
    cWrap.innerHTML = '<div class="muted" style="font-size:12px;">No confirmed signals to display.</div>';
  } else {
    const visibleSigs = sigs.slice(0, 80);
    tbody.innerHTML = visibleSigs.map((s) => {
      const st = statusOf(s);
      const sc = evaluateSignalScenario(s);
      const symLtp = (isDemoActive() && s.instrument === demoEngine.symbol) ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(s.instrument)?.ltp ?? curLtp);
      const closeTimeMs = s.signalCloseTime || (s.timestamp + 300000);
      const entryTimeMs = s.entryTime || (closeTimeMs + 1000);
      const gk = buildSignalRealOptionGreeksPreview(s);
      const stratBadgeCls = s.strategyId === 'ORB_930_935' ? 'b-spread' : s.strategyId === 'VWAP_PRICE_ACTION' ? 'b-warn' : 'b-accent';
      const stratLbl = s.strategyTag || 'ST';

      const vr = s.quality?.volRatio;
      const volBadgeHtml = Number.isFinite(vr)
        ? `<span class="badge ${vr >= 1.25 ? 'b-bull' : vr < 0.75 ? 'b-warn' : 'b-neutral'}" style="font-size:9px;" title="Real ${s.quality.volSource === 'FUTURES' ? 'Near-Month Futures' : s.quality.volSource === 'ETF_PROXY' ? 'ETF Proxy' : 'Exchange'} Volume vs 20-SMA">Vol ${vr.toFixed(1)}×</span>`
        : '';
      const optColHtml = gk
        ? `<div class="num"><strong>${gk.leg.strike} ${gk.leg.optionType}</strong> · ₹${gk.ltp.toFixed(1)}${gk.isLocked && Number.isFinite(gk.currentLtp) && Math.abs(gk.currentLtp - gk.ltp) >= 0.5 ? ` <span class="muted" style="font-size:9.5px;">(Now ₹${gk.currentLtp.toFixed(1)})</span>` : ''} <span class="badge ${gk.isLive ? 'b-bull' : 'b-neutral'}" style="font-size:9px;">${gk.isLocked ? '🔒 ' : ''}${gk.sourceTag}</span></div>
           <div class="muted num" style="font-size:10px;">Δ${gk.delta.toFixed(2)} · Γ${gk.gamma.toFixed(4)} · Θ${gk.theta.toFixed(1)} · IV ${gk.iv.toFixed(1)}%</div>
           <div style="margin-top:2px;display:flex;gap:3px;flex-wrap:wrap;">${volBadgeHtml}<span class="badge ${gk.oiConfirm.cls}" style="font-size:9px;" title="${escapeHtml(gk.oiConfirm.detail)}">${gk.oiConfirm.label}</span></div>`
        : `<div class="num muted">${s.refStrike} ${s.optionBias} ${volBadgeHtml}</div><div class="muted" style="font-size:10px;">Loading chain…</div>`;

      const expMoveHtml = gk
        ? `<div class="num" style="font-weight:700;">Opt E <strong>₹${gk.optEntry.toFixed(1)}</strong> · SL <span class="bear">₹${gk.optSL.toFixed(1)}</span></div>
           <div class="num bull" style="font-size:10.5px;font-weight:700;">T1 ₹${gk.optT1.toFixed(1)} / T2 ₹${gk.optT2.toFixed(1)} / T3 ₹${gk.optT3.toFixed(1)}</div>
           <div class="num muted" style="font-size:9.5px;">Risk/Lot ₹${Math.round(gk.estRiskPerLot).toLocaleString('en-IN')} · +50pt → ${gk.move50.dOpt >= 0 ? '+' : ''}₹${gk.move50.dOpt}</div>`
        : `<span class="num muted">${s.riskReward}</span>`;

      return `
        <tr>
          <td>
            <div class="num" style="font-weight:800;">${fmtISTDate(entryTimeMs)} <span class="muted" style="font-weight:500;font-size:10px;">(${fmtRelativeAge(closeTimeMs, refNow)})</span></div>
            <div class="num" style="font-size:11px;margin-top:2px;">Close ${fmtISTTime(closeTimeMs).slice(0, 5)} → <strong style="color:var(--accent);">Entry ${fmtISTTime(entryTimeMs)}</strong></div>
          </td>
          <td>
            <span class="badge ${stratBadgeCls}">${stratLbl}</span> <strong>${s.instrument}</strong>
            <div class="muted" style="font-size:10px;">${escapeHtml(s.setup)} · Q ${s.quality.label}</div>
          </td>
          <td><span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.tier} ${s.direction} (${s.optionBias})</span></td>
          <td>
            <span class="badge ${sc.cls}">${sc.label}</span>
            <div class="muted" style="font-size:10px;max-width:145px;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(sc.detail)}">${escapeHtml(sc.detail)}</div>
          </td>
          <td>${optColHtml}</td>
          <td class="num"><strong>${s.entry}</strong><div class="muted" style="font-size:10px;">LTP ${Number.isFinite(symLtp) ? symLtp.toFixed(2) : '--'}</div></td>
          <td class="num"><span class="bear">SL ${s.sl}</span><div class="bull" style="font-size:10px;">${s.t1} / ${s.t2} / ${s.t3}</div></td>
          <td>${expMoveHtml}</td>
          <td><span class="badge ${st.cls}">${st.label}</span></td>
          <td>
            <div class="flex">
              <button class="btn btn-sm" data-sig-exec="${s.id}">Exec</button>
              <button class="btn btn-sm btn-ghost" data-sig-info="${s.id}">Greeks</button>
              <button class="btn btn-sm btn-ghost" data-sig-chart="${s.id}">Chart</button>
              <button class="btn btn-sm btn-ghost" data-sig-rej="${s.id}">Skip</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    cWrap.innerHTML = visibleSigs.map((s) => {
      const st = statusOf(s);
      const sc = evaluateSignalScenario(s);
      const closeTimeMs = s.signalCloseTime || (s.timestamp + 300000);
      const entryTimeMs = s.entryTime || (closeTimeMs + 1000);
      const gk = buildSignalRealOptionGreeksPreview(s);
      return `
        <div class="panel">
          <div class="row" style="margin-bottom:5px;">
            <div>
              <span class="badge b-accent">${s.strategyTag || 'ST'}</span>
              <strong>${s.instrument}</strong>
              <span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}" style="margin-left:4px;">${s.tier} ${s.direction}</span>
            </div>
            <span class="badge ${sc.cls}">${sc.label}</span>
          </div>
          <div class="muted" style="font-size:11px;margin-bottom:5px;">
            <strong class="num" style="color:var(--text-primary);">${fmtISTDate(entryTimeMs)}</strong> · Close <strong class="num">${fmtISTTime(closeTimeMs).slice(0, 5)}</strong> → Entry <strong class="num" style="color:var(--accent);">${fmtISTTime(entryTimeMs)} IST</strong> · ${escapeHtml(s.setup)}
          </div>
          <div class="num" style="font-size:11.5px;margin-bottom:5px;">
            Spot Open <strong>${s.entry}</strong> · SL <strong class="bear">${s.sl}</strong> · T1/T2/T3 <strong class="bull">${s.t1}/${s.t2}/${s.t3}</strong>
          </div>
          ${gk ? `<div class="panel" style="background:var(--bg-subtle);padding:6px 8px;margin-bottom:7px;font-size:11px;">
            <div class="row"><strong>${gk.leg.strike} ${gk.leg.optionType} @ ₹${gk.ltp.toFixed(1)}</strong>${gk.isLocked && Number.isFinite(gk.currentLtp) && Math.abs(gk.currentLtp - gk.ltp) >= 0.5 ? ` <span class="muted num" style="font-size:10px;">(Now ₹${gk.currentLtp.toFixed(1)})</span>` : ''}<span class="badge ${gk.isLive ? 'b-bull' : 'b-neutral'}">${gk.sourceTag}</span></div>
            <div class="num muted">Δ${gk.delta.toFixed(2)} · Γ${gk.gamma.toFixed(4)} · Θ${gk.theta.toFixed(1)} · IV ${gk.iv.toFixed(1)}%</div>
            <div class="num" style="font-weight:700;">Opt Entry <strong>₹${gk.optEntry.toFixed(1)}</strong> · SL <span class="bear">₹${gk.optSL.toFixed(1)}</span> · <span class="bull">T1 ₹${gk.optT1.toFixed(1)} / T2 ₹${gk.optT2.toFixed(1)} / T3 ₹${gk.optT3.toFixed(1)}</span></div>
          </div>` : ''}
          <div class="flex">
            <button class="btn btn-sm" data-sig-exec="${s.id}">Execute (${state.workspaceMode})</button>
            <button class="btn btn-sm btn-ghost" data-sig-info="${s.id}">Greeks What-If</button>
            <button class="btn btn-sm btn-ghost" data-sig-chart="${s.id}">Chart</button>
            <button class="btn btn-sm btn-ghost" data-sig-rej="${s.id}">Skip</button>
          </div>
        </div>`;
    }).join('');

    const bindSigActions = (root) => {
      root.querySelectorAll('[data-sig-exec]').forEach((b) => { b.onclick = () => executeSignalPrompt(sigs.find((x) => x.id === b.dataset.sigExec)); });
      root.querySelectorAll('[data-sig-rej]').forEach((b) => { b.onclick = () => { state.rejectedSignalIds.add(b.dataset.sigRej); renderSignals(); }; });
      root.querySelectorAll('[data-sig-chart]').forEach((b) => {
        b.onclick = async () => {
          const sig = sigs.find((x) => x.id === b.dataset.sigChart);
          if (!sig) return;
          navigateTo('dashboard');
          await selectActiveSymbol(sig.instrument, { autoFetch: false });
          mainChart.focusTimestamp(sig.timestamp);
        };
      });
      root.querySelectorAll('[data-sig-info]').forEach((b) => {
        b.onclick = () => {
          const s = sigs.find((x) => x.id === b.dataset.sigInfo);
          if (!s) return;
          const sc = evaluateSignalScenario(s);
          const gk = buildSignalRealOptionGreeksPreview(s);
          const closeMs = s.signalCloseTime || (s.timestamp + 300000);
          const entMs = s.entryTime || (closeMs + 1000);
          const whatIfHtml = gk ? `
            <div class="whatif-box">
              <div class="row" style="margin-bottom:6px;">
                <strong style="font-size:12px;">Real Greeks Spot-Move Predictor (${gk.leg.strike} ${gk.leg.optionType} · ₹${gk.ltp.toFixed(2)})</strong>
                <span class="badge ${gk.isLive ? 'b-bull' : 'b-warn'}">${gk.sourceTag}</span>
              </div>
              <div class="grid-2" style="margin-bottom:6px;">
                <div>
                  <label class="field-lbl">Spot Move (ΔS): <strong id="wi-ds-lbl" class="num">${s.direction === 'LONG' ? '+50' : '-50'} pts</strong></label>
                  <input id="wi-ds-slider" type="range" min="-250" max="250" step="5" value="${s.direction === 'LONG' ? 50 : -50}" style="width:100%;" />
                </div>
                <div>
                  <label class="field-lbl">Hold Time (Theta): <strong id="wi-tm-lbl" class="num">15 min</strong></label>
                  <input id="wi-tm-slider" type="range" min="0" max="180" step="5" value="15" style="width:100%;" />
                </div>
              </div>
              <div id="wi-output" class="num" style="font-size:12px;font-weight:700;"></div>
            </div>` : '';

          openModal(`Signal & Greeks Analysis — ${s.instrument} (${s.direction})`, `
            <div class="panel" style="background:var(--bg-subtle);font-size:12px;">
              <strong>Scenario:</strong> <span class="badge ${sc.cls}">${sc.label}</span> — ${escapeHtml(sc.detail)}
            </div>
            <div class="grid-2" style="font-size:12px;">
              <div><span class="muted">Date &amp; Close → Entry:</span> <strong class="num">${fmtISTDate(entMs)} · ${fmtISTTime(closeMs).slice(0, 5)} → ${fmtISTTime(entMs)} IST</strong></div>
              <div><span class="muted">Strategy / Setup:</span> <strong>${s.strategyId} · ${s.setup}</strong></div>
              <div><span class="muted">Spot Open Entry / SL:</span> <strong class="num">${s.entry} / ${s.sl}</strong></div>
              <div><span class="muted">Spot Targets (T1/T2/T3):</span> <strong class="num bull">${s.t1} / ${s.t2} / ${s.t3}</strong></div>
              <div><span class="muted">ADX / ATR / RSI:</span> <strong class="num">${s.quality.adx} / ${s.quality.atr} / ${s.quality.rsi ?? '--'}</strong></div>
              <div><span class="muted">Clean Levels / VWAP:</span> <strong>${s.levelConfluence?.alignment || 'N/A'} · ${s.quality.vwapState || '--'}</strong></div>
            </div>
            ${whatIfHtml}
          `);

          if (gk) {
            const updateWhatIf = () => {
              const dS = Number(document.getElementById('wi-ds-slider')?.value) || 0;
              const holdM = Number(document.getElementById('wi-tm-slider')?.value) || 0;
              const dsL = document.getElementById('wi-ds-lbl');
              const tmL = document.getElementById('wi-tm-lbl');
              const out = document.getElementById('wi-output');
              if (dsL) dsL.textContent = `${dS >= 0 ? '+' : ''}${dS} pts (Spot ${(gk.refSpot + dS).toFixed(0)})`;
              if (tmL) tmL.textContent = `${holdM} min`;
              const p = gk.projAt(dS, holdM);
              const lotPnl = Number((p.dOpt * gk.inst.lotSize).toFixed(0));
              if (out) {
                out.innerHTML = `Expected Option LTP: <span class="${p.dOpt >= 0 ? 'bull' : 'bear'}">₹${p.px.toFixed(2)} (${p.dOpt >= 0 ? '+' : ''}₹${p.dOpt.toFixed(2)})</span> · 1 Lot (${gk.inst.lotSize} qty) Est. P&amp;L: <span class="${lotPnl >= 0 ? 'bull' : 'bear'}">${fmtINR(lotPnl, true)}</span><div class="muted" style="font-size:10.5px;font-weight:500;">Formula: Δ(${gk.delta.toFixed(2)})×(${dS}) + ½Γ(${gk.gamma.toFixed(4)})×(${dS})² + Θ(${gk.theta.toFixed(1)})×(${holdM}/375)</div>`;
              }
            };
            document.getElementById('wi-ds-slider')?.addEventListener('input', updateWhatIf);
            document.getElementById('wi-tm-slider')?.addEventListener('input', updateWhatIf);
            updateWhatIf();
          }
        };
      });
    };
    bindSigActions(tbody);
    bindSigActions(cWrap);
  }

  // Subtab 1B: Signal Prediction vs. Actual Outcome & Greeks Effectiveness Scorecard (Lives inside renderSignals -> Instant Refresh!)
  const scKpis = document.getElementById('sig-scorecard-kpis');
  const scTbody = document.getElementById('sig-scorecard-tbody');
  const scBanner = document.getElementById('sc-period-banner');
  const scVerdict = document.getElementById('sc-verdict-banner');
  const scBreak = document.getElementById('sc-breakdown-grid');

  if (scKpis && scTbody) {
    const evalBars = isDemoActive() ? demoEngine.getVisibleBars() : (state.barsBySymbol.get(state.activeSymbol)?.bars5m || []);
    const allRawSigs = stRes?.signals || [];
    const instObj = getInstrumentBySymbol(state.activeSymbol) || getInstrumentBySymbol('NIFTY');

    const strategyFilter = document.getElementById('sc-strat-filter')?.value || 'ALL';
    const periodFilter = document.getElementById('sc-period-filter')?.value || 'ALL';
    const exitRule = document.getElementById('sc-exit-rule')?.value || 'BOOK_T1';
    const executionLens = document.getElementById('sc-exec-lens')?.value || 'SINGLE_OPT';
    const targetDelta = Number(document.getElementById('sc-target-delta')?.value) || 0.55;
    const ivInp = document.getElementById('sc-iv-input');
    const liveVix = state.marketQuotes.get('INDIAVIX')?.ltp;
    if (ivInp && !ivInp.dataset.userEdited && Number.isFinite(liveVix) && liveVix >= 8 && liveVix <= 50) {
      ivInp.value = liveVix.toFixed(1);
    }
    const ivPct = Math.max(7, Math.min(60, Number(ivInp?.value) || 14.5));
    const lots = Math.max(1, Number(document.getElementById('sc-lots-input')?.value) || 1);

    const scRes = evaluateSignalsPredictionVsActual(allRawSigs, evalBars, {
      eodSquareOff: true,
      strategyFilter,
      periodFilter,
      exitRule,
      executionLens,
      symbol: state.activeSymbol,
      lotSize: instObj?.lotSize || 65,
      strikeStep: instObj?.strikeStep || 50,
      lots,
      ivPct,
      targetDelta,
      brokeragePerOrder: activeExec().riskCfg?.brokeragePerOrder ?? 20,
      sttAndTaxesPct: activeExec().riskCfg?.sttAndTaxesPct ?? 0.0015
    });

    state.lastScorecardResult = scRes;
    const pi = scRes.periodInfo;
    const sm = scRes.summary;
    const vd = scRes.verdict;
    const lensName = executionLens === 'CREDIT_SPREAD' ? 'Credit Spread (+Theta)' : executionLens === 'DEBIT_SPREAD' ? 'Debit Spread (Hedged)' : `Single Option Buyer (${targetDelta.toFixed(2)}Δ)`;

    if (scBanner) {
      scBanner.innerHTML = pi.fromTime
        ? `<span style="color:var(--accent);">${pi.symbol}</span> · ${fmtISTDateTime(pi.fromTime)} → ${fmtISTDateTime(pi.toTime)} IST · <strong>${pi.tradingDays} Trading Day(s)</strong> (${pi.barsCount.toLocaleString('en-IN')} 5m bars) · ${lots} Lot (${pi.qty} qty) · IV ${ivPct}%`
        : `${pi.symbol} · No 5m bars loaded yet — switch Period or tap <strong>Fetch &amp; Evaluate</strong>.`;
    }

    if (scVerdict) {
      const gradeStyle = vd.badgeCls === 'b-bull' ? 'background:var(--bull-soft);color:var(--bull-text);border:1.5px solid var(--bull-border);'
        : vd.badgeCls === 'b-accent' ? 'background:var(--accent-soft);color:var(--accent);border:1.5px solid var(--accent-border);'
        : vd.badgeCls === 'b-bear' ? 'background:var(--bear-soft);color:var(--bear-text);border:1.5px solid var(--bear-border);'
        : 'background:var(--warn-soft);color:var(--warn-text);border:1.5px solid var(--warn-border);';
      scVerdict.innerHTML = `
        <div class="flex" style="gap:12px;align-items:center;min-width:0;flex:1;">
          <div class="sc-grade-badge num" style="${gradeStyle}">${vd.grade}</div>
          <div style="min-width:0;">
            <div style="font-size:13px;font-weight:800;">${escapeHtml(vd.title)}</div>
            <div class="muted" style="font-size:11.5px;margin-top:2px;">${escapeHtml(vd.detail)}</div>
          </div>
        </div>
        <span class="badge ${vd.badgeCls}">${lensName}</span>`;
    }

    scKpis.innerHTML = [
      { lbl: 'True Option Net P&L', val: fmtINR(sm.totalOptionNetINR, true), cls: sm.totalOptionNetINR >= 0 ? 'bull' : 'bear', sub: `Gross ${fmtINR(sm.totalOptionGrossINR, true)} · ${lots}L (${pi.qty} qty)` },
      { lbl: 'Spot Exit Win → Option Win', val: `${sm.spotExitWinPct}% → ${sm.optionNetWinPct}%`, cls: sm.optionNetWinPct >= 50 ? 'bull' : 'warn', sub: `${sm.optionWins}W / ${sm.optionLosses}L · T1 touched ${sm.accuracyPct}%` },
      { lbl: 'Option Profit Factor', val: String(sm.optionProfitFactor), cls: sm.optionProfitFactor >= 1.5 ? 'bull' : sm.optionProfitFactor < 1 ? 'bear' : 'warn', sub: `Avg Option ROI ${sm.avgOptionRoiPct >= 0 ? '+' : ''}${sm.avgOptionRoiPct}%` },
      { lbl: 'Theta Decay Impact', val: fmtINR(sm.totalThetaBurnINR, true), cls: sm.totalThetaBurnINR >= 0 ? 'bull' : 'bear', sub: executionLens === 'CREDIT_SPREAD' ? 'Positive Theta tailwind' : 'Time + IV decay burn' },
      { lbl: 'Theta Traps (Spot W / Opt L)', val: String(sm.thetaTrapCount), cls: sm.thetaTrapCount > 0 ? 'warn' : 'bull', sub: 'Spot won, Greeks/costs lost' },
      { lbl: '2026 STT (0.15%) + Brok', val: fmtINR(-sm.totalCostsINR), cls: 'muted', sub: `${sm.total} signals (${sm.resolved} done · ${sm.active} open)` },
      { lbl: 'Spot Milestones (T1/T2/T3/SL)', val: `${sm.t1PlusHits}/${sm.t2PlusHits}/${sm.t3Hits}/${sm.slHits}`, sub: `Spot Net ${sm.netActualPts >= 0 ? '+' : ''}${sm.netActualPts} pts` },
      { lbl: 'Avg Spot MFE / MAE', val: `+${sm.avgMfePts} / -${sm.avgMaePts}`, cls: sm.avgMfePts > sm.avgMaePts ? 'bull' : 'bear', sub: `Dir Accuracy ${sm.dirWinPct}%` }
    ].map((k) => `<div class="kpi-card"><div class="kpi-lbl">${k.lbl}</div><div class="kpi-val num ${k.cls || ''}">${k.val}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');


    const wiPanel = document.getElementById('sc-whatif-exit-panel');
    if (wiPanel) {
      const wiRows = evaluateWhatIfExitComparison(allRawSigs, evalBars, {
        eodSquareOff: true, periodFilter, executionLens, symbol: state.activeSymbol,
        lotSize: instObj?.lotSize || 65, strikeStep: instObj?.strikeStep || 50,
        lots, ivPct, targetDelta,
        brokeragePerOrder: activeExec().riskCfg?.brokeragePerOrder ?? 20,
        sttAndTaxesPct: activeExec().riskCfg?.sttAndTaxesPct ?? 0.0015
      });
      const fmtCell = (s) => `
        <div class="num" style="font-weight:800;">
          <span class="${s.optionNetWinPct >= 48 ? 'bull' : 'warn'}">${s.optionNetWinPct}%</span>
          <span class="muted" style="font-weight:500;font-size:10px;">(Spot ${s.spotExitWinPct}%)</span>
        </div>
        <div class="num ${s.totalOptionNetINR >= 0 ? 'bull' : 'bear'}" style="font-size:11px;font-weight:800;">${fmtINR(s.totalOptionNetINR, true)}</div>
        <div class="muted num" style="font-size:9.5px;">PF ${s.optionProfitFactor} · Θ ${fmtINR(s.totalThetaBurnINR, true)}</div>`;

      wiPanel.innerHTML = `
        <div class="row" style="margin-bottom:6px;flex-wrap:wrap;gap:6px;">
          <strong style="font-size:12px;">What-If Exit Comparison: Close All at T1/SL vs 50% T1 + Trail vs Full Trail</strong>
          <span class="muted" style="font-size:10.5px;">Combined &amp; Strategy-Wise · After Real Greeks Theta + 0.15% STT (${lots}L)</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Sigs</th>
                <th>Book 100% at T1 / SL</th>
                <th>50% at T1 + Trail 50%</th>
                <th>Full Trail (T1→BE, T2→T1)</th>
              </tr>
            </thead>
            <tbody>
              ${wiRows.map((w) => `
                <tr style="${w.id === 'ALL' ? 'background:var(--bg-subtle);font-weight:700;' : ''}">
                  <td><strong>${escapeHtml(w.label)}</strong></td>
                  <td class="num">${w.count}</td>
                  <td>${fmtCell(w.t1Book)}</td>
                  <td>${fmtCell(w.partialT1)}</td>
                  <td>${fmtCell(w.fullTrail)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }

    if (scBreak) {
      const renderMiniTable = (title, items) => `
        <div class="panel" style="padding:8px 10px;">
          <div style="font-size:11.5px;font-weight:800;margin-bottom:6px;">${title}</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Bucket</th><th>Sigs</th><th>Spot T1+</th><th>Opt Net Win</th><th>Option Net ₹</th></tr></thead>
              <tbody>
                ${items.length ? items.map((x) => `
                  <tr>
                    <td><strong>${escapeHtml(x.key)}</strong></td>
                    <td class="num">${x.count}</td>
                    <td class="num">${x.t1Pct}%</td>
                    <td class="num ${x.optWinPct >= 50 ? 'bull' : 'bear'}" style="font-weight:700;">${x.optWinPct}%</td>
                    <td class="num ${x.optNetINR >= 0 ? 'bull' : 'bear'}" style="font-weight:800;">${fmtINR(x.optNetINR, true)}</td>
                  </tr>`).join('') : '<tr><td colspan="5" class="muted">No signals in period.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>`;
      scBreak.innerHTML = renderMiniTable('Effectiveness by Strategy (ST vs ORB vs VWAP)', scRes.byStrategy || []) + renderMiniTable('Effectiveness by Signal Setup (After Greeks)', scRes.bySetup) + renderMiniTable('Effectiveness by Market Session Hour (IST)', scRes.bySession);
    }

    if (!scRes.rows.length) {
      scTbody.innerHTML = '<tr><td colspan="10" class="muted">No confirmed signals in the selected period &amp; strategy. Select a longer Period (30D / 90D / 1Y) to auto-fetch Upstox history.</td></tr>';
    } else {
      scTbody.innerHTML = scRes.rows.slice(0, 150).map((r) => `
        <tr>
          <td class="num"><strong>${fmtISTDateTime(r.entryTime || r.timestamp)}</strong><div class="muted" style="font-size:10px;">Entry (Next Open)</div></td>
          <td>
            <div class="flex" style="gap:4px;">
              <span class="badge b-accent">${r.strategyTag || 'ST'}</span>
              <span class="badge ${r.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${r.tier} ${r.setup}</span>
              ${r.isThetaTrap ? '<span class="badge b-warn" title="Spot moved favorably, but Theta decay & costs turned Option net negative">THETA TRAP</span>' : ''}
            </div>
            <div class="num" style="font-size:11px;font-weight:700;margin-top:2px;">${escapeHtml(r.optContract)}</div>
            <div class="muted num" style="font-size:10px;">DTE ${r.dteEntry}d · Δ${r.optDelta} · Θ ${r.optThetaDay >= 0 ? '+' : ''}${r.optThetaDay}/d</div>
          </td>
          <td class="num">
            E <strong>${r.predictedEntry}</strong> · SL <span class="bear">${r.predictedSL}</span>
            <div class="bull" style="font-size:10px;">T1 ${r.predictedT1} / T2 ${r.predictedT2} / T3 ${r.predictedT3}</div>
          </td>
          <td>
            <span class="badge ${r.badgeCls}">${r.outcome}</span>
            <div class="num ${r.actualPts >= 0 ? 'bull' : 'bear'}" style="font-size:10.5px;font-weight:700;margin-top:2px;">${r.actualPts >= 0 ? '+' : ''}${r.actualPts} pts (${r.actualR >= 0 ? '+' : ''}${r.actualR}R)</div>
          </td>
          <td class="num">
            <strong>₹${r.optEntryPx.toFixed(1)} → ₹${r.optExitPx.toFixed(1)}</strong>
            <div class="${r.optGrossPts >= 0 ? 'bull' : 'bear'}" style="font-size:10px;">${r.optGrossPts >= 0 ? '+' : ''}${r.optGrossPts.toFixed(1)} opt pts</div>
          </td>
          <td class="num">
            <span class="${r.thetaBurnINR >= 0 ? 'bull' : 'bear'}">Θ ${fmtINR(r.thetaBurnINR, true)}</span>
            <div class="muted" style="font-size:10px;">Chg -₹${Math.round(r.optCostsINR)}</div>
          </td>
          <td class="num ${r.optNetINR >= 0 ? 'bull' : 'bear'}" style="font-weight:800;">
            ${fmtINR(r.optNetINR, true)}
            <div style="font-size:10px;">${r.optRoiPct >= 0 ? '+' : ''}${r.optRoiPct}% ROI</div>
          </td>
          <td class="num"><span class="bull">+${r.mfePts}</span> / <span class="bear">-${r.maePts}</span></td>
          <td class="num muted">${r.durationMin}m${r.timeToT1Min != null ? `<div class="bull" style="font-size:10px;">T1 in ${r.timeToT1Min}m</div>` : ''}</td>
          <td><button class="btn btn-sm btn-ghost" data-sc-chart="${r.timestamp}" data-sc-sym="${r.instrument}">Chart</button></td>
        </tr>`).join('');

      scTbody.querySelectorAll('[data-sc-chart]').forEach((b) => {
        b.onclick = async () => {
          navigateTo('dashboard');
          await selectActiveSymbol(b.dataset.scSym, { autoFetch: false });
          mainChart.focusTimestamp(Number(b.dataset.scChart));
        };
      });
    }
  }

  const pb = isDemoActive() ? demoEngine.playbook : state.playbook;
  const sw = isDemoActive() ? demoEngine.swings : state.swings;

  document.getElementById('playbook-list').innerHTML = (!state.engines.cleanLevelsIntraday || !pb)
    ? '<div class="muted" style="font-size:12px;">Intraday Playbook disabled or awaiting daily OHLC for active symbol.</div>'
    : pb.setups.map((s) => `
        <div class="row" style="padding:8px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
          <div>
            <span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.direction}</span>
            <strong style="margin-left:5px;">${s.title}</strong>
            <div class="muted" style="font-size:11px;">${s.confirmation} · R:R ${s.rr}</div>
          </div>
          <div class="num" style="text-align:right;font-size:11.5px;">Entry <strong>${s.entry}</strong> · SL <span class="bear">${s.sl}</span><br/>T1 ${s.t1} · T2 ${s.t2} · T3 ${s.t3}</div>
        </div>`).join('');

  document.getElementById('swing-list').innerHTML = (!state.engines.cleanLevelsSwing || !sw?.length)
    ? '<div class="muted" style="font-size:12px;">Swing Engine disabled or awaiting daily OHLC for active symbol.</div>'
    : sw.map((s) => `
        <div class="row" style="padding:8px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
          <div>
            <span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.direction}</span>
            <strong style="margin-left:5px;">${s.title}</strong>
            <div class="muted" style="font-size:11px;">${s.zone} · ${s.confirmation} · R:R ${s.rr}</div>
          </div>
          <div class="num" style="text-align:right;font-size:11.5px;">Zone <strong>${s.entryLow}–${s.entryHigh}</strong> · SL <span class="bear">${s.sl}</span><br/>TP1 ${s.tp1} · TP2 ${s.tp2}</div>
        </div>`).join('');
}

// ---------- PAGE 4: OPEN TRADES WORKSPACE ----------
function syncMobileTradesBadge() {
  const b = document.getElementById('mob-trades-badge');
  if (!b) return;
  const cnt = activeTM().getOpenTrades().length;
  b.textContent = String(cnt);
  b.classList.toggle('hidden', cnt === 0);
}

function renderOpenTrades() {
  const tm = activeTM();
  const ex = activeExec();
  const open = tm.getOpenTrades();
  document.getElementById('trades-rev-badge').textContent = `Auto-Reversal: ${ex.autoReversalEnabled ? 'ON' : 'OFF'}`;
  document.getElementById('open-trades-count').textContent = `${open.length} active (${state.workspaceMode})`;
  syncMobileTradesBadge();

  const tbody = document.getElementById('open-trades-tbody');
  const mobBox = document.getElementById('open-trades-mobile-cards');

  const bindTradeActionHandlers = (root) => {
    if (!root) return;
    root.querySelectorAll('[data-trd-sl]').forEach((b) => {
      b.onclick = () => {
        const t = open.find((x) => x.tradeId === b.dataset.trdSl);
        if (!t) return;

        // Neutral Iron Condor Range Editor
        if (t.structureType === 'SPREAD' && t.spreadMeta?.bias === 'NEUTRAL' && t.spotTracking) {
          openModal(`Modify Spread Range — ${t.instrument}`, `
            <div class="grid-2" style="gap:10px;">
              <div><label class="field-lbl">Lower Spot Guardrail</label><input id="mod-rng-lo" type="number" step="0.05" class="inp num" value="${t.spotTracking.rangeLowerSL}" /></div>
              <div><label class="field-lbl">Upper Spot Guardrail</label><input id="mod-rng-hi" type="number" step="0.05" class="inp num" value="${t.spotTracking.rangeUpperSL}" /></div>
            </div>
          `, `<button id="btn-mod-save-levels" class="btn btn-sm btn-bull">Save Range Guardrails</button><button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Cancel</button>`);
          document.getElementById('btn-mod-save-levels')?.addEventListener('click', () => {
            const res = tm.modifyTradeLevels(t.tradeId, {
              rangeLowerSL: document.getElementById('mod-rng-lo')?.value,
              rangeUpperSL: document.getElementById('mod-rng-hi')?.value
            });
            if (!res.ok) { alert(res.reason); return; }
            closeModal('modal-generic');
            showToast({ type: 'SL_TO_COST', title: 'Range SL Updated', body: `${t.underlying}: ${t.spotTracking.rangeLowerSL} – ${t.spotTracking.rangeUpperSL}` });
            renderAll();
          });
          return;
        }

        const isSpotTracked = Boolean(t.spotTracking);
        const spotLtp = isSpotTracked ? (state.marketQuotes.get(t.underlying)?.ltp ?? t.spotTracking.lastSpot ?? t.spotTracking.spotEntry) : null;
        const optLtp = getTradeMarkPrice(t);
        const dirLbl = isSpotTracked ? (t.underlyingDirection || (t.optionType === 'PE' ? 'SHORT' : t.direction)) : t.direction;

        openModal(`Modify SL & Targets — ${t.instrument}`, `
          <div class="panel" style="background:var(--bg-subtle);padding:8px 10px;margin-bottom:10px;font-size:11.5px;">
            <div class="row">
              <span><strong>${t.instrument}</strong> · <span class="badge ${dirLbl === 'LONG' ? 'b-bull' : 'b-bear'}">${isSpotTracked ? 'Spot ' + dirLbl : dirLbl}</span></span>
              <span class="num">${isSpotTracked ? `${t.underlying} Spot: <strong>${Number(spotLtp).toFixed(2)}</strong> · ` : ''}Opt LTP: <strong>₹${Number(optLtp).toFixed(2)}</strong></span>
            </div>
          </div>
          ${isSpotTracked ? `
            <div class="grid-2" style="gap:8px;margin-bottom:8px;">
              <div><label class="field-lbl">Spot Stop-Loss (SL)</label><input id="mod-spot-sl" type="number" step="0.05" class="inp num" value="${t.spotTracking.currentSpotSL}" /></div>
              <div><label class="field-lbl">Spot Target 1 (T1)</label><input id="mod-spot-t1" type="number" step="0.05" class="inp num" value="${t.spotTracking.spotTargets?.t1 ?? ''}" /></div>
              <div><label class="field-lbl">Spot Target 2 (T2)</label><input id="mod-spot-t2" type="number" step="0.05" class="inp num" value="${t.spotTracking.spotTargets?.t2 ?? ''}" /></div>
              <div><label class="field-lbl">Spot Target 3 (T3)</label><input id="mod-spot-t3" type="number" step="0.05" class="inp num" value="${t.spotTracking.spotTargets?.t3 ?? ''}" /></div>
            </div>
            <div id="mod-opt-preview" class="muted num" style="font-size:11px;margin-bottom:6px;">Projected Option levels will update as you type…</div>
          ` : `
            <div class="grid-2" style="gap:8px;">
              <div><label class="field-lbl">Stop-Loss (SL)</label><input id="mod-opt-sl" type="number" step="0.05" class="inp num" value="${t.currentSL}" /></div>
              <div><label class="field-lbl">Target 1 (T1)</label><input id="mod-opt-t1" type="number" step="0.05" class="inp num" value="${t.targets?.t1 ?? ''}" /></div>
              <div><label class="field-lbl">Target 2 (T2)</label><input id="mod-opt-t2" type="number" step="0.05" class="inp num" value="${t.targets?.t2 ?? ''}" /></div>
              <div><label class="field-lbl">Target 3 (T3)</label><input id="mod-opt-t3" type="number" step="0.05" class="inp num" value="${t.targets?.t3 ?? ''}" /></div>
            </div>
          `}
        `, `<button id="btn-mod-save-levels" class="btn btn-sm btn-bull">Save SL &amp; Targets</button><button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Cancel</button>`);

        const calcProjOpt = (spotTarget) => {
          const sNum = Number(spotTarget);
          if (!Number.isFinite(sNum) || !Number.isFinite(spotLtp)) return null;
          const dS = sNum - spotLtp;
          const dlt = Number.isFinite(t.greeks?.delta) ? t.greeks.delta : (dirLbl === 'LONG' ? 0.52 : -0.52);
          const gam = Number.isFinite(t.greeks?.gamma) ? t.greeks.gamma : 0;
          return Math.max(0.5, Number((optLtp + dlt * dS + 0.5 * gam * dS * dS).toFixed(2)));
        };

        const updatePreview = () => {
          const pv = document.getElementById('mod-opt-preview');
          if (!pv || !isSpotTracked) return;
          const pSL = calcProjOpt(document.getElementById('mod-spot-sl')?.value);
          const pT1 = calcProjOpt(document.getElementById('mod-spot-t1')?.value);
          const pT2 = calcProjOpt(document.getElementById('mod-spot-t2')?.value);
          const pT3 = calcProjOpt(document.getElementById('mod-spot-t3')?.value);
          pv.innerHTML = `Est. Option Levels: SL <strong class="bear">₹${pSL ?? '--'}</strong> · T1 <strong class="bull">₹${pT1 ?? '--'}</strong> · T2 <strong class="bull">₹${pT2 ?? '--'}</strong> · T3 <strong class="bull">₹${pT3 ?? '--'}</strong>`;
        };
        if (isSpotTracked) {
          ['mod-spot-sl', 'mod-spot-t1', 'mod-spot-t2', 'mod-spot-t3'].forEach((id) => {
            document.getElementById(id)?.addEventListener('input', updatePreview);
          });
          updatePreview();
        }

        document.getElementById('btn-mod-save-levels')?.addEventListener('click', () => {
          const payload = isSpotTracked
            ? {
                spotSL: document.getElementById('mod-spot-sl')?.value,
                spotT1: document.getElementById('mod-spot-t1')?.value,
                spotT2: document.getElementById('mod-spot-t2')?.value,
                spotT3: document.getElementById('mod-spot-t3')?.value,
                optSL: calcProjOpt(document.getElementById('mod-spot-sl')?.value),
                optT1: calcProjOpt(document.getElementById('mod-spot-t1')?.value),
                optT2: calcProjOpt(document.getElementById('mod-spot-t2')?.value),
                optT3: calcProjOpt(document.getElementById('mod-spot-t3')?.value),
                currentSpot: spotLtp
              }
            : {
                optSL: document.getElementById('mod-opt-sl')?.value,
                optT1: document.getElementById('mod-opt-t1')?.value,
                optT2: document.getElementById('mod-opt-t2')?.value,
                optT3: document.getElementById('mod-opt-t3')?.value,
                currentOptLtp: optLtp
              };
          const res = tm.modifyTradeLevels(t.tradeId, payload);
          if (!res.ok) { alert(`Modification Rejected: ${res.reason}`); return; }
          closeModal('modal-generic');
          showToast({ type: 'SL_TO_COST', title: 'SL & Targets Updated', body: `${t.instrument} updated & synced.` });
          renderAll();
        });
      };
    });

    root.querySelectorAll('[data-trd-tick]').forEach((b) => {
      b.onclick = async () => {
        const t = open.find((x) => x.tradeId === b.dataset.trdTick);
        if (!t) return;
        if (t.structureType === 'SPREAD') {
          const curSpot = state.marketQuotes.get(t.underlying)?.ltp ?? t.spotTracking?.lastSpot ?? t.underlyingEntryRef;
          const val = prompt(`Simulate ${t.underlying} SPOT tick on SPREAD ${t.instrument}\n(Tests Virtual Spread Bracket: 60% MaxP / 1.5x Credit SL / Spot SL):`, String(curSpot));
          if (!val) return;
          const sPx = Number(val);
          if (!Number.isFinite(sPx)) return;
          const spMark = markSpreadTrade(t, null, sPx);
          await ex.evaluateSpreadTick(t.tradeId, sPx, spMark);
        } else if (t.spotTracking) {
          const curSpot = state.marketQuotes.get(t.underlying)?.ltp ?? t.spotTracking.lastSpot ?? t.spotTracking.spotEntry;
          const val = prompt(`Simulate ${t.underlying} SPOT tick on ${t.instrument}\n(Spot SL: ${t.spotTracking.currentSpotSL} · Spot T1/T2/T3: ${t.spotTracking.spotTargets.t1}/${t.spotTracking.spotTargets.t2}/${t.spotTracking.spotTargets.t3}):`, String(curSpot));
          if (!val) return;
          const sPx = Number(val);
          const optMark = lookupOptionMarkPrice(t, sPx);
          ex.evaluateSpotAndOptionTick(t.tradeId, sPx, optMark);
        } else {
          const val = prompt(`Evaluate price tick on ${t.instrument} (tests T1→Cost, T2→T1, T3/SL exit):`, String(getTradeMarkPrice(t)));
          if (!val) return;
          t.lastMarkedPrice = Number(val);
          ex.evaluatePriceTick(t.tradeId, Number(val));
        }
        renderAll();
      };
    });

    root.querySelectorAll('[data-trd-info]').forEach((b) => {
      b.onclick = () => showTradeDetailModal(open.find((x) => x.tradeId === b.dataset.trdInfo));
    });

    root.querySelectorAll('[data-trd-exit]').forEach((b) => {
      b.onclick = async () => {
        const t = open.find((x) => x.tradeId === b.dataset.trdExit);
        if (!t) return;
        if (!confirm(`Confirm full exit of ${t.instrument} (Qty ${t.remainingQuantity})?`)) return;
        const res = await ex.exitPosition(t.tradeId, getTradeMarkPrice(t), 'MANUAL_EXIT');
        if (!res.ok) alert(`Exit failed: ${res.reason}`);
        renderAll();
      };
    });
  };

  if (!open.length) {
    tbody.innerHTML = '<tr><td colspan="13" class="muted">No open positions in current mode. Execute a confirmed signal from Live Signals, Option Chain, or Demo playback.</td></tr>';
    if (mobBox) mobBox.innerHTML = '<div class="panel muted" style="font-size:12px;text-align:center;padding:18px;">No open positions in ' + state.workspaceMode + ' mode.<br/>Tap <strong>Options</strong> or <strong>Signals</strong> below to place a trade.</div>';
  } else {
    tbody.innerHTML = open.map((t) => {
      const ltp = getTradeMarkPrice(t);
      const upnl = tm.calcUnrealizedPnL(t, ltp);
      const m = t.achievedMilestones || {};
      return `
        <tr>
          <td><strong>${t.instrument}</strong><div class="muted" style="font-size:10px;">${t.executionMode || state.workspaceMode} · ${t.structureType === 'SPREAD' ? (t.spreadMeta?.isCredit ? 'CREDIT SPREAD' : 'DEBIT SPREAD') : 'SINGLE OPT'} · ${t.quantityMode || 'FIXED'}</div>${t.structureType === 'SPREAD' && t.legs?.length ? `<div class="spread-legs-strip">${t.legs.map((l) => `<span class="spread-leg-chip ${l.side === 'BUY' ? 'is-buy' : 'is-sell'} num">${l.side} ${l.strike}${l.optionType}</span>`).join('')}</div>` : ''}</td>
          <td>${t.strategyId}</td>
          <td><span class="badge ${t.structureType === 'SPREAD' ? 'b-spread' : (t.direction === 'LONG' ? 'b-bull' : 'b-bear')}">${t.direction}</span></td>
          <td class="num">${t.originalEntry} / ${t.averagePrice ?? t.originalEntry}</td>
          <td class="num" data-live-ltp="${t.tradeId}">₹${Number.isFinite(ltp) ? ltp.toFixed(2) : '--'}</td>
          <td class="num">${t.remainingQuantity} / ${t.executedQuantity}</td>
          <td class="num ${upnl >= 0 ? 'bull' : 'bear'}" data-live-upnl="${t.tradeId}" style="font-weight:700;">${fmtINR(upnl, true)}</td>
          <td class="num muted">${t.spotTracking ? `Spot ${t.spotTracking.initialSpotSL}` : t.initialSL}${t.greeks ? `<div style="font-size:9.5px;">Δ${Number(t.greeks.delta).toFixed(2)} Θ${Number(t.greeks.theta).toFixed(1)}</div>` : ''}</td>
          <td class="num bear" style="font-weight:700;">${t.spotTracking ? `Spot ${t.spotTracking.currentSpotSL}` : t.currentSL}${t.spotTracking ? `<div class="muted" style="font-size:9.5px;">Opt ${t.currentSL}</div>` : ''}</td>
          <td class="num">${t.spotTracking ? `${t.spotTracking.spotTargets.t1}/${t.spotTracking.spotTargets.t2}/${t.spotTracking.spotTargets.t3}<div class="muted" style="font-size:9.5px;">Spot Targets</div>` : `${t.targets.t1} / ${t.targets.t2} / ${t.targets.t3}`}</td>
          <td>
            <div class="tp-stepper">
              <span class="tp-step ${m.t1 ? 'hit' : ''}">T1${m.t1 ? '✓' : ''}</span>
              <span class="tp-step ${m.t2 ? 'hit' : ''}">T2${m.t2 ? '✓' : ''}</span>
              <span class="tp-step ${m.t3 ? 'hit' : ''}">T3${m.t3 ? '✓' : ''}</span>
            </div>
          </td>
          <td><span class="badge ${t.status === 'REVERSAL_PENDING' ? 'b-warn' : 'b-bull'}">${t.status}</span></td>
          <td>
            <div class="flex">
              <button class="btn btn-sm btn-ghost" data-trd-sl="${t.tradeId}">Mod SL / TP</button>
              <button class="btn btn-sm btn-ghost" data-trd-tick="${t.tradeId}">Tick</button>
              <button class="btn btn-sm btn-ghost" data-trd-info="${t.tradeId}">Orders</button>
              <button class="btn btn-sm btn-bear" data-trd-exit="${t.tradeId}">Exit</button>
            </div>
          </td>
        </tr>`;
    }).join('');
    bindTradeActionHandlers(tbody);

    // Real Broker Mobile Position Cards (Kite/Dhan/Sahi UX)
    if (mobBox) {
      mobBox.innerHTML = open.map((t) => {
        const ltp = getTradeMarkPrice(t);
        const upnl = tm.calcUnrealizedPnL(t, ltp);
        const m = t.achievedMilestones || {};
        const slDisp = t.spotTracking ? `Spot ${t.spotTracking.currentSpotSL}` : `₹${t.currentSL}`;
        const tDisp = t.spotTracking
          ? `${t.spotTracking.spotTargets.t1} / ${t.spotTracking.spotTargets.t2} / ${t.spotTracking.spotTargets.t3}`
          : `${t.targets.t1} / ${t.targets.t2} / ${t.targets.t3}`;
        return `
          <div class="pos-card">
            <div class="pos-card-top">
              <div>
                <div class="flex" style="gap:5px;">
                  <strong style="font-size:13.5px;">${t.instrument}</strong>
                  <span class="badge ${t.structureType === 'SPREAD' ? 'b-spread' : (t.direction === 'LONG' ? 'b-bull' : 'b-bear')}">${t.direction}</span>
                  <span class="badge ${t.status === 'REVERSAL_PENDING' ? 'b-warn' : 'b-neutral'}">${t.status}</span>
                </div>
                <div class="muted" style="font-size:10.5px;margin-top:2px;">
                  Qty <strong class="num">${Number.isFinite(Number(t.remainingQuantity)) ? t.remainingQuantity : '--'}/${Number.isFinite(Number(t.executedQuantity)) ? t.executedQuantity : '--'}</strong> · ${t.executionMode || state.workspaceMode}${t.greeks ? ` · Δ${Number(t.greeks.delta).toFixed(2)} Θ${Number(t.greeks.theta).toFixed(1)}` : ''}
                </div>
              </div>
              <div class="pos-card-pnl num">
                <div class="${upnl >= 0 ? 'bull' : 'bear'}" data-live-upnl="${t.tradeId}">${fmtINR(upnl, true)}</div>
                <div class="muted" style="font-size:10px;font-weight:600;">LTP <span data-live-ltp="${t.tradeId}">₹${Number.isFinite(ltp) ? ltp.toFixed(2) : '--'}</span></div>
              </div>
            </div>
            <div class="pos-card-grid num">
              <div><span class="lbl">Avg Entry</span>₹${Number.isFinite(Number(t.originalEntry)) ? Number(t.originalEntry).toFixed(2) : '--'}</div>
              <div><span class="lbl">Current SL</span><span class="bear" style="font-weight:700;">${slDisp}</span></div>
              <div><span class="lbl">Milestones</span>
                <div class="tp-stepper">
                  <span class="tp-step ${m.t1 ? 'hit' : ''}">T1</span>
                  <span class="tp-step ${m.t2 ? 'hit' : ''}">T2</span>
                  <span class="tp-step ${m.t3 ? 'hit' : ''}">T3</span>
                </div>
              </div>
              <div style="grid-column:1/-1;"><span class="lbl">${t.structureType === 'SPREAD' ? `Spread Payoff (MaxP ₹${Math.round(t.spreadMeta?.maxProfitTotal || 0)} · MaxL ₹${Math.round(t.spreadMeta?.maxLossTotal || 0)} · ${t.lastProfitPctOfMax ?? 0}% MaxP)` : (t.spotTracking ? 'Spot Targets (T1 / T2 / T3)' : 'Targets (T1 / T2 / T3)')}</span>${t.structureType === 'SPREAD' && t.legs?.length ? `<div class="spread-legs-strip">${t.legs.map((l) => `<span class="spread-leg-chip ${l.side === 'BUY' ? 'is-buy' : 'is-sell'} num">${l.side} ${l.strike}${l.optionType} @₹${l.entryPrice}→${(l.lastLtp ?? l.entryPrice).toFixed(1)}</span>`).join('')}</div>` : tDisp}</div>
            </div>
            <div class="pos-card-actions">
              <button class="btn btn-sm btn-ghost" data-trd-sl="${t.tradeId}">Mod SL / TP</button>
              <button class="btn btn-sm btn-ghost" data-trd-tick="${t.tradeId}">Tick</button>
              <button class="btn btn-sm btn-ghost" data-trd-info="${t.tradeId}">Orders</button>
              <button class="btn btn-sm btn-bear" data-trd-exit="${t.tradeId}">Exit</button>
            </div>
          </div>`;
      }).join('');
      bindTradeActionHandlers(mobBox);
    }
  }

  const lBody = document.getElementById('exec-logs-tbody');
  lBody.innerHTML = ex.executionLogs.length
    ? ex.executionLogs.slice(0, 60).map((l) => `
        <tr>
          <td class="num muted">${fmtISTDateTime(l.timestamp)}</td>
          <td><span class="badge ${l.mode === 'LIVE' ? 'b-live' : l.mode === 'DEMO' ? 'b-demo' : 'b-accent'}">${l.mode}</span></td>
          <td><span class="badge ${l.level === 'ERROR' ? 'b-bear' : l.level === 'WARN' ? 'b-warn' : 'b-neutral'}">${l.level}</span></td>
          <td><strong>${l.action}</strong></td>
          <td style="white-space:normal;">${escapeHtml(l.message)}</td>
        </tr>`).join('')
    : '<tr><td colspan="5" class="muted">No execution events recorded yet.</td></tr>';
}

function showTradeDetailModal(t) {
  if (!t) return;
  const execs = (t.executions || []).map((e) => `
    <tr><td class="num">${fmtISTDateTime(e.time)}</td><td class="num">${e.orderId}</td><td>${e.side}</td><td class="num">${e.qty}</td><td class="num">${e.price}</td><td>${e.tag}</td></tr>
  `).join('');
  const legsHtml = (t.structureType === 'SPREAD' && Array.isArray(t.legs) && t.legs.length)
    ? `<div style="margin-top:8px;"><strong style="font-size:12px;">Multi-Leg Spread Breakdown (Hedge Order)</strong><div class="table-wrap" style="margin-top:4px;"><table><thead><tr><th>Side</th><th>Contract</th><th>Entry</th><th>Exit/LTP</th><th>Δ</th><th>Θ</th></tr></thead><tbody>${t.legs.map((l) => `<tr><td><span class="badge ${l.side === 'BUY' ? 'b-bull' : 'b-bear'}">${l.side}</span></td><td class="num">${l.tradingSymbol}</td><td class="num">₹${l.entryPrice}</td><td class="num">₹${l.exitPrice ?? l.lastLtp ?? '--'}</td><td class="num">${Number(l.delta || 0).toFixed(2)}</td><td class="num bear">${Number(l.theta || 0).toFixed(1)}</td></tr>`).join('')}</tbody></table></div></div>`
    : '';
  openModal(`Trade Details — ${t.instrument} (${t.tradeId})`, `
    ${legsHtml}
    <div class="grid-2" style="font-size:12px;">
      <div><span class="muted">Strategy:</span> <strong>${t.strategyId}</strong></div>
      <div><span class="muted">Mode / Status:</span> <strong>${t.executionMode || 'PAPER'} · ${t.status}</strong></div>
      <div><span class="muted">Direction:</span> <strong>${t.direction}</strong></div>
      <div><span class="muted">Qty (Rem/Tot):</span> <strong class="num">${t.remainingQuantity} / ${t.executedQuantity}</strong></div>
      <div><span class="muted">Entry / Exit:</span> <strong class="num">${t.originalEntry} → ${t.exitPrice ?? 'OPEN'}</strong></div>
      <div><span class="muted">Initial SL / Current SL:</span> <strong class="num">${t.initialSL} / ${t.currentSL}</strong></div>
      <div><span class="muted">Gross P&amp;L / Charges:</span> <strong class="num">${fmtINR(t.realizedPnL)} / ${fmtINR(t.charges || 0)}</strong></div>
      <div><span class="muted">Net P&amp;L:</span> <strong class="num">${fmtINR(t.netPnL ?? t.realizedPnL, true)}</strong></div>
    </div>
    <div class="panel-title" style="margin-top:6px;">Order &amp; Execution Trail</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Order ID</th><th>Side</th><th>Qty</th><th>Price</th><th>Tag</th></tr></thead>
        <tbody>${execs || '<tr><td colspan="6" class="muted">No execution entries logged.</td></tr>'}</tbody>
      </table>
    </div>
  `);
}

// ---------- PAGE 5: TRADE HISTORY ----------
function getTradesByModeFilter(modeFilter) {
  const effective = (!modeFilter || modeFilter === 'ACTIVE' || modeFilter === 'NON_DEMO') ? state.workspaceMode : modeFilter;
  if (effective === 'DEMO') return demoEngine.tradeManager.getClosedTrades();
  if (effective === 'LIVE') return liveTradeManager.getClosedTrades();
  return tradeManager.getClosedTrades();
}

function getFilteredHistoryTrades() {
  const q = (document.getElementById('hist-search')?.value || '').trim().toUpperCase();
  const from = document.getElementById('hist-from')?.value || '';
  const to = document.getElementById('hist-to')?.value || '';
  const strat = document.getElementById('hist-strategy')?.value || 'ALL';
  const mode = document.getElementById('hist-mode')?.value || 'ACTIVE';

  return getTradesByModeFilter(mode).filter((t) => {
    if (strat === 'SPREAD_AUTO' && t.structureType !== 'SPREAD') return false;
    else if (strat !== 'ALL' && strat !== 'SPREAD_AUTO' && t.strategyId !== strat) return false;
    const dKey = new Date((t.timestamps?.closedAt || t.timestamps?.openedAt || 0) + 19800000).toISOString().slice(0, 10);
    if (from && dKey < from) return false;
    if (to && dKey > to) return false;
    if (q && !`${t.instrument} ${t.tradeId} ${t.exitReason} ${t.strategyId}`.toUpperCase().includes(q)) return false;
    return true;
  });
}

// ---------- Trade Manager: Persistent P&L Ledger & Monthly Calendar Heatmap (v4.7.1) ----------
function getFilteredLedgerDays(summary) {
  const period = document.getElementById('led-period-filter')?.value || 'ALL';
  const todayIso = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const curMonth = todayIso.slice(0, 7);
  const cutoffMs = period === '7D' ? (Date.now() - 7 * 86400000) : period === '30D' ? (Date.now() - 30 * 86400000) : 0;
  return summary.daysDesc.filter((d) => {
    if (period === 'THIS_MONTH') return d.date.startsWith(curMonth);
    if (cutoffMs > 0) return Date.parse(`${d.date}T12:00:00Z`) >= cutoffMs;
    return true;
  });
}

// ---------- Lazy-Loaded Trade Manager Pro Journal & Analytics (v4.7.1 — Loads ONLY on Trade Manager Page!) ----------
let _tradeJournalMod = null;
async function loadTradeJournalModule() {
  if (!_tradeJournalMod) _tradeJournalMod = await import('./trade-journal.js');
  return _tradeJournalMod;
}

function openTradeJournalModal(trade) {
  if (!trade || !_tradeJournalMod) return;
  const bodyHtml = _tradeJournalMod.buildJournalEditorModalHTML(trade);
  openModal(
    `Trade Journal — ${trade.instrument}`,
    bodyHtml,
    `<button id="btn-j-save" class="btn btn-sm btn-bull">Save to D1</button><button class="btn btn-sm btn-ghost" data-close-modal="modal-generic">Cancel</button>`
  );
  const tagGroup = document.getElementById('j-tag-group');
  tagGroup?.querySelectorAll('[data-jtag-toggle]').forEach((b) => {
    b.onclick = () => b.classList.toggle('on');
  });
  document.getElementById('btn-j-save')?.addEventListener('click', () => {
    const selectedTags = Array.from(document.querySelectorAll('#j-tag-group [data-jtag-toggle].on')).map((el) => el.dataset.jtagToggle);
    const noteText = document.getElementById('j-note-input')?.value || '';
    const res = activeTM().updateTradeJournal(trade.tradeId, { tags: selectedTags, note: noteText });
    if (!res.ok) { alert(res.reason || 'Failed to save note.'); return; }
    closeModal('modal-generic');
    showToast({ type: 'NEW_SIGNAL', title: 'Trade Journal Saved', body: `${trade.instrument} · ${selectedTags.length} tag(s) synced to D1.` });
    renderTradeLedger();
  });
}

function renderTradeLedgerDayDrill(dayObj) {
  const titleEl = document.getElementById('ledger-drill-title');
  const badgeEl = document.getElementById('ledger-drill-badge');
  const box = document.getElementById('ledger-day-drill');
  if (!box) return;
  if (!dayObj) {
    if (titleEl) titleEl.textContent = 'Day Trade Breakdown';
    if (badgeEl) { badgeEl.textContent = 'Select a day'; badgeEl.className = 'badge b-neutral num'; }
    box.innerHTML = '<div class="muted" style="font-size:12px;padding:18px 8px;text-align:center;">Tap any trading day on the calendar or ledger table to inspect every trade, strategy, strength, and net P&amp;L.</div>';
    return;
  }
  if (titleEl) titleEl.textContent = `Trades on ${dayObj.date}`;
  if (badgeEl) {
    badgeEl.textContent = `${fmtINR(dayObj.net, true)} · ${dayObj.wins}W/${dayObj.losses}L`;
    badgeEl.className = `badge num ${dayObj.net >= 0 ? 'b-bull' : 'b-bear'}`;
  }
  box.innerHTML = dayObj.trades.map((t) => {
    const net = Number(t.netPnL ?? t.realizedPnL ?? 0) || 0;
    const strat = formatStrategyShortName(t.strategyId, t.entryTimeframe || '');
    const strg = formatTradeStrengthBadge(t.signalTier || (t.isHeroZero ? 'STRONG' : 'NORMAL'), t.signalStrength || '');
    const tmStr = t.timestamps?.openedAt ? fmtISTTime(t.timestamps.openedAt).slice(0, 5) : '--';
    return `
      <div class="ledger-drill-item">
        <div class="row">
          <div>
            <strong>${t.instrument}</strong>
            <span class="badge b-neutral" style="font-size:9.5px;margin-left:4px;">${strat}</span>
            <span style="font-size:10px;margin-left:4px;">${strg}</span>
          </div>
          <strong class="num ${net >= 0 ? 'bull' : 'bear'}">${fmtINR(net, true)}</strong>
        </div>
        <div class="row muted num" style="font-size:10.5px;margin-top:3px;">
          <span>${tmStr} IST · Qty ${t.executedQuantity} · ₹${Number(t.originalEntry).toFixed(1)} → ₹${Number(t.exitPrice ?? t.lastMarkedPrice ?? t.originalEntry).toFixed(1)}</span>
          <span>${t.exitReason || 'CLOSED'}${t.charges ? ` · Chg -₹${Math.round(t.charges)}` : ''}</span>
        </div>
        ${_tradeJournalMod ? _tradeJournalMod.renderTradeJournalBadgesHTML(t) : ''}
      </div>`;
  }).join('');
  box.querySelectorAll('[data-journal-edit]').forEach((btn) => {
    btn.onclick = () => {
      const tr = dayObj.trades.find((x) => x.tradeId === btn.dataset.journalEdit);
      if (tr) openTradeJournalModal(tr);
    };
  });
}

function renderTradeLedger() {
  const tm = activeTM();
  const ex = activeExec();
  const stratFilter = document.getElementById('led-strat-filter')?.value || 'ALL';
  const startCap = Number(ex.riskCfg?.availableCapital) || 200000;
  const summary = tm.getDailyLedgerSummary(startCap, { strategyFilter: stratFilter });
  const todayStats = tm.getTodayAuthoritativeStats();
  const openTrades = tm.getOpenTrades();
  const liveMtm = openTrades.reduce((s, t) => s + tm.calcUnrealizedPnL(t, getTradeMarkPrice(t)), 0);

  const eqBadge = document.getElementById('ledger-eq-badge');
  if (eqBadge) {
    eqBadge.textContent = `${fmtINR(summary.currentEquity + liveMtm)} (${summary.overallNet >= 0 ? '+' : ''}${((summary.overallNet / Math.max(1, startCap)) * 100).toFixed(1)}%)`;
    eqBadge.className = `badge num ${summary.overallNet >= 0 ? 'b-bull' : 'b-bear'}`;
  }
  loadTradeJournalModule().then((jMod) => {
    if (state.activePage !== 'ledger') return;
    const eqCanvas = document.getElementById('ledger-equity-canvas');
    if (eqCanvas) jMod.renderLedgerEquityDrawdownCanvas(eqCanvas, summary);
    const hmBox = document.getElementById('ledger-journal-heatmaps');
    if (hmBox) {
      const filteredClosed = tm.getClosedTrades().filter((t) => stratFilter === 'ALL' || String(t.strategyId || 'SUPERTREND_PRO_V2').toUpperCase() === stratFilter);
      hmBox.innerHTML = jMod.renderJournalHeatmapsHTML(jMod.computeJournalBreakdowns(filteredClosed));
    }
    renderTradeLedgerDayDrill(summary.byDateMap.get(state.ledgerSelectedDay) || null);
  }).catch(() => {});

  const subEl = document.getElementById('ledger-sub-meta');
  if (subEl) {
    subEl.textContent = `Mode: ${state.workspaceMode} · ${summary.tradingDays} trading day(s) recorded · Starting Cap ${fmtINR(startCap)} → Current Equity ${fmtINR(summary.currentEquity + liveMtm)}`;
  }

  // 1. Summary KPI Strip
  const kpiBox = document.getElementById('ledger-kpi-strip');
  if (kpiBox) {
    const cards = [
      { lbl: 'Starting Capital', val: fmtINR(startCap), cls: '', sub: `Mode: ${state.workspaceMode}` },
      { lbl: 'Current Equity', val: fmtINR(summary.currentEquity + liveMtm), cls: (summary.overallNet + liveMtm) >= 0 ? 'bull' : 'bear', sub: `ROI ${(((summary.overallNet + liveMtm) / Math.max(1, startCap)) * 100).toFixed(2)}%` },
      { lbl: 'Overall Net P&L', val: fmtINR(summary.overallNet, true), cls: summary.overallNet >= 0 ? 'bull' : 'bear', sub: `Gross ${fmtINR(summary.overallGross, true)} · Chg -₹${Math.round(summary.overallCharges)}` },
      { lbl: "Today's Net P&L", val: fmtINR(todayStats.realizedPnL + liveMtm, true), cls: (todayStats.realizedPnL + liveMtm) >= 0 ? 'bull' : 'bear', sub: `Today: ${todayStats.normalTradesToday}/${ex.riskCfg?.maxDailyTrades || 15} trades` },
      { lbl: 'Green / Red Days', val: `${summary.greenDays}G / ${summary.redDays}R`, cls: summary.greenDays >= summary.redDays ? 'bull' : 'bear', sub: `${summary.totalWins}W / ${summary.totalLosses}L (${summary.winPct}%)` },
      { lbl: 'Best Trading Day', val: summary.bestDay ? fmtINR(summary.bestDay.net, true) : '--', cls: 'bull', sub: summary.bestDay?.date || 'No closed days yet' },
      { lbl: 'Worst Trading Day', val: summary.worstDay ? fmtINR(summary.worstDay.net, true) : '--', cls: summary.worstDay && summary.worstDay.net < 0 ? 'bear' : '', sub: summary.worstDay?.date || '--' },
      { lbl: 'Day Profit Factor', val: String(summary.dayProfitFactor), cls: summary.dayProfitFactor >= 1.5 ? 'bull' : summary.dayProfitFactor >= 1 ? 'warn' : 'bear', sub: `${summary.totalTrades} closed trades` }
    ];
    kpiBox.innerHTML = cards.map((c) => `
      <div class="kpi-card">
        <div class="kpi-lbl">${c.lbl}</div>
        <div class="kpi-val num ${c.cls}">${c.val}</div>
        <div class="kpi-sub">${c.sub}</div>
      </div>`).join('');
  }

  // 2. Monthly P&L Calendar Heatmap
  const monthKey = state.ledgerMonthDate || new Date(Date.now() + 19800000).toISOString().slice(0, 7);
  const [yrStr, moStr] = monthKey.split('-');
  const yr = Number(yrStr) || 2026;
  const moIdx = Math.max(0, Math.min(11, (Number(moStr) || 1) - 1));
  const mNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const lblEl = document.getElementById('led-cal-month-lbl');
  if (lblEl) lblEl.textContent = `${mNames[moIdx]} ${yr}`;

  const calGrid = document.getElementById('ledger-cal-grid');
  if (calGrid) {
    const firstUtc = new Date(Date.UTC(yr, moIdx, 1));
    const startPad = (firstUtc.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
    const daysInMonth = new Date(Date.UTC(yr, moIdx + 1, 0)).getUTCDate();
    const todayIso = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const cells = [];
    for (let p = 0; p < startPad; p++) cells.push('<div class="ledger-cal-cell is-empty"></div>');

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${yr}-${String(moIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayRec = summary.byDateMap.get(iso);
      let cls = '';
      if (dayRec) {
        if (dayRec.net >= 2500) cls = 'is-green-strong';
        else if (dayRec.net > 0) cls = 'is-green';
        else if (dayRec.net <= -2500) cls = 'is-red-strong';
        else if (dayRec.net < 0) cls = 'is-red';
      }
      if (iso === todayIso) cls += ' is-today';
      if (iso === state.ledgerSelectedDay) cls += ' is-selected';
      const pnlCompact = dayRec
        ? `${dayRec.net >= 0 ? '+' : '-'}₹${Math.abs(Math.round(dayRec.net)) >= 1000 ? (Math.abs(dayRec.net) / 1000).toFixed(1) + 'k' : Math.abs(Math.round(dayRec.net))}`
        : '';
      cells.push(`
        <button class="ledger-cal-cell ${cls}" data-led-day="${iso}" title="${dayRec ? `${iso}: ${fmtINR(dayRec.net, true)} (${dayRec.count} trades)` : iso}">
          <div class="cal-day-top">
            <span class="cal-day-num num">${d}</span>
            ${dayRec ? `<span class="cal-day-cnt num">${dayRec.count}T</span>` : ''}
          </div>
          <div class="cal-day-pnl num ${dayRec ? (dayRec.net >= 0 ? 'bull' : 'bear') : 'muted'}">${pnlCompact || '·'}</div>
        </button>`);
    }
    calGrid.innerHTML = cells.join('');
    calGrid.querySelectorAll('[data-led-day]').forEach((b) => {
      b.onclick = () => {
        state.ledgerSelectedDay = b.dataset.ledDay;
        renderTradeLedger();
      };
    });
  }

  // Default selected day to most recent trading day if none picked yet
  if (!state.ledgerSelectedDay && summary.daysDesc.length) {
    state.ledgerSelectedDay = summary.daysDesc[0].date;
  }
  renderTradeLedgerDayDrill(summary.byDateMap.get(state.ledgerSelectedDay) || null);

  // 3. Cumulative Strategy Breakdown Strip
  const stStrip = document.getElementById('ledger-strat-strip');
  if (stStrip) {
    stStrip.innerHTML = summary.byStrategy.length
      ? summary.byStrategy.map((s) => `<span class="badge ${s.net >= 0 ? 'b-bull' : 'b-bear'} num" style="font-size:11px;padding:5px 8px;">${formatStrategyShortName(s.strategyId)}: ${fmtINR(s.net, true)} (${s.wins}W/${s.losses}L)</span>`).join('')
      : '<span class="muted" style="font-size:11.5px;">No closed trades yet.</span>';
  }

  // 4. Day-by-Day Running Capital Ledger Table
  const filtDays = getFilteredLedgerDays(summary);
  const cntBadge = document.getElementById('ledger-days-count');
  if (cntBadge) cntBadge.textContent = `${filtDays.length} trading day(s)`;

  const tbody = document.getElementById('ledger-days-tbody');
  if (tbody) {
    tbody.innerHTML = filtDays.length
      ? filtDays.map((d) => `
          <tr>
            <td class="num"><strong>${d.date}</strong></td>
            <td class="num">${d.count}</td>
            <td class="num"><span class="bull">${d.wins}W</span> / <span class="bear">${d.losses}L</span></td>
            <td class="num">${d.winPct}%</td>
            <td class="num ${d.gross >= 0 ? 'bull' : 'bear'}">${fmtINR(d.gross, true)}</td>
            <td class="num muted">-₹${Math.round(d.charges).toLocaleString('en-IN')}</td>
            <td class="num ${d.net >= 0 ? 'bull' : 'bear'}" style="font-weight:800;">${fmtINR(d.net, true)}</td>
            <td class="num" style="font-weight:700;">${fmtINR(d.closingEquity)}</td>
            <td><button class="btn btn-sm btn-ghost" data-led-view="${d.date}">Inspect</button></td>
          </tr>`).join('')
      : '<tr><td colspan="9" class="muted" style="text-align:center;padding:18px;">No closed trades in this period yet. As trades close across days, your daily P&amp;L and running equity persist here automatically.</td></tr>';
    tbody.querySelectorAll('[data-led-view]').forEach((b) => {
      b.onclick = () => {
        state.ledgerSelectedDay = b.dataset.ledView;
        state.ledgerMonthDate = b.dataset.ledView.slice(0, 7);
        renderTradeLedger();
      };
    });
  }
}

function shiftLedgerMonth(delta) {
  const cur = state.ledgerMonthDate || new Date(Date.now() + 19800000).toISOString().slice(0, 7);
  const [y, m] = cur.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1 + delta, 1));
  state.ledgerMonthDate = dt.toISOString().slice(0, 7);
  renderTradeLedger();
}

document.getElementById('btn-dash-open-ledger')?.addEventListener('click', () => navigateTo('ledger'));
document.getElementById('btn-led-prev-m')?.addEventListener('click', () => shiftLedgerMonth(-1));
document.getElementById('btn-led-next-m')?.addEventListener('click', () => shiftLedgerMonth(1));
document.getElementById('btn-led-today-m')?.addEventListener('click', () => {
  state.ledgerMonthDate = new Date(Date.now() + 19800000).toISOString().slice(0, 7);
  renderTradeLedger();
});
document.getElementById('led-period-filter')?.addEventListener('change', () => renderTradeLedger());
document.getElementById('led-strat-filter')?.addEventListener('change', () => renderTradeLedger());

document.getElementById('btn-led-export-csv')?.addEventListener('click', () => {
  const tm = activeTM();
  const ex = activeExec();
  const strat = document.getElementById('led-strat-filter')?.value || 'ALL';
  const sum = tm.getDailyLedgerSummary(Number(ex.riskCfg?.availableCapital) || 200000, { strategyFilter: strat });
  const rows = getFilteredLedgerDays(sum);
  if (!rows.length) { showToast({ type: 'NEW_SIGNAL', title: 'Empty Ledger', body: 'No closed trading days to export.' }); return; }
  const hdr = 'Date,Trades,Wins,Losses,WinPct,GrossINR,ChargesINR,NetINR,ClosingEquityINR';
  const csv = [hdr, ...rows.map((r) => `${r.date},${r.count},${r.wins},${r.losses},${r.winPct},${r.gross},${r.charges},${r.net},${r.closingEquity}`)].join('\n');
  downloadFile(csv, `pnl-ledger-${state.workspaceMode.toLowerCase()}-${new Date(Date.now() + 19800000).toISOString().slice(0, 10)}.csv`, 'text/csv');
});

document.getElementById('btn-led-export-json')?.addEventListener('click', () => {
  const tm = activeTM();
  const ex = activeExec();
  const strat = document.getElementById('led-strat-filter')?.value || 'ALL';
  const sum = tm.getDailyLedgerSummary(Number(ex.riskCfg?.availableCapital) || 200000, { strategyFilter: strat });
  const out = { exportedAt: new Date().toISOString(), mode: state.workspaceMode, strategyFilter: strat, startingCapital: sum.startingCapital, currentEquity: sum.currentEquity, overallNet: sum.overallNet, days: getFilteredLedgerDays(sum) };
  downloadFile(JSON.stringify(out, null, 2), `pnl-ledger-${state.workspaceMode.toLowerCase()}.json`, 'application/json');
});

document.getElementById('btn-led-print-a4')?.addEventListener('click', () => {
  const tm = activeTM();
  const ex = activeExec();
  const strat = document.getElementById('led-strat-filter')?.value || 'ALL';
  const sum = tm.getDailyLedgerSummary(Number(ex.riskCfg?.availableCapital) || 200000, { strategyFilter: strat });
  const rows = getFilteredLedgerDays(sum);
  const win = window.open('', '_blank');
  if (!win) { alert('Allow pop-ups to print the A4 P&L Ledger.'); return; }
  const trs = rows.map((r) => `<tr><td>${r.date}</td><td>${r.count}</td><td>${r.wins}W / ${r.losses}L</td><td>${r.winPct}%</td><td>${fmtINR(r.gross, true)}</td><td>-₹${Math.round(r.charges)}</td><td style="font-weight:700;color:${r.net >= 0 ? '#047857' : '#B91C1C'}">${fmtINR(r.net, true)}</td><td style="font-weight:700">${fmtINR(r.closingEquity)}</td></tr>`).join('');
  win.document.write(`<!DOCTYPE html><html><head><title>P&L Ledger — ${state.workspaceMode}</title><style>@page{size:A4;margin:10mm;}body{font-family:Inter,Arial,sans-serif;color:#0F172A;font-size:11.5px;margin:0;}h2{margin:0 0 4px;}table{width:100%;border-collapse:collapse;margin-top:10px;}th,td{border:1px solid #CBD5E1;padding:6px 8px;text-align:right;}th:first-child,td:first-child{text-align:left;}th{background:#F1F5F9;font-size:10.5px;text-transform:uppercase;}.meta{color:#475569;margin-bottom:8px;font-family:"JetBrains Mono",monospace;}</style></head><body><h2>Supertrend Pro — Trade Manager P&amp;L Ledger (${state.workspaceMode})</h2><div class="meta">Starting Capital: ${fmtINR(sum.startingCapital)} · Current Equity: ${fmtINR(sum.currentEquity)} · Overall Net: ${fmtINR(sum.overallNet, true)} · Days: ${sum.greenDays}G / ${sum.redDays}R · Strategy: ${strat}</div><table><thead><tr><th>Date</th><th>Trades</th><th>W/L</th><th>Win %</th><th>Gross</th><th>Charges</th><th>Net P&amp;L</th><th>Closing Equity</th></tr></thead><tbody>${trs || '<tr><td colspan="8" style="text-align:center;">No closed days</td></tr>'}</tbody></table><script>window.onload=function(){window.print();};<\/script></body></html>`);
  win.document.close();
});

function renderHistory() {
  const list = getFilteredHistoryTrades();
  const tbody = document.getElementById('history-tbody');
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="13" class="muted">No closed trades match these filters.</td></tr>';
    return;
  }
  tbody.innerHTML = list.map((t) => {
    const gross = Number(t.realizedPnL) || 0;
    const chg = Number(t.charges) || 0;
    const net = t.netPnL ?? Number((gross - chg).toFixed(2));
    return `
      <tr>
        <td class="num">${fmtISTDateTime(t.timestamps?.closedAt || t.timestamps?.openedAt)}</td>
        <td><strong>${t.instrument}</strong></td>
        <td>${t.strategyId}</td>
        <td><span class="badge ${t.structureType === 'SPREAD' ? 'b-spread' : (t.direction === 'LONG' ? 'b-bull' : 'b-bear')}">${t.direction}</span></td>
        <td class="num">${t.originalEntry}</td>
        <td class="num">${t.exitPrice ?? '--'}</td>
        <td class="num">${t.executedQuantity}</td>
        <td class="num ${gross >= 0 ? 'bull' : 'bear'}">${fmtINR(gross, true)}</td>
        <td class="num muted">${fmtINR(chg)}</td>
        <td class="num ${net >= 0 ? 'bull' : 'bear'}" style="font-weight:700;">${fmtINR(net, true)}</td>
        <td><span class="badge b-neutral">${t.exitReason || '--'}</span></td>
        <td><span class="badge ${t.executionMode === 'LIVE' ? 'b-live' : t.executionMode === 'DEMO' ? 'b-demo' : 'b-accent'}">${t.executionMode || 'PAPER'}</span></td>
        <td>
          <div class="flex">
            <button class="btn btn-sm btn-ghost" data-hist-det="${t.tradeId}">Detail</button>
            <button class="btn btn-sm btn-ghost" data-hist-rep="${t.tradeId}">Replay</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-hist-det]').forEach((b) => {
    b.onclick = () => showTradeDetailModal(list.find((x) => x.tradeId === b.dataset.histDet));
  });
  tbody.querySelectorAll('[data-hist-rep]').forEach((b) => {
    b.onclick = async () => {
      const t = list.find((x) => x.tradeId === b.dataset.histRep);
      if (!t) return;
      navigateTo('dashboard');
      await selectActiveSymbol(t.underlying || t.instrument, { autoFetch: false });
      mainChart.focusTimestamp(t.timestamps?.openedAt);
    };
  });
}

const _todayStamp = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

document.getElementById('btn-export-csv')?.addEventListener('click', () => {
  const list = getFilteredHistoryTrades();
  if (!list.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Closed Trades', body: 'No closed trades match current filters to export.' }); return; }
  const csv = buildTradesCSV(list);
  downloadFileBlob(csv, `supertrend-pro-trades-${state.workspaceMode.toLowerCase()}-${_todayStamp()}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Trades CSV Downloaded', body: `Exported ${list.length} trade(s) with full IST dates, Greeks & charges.` });
});

document.getElementById('btn-export-trades-json')?.addEventListener('click', () => {
  const list = getFilteredHistoryTrades();
  const openList = activeTM().getOpenTrades();
  const payload = {
    exportedAtIST: fmtISTDateTime(Date.now()),
    version: '3.6.1',
    mode: state.workspaceMode,
    openTrades: openList,
    closedTrades: list
  };
  downloadFileBlob(JSON.stringify(payload, null, 2), `supertrend-pro-trades-${state.workspaceMode.toLowerCase()}-${_todayStamp()}.json`, 'application/json;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Trades JSON Downloaded', body: `Exported ${openList.length} open + ${list.length} closed trade(s).` });
});

document.getElementById('btn-export-full-bundle')?.addEventListener('click', () => {
  const tm = activeTM();
  const ex = activeExec();
  const stRes = isDemoActive() ? demoEngine.lastResult : state.lastResult;
  const payload = {
    exportedAtIST: fmtISTDateTime(Date.now()),
    version: '3.6.1',
    workspaceMode: state.workspaceMode,
    activeSymbol: state.activeSymbol,
    openTrades: tm.getOpenTrades(),
    closedTrades: tm.getClosedTrades(),
    signals: stRes?.signals || [],
    scorecard: state.lastScorecardResult || null,
    executionLogs: ex.executionLogs || [],
    riskConfig: ex.riskCfg,
    strategyConfig: getActiveStrategyConfig()
  };
  downloadFileBlob(JSON.stringify(payload, null, 2), `supertrend-pro-full-backup-${state.workspaceMode.toLowerCase()}-${_todayStamp()}.json`, 'application/json;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Full Backup Downloaded', body: 'Saved Trades + Signals + Scorecard + Audit Logs (.json).' });
});

document.getElementById('btn-open-trades-csv')?.addEventListener('click', () => {
  const tm = activeTM();
  const open = tm.getOpenTrades().map((t) => {
    const mk = getTradeMarkPrice(t);
    return { ...t, liveUnrealizedPnL: tm.calcUnrealizedPnL(t, mk) };
  });
  if (!open.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Active Trades', body: 'No open positions to export right now.' }); return; }
  const csv = buildTradesCSV(open, (t) => getTradeMarkPrice(t));
  downloadFileBlob(csv, `supertrend-pro-open-trades-${state.workspaceMode.toLowerCase()}-${_todayStamp()}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Open Trades CSV Downloaded', body: `Exported ${open.length} active position(s).` });
});

document.getElementById('btn-exec-logs-csv')?.addEventListener('click', () => {
  const logs = activeExec().executionLogs || [];
  if (!logs.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Audit Logs', body: 'No execution events recorded yet.' }); return; }
  const csv = buildExecutionLogsCSV(logs);
  downloadFileBlob(csv, `supertrend-pro-audit-logs-${state.workspaceMode.toLowerCase()}-${_todayStamp()}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Audit Logs CSV Downloaded', body: `Exported ${logs.length} execution log entries.` });
});

document.getElementById('btn-sig-export-csv')?.addEventListener('click', () => {
  const sigs = state.lastFilteredSignals?.length ? state.lastFilteredSignals : ((isDemoActive() ? demoEngine.lastResult?.signals : state.lastResult?.signals) || []);
  if (!sigs.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Signals', body: 'Load 5m data first to export confirmed signals.' }); return; }
  const tm = activeTM();
  const csv = buildSignalsCSV(sigs, (s) => {
    const gk = buildSignalRealOptionGreeksPreview(s);
    const sc = evaluateSignalScenario(s);
    const matched = tm.trades.find((t) => t.latestSignalId === s.id);
    const status = state.rejectedSignalIds.has(s.id) ? 'REJECTED' : matched ? matched.status : (s.confirmed ? 'CONFIRMED' : 'EARLY');
    return { gk, scenario: sc?.label || '', status };
  });
  downloadFileBlob(csv, `supertrend-pro-signals-${state.activeSymbol.toLowerCase()}-${_todayStamp()}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Signals CSV Downloaded', body: `Exported ${sigs.length} signal(s) with IST Date, Spot & Greeks Option levels.` });
});

document.getElementById('btn-sig-export-json')?.addEventListener('click', () => {
  const sigs = state.lastFilteredSignals?.length ? state.lastFilteredSignals : ((isDemoActive() ? demoEngine.lastResult?.signals : state.lastResult?.signals) || []);
  if (!sigs.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Signals', body: 'No signals to export.' }); return; }
  const enriched = sigs.map((s) => {
    const gk = buildSignalRealOptionGreeksPreview(s);
    const closeMs = s.signalCloseTime || (s.timestamp + 300000);
    const entryMs = s.entryTime || (closeMs + 1000);
    return {
      ...s,
      signalDateIST: fmtISTDate(entryMs),
      signalCloseIST: fmtISTDateTime(closeMs),
      entryTimeIST: fmtISTDateTime(entryMs),
      optionProjection: gk ? {
        contract: `${gk.leg.strike} ${gk.leg.optionType}`,
        source: gk.sourceTag,
        liveLtp: gk.ltp,
        optionEntry: gk.optEntry,
        optionSL: gk.optSL,
        optionT1: gk.optT1,
        optionT2: gk.optT2,
        optionT3: gk.optT3,
        delta: gk.delta, gamma: gk.gamma, theta: gk.theta, iv: gk.iv,
        oiConfirm: gk.oiConfirm?.label || ''
      } : null
    };
  });
  downloadFileBlob(JSON.stringify({ exportedAtIST: fmtISTDateTime(Date.now()), symbol: state.activeSymbol, count: enriched.length, signals: enriched }, null, 2), `supertrend-pro-signals-${state.activeSymbol.toLowerCase()}-${_todayStamp()}.json`, 'application/json;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Signals JSON Downloaded', body: `Exported ${enriched.length} signal(s) with Greeks projections.` });
});

document.getElementById('btn-sc-export-csv')?.addEventListener('click', () => {
  const sc = state.lastScorecardResult;
  if (!sc || !sc.rows?.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Scorecard Data', body: 'Open Prediction vs Actual with loaded 5m data first.' }); return; }
  const csv = buildScorecardCSV(sc.rows, sc.periodInfo);
  downloadFileBlob(csv, `supertrend-pro-scorecard-${(sc.periodInfo?.symbol || state.activeSymbol).toLowerCase()}-${sc.periodInfo?.periodFilter || 'all'}-${_todayStamp()}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Scorecard CSV Downloaded', body: `Exported ${sc.rows.length} Spot + Greeks Option audit rows.` });
});

document.getElementById('btn-oc-export-csv')?.addEventListener('click', () => {
  const chain = state.optionChainsBySymbol.get(state.optionChainSymbol);
  if (!chain || !chain.rows?.length) { showToast({ type: 'NEW_SIGNAL', title: 'No Option Chain', body: 'Load Option Chain first to export.' }); return; }
  const csv = buildOptionChainCSV(chain);
  downloadFileBlob(csv, `supertrend-pro-option-chain-${chain.symbol.toLowerCase()}-${chain.expiry || _todayStamp()}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Option Chain CSV Downloaded', body: `Exported ${chain.rows.length} strikes for ${chain.symbol} (${chain.expiry}).` });
});

// ---------- PAGE 6: ANALYTICS ----------
function renderAnalytics() {
  const modeF = document.getElementById('analytics-mode-filter')?.value || 'ACTIVE';
  const trades = getTradesByModeFilter(modeF);
  const cap = modeF === 'DEMO' ? demoEngine.execEngine.riskCfg.availableCapital : execEngine.riskCfg.availableCapital;
  const a = computeAnalytics(trades, cap);

  const pfText = a.profitFactor === Infinity ? '∞' : a.profitFactor.toFixed(2);
  const cards = [
    { lbl: 'Net P&L (After Charges)', val: fmtINR(a.netPnL, true), cls: a.netPnL >= 0 ? 'bull' : 'bear', sub: `Gross ${fmtINR(a.grossPnL, true)} · Chg ${fmtINR(a.totalCharges)}` },
    { lbl: 'Daily / Weekly / Monthly', val: fmtINR(a.dailyNetPnL, true), cls: a.dailyNetPnL >= 0 ? 'bull' : 'bear', sub: `W ${fmtINR(a.weeklyNetPnL, true)} · M ${fmtINR(a.monthlyNetPnL, true)}` },
    { lbl: 'Win Rate', val: `${a.winRate}%`, cls: a.winRate >= 50 ? 'bull' : 'warn', sub: `${a.wins}W / ${a.losses}L / ${a.breakeven}BE (${a.totalTrades})` },
    { lbl: 'Profit Factor', val: pfText, cls: a.profitFactor >= 1.5 ? 'bull' : '', sub: `Avg R:R ${a.avgRR}R` },
    { lbl: 'Avg Win / Avg Loss', val: fmtINR(a.avgWin), cls: 'bull', sub: `Avg Loss: ${fmtINR(-a.avgLoss)}` },
    { lbl: 'Max Drawdown', val: fmtINR(-a.maxDrawdown), cls: a.maxDrawdown > 0 ? 'bear' : '', sub: `${a.maxDrawdownPct}% from peak` },
    { lbl: 'Consecutive Streaks', val: `${a.maxConsecutiveWins}W / ${a.maxConsecutiveLosses}L`, sub: 'Max Win / Loss streak' }
  ];

  document.getElementById('analytics-kpi-grid').innerHTML = cards.map((c) => `
    <div class="kpi-card">
      <div class="kpi-lbl">${c.lbl}</div>
      <div class="kpi-val num ${c.cls || ''}">${c.val}</div>
      <div class="kpi-sub">${c.sub}</div>
    </div>`).join('');

  renderEquityCanvas(document.getElementById('analytics-equity-canvas'), a.equityCurve);
  renderDailyPnLCanvas(document.getElementById('analytics-daily-canvas'), a.dailySeries);

  const fillBreakdown = (id, rows) => {
    const tb = document.getElementById(id);
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="5" class="muted">No closed trades.</td></tr>'; return; }
    tb.innerHTML = rows.map((r) => `
      <tr>
        <td><strong>${r.key}</strong></td>
        <td class="num">${r.trades}</td>
        <td class="num">${r.trades ? ((r.wins / r.trades) * 100).toFixed(1) : '0.0'}%</td>
        <td class="num ${r.grossPnL >= 0 ? 'bull' : 'bear'}">${fmtINR(r.grossPnL, true)}</td>
        <td class="num ${r.netPnL >= 0 ? 'bull' : 'bear'}" style="font-weight:700;">${fmtINR(r.netPnL, true)}</td>
      </tr>`).join('');
  };

  fillBreakdown('analytics-by-strategy', a.byStrategy);
  fillBreakdown('analytics-by-instrument', a.byInstrument);
  fillBreakdown('analytics-by-direction', [
    { key: 'LONG', ...a.byDirection.LONG },
    { key: 'SHORT', ...a.byDirection.SHORT }
  ]);
}


// ---------- PAGE 11: SIGNAL BACKTESTER & 12-MODEL SL LAB ----------
function applySLModelToLiveStrategy(modelId, targetMode = null) {
  const meta = SL_MODELS.find((m) => m.id === modelId);
  if (!meta) return;
  const tMode = targetMode || document.getElementById('bt-target-mode')?.value || 'R_MULTIPLE';
  const ok = confirm(
    `APPLY STOP-LOSS STRATEGY TO LIVE & PAPER ENGINE?\n\n` +
    `New SL Rule: ${meta.name}\n` +
    `Target Mode: ${tMode === 'FIXED_ATR' ? 'Fixed 1.5×ATR Targets' : 'R-Multiple Scaling (1R / 2R / 3R)'}\n\n` +
    `All charts, live signals, and future Paper/Live entries will use this SL model immediately.`
  );
  if (!ok) return;
  strategyCfgOverrides = { ...strategyCfgOverrides, slModel: modelId, targetMode: tMode };
  localStorage.setItem(STRAT_CFG_KEY, JSON.stringify(strategyCfgOverrides));
  reEvaluateAllCachedSymbols();
  syncCloudAutomationConfig(true);
  renderBacktestPage();
  soundEngine.playTune('TARGET', true);
  showToast({ type: 'ENTRY', title: 'Active SL Strategy Updated', body: `Now using: ${meta.short}` });
}

async function executeMultiModelBacktest() {
  const btn = document.getElementById('btn-bt-run');
  const metaEl = document.getElementById('bt-run-meta');
  const sym = document.getElementById('bt-symbol')?.value || 'NIFTY';
  const rangeMode = document.getElementById('bt-range')?.value || '30';
  const inst = getInstrumentBySymbol(sym) || getInstrumentBySymbol('NIFTY');

  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Running 12 Models...'; }
  if (metaEl) metaEl.textContent = `Loading 5m historical data for ${sym}...`;

  try {
    let bars5m = null;
    let sourceLabel = '';

    if (state.backtestCsvBars && rangeMode === 'CSV') {
      bars5m = state.backtestCsvBars;
      sourceLabel = 'UPLOADED CSV';
    } else if (rangeMode === 'DEMO') {
      const { generateScenarioBars } = await import('./demo-engine.js');
      bars5m = generateScenarioBars('BULLISH_TREND_RUN', sym).bars;
      sourceLabel = 'DEMO SCENARIO';
    } else if (rangeMode === 'LOADED') {
      bars5m = state.barsBySymbol.get(sym)?.bars5m || null;
      sourceLabel = 'CACHED BARS';
      if (!bars5m || bars5m.length < 30) {
        throw new Error(`No cached 5m bars for ${sym}. Choose 30 Days or 55 Days to fetch real history.`);
      }
    } else {
      const days = Number(rangeMode) || 30;
      const fetched = await fetchExtended5mHistory({
        workerUrl: state.workerUrl,
        instrument: inst,
        days,
        useUpstox: uiPrefs.dataAdapter === 'UPSTOX_WORKER',
        upstoxConnected: state.conn.upstox.state === 'connected',
        apiSecret: state.workerApiKey,
        onProgress: (msg) => { if (metaEl) metaEl.textContent = msg; }
      });
      bars5m = fetched.bars;
      sourceLabel = fetched.source;
      // Also cache into barsBySymbol so "View on Chart" works immediately!
      if (bars5m.length >= 30) {
        state.barsBySymbol.set(sym, {
          bars5m,
          bars15m: resampleToHTF(bars5m, 15),
          bars60m: resampleToHTF(bars5m, 60),
          bars1d: resampleToDaily(bars5m),
          ltp: fetched.ltp,
          fetchedAt: Date.now(),
          source: fetched.source
        });
      }
    }

    const options = {
      strategyFilter: document.getElementById('bt-strategy')?.value || 'SUPERTREND_PRO_V2',
      targetMode: document.getElementById('bt-target-mode')?.value || 'R_MULTIPLE',
      exitStyle: document.getElementById('bt-exit-style')?.value || 'TRAIL_T1_T2_T3',
      invalidPolicy: document.getElementById('bt-invalid-pol')?.value || 'FALLBACK',
      eodSquareOff: Boolean(document.getElementById('bt-eod')?.checked),
      exitOnOpposite: Boolean(document.getElementById('bt-opp')?.checked),
      optionDelta: Math.max(0.1, Math.min(1, Number(document.getElementById('bt-delta')?.value) || 0.5)),
      lots: Math.max(1, Number(document.getElementById('bt-lots')?.value) || 1)
    };

    const report = runMultiModelBacktest({
      instrument: inst,
      bars5m,
      strategyCfg: getActiveStrategyConfig(),
      options
    });

    if (!report.ok) throw new Error(report.reason);

    report.sourceLabel = sourceLabel;
    state.backtestReport = report;
    state.backtestBars = bars5m;
    state.backtestSelectedModel = report.winner?.modelId || 'ATR_BASELINE';
    state.backtestStructureReport = runStructureComparisonBacktest({ instrument: inst, bars5m, strategyCfg: getActiveStrategyConfig(), slModelId: state.backtestSelectedModel, options });

    if (metaEl) {
      metaEl.textContent = `${sym} · ${report.barsEvaluated} bars (${report.fromDate} → ${report.toDate}) · ${report.totalRawSignals} confirmed signals · ${sourceLabel}`;
    }
    soundEngine.playTune('SIGNAL');
    renderBacktestPage();
  } catch (err) {
    if (metaEl) metaEl.textContent = `Backtest error: ${err.message}`;
    alert(`Backtest Error: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Run 12-Model Backtest'; }
  }
}

function renderBacktestPage() {
  const cfg = getActiveStrategyConfig();
  const activeSlId = cfg.slModel || 'ATR_BASELINE';
  const activeMeta = SL_MODELS.find((m) => m.id === activeSlId) || SL_MODELS[0];
  const pill = document.getElementById('bt-active-sl-pill');
  if (pill) pill.textContent = `Active Live/Paper SL: ${activeMeta.short}`;

  const report = state.backtestReport;
  const winBanner = document.getElementById('bt-winner-banner');
  const tbody = document.getElementById('bt-matrix-tbody');
  const tBody = document.getElementById('bt-trades-tbody');

  if (!report) {
    if (winBanner) winBanner.classList.add('hidden');
    return;
  }

  const spPanel = document.getElementById('bt-structure-panel');
  const spTbody = document.getElementById('bt-structure-tbody');
  const spNote = document.getElementById('bt-struct-sl-note');
  const sr = state.backtestStructureReport;
  if (spPanel && spTbody && sr?.ok && sr.structures?.length) {
    spPanel.classList.remove('hidden');
    if (spNote) spNote.textContent = `SL: ${SL_MODELS.find((x) => x.id === sr.slModelId)?.short || sr.slModelId}`;
    spTbody.innerHTML = sr.structures.map((s, idx) => `
      <tr class="${idx === 0 ? 'bt-row-winner' : ''}">
        <td class="num"><strong>#${idx + 1}</strong> ${idx === 0 ? '<span class="badge b-bull">BEST</span>' : ''}</td>
        <td><strong>${escapeHtml(s.label)}</strong><div class="muted" style="font-size:10px;">${escapeHtml(s.desc)}</div></td>
        <td class="num">${s.trades} <span class="muted">(${s.mix})</span></td>
        <td class="num ${s.winRate >= 50 ? 'bull' : ''}" style="font-weight:700;">${s.winRate}%</td>
        <td class="num ${s.profitFactor >= 1.5 ? 'bull' : ''}" style="font-weight:700;">${s.profitFactor}</td>
        <td class="num muted">${fmtINR(s.chargesINR)}</td>
        <td class="num ${s.netINR >= 0 ? 'bull' : 'bear'}" style="font-weight:800;">${fmtINR(s.netINR, true)}</td>
        <td class="num bear">${fmtINR(-s.maxDrawdownINR)}</td>
        <td><button class="btn btn-sm btn-ghost" data-bt-apply-struct="${s.id}">Apply Mode</button></td>
      </tr>`).join('');
    spTbody.querySelectorAll('[data-bt-apply-struct]').forEach((b) => {
      b.onclick = () => {
        const sid = b.dataset.btApplyStruct;
        if (sid === 'SINGLE_OPT') { uiPrefs.spreadCfg.singleOptEnabled = true; uiPrefs.spreadCfg.spreadEnabled = false; }
        else if (sid === 'DEBIT_SPREAD') { uiPrefs.spreadCfg.singleOptEnabled = false; uiPrefs.spreadCfg.spreadEnabled = true; uiPrefs.spreadCfg.spreadPreference = 'DEBIT_ONLY'; }
        else if (sid === 'CREDIT_SPREAD') { uiPrefs.spreadCfg.singleOptEnabled = false; uiPrefs.spreadCfg.spreadEnabled = true; uiPrefs.spreadCfg.spreadPreference = 'CREDIT_ONLY'; }
        else { uiPrefs.spreadCfg.singleOptEnabled = true; uiPrefs.spreadCfg.spreadEnabled = true; uiPrefs.spreadCfg.coExecMode = 'SMART_AUTO'; uiPrefs.spreadCfg.spreadPreference = 'AUTO_BEST'; }
        state.engines.spreadEngine = uiPrefs.spreadCfg.spreadEnabled;
        saveUIPrefs(); syncCloudAutomationConfig(true); syncSettingsInputs();
        showToast({ type: 'ENTRY', title: 'Execution Structure Applied', body: `Live/Paper & Cloud 24×7 updated to: ${sid}` });
      };
    });
  } else if (spPanel) { spPanel.classList.add('hidden'); }

  const base = report.results.find((r) => r.modelId === 'ATR_BASELINE');
  const win = report.winner;

  if (winBanner && win) {
    const diffVsBase = base ? Number((win.metrics.netINR - base.metrics.netINR).toFixed(2)) : 0;
    winBanner.classList.remove('hidden');
    winBanner.innerHTML = `
      <div>
        <div style="font-size:11px;font-weight:800;color:var(--bull-text);text-transform:uppercase;">★ Top Performing SL Strategy on ${report.instrument} (${report.fromDate} → ${report.toDate})</div>
        <div style="font-size:14px;font-weight:800;margin-top:2px;">${escapeHtml(win.name)}</div>
        <div class="muted" style="font-size:11.5px;margin-top:2px;">
          Est. Net: <strong class="num ${win.metrics.netINR >= 0 ? 'bull' : 'bear'}">${fmtINR(win.metrics.netINR, true)}</strong>
          (${diffVsBase >= 0 ? '+' : ''}${fmtINR(diffVsBase)} vs As of Now) ·
          Win Rate: <strong class="num">${win.metrics.winRate}%</strong> ·
          PF: <strong class="num">${win.metrics.profitFactor}</strong> ·
          Expectancy: <strong class="num">${win.metrics.expectancyR}R</strong> ·
          Max DD: <strong class="num bear">${fmtINR(-win.metrics.maxDrawdownINR)}</strong>
        </div>
      </div>
      <div class="flex">
        <button class="btn btn-sm btn-bull" id="btn-bt-apply-winner">${win.modelId === activeSlId ? '✓ Active Strategy' : 'Apply Winner to Live/Paper'}</button>
      </div>`;
    document.getElementById('btn-bt-apply-winner').onclick = () => applySLModelToLiveStrategy(win.modelId, report.options?.targetMode);
  }

  // Render 12-Model Side-by-Side Comparison Matrix
  tbody.innerHTML = report.ranked.map((r, idx) => {
    const m = r.metrics;
    const isSel = r.modelId === state.backtestSelectedModel;
    const isActive = r.modelId === activeSlId;
    const isWin = idx === 0 && m.totalTrades > 0;
    return `
      <tr class="${isSel ? 'bt-row-selected' : ''} ${isWin ? 'bt-row-winner' : ''}" data-bt-pick="${r.modelId}" style="cursor:pointer;">
        <td class="num"><strong>#${idx + 1}</strong> ${isWin ? '<span class="badge b-bull">BEST</span>' : ''}</td>
        <td>
          <strong>${escapeHtml(r.name)}</strong>
          ${isActive ? ' <span class="badge b-accent">ACTIVE</span>' : ''}
          <div class="muted" style="font-size:10px;">${escapeHtml(r.desc)}</div>
        </td>
        <td class="num">${m.totalTrades}${m.skippedInvalid ? ` <span class="muted">(${m.skippedInvalid} skip)</span>` : ''}</td>
        <td class="num ${m.winRate >= 50 ? 'bull' : ''}" style="font-weight:700;">${m.winRate}%</td>
        <td class="num">${m.t1Rate}% / ${m.t2Rate}% / ${m.t3Rate}%</td>
        <td class="num bear">${m.slRate}%</td>
        <td class="num">${m.avgSLPts}</td>
        <td class="num ${m.profitFactor >= 1.5 ? 'bull' : m.profitFactor < 1 ? 'bear' : ''}" style="font-weight:700;">${m.profitFactor}</td>
        <td class="num ${m.expectancyR >= 0 ? 'bull' : 'bear'}">${m.expectancyR >= 0 ? '+' : ''}${m.expectancyR}R</td>
        <td class="num ${m.netSpotPts >= 0 ? 'bull' : 'bear'}">${m.netSpotPts >= 0 ? '+' : ''}${m.netSpotPts}</td>
        <td class="num ${m.netINR >= 0 ? 'bull' : 'bear'}" style="font-weight:800;">${fmtINR(m.netINR, true)}</td>
        <td class="num bear">${fmtINR(-m.maxDrawdownINR)}</td>
        <td>
          <div class="flex">
            <button class="btn btn-sm btn-ghost" data-bt-inspect="${r.modelId}">Inspect</button>
            <button class="btn btn-sm ${isActive ? 'btn-bull' : ''}" data-bt-apply="${r.modelId}">${isActive ? 'Active' : 'Apply'}</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  const selectBtSlModel = (modelId) => {
    state.backtestSelectedModel = modelId;
    if (state.backtestBars && report) {
      const instObj = getInstrumentBySymbol(report.instrument) || getInstrumentBySymbol('NIFTY');
      state.backtestStructureReport = runStructureComparisonBacktest({
        instrument: instObj, bars5m: state.backtestBars, strategyCfg: getActiveStrategyConfig(),
        slModelId: modelId, options: report.options || {}
      });
    }
    renderBacktestPage();
  };
  tbody.querySelectorAll('[data-bt-pick]').forEach((tr) => {
    tr.onclick = (e) => {
      if (e.target.closest('button')) return;
      selectBtSlModel(tr.dataset.btPick);
    };
  });
  tbody.querySelectorAll('[data-bt-inspect]').forEach((b) => {
    b.onclick = () => selectBtSlModel(b.dataset.btInspect);
  });
  tbody.querySelectorAll('[data-bt-apply]').forEach((b) => {
    b.onclick = () => applySLModelToLiveStrategy(b.dataset.btApply, report.options?.targetMode);
  });

  // Render Comparative Equity Curves Canvas
  renderBacktestCurvesCanvas(document.getElementById('bt-equity-canvas'), report.results, state.backtestSelectedModel);

  // Render Selected Model Summary + Trade Log
  const selModel = report.results.find((r) => r.modelId === state.backtestSelectedModel) || report.ranked[0];
  if (selModel) {
    const sm = selModel.metrics;
    document.getElementById('bt-selected-summary').innerHTML =
      `<strong>${escapeHtml(selModel.name)}</strong> — ` +
      `Wins: <strong class="bull">${sm.wins}</strong> · Losses: <strong class="bear">${sm.losses}</strong> · BE: <strong>${sm.breakeven}</strong> · ` +
      `Max Streak: <strong>${sm.maxWinStreak}W / ${sm.maxLossStreak}L</strong> · ` +
      `Gross: <span class="num">${fmtINR(sm.grossINR, true)}</span> · Charges+Slip: <span class="num">${fmtINR(sm.chargesINR)}</span>` +
      (sm.fallbackCount ? ` · Fallbacks used: <strong>${sm.fallbackCount}</strong>` : '');

    document.getElementById('bt-trades-title').textContent = `Trades — ${selModel.short}`;
    document.getElementById('bt-trades-count').textContent = `${selModel.trades.length} trades`;

    if (!selModel.trades.length) {
      tBody.innerHTML = '<tr><td colspan="10" class="muted">No trades generated for this SL model in the selected window.</td></tr>';
    } else {
      tBody.innerHTML = [...selModel.trades].reverse().map((t) => `
        <tr>
          <td class="num">${fmtISTDate(t.entryTime)} ${fmtISTTime(t.entryTime).slice(0, 5)}</td>
          <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span> <span class="muted" style="font-size:10px;">${t.setup}</span></td>
          <td class="num">${t.entry}</td>
          <td class="num bear">${t.initialSL}</td>
          <td class="num">${t.exitPrice}</td>
          <td><span class="badge ${t.exitReason.includes('T3') || t.exitReason.includes('T2') || t.exitReason.includes('T1') ? 'b-bull' : t.exitReason === 'SL_HIT' ? 'b-bear' : 'b-neutral'}">${t.exitReason}</span></td>
          <td class="num ${t.rMultiple >= 0 ? 'bull' : 'bear'}">${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple}R</td>
          <td class="num ${t.netSpotPts >= 0 ? 'bull' : 'bear'}">${t.netSpotPts >= 0 ? '+' : ''}${t.netSpotPts}</td>
          <td class="num ${t.netINR >= 0 ? 'bull' : 'bear'}" style="font-weight:700;">${fmtINR(t.netINR, true)}</td>
          <td><button class="btn btn-sm btn-ghost" data-bt-chart="${t.entryTime}">Chart</button></td>
        </tr>`).join('');

      tBody.querySelectorAll('[data-bt-chart]').forEach((b) => {
        b.onclick = async () => {
          const ts = Number(b.dataset.btChart);
          navigateTo('dashboard');
          await selectActiveSymbol(report.instrument, { autoFetch: false });
          mainChart.focusTimestamp(ts);
        };
      });
    }
  }
}

// ---------- PAGE 7: STRATEGY CENTRE ----------
// ---------- Lazy-Loaded Strategy-Wise Visual Chart & SL/TP Boxes (v4.7.1 — 0KB Initial Boot Cost!) ----------
let _stratChartMod = null;
async function loadStrategyChartModule() {
  if (!_stratChartMod) _stratChartMod = await import('./strategy-chart.js');
  return _stratChartMod;
}

function buildStrategyReplayDataset() {
  const sym = document.getElementById('st-rep-sym')?.value || state.activeSymbol || 'NIFTY';
  const stratId = document.getElementById('st-rep-strat')?.value || 'SUPERTREND_PRO_V2';
  const dateSel = document.getElementById('st-rep-date');
  const exitRule = document.getElementById('st-rep-exit')?.value || uiPrefs.liveExitRule || 'PARTIAL_T1_TRAIL';
  const inst = getInstrumentBySymbol(sym) || getInstrumentBySymbol('NIFTY');

  let bars5mAll = [], bars1mAll = [], bars60mAll = null;
  if (isDemoActive()) {
    bars5mAll = demoEngine.getVisibleBars();
  } else {
    const pack = state.barsBySymbol.get(sym);
    bars5mAll = pack?.bars5m || [];
    bars1mAll = pack?.bars1m || [];
    bars60mAll = pack?.bars60m || null;
  }

  const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
  const uniqueDays = Array.from(new Set(bars5mAll.map((b) => getDayIST(b.time)))).sort().reverse();
  if (dateSel) {
    const prevVal = dateSel.value;
    dateSel.innerHTML = uniqueDays.length
      ? uniqueDays.slice(0, 15).map((d, idx) => `<option value="${d}">${d}${idx === 0 ? ' (Latest)' : ''}</option>`).join('')
      : '<option value="LATEST">No cached days</option>';
    if (uniqueDays.includes(prevVal)) dateSel.value = prevVal;
  }
  const chosenDate = (dateSel && uniqueDays.includes(dateSel.value)) ? dateSel.value : (uniqueDays[0] || '');
  const sessionBars = chosenDate ? bars5mAll.filter((b) => getDayIST(b.time) === chosenDate) : bars5mAll.slice(-75);

  const cfg = getActiveStrategyConfig();
  const fullSeries = bars5mAll.length ? computeChartIndicators(bars5mAll, cfg) : null;
  let sessionSeries = null;
  if (fullSeries && sessionBars.length) {
    const idxMap = [];
    const tsSet = new Set(sessionBars.map((b) => b.time));
    bars5mAll.forEach((b, i) => { if (tsSet.has(b.time)) idxMap.push(i); });
    const sliceArr = (arr) => Array.isArray(arr) ? idxMap.map((i) => arr[i]) : null;
    sessionSeries = {
      supertrend: sliceArr(fullSeries.supertrend),
      stDir: sliceArr(fullSeries.stDir),
      ema8: sliceArr(fullSeries.ema8),
      ema21: sliceArr(fullSeries.ema21),
      ema200: sliceArr(fullSeries.ema200)
    };
  }

  let signals = [], orbRange = null;
  if (bars5mAll.length >= 20) {
    const stEval = evaluateSupertrendStrategy(inst, bars5mAll, bars60mAll, cfg);
    const orbEval = evaluateORB930Strategy(inst, bars5mAll, cfg, bars1mAll.length >= 15 ? bars1mAll : null);
    const vwEval = evaluateVwapPriceActionStrategy(inst, bars5mAll, cfg);
    orbRange = orbEval?.orbRange || null;

    if (stratId === 'SUPERTREND_PRO_V2') signals = stEval?.signals || [];
    else if (stratId === 'ORB_930_935') signals = orbEval?.signals || [];
    else if (stratId === 'VWAP_PRICE_ACTION') signals = vwEval?.signals || [];
    else if (stratId === 'HERO_ZERO_EXPIRY') {
      const hzSigs = [];
      for (let k = 22; k < sessionBars.length; k++) {
        const hz = evaluateHeroZeroExpirySignal({ instrument: inst, bars5m: sessionBars.slice(0, k + 1), isExpiryToday: true, minVolRatio: 1.2 });
        if (hz?.signal && !hzSigs.some((x) => x.id === hz.signal.id)) hzSigs.push(hz.signal);
      }
      signals = hzSigs;
    } else {
      signals = [...(stEval?.signals || []), ...(orbEval?.signals || []), ...(vwEval?.signals || [])].sort((a, b) => a.timestamp - b.timestamp);
    }
  }

  const daySignals = chosenDate ? signals.filter((s) => getDayIST(s.timestamp) === chosenDate) : signals;
  const sc = daySignals.length
    ? evaluateSignalsPredictionVsActual(daySignals, bars5mAll, {
        exitRule,
        lotSize: inst.lotSize || 65,
        strikeStep: inst.strikeStep || 50,
        targetDelta: uiPrefs.greeksEntry?.targetDelta || 0.55
      })
    : { rows: [] };

  return {
    symbol: inst.symbol, name: inst.name, exchange: inst.exchange, precision: inst.precision ?? 1,
    strategyId: stratId, exitRule, sessionDate: chosenDate,
    bars5m: sessionBars, rows: sc.rows || [], series: sessionSeries, orbRange, mode: state.workspaceMode
  };
}

async function renderStrategyReplayPanel({ fetchIfMissing = false } = {}) {
  const symSel = document.getElementById('st-rep-sym');
  if (symSel && !symSel.dataset.inited) {
    symSel.dataset.inited = '1';
    if (['NIFTY', 'SENSEX', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'].includes(state.activeSymbol)) symSel.value = state.activeSymbol;
  }
  const sym = symSel?.value || state.activeSymbol || 'NIFTY';
  if (fetchIfMissing && !isDemoActive() && !state.barsBySymbol.get(sym)?.bars5m?.length) {
    try { await fetchInstrumentData(sym, true, false); } catch (_) {}
  }

  const data = buildStrategyReplayDataset();
  const rows = data.rows;
  const wins = rows.filter((r) => (Number(r.actualPts) || 0) > 0).length;
  const losses = rows.filter((r) => (Number(r.actualPts) || 0) < 0).length;
  const winPct = rows.length ? Math.round((wins / rows.length) * 100) : 0;
  const sumPts = rows.reduce((s, r) => s + (Number(r.actualPts) || 0), 0);
  const sumOptNet = rows.reduce((s, r) => s + (Number(r.optNetINR) || 0), 0);
  const avgR = rows.length ? (rows.reduce((s, r) => s + (Number(r.actualR) || 0), 0) / rows.length) : 0;

  const kpiBox = document.getElementById('st-rep-kpis');
  if (kpiBox) {
    kpiBox.innerHTML = [
      { lbl: 'Session Signals', val: `${rows.length}`, cls: '', sub: `${wins}W / ${losses}L (${winPct}% Win)` },
      { lbl: 'Net Spot Points', val: `${sumPts >= 0 ? '+' : ''}${sumPts.toFixed(1)} pt`, cls: sumPts >= 0 ? 'bull' : 'bear', sub: `${data.sessionDate || 'Latest'} · ${data.bars5m.length}/75 bars` },
      { lbl: 'Est. Option Net (1L)', val: fmtINR(sumOptNet, true), cls: sumOptNet >= 0 ? 'bull' : 'bear', sub: `Exit Rule: ${data.exitRule}` },
      { lbl: 'Avg Risk-Reward', val: `${avgR >= 0 ? '+' : ''}${avgR.toFixed(2)}R`, cls: avgR >= 0 ? 'bull' : 'bear', sub: 'SL/TP Boxes drawn up to T3' }
    ].map((c) => `<div class="kpi-card"><div class="kpi-lbl">${c.lbl}</div><div class="kpi-val num ${c.cls}">${c.val}</div><div class="kpi-sub">${c.sub}</div></div>`).join('');
  }

  const tbody = document.getElementById('st-rep-tbody');
  if (tbody) {
    tbody.innerHTML = rows.length
      ? rows.map((r) => {
          const dIst = new Date((r.entryTime || r.timestamp) + 19800000);
          const tm = `${String(dIst.getUTCHours()).padStart(2, '0')}:${String(dIst.getUTCMinutes()).padStart(2, '0')}`;
          const isWin = (Number(r.actualPts) || 0) > 0;
          return `
            <tr>
              <td class="num"><strong>${tm}</strong></td>
              <td><span class="badge b-neutral">${formatStrategyShortName(r.strategyId)}</span></td>
              <td><span class="badge ${r.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${r.direction}</span> <span style="font-size:10px;">${r.tier || ''}</span></td>
              <td class="num">${Number(r.predictedEntry).toFixed(1)}</td>
              <td class="num bear">${Number(r.predictedSL).toFixed(1)}</td>
              <td class="num bull" style="font-size:10.5px;">${Math.round(r.predictedT1)} / ${Math.round(r.predictedT2)} / ${Math.round(r.predictedT3)}</td>
              <td><span class="badge ${isWin ? 'b-bull' : 'b-bear'}">${r.outcome}</span></td>
              <td class="num ${isWin ? 'bull' : 'bear'}">${r.actualPts >= 0 ? '+' : ''}${Number(r.actualPts).toFixed(1)}</td>
              <td class="num ${r.actualR >= 0 ? 'bull' : 'bear'}">${r.actualR >= 0 ? '+' : ''}${Number(r.actualR || 0).toFixed(2)}R</td>
              <td class="num ${(r.optNetINR || 0) >= 0 ? 'bull' : 'bear'}" style="font-weight:700;">${fmtINR(r.optNetINR || 0, true)}</td>
            </tr>`;
        }).join('')
      : `<tr><td colspan="10" class="muted" style="text-align:center;padding:14px;">No confirmed signals for <strong>${data.strategyId}</strong> on ${data.sessionDate || 'this session'}. Try switching Strategy or Session Date.</td></tr>`;
  }

  try {
    const mod = await loadStrategyChartModule();
    const cv = document.getElementById('strat-replay-canvas');
    if (cv) mod.renderStrategyReplayCanvas({ canvas: cv, ...data });
  } catch (_) {}
}

['st-rep-sym', 'st-rep-strat', 'st-rep-date', 'st-rep-exit'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => renderStrategyReplayPanel({ fetchIfMissing: id === 'st-rep-sym' }));
});

document.getElementById('btn-st-rep-dl')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget, orig = btn?.textContent || '↓ Strategy PNG';
  if (btn) { btn.disabled = true; btn.textContent = 'Rendering…'; }
  try {
    const mod = await loadStrategyChartModule();
    const data = buildStrategyReplayDataset();
    if (!data.bars5m.length) { alert('Load 5m candles for this symbol first.'); return; }
    const { blob } = await mod.renderStrategyPosterPNGBlob(data);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${data.symbol.toLowerCase()}-${data.strategyId.toLowerCase()}-sltp-${data.sessionDate || 'session'}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    showToast({ type: 'ENTRY', title: 'Strategy Chart PNG Saved', body: `Downloaded ${data.symbol} ${data.strategyId} SL/TP Boxes PNG.` });
  } catch (err) {
    alert(`Strategy PNG Failed: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
});

document.getElementById('btn-st-rep-tg')?.addEventListener('click', async (e) => {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  const btn = e.currentTarget, orig = btn?.textContent || '✈ Send to TG';
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
    const liveChatId = document.getElementById('notif-tg-chat')?.value.trim() || notifMgr.prefs.telegramChatId || '';
    const mod = await loadStrategyChartModule();
    const data = buildStrategyReplayDataset();
    if (!data.bars5m.length) { alert('Load 5m candles for this symbol first.'); return; }
    const { blob, summary } = await mod.renderStrategyPosterPNGBlob(data);
    const caption = mod.buildStrategyChartTelegramCaption({ ...data, summary });
    await notifMgr.sendTelegramPhoto(blob, {
      caption,
      filename: `${data.symbol.toLowerCase()}-${data.strategyId.toLowerCase()}-sltp-${data.sessionDate || 'session'}.png`,
      chatId: liveChatId
    });
    soundEngine.playTune('ENTRY', true);
    showToast({ type: 'ENTRY', title: 'Strategy Chart Sent to Telegram!', body: `${data.symbol} · ${data.strategyId} (${summary.total} signals, ${summary.winPct}% Win)` });
  } catch (err) {
    alert(`Strategy Chart TG Send Failed: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
});

function renderStrategyCentre() {
  renderStrategyReplayPanel({ fetchIfMissing: false });
  const closed = activeTM().getClosedTrades();
  const statsFor = (sid) => {
    const list = closed.filter((t) => t.strategyId === sid);
    const net = list.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);
    const wins = list.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) > 0).length;
    return { count: list.length, net, winRate: list.length ? ((wins / list.length) * 100).toFixed(1) : '0.0' };
  };

  const cfg = getActiveStrategyConfig();
  const activeSlMeta = SL_MODELS.find((m) => m.id === (cfg.slModel || 'ATR_BASELINE')) || SL_MODELS[0];
  const scSlBadge = document.getElementById('sc-active-sl-badge');
  if (scSlBadge) scSlBadge.textContent = `Active SL: ${activeSlMeta.short} (${cfg.targetMode === 'FIXED_ATR' ? 'Fixed ATR TP' : 'R-Multiple TP'})`;
  const defs = [
    {
      key: 'supertrend',
      id: 'SUPERTREND_PRO_V2',
      name: 'Supertrend Pro V2 (1:1 Pine Port)',
      desc: 'Non-repainting closed-candle Flip, EMA21 Pullback, Breakout & Reversal signals gated by EMA200, 60m HTF EMA50, ADX, ATR volatility bands, session window, and VWAP confluence.',
      instruments: 'Indices (via CE/PE Options), NSE Stocks, Index/Stock Futures & Options',
      timeframes: '5m Primary + 60m Completed HTF (Overlays on all TFs)',
      params: `ST(${cfg.stLen}, ${cfg.stMult}) · EMA${cfg.emaLen} · PB${cfg.pbLen} · ADX>${cfg.adxMin} · SL: ${(SL_MODELS.find((m) => m.id === (cfg.slModel || 'ATR_BASELINE'))?.short || cfg.slModel)} · R ${cfg.t1R}/${cfg.t2R}/${cfg.t3R}`,
      configurable: true
    },
    {
      key: 'cleanLevelsIntraday',
      id: 'CLEAN_LEVELS_INTRADAY',
      name: 'Clean Levels — 5m Intraday Playbook',
      desc: 'Computes 6 locked high-to-low daily Resistance/Support confluence zones from completed previous-day OHLC and generates 4 intraday 5m entry setups with 14% Daily ATR SL buffer.',
      instruments: 'Indices & NSE Cash/F&O Stocks',
      timeframes: 'Daily Completed OHLC → 5m Execution',
      params: 'Cluster Tol 0.18% · Min Spacing 0.32% · Half-Zone 0.0465% · SL 14% Daily ATR14',
      configurable: false
    },
    {
      key: 'cleanLevelsSwing',
      id: 'CLEAN_LEVELS_SWING',
      name: 'Clean Levels — Multi-Day Swing Engine',
      desc: 'Identifies 4 institutional multi-day swing zones (Demand Base, Deep Value, Breakout Momentum, Supply Short) with 42% Daily ATR14 SL buffer and daily-close confirmation.',
      instruments: 'Indices & NSE Cash/F&O Stocks',
      timeframes: 'Daily Completed OHLC (Multi-Day Hold)',
      params: '42% Daily ATR14 SL Buffer · Daily Close SL Confirmation',
      configurable: false
    },
    {
      key: 'orb930',
      id: 'ORB_930_935',
      name: '09:30–09:35 5m ORB (Breakout + Rejections)',
      desc: 'Locks High/Mid/Low of the 09:30–09:35 IST candle and trades 3 setups: Clean Breakout, Post-Breakout Retest Rejection at ORB line, and Pre-Momentum / Fakeout Line Rejection with next-candle open entry.',
      instruments: 'NIFTY, SENSEX, BANKNIFTY, FINNIFTY, MIDCPNIFTY & NSE Stocks',
      timeframes: '5m Primary (09:35–14:45 IST · Wide-Range ATR Guard)',
      params: 'Max 1 Trade/Side/Day · Next-Candle Open (HH:MM:01) · 1R/2R/3R',
      configurable: false
    },
    {
      key: 'vwapPA',
      id: 'VWAP_PRICE_ACTION',
      name: 'VWAP Price Action (Pullback, Reclaim & Confluence)',
      desc: 'Trades 5m VWAP Pullback Rejections, Momentum VWAP Reclaims/Breakdowns, and VWAP + EMA 8/13 Confluence Bounces (Session TWAP fallback clearly labelled on zero-volume Spot Indices).',
      instruments: 'Indices & NSE Cash/F&O Stocks',
      timeframes: '5m Primary (09:30–15:00 IST)',
      params: 'Rejection Wick SL ±0.15×ATR · Next-Candle Open (HH:MM:01) · 1R/2R/3R',
      configurable: false
    },
    {
      key: 'spreadEngine',
      id: 'SPREAD_AUTO_ENGINE',
      name: 'Auto Best-Benefit Option Spreads (Co-Execution)',
      desc: 'Runs Credit Spreads (Bull Put/Bear Call), Debit Spreads (Bull Call/Bear Put) & Sideways Iron Condors alongside Single Options via Buy-First/Sell-First Virtual Spread Brackets.',
      instruments: 'NIFTY, SENSEX, BANKNIFTY, FINNIFTY, MIDCPNIFTY (Same-Expiry Hedged)',
      timeframes: 'Live Option Chain + 5m Signals + 24×7 Cloud Worker',
      params: `Single: ${uiPrefs.spreadCfg?.singleOptEnabled ? 'ON' : 'OFF'} · Spreads: ${uiPrefs.spreadCfg?.spreadEnabled ? 'ON' : 'OFF'} · Mode: ${uiPrefs.spreadCfg?.coExecMode} · Credit Book: ${uiPrefs.spreadCfg?.creditTargetPct ?? 60}%`,
      configurable: false
    }
  ];

  document.getElementById('strategy-centre-grid').innerHTML = defs.map((d) => {
    const st = statsFor(d.id);
    const enabled = Boolean(state.engines[d.key]);
    return `
      <div class="panel" style="display:flex;flex-direction:column;justify-content:space-between;gap:10px;">
        <div>
          <div class="row" style="margin-bottom:6px;">
            <strong style="font-size:13.5px;">${d.name}</strong>
            <span class="badge ${enabled ? 'b-bull' : 'b-neutral'}">${enabled ? 'ACTIVE' : 'DISABLED'}</span>
          </div>
          <p class="muted" style="font-size:12px;margin-bottom:8px;">${d.desc}</p>
          <div style="font-size:11.5px;display:flex;flex-direction:column;gap:4px;">
            <div><span class="muted">Instruments:</span> ${d.instruments}</div>
            <div><span class="muted">Timeframes:</span> ${d.timeframes}</div>
            <div><span class="muted">Parameters:</span> <span class="num">${d.params}</span></div>
            <div style="margin-top:4px;padding-top:6px;border-top:1px solid var(--border-subtle);">
              <span class="muted">Performance:</span> <strong class="num">${st.count} trades · ${st.winRate}% Win · <span class="${st.net >= 0 ? 'bull' : 'bear'}">${fmtINR(st.net, true)}</span></strong>
            </div>
          </div>
        </div>
        <div class="flex">
          <button class="btn btn-sm ${enabled ? 'btn-ghost' : 'btn-bull'}" data-sc-toggle="${d.key}">${enabled ? 'Disable Engine' : 'Enable Engine'}</button>
          ${d.configurable ? '<button class="btn btn-sm btn-ghost" id="btn-sc-config-st">Configure Parameters</button>' : ''}
        </div>
      </div>`;
  }).join('');

  document.querySelectorAll('[data-sc-toggle]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.scToggle;
      if (!confirm(`Confirm ${state.engines[k] ? 'disabling' : 'enabling'} strategy engine "${k}"?`)) return;
      state.engines[k] = !state.engines[k]; if (k === 'spreadEngine') { uiPrefs.spreadCfg.spreadEnabled = state.engines[k]; saveUIPrefs(); syncCloudAutomationConfig(true); }
      localStorage.setItem('st_engines', JSON.stringify(state.engines));
  syncCloudAutomationConfig(true);
      syncSettingsInputs();
      renderAll();
    };
  });

  document.getElementById('btn-sc-config-st')?.addEventListener('click', () => openStrategyConfigModal());
}

function openStrategyConfigModal() {
  const c = getActiveStrategyConfig();
  openModal('Configure Supertrend Pro V2 Parameters (Propagates Everywhere)', `
    <p class="muted" style="font-size:12px;">Default values match <code>Supertrend_Pro_Nifty_Signal_V2 (Final).pine</code> 1:1. Saving immediately re-evaluates all cached charts, signals, and scanner rows.</p>
    <div class="grid-3">
      <div><label class="field-lbl">ST ATR Length</label><input id="sc-stLen" type="number" class="inp num" value="${c.stLen}" /></div>
      <div><label class="field-lbl">ST Multiplier</label><input id="sc-stMult" type="number" step="0.1" class="inp num" value="${c.stMult}" /></div>
      <div><label class="field-lbl">Trend EMA Len</label><input id="sc-emaLen" type="number" class="inp num" value="${c.emaLen}" /></div>
      <div><label class="field-lbl">Pullback EMA Len</label><input id="sc-pbLen" type="number" class="inp num" value="${c.pbLen}" /></div>
      <div><label class="field-lbl">ADX Minimum</label><input id="sc-adxMin" type="number" step="0.5" class="inp num" value="${c.adxMin}" /></div>
      <div><label class="field-lbl">SL ATR Mult</label><input id="sc-slMult" type="number" step="0.1" class="inp num" value="${c.slMult}" /></div>
      <div><label class="field-lbl">Target 1 (R)</label><input id="sc-t1R" type="number" step="0.1" class="inp num" value="${c.t1R}" /></div>
      <div><label class="field-lbl">Target 2 (R)</label><input id="sc-t2R" type="number" step="0.1" class="inp num" value="${c.t2R}" /></div>
      <div><label class="field-lbl">Target 3 (R)</label><input id="sc-t3R" type="number" step="0.1" class="inp num" value="${c.t3R}" /></div>
      <div style="grid-column:1/3;">
        <label class="field-lbl">Active Stop-Loss Rule (Choose from Backtester)</label>
        <select id="sc-slModel" class="sel">${SL_MODELS.map((m) => `<option value="${m.id}" ${(c.slModel || 'ATR_BASELINE') === m.id ? 'selected' : ''}>${m.name}</option>`).join('')}</select>
      </div>
      <div>
        <label class="field-lbl">Target Mode</label>
        <select id="sc-targetMode" class="sel">
          <option value="R_MULTIPLE" ${(c.targetMode || 'R_MULTIPLE') === 'R_MULTIPLE' ? 'selected' : ''}>Scale 1R/2R/3R</option>
          <option value="FIXED_ATR" ${c.targetMode === 'FIXED_ATR' ? 'selected' : ''}>Fixed 1.5×ATR</option>
        </select>
      </div>
    </div>
  `, `
    <button class="btn btn-sm btn-ghost" id="btn-sc-reset-def">Reset Exact Pine V2 Defaults</button>
    <button class="btn btn-sm" id="btn-sc-save-cfg">Confirm &amp; Apply Everywhere</button>
  `);

  document.getElementById('btn-sc-reset-def').onclick = () => {
    if (!confirm('Reset all Supertrend Pro V2 parameters back to exact Pine v6 defaults?')) return;
    strategyCfgOverrides = {};
    localStorage.removeItem(STRAT_CFG_KEY);
    closeModal('modal-generic');
    reEvaluateAllCachedSymbols();
  };
  document.getElementById('btn-sc-save-cfg').onclick = () => {
    if (!confirm('Confirm updating Supertrend Pro V2 parameters across all views?')) return;
    strategyCfgOverrides = {
      stLen: Number(document.getElementById('sc-stLen').value) || DEFAULT_STRATEGY_CONFIG.stLen,
      stMult: Number(document.getElementById('sc-stMult').value) || DEFAULT_STRATEGY_CONFIG.stMult,
      emaLen: Number(document.getElementById('sc-emaLen').value) || DEFAULT_STRATEGY_CONFIG.emaLen,
      pbLen: Number(document.getElementById('sc-pbLen').value) || DEFAULT_STRATEGY_CONFIG.pbLen,
      adxMin: Number(document.getElementById('sc-adxMin').value) || DEFAULT_STRATEGY_CONFIG.adxMin,
      slMult: Number(document.getElementById('sc-slMult').value) || DEFAULT_STRATEGY_CONFIG.slMult,
      t1R: Number(document.getElementById('sc-t1R').value) || DEFAULT_STRATEGY_CONFIG.t1R,
      t2R: Number(document.getElementById('sc-t2R').value) || DEFAULT_STRATEGY_CONFIG.t2R,
      t3R: Number(document.getElementById('sc-t3R').value) || DEFAULT_STRATEGY_CONFIG.t3R,
      slModel: document.getElementById('sc-slModel')?.value || 'ATR_BASELINE',
      targetMode: document.getElementById('sc-targetMode')?.value || 'R_MULTIPLE'
    };
    localStorage.setItem(STRAT_CFG_KEY, JSON.stringify(strategyCfgOverrides));
    closeModal('modal-generic');
    showToast({ type: 'NEW_SIGNAL', title: 'Strategy Config Applied', body: 'Re-evaluated all cached symbols & charts.' });
    reEvaluateAllCachedSymbols();
  };
}

// ---------- PAGE 8: DEMO TRADING ----------
function renderDemoPage() {
  const scSel = document.getElementById('demo-scenario');
  if (!scSel.options.length) {
    scSel.innerHTML = DEMO_SCENARIOS.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
  }
  scSel.value = demoEngine.scenarioId;
  document.getElementById('demo-symbol').value = demoEngine.symbol;
  document.getElementById('demo-capital').value = demoEngine.execEngine.riskCfg.availableCapital;
  const scObj = DEMO_SCENARIOS.find((x) => x.id === demoEngine.scenarioId);
  document.getElementById('demo-scenario-desc').textContent = scObj?.description || '';
  document.getElementById('demo-progress-meta').textContent =
    `${demoEngine.playing ? 'PLAYING' : 'PAUSED'} · Bar ${demoEngine.cursor}/${demoEngine.allBars.length} · LTP ${demoEngine.getCurrentLTP()?.toFixed(2) ?? '--'}`;

  const dtm = demoEngine.tradeManager;
  const dex = demoEngine.execEngine;
  const open = dtm.getOpenTrades();
  const closed = dtm.getClosedTrades();
  const realPnL = closed.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);
  const unreal = open.reduce((s, t) => s + dtm.calcUnrealizedPnL(t, Number.isFinite(t.lastMarkedPrice) ? t.lastMarkedPrice : t.originalEntry), 0);

  document.getElementById('demo-kpi-strip').innerHTML = [
    { lbl: 'Demo Capital', val: fmtINR(dex.riskCfg.availableCapital), sub: 'Isolated Virtual Funds' },
    { lbl: 'Demo Net P&L', val: fmtINR(realPnL + unreal, true), cls: (realPnL + unreal) >= 0 ? 'bull' : 'bear', sub: `Realised ${fmtINR(realPnL, true)}` },
    { lbl: 'Demo Open Positions', val: String(open.length), sub: `${closed.length} closed trades` },
    { lbl: 'Signals Detected', val: String(demoEngine.lastResult?.signals?.length || 0), sub: 'Real Supertrend Pro V2' },
    { lbl: 'Broker Isolation', val: '100% SAFE', cls: 'bull', sub: 'Zero Upstox/Sahi calls' }
  ].map((k) => `<div class="kpi-card"><div class="kpi-lbl">${k.lbl}</div><div class="kpi-val num ${k.cls || ''}">${k.val}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  const oBody = document.getElementById('demo-open-tbody');
  oBody.innerHTML = open.length ? open.map((t) => {
    const mark = Number.isFinite(t.lastMarkedPrice) ? t.lastMarkedPrice : t.originalEntry;
    const u = dtm.calcUnrealizedPnL(t, mark);
    return `<tr>
      <td><strong>${t.instrument}</strong></td>
      <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span></td>
      <td class="num">${t.originalEntry} / ${mark}</td>
      <td class="num">${t.remainingQuantity}</td>
      <td class="num bear">${t.currentSL}</td>
      <td class="num">${t.targets.t1}/${t.targets.t2}/${t.targets.t3}</td>
      <td class="num ${u >= 0 ? 'bull' : 'bear'}">${fmtINR(u, true)}</td>
      <td><button class="btn btn-sm btn-bear" data-demo-exit="${t.tradeId}">Exit</button></td>
    </tr>`;
  }).join('') : '<tr><td colspan="8" class="muted">Click Play or +1 Bar to simulate signals and demo execution.</td></tr>';

  oBody.querySelectorAll('[data-demo-exit]').forEach((b) => {
    b.onclick = async () => {
      const t = open.find((x) => x.tradeId === b.dataset.demoExit);
      await dex.exitPosition(b.dataset.demoExit, t?.lastMarkedPrice ?? t?.originalEntry ?? 100, 'DEMO_MANUAL_EXIT');
      renderAll();
    };
  });

  const cBody = document.getElementById('demo-closed-tbody');
  cBody.innerHTML = closed.length ? closed.slice(0, 20).map((t) => {
    const net = t.netPnL ?? t.realizedPnL;
    return `<tr>
      <td><strong>${t.instrument}</strong></td>
      <td>${t.direction}</td>
      <td class="num">${t.originalEntry} → ${t.exitPrice}</td>
      <td><span class="badge b-neutral">${t.exitReason}</span></td>
      <td class="num ${net >= 0 ? 'bull' : 'bear'}">${fmtINR(net, true)}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="5" class="muted">No demo closed trades yet.</td></tr>';
}

demoEngine.onUpdate = () => {
  if (state.activePage === 'demo' || isDemoActive()) renderAll();
};

// ---------- PAGE 9: PAPER TRADING ----------
function renderPaperPage() {
  const open = tradeManager.getOpenTrades().filter((t) => (t.executionMode || 'PAPER') === 'PAPER');
  const closed = tradeManager.getClosedTrades().filter((t) => (t.executionMode || 'PAPER') === 'PAPER');
  const realPnL = closed.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);
  const unreal = open.reduce((s, t) => s + tradeManager.calcUnrealizedPnL(t, getTradeMarkPrice(t)), 0);
  const usedMargin = open.reduce((s, t) => s + (t.structureType === 'SPREAD' ? (Number(t.spreadMeta?.estHedgedMargin) || (t.originalEntry * t.remainingQuantity)) : (t.originalEntry * t.remainingQuantity)), 0);
  const bal = execEngine.riskCfg.availableCapital + realPnL;

  document.getElementById('paper-kpi-strip').innerHTML = [
    { lbl: 'Paper Balance', val: fmtINR(bal), sub: `Base ${fmtINR(execEngine.riskCfg.availableCapital)}` },
    { lbl: 'Available Margin', val: fmtINR(Math.max(0, bal - usedMargin)), sub: `Used ${fmtINR(usedMargin)}` },
    { lbl: 'Realised Net P&L', val: fmtINR(realPnL, true), cls: realPnL >= 0 ? 'bull' : 'bear', sub: `${closed.length} paper trades` },
    { lbl: 'Unrealised P&L', val: fmtINR(unreal, true), cls: unreal >= 0 ? 'bull' : 'bear', sub: `${open.length} open paper` },
    { lbl: 'Simulated Orders', val: String(execEngine.paperAdapter.orders.size), sub: 'Never hits live broker' }
  ].map((k) => `<div class="kpi-card"><div class="kpi-lbl">${k.lbl}</div><div class="kpi-val num ${k.cls || ''}">${k.val}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  const r = execEngine.riskCfg;
  document.getElementById('paper-cost-assumptions').innerHTML = `
    <span class="badge b-neutral">Brokerage: ₹${r.brokeragePerOrder}/order</span>
    <span class="badge b-neutral">STT/Taxes: ${(r.sttAndTaxesPct * 100).toFixed(3)}%</span>
    <span class="badge b-neutral">Spread: ${r.spreadBps} bps</span>
    <span class="badge b-neutral">Slippage: ${r.slippageBps} bps</span>
    <span class="badge b-accent">Qty Mode: ${r.quantityMode}</span>
  `;

  const orders = Array.from(execEngine.paperAdapter.orders.values()).sort((a, b) => b.timestamp - a.timestamp);
  document.getElementById('paper-orders-tbody').innerHTML = orders.length ? orders.slice(0, 25).map((o) => `
    <tr>
      <td class="num">${fmtISTDateTime(o.timestamp)}</td>
      <td class="num">${o.orderId.slice(-10)}</td>
      <td><strong>${o.symbol}</strong></td>
      <td><span class="badge ${o.side === 'BUY' ? 'b-bull' : 'b-bear'}">${o.side}</span></td>
      <td class="num">${o.filledQty}/${o.requestedQty}</td>
      <td class="num">${o.fillPrice}</td>
      <td><span class="badge b-neutral">${o.status}</span></td>
    </tr>`).join('') : '<tr><td colspan="7" class="muted">No simulated paper orders in current session.</td></tr>';

  const allPaper = [...open, ...closed].slice(0, 20);
  document.getElementById('paper-trades-tbody').innerHTML = allPaper.length ? allPaper.map((t) => {
    const val = t.status === 'CLOSED' ? fmtINR(t.netPnL ?? t.realizedPnL, true) : t.status;
    return `<tr>
      <td><strong>${t.instrument}</strong></td>
      <td>${t.direction}</td>
      <td class="num">${t.originalEntry}</td>
      <td class="num">${t.currentSL}</td>
      <td class="num">${t.executedQuantity}</td>
      <td class="num">${val}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="6" class="muted">No paper trades recorded yet.</td></tr>';
}

// ---------- PAGE 10: SETTINGS ----------
function selectSettingsSection(sec) {
  document.querySelectorAll('#settings-nav button').forEach((b) => b.classList.toggle('active', b.dataset.set === sec));
  document.querySelectorAll('.set-sec').forEach((p) => p.classList.toggle('hidden', p.dataset.setPanel !== sec));
}
document.querySelectorAll('#settings-nav button').forEach((b) => {
  b.addEventListener('click', () => selectSettingsSection(b.dataset.set));
});

function syncSettingsInputs() {
  const r = execEngine.riskCfg;
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };

  setVal('cfg-capital', r.availableCapital);
  setVal('cfg-margin', r.availableMargin);
  setVal('cfg-alloc-pct', r.maxCapitalAllocationPct);
  setVal('cfg-risk-pct', r.maxRiskPerTradePct);
  setVal('cfg-max-trades', r.maxDailyTrades);
  setVal('cfg-max-loss', r.maxDailyLoss);
  setVal('cfg-max-open', r.maxOpenPositions);
  setVal('cfg-max-inst', r.maxPerInstrumentExposure);
  setVal('cfg-max-strat', r.maxPerStrategyExposure);
  setVal('cfg-qty-mode', r.quantityMode);
  setVal('cfg-fixed-lots', r.globalFixedLots);
  setVal('cfg-fixed-shares', r.globalFixedShares);
  setVal('cfg-brokerage', r.brokeragePerOrder);
  setVal('cfg-spread-bps', r.spreadBps);
  setVal('cfg-slippage-bps', r.slippageBps);

  setVal('inp-worker', state.workerUrl);
  setVal('inp-worker-key', state.workerApiKey);
  setVal('cfg-data-adapter', uiPrefs.dataAdapter);
  setVal('cfg-theme', uiPrefs.theme);
  setVal('cfg-density', uiPrefs.density);
  setVal('cfg-chart-grid', String(uiPrefs.chartGrid !== false));
  setVal('cfg-animations', String(uiPrefs.animations !== false));

  ['supertrend', 'orb930', 'vwapPA', 'cleanLevelsIntraday', 'cleanLevelsSwing'].forEach((k) => setChk(`eng-${k}`, state.engines[k] !== false));
  setVal('cfg-sig-fresh-min', uiPrefs.signalFreshnessMin || 25);
  setChk('notif-inapp', notifMgr.prefs.inAppEnabled);
  setChk('notif-sound', notifMgr.prefs.soundEnabled !== false);
  setChk('notif-vibrate', soundEngine.prefs.vibrate !== false);
  setVal('notif-sound-pack', soundEngine.prefs.pack || 'FINTECH');
  const volPct = Math.round((soundEngine.prefs.volume ?? 0.75) * 100);
  setVal('notif-volume', volPct);
  const volLbl = document.getElementById('notif-vol-lbl');
  if (volLbl) volLbl.textContent = `${volPct}%`;
  setChk('notif-tg', notifMgr.prefs.telegramEnabled);
  setChk('notif-auto-chart-briefings', notifMgr.prefs.autoChartBriefings !== false);
  setChk('notif-pre-chart-on', notifMgr.prefs.preMarketChartEnabled !== false);
  setChk('notif-post-chart-on', notifMgr.prefs.postMarketChartEnabled !== false);
  setChk('notif-post-strat-chart-on', Boolean(notifMgr.prefs.postStrategyChartEnabled));
  setVal('notif-post-strat-filter', notifMgr.prefs.postStrategyChartFilter || 'ALL');
  setChk('notif-health-check-on', notifMgr.prefs.healthCheckEnabled !== false);
  setChk('notif-daily-digest-on', notifMgr.prefs.dailyDigestEnabled !== false);
  setVal('notif-pre-chart-time', notifMgr.prefs.preMarketChartTime || '09:05');
  setVal('notif-post-chart-time', notifMgr.prefs.postMarketChartTime || '15:35');
  updateChartScheduleBadge();
  setVal('notif-tg-chat', notifMgr.prefs.telegramChatId || '');
  setVal('notif-ntfy-topic', notifMgr.prefs.ntfyTopic || '');
  renderCloudStatusText();
  setChk('notif-email', notifMgr.prefs.emailEnabled);
  setVal('notif-email-to', notifMgr.prefs.emailTo || '');
  const permBadge = document.getElementById('notif-perm-badge');
  if (permBadge) {
    const p = notifMgr.getPushPermissionStatus();
    permBadge.textContent = `Browser Push: ${p.toUpperCase()}`;
    permBadge.className = `badge ${p === 'granted' ? 'b-bull' : p === 'denied' ? 'b-bear' : 'b-warn'}`;
  }
  syncSoundIcon();
  syncSecurityUI();
  renderSettingsTradeLists();
  syncClearVaultStats();

  syncAutomationControlsUI();

  const pf = document.getElementById('set-live-preflight');
  if (pf) {
    pf.innerHTML = `
      <strong>Live Execution Pre-Flight Checklist (Sahi Trade API v1):</strong><br/>
      1. Cloudflare Worker Health: <strong class="${state.conn.worker.state === 'connected' ? 'bull' : 'bear'}">${CONN_LABELS[state.conn.worker.state]}</strong><br/>
      2. Sahi Token Authentication: <strong class="${state.conn.sahi.state === 'connected' ? 'bull' : 'warn'}">${CONN_LABELS[state.conn.sahi.state]}</strong><br/>
      3. Sahi Static-IP VPS Gateway Verified: <strong class="${state.conn.sahi.staticIpVerified ? 'bull' : 'bear'}">${state.conn.sahi.staticIpVerified ? 'VERIFIED' : 'NOT VERIFIED (Live Blocked by Safety Gate)'}</strong>
    `;
  }
}

function renderInstrumentSearch(q = '') {
  const el = document.getElementById('inst-search-results');
  if (!el) return;
  el.innerHTML = searchInstruments(q).map((i) => {
    const inWL = state.watchlist.includes(i.symbol);
    return `<div class="row" style="padding:7px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
      <div><strong>${i.symbol}</strong> <span class="badge b-neutral">${i.category}</span><div class="muted" style="font-size:11px;">${i.name} · ${i.exchange} · Lot ${i.lotSize}</div></div>
      <button class="btn btn-sm ${inWL ? 'btn-ghost' : ''}" data-toggle-wl="${i.symbol}">${inWL ? 'Remove' : '+ Watchlist'}</button>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-toggle-wl]').forEach((b) => {
    b.onclick = () => {
      const sym = b.dataset.toggleWl;
      state.watchlist = state.watchlist.includes(sym) ? state.watchlist.filter((s) => s !== sym) : [...state.watchlist, sym];
      localStorage.setItem('st_watchlist', JSON.stringify(state.watchlist));
      renderInstrumentSearch(document.getElementById('inp-inst-search').value);
      renderAll();
    };
  });
}

// ---------- Emergency Control Panel ----------
function reportEmergencyResult(action, status, brokerResponse, failedOp = null) {
  const openCount = activeTM().getOpenTrades().reduce((s, t) => s + t.remainingQuantity, 0);
  document.getElementById('emg-status-output').innerHTML = `
    <div class="panel-title" style="margin-bottom:6px;">Action &amp; Broker Response Monitor</div>
    <div style="font-size:12px;display:flex;flex-direction:column;gap:3px;">
      <div><strong>Action Requested:</strong> ${escapeHtml(action)}</div>
      <div><strong>Execution Status:</strong> <span class="badge ${failedOp ? 'b-bear' : 'b-bull'}">${escapeHtml(status)}</span></div>
      <div><strong>Broker Response:</strong> <span class="num">${escapeHtml(brokerResponse)}</span></div>
      <div><strong>Remaining Open Quantity:</strong> <strong class="num">${openCount}</strong></div>
      ${failedOp ? `<div class="bear"><strong>Failed Operation:</strong> ${escapeHtml(failedOp)}</div>` : ''}
    </div>`;
}

function openEmergencyPanel() {
  document.getElementById('modal-emergency').classList.remove('hidden');
}

document.getElementById('btn-emergency-open')?.addEventListener('click', openEmergencyPanel);
document.getElementById('btn-trades-emergency')?.addEventListener('click', openEmergencyPanel);

document.getElementById('btn-emg-pause')?.addEventListener('click', () => {
  activeExec().pauseAutomation();
  reportEmergencyResult('Pause Automation', 'PAUSED', 'Execution controller paused.');
  renderAll();
});
document.getElementById('btn-emg-resume')?.addEventListener('click', () => {
  activeExec().resumeAutomation();
  reportEmergencyResult('Resume Automation', 'ACTIVE', 'Execution controller resumed.');
  renderAll();
});
document.getElementById('btn-emg-cancel')?.addEventListener('click', async () => {
  if (!confirm('Confirm cancelling ALL pending orders?')) return;
  const r = await activeExec().cancelAllPendingOrders();
  reportEmergencyResult('Cancel Pending Orders', r.ok ? 'CONFIRMED' : 'FAILED', JSON.stringify(r), r.ok ? null : (r.brokerResponse?.reason || 'Cancel error'));
  renderAll();
});
document.getElementById('btn-emg-exit-all')?.addEventListener('click', async () => {
  if (!confirm('CRITICAL: Confirm immediate exit of ALL active positions?')) return;
  const results = await activeExec().exitAllPositions((t) => getTradeMarkPrice(t));
  const failed = results.filter((x) => !x.ok);
  reportEmergencyResult(
    'Exit All Positions',
    failed.length ? 'PARTIAL / FAILED' : 'CONFIRMED',
    `Processed ${results.length} position(s).`,
    failed.length ? failed.map((f) => f.reason).join('; ') : null
  );
  renderAll();
});
document.getElementById('btn-emg-kill-live')?.addEventListener('click', () => {
  execEngine.disableLiveMode();
    liveExecEngine.disableLiveMode();
  switchWorkspaceMode('PAPER');
  reportEmergencyResult('Disable Live Trading', 'CONFIRMED', 'Switched to PAPER mode.');
});

// ---------- System Health, Docs, Notifications & Upgraded Mobile More Drawer ----------
document.getElementById('btn-open-health')?.addEventListener('click', async () => {
  const h = await verifyWorkerHealth(true);
  openModal('System Health & Diagnostics', `
    <div style="font-size:12px;display:flex;flex-direction:column;gap:6px;">
      <div class="row"><span>Cloudflare Worker</span><span class="badge ${state.conn.worker.state === 'connected' ? 'b-bull' : 'b-bear'}">${CONN_LABELS[state.conn.worker.state]}</span></div>
      <div class="row"><span>Cloudflare D1 Database</span><span class="badge ${h?.d1Bound ? 'b-bull' : 'b-neutral'}">${h?.d1Bound ? 'BOUND' : 'NOT VERIFIED'}</span></div>
      <div class="row"><span>TradeCoordinator Durable Object</span><span class="badge ${h?.durableObjectBound ? 'b-bull' : 'b-neutral'}">${h?.durableObjectBound ? 'BOUND' : 'NOT VERIFIED'}</span></div>
      <div class="row"><span>Upstox Free API</span><span class="badge ${state.conn.upstox.state === 'connected' ? 'b-bull' : 'b-warn'}">${CONN_LABELS[state.conn.upstox.state]}</span></div>
      <div class="row"><span>Sahi Trade API</span><span class="badge ${state.conn.sahi.state === 'connected' ? 'b-bull' : 'b-warn'}">${CONN_LABELS[state.conn.sahi.state]}</span></div>
      <div class="row"><span>Sahi Static-IP VPS Gateway</span><span class="badge ${state.conn.sahi.staticIpVerified ? 'b-bull' : 'b-bear'}">${state.conn.sahi.staticIpVerified ? 'VERIFIED' : 'NOT VERIFIED'}</span></div>
      <div class="row"><span>Service Worker / Offline PWA</span><span class="badge ${'serviceWorker' in navigator ? 'b-bull' : 'b-neutral'}">${'serviceWorker' in navigator ? 'SUPPORTED' : 'UNAVAILABLE'}</span></div>
      <div class="row"><span>Persistence Source</span><strong class="num">${activeTM().persistenceSource}</strong></div>
    </div>
  `);
});

document.getElementById('btn-open-docs')?.addEventListener('click', () => {
  openModal(
    'Complete Operations & User Manual (v4.7.1)',
    MANUAL_BODY_HTML,
    `
      <button class="btn btn-sm btn-ghost" id="btn-manual-download-html">Download Offline Manual (.html)</button>
      <button class="btn btn-sm btn-bull" id="btn-manual-print-pdf">Print / Save as PDF (A4)</button>
      <button class="btn btn-sm" data-close-modal="modal-generic">Close</button>
    `
  );
  document.getElementById('btn-manual-download-html')?.addEventListener('click', () => {
    downloadOfflineManualHTML();
    showToast({ type: 'NEW_SIGNAL', title: 'Manual Downloaded', body: 'Saved Supertrend-Pro-Auto-Trader-User-Manual-v4.7.1.html' });
  });
  document.getElementById('btn-manual-print-pdf')?.addEventListener('click', () => { printManualPDF(); });
});

document.getElementById('btn-notif-drawer')?.addEventListener('click', () => {
  notifMgr.markAllRead();
  renderNotifBadge();
  syncMobileTradesBadge();
  const items = notifMgr.history.length ? notifMgr.history.slice(0, 30).map((n) => `
    <div style="padding:7px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
      <div class="row"><strong>${escapeHtml(n.title)}</strong><span class="num muted" style="font-size:10.5px;">${fmtISTTime(n.timestamp)}</span></div>
      <div class="muted">${escapeHtml(n.body)}</div>
      <div style="margin-top:3px;"><span class="badge b-neutral">${n.type}</span> <span class="muted" style="font-size:10px;">${n.channels.join(', ')}</span></div>
    </div>`).join('') : '<div class="muted">No notifications received in this session.</div>';
  openModal('Notifications Center', items);
});

document.getElementById('btn-mobile-more')?.addEventListener('click', () => {
  openModal('Workspaces, Theme & Tools', `
    <div class="more-tile-grid">
      <button class="more-tile" data-more-go="scanner"><span>Market Scanner</span><span>⌕</span></button>
      <button class="more-tile" data-more-go="history"><span>Trade History</span><span>→</span></button>
      <button class="more-tile" data-more-go="ledger"><span>Trade Manager (P&amp;L)</span><span>📅</span></button>
      <button class="more-tile" data-more-go="analytics"><span>Analytics</span><span>→</span></button>
      <button class="more-tile" data-more-go="backtest"><span>SL Backtester (12)</span><span>★</span></button>
      <button class="more-tile" data-more-go="strategies"><span>Strategy Centre</span><span>→</span></button>
      <button class="more-tile" data-more-go="demo"><span>Demo Trading</span><span>▶</span></button>
      <button class="more-tile" data-more-go="paper"><span>Paper Trading</span><span>→</span></button>
      <button class="more-tile" data-more-go="settings"><span>Settings (13)</span><span>⚙</span></button>
      <button class="more-tile" id="more-focus"><span>Focus Mode: ${uiPrefs.mobileFocusMode ? 'ON' : 'OFF'}</span><span>⛶</span></button>
      <button class="more-tile" id="more-theme"><span>Theme: ${uiPrefs.theme.toUpperCase()}</span><span>◐</span></button>
      <button class="more-tile" id="more-tradelist"><span>Trade List (Index)</span><span>✓</span></button>
      <button class="more-tile" id="more-lock"><span>${securityLock.config.enabled ? 'Lock App Now' : 'Setup App Lock'}</span><span>🔒</span></button>
      <button class="more-tile" id="more-sound"><span>Sound: ${soundEngine.prefs.enabled ? 'ON' : 'MUTED'}</span><span>♪</span></button>
      <button class="more-tile" id="more-health"><span>System Health</span><span>●</span></button>
      <button class="more-tile" id="more-docs"><span>User Manual &amp; PDF</span><span>?</span></button>
      <button class="more-tile" id="more-emg" style="border-color:var(--bear-border);color:var(--bear-text);"><span>Emergency Panel</span><span>!</span></button>
    </div>
  `);
  document.querySelectorAll('[data-more-go]').forEach((b) => {
    b.onclick = () => { closeModal('modal-generic'); navigateTo(b.dataset.moreGo); };
  });
  document.getElementById('more-focus').onclick = () => {
    uiPrefs.mobileFocusMode = !uiPrefs.mobileFocusMode;
    saveUIPrefs();
    applyUIPrefs();
    closeModal('modal-generic');
    showToast({ type: 'NEW_SIGNAL', title: 'Focus Mode', body: uiPrefs.mobileFocusMode ? 'Slim header ON — maximum chart height.' : 'Standard header restored.' });
  };
  document.getElementById('more-theme').onclick = () => { cycleTheme(); closeModal('modal-generic'); };
  document.getElementById('more-tradelist').onclick = () => { closeModal('modal-generic'); openTradingInstrumentsMenu(); };
  document.getElementById('more-lock').onclick = () => {
    closeModal('modal-generic');
    if (securityLock.config.enabled) securityLock.lockNow();
    else { navigateTo('settings'); selectSettingsSection('security'); }
  };
  document.getElementById('more-sound').onclick = () => { toggleSoundMute(); closeModal('modal-generic'); };
  document.getElementById('more-health').onclick = () => { closeModal('modal-generic'); document.getElementById('btn-open-health').click(); };
  document.getElementById('more-docs').onclick = () => { closeModal('modal-generic'); document.getElementById('btn-open-docs').click(); };
  document.getElementById('more-emg').onclick = () => { closeModal('modal-generic'); openEmergencyPanel(); };
});

// ---------- Chart Resize Handle (Desktop Mouse + Android Touch Vertical Drag) ----------
(function initChartResizer() {
  const handle = document.getElementById('chart-resize-handle');
  const stage = document.getElementById('chart-stage');
  if (!handle || !stage) return;
  let resizing = false, startY = 0, startH = 440;
  const start = (clientY) => { resizing = true; startY = clientY; startH = stage.clientHeight; document.body.style.userSelect = 'none'; };
  const move = (clientY) => {
    if (!resizing) return;
    const h = Math.max(280, Math.min(760, startH + (clientY - startY)));
    stage.style.height = `${h}px`;
    uiPrefs.chartHeight = h;
    uiPrefs.chartHeightCustom = true;
    mainChart.render();
  };
  const end = () => { if (resizing) { resizing = false; document.body.style.userSelect = ''; saveUIPrefs(); } };

  handle.addEventListener('mousedown', (e) => start(e.clientY));
  window.addEventListener('mousemove', (e) => move(e.clientY));
  window.addEventListener('mouseup', end);
  handle.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { e.preventDefault(); start(e.touches[0].clientY); } }, { passive: false });
  window.addEventListener('touchmove', (e) => { if (resizing && e.touches.length === 1) { e.preventDefault(); move(e.touches[0].clientY); } }, { passive: false });
  window.addEventListener('touchend', end);
})();

// ---------- Real-Market Sub-Second (0.5s / 1s) Broker Live Stream + 15s Full Candle Sync ----------
let quoteTimer = null;
let candleTimer = null;

async function runLiveQuoteTick(arg = false) {
  const opts = typeof arg === 'object' && arg !== null
    ? arg
    : { manual: Boolean(arg), includeOverview: false };
  const isManual = Boolean(opts.manual);
  if (isDemoActive() || state.quoteInFlight) return;
  if (!isManual && document.visibilityState !== 'visible') return;
  // Holiday & Market-Hours Guard: automatic background ticks NEVER fire outside market hours or on holidays!
  if (!isManual && !isAutoPollPermittedNow()) return;

  state.quoteInFlight = true;
  try {
    // Ultra-Fast Scoped Fetch: ONLY fetch added Watchlist + TradeList + Active Symbol (unless user clicked Refresh All Overview)
    const syms = opts.includeOverview
      ? Array.from(new Set([...MARKET_OVERVIEW_SYMBOLS, ...getScopedFastFetchSymbols()]))
      : getScopedFastFetchSymbols();

    const res = await fetchBatchQuotes(state.workerUrl, syms, {
      apiSecret: state.workerApiKey,
      useUpstox: state.conn.upstox.state === 'connected' || uiPrefs.dataAdapter === 'UPSTOX_WORKER',
      upstoxConnected: state.conn.upstox.state === 'connected'
    });

    if (res.ok && res.quotes) {
      state.lastLatencyMs = res.latencyMs;
      state.lastWorkerLatencyMs = res.workerLatencyMs ?? null;
      state.lastQuoteSource = res.source;
      state.tickCount++;
      if (state.dataSource === 'AWAITING DATA') state.dataSource = res.source;

      const updated = [];
      let tradeStateChanged = false;
      const mktOpen = getIndianMarketStatus().isOpen;

      for (const [sym, q] of Object.entries(res.quotes)) {
        const prev = state.marketQuotes.get(sym);
        const tickDir = (Number.isFinite(q.ltp) && Number.isFinite(prev?.ltp))
          ? (q.ltp > prev.ltp ? 'up' : q.ltp < prev.ltp ? 'dn' : null)
          : null;
        state.marketQuotes.set(sym, { ...q, tickDir });
        updated.push(sym);

        if (uiPrefs.autoMonitorTrades && Number.isFinite(q.ltp) && (mktOpen || isManual)) {
          if (markAndTrailOpenTrades(sym, q.ltp)) tradeStateChanged = true;
        }
      }

      if (activeTM().getOpenTrades().length && (mktOpen || isManual)) {
        pollOpenTradeOptionLtps(isManual);
      }
      if (updated.length) {
        patchLiveQuotesDOM(updated);
        if (tradeStateChanged) renderAll();
      }
    }
  } catch (_) {
  } finally {
    state.quoteInFlight = false;
  }
}

function scheduleNextQuoteTick() {
  if (quoteTimer) { clearTimeout(quoteTimer); quoteTimer = null; }
  if (!uiPrefs.autoPollEnabled || isDemoActive() || execEngine.automationPaused || !isAutoPollPermittedNow()) return;
  const wsAlive = upstoxWS.isLiveConnected() && (Date.now() - (upstoxWS.lastTickAt || 0)) < 12000;
  const intervalMs = wsAlive ? 12000 : Math.max(500, Math.round((Number(uiPrefs.pollSeconds) || 1) * 1000));
  quoteTimer = setTimeout(async () => {
    await runLiveQuoteTick({ manual: false });
    scheduleNextQuoteTick();
  }, intervalMs);
}

let lastBoundaryMinuteKey = '';
let candlePollInFlight = false;

async function runCandleBoundarySync(allowLagRetry = false) {
  if (candlePollInFlight || isDemoActive() || document.visibilityState !== 'visible' || execEngine.automationPaused || !isAutoPollPermittedNow()) return;
  candlePollInFlight = true;
  let needFastLagRetry = false;
  try {
    const syms = Array.from(new Set([state.activeSymbol, ...(uiPrefs.tradingInstruments || [])])).filter(Boolean);
    const chainWarmTasks = (uiPrefs.tradingInstruments || []).map((s) => {
      const ch = state.optionChainsBySymbol.get(s);
      if (!ch || !ch.isLiveBrokerData || (Date.now() - (ch.fetchedAt || 0)) >= 20000) {
        return getOrFetchOptionChain(s, { forceRefresh: false }).catch(() => null);
      }
      return Promise.resolve(ch);
    });
    await Promise.allSettled([...syms.map((s) => fetchInstrumentData(s, true, true)), ...chainWarmTasks]);
    renderAll();
    if (state.activePage === 'dashboard') syncMainChart(false);

    // Check if the just-closed 5m bar was missed due to a 1-2s Upstox V3 publish lag; if so, retry ONCE 3s later!
    if (allowLagRetry) {
      const nowMs = Date.now();
      const ist = new Date(nowMs + 19800000);
      if (ist.getUTCMinutes() % 5 === 0 && ist.getUTCSeconds() <= 10) {
        const expectedClosed5mTs = Math.floor(nowMs / 300000) * 300000 - 300000;
        const activePack = state.barsBySymbol.get(state.activeSymbol);
        const latest5m = activePack?.bars5m?.[activePack.bars5m.length - 1];
        if (latest5m && latest5m.time < expectedClosed5mTs) {
          needFastLagRetry = true;
        }
      }
    }
  } catch (_) {}
  finally {
    candlePollInFlight = false;
    if (needFastLagRetry) {
      setTimeout(() => runCandleBoundarySync(false), 3000);
    }
  }
}

function configurePolling() {
  if (quoteTimer) { clearTimeout(quoteTimer); quoteTimer = null; }
  if (candleTimer) { clearInterval(candleTimer); candleTimer = null; }
  syncAutomationControlsUI();
  renderLiveTicker();

  syncUpstoxWebSocketLifecycle();
  if (uiPrefs.autoPollEnabled && !isDemoActive() && !execEngine.automationPaused && isAutoPollPermittedNow()) {
    scheduleNextQuoteTick();
    // Precision Candle-Close Scheduler: checks every 2s and fires IMMEDIATELY at :03s past every 1m boundary
    // (for 1m ORB & 5m Supertrend/VWAP) + fallback every 25s so signals arrive in <4s instead of 15–24 min late!
    let lastFallbackAt = Date.now();
    candleTimer = setInterval(() => {
      if (isDemoActive() || document.visibilityState !== 'visible' || execEngine.automationPaused || !isAutoPollPermittedNow()) return;
      const now = Date.now();
      const ist = new Date(now + 19800000);
      const sec = ist.getUTCSeconds();
      const min = ist.getUTCMinutes();
      const hr = ist.getUTCHours();
      const minKey = `${hr}:${min}`;
      const is5mBoundary = (min % 5 === 0) && sec >= 2 && sec <= 12;
      const is1mOrbBoundary = (state.engines.orb930 !== false) && sec >= 2 && sec <= 12;

      if ((is5mBoundary || is1mOrbBoundary) && lastBoundaryMinuteKey !== minKey) {
        lastBoundaryMinuteKey = minKey;
        lastFallbackAt = now;
        runCandleBoundarySync(true);
      } else if ((now - lastFallbackAt) >= 25000) {
        lastFallbackAt = now;
        runCandleBoundarySync();
      }
    }, 2000);
  }
}

// ---------- Wire All Interactive Controls ----------
document.getElementById('chk-live-autopoll')?.addEventListener('change', (e) => {
  uiPrefs.autoPollEnabled = e.target.checked;
  saveUIPrefs();
  configurePolling();
  syncSettingsInputs();
  if (uiPrefs.autoPollEnabled && !isDemoActive()) {
    runLiveQuoteTick(true);
  }
});
document.getElementById('sel-autopoll-sec')?.addEventListener('change', (e) => {
  uiPrefs.pollSeconds = Math.max(0.5, Number(e.target.value) || 1);
  saveUIPrefs();
  configurePolling();
  syncSettingsInputs();
});
document.getElementById('chk-live-autoexec')?.addEventListener('change', async (e) => {
  if (e.target.checked && state.workspaceMode === 'LIVE') {
    if (!confirm('Enable automatic LIVE order execution on confirmed signals?')) { e.target.checked = false; return; }
  }
  uiPrefs.autoExecuteSignals = e.target.checked;
  saveUIPrefs();
  syncSettingsInputs();
  showToast({ type: 'NEW_SIGNAL', title: 'Auto-Execute Updated', body: `Auto-Execute Signals is now ${uiPrefs.autoExecuteSignals ? 'ON' : 'OFF'}.` });
  if (uiPrefs.autoExecuteSignals && !isDemoActive()) {
    for (const sym of uiPrefs.tradingInstruments) {
      const inst = getInstrumentBySymbol(sym);
      const snap = state.scannerRows.get(sym);
      if (inst && snap?.stRes) {
        await notifyAndAutoExecuteSignals(inst, snap.stRes, { allowAutoExec: true });
      }
    }
    renderAll();
  }
});
document.getElementById('chk-live-automoni')?.addEventListener('change', (e) => {
  uiPrefs.autoMonitorTrades = e.target.checked;
  saveUIPrefs();
  syncSettingsInputs();
});
document.getElementById('btn-quick-pause-auto')?.addEventListener('click', () => {
  const ex = activeExec();
  if (ex.automationPaused) ex.resumeAutomation();
  else ex.pauseAutomation();
  configurePolling();
  renderAll();
});


// Header Watchlist / Tradelist Controls
document.getElementById('btn-hdr-wl-manage')?.addEventListener('click', openHeaderWatchlistManager);
document.getElementById('btn-hdr-manual-refresh')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-hdr-manual-refresh');
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    await runLiveQuoteTick({ manual: true });
    await fetchInstrumentData(state.activeSymbol, true, false).catch(() => {});
    renderAll();
    showToast({ type: 'NEW_SIGNAL', title: 'Manual Fetch Complete', body: `Updated ${getScopedFastFetchSymbols().length} symbol(s) in ${state.lastLatencyMs ?? '--'}ms` });
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '↻ Fetch'; }
  }
});
document.getElementById('btn-hdr-auto-toggle')?.addEventListener('click', () => {
  uiPrefs.autoPollEnabled = !uiPrefs.autoPollEnabled;
  saveUIPrefs();
  configurePolling();
  syncSettingsInputs();
  const mkt = getIndianMarketStatus();
  if (uiPrefs.autoPollEnabled && !isAutoPollPermittedNow()) {
    showToast({ type: 'NEW_SIGNAL', title: `${mkt.label} — Auto-Fetch Armed`, body: `Auto-polling stays paused until ${mkt.nextOpen}. Tap ↻ Fetch for manual refresh anytime.` });
  } else if (uiPrefs.autoPollEnabled && !isDemoActive()) {
    runLiveQuoteTick({ manual: true });
  }
});

// Chart toolbar controls
document.getElementById('chart-sym-select')?.addEventListener('change', (e) => selectActiveSymbol(e.target.value, { autoFetch: true }));
document.getElementById('chart-sym-search')?.addEventListener('input', () => populateSymbolDropdown());
document.getElementById('chart-type-select')?.addEventListener('change', (e) => {
  uiPrefs.chartType = e.target.value;
  saveUIPrefs();
  mainChart.setChartType(uiPrefs.chartType);
});

document.querySelectorAll('[data-tf]').forEach((b) => {
  b.addEventListener('click', () => {
    state.activeTimeframe = b.dataset.tf;
    document.querySelectorAll('[data-tf]').forEach((x) => x.classList.toggle('on', x === b));
    syncMainChart(true);
    renderDashboard();
  });
});

document.querySelectorAll('[data-ov]').forEach((b) => {
  b.addEventListener('click', () => {
    const key = b.dataset.ov;
    const next = !b.classList.contains('on');
    b.classList.toggle('on', next);
    uiPrefs.chartOverlays = { ...(uiPrefs.chartOverlays || {}), [key]: next };
    saveUIPrefs();
    mainChart.setOverlay(key, next);
  });
});

document.getElementById('btn-chart-yplus')?.addEventListener('click', () => mainChart.stretchY(0.8));
document.getElementById('btn-chart-yminus')?.addEventListener('click', () => mainChart.stretchY(1.25));
document.getElementById('btn-chart-autoy')?.addEventListener('click', () => mainChart.setAutoScaleY(true));
document.getElementById('btn-chart-zin')?.addEventListener('click', () => mainChart.stretchX(0.8));
document.getElementById('btn-chart-zout')?.addEventListener('click', () => mainChart.stretchX(1.25));
document.getElementById('btn-chart-reset')?.addEventListener('click', () => mainChart.resetZoom());
document.getElementById('btn-chart-fs')?.addEventListener('click', () => {
  document.getElementById('main-chart-panel')?.classList.toggle('is-fullscreen');
  setTimeout(() => mainChart.render(), 40);
});

async function handleManualFetch() {
  const btn = document.getElementById('btn-run-fetch');
  const mBtn = document.getElementById('mob-btn-fetch');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Fetching...'; }
  if (mBtn) { mBtn.disabled = true; mBtn.textContent = '...'; }
  try {
    await fetchInstrumentData(state.activeSymbol, false, false);
    renderAll();
  } catch (err) {
    alert(`Fetch error: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Fetch & Evaluate'; }
    if (mBtn) { mBtn.disabled = false; mBtn.textContent = 'Fetch'; }
  }
}
document.getElementById('btn-run-fetch')?.addEventListener('click', handleManualFetch);
document.getElementById('mob-btn-fetch')?.addEventListener('click', handleManualFetch);
document.getElementById('btn-refresh-overview')?.addEventListener('click', async () => { await runLiveQuoteTick({ manual: true, includeOverview: true }); runBatchedScan(MARKET_OVERVIEW_SYMBOLS); });

document.getElementById('csv-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const { bars } = parseTradingViewCSV(await file.text());
    const inst = getInstrumentBySymbol(state.activeSymbol) || { symbol: state.activeSymbol, category: 'INDEX', precision: 2, levelDecimals: 0 };
    const htf = resampleToHTF(bars, 60);
    const daily = resampleToDaily(bars);
    const ltp = bars[bars.length - 1]?.close;
    state.barsBySymbol.set(inst.symbol, { bars5m: bars, bars15m: resampleToHTF(bars, 15), bars60m: htf, bars1d: daily, ltp, fetchedAt: Date.now(), source: 'CSV_VALIDATION' });
    runUnifiedEvaluation(inst, bars, htf, daily, ltp, 'CSV_VALIDATION');
    const out = document.getElementById('csv-validation-out');
    if (out) out.textContent = `Validated ${bars.length} CSV bars for ${inst.symbol}. Found ${state.lastResult.signals.length} Supertrend signals & 6 Clean Levels.`;
    showToast({ type: 'NEW_SIGNAL', title: 'CSV Validated', body: `${bars.length} bars · ${state.lastResult.signals.length} signals on ${inst.symbol}` });
    renderAll();
    syncMainChart(true);
  } catch (err) {
    alert(`CSV Error: ${err.message}`);
  }
  e.target.value = '';
});

// Scanner listeners
document.getElementById('scan-search')?.addEventListener('input', renderScanner);
document.getElementById('scan-strategy-filter')?.addEventListener('change', renderScanner);
document.querySelectorAll('[data-sf]').forEach((b) => {
  b.addEventListener('click', () => {
    state.scanFilter = b.dataset.sf;
    document.querySelectorAll('[data-sf]').forEach((x) => x.classList.toggle('on', x === b));
    renderScanner();
  });
});
document.querySelectorAll('th.sortable[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const k = th.dataset.sort;
    state.scanSort = { key: k, asc: state.scanSort.key === k ? !state.scanSort.asc : true };
    renderScanner();
  });
});
document.getElementById('btn-scan-watchlist')?.addEventListener('click', () => runBatchedScan(state.watchlist));
document.getElementById('btn-scan-all')?.addEventListener('click', () => runBatchedScan(INSTRUMENT_MASTER.filter((i) => i.yahoo).map((i) => i.symbol)));


// Trading Instruments Menu & Filter Buttons
['btn-trade-list-menu', 'btn-sig-trade-list-menu', 'btn-trades-trade-list-menu', 'btn-inst-open-tradelist'].forEach((id) => {
  document.getElementById(id)?.addEventListener('click', openTradingInstrumentsMenu);
});
document.getElementById('btn-sig-tradelist-only')?.addEventListener('click', () => {
  uiPrefs.sigTradeListOnly = !uiPrefs.sigTradeListOnly;
  saveUIPrefs();
  syncTradingListBadges();
  renderSignals();
});

// Signals listeners + subtabs
document.querySelectorAll('[data-sigtab]').forEach((b) => {
  b.addEventListener('click', () => {
    state.activeSignalSubtab = b.dataset.sigtab;
    renderSignals();
  });
});
document.getElementById('sig-filter-dir')?.addEventListener('change', renderSignals);
document.getElementById('sig-filter-tier')?.addEventListener('change', renderSignals);
document.getElementById('btn-sig-view-table')?.addEventListener('click', () => { state.signalView = 'table'; renderSignals(); });
document.getElementById('btn-sig-view-cards')?.addEventListener('click', () => { state.signalView = 'cards'; renderSignals(); });
async function handleScorecardPeriodOrFilterChange(checkFetch = false) {
  const pf = document.getElementById('sc-period-filter')?.value || 'ALL';
  renderSignals();

  if (!checkFetch || isDemoActive() || state.scAutoFetchInFlight) return;
  const reqDaysMap = { '5D': 7, '15D': 22, '30D': 45, '90D': 95, '180D': 185, '365D': 365, '730D': 730 };
  const targetDays = reqDaysMap[pf] || 0;
  if (!targetDays) return;

  const inst = getInstrumentBySymbol(state.activeSymbol);
  if (!inst || (!inst.yahoo && !inst.upstoxKey)) return;
  const cachedBars = state.barsBySymbol.get(inst.symbol)?.bars5m || [];
  const loadedUniqueDays = new Set(cachedBars.map((b) => new Date(b.time + 19800000).toISOString().slice(0, 10))).size;
  const minTradingDaysNeeded = pf === '5D' ? 5 : pf === '15D' ? 14 : pf === '30D' ? 24 : pf === '90D' ? 58 : pf === '180D' ? 115 : pf === '365D' ? 220 : 420;
  if (loadedUniqueDays >= minTradingDaysNeeded) return;

  const stBadge = document.getElementById('sc-autoload-status');
  state.scAutoFetchInFlight = true;
  if (stBadge) { stBadge.classList.remove('hidden'); stBadge.textContent = `Fetching ${pf}…`; }
  try {
    const fetched = await fetchExtended5mHistory({
      workerUrl: state.workerUrl,
      instrument: inst,
      days: targetDays,
      useUpstox: state.conn.upstox.state === 'connected' || uiPrefs.dataAdapter === 'UPSTOX_WORKER',
      upstoxConnected: state.conn.upstox.state === 'connected',
      apiSecret: state.workerApiKey,
      onProgress: (msg) => { if (stBadge) stBadge.textContent = msg; }
    });
    if (fetched?.bars?.length >= 30) {
      let bars5m = fetched.bars;
      if (uiPrefs.useFuturesVolumeProxy !== false && inst.category === 'INDEX' && inst.symbol !== 'INDIAVIX' && !bars5m.some((b) => (Number(b.volume) || 0) > 0)) {
        const pPack = await fetchSpotVolumeProxyCandles({ workerUrl: state.workerUrl, symbol: inst.symbol, days: Math.min(90, targetDays), useUpstox: uiPrefs.dataAdapter === 'UPSTOX_WORKER', upstoxConnected: state.conn.upstox.state === 'connected', apiSecret: state.workerApiKey }).catch(() => null);
        if (pPack?.ok) bars5m = mergeVolumeProxyOntoSpotBars(bars5m, pPack);
      }
      const htf = resampleToHTF(bars5m, 60);
      const daily = state.barsBySymbol.get(inst.symbol)?.bars1d || resampleToDaily(bars5m);
      state.barsBySymbol.set(inst.symbol, {
        bars5m, bars15m: resampleToHTF(bars5m, 15), bars60m: htf, bars1d: daily,
        ltp: fetched.ltp, fetchedAt: Date.now(), source: fetched.source
      });
      runUnifiedEvaluation(inst, bars5m, htf, daily, fetched.ltp, fetched.source);
      renderSignals();
      syncMainChart(false);
    }
  } catch (err) {
    showToast({ type: 'NEW_SIGNAL', title: 'Extended History Notice', body: err.message });
  } finally {
    state.scAutoFetchInFlight = false;
    if (stBadge) stBadge.classList.add('hidden');
  }
}

document.getElementById('sig-filter-strat')?.addEventListener('change', renderSignals);
document.getElementById('sc-period-filter')?.addEventListener('change', () => handleScorecardPeriodOrFilterChange(true));
['sc-strat-filter', 'sc-exit-rule', 'sc-exec-lens', 'sc-target-delta', 'sc-lots-input'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => handleScorecardPeriodOrFilterChange(false));
});
document.getElementById('sc-iv-input')?.addEventListener('input', (e) => {
  e.target.dataset.userEdited = '1';
  renderSignals();
});


// Backtester Listeners
document.getElementById('btn-bt-run')?.addEventListener('click', executeMultiModelBacktest);

['bt-strategy', 'bt-target-mode', 'bt-exit-style', 'bt-invalid-pol', 'bt-eod', 'bt-opp', 'bt-delta', 'bt-lots'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => {
    if (!state.backtestBars || !state.backtestReport) return;
    const sym = document.getElementById('bt-symbol')?.value || state.backtestReport.instrument || 'NIFTY';
    const inst = getInstrumentBySymbol(sym) || getInstrumentBySymbol('NIFTY');
    const options = {
      strategyFilter: document.getElementById('bt-strategy')?.value || 'SUPERTREND_PRO_V2',
      targetMode: document.getElementById('bt-target-mode')?.value || 'R_MULTIPLE',
      exitStyle: document.getElementById('bt-exit-style')?.value || 'TRAIL_T1_T2_T3',
      invalidPolicy: document.getElementById('bt-invalid-pol')?.value || 'FALLBACK',
      eodSquareOff: Boolean(document.getElementById('bt-eod')?.checked),
      exitOnOpposite: Boolean(document.getElementById('bt-opp')?.checked),
      optionDelta: Math.max(0.1, Math.min(1, Number(document.getElementById('bt-delta')?.value) || 0.5)),
      lots: Math.max(1, Number(document.getElementById('bt-lots')?.value) || 1)
    };
    const rep = runMultiModelBacktest({ instrument: inst, bars5m: state.backtestBars, strategyCfg: getActiveStrategyConfig(), options });
    if (rep.ok) {
      rep.sourceLabel = state.backtestReport.sourceLabel;
      state.backtestReport = rep;
      state.backtestSelectedModel = rep.winner?.modelId || 'ATR_BASELINE';
      state.backtestStructureReport = runStructureComparisonBacktest({ instrument: inst, bars5m: state.backtestBars, strategyCfg: getActiveStrategyConfig(), slModelId: state.backtestSelectedModel, options });
      renderBacktestPage();
    }
  });
});
document.getElementById('bt-range')?.addEventListener('change', () => {
  if (state.backtestReport) executeMultiModelBacktest();
});

document.getElementById('btn-bt-export-csv')?.addEventListener('click', () => {
  const report = state.backtestReport;
  if (!report) { alert('Run a backtest first.'); return; }
  const sel = report.results.find((r) => r.modelId === state.backtestSelectedModel) || report.ranked[0];
  const csv = buildBacktestCSV(sel);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `backtest-${report.instrument}-${sel.modelId}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});
document.getElementById('bt-csv-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const { bars } = parseTradingViewCSV(await file.text());
    state.backtestCsvBars = bars;
    const rngSel = document.getElementById('bt-range');
    if (rngSel && !Array.from(rngSel.options).some((o) => o.value === 'CSV')) {
      const opt = document.createElement('option');
      opt.value = 'CSV';
      opt.textContent = `Uploaded CSV (${bars.length} bars)`;
      rngSel.prepend(opt);
    }
    if (rngSel) rngSel.value = 'CSV';
    await executeMultiModelBacktest();
  } catch (err) {
    alert(`CSV Error: ${err.message}`);
  }
  e.target.value = '';
});

// History & Analytics listeners
['hist-search', 'hist-from', 'hist-to', 'hist-strategy', 'hist-mode'].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', renderHistory);
  document.getElementById(id)?.addEventListener('change', renderHistory);
});
document.getElementById('analytics-mode-filter')?.addEventListener('change', renderAnalytics);

// Demo Trading listeners
document.getElementById('btn-activate-demo-mode')?.addEventListener('click', () => switchWorkspaceMode('DEMO'));
document.getElementById('demo-scenario')?.addEventListener('change', (e) => {
  demoEngine.loadScenario(e.target.value, null, false);
  if (isDemoActive()) state.activeSymbol = demoEngine.symbol;
  renderAll();
  syncMainChart(true);
});
document.getElementById('demo-symbol')?.addEventListener('change', (e) => {
  demoEngine.loadScenario(demoEngine.scenarioId, e.target.value, false);
  if (isDemoActive()) state.activeSymbol = demoEngine.symbol;
  renderAll();
  syncMainChart(true);
});
document.getElementById('btn-demo-set-cap')?.addEventListener('click', () => {
  demoEngine.setCapital(Number(document.getElementById('demo-capital').value));
  renderAll();
});
document.getElementById('btn-demo-play')?.addEventListener('click', () => { switchWorkspaceMode('DEMO'); demoEngine.start(); });
document.getElementById('btn-demo-pause')?.addEventListener('click', () => demoEngine.pause());
document.getElementById('btn-demo-step')?.addEventListener('click', () => { switchWorkspaceMode('DEMO'); demoEngine.stepBar(); });
document.getElementById('demo-speed')?.addEventListener('change', (e) => demoEngine.setSpeed(Number(e.target.value)));
document.getElementById('btn-demo-reset')?.addEventListener('click', () => {
  if (!confirm('Reset all Demo positions, trades, and playback state?')) return;
  demoEngine.resetDemo(Number(document.getElementById('demo-capital').value) || 200000);
  renderAll();
});

// Paper Trading listeners
document.getElementById('btn-activate-paper-mode')?.addEventListener('click', () => switchWorkspaceMode('PAPER'));
document.getElementById('btn-paper-reset')?.addEventListener('click', () => clearModeDataPrompt('PAPER'));
document.getElementById('btn-clear-demo-all')?.addEventListener('click', () => clearModeDataPrompt('DEMO'));
document.getElementById('btn-clear-paper-all')?.addEventListener('click', () => clearModeDataPrompt('PAPER'));
document.getElementById('btn-clear-live-all')?.addEventListener('click', () => clearModeDataPrompt('LIVE'));
document.getElementById('btn-hist-clear-mode')?.addEventListener('click', () => {
  const m = document.getElementById('hist-mode')?.value || 'ACTIVE';
  clearModeDataPrompt(m === 'ACTIVE' ? state.workspaceMode : m);
});


document.querySelectorAll('[data-oc-idx]').forEach((b) => {
  b.addEventListener('click', () => {
    const sym = b.dataset.ocIdx;
    state.optionChainSymbol = sym;
    state.optionChainExpiry = '';
    state.ocBasketLegs = [];
    state.ocSrCeStrike = null;
    state.ocSrPeStrike = null;
    const sel = document.getElementById('oc-symbol');
    if (sel) sel.value = sym;
    fetchOptionChainForUI(true);
  });
});
document.getElementById('oc-strike-range')?.addEventListener('change', (e) => {
  state.ocStrikesEachSide = Math.max(5, Math.min(20, Number(e.target.value) || 10));
  fetchOptionChainForUI(true);
});
document.querySelectorAll('[data-oc-preset]').forEach((b) => {
  b.addEventListener('click', () => {
    const p = b.dataset.ocPreset;
    state.ocActivePreset = p;
    document.querySelectorAll('[data-oc-preset]').forEach((x) => x.classList.toggle('active', x.dataset.ocPreset === p));
    if (p === 'LTP_OI') uiPrefs.ocCustomise.columns = ['ltp', 'oi', 'oiChg', 'oiChgPct', 'iv', 'delta'];
    else if (p === 'ALL_GREEKS') uiPrefs.ocCustomise.columns = ['ltp', 'iv', 'delta', 'gamma', 'theta', 'vega'];
    else uiPrefs.ocCustomise.columns = ['ltp', 'bid', 'ask', 'volume', 'oi', 'buildup15m', 'buildup1d'];
    saveUIPrefs();
    renderOptionChainPage({ centerOnSpot: false, preserveVScroll: true });
  });
});

document.getElementById('btn-oc-sr-toggle')?.addEventListener('click', () => {
  state.ocShowSR = !state.ocShowSR;
  renderOptionChainSRPanel(state.optionChainSymbol || 'NIFTY', state.optionChainsBySymbol.get(state.optionChainSymbol || 'NIFTY'));
});
document.querySelectorAll('[data-oc-sr-theta]').forEach((b) => {
  b.addEventListener('click', () => {
    state.ocSrThetaMins = Number(b.dataset.ocSrTheta) || 0;
    renderOptionChainSRPanel(state.optionChainSymbol || 'NIFTY', state.optionChainsBySymbol.get(state.optionChainSymbol || 'NIFTY'));
  });
});
document.getElementById('btn-oc-sr-csv')?.addEventListener('click', () => {
  const { ce, pe } = state.ocSrLastPair || {};
  if (!ce && !pe) { showToast({ type: 'NEW_SIGNAL', title: 'No Option S/R', body: 'Load Option Chain & Spot S/R first.' }); return; }
  const sym = state.optionChainSymbol || 'NIFTY';
  const ch = state.optionChainsBySymbol.get(sym);
  const csv = buildOptionSRCSV(ce, pe, sym, ch?.expiry || '');
  downloadFileBlob(csv, `${sym.toLowerCase()}-option-sr-levels-${new Date(Date.now() + 19800000).toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8;');
  showToast({ type: 'ENTRY', title: 'Option S/R CSV Saved', body: `Exported anchored Option S/R levels for ${sym} CE & PE.` });
});

document.getElementById('oc-symbol')?.addEventListener('change', (e) => {
  state.optionChainSymbol = e.target.value;
  state.optionChainExpiry = '';
  state.ocBasketLegs = [];
  fetchOptionChainForUI(true);
});
document.getElementById('oc-expiry')?.addEventListener('change', (e) => {
  state.optionChainExpiry = e.target.value;
  fetchOptionChainForUI(true);
});
document.getElementById('btn-oc-refresh')?.addEventListener('click', () => fetchOptionChainForUI(true));

document.getElementById('chk-oc-basket')?.addEventListener('change', (e) => {
  state.ocBasketMode = e.target.checked;
  if (!state.ocBasketMode && state.ocBasketLegs.length) renderOcBasketBar();
  showToast({ type: 'NEW_SIGNAL', title: state.ocBasketMode ? 'Basket Mode ON' : 'Basket Mode OFF', body: state.ocBasketMode ? 'Tap Call/Put strikes to add multi-leg strategy.' : 'Tap any strike for instant Broker Order Ticket.' });
});
document.getElementById('btn-oc-analytics-toggle')?.addEventListener('click', () => {
  uiPrefs.ocCustomise.showAnalytics = !uiPrefs.ocCustomise.showAnalytics;
  saveUIPrefs();
  renderOptionChainPage({ centerOnSpot: false });
});
document.getElementById('btn-oc-scalper')?.addEventListener('click', openOcScalperModal);
document.getElementById('btn-oc-strategy')?.addEventListener('click', () => openOcStrategyBasketModal('BULL_PUT_CREDIT'));
document.getElementById('btn-oc-spread-toggle')?.addEventListener('click', () => {
  uiPrefs.spreadCfg.spreadEnabled = !uiPrefs.spreadCfg.spreadEnabled;
  state.engines.spreadEngine = uiPrefs.spreadCfg.spreadEnabled;
  saveUIPrefs();
  syncCloudAutomationConfig(true);
  syncSettingsInputs();
  renderOptionChainPage({ centerOnSpot: false });
  showToast({ type: 'NEW_SIGNAL', title: `Auto-Spread Engine ${uiPrefs.spreadCfg.spreadEnabled ? 'ON' : 'OFF'}`, body: `Mode: ${uiPrefs.spreadCfg.coExecMode} · Rule: ${uiPrefs.spreadCfg.spreadPreference}` });
});
document.getElementById('btn-oc-basket-clear')?.addEventListener('click', () => {
  state.ocBasketLegs = [];
  renderOcBasketBar();
  renderOptionChainPage({ centerOnSpot: false });
});
document.getElementById('btn-oc-basket-exec')?.addEventListener('click', executeOcBasketLegs);

document.getElementById('btn-oc-scroll-call')?.addEventListener('click', () => setOcMirrorOffset(state.ocScrollOffset + 150, true));
document.getElementById('btn-oc-scroll-put')?.addEventListener('click', () => setOcMirrorOffset(state.ocScrollOffset + 150, true));
document.getElementById('btn-oc-scroll-in-call')?.addEventListener('click', () => setOcMirrorOffset(state.ocScrollOffset - 150, true));
document.getElementById('btn-oc-scroll-in-put')?.addEventListener('click', () => setOcMirrorOffset(state.ocScrollOffset - 150, true));
document.getElementById('oc-hdr-strike')?.addEventListener('click', () => jumpOcToSpotAndLtp(true));
document.getElementById('btn-oc-jump-atm')?.addEventListener('click', () => jumpOcToSpotAndLtp(true));

// Customise Slide-Over Drawer Controls
document.getElementById('btn-oc-customise')?.addEventListener('click', () => {
  renderOcCustomiseDrawer();
  document.getElementById('oc-customise-backdrop')?.classList.remove('hidden');
});
document.getElementById('btn-oc-cust-close')?.addEventListener('click', () => {
  document.getElementById('oc-customise-backdrop')?.classList.add('hidden');
});
document.getElementById('oc-customise-backdrop')?.addEventListener('click', (e) => {
  if (e.target.id === 'oc-customise-backdrop') e.target.classList.add('hidden');
});
document.getElementById('btn-oc-cust-reset')?.addEventListener('click', () => {
  uiPrefs.ocCustomise = { ...DEFAULT_OC_CUSTOMISE, columns: [...DEFAULT_OC_CUSTOMISE.columns] };
  saveUIPrefs();
  renderOcCustomiseDrawer();
  renderOptionChainPage({ centerOnSpot: true });
  showToast({ type: 'NEW_SIGNAL', title: 'Option Chain Reset', body: 'Restored default columns and view toggles.' });
});

document.getElementById('btn-upstox-save')?.addEventListener('click', async () => {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  const token = document.getElementById('upstox-token-inp')?.value.trim() || '';
  if (!token || token.length < 20) { alert('Paste your Upstox Free Analytics Token (or Access Token) first.'); return; }
  const out = document.getElementById('upstox-test-out');
  if (out) out.textContent = 'Verifying Upstox Free API token...';
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (state.workerApiKey) headers['X-API-Key'] = state.workerApiKey;
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/upstox/token`, {
      method: 'POST', headers, body: JSON.stringify({ token })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
    document.getElementById('upstox-token-inp').value = '';
    state.conn.upstox = { state: 'connected', detail: d.niftyLtp ? `Connected (NIFTY ${d.niftyLtp})` : 'Connected (1-Yr Analytics Token)' };
    uiPrefs.dataAdapter = 'UPSTOX_WORKER';
    saveUIPrefs();
    syncSettingsInputs();
    if (out) out.textContent = `CONNECTED: Upstox verified${d.niftyLtp ? ` (NIFTY ${d.niftyLtp})` : ''} & saved in Worker D1.`;
    renderTopbarStatuses();
    soundEngine.playTune('ENTRY', true);
    showToast({ type: 'ENTRY', title: 'Upstox Free API Connected', body: 'Live V3 Quotes, Candles & Option Chain Greeks unlocked!' });
  } catch (err) {
    if (out) out.textContent = `Verification failed: ${err.message}`;
    alert(`Upstox Token Verification Failed: ${err.message}`);
  }
});


document.getElementById('btn-upstox-futures-detect')?.addEventListener('click', async () => {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  const btn = document.getElementById('btn-upstox-futures-detect');
  const out = document.getElementById('upstox-futures-out');
  if (btn) { btn.disabled = true; btn.textContent = 'Scanning Master…'; }
  if (out) out.textContent = 'Querying Upstox V2 Instrument Search API for active near-month Index Futures…';
  try {
    const res = await refreshUpstoxFuturesKeys(state.workerUrl, state.workerApiKey, true);
    const list = Object.values(res.contracts || {});
    if (list.length) {
      if (out) out.innerHTML = 'Detected Near-Month Futures: ' + list.map((c) => `<strong>${c.tradingSymbol}</strong> (<code>${c.instrumentKey}</code> · exp ${c.expiryDate})`).join(' · ');
      showToast({ type: 'ENTRY', title: 'Futures Volume Keys Synced', body: `Found ${list.length} active near-month Index Futures contracts.` });
    } else {
      if (out) out.textContent = 'No active Futures contracts matched right now — ETF volume proxy (NIFTYBEES/BANKBEES) will be used automatically.';
    }
  } catch (err) {
    if (out) out.textContent = `Auto-detect note: ${err.message} (ETF volume proxy fallback active).`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Auto-Detect Futures Keys'; }
  }
});

document.getElementById('btn-upstox-clear')?.addEventListener('click', async () => {
  if (!state.workerUrl) return;
  if (!confirm('Clear the saved Upstox token from Cloudflare Worker D1?')) return;
  const headers = { 'Content-Type': 'application/json' };
  if (state.workerApiKey) headers['X-API-Key'] = state.workerApiKey;
  await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/upstox/token`, {
    method: 'POST', headers, body: JSON.stringify({ clear: true })
  }).catch(() => {});
  state.conn.upstox = { state: 'disconnected', detail: 'Cleared' };
  const out = document.getElementById('upstox-test-out');
  if (out) out.textContent = 'Saved token cleared.';
  renderTopbarStatuses();
});

// Settings listeners (Every save propagates globally)
document.getElementById('set-mode-demo')?.addEventListener('click', () => switchWorkspaceMode('DEMO'));
document.getElementById('set-mode-paper')?.addEventListener('click', () => switchWorkspaceMode('PAPER'));
document.getElementById('set-mode-live')?.addEventListener('click', () => switchWorkspaceMode('LIVE'));

document.getElementById('btn-test-upstox')?.addEventListener('click', async () => {
  const r = await verifyUpstoxStatus();
  document.getElementById('upstox-test-out').textContent = r
    ? `${r.state}: ${r.error || (r.niftyLtp ? `Live NIFTY ${r.niftyLtp}` : 'OK')}`
    : 'Worker URL required.';
});
document.getElementById('btn-test-sahi')?.addEventListener('click', async () => {
  const r = await verifySahiStatus();
  document.getElementById('sahi-test-out').textContent = r
    ? `${r.state || (r.ok ? 'CONNECTED' : 'ERROR')} | Static IP Verified: ${Boolean(r.staticIpVerified)} | ${r.error || r.reason || 'OK'}`
    : 'Worker URL required.';
  syncSettingsInputs();
});

document.getElementById('btn-save-worker')?.addEventListener('click', () => {
  state.workerUrl = document.getElementById('inp-worker').value.trim();
  state.workerApiKey = document.getElementById('inp-worker-key').value.trim();
  localStorage.setItem('st_worker_url', state.workerUrl);
  localStorage.setItem('st_worker_api_key', state.workerApiKey);
  tradeManager.setWorkerUrl(state.workerUrl, state.workerApiKey);
  liveTradeManager.setWorkerUrl(state.workerUrl, state.workerApiKey);
  execEngine.liveAdapter.workerUrl = state.workerUrl.replace(/\/+$/, '');
  execEngine.liveAdapter.apiSecret = state.workerApiKey;
  liveExecEngine.liveAdapter.workerUrl = state.workerUrl.replace(/\/+$/, '');
  liveExecEngine.liveAdapter.apiSecret = state.workerApiKey;
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  configurePolling();
  verifyWorkerHealth(false);
});
document.getElementById('btn-worker-health')?.addEventListener('click', async () => {
  const out = document.getElementById('worker-health-out');
  out.textContent = 'Checking Worker health...';
  const d = await verifyWorkerHealth(true);
  out.textContent = d
    ? `Worker OK (v${d.version || '1'}) | D1: ${d.d1Bound} | DO: ${d.durableObjectBound} | Upstox: ${d.upstoxConfigured} | Sahi: ${d.sahiConfigured} | Static IP Verified: ${d.sahiStaticIpVerified}`
    : `Health check failed: ${state.conn.worker.detail}`;
  syncSettingsInputs();
});
document.getElementById('btn-worker-backup')?.addEventListener('click', async () => {
  if (!state.workerUrl) { alert('Set Worker URL first.'); return; }
  try {
    const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/backup`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `st-pro-d1-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    URL.revokeObjectURL(url);
    showToast({ type: 'NEW_SIGNAL', title: 'Backup Downloaded', body: 'D1 trade backup JSON saved.' });
  } catch (err) {
    alert(`Backup download failed: ${err.message}`);
  }
});

document.getElementById('btn-save-market')?.addEventListener('click', () => {
  uiPrefs.dataAdapter = document.getElementById('cfg-data-adapter').value;
  uiPrefs.pollSeconds = Math.max(0.5, Number(document.getElementById('cfg-poll-sec').value) || 1);
  saveUIPrefs();
  configurePolling();
  syncSettingsInputs();
  showToast({ type: 'NEW_SIGNAL', title: 'Market Data Saved', body: `Adapter: ${uiPrefs.dataAdapter}, Interval: ${uiPrefs.pollSeconds}s` });
});

['supertrend', 'orb930', 'vwapPA', 'cleanLevelsIntraday', 'cleanLevelsSwing'].forEach((k) => {
  document.getElementById(`eng-${k}`)?.addEventListener('change', (e) => {
    state.engines[k] = e.target.checked;
    localStorage.setItem('st_engines', JSON.stringify(state.engines));
  syncCloudAutomationConfig(true);
    reEvaluateAllCachedSymbols();
    renderAll();
  });
});

document.getElementById('btn-save-risk')?.addEventListener('click', () => {
  const r = execEngine.riskCfg;
  r.availableCapital = Number(document.getElementById('cfg-capital').value) || 200000;
  r.availableMargin = Number(document.getElementById('cfg-margin').value) || r.availableCapital;
  r.maxCapitalAllocationPct = Number(document.getElementById('cfg-alloc-pct').value) || 50;
  r.maxRiskPerTradePct = Number(document.getElementById('cfg-risk-pct').value) || 1.5;
  r.maxDailyTrades = Number(document.getElementById('cfg-max-trades').value) || 6;
  r.maxDailyLoss = Number(document.getElementById('cfg-max-loss').value) || 6000;
  r.maxOpenPositions = Number(document.getElementById('cfg-max-open').value) || 3;
  r.maxPerInstrumentExposure = Number(document.getElementById('cfg-max-inst').value) || 100000;
  r.maxPerStrategyExposure = Number(document.getElementById('cfg-max-strat').value) || 150000;
  execEngine.paperAdapter.riskCfg = r;
  liveExecEngine.riskCfg = { ...r };
  execEngine.saveConfig();
  liveExecEngine.saveConfig();
  showToast({ type: 'NEW_SIGNAL', title: 'Risk Settings Applied', body: `Propagated across Dashboard, Signals & Execution.` });
  renderAll();
});

document.getElementById('btn-save-qty')?.addEventListener('click', () => {
  const r = execEngine.riskCfg;
  r.quantityMode = document.getElementById('cfg-qty-mode').value;
  r.globalFixedLots = Number(document.getElementById('cfg-fixed-lots').value) || 1;
  r.globalFixedShares = Number(document.getElementById('cfg-fixed-shares').value) || 10;
  r.brokeragePerOrder = Number(document.getElementById('cfg-brokerage').value) ?? 20;
  r.spreadBps = Number(document.getElementById('cfg-spread-bps').value) ?? 5;
  r.slippageBps = Number(document.getElementById('cfg-slippage-bps').value) ?? 5;
  execEngine.paperAdapter.riskCfg = r;
  liveExecEngine.riskCfg = { ...r };
  execEngine.saveConfig();
  liveExecEngine.saveConfig();
  showToast({ type: 'NEW_SIGNAL', title: 'Quantity Settings Applied', body: `Mode: ${r.quantityMode} synced across Signals & Paper desk.` });
  renderAll();
});

document.getElementById('btn-save-auto')?.addEventListener('click', () => {
  uiPrefs.autoPollEnabled = document.getElementById('cfg-auto-poll').checked;
  uiPrefs.allowAfterHoursAutoPoll = Boolean(document.getElementById('cfg-poll-afterhours')?.checked);
  uiPrefs.useFuturesVolumeProxy = Boolean(document.getElementById('cfg-futures-vol-proxy')?.checked);
  uiPrefs.strictVolumeGate = Boolean(document.getElementById('cfg-strict-vol-gate')?.checked);
  reEvaluateAllCachedSymbols();
  uiPrefs.autoExecuteSignals = document.getElementById('cfg-auto-exec').checked;
  uiPrefs.autoMonitorTrades = document.getElementById('cfg-auto-moni').checked;
  execEngine.autoReversalEnabled = document.getElementById('cfg-auto-rev').checked;
  uiPrefs.enforceStaticIpGate = document.getElementById('cfg-enforce-ip').checked;
  execEngine.requireStaticIpForLive = uiPrefs.enforceStaticIpGate;
  uiPrefs.signalFreshnessMin = Math.max(2, Number(document.getElementById('cfg-sig-fresh-min')?.value) || 25);
  execEngine.signalMaxAgeMs = uiPrefs.signalFreshnessMin * 60 * 1000;
  liveExecEngine.signalMaxAgeMs = uiPrefs.signalFreshnessMin * 60 * 1000;
  uiPrefs.spreadCfg = {
    ...(uiPrefs.spreadCfg || DEFAULT_SPREAD_CONFIG),
    singleOptEnabled: Boolean(document.getElementById('cfg-single-opt-on')?.checked),
    spreadEnabled: Boolean(document.getElementById('cfg-spread-on')?.checked),
    coExecMode: document.getElementById('cfg-coexec-mode')?.value || 'SMART_AUTO',
    spreadPreference: document.getElementById('cfg-spread-pref')?.value || 'AUTO_BEST',
    legPickMode: document.getElementById('cfg-spread-legpick')?.value || 'DELTA',
    creditTargetPct: Math.max(25, Math.min(95, Number(document.getElementById('cfg-spread-cr-tp')?.value) || 60)),
    creditStopLossMult: Math.max(0.8, Math.min(4, Number(document.getElementById('cfg-spread-cr-sl')?.value) || 1.5)),
    ironCondorEnabled: Boolean(document.getElementById('cfg-spread-ic-on')?.checked),
    perIndexMode: {
      ...(uiPrefs.spreadCfg?.perIndexMode || DEFAULT_SPREAD_CONFIG.perIndexMode),
      NIFTY: document.getElementById('cfg-peridx-nifty')?.value || 'SPREAD',
      SENSEX: document.getElementById('cfg-peridx-sensex')?.value || 'SINGLE_OPT'
    }
  };
  state.engines.spreadEngine = uiPrefs.spreadCfg.spreadEnabled;
  execEngine.saveConfig();
  saveUIPrefs();
  configurePolling();
  syncCloudAutomationConfig(false);
  showToast({ type: 'NEW_SIGNAL', title: 'Automation Updated', body: `Auto-Poll: ${uiPrefs.autoPollEnabled ? 'ON' : 'OFF'} · Auto-Exec: ${uiPrefs.autoExecuteSignals ? 'ON' : 'OFF'}` });
  renderAll();
});

document.getElementById('btn-enable-push')?.addEventListener('click', async () => {
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  const res = state.workerUrl
    ? await notifMgr.subscribeBackgroundWebPush()
    : await notifMgr.requestPushPermission();
  syncSettingsInputs();
  if (res.ok && res.backgroundPushActive) {
    alert('Closed-App Background Web Push (VAPID) is now ACTIVE on this device!');
  } else if (res.ok) {
    alert(res.reason || 'Browser Push Notifications enabled!');
  } else {
    alert(`Push not enabled: ${res.reason || res.permission}`);
  }
});

function updateChartScheduleBadge() {
  const b = document.getElementById('notif-chart-sched-badge');
  if (!b) return;
  const masterOn = notifMgr.prefs.autoChartBriefings !== false;
  const preOn = masterOn && notifMgr.prefs.preMarketChartEnabled !== false;
  const postOn = masterOn && notifMgr.prefs.postMarketChartEnabled !== false;
  const preT = notifMgr.prefs.preMarketChartTime || '09:05';
  const postT = notifMgr.prefs.postMarketChartTime || '15:35';

  const preInp = document.getElementById('notif-pre-chart-time');
  const postInp = document.getElementById('notif-post-chart-time');
  const preChk = document.getElementById('notif-pre-chart-on');
  const postChk = document.getElementById('notif-post-chart-on');
  if (preChk) preChk.disabled = !masterOn;
  if (postChk) postChk.disabled = !masterOn;
  if (preInp) preInp.disabled = !preOn;
  if (postInp) postInp.disabled = !postOn;

  if (!masterOn || (!preOn && !postOn)) {
    b.textContent = 'AUTO-SEND OFF';
    b.className = 'badge b-neutral';
  } else {
    b.textContent = `Pre ${preOn ? preT + ' ON' : 'OFF'} · Post ${postOn ? postT + ' ON' : 'OFF'}`;
    b.className = 'badge b-bull';
  }
}

['notif-auto-chart-briefings', 'notif-pre-chart-on', 'notif-post-chart-on', 'notif-post-strat-chart-on', 'notif-post-strat-filter', 'notif-pre-chart-time', 'notif-post-chart-time'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', async () => {
    notifMgr.savePrefs({
      autoChartBriefings: Boolean(document.getElementById('notif-auto-chart-briefings')?.checked),
      preMarketChartEnabled: Boolean(document.getElementById('notif-pre-chart-on')?.checked),
      postMarketChartEnabled: Boolean(document.getElementById('notif-post-chart-on')?.checked),
      postStrategyChartEnabled: Boolean(document.getElementById('notif-post-strat-chart-on')?.checked),
      postStrategyChartFilter: document.getElementById('notif-post-strat-filter')?.value || 'ALL',
    healthCheckEnabled: Boolean(document.getElementById('notif-health-check-on')?.checked),
    dailyDigestEnabled: Boolean(document.getElementById('notif-daily-digest-on')?.checked),
      preMarketChartTime: document.getElementById('notif-pre-chart-time')?.value || '09:05',
      postMarketChartTime: document.getElementById('notif-post-chart-time')?.value || '15:35'
    });
    updateChartScheduleBadge();
    const synced = await syncCloudAutomationConfig(true);
    const bTxt = document.getElementById('notif-chart-sched-badge')?.textContent || 'Updated';
    showToast({
      type: 'NEW_SIGNAL',
      title: synced ? 'Telegram Chart Schedule Synced' : 'Telegram Chart Schedule Saved',
      body: bTxt
    });
  });
});




// ---------- Institutional Pre-Market Brief (GIFT NIFTY / Brent / VIX) & Expiry ctsVwap Drift (v4.7.1) ----------
function renderExpiryCtsVwapPill() {
  const pill = document.getElementById('dash-ctsvwap-pill');
  if (!pill) return;
  const nowMs = Date.now();
  const ist = new Date(nowMs + 19800000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const sym = state.activeSymbol || 'NIFTY';
  const ctsRec = state.ctsVwapBySymbol.get(sym);
  const spotLtp = state.marketQuotes.get(sym)?.ltp;
  const isExp = isSymbolExpiryToday(sym, state.optionChainsBySymbol.get(sym), nowMs);
  // Show during 15:00-15:45 IST on expiry day (or anytime live ctsVwap is actively streaming)
  if (ctsRec && Number.isFinite(ctsRec.ctsVwap) && ctsRec.ctsVwap > 0 && (isExp || (mins >= 900 && mins <= 945))) {
    const drift = Number.isFinite(spotLtp) ? (spotLtp - ctsRec.ctsVwap) : 0;
    pill.textContent = `0-DTE CTS VWAP ${ctsRec.ctsVwap.toFixed(1)} (${drift >= 0 ? '+' : ''}${drift.toFixed(1)} pts)`;
    pill.className = `badge num ${Math.abs(drift) >= 15 ? 'b-warn' : 'b-accent'}`;
  } else {
    pill.classList.add('hidden');
  }
}

function renderGlobalBriefBar(data = state.globalBrief) {
  const box = document.getElementById('dash-global-brief-items');
  if (!box) return;
  renderExpiryCtsVwapPill();
  if (!data || !data.ok) return;
  const parts = [];
  if (data.giftNifty && Number.isFinite(data.giftNifty.ltp)) {
    const gapCls = data.gapTag === 'GAP UP' ? 'b-bull' : data.gapTag === 'GAP DOWN' ? 'b-bear' : 'b-neutral';
    const gapStr = data.gapPts != null ? ` ${data.gapPts >= 0 ? '+' : ''}${data.gapPts} pts (${data.gapPct >= 0 ? '+' : ''}${data.gapPct}%)` : '';
    parts.push(`<span class="badge ${gapCls} num" style="font-size:10.5px;">GIFT NIFTY ${data.giftNifty.ltp.toLocaleString('en-IN', { maximumFractionDigits: 1 })} · ${data.gapTag}${gapStr}</span>`);
  }
  if (data.indiaVix && Number.isFinite(data.indiaVix.ltp)) {
    parts.push(`<span class="badge b-neutral num" style="font-size:10.5px;">India VIX ${data.indiaVix.ltp.toFixed(2)}</span>`);
  }
  if (data.brentOil && Number.isFinite(data.brentOil.ltp)) {
    parts.push(`<span class="badge b-neutral num" style="font-size:10.5px;">Brent $${data.brentOil.ltp.toFixed(2)}</span>`);
  }
  if (parts.length) {
    parts.push(`<span class="muted num" style="font-size:10px;">${fmtISTTime(data.timestamp || Date.now()).slice(0, 5)} IST</span>`);
    box.innerHTML = parts.join('');
  }
}

async function refreshGlobalBrief(force = false) {
  if (!state.workerUrl || isDemoActive()) return null;
  const btn = document.getElementById('btn-refresh-global-brief');
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/upstox/global-brief${force ? '?force=1' : ''}`, { headers, cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.ok) {
      state.globalBrief = d;
      renderGlobalBriefBar(d);
      return d;
    }
    const box = document.getElementById('dash-global-brief-items');
    if (box && force) box.innerHTML = `<span class="muted" style="font-size:11px;">Brief unavailable: ${d.error || `HTTP ${res.status}`}</span>`;
  } catch (err) {
    const box = document.getElementById('dash-global-brief-items');
    if (box && force) box.innerHTML = `<span class="muted" style="font-size:11px;">Brief failed: ${err.message}</span>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '↻ Brief'; }
  }
  return null;
}

document.getElementById('btn-refresh-global-brief')?.addEventListener('click', () => refreshGlobalBrief(true));

// ---------- Lazy-Loaded Real Expired Option Backtester (Upstox Plus API · 0KB Boot Cost!) ----------
let _expiredBtMod = null;
async function loadExpiredBacktestModule() {
  if (!_expiredBtMod) _expiredBtMod = await import('./expired-backtest.js');
  return _expiredBtMod;
}

document.getElementById('btn-exp-load-expiries')?.addEventListener('click', async () => {
  const statusEl = document.getElementById('exp-bt-status');
  const selEl = document.getElementById('exp-bt-expiry');
  const sym = document.getElementById('exp-bt-symbol')?.value || 'NIFTY';
  const inst = getInstrumentBySymbol(sym);
  if (!state.workerUrl || !inst?.upstoxKey) {
    if (statusEl) statusEl.textContent = 'Configure Cloudflare Worker + Upstox token in Settings first.';
    return;
  }
  if (statusEl) statusEl.textContent = `Loading expired ${sym} expiries from Upstox V2…`;
  try {
    const mod = await loadExpiredBacktestModule();
    const list = await mod.fetchExpiredExpiries({ workerUrl: state.workerUrl, instrumentKey: inst.upstoxKey, apiSecret: state.workerApiKey });
    if (!list.length) {
      if (statusEl) statusEl.innerHTML = '<span class="warn">No past expiries returned. Note: Upstox Expired Instruments API requires an Upstox Plus plan.</span>';
      return;
    }
    if (selEl) {
      selEl.innerHTML = list.slice(0, 24).map((d) => `<option value="${d}">${d}</option>`).join('');
    }
    if (statusEl) statusEl.innerHTML = `<span class="bull">Loaded ${list.length} past ${sym} expiry date(s). Select an expiry and click <strong>Run Real Option Backtest</strong>.</span>`;
  } catch (err) {
    if (statusEl) statusEl.innerHTML = `<span class="bear">${err.message}</span>`;
  }
});

document.getElementById('btn-exp-run')?.addEventListener('click', async () => {
  const statusEl = document.getElementById('exp-bt-status');
  const kpiEl = document.getElementById('exp-bt-kpis');
  const tbody = document.getElementById('exp-bt-tbody');
  const btn = document.getElementById('btn-exp-run');
  const sym = document.getElementById('exp-bt-symbol')?.value || 'NIFTY';
  const expDate = document.getElementById('exp-bt-expiry')?.value || '';
  const stratId = document.getElementById('exp-bt-strategy')?.value || 'SUPERTREND_PRO_V2';
  const exitRule = document.getElementById('exp-bt-exit')?.value || 'PARTIAL_T1_TRAIL';
  const lots = Math.max(1, Number(document.getElementById('exp-bt-lots')?.value) || 2);
  const inst = getInstrumentBySymbol(sym);

  if (!expDate) {
    if (statusEl) statusEl.innerHTML = '<span class="warn">Click <strong>Load Past Expiries</strong> first to choose an expired contract date.</span>';
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Running…'; }
  try {
    const mod = await loadExpiredBacktestModule();
    const res = await mod.runRealExpiredOptionBacktest({
      workerUrl: state.workerUrl,
      apiSecret: state.workerApiKey,
      instrument: inst,
      expiryDate: expDate,
      strategyId: stratId,
      exitRule,
      lots,
      riskCfg: activeExec().riskCfg,
      strategyCfg: getActiveStrategyConfig(),
      onProgress: (m) => { if (statusEl) statusEl.textContent = m; }
    });
    const s = res.summary;
    if (statusEl) statusEl.innerHTML = `<span class="bull"><strong>Completed Real Option Backtest</strong> · ${sym} (${expDate}) · ${s.total} trade(s) on actual expired Upstox option OHLC candles.</span>`;
    if (kpiEl) {
      kpiEl.innerHTML = [
        { lbl: 'Real Net P&L', val: fmtINR(s.netINR, true), cls: s.netINR >= 0 ? 'bull' : 'bear', sub: `Gross ${fmtINR(s.grossINR, true)} · Chg -₹${Math.round(s.chargesINR)}` },
        { lbl: 'Win Rate', val: `${s.winPct}%`, cls: s.winPct >= 50 ? 'bull' : 'warn', sub: `${s.wins}W / ${s.losses}L (${s.total} trades)` },
        { lbl: 'Profit Factor', val: String(s.profitFactor), cls: s.profitFactor >= 1.5 ? 'bull' : 'warn', sub: `${stratId} · ${exitRule}` },
        { lbl: 'Max Drawdown', val: `-₹${Math.round(s.maxDrawdownINR).toLocaleString('en-IN')}`, cls: s.maxDrawdownINR > 0 ? 'bear' : 'bull', sub: `${lots} lot(s) actual option fills` }
      ].map((c) => `<div class="kpi-card"><div class="kpi-lbl">${c.lbl}</div><div class="kpi-val num ${c.cls}">${c.val}</div><div class="kpi-sub">${c.sub}</div></div>`).join('');
    }
    if (tbody) {
      tbody.innerHTML = res.trades.length
        ? res.trades.map((t) => `
            <tr>
              <td class="num">${new Date(t.entryTime + 19800000).toISOString().slice(5, 16).replace('T', ' ')}</td>
              <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span></td>
              <td class="num"><strong>${t.contract}</strong></td>
              <td class="num">${t.qty}</td>
              <td class="num">₹${t.optEntry.toFixed(2)}</td>
              <td class="num">₹${t.optExit.toFixed(2)}</td>
              <td class="num ${t.optPts >= 0 ? 'bull' : 'bear'}">${t.optPts >= 0 ? '+' : ''}${t.optPts.toFixed(2)}</td>
              <td><span class="badge b-neutral">${t.reason}</span></td>
              <td class="num muted">-₹${Math.round(t.chargesINR)}</td>
              <td class="num ${t.netINR >= 0 ? 'bull' : 'bear'}" style="font-weight:800;">${fmtINR(t.netINR, true)}</td>
            </tr>`).join('')
        : '<tr><td colspan="10" class="muted">No confirmed signals found in the final 5 sessions of that expiry.</td></tr>';
    }
  } catch (err) {
    if (statusEl) statusEl.innerHTML = `<span class="bear">${err.message}</span>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Run Real Option Backtest'; }
  }
});

document.getElementById('btn-focus-mode')?.addEventListener('click', () => {
  uiPrefs.mobileFocusMode = !uiPrefs.mobileFocusMode;
  saveUIPrefs();
  applyUIPrefs();
  showToast({ type: 'NEW_SIGNAL', title: uiPrefs.mobileFocusMode ? 'Focus Mode ON' : 'Focus Mode OFF', body: uiPrefs.mobileFocusMode ? 'Header slimmed for maximum chart & trade visibility.' : 'Full header restored.' });
});

['cfg-plock-on', 'cfg-plock-trig', 'cfg-plock-floor', 'cfg-cd-losses', 'cfg-cd-mins', 'cfg-manual-t3', 'cfg-spread-guard', 'cfg-spread-maxpct', 'cfg-limit-buf', 'cfg-chase-sec5m', 'cfg-chase-sec1m', 'cfg-chase-t1pct'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => {
    const patch = {
      profitLockEnabled: Boolean(document.getElementById('cfg-plock-on')?.checked),
      profitLockTriggerINR: Math.max(0, Number(document.getElementById('cfg-plock-trig')?.value) || 5000),
      profitLockFloorINR: Math.max(0, Number(document.getElementById('cfg-plock-floor')?.value) || 3000),
      cooldownAfterLosses: Math.max(0, Math.min(6, Number(document.getElementById('cfg-cd-losses')?.value) || 0)),
      cooldownMinutes: Math.max(5, Math.min(120, Number(document.getElementById('cfg-cd-mins')?.value) || 30)),
      manualT3Book: Boolean(document.getElementById('cfg-manual-t3')?.checked),
      spreadGuardEnabled: Boolean(document.getElementById('cfg-spread-guard')?.checked),
      maxSpreadPct: Math.max(0.5, Math.min(10, Number(document.getElementById('cfg-spread-maxpct')?.value) || 2.5)),
      smartLimitBufferINR: Math.max(0.1, Math.min(5, Number(document.getElementById('cfg-limit-buf')?.value) || 0.5)),
      autoExecMaxAgeSec5m: Math.max(15, Math.min(180, Number(document.getElementById('cfg-chase-sec5m')?.value) || 45)),
      autoExecMaxAgeSec1m: Math.max(10, Math.min(90, Number(document.getElementById('cfg-chase-sec1m')?.value) || 25)),
      maxChaseT1Pct: Math.max(15, Math.min(75, Number(document.getElementById('cfg-chase-t1pct')?.value) || 35))
    };
    Object.assign(execEngine.riskCfg, patch);
    Object.assign(liveExecEngine.riskCfg, patch);
    execEngine.saveConfig();
    liveExecEngine.saveConfig();
    syncCloudAutomationConfig(true);
    showToast({ type: 'NEW_SIGNAL', title: 'Protection Guards Saved', body: `Profit Shield: ${patch.profitLockEnabled ? `₹${patch.profitLockTriggerINR}→₹${patch.profitLockFloorINR}` : 'OFF'} · Cooldown: ${patch.cooldownAfterLosses}L/${patch.cooldownMinutes}m · Manual T3: ${patch.manualT3Book ? 'ON' : 'OFF'}` });
  });
});

document.getElementById('btn-tg-set-webhook')?.addEventListener('click', async () => {
  const outEl = document.getElementById('tg-webhook-out');
  if (!state.workerUrl) {
    if (outEl) outEl.textContent = 'Set Cloudflare Worker URL in Settings → 4 first.';
    return;
  }
  const btn = document.getElementById('btn-tg-set-webhook');
  if (btn) { btn.disabled = true; btn.textContent = 'Registering…'; }
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (state.workerApiKey) headers['X-API-Key'] = state.workerApiKey;
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/telegram/set-webhook`, { method: 'POST', headers });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok) throw new Error(d.error || d.description || `HTTP ${res.status}`);
    if (outEl) outEl.innerHTML = `<span class="bull"><strong>Webhook Active!</strong></span> Bot commands &amp; 1-tap buttons live at <code>${d.webhookUrl}</code>. Try sending <code>/pnl</code> to your bot!`;
    showToast({ type: 'STRONG_SIGNAL', title: 'Telegram Bot Webhook Ready!', body: 'Send /pnl or /open to your bot to test 2-way control.' });
  } catch (err) {
    if (outEl) outEl.innerHTML = `<span class="bear">Webhook Failed: ${err.message}</span>`;
    showToast({ type: 'SL_HIT', title: 'Webhook Registration Failed', body: err.message });
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Register Bot Webhook'; }
  }
});

document.getElementById('cfg-upstox-ws')?.addEventListener('change', (e) => {
  uiPrefs.upstoxWsEnabled = e.target.checked;
  saveUIPrefs();
  syncUpstoxWebSocketLifecycle();
  showToast({ type: 'NEW_SIGNAL', title: 'Upstox V3 WebSocket', body: e.target.checked ? 'Live wss:// stream enabled (auto HTTP fallback).' : 'Switched to HTTP batch polling.' });
});

['cfg-live-exit-rule', 'cfg-expiry-timestop', 'cfg-expiry-theta-shield', 'cfg-herozero-on', 'cfg-herozero-risk', 'cfg-herozero-maxatt', 'cfg-herozero-vol'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => {
    uiPrefs.liveExitRule = document.getElementById('cfg-live-exit-rule')?.value || 'PARTIAL_T1_TRAIL';
    uiPrefs.expiryTimeStopMins = Math.max(0, Math.min(60, Number(document.getElementById('cfg-expiry-timestop')?.value) || 0));
    uiPrefs.expiryThetaShield = Boolean(document.getElementById('cfg-expiry-theta-shield')?.checked);
    uiPrefs.heroZeroEnabled = Boolean(document.getElementById('cfg-herozero-on')?.checked);
    uiPrefs.heroZeroMaxRiskINR = Math.max(500, Number(document.getElementById('cfg-herozero-risk')?.value) || 2500);
    uiPrefs.heroZeroMaxAttempts = Math.max(1, Math.min(4, Number(document.getElementById('cfg-herozero-maxatt')?.value) || 2));
    uiPrefs.heroZeroMinVol = Math.max(1.1, Math.min(3.0, Number(document.getElementById('cfg-herozero-vol')?.value) || 1.5));
    saveUIPrefs();
    syncSettingsInputs();
    syncCloudAutomationConfig(true);
    showToast({ type: 'NEW_SIGNAL', title: 'Exit & Expiry Settings Synced', body: `Exit: ${uiPrefs.liveExitRule} · Hero-Zero: ${uiPrefs.heroZeroEnabled ? 'ON' : 'OFF'}` });
  });
});

['notif-health-check-on', 'notif-daily-digest-on'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', async () => {
    notifMgr.savePrefs({
      healthCheckEnabled: Boolean(document.getElementById('notif-health-check-on')?.checked),
      dailyDigestEnabled: Boolean(document.getElementById('notif-daily-digest-on')?.checked)
    });
    const ok = await syncCloudAutomationConfig(true);
    showToast({ type: 'NEW_SIGNAL', title: ok ? 'Ops Digests Synced to Cloud' : 'Ops Digests Saved', body: `08:50 Health: ${notifMgr.prefs.healthCheckEnabled ? 'ON' : 'OFF'} · 15:40 P&L: ${notifMgr.prefs.dailyDigestEnabled ? 'ON' : 'OFF'}` });
  });
});

document.getElementById('btn-save-orb-cfg')?.addEventListener('click', () => {
  const mode = document.getElementById('cfg-orb-sl-mode')?.value || 'WICK_STRUCT';
  const mult = Math.max(0.5, Math.min(3.0, Number(document.getElementById('cfg-orb-atr-mult')?.value) || 1.2));
  const minRR = Math.max(2.0, Math.min(5.0, Number(document.getElementById('cfg-orb-min-rr')?.value) || 2.0));
  strategyCfgOverrides = { ...strategyCfgOverrides, orbSlMode: mode, orbAtrSlMult: mult, orbMinRR: minRR };
  localStorage.setItem(STRAT_CFG_KEY, JSON.stringify(strategyCfgOverrides));
  reEvaluateAllCachedSymbols();
  syncCloudAutomationConfig(true);
  showToast({ type: 'NEW_SIGNAL', title: 'ORB 1m Settings Saved', body: `SL: ${mode === 'ATR' ? mult + '× ATR' : 'Candle/Wick'} · Min T1 1:${minRR}` });
});

document.getElementById('btn-save-notif')?.addEventListener('click', () => {
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  const soundOn = document.getElementById('notif-sound')?.checked ?? true;
  const vol = Math.max(0.1, Math.min(1, (Number(document.getElementById('notif-volume')?.value) || 75) / 100));
  soundEngine.savePrefs({
    enabled: soundOn,
    pack: document.getElementById('notif-sound-pack')?.value || 'FINTECH',
    volume: vol,
    vibrate: document.getElementById('notif-vibrate')?.checked ?? true
  });
  notifMgr.savePrefs({
    inAppEnabled: document.getElementById('notif-inapp').checked,
    soundEnabled: soundOn,
    telegramEnabled: document.getElementById('notif-tg').checked,
    autoChartBriefings: Boolean(document.getElementById('notif-auto-chart-briefings')?.checked),
    preMarketChartEnabled: Boolean(document.getElementById('notif-pre-chart-on')?.checked),
    postMarketChartEnabled: Boolean(document.getElementById('notif-post-chart-on')?.checked),
    healthCheckEnabled: Boolean(document.getElementById('notif-health-check-on')?.checked),
    dailyDigestEnabled: Boolean(document.getElementById('notif-daily-digest-on')?.checked),
    preMarketChartTime: document.getElementById('notif-pre-chart-time')?.value || '09:05',
    postMarketChartTime: document.getElementById('notif-post-chart-time')?.value || '15:35',
    telegramChatId: document.getElementById('notif-tg-chat').value.trim(),
    ntfyTopic: document.getElementById('notif-ntfy-topic')?.value.trim() || '',
    emailEnabled: document.getElementById('notif-email').checked,
    emailTo: document.getElementById('notif-email-to').value.trim()
  });
  syncSoundIcon();
  soundEngine.playTune('SIGNAL', true);
  syncCloudAutomationConfig(true);
  showToast({ type: 'NEW_SIGNAL', title: 'Notifications & Sound Saved', body: `Pack: ${soundEngine.prefs.pack} · Volume: ${Math.round(vol * 100)}%` });
});

async function buildLevelsDataForSymbol(symbol) {
  const inst = getInstrumentBySymbol(symbol);
  if (!inst) return null;
  let barsPack = state.barsBySymbol.get(symbol);
  let snap = state.scannerRows.get(symbol);
  if (!snap?.cleanLevels?.levels?.length || !barsPack?.bars1d?.length) {
    try { await fetchInstrumentData(symbol, true, false); } catch (_) {}
    barsPack = state.barsBySymbol.get(symbol);
    snap = state.scannerRows.get(symbol);
  }
  const cl = snap?.cleanLevels || (symbol === state.activeSymbol ? state.cleanLevels : null);
  const pb = snap?.playbook || (symbol === state.activeSymbol ? state.playbook : null);
  if (!cl?.levels?.length) return null;
  const q = state.marketQuotes.get(symbol);
  const spot = q?.ltp ?? barsPack?.ltp ?? cl.raw?.prevClose;
  return {
    symbol: inst.symbol, name: inst.name, exchange: inst.exchange,
    levels: cl.levels, playbook: pb, spot,
    prevClose: q?.prevClose ?? cl.raw?.prevClose ?? null,
    changePct: q?.changePct ?? null,
    dailyATR: snap?.dailyATR ?? state.dailyATR ?? null,
    ohlcDate: snap?.ohlcDate ?? state.ohlcDate ?? '',
    precision: inst.precision ?? 2, mode: state.workspaceMode
  };
}

document.getElementById('btn-cl-download-png')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-cl-download-png');
  if (btn) { btn.disabled = true; btn.textContent = 'Rendering…'; }
  try {
    const sym = isDemoActive() ? demoEngine.symbol : state.activeSymbol;
    const params = isDemoActive()
      ? {
          symbol: demoEngine.symbol,
          name: getInstrumentBySymbol(demoEngine.symbol)?.name || demoEngine.symbol,
          exchange: getInstrumentBySymbol(demoEngine.symbol)?.exchange || 'NSE',
          levels: demoEngine.cleanLevels?.levels || [],
          playbook: demoEngine.playbook,
          spot: demoEngine.getCurrentLTP(),
          prevClose: demoEngine.cleanLevels?.raw?.prevClose ?? null,
          dailyATR: demoEngine.dailyATR,
          ohlcDate: demoEngine.ohlcDate || 'Demo',
          precision: getInstrumentBySymbol(demoEngine.symbol)?.precision ?? 2,
          mode: 'DEMO'
        }
      : await buildLevelsDataForSymbol(sym);
    if (!params?.levels?.length) { alert(`Fetch data for ${sym} first to generate Levels PNG.`); return; }
    const blob = await renderLevelsPosterPNGBlob(params);
    const stamp = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sym.toLowerCase()}-levels-playbook-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    showToast({ type: 'ENTRY', title: 'Levels PNG Saved', body: `Downloaded ${sym} Levels & 5m Intraday Playbook PNG.` });
  } catch (err) {
    alert(`PNG Generation Failed: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '↓ PNG'; }
  }
});

async function sendTradeListLevelsPNGsToTelegram(triggerBtn = null) {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  const liveChatId = document.getElementById('notif-tg-chat')?.value.trim() || notifMgr.prefs.telegramChatId || '';
  const syms = uiPrefs.tradingInstruments.length ? [...uiPrefs.tradingInstruments] : [state.activeSymbol];
  const origTxt = triggerBtn?.textContent || '';
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = `Sending 0/${syms.length}…`; }
  let sentCount = 0;
  const errs = [];
  try {
    for (let idx = 0; idx < syms.length; idx++) {
      const sym = syms[idx];
      if (triggerBtn) triggerBtn.textContent = `Sending ${idx + 1}/${syms.length} (${sym})…`;
      const params = await buildLevelsDataForSymbol(sym);
      if (!params?.levels?.length) { errs.push(`${sym}: No levels loaded`); continue; }
      const blob = await renderLevelsPosterPNGBlob(params);
      const caption = buildLevelsTelegramCaption(params);
      const stamp = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      await notifMgr.sendTelegramPhoto(blob, { caption, filename: `${sym.toLowerCase()}-levels-${stamp}.png`, chatId: liveChatId });
      sentCount++;
      if (idx + 1 < syms.length) await new Promise((r) => setTimeout(r, 1100));
    }
    if (sentCount > 0) {
      soundEngine.playTune('ENTRY', true);
      showToast({ type: 'ENTRY', title: 'Telegram PNGs Sent', body: `Sent ${sentCount}/${syms.length} Trade-List Levels & 5m Playbook PNG(s) to Telegram.` });
    }
    if (errs.length) alert(`Completed ${sentCount}/${syms.length}. Notes:\n${errs.join('\n')}`);
  } catch (err) {
    alert(`Telegram Photo Send Failed: ${err.message}`);
  } finally {
    if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = origTxt; }
  }
}


async function buildChartDataForSymbol(symbol, phase = 'PRE') {
  const isPost = String(phase || 'PRE').toUpperCase() === 'POST';
  const inst = getInstrumentBySymbol(symbol);
  if (!inst) return null;

  let barsPack = state.barsBySymbol.get(symbol);
  let snap = state.scannerRows.get(symbol);
  if (!barsPack?.bars5m?.length || !barsPack?.bars1d?.length || !snap?.cleanLevels?.levels?.length) {
    try { await fetchInstrumentData(symbol, true, false); } catch (_) {}
    barsPack = state.barsBySymbol.get(symbol);
    snap = state.scannerRows.get(symbol);
  }
  const bars5m = barsPack?.bars5m || [];
  const dailyBars = barsPack?.bars1d || [];
  if (!bars5m.length) return null;

  const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
  const todayIST = getDayIST(Date.now());
  const unique5mDays = Array.from(new Set(bars5m.map((b) => getDayIST(b.time)))).sort();
  let chosenDay = unique5mDays[unique5mDays.length - 1] || '';
  if (!isPost && chosenDay === todayIST) {
    const tBars = bars5m.filter((b) => getDayIST(b.time) === todayIST);
    if (tBars.length < 65 && unique5mDays.length >= 2) chosenDay = unique5mDays[unique5mDays.length - 2];
  } else if (isPost && chosenDay) {
    const lBars = bars5m.filter((b) => getDayIST(b.time) === chosenDay);
    if (lBars.length < 3 && unique5mDays.length >= 2) chosenDay = unique5mDays[unique5mDays.length - 2];
  }
  const session5m = chosenDay ? bars5m.filter((b) => getDayIST(b.time) === chosenDay) : bars5m.slice(-75);

  const q = state.marketQuotes.get(symbol);
  const lastSpot = q?.ltp ?? session5m[session5m.length - 1]?.close ?? barsPack?.ltp ?? null;
  let levels = snap?.cleanLevels?.levels || (symbol === state.activeSymbol ? state.cleanLevels?.levels : []) || [];
  let playbook = snap?.playbook || (symbol === state.activeSymbol ? state.playbook : null);
  let prevClose = q?.prevClose ?? snap?.cleanLevels?.raw?.prevClose ?? null;
  let dailyATR = snap?.dailyATR ?? state.dailyATR ?? null;

  if (isPost && dailyBars.length >= 2 && chosenDay) {
    // POST-MARKET: strictly lock levels from the completed daily bar BEFORE `chosenDay` (+ session Open)
    const strictlyBefore = dailyBars.filter((d) => getDayIST(d.time) < chosenDay);
    const prevDaily = strictlyBefore.length ? strictlyBefore[strictlyBefore.length - 1] : dailyBars[dailyBars.length - 2];
    if (prevDaily) {
      const sessOpen = session5m[0]?.open ?? null;
      const postCL = computeCleanLevels(prevDaily, sessOpen, { levelDecimals: inst.levelDecimals ?? 0 });
      if (postCL?.levels?.length) {
        levels = postCL.levels;
        prevClose = prevDaily.close;
        dailyATR = computeDailyATR14(dailyBars, lastSpot || prevDaily.close);
        playbook = buildIntradayPlaybook(levels, sessOpen || prevDaily.close, dailyATR, inst.precision ?? 2);
      }
    }
  } else if (!isPost && dailyBars.length >= 1) {
    // PRE-MARKET: strictly use the last COMPLETED daily bar (`selectCompletedDailyBar`) — never an incomplete live candle!
    const completedDaily = selectCompletedDailyBar(dailyBars, Date.now()) || dailyBars[dailyBars.length - 1];
    if (completedDaily) {
      const preCL = computeCleanLevels(completedDaily, null, { levelDecimals: inst.levelDecimals ?? 0 });
      if (preCL?.levels?.length) {
        levels = preCL.levels;
        prevClose = completedDaily.close;
        dailyATR = computeDailyATR14(dailyBars, completedDaily.close);
        playbook = buildIntradayPlaybook(levels, completedDaily.close, dailyATR, inst.precision ?? 2);
      }
    }
  }

  if (!levels.length) return null;
  return {
    phase: isPost ? 'POST' : 'PRE',
    symbol: inst.symbol,
    name: inst.name,
    exchange: inst.exchange,
    bars5m: session5m,
    levels,
    playbook,
    spot: isPost ? (session5m[session5m.length - 1]?.close ?? lastSpot) : (lastSpot ?? prevClose),
    prevClose,
    dailyATR,
    sessionDate: isPost ? chosenDay : todayIST,
    precision: inst.precision ?? 2,
    mode: state.workspaceMode,
    giftBrief: !isPost ? state.globalBrief : null
  };
}

document.getElementById('btn-cl-download-chart-png')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const orig = btn?.textContent || '↓ Chart';
  if (btn) { btn.disabled = true; btn.textContent = 'Rendering…'; }
  try {
    const sym = isDemoActive() ? demoEngine.symbol : state.activeSymbol;
    const params = isDemoActive()
      ? {
          phase: 'POST',
          symbol: demoEngine.symbol,
          name: getInstrumentBySymbol(demoEngine.symbol)?.name || demoEngine.symbol,
          exchange: getInstrumentBySymbol(demoEngine.symbol)?.exchange || 'NSE',
          bars5m: demoEngine.getVisibleBars().slice(-78),
          levels: demoEngine.cleanLevels?.levels || [],
          playbook: demoEngine.playbook,
          spot: demoEngine.getCurrentLTP(),
          prevClose: demoEngine.cleanLevels?.raw?.prevClose ?? null,
          dailyATR: demoEngine.dailyATR,
          sessionDate: demoEngine.ohlcDate || 'Demo',
          precision: getInstrumentBySymbol(demoEngine.symbol)?.precision ?? 2,
          mode: 'DEMO'
        }
      : await buildChartDataForSymbol(sym, 'POST');
    if (!params?.levels?.length) { alert(`Fetch data for ${sym} first to generate Chart PNG.`); return; }
    const { blob } = await renderChartWithLevelsPNGBlob(params);
    const stamp = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sym.toLowerCase()}-chart-levels-review-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    showToast({ type: 'ENTRY', title: 'Chart PNG Saved', body: `Downloaded ${sym} 5m Candlestick Chart + Levels Review PNG.` });
  } catch (err) {
    alert(`Chart PNG Failed: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
});

async function sendTradeListChartPNGsToTelegram(phase = 'PRE', triggerBtn = null) {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  const liveChatId = document.getElementById('notif-tg-chat')?.value.trim() || notifMgr.prefs.telegramChatId || '';
  const syms = uiPrefs.tradingInstruments.length ? [...uiPrefs.tradingInstruments] : [state.activeSymbol];
  const isPost = String(phase).toUpperCase() === 'POST';
  const origTxt = triggerBtn?.textContent || '';
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = `Sending 0/${syms.length}…`; }

  let sentCount = 0;
  const errs = [];
  try {
    for (let idx = 0; idx < syms.length; idx++) {
      const sym = syms[idx];
      if (triggerBtn) triggerBtn.textContent = `${isPost ? 'Post' : 'Pre'} ${idx + 1}/${syms.length} (${sym})…`;
      const params = await buildChartDataForSymbol(sym, isPost ? 'POST' : 'PRE');
      if (!params?.levels?.length) { errs.push(`${sym}: No 5m/1D bars loaded`); continue; }
      const { blob, analysis } = await renderChartWithLevelsPNGBlob(params);
      const caption = buildChartTelegramCaption({ ...params, analysis });
      const stamp = params.sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      await notifMgr.sendTelegramPhoto(blob, {
        caption,
        filename: `${sym.toLowerCase()}-${isPost ? 'post-market-review' : 'pre-market-levels'}-${stamp}.png`,
        chatId: liveChatId
      });
      sentCount++;
      if (idx + 1 < syms.length) await new Promise((r) => setTimeout(r, 1100));
    }
    if (sentCount > 0) {
      soundEngine.playTune('ENTRY', true);
      showToast({
        type: 'ENTRY',
        title: isPost ? 'Post-Market Review Charts Sent!' : 'Pre-Market Levels Charts Sent!',
        body: `Sent ${sentCount}/${syms.length} Trade-List ${isPost ? 'Session Review' : 'Pre-Market Drawn Levels'} Chart PNG(s) to Telegram.`
      });
    }
    if (errs.length) alert(`Completed ${sentCount}/${syms.length}. Notes:\n${errs.join('\n')}`);
  } catch (err) {
    alert(`Telegram Chart PNG Send Failed: ${err.message}`);
  } finally {
    if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = origTxt; }
  }
}

document.getElementById('btn-cl-send-pre-tg')?.addEventListener('click', (e) => sendTradeListChartPNGsToTelegram('PRE', e.currentTarget));
document.getElementById('btn-cl-send-post-tg')?.addEventListener('click', (e) => sendTradeListChartPNGsToTelegram('POST', e.currentTarget));
document.getElementById('btn-send-pre-charts-set')?.addEventListener('click', (e) => sendTradeListChartPNGsToTelegram('PRE', e.currentTarget));
document.getElementById('btn-send-post-charts-set')?.addEventListener('click', (e) => sendTradeListChartPNGsToTelegram('POST', e.currentTarget));

document.getElementById('btn-cl-send-tg')?.addEventListener('click', (e) => sendTradeListLevelsPNGsToTelegram(e.currentTarget));
document.getElementById('btn-send-tradelist-pngs-set')?.addEventListener('click', (e) => sendTradeListLevelsPNGsToTelegram(e.currentTarget));

document.getElementById('btn-test-signal-tg')?.addEventListener('click', async (e) => {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  const btn = e.currentTarget;
  const origTxt = btn?.textContent || '✈ Test Signal Msg';
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
    const liveChatId = document.getElementById('notif-tg-chat')?.value.trim() || notifMgr.prefs.telegramChatId || '';
    const stRes = isDemoActive() ? demoEngine.lastResult : state.lastResult;
    const latest = stRes?.signals?.[stRes.signals.length - 1] || {
      id: `TEST_${Date.now()}`, strategyId: 'ORB_930_935', strategyTag: 'ORB',
      instrument: state.activeSymbol || 'NIFTY', direction: 'LONG', optionBias: 'CE',
      tier: 'STRONG', setup: 'ORB_BREAKOUT', timestamp: Date.now() - 300000,
      signalCloseTime: Date.now(), entryTime: Date.now() + 1000,
      entry: state.ltp || 25340, sl: (state.ltp || 25340) - 45,
      t1: (state.ltp || 25340) + 45, t2: (state.ltp || 25340) + 90, t3: (state.ltp || 25340) + 135,
      riskReward: '1:1 / 1:2 / 1:3', refStrike: Math.round((state.ltp || 25340) / 50) * 50,
      quality: { label: '6/6', volRatio: 1.6, volState: 'SURGE' }
    };
    const gk = buildSignalRealOptionGreeksPreview(latest);
    const sc = evaluateSignalScenario(latest);
    const msg = buildSignalNotificationMessages({ signal: latest, gk, scenario: sc, mode: state.workspaceMode });
    const out = await notifMgr.notify({
      eventId: `TEST_SIG_${Date.now()}`,
      type: 'STRONG_SIGNAL',
      title: msg.title,
      body: msg.body,
      telegramHtml: msg.telegramHtml,
      forceTelegram: true,
      chatIdOverride: liveChatId
    });
    if (out?.record?.channels?.includes('TELEGRAM')) {
      showToast({ type: 'STRONG_SIGNAL', title: 'Telegram Signal Card Sent!', body: 'Check your Telegram for the formatted Signal Notification.' });
    } else {
      const errDetail = out?.record?.telegramError || out?.reason || 'Ensure Worker v4.7.1 is deployed and TELEGRAM_BOT_TOKEN + Chat ID are configured.';
      alert(`Test Signal Telegram Failed: ${errDetail}`);
    }
  } catch (err) {
    alert(`Test Signal Error: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origTxt; }
  }
});

document.getElementById('btn-test-notif')?.addEventListener('click', async () => {
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  const liveChatId = document.getElementById('notif-tg-chat')?.value.trim() || notifMgr.prefs.telegramChatId || '';
  const out = await notifMgr.notify({
    eventId: `TEST_${Date.now()}`,
    type: 'NEW_SIGNAL',
    title: 'Supertrend Pro Test Alert',
    body: `Channels verified for ${state.activeSymbol} (${state.workspaceMode} mode).`,
    chatIdOverride: liveChatId
  });
  if (notifMgr.prefs.telegramEnabled && !out?.record?.channels?.includes('TELEGRAM')) {
    alert(`Telegram Alert Failed: ${out?.record?.telegramError || 'Check Worker URL, TELEGRAM_BOT_TOKEN secret & Chat ID.'}`);
  }
});

document.getElementById('inp-inst-search')?.addEventListener('input', (e) => renderInstrumentSearch(e.target.value));
document.getElementById('btn-save-appearance')?.addEventListener('click', () => {
  uiPrefs.theme = document.getElementById('cfg-theme').value;
  uiPrefs.density = document.getElementById('cfg-density').value;
  uiPrefs.chartGrid = document.getElementById('cfg-chart-grid').value === 'true';
  uiPrefs.animations = document.getElementById('cfg-animations').value === 'true';
  saveUIPrefs();
  applyUIPrefs();
  showToast({ type: 'NEW_SIGNAL', title: 'Appearance Applied', body: `Theme: ${uiPrefs.theme.toUpperCase()} · Density: ${uiPrefs.density}` });
});
document.getElementById('btn-export-prefs')?.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ uiPrefs, watchlist: state.watchlist, engines: state.engines, riskCfg: execEngine.riskCfg }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'st-pro-settings-non-secret.json'; a.click();
  URL.revokeObjectURL(url);
});
document.getElementById('btn-reset-layout')?.addEventListener('click', () => {
  uiPrefs.sidebarCollapsed = false;
  uiPrefs.theme = 'light';
  uiPrefs.density = 'compact';
  uiPrefs.animations = true;
  uiPrefs.chartGrid = true;
  uiPrefs.chartHeight = 440;
  saveUIPrefs();
  applyUIPrefs();
  syncSettingsInputs();
  renderAll();
});

// PWA Registration & Install
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  document.getElementById('btn-install')?.classList.remove('hidden');
});
document.getElementById('btn-install')?.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  deferredPrompt = null;
  document.getElementById('btn-install')?.classList.add('hidden');
});

// ---------- Master Render Router ----------
function renderCurrentPage() {
  renderTopbarStatuses();
  renderNotifBadge();
  syncMobileTradesBadge();
  renderLiveTicker();
  switch (state.activePage) {
    case 'dashboard': renderDashboard(); break;
    case 'scanner': renderScanner(); break;
    case 'options': if (!state.optionChainsBySymbol.has(state.optionChainSymbol)) fetchOptionChainForUI(false); else renderOptionChainPage({ centerOnSpot: true }); break;
    case 'signals': renderSignals(); if (!isDemoActive() && !state.optionChainsBySymbol.has(state.activeSymbol)) { getOrFetchOptionChain(state.activeSymbol, { forceRefresh: false }).then(() => { if (state.activePage === 'signals') renderSignals(); }).catch(() => {}); } break;
    case 'trades': renderOpenTrades(); break;
    case 'history': renderHistory(); break;
    case 'ledger': renderTradeLedger(); break;
    case 'analytics': renderAnalytics(); break;
    case 'backtest': renderBacktestPage(); break;
    case 'strategies': renderStrategyCentre(); break;
    case 'demo': renderDemoPage(); break;
    case 'paper': renderPaperPage(); break;
    case 'settings': syncSettingsInputs(); renderInstrumentSearch(document.getElementById('inp-inst-search')?.value || ''); break;
  }
}

function renderAll() {
  renderTopbarStatuses();
  renderNotifBadge();
  syncMobileTradesBadge();
  renderDashboard();
  if (state.activePage !== 'dashboard') renderCurrentPage();
}


// ---------- Sound Engine Quick Controls & Tune Testers ----------
function syncSoundIcon() {
  const btn = document.getElementById('btn-sound-toggle');
  if (!btn) return;
  const on = soundEngine.prefs.enabled && notifMgr.prefs.soundEnabled !== false;
  btn.title = on ? 'Sound Tunes: ON (Click to Mute)' : 'Sound Tunes: MUTED (Click to Unmute)';
  btn.style.opacity = on ? '1' : '0.5';
  btn.innerHTML = on
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
}

function toggleSoundMute() {
  const next = !soundEngine.prefs.enabled;
  soundEngine.savePrefs({ enabled: next });
  notifMgr.savePrefs({ soundEnabled: next });
  syncSoundIcon();
  syncSettingsInputs();
  if (next) soundEngine.playTune('SIGNAL', true);
  showToast({ type: 'NEW_SIGNAL', title: next ? 'Sound Tunes Enabled' : 'Sound Tunes Muted', body: next ? `Pack: ${soundEngine.prefs.pack}` : 'Visual alerts remain active.' });
}

document.getElementById('btn-sound-toggle')?.addEventListener('click', toggleSoundMute);
document.getElementById('notif-volume')?.addEventListener('input', (e) => {
  const pct = Number(e.target.value) || 75;
  const lbl = document.getElementById('notif-vol-lbl');
  if (lbl) lbl.textContent = `${pct}%`;
  soundEngine.savePrefs({ volume: pct / 100 });
});
document.getElementById('notif-sound-pack')?.addEventListener('change', (e) => {
  soundEngine.savePrefs({ pack: e.target.value });
  soundEngine.playTune('SIGNAL', true);
});
document.getElementById('btn-tune-signal')?.addEventListener('click', () => soundEngine.playTune('STRONG_SIGNAL', true));
document.getElementById('btn-tune-entry')?.addEventListener('click', () => soundEngine.playTune('ENTRY', true));
document.getElementById('btn-tune-target')?.addEventListener('click', () => soundEngine.playTune('TARGET', true));
document.getElementById('btn-tune-sl')?.addEventListener('click', () => soundEngine.playTune('SL_HIT', true));

// ---------- App PIN Lock & Fingerprint / Biometric Lock Controller ----------
let enteredPin = '';

function renderPinDots() {
  const box = document.getElementById('lock-pin-dots');
  if (!box) return;
  const len = securityLock.config.pinLength || 4;
  let html = '';
  for (let i = 0; i < len; i++) {
    html += `<span class="lock-dot ${i < enteredPin.length ? 'filled' : ''}"></span>`;
  }
  box.innerHTML = html;
}

function renderLockOverlay(locked) {
  const ov = document.getElementById('app-lock-overlay');
  if (!ov) return;
  ov.classList.toggle('hidden', !locked);
  if (locked) {
    enteredPin = '';
    const errEl = document.getElementById('lock-error-msg');
    if (errEl) errEl.textContent = '';
    renderPinDots();
    const bioBtn = document.getElementById('btn-lock-unlock-bio');
    if (bioBtn) bioBtn.classList.toggle('hidden', !securityLock.config.biometricEnabled);
    // Auto-trigger biometric prompt once when overlay opens if registered
    if (securityLock.config.biometricEnabled) {
      setTimeout(() => {
        if (securityLock.isLocked) triggerBiometricUnlock(true);
      }, 250);
    }
  }
  syncSecurityUI();
}

async function triggerBiometricUnlock(silentFail = false) {
  const res = await securityLock.authenticateBiometric();
  if (!res.ok && !silentFail) {
    const errEl = document.getElementById('lock-error-msg');
    if (errEl) errEl.textContent = res.reason;
  }
}

async function submitEnteredPin() {
  const res = await securityLock.verifyPin(enteredPin);
  if (!res.ok) {
    const errEl = document.getElementById('lock-error-msg');
    if (errEl) errEl.textContent = res.reason;
    const card = document.getElementById('app-lock-card');
    if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
    soundEngine.playTune('ERROR');
    enteredPin = '';
    renderPinDots();
  } else {
    soundEngine.playTune('ENTRY');
    enteredPin = '';
  }
}

document.querySelectorAll('[data-pin-key]').forEach((b) => {
  b.addEventListener('click', () => {
    if (!securityLock.isLocked) return;
    const maxLen = securityLock.config.pinLength || 4;
    if (enteredPin.length < maxLen) {
      enteredPin += b.dataset.pinKey;
      renderPinDots();
      if (enteredPin.length === maxLen) submitEnteredPin();
    }
  });
});
document.getElementById('btn-lock-clear')?.addEventListener('click', () => { enteredPin = ''; renderPinDots(); });
document.getElementById('btn-lock-bksp')?.addEventListener('click', () => { enteredPin = enteredPin.slice(0, -1); renderPinDots(); });
document.getElementById('btn-lock-unlock-bio')?.addEventListener('click', () => triggerBiometricUnlock(false));
document.getElementById('btn-lock-forgot')?.addEventListener('click', () => {
  const ok = confirm('RESET APP LOCK?\n\nThis disables your PIN and Fingerprint lock without deleting your trade history.');
  if (ok) {
    securityLock.forceResetLock();
    showToast({ type: 'NEW_SIGNAL', title: 'App Lock Reset', body: 'PIN and Fingerprint lock have been cleared.' });
  }
});

// Keyboard PIN entry while locked
window.addEventListener('keydown', (e) => {
  if (!securityLock.isLocked) return;
  if (e.key >= '0' && e.key <= '9') {
    const maxLen = securityLock.config.pinLength || 4;
    if (enteredPin.length < maxLen) {
      enteredPin += e.key;
      renderPinDots();
      if (enteredPin.length === maxLen) submitEnteredPin();
    }
  } else if (e.key === 'Backspace') {
    enteredPin = enteredPin.slice(0, -1);
    renderPinDots();
  }
});

async function syncSecurityUI() {
  const c = securityLock.config;
  const lockBtn = document.getElementById('btn-lock-now');
  if (lockBtn) lockBtn.classList.toggle('hidden', !c.enabled);

  const stBadge = document.getElementById('sec-lock-status-badge');
  if (stBadge) {
    stBadge.textContent = c.enabled ? `ACTIVE (${c.pinLength}-DIGIT PIN)` : 'DISABLED';
    stBadge.className = `badge ${c.enabled ? 'b-bull' : 'b-neutral'}`;
  }

  const bioBadge = document.getElementById('sec-bio-status');
  const bioHint = document.getElementById('sec-bio-hint');
  await securityLock.checkBiometricSupport();
  if (bioBadge) {
    bioBadge.textContent = c.biometricEnabled ? 'FINGERPRINT ACTIVE' : 'NOT REGISTERED';
    bioBadge.className = `badge ${c.biometricEnabled ? 'b-bull' : 'b-neutral'}`;
  }
  if (bioHint) {
    bioHint.textContent = securityLock.biometricSupported
      ? (c.biometricEnabled ? 'Device Fingerprint / Biometric sensor is linked and ready for instant unlock.' : 'Built-in Fingerprint / Biometric sensor detected! Set a PIN first, then tap Register.')
      : 'Requires HTTPS (GitHub Pages) + a device with Fingerprint / FaceID / Windows Hello.';
  }

  const autoSel = document.getElementById('sec-autolock-min');
  if (autoSel) autoSel.value = String(c.autoLockMinutes ?? 5);
  const bgChk = document.getElementById('sec-lock-bg');
  if (bgChk) bgChk.checked = Boolean(c.lockOnBackground);
}

document.getElementById('btn-lock-now')?.addEventListener('click', () => securityLock.lockNow());
document.getElementById('btn-sec-lock-test')?.addEventListener('click', () => {
  if (!securityLock.lockNow()) alert('Enable a 4–6 digit PIN first.');
});
document.getElementById('btn-sec-save-pin')?.addEventListener('click', async () => {
  const p1 = document.getElementById('sec-pin-new')?.value.trim() || '';
  const p2 = document.getElementById('sec-pin-confirm')?.value.trim() || '';
  if (p1 !== p2) { alert('PINs do not match.'); return; }
  const res = await securityLock.setupPin(p1);
  if (!res.ok) { alert(res.reason); return; }
  document.getElementById('sec-pin-new').value = '';
  document.getElementById('sec-pin-confirm').value = '';
  syncSecurityUI();
  soundEngine.playTune('ENTRY', true);
  showToast({ type: 'ENTRY', title: 'App PIN Lock Enabled', body: `${p1.length}-digit PIN saved securely (SHA-256).` });
});
document.getElementById('btn-sec-disable-lock')?.addEventListener('click', async () => {
  if (!securityLock.config.enabled) { alert('App Lock is already disabled.'); return; }
  const cur = prompt('Enter your current PIN to disable App Lock:');
  if (cur === null) return;
  const res = await securityLock.disableLock(cur);
  if (!res.ok) { alert(res.reason); return; }
  syncSecurityUI();
  showToast({ type: 'NEW_SIGNAL', title: 'App Lock Disabled', body: 'PIN and Fingerprint protection removed.' });
});
document.getElementById('btn-sec-reg-bio')?.addEventListener('click', async () => {
  const res = await securityLock.registerBiometric();
  if (!res.ok) { alert(res.reason); return; }
  syncSecurityUI();
  soundEngine.playTune('TARGET', true);
  showToast({ type: 'ENTRY', title: 'Fingerprint Lock Registered', body: 'You can now unlock Supertrend Pro with your fingerprint/biometric sensor.' });
});
document.getElementById('btn-sec-rm-bio')?.addEventListener('click', () => {
  securityLock.disableBiometric();
  syncSecurityUI();
  showToast({ type: 'NEW_SIGNAL', title: 'Fingerprint Removed', body: 'PIN lock remains active if enabled.' });
});
document.getElementById('btn-sec-save-policy')?.addEventListener('click', () => {
  securityLock.setPolicy({
    autoLockMinutes: Number(document.getElementById('sec-autolock-min')?.value) || 0,
    lockOnBackground: Boolean(document.getElementById('sec-lock-bg')?.checked)
  });
  showToast({ type: 'NEW_SIGNAL', title: 'Security Policy Saved', body: `Auto-lock: ${securityLock.config.autoLockMinutes || 'Off'} min` });
});


// Mobile Expand/Collapse Secondary KPIs toggle
document.getElementById('btn-toggle-more-kpis')?.addEventListener('click', (e) => {
  state.showAllMobileKpis = !state.showAllMobileKpis;
  e.target.textContent = state.showAllMobileKpis ? 'Hide Extra KPIs ▴' : 'Show More KPIs ▾';
  document.getElementById('dash-kpi-strip')?.classList.toggle('show-all-kpis', state.showAllMobileKpis);
});

// Trigger 24x7 Cloud Background Engine Immediately (verify closed-app trading & notifications right now!)
document.getElementById('btn-cloud-run-now')?.addEventListener('click', async () => {
  if (!state.workerUrl) { alert('Configure Cloudflare Worker URL first in Settings -> 4. Cloudflare Worker.'); return; }
  const btn = document.getElementById('btn-cloud-run-now');
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Running Cloud Engine...';
  try {
    await syncCloudAutomationConfig(true);
    const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/cloud/run-now`, { method: 'POST', headers });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
    state.cloudStatus = d.report;
    renderCloudStatusText();
    await reconcileFromCloudOnResume();
    soundEngine.playTune('ENTRY', true);
    showToast({
      type: 'ENTRY',
      title: 'Cloud 24×7 Run Completed',
      body: `Evaluated ${(d.report?.evaluatedSymbols || []).join(', ') || '0'} · Monitored ${d.report?.monitoredOpenTrades ?? 0} open trades.`
    });
  } catch (err) {
    alert(`Cloud Engine Run Failed: ${err.message}`);
  } finally {
    btn.disabled = false; btn.textContent = 'Run Cloud Engine Now';
  }
});

// Initial Boot — immediately hydrate all live index prices + active chart & Clean Levels
if (securityLock.shouldLockOnBoot()) securityLock.lockNow();
Promise.all([tradeManager.restoreAndReconcile(), liveTradeManager.restoreAndReconcile()]).then(async () => {
  // Heal any trade left stuck in REVERSAL_PENDING from an interrupted session + reconcile Paper positions
  [tradeManager, liveTradeManager, demoEngine.tradeManager].forEach((tmInst) => {
    let healed = false;
    tmInst.trades.forEach((t) => {
      if (t.status === 'REVERSAL_PENDING' && t.remainingQuantity > 0) {
        t.status = 'OPEN';
        t.pendingOppositeSignal = null;
        healed = true;
      }
    });
    if (healed) tmInst.saveLocalSync();
  });
  execEngine.paperAdapter.positions.clear();
  tradeManager.getOpenTrades().forEach((t) => {
    execEngine.paperAdapter.positions.set(t.instrument, (execEngine.paperAdapter.positions.get(t.instrument) || 0) + t.remainingQuantity);
  });
  const bootMkt = getIndianMarketStatus();
  splashCtrl.setProgress(52, bootMkt.isHoliday ? `Holiday (${bootMkt.holidayName}) · Auto-Fetch Paused` : (bootMkt.isOpen ? 'NSE/BSE Live · Restoring Vaults…' : `Market Closed · Next Open ${bootMkt.nextOpen}`));
  syncSettingsInputs();
  renderAll();
  if (state.workerUrl) {
    // Await Worker + Upstox connection state BEFORE first fetch so boot never falls back to Delayed Yahoo!
    await Promise.race([
      verifyWorkerHealth(true).then(() => { syncCloudAutomationConfig(true); fetchCloudStatus(); }),
      new Promise((r) => setTimeout(r, 4500))
    ]);
  }
  refreshWakeLock();
  splashCtrl.setProgress(80, bootMkt.isOpen ? 'Streaming Live Upstox Watchlist & Chart…' : 'Loading Last Session Snapshot…');
  await runLiveQuoteTick({ manual: true });
  fetchInstrumentData(state.activeSymbol, true, false).then(() => { renderAll(); syncMainChart(true); }).catch(() => {});
  configurePolling();
  if (state.conn.upstox.state === 'connected') refreshGlobalBrief(false).catch(() => {});
  splashCtrl.setProgress(100, 'Workstation Ready');
  setTimeout(() => splashCtrl.hide(), 520);
}).catch((bootErr) => {
  console.error('[ST Pro Boot Error]', bootErr);
  splashCtrl.setProgress(100, `Boot Warning: ${bootErr?.message || 'Recovered'}`);
  try { renderAll(); } catch (_) {}
  setTimeout(() => splashCtrl.hide(), 800);
});
