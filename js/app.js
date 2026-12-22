// js/app.js — Institutional Workstation Controller (v2.0.0)
// Integrates all preserved engines (Supertrend Pro V2, Clean Levels v6.10, Quantity/Risk,
// Central Trade Manager, Unified Execution Engine + 15-Step Reversal, Notifications, Worker)
// with the redesigned 10-page desktop-first + Android responsive trading workstation.

import { NotificationManager } from './notifications.js';
import { DEFAULT_STRATEGY_CONFIG, evaluateSupertrendStrategy } from './strategy-supertrend.js';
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
import { calculateTradeQuantity } from './quantity-risk.js';
import {
  INSTRUMENT_MASTER,
  MARKET_OVERVIEW_SYMBOLS,
  getInstrumentBySymbol,
  searchInstruments,
  fetchWorkerOHLC,
  fetchAngelOHLC,
  parseTradingViewCSV,
  resampleToHTF,
  resampleToDaily
} from './market-data.js';
import { WorkstationChart } from './chart-engine.js';
import { computeAnalytics, renderEquityCanvas, renderDailyPnLCanvas, buildTradesCSV } from './analytics-engine.js';
import { DemoTradingEngine, DEMO_SCENARIOS } from './demo-engine.js';

const PREFS_KEY = 'st_pro_ui_prefs_v2';
const STRAT_CFG_KEY = 'st_pro_strategy_cfg_v2';

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}

const uiPrefs = {
  sidebarCollapsed: false,
  density: 'compact',
  chartGrid: true,
  dataAdapter: 'YAHOO_WORKER',
  pollSeconds: 0,
  enforceStaticIpGate: true,
  ...loadJSON(PREFS_KEY, {})
};

let strategyCfgOverrides = loadJSON(STRAT_CFG_KEY, {});

const state = {
  activePage: 'dashboard',
  workspaceMode: 'PAPER', // 'DEMO' | 'PAPER' | 'LIVE' (LIVE only when execEngine.executionMode === 'LIVE')
  workerUrl: localStorage.getItem('st_worker_url') || '',
  workerApiKey: localStorage.getItem('st_worker_api_key') || '',
  watchlist: loadJSON('st_watchlist', ['NIFTY', 'BANKNIFTY', 'HDFCBANK', 'RELIANCE']),
  activeSymbol: 'NIFTY',
  activeTimeframe: '5m',
  engines: loadJSON('st_engines', { supertrend: true, cleanLevelsIntraday: true, cleanLevelsSwing: true }),

  // Real market-data caches (never fabricated outside Demo Mode)
  marketQuotes: new Map(), // symbol -> { ltp, change, changePct, volume, updatedAt, source }
  scannerRows: new Map(),  // symbol -> evaluated snapshot
  barsBySymbol: new Map(), // symbol -> { bars5m, bars15m, bars60m, bars1d, fetchedAt, source }

  lastResult: null,
  cleanLevels: null,
  playbook: null,
  swings: [],
  dailyATR: null,
  ohlcDate: null,
  ltp: null,
  dataSource: 'AWAITING DATA',
  lastEvalTime: null,

  rejectedSignalIds: new Set(),
  signalView: 'table',
  scanFilter: 'ALL',
  scanSort: { key: 'symbol', asc: true },

  // Verified connection statuses (NEVER green until verified by real endpoint)
  conn: {
    worker: { state: 'disconnected', detail: 'Not checked', health: null },
    angel: { state: 'disconnected', detail: 'Not verified' },
    sahi: { state: 'disconnected', detail: 'Not verified', staticIpVerified: false, gatewayConfigured: false }
  }
};

// ---------- Core Engines ----------
function showToast(rec) {
  const bar = document.getElementById('toast-bar');
  if (!bar) return;
  const cls = rec.type === 'SL_HIT' || rec.type === 'REJECTED_ORDER' || rec.type === 'DAILY_LOSS_LIMIT'
    ? 't-bear' : (rec.type === 'T1' || rec.type === 'T2' || rec.type === 'T3' || rec.type === 'ENTRY' ? 't-bull' : 't-warn');
  const el = document.createElement('div');
  el.className = `toast ${cls}`;
  el.innerHTML = `<strong>${escapeHtml(rec.title)}</strong><div style="opacity:0.86;margin-top:2px;">${escapeHtml(rec.body)}</div>`;
  bar.prepend(el);
  setTimeout(() => el.remove(), 4800);
}

const notifMgr = new NotificationManager({
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  onInApp: (rec) => {
    showToast(rec);
    renderNotifBadge();
  }
});

const tradeManager = new CentralTradeManager({
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey
});

const execEngine = new UnifiedExecutionEngine(tradeManager, {
  workerUrl: state.workerUrl,
  apiSecret: state.workerApiKey,
  brokerName: 'SAHI',
  requireStaticIpForLive: uiPrefs.enforceStaticIpGate,
  onNotify: (payload) => notifMgr.notify(payload)
});
execEngine.restoreConfig();

const demoEngine = new DemoTradingEngine();

// Main Chart instance
const mainChart = new WorkstationChart(
  document.getElementById('main-chart-canvas'),
  document.getElementById('chart-legend')
);
mainChart.setOverlay('grid', uiPrefs.chartGrid !== false);

// Active context helpers (cleanly separates Demo sandbox from Paper/Live)
function isDemoActive() { return state.workspaceMode === 'DEMO'; }
function activeTM() { return isDemoActive() ? demoEngine.tradeManager : tradeManager; }
function activeExec() { return isDemoActive() ? demoEngine.execEngine : execEngine; }

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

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
  const yy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd}-${mm}-${yy} ${hh}:${mi}`;
}

function fmtISTTime(ts) {
  if (!Number.isFinite(ts)) return '--';
  const d = new Date(ts + 19800000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

function saveUIPrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(uiPrefs)); } catch (_) {}
}

function applyUIPrefs() {
  document.body.classList.toggle('sidebar-collapsed', Boolean(uiPrefs.sidebarCollapsed));
  document.body.classList.toggle('density-comfortable', uiPrefs.density === 'comfortable');
  mainChart.setOverlay('grid', uiPrefs.chartGrid !== false);
}
applyUIPrefs();

// ---------- IST Clock & Real Indian Market Session Status ----------
function updateMarketClock() {
  const now = new Date();
  const ist = new Date(now.getTime() + 19800000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mi = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  const clockEl = document.getElementById('hdr-ist-clock');
  if (clockEl) clockEl.textContent = `${hh}:${mi}:${ss} IST`;

  const dow = ist.getUTCDay(); // 0=Sun, 6=Sat
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const mEl = document.getElementById('hdr-market-status');
  if (!mEl) return;

  if (dow === 0 || dow === 6) {
    mEl.textContent = 'NSE CLOSED (WKND)';
    mEl.className = 'badge b-neutral';
  } else if (mins >= 540 && mins < 555) {
    mEl.textContent = 'PRE-OPEN';
    mEl.className = 'badge b-warn';
  } else if (mins >= 555 && mins <= 930) {
    mEl.textContent = 'NSE LIVE';
    mEl.className = 'badge b-bull';
  } else if (mins > 930 && mins <= 960) {
    mEl.textContent = 'POST-CLOSE';
    mEl.className = 'badge b-neutral';
  } else {
    mEl.textContent = 'NSE CLOSED';
    mEl.className = 'badge b-neutral';
  }
}
updateMarketClock();
setInterval(updateMarketClock, 1000);

// ---------- Navigation & Modals ----------
const PAGES = ['dashboard', 'scanner', 'signals', 'trades', 'history', 'analytics', 'strategies', 'demo', 'paper', 'settings'];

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

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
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

// Keyboard shortcuts (Desktop workstation)
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'Escape') {
    closeModal('modal-generic');
    closeModal('modal-emergency');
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

// ---------- Connection Status Verification (Zero Fake Green Indicators) ----------
const CONN_LABELS = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  connecting: 'Connecting',
  auth_expired: 'Auth Expired',
  data_delayed: 'Data Delayed',
  error: 'Error'
};

function renderTopbarStatuses() {
  const setPill = (id, name, stObj) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = `status-pill st-${stObj.state}` + (id === 'pill-worker' ? ' hide-md' : '');
    el.title = `${name}: ${stObj.detail}`;
    el.innerHTML = `<span class="status-dot"></span><span>${name}: ${CONN_LABELS[stObj.state] || stObj.state}</span>`;
  };
  setPill('pill-angel', 'Angel One', state.conn.angel);
  setPill('pill-sahi', 'Sahi', state.conn.sahi);
  setPill('pill-worker', 'Worker', state.conn.worker);

  const modeBadge = document.getElementById('hdr-mode-badge');
  const mode = state.workspaceMode;
  modeBadge.textContent = mode;
  modeBadge.className = `badge ${mode === 'LIVE' ? 'b-live' : mode === 'DEMO' ? 'b-demo' : 'b-accent'}`;

  const autoBadge = document.getElementById('hdr-auto-badge');
  const paused = activeExec().automationPaused;
  autoBadge.textContent = paused ? 'AUTO PAUSED' : 'AUTO ON';
  autoBadge.className = `badge ${paused ? 'b-warn' : 'b-bull'}`;

  // Global Demo / Live prominent safety banner
  const banner = document.getElementById('global-mode-banner');
  if (mode === 'DEMO') {
    banner.className = 'mode-banner mode-banner-demo';
    banner.innerHTML = `<span><strong>DEMO SIMULATION MODE ACTIVE</strong> — Isolated sandbox data (${demoEngine.symbol}). Zero orders or calls reach Angel One, Sahi, or D1.</span>
      <button class="btn btn-sm btn-ghost" id="btn-banner-exit-demo">Return to Paper Mode</button>`;
    document.getElementById('btn-banner-exit-demo').onclick = () => switchWorkspaceMode('PAPER');
  } else if (mode === 'LIVE') {
    banner.className = 'mode-banner mode-banner-live';
    banner.innerHTML = `<span><strong>LIVE BROKER MODE ACTIVE (SAHI)</strong> — Real-money execution enabled via Worker + Verified Static-IP Gateway.</span>
      <button class="btn btn-sm btn-bear" id="btn-banner-kill-live">Disable Live Immediately</button>`;
    document.getElementById('btn-banner-kill-live').onclick = () => { execEngine.disableLiveMode(); switchWorkspaceMode('PAPER'); };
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
    state.conn.angel = { state: 'disconnected', detail: 'Requires Worker URL' };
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

    if (!d.angelConfigured) {
      state.conn.angel = { state: 'disconnected', detail: 'Angel One secrets not configured in Worker' };
    } else {
      await verifyAngelStatus();
    }
    if (!d.sahiConfigured) {
      state.conn.sahi = { state: 'disconnected', detail: 'SAHI_ACCESS_TOKEN not configured in Worker', staticIpVerified: Boolean(d.sahiStaticIpVerified), gatewayConfigured: Boolean(d.sahiStaticIpGatewayConfigured) };
    } else {
      await verifySahiStatus();
    }
    renderTopbarStatuses();
    if (!silent) showToast({ type: 'NEW_SIGNAL', title: 'Worker Verified', body: `D1: ${d.d1Bound} | Angel: ${d.angelConfigured} | Sahi Static IP: ${d.sahiStaticIpVerified}` });
    return d;
  } catch (err) {
    state.conn.worker = { state: 'error', detail: err.message, health: null };
    renderTopbarStatuses();
    if (!silent) showToast({ type: 'BROKER_FAILURE', title: 'Worker Unreachable', body: err.message });
    return null;
  }
}

async function verifyAngelStatus() {
  if (!state.workerUrl) return null;
  state.conn.angel = { state: 'connecting', detail: 'Verifying Angel One SmartAPI...' };
  renderTopbarStatuses();
  try {
    const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
    const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/angel/status`, { headers, cache: 'no-store' });
    const d = await res.json();
    const mapped = String(d.state || 'ERROR').toLowerCase();
    state.conn.angel = { state: mapped, detail: d.error || (d.clientName ? `Connected (${d.clientName})` : 'Connected') };
    renderTopbarStatuses();
    return d;
  } catch (err) {
    state.conn.angel = { state: 'error', detail: err.message };
    renderTopbarStatuses();
    return null;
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
    renderTopbarStatuses();
    return res;
  } catch (err) {
    state.conn.sahi = { ...state.conn.sahi, state: 'error', detail: err.message };
    renderTopbarStatuses();
    return null;
  }
}

document.getElementById('pill-angel')?.addEventListener('click', () => { navigateTo('settings'); selectSettingsSection('angel'); });
document.getElementById('pill-sahi')?.addEventListener('click', () => { navigateTo('settings'); selectSettingsSection('sahi'); });
document.getElementById('pill-worker')?.addEventListener('click', () => { navigateTo('settings'); selectSettingsSection('worker'); });

// ---------- Mode Switching ----------
function switchWorkspaceMode(targetMode) {
  if (targetMode === 'DEMO') {
    state.workspaceMode = 'DEMO';
    state.activeSymbol = demoEngine.symbol;
    renderAll();
    return true;
  }
  if (targetMode === 'PAPER') {
    demoEngine.pause();
    execEngine.disableLiveMode();
    state.workspaceMode = 'PAPER';
    renderAll();
    return true;
  }
  if (targetMode === 'LIVE') {
    if (!state.workerUrl) {
      alert('Configure and verify your Cloudflare Worker URL first.');
      return false;
    }
    const ok = confirm(
      'LIVE TRADING ACTIVATION WARNING:

' +
      'Real orders will be submitted to Sahi via your Cloudflare Worker & registered Static-IP Execution Gateway.
' +
      'Confirm you have verified broker authentication, risk limits, and static IP registration.'
    );
    if (!ok) return false;
    const res = execEngine.enableLiveMode(true, {
      requireStaticIp: uiPrefs.enforceStaticIpGate,
      sahiStaticIpVerified: state.conn.sahi.staticIpVerified
    });
    if (!res.ok) {
      alert(`Live Mode Blocked:
${res.reason}`);
      return false;
    }
    demoEngine.pause();
    state.workspaceMode = 'LIVE';
    renderAll();
    return true;
  }
  return false;
}

// ---------- Market Data Evaluation ----------
function getActiveStrategyConfig() {
  return { ...DEFAULT_STRATEGY_CONFIG, ...strategyCfgOverrides };
}

function runUnifiedEvaluation(inst, ltfBars, htfBars, dailyBars, ltp, sourceLabel = state.dataSource) {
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

  const stRes = evaluateSupertrendStrategy(inst, ltfBars, htfBars, getActiveStrategyConfig());
  if (cleanLevels) {
    stRes.signals.forEach((s) => { s.levelConfluence = evaluateLevelConfluence(s, cleanLevels.levels, dailyATR); });
  }

  // Update scanner snapshot for this symbol
  const prevC = dailyBars?.[dailyBars.length - 2]?.close ?? ltfBars[0]?.open ?? cmp;
  const chg = (Number.isFinite(cmp) && Number.isFinite(prevC)) ? Number((cmp - prevC).toFixed(2)) : null;
  const chgPct = (Number.isFinite(chg) && prevC > 0) ? Number(((chg / prevC) * 100).toFixed(2)) : null;
  const lastVol = ltfBars[ltfBars.length - 1]?.volume ?? 0;

  state.marketQuotes.set(inst.symbol, {
    ltp: cmp, change: chg, changePct: chgPct, volume: lastVol, updatedAt: Date.now(), source: sourceLabel
  });
  state.scannerRows.set(inst.symbol, {
    symbol: inst.symbol,
    ltp: cmp,
    changePct: chgPct,
    volume: lastVol,
    latest: stRes.latest,
    signals: stRes.signals,
    cleanLevels,
    playbook,
    swings,
    updatedAt: Date.now(),
    source: sourceLabel
  });

  if (inst.symbol === state.activeSymbol) {
    state.ltp = cmp;
    state.ohlcDate = ohlcDate;
    state.dailyATR = dailyATR;
    state.cleanLevels = cleanLevels;
    state.playbook = playbook;
    state.swings = swings;
    state.lastResult = stRes;
    state.dataSource = sourceLabel;
    state.lastEvalTime = Date.now();
  }
  return { stRes, cleanLevels, playbook, swings };
}

async function fetchInstrumentData(symbol, silent = false) {
  if (isDemoActive()) {
    demoEngine.loadScenario(demoEngine.scenarioId, symbol, false);
    renderAll();
    return;
  }
  if (!state.workerUrl) {
    if (!silent) alert('Configure your Cloudflare Worker URL in Settings (or import a TradingView CSV / switch to Demo Mode).');
    return;
  }
  const inst = getInstrumentBySymbol(symbol);
  if (!inst || (!inst.yahoo && !inst.angelToken)) {
    if (!silent) alert(`${symbol} requires broker option/futures feed or CSV import.`);
    return;
  }

  let ltf, htf, daily;
  if (uiPrefs.dataAdapter === 'ANGEL_WORKER' && state.conn.angel.state === 'connected' && inst.angelToken) {
    try {
      ltf = await fetchAngelOHLC(state.workerUrl, inst, 'FIVE_MINUTE', state.workerApiKey);
      htf = { bars: resampleToHTF(ltf.bars, 60) };
      daily = { bars: resampleToDaily(ltf.bars) };
    } catch (_) {
      ltf = null;
    }
  }
  if (!ltf) {
    if (!inst.yahoo) throw new Error(`No Yahoo symbol mapping for ${symbol}`);
    [ltf, htf, daily] = await Promise.all([
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '5m', '5d'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '60m', '1mo'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '1d', '3mo')
    ]);
    if (state.conn.angel.state === 'disconnected') {
      state.conn.angel = { state: 'data_delayed', detail: 'Using delayed Yahoo feed via Worker' };
      renderTopbarStatuses();
    }
  }

  state.barsBySymbol.set(symbol, {
    bars5m: ltf.bars,
    bars15m: resampleToHTF(ltf.bars, 15),
    bars60m: htf.bars,
    bars1d: daily.bars,
    fetchedAt: Date.now(),
    source: ltf.source
  });

  runUnifiedEvaluation(inst, ltf.bars, htf.bars, daily.bars, ltf.ltp, ltf.source);

  // Also tick any open trades on this symbol
  if (Number.isFinite(ltf.ltp)) {
    for (const t of tradeManager.getOpenTrades()) {
      if (t.instrument === symbol) execEngine.evaluatePriceTick(t.tradeId, ltf.ltp);
    }
  }
}

// ---------- Chart Data Helper ----------
function syncMainChart(resetView = false) {
  let sym = state.activeSymbol;
  let bars = [];
  let series = null;
  let cleanLevels = [];
  let signals = [];
  let trades = activeTM().trades;

  if (isDemoActive()) {
    sym = demoEngine.symbol;
    const vis = demoEngine.getVisibleBars();
    bars = state.activeTimeframe === '5m' ? vis
      : state.activeTimeframe === '15m' ? resampleToHTF(vis, 15)
      : state.activeTimeframe === '60m' ? resampleToHTF(vis, 60)
      : resampleToDaily(vis);
    series = state.activeTimeframe === '5m' ? demoEngine.lastResult?.series : null;
    cleanLevels = demoEngine.cleanLevels?.levels || [];
    signals = state.activeTimeframe === '5m' ? (demoEngine.lastResult?.signals || []) : [];
  } else {
    const cache = state.barsBySymbol.get(sym);
    if (cache) {
      bars = state.activeTimeframe === '5m' ? cache.bars5m
        : state.activeTimeframe === '15m' ? cache.bars15m
        : state.activeTimeframe === '60m' ? cache.bars60m
        : cache.bars1d;
    }
    series = state.activeTimeframe === '5m' ? state.lastResult?.series : null;
    cleanLevels = state.cleanLevels?.levels || [];
    signals = state.activeTimeframe === '5m' ? (state.lastResult?.signals || []) : [];
  }

  const inst = getInstrumentBySymbol(sym);
  mainChart.setData({
    symbol: sym,
    timeframe: state.activeTimeframe,
    bars,
    series,
    cleanLevels,
    signals,
    trades,
    precision: inst?.precision ?? 2,
    resetView
  });
}

// ---------- PAGE 1: DASHBOARD ----------
function renderDashboard() {
  const tm = activeTM();
  const ex = activeExec();
  const openTrades = tm.getOpenTrades();
  const closedTrades = tm.getClosedTrades();

  const todayIST = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const todayClosed = closedTrades.filter((t) => new Date((t.timestamps?.closedAt || 0) + 19800000).toISOString().slice(0, 10) === todayIST);
  const realisedToday = todayClosed.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);
  const unrealised = openTrades.reduce((s, t) => {
    const q = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry);
    return s + tm.calcUnrealizedPnL(t, q);
  }, 0);
  const todayNet = realisedToday + unrealised;
  const winsToday = todayClosed.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) > 0).length;
  const lossesToday = todayClosed.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) < 0).length;
  const dailyLossUsed = Math.max(0, -Math.min(0, todayNet));
  const maxDailyLoss = ex.riskCfg.maxDailyLoss || 6000;
  const remRiskBudget = Math.max(0, maxDailyLoss - dailyLossUsed);

  document.getElementById('dash-feed-meta').textContent =
    `Mode: ${state.workspaceMode} · Feed: ${isDemoActive() ? 'DEMO SIMULATION' : state.dataSource} · Store: ${tm.persistenceSource}` +
    (state.lastEvalTime ? ` · Updated ${fmtISTTime(state.lastEvalTime)} IST` : '');

  // 10 Real KPI Cards
  const kpis = [
    { lbl: 'Available Capital', val: fmtINR(ex.riskCfg.availableCapital), sub: `Margin ${fmtINR(ex.riskCfg.availableMargin)}` },
    { lbl: "Today's Net P&L", val: fmtINR(todayNet, true), cls: todayNet >= 0 ? 'bull' : 'bear', sub: `After charges` },
    { lbl: 'Realised P&L', val: fmtINR(realisedToday, true), cls: realisedToday >= 0 ? 'bull' : 'bear', sub: `${todayClosed.length} closed today` },
    { lbl: 'Unrealised P&L', val: fmtINR(unrealised, true), cls: unrealised >= 0 ? 'bull' : 'bear', sub: `${openTrades.length} open now` },
    { lbl: 'Total Trades Today', val: `${ex.dailyStats.tradesToday} / ${ex.riskCfg.maxDailyTrades}`, sub: `Limit: ${ex.riskCfg.maxDailyTrades}/day` },
    { lbl: 'Winning Trades', val: String(winsToday), cls: 'bull', sub: 'Closed profitable today' },
    { lbl: 'Losing Trades', val: String(lossesToday), cls: lossesToday > 0 ? 'bear' : '', sub: 'Closed loss today' },
    { lbl: 'Active Positions', val: `${openTrades.length} / ${ex.riskCfg.maxOpenPositions}`, sub: `Qty Mode: ${ex.riskCfg.quantityMode}` },
    { lbl: 'Daily Risk Used', val: fmtINR(dailyLossUsed), cls: dailyLossUsed > 0 ? 'warn' : '', sub: `Limit ${fmtINR(maxDailyLoss)}` },
    { lbl: 'Remaining Risk Budget', val: fmtINR(remRiskBudget), cls: remRiskBudget < maxDailyLoss * 0.25 ? 'bear' : 'bull', sub: `${((remRiskBudget / Math.max(1, maxDailyLoss)) * 100).toFixed(0)}% left` }
  ];

  document.getElementById('dash-kpi-strip').innerHTML = kpis.map((k) => `
    <div class="kpi-card">
      <div class="kpi-lbl">${k.lbl}</div>
      <div class="kpi-val num ${k.cls || ''}">${k.val}</div>
      <div class="kpi-sub">${k.sub}</div>
    </div>`).join('');

  // Market Overview Strip (NIFTY 50, BANKNIFTY, FINNIFTY, India VIX, SENSEX)
  document.getElementById('dash-market-overview').innerHTML = MARKET_OVERVIEW_SYMBOLS.map((sym) => {
    const inst = getInstrumentBySymbol(sym);
    const q = isDemoActive() && sym === demoEngine.symbol
      ? { ltp: demoEngine.getCurrentLTP(), change: null, changePct: null, updatedAt: Date.now() }
      : state.marketQuotes.get(sym);
    const scan = state.scannerRows.get(sym);
    const dir = scan?.latest?.supertrendDir || (q?.change > 0 ? 'BULLISH' : q?.change < 0 ? 'BEARISH' : 'AWAITING');
    const col = (q?.change ?? 0) >= 0 ? 'bull' : 'bear';
    return `
      <div class="mkt-tile ${sym === state.activeSymbol ? 'active' : ''}" data-mkt-sym="${sym}">
        <div class="row">
          <strong style="font-size:12px;">${inst?.name || sym}</strong>
          <span class="badge ${dir === 'BULLISH' ? 'b-bull' : dir === 'BEARISH' ? 'b-bear' : 'b-neutral'}" style="font-size:9.5px;">${dir}</span>
        </div>
        <div class="num" style="font-size:15px;font-weight:800;margin-top:3px;">${Number.isFinite(q?.ltp) ? q.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '--'}</div>
        <div class="row" style="font-size:10.5px;margin-top:2px;">
          <span class="num ${q?.change != null ? col : 'muted'}">${q?.change != null ? `${q.change >= 0 ? '+' : ''}${q.change} (${q.changePct >= 0 ? '+' : ''}${q.changePct}%)` : 'Awaiting Data'}</span>
          <span class="num muted">${q?.updatedAt ? fmtISTTime(q.updatedAt) : '--'}</span>
        </div>
      </div>`;
  }).join('');

  document.querySelectorAll('[data-mkt-sym]').forEach((el) => {
    el.addEventListener('click', () => {
      state.activeSymbol = el.dataset.mktSym;
      renderAll();
    });
  });

  // Symbol selector
  const symSel = document.getElementById('chart-sym-select');
  const qFilter = (document.getElementById('chart-sym-search')?.value || '').trim().toUpperCase();
  const filteredInsts = INSTRUMENT_MASTER.filter((i) => !qFilter || i.symbol.includes(qFilter) || i.name.toUpperCase().includes(qFilter));
  symSel.innerHTML = filteredInsts.map((i) => `<option value="${i.symbol}" ${i.symbol === state.activeSymbol ? 'selected' : ''}>${i.symbol} (${i.category})</option>`).join('');

  // Watchlist chips
  const wlBox = document.getElementById('watchlist-chips');
  wlBox.innerHTML = state.watchlist.map((sym) => `
    <button class="btn btn-sm ${sym === state.activeSymbol ? '' : 'btn-ghost'}" data-wl-pick="${sym}">${sym}</button>
  `).join('');
  wlBox.querySelectorAll('[data-wl-pick]').forEach((b) => {
    b.onclick = () => { state.activeSymbol = b.dataset.wlPick; renderAll(); };
  });

  // Clean Levels Ladder
  const clData = isDemoActive() ? demoEngine.cleanLevels : state.cleanLevels;
  const ohlcDate = isDemoActive() ? demoEngine.ohlcDate : state.ohlcDate;
  const dailyATR = isDemoActive() ? demoEngine.dailyATR : state.dailyATR;
  const cmp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.ltp ?? state.lastResult?.latest?.close ?? 0);

  const clBox = document.getElementById('cl-ladder-body');
  if (!clData?.levels?.length) {
    clBox.innerHTML = '<div class="muted" style="font-size:12px;">Fetch OHLC, import CSV, or switch to Demo Mode to compute 6 locked Clean Levels.</div>';
    document.getElementById('cl-ohlc-meta').textContent = '--';
  } else {
    document.getElementById('cl-ohlc-meta').textContent = `${ohlcDate || 'Prev'} · ATR14 ${dailyATR ? dailyATR.toFixed(1) : '--'}`;
    clBox.innerHTML = clData.levels.map((l) => `
      <div class="row" style="padding:5px 0;border-bottom:1px solid var(--border-subtle);font-size:11.5px;">
        <div>
          <span class="badge ${l.price >= cmp ? 'b-bear' : 'b-bull'}">${l.id}</span>
          <strong class="num" style="margin-left:5px;">${l.price}</strong>
          <span class="num muted" style="font-size:10.5px;">(${l.low}–${l.high})</span>
        </div>
        <span class="muted" style="font-size:10.5px;max-width:145px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(l.tag)}">${escapeHtml(l.tag)}</span>
      </div>`).join('');
  }

  // Rejection / latest bar diagnostics
  const stRes = isDemoActive() ? demoEngine.lastResult : state.lastResult;
  const rejEl = document.getElementById('dash-rejection');
  if (stRes?.latest) {
    const L = stRes.latest;
    rejEl.innerHTML = `Latest Bar (${fmtISTDateTime(L.time)} IST) — Supertrend: <strong class="${L.supertrendDir === 'BULLISH' ? 'bull' : 'bear'}">${L.supertrendDir}</strong> · HTF 60m: <strong>${L.htfState}</strong> · ADX: <span class="num">${Number.isFinite(L.adx) ? L.adx.toFixed(1) : '--'}</span> · Long Gate: <strong>${L.rejectionL}</strong> (${L.scoreL}/${L.maxScore}) · Short Gate: <strong>${L.rejectionS}</strong> (${L.scoreS}/${L.maxScore})`;
  } else {
    rejEl.textContent = 'No evaluated bar yet. Click Fetch & Evaluate or Import CSV.';
  }

  // 3 Independent Strategy Overview Panels
  const pb = isDemoActive() ? demoEngine.playbook : state.playbook;
  const sw = isDemoActive() ? demoEngine.swings : state.swings;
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

  // Latest Confirmed Signals (top 5)
  const sigs = state.engines.supertrend ? (stRes?.signals || []).slice(-5).reverse() : [];
  const dSigBody = document.getElementById('dash-latest-signals');
  if (!sigs.length) {
    dSigBody.innerHTML = '<tr><td colspan="6" class="muted">No confirmed signals in current dataset.</td></tr>';
  } else {
    dSigBody.innerHTML = sigs.map((s) => `
      <tr>
        <td class="num">${fmtISTTime(s.timestamp)}</td>
        <td><strong>${s.instrument}</strong></td>
        <td><span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.tier} ${s.optionBias}</span></td>
        <td class="num">${s.quality.label}</td>
        <td class="num">${s.entry} / ${s.sl}</td>
        <td><button class="btn btn-sm" data-quick-exec="${s.id}">Exec</button></td>
      </tr>`).join('');
    dSigBody.querySelectorAll('[data-quick-exec]').forEach((b) => {
      b.onclick = () => executeSignalPrompt(sigs.find((x) => x.id === b.dataset.quickExec));
    });
  }

  // Active Positions (compact)
  const dPosBody = document.getElementById('dash-active-positions');
  if (!openTrades.length) {
    dPosBody.innerHTML = '<tr><td colspan="6" class="muted">No active positions.</td></tr>';
  } else {
    dPosBody.innerHTML = openTrades.map((t) => {
      const ltp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry);
      const upnl = tm.calcUnrealizedPnL(t, ltp);
      return `
        <tr>
          <td><strong>${t.instrument}</strong></td>
          <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span></td>
          <td class="num">${t.originalEntry} / ${ltp ?? '--'}</td>
          <td class="num">${t.remainingQuantity}</td>
          <td class="num ${upnl >= 0 ? 'bull' : 'bear'}" style="font-weight:700;">${fmtINR(upnl, true)}</td>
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
      inst,
      ltp,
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
      state.activeSymbol = b.dataset.scanChart;
      navigateTo('dashboard');
      if (!state.barsBySymbol.has(state.activeSymbol) && !isDemoActive() && state.workerUrl) {
        await fetchInstrumentData(state.activeSymbol, true).catch(() => {});
        renderAll();
      }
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
      LTP: <span class="num">${snap.ltp}</span> · Supertrend: <strong>${snap.latest.supertrendDir}</strong> · HTF: <strong>${snap.latest.htfState}</strong> · ADX: <span class="num">${snap.latest.adx?.toFixed(1) ?? '--'}</span><br/>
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
  if (!state.workerUrl) {
    alert('Configure your Cloudflare Worker URL in Settings first to scan live market data.');
    return;
  }
  const eligible = symbols.filter((s) => {
    const i = getInstrumentBySymbol(s);
    return i && (i.yahoo || (uiPrefs.dataAdapter === 'ANGEL_WORKER' && i.angelToken));
  });
  const stEl = document.getElementById('scanner-status-txt');
  let done = 0;
  for (const sym of eligible) {
    stEl.textContent = `Scanning ${sym} (${done + 1}/${eligible.length})...`;
    try { await fetchInstrumentData(sym, true); } catch (_) {}
    done++;
    renderScanner();
    // Gentle 250ms throttle to avoid excessive API rate pressure
    await new Promise((r) => setTimeout(r, 250));
  }
  stEl.textContent = `Scanned ${done} instruments at ${fmtISTTime(Date.now())} IST`;
  renderDashboard();
}

// ---------- PAGE 3: LIVE SIGNALS ----------
function computeSuggestedQtyPreview(sig) {
  const inst = getInstrumentBySymbol(sig.instrument) || { symbol: sig.instrument, category: sig.category || 'STOCK', lotSize: 1 };
  const ex = activeExec();
  if (inst.category === 'INDEX') {
    return { text: `Option (${sig.refStrike} ${sig.optionBias}) · Lot ${inst.lotSize}`, ok: true };
  }
  const res = calculateTradeQuantity({
    instrument: inst, entryPrice: sig.entry, slPrice: sig.sl, strategyId: sig.strategyId, riskCfg: ex.riskCfg
  });
  return res.ok
    ? { text: `${res.quantity} qty (${res.mode})`, ok: true }
    : { text: `Blocked: ${res.reason}`, ok: false };
}

async function executeSignalPrompt(sig) {
  if (!sig) return;
  const inst = getInstrumentBySymbol(sig.instrument) || { symbol: sig.instrument, category: sig.category || 'STOCK', exchange: 'NSE', lotSize: 1 };
  const ex = activeExec();
  let optQuote = null;
  if (inst.category === 'INDEX') {
    const defaultPrem = isDemoActive() ? Math.max(40, Number((sig.riskDistance * 1.8).toFixed(2))) : 180;
    const premStr = prompt(`Index ${inst.symbol} executes via ${sig.refStrike} ${sig.optionBias} option.
Enter actual option contract premium (Rs):`, String(defaultPrem));
    if (!premStr) return;
    const prem = Number(premStr);
    if (!Number.isFinite(prem) || prem <= 0) { alert('Invalid option premium.'); return; }
    optQuote = {
      contractSymbol: `${inst.symbol}_${sig.refStrike}${sig.optionBias}`,
      premium: prem,
      sl: Number((prem * 0.85).toFixed(2)),
      lotSize: inst.lotSize
    };
  }
  if (state.workspaceMode === 'LIVE') {
    if (!confirm(`Confirm LIVE broker order submission for ${sig.instrument} (${sig.direction}) via Sahi?`)) return;
  }
  const res = await ex.processConfirmedSignal(sig, inst, optQuote, isDemoActive() ? sig.timestamp : Date.now());
  if (res.ok) {
    showToast({ type: 'ENTRY', title: `Executed (${ex.executionMode})`, body: `${sig.instrument} ${res.action}` });
  } else {
    showToast({ type: 'REJECTED_ORDER', title: 'Signal Not Executed', body: res.reason });
    alert(`Rejected: ${res.reason}`);
  }
  renderAll();
}

function renderSignals() {
  const stRes = isDemoActive() ? demoEngine.lastResult : state.lastResult;
  const dirF = document.getElementById('sig-filter-dir')?.value || 'ALL';
  const tierF = document.getElementById('sig-filter-tier')?.value || 'ALL';

  let sigs = state.engines.supertrend ? [...(stRes?.signals || [])].reverse() : [];
  sigs = sigs.filter((s) => (dirF === 'ALL' || s.direction === dirF) && (tierF === 'ALL' || s.tier === tierF));

  const tm = activeTM();
  const statusOf = (s) => {
    if (state.rejectedSignalIds.has(s.id)) return { label: 'REJECTED', cls: 'b-neutral' };
    const matched = tm.trades.find((t) => t.latestSignalId === s.id);
    if (matched) return { label: matched.status === 'CLOSED' ? 'EXECUTED (CLOSED)' : 'EXECUTED (OPEN)', cls: 'b-bull' };
    return { label: s.confirmed ? 'CONFIRMED' : 'EARLY', cls: s.confirmed ? 'b-accent' : 'b-warn' };
  };

  const tWrap = document.getElementById('signals-table-wrap');
  const cWrap = document.getElementById('signals-cards-wrap');
  tWrap.classList.toggle('hidden', state.signalView !== 'table');
  cWrap.classList.toggle('hidden', state.signalView !== 'cards');

  const tbody = document.getElementById('signals-tbody');
  if (!sigs.length) {
    tbody.innerHTML = '<tr><td colspan="13" class="muted">No confirmed Supertrend signals match the active filters.</td></tr>';
    cWrap.innerHTML = '<div class="muted" style="font-size:12px;">No confirmed signals to display.</div>';
  } else {
    tbody.innerHTML = sigs.map((s) => {
      const st = statusOf(s);
      const qtyP = computeSuggestedQtyPreview(s);
      const cond = `${s.quality.atrState} ATR · ADX ${s.quality.adx ?? '--'} · ${s.levelConfluence ? s.levelConfluence.alignment.replace(/_/g, ' ') : 'VWAP ' + s.quality.vwapState}`;
      return `
        <tr>
          <td class="num">${fmtISTDateTime(s.timestamp)}</td>
          <td><strong>${s.instrument}</strong></td>
          <td><span class="badge b-neutral">ST Pro V2</span></td>
          <td><span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.tier} ${s.direction} (${s.optionBias})</span></td>
          <td class="num" title="Confluence rule score — NOT probability of profit">${s.quality.label}</td>
          <td class="num">${s.entry}</td>
          <td class="num bear">${s.sl}</td>
          <td class="num bull">${s.t1} / ${s.t2} / ${s.t3}</td>
          <td class="num">${s.riskReward}</td>
          <td class="num ${qtyP.ok ? '' : 'bear'}" style="max-width:170px;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(qtyP.text)}">${escapeHtml(qtyP.text)}</td>
          <td style="font-size:11px;">${escapeHtml(cond)}</td>
          <td><span class="badge ${st.cls}">${st.label}</span></td>
          <td>
            <div class="flex">
              <button class="btn btn-sm" data-sig-exec="${s.id}">Execute</button>
              <button class="btn btn-sm btn-ghost" data-sig-info="${s.id}">Analysis</button>
              <button class="btn btn-sm btn-ghost" data-sig-chart="${s.id}">Chart</button>
              <button class="btn btn-sm btn-ghost" data-sig-rej="${s.id}">Reject</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    cWrap.innerHTML = sigs.map((s) => {
      const st = statusOf(s);
      const qtyP = computeSuggestedQtyPreview(s);
      return `
        <div class="panel">
          <div class="row" style="margin-bottom:6px;">
            <div>
              <strong>${s.instrument}</strong>
              <span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}" style="margin-left:4px;">${s.tier} ${s.direction}</span>
            </div>
            <span class="badge ${st.cls}">${st.label}</span>
          </div>
          <div class="num" style="font-size:11.5px;margin-bottom:6px;">
            Entry <strong>${s.entry}</strong> · SL <strong class="bear">${s.sl}</strong> · T1/T2/T3 <strong class="bull">${s.t1}/${s.t2}/${s.t3}</strong>
          </div>
          <div class="muted" style="font-size:11px;margin-bottom:8px;">
            ${fmtISTDateTime(s.timestamp)} IST · Setup: ${s.setup} · Confluence: ${s.quality.label} · Qty: ${escapeHtml(qtyP.text)}
          </div>
          <div class="flex">
            <button class="btn btn-sm" data-sig-exec="${s.id}">Execute (${state.workspaceMode})</button>
            <button class="btn btn-sm btn-ghost" data-sig-info="${s.id}">Analysis</button>
            <button class="btn btn-sm btn-ghost" data-sig-chart="${s.id}">Chart</button>
            <button class="btn btn-sm btn-ghost" data-sig-rej="${s.id}">Reject</button>
          </div>
        </div>`;
    }).join('');

    const bindSigActions = (root) => {
      root.querySelectorAll('[data-sig-exec]').forEach((b) => { b.onclick = () => executeSignalPrompt(sigs.find((x) => x.id === b.dataset.sigExec)); });
      root.querySelectorAll('[data-sig-rej]').forEach((b) => {
        b.onclick = () => { state.rejectedSignalIds.add(b.dataset.sigRej); renderSignals(); };
      });
      root.querySelectorAll('[data-sig-chart]').forEach((b) => {
        b.onclick = () => {
          const sig = sigs.find((x) => x.id === b.dataset.sigChart);
          if (!sig) return;
          state.activeSymbol = sig.instrument;
          navigateTo('dashboard');
          mainChart.focusTimestamp(sig.timestamp);
        };
      });
      root.querySelectorAll('[data-sig-info]').forEach((b) => {
        b.onclick = () => {
          const s = sigs.find((x) => x.id === b.dataset.sigInfo);
          if (!s) return;
          openModal(`Signal Analysis — ${s.instrument} (${s.direction})`, `
            <div class="grid-2" style="font-size:12px;">
              <div><span class="muted">Strategy:</span> <strong>${s.strategyId}</strong></div>
              <div><span class="muted">Setup / Tier:</span> <strong>${s.setup} / ${s.tier}</strong></div>
              <div><span class="muted">Confirmed Candle:</span> <strong>${s.confirmed ? 'YES (Non-Repainting)' : 'NO'}</strong></div>
              <div><span class="muted">Confluence Quality:</span> <strong class="num">${s.quality.label}</strong></div>
              <div><span class="muted">Entry / SL:</span> <strong class="num">${s.entry} / ${s.sl}</strong></div>
              <div><span class="muted">Targets:</span> <strong class="num">${s.t1} / ${s.t2} / ${s.t3}</strong></div>
              <div><span class="muted">ADX / ATR:</span> <strong class="num">${s.quality.adx} / ${s.quality.atr} (${s.quality.atrState})</strong></div>
              <div><span class="muted">HTF / Trend EMA:</span> <strong>${s.quality.htfOk ? 'Aligned' : 'Counter'} / ${s.quality.trendOk ? 'Aligned' : 'Counter'}</strong></div>
              <div><span class="muted">VWAP / Extension:</span> <strong>${s.quality.vwapState} / ${s.quality.extOk ? 'OK' : 'Extended'}</strong></div>
              <div><span class="muted">Clean Levels Context:</span> <strong>${s.levelConfluence ? s.levelConfluence.alignment : 'N/A'}</strong></div>
            </div>
            <div class="muted" style="font-size:11px;">Note: Confluence Quality measures how many rule filters passed; it is not a probability of profit.</div>
          `);
        };
      });
    };
    bindSigActions(tbody);
    bindSigActions(cWrap);
  }

  // Intraday Playbook & Swing Setups
  const pb = isDemoActive() ? demoEngine.playbook : state.playbook;
  const sw = isDemoActive() ? demoEngine.swings : state.swings;

  document.getElementById('playbook-list').innerHTML = (!state.engines.cleanLevelsIntraday || !pb)
    ? '<div class="muted" style="font-size:12px;">Intraday Playbook disabled or awaiting daily OHLC.</div>'
    : pb.setups.map((s) => `
        <div class="row" style="padding:7px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
          <div>
            <span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.direction}</span>
            <strong style="margin-left:5px;">${s.title}</strong>
            <div class="muted" style="font-size:11px;">${s.confirmation} · R:R ${s.rr}</div>
          </div>
          <div class="num" style="text-align:right;font-size:11px;">Entry ${s.entry} · SL ${s.sl}<br/>T1 ${s.t1} · T2 ${s.t2} · T3 ${s.t3}</div>
        </div>`).join('');

  document.getElementById('swing-list').innerHTML = (!state.engines.cleanLevelsSwing || !sw?.length)
    ? '<div class="muted" style="font-size:12px;">Swing Engine disabled or awaiting daily OHLC.</div>'
    : sw.map((s) => `
        <div class="row" style="padding:7px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
          <div>
            <span class="badge ${s.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${s.direction}</span>
            <strong style="margin-left:5px;">${s.title}</strong>
            <div class="muted" style="font-size:11px;">${s.zone} · ${s.confirmation} · R:R ${s.rr}</div>
          </div>
          <div class="num" style="text-align:right;font-size:11px;">Zone ${s.entryLow}–${s.entryHigh} · SL ${s.sl}<br/>TP1 ${s.tp1} · TP2 ${s.tp2}</div>
        </div>`).join('');
}

// ---------- PAGE 4: OPEN TRADES WORKSPACE ----------
function renderOpenTrades() {
  const tm = activeTM();
  const ex = activeExec();
  const open = tm.getOpenTrades();
  document.getElementById('trades-rev-badge').textContent = `Auto-Reversal: ${ex.autoReversalEnabled ? 'ON' : 'OFF'}`;
  document.getElementById('open-trades-count').textContent = `${open.length} active (${state.workspaceMode})`;

  const tbody = document.getElementById('open-trades-tbody');
  if (!open.length) {
    tbody.innerHTML = '<tr><td colspan="13" class="muted">No open positions in current mode. Execute a confirmed signal from Live Signals or run Demo playback.</td></tr>';
  } else {
    tbody.innerHTML = open.map((t) => {
      const ltp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry);
      const upnl = tm.calcUnrealizedPnL(t, ltp);
      const m = t.achievedMilestones || {};
      return `
        <tr>
          <td><strong>${t.instrument}</strong><div class="muted" style="font-size:10px;">${t.executionMode || state.workspaceMode} · ${t.quantityMode || 'FIXED'}</div></td>
          <td>${t.strategyId}</td>
          <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span></td>
          <td class="num">${t.originalEntry} / ${t.averagePrice ?? t.originalEntry}</td>
          <td class="num">${ltp ?? '--'}</td>
          <td class="num">${t.remainingQuantity} / ${t.executedQuantity}</td>
          <td class="num ${upnl >= 0 ? 'bull' : 'bear'}" style="font-weight:700;">${fmtINR(upnl, true)}</td>
          <td class="num muted">${t.initialSL}</td>
          <td class="num bear" style="font-weight:700;">${t.currentSL}</td>
          <td class="num">${t.targets.t1} / ${t.targets.t2} / ${t.targets.t3}</td>
          <td>
            <div class="tp-stepper">
              <span class="tp-step ${m.t1 ? 'hit' : ''}" title="T1 Hit -> SL to Entry Cost">T1${m.t1 ? '✓' : ''}</span>
              <span class="tp-step ${m.t2 ? 'hit' : ''}" title="T2 Hit -> SL to T1">T2${m.t2 ? '✓' : ''}</span>
              <span class="tp-step ${m.t3 ? 'hit' : ''}" title="T3 Hit -> Full Exit">T3${m.t3 ? '✓' : ''}</span>
            </div>
          </td>
          <td><span class="badge ${t.status === 'REVERSAL_PENDING' ? 'b-warn' : 'b-bull'}">${t.status}</span></td>
          <td>
            <div class="flex">
              <button class="btn btn-sm btn-ghost" data-trd-sl="${t.tradeId}">Mod SL</button>
              <button class="btn btn-sm btn-ghost" data-trd-tick="${t.tradeId}">Tick</button>
              <button class="btn btn-sm btn-ghost" data-trd-info="${t.tradeId}">Orders</button>
              <button class="btn btn-sm btn-bear" data-trd-exit="${t.tradeId}">Exit</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-trd-sl]').forEach((b) => {
      b.onclick = () => {
        const t = open.find((x) => x.tradeId === b.dataset.trdSl);
        if (!t) return;
        const val = prompt(`Modify Stop-Loss for ${t.instrument} (${t.direction}, Current SL: ${t.currentSL}):`, String(t.currentSL));
        if (!val) return;
        const ltp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry);
        const res = tm.modifyStopLoss(t.tradeId, Number(val), ltp);
        if (!res.ok) alert(`SL Modification Rejected: ${res.reason}`);
        else showToast({ type: 'SL_TO_COST', title: 'Stop-Loss Modified', body: `${t.instrument} SL updated to ${res.newSL}` });
        renderAll();
      };
    });

    tbody.querySelectorAll('[data-trd-tick]').forEach((b) => {
      b.onclick = () => {
        const t = open.find((x) => x.tradeId === b.dataset.trdTick);
        if (!t) return;
        const ltp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry);
        const val = prompt(`Evaluate price tick on ${t.instrument} (tests T1→Cost, T2→T1, T3/SL exit):`, String(ltp));
        if (!val) return;
        ex.evaluatePriceTick(t.tradeId, Number(val));
        renderAll();
      };
    });

    tbody.querySelectorAll('[data-trd-info]').forEach((b) => {
      b.onclick = () => showTradeDetailModal(open.find((x) => x.tradeId === b.dataset.trdInfo));
    });

    tbody.querySelectorAll('[data-trd-exit]').forEach((b) => {
      b.onclick = async () => {
        const t = open.find((x) => x.tradeId === b.dataset.trdExit);
        if (!t) return;
        if (!confirm(`Confirm full exit of ${t.instrument} (Qty ${t.remainingQuantity})?`)) return;
        const ltp = isDemoActive() ? demoEngine.getCurrentLTP() : (state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry);
        const res = await ex.exitPosition(t.tradeId, ltp, 'MANUAL_EXIT');
        if (!res.ok) alert(`Exit failed: ${res.reason}`);
        renderAll();
      };
    });
  }

  // Execution logs
  const lBody = document.getElementById('exec-logs-tbody');
  lBody.innerHTML = ex.executionLogs.length
    ? ex.executionLogs.slice(0, 60).map((l) => `
        <tr>
          <td class="num muted">${fmtISTTime(l.timestamp)}</td>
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
  openModal(`Trade Details — ${t.instrument} (${t.tradeId})`, `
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
  if (modeFilter === 'DEMO') return demoEngine.tradeManager.getClosedTrades();
  const realClosed = tradeManager.getClosedTrades();
  if (modeFilter === 'PAPER') return realClosed.filter((t) => (t.executionMode || 'PAPER') === 'PAPER');
  if (modeFilter === 'LIVE') return realClosed.filter((t) => t.executionMode === 'LIVE');
  return realClosed; // NON_DEMO keeps Demo isolated by default
}

function getFilteredHistoryTrades() {
  const q = (document.getElementById('hist-search')?.value || '').trim().toUpperCase();
  const from = document.getElementById('hist-from')?.value || '';
  const to = document.getElementById('hist-to')?.value || '';
  const strat = document.getElementById('hist-strategy')?.value || 'ALL';
  const mode = document.getElementById('hist-mode')?.value || 'NON_DEMO';

  return getTradesByModeFilter(mode).filter((t) => {
    if (strat !== 'ALL' && t.strategyId !== strat) return false;
    const dKey = new Date((t.timestamps?.closedAt || t.timestamps?.openedAt || 0) + 19800000).toISOString().slice(0, 10);
    if (from && dKey < from) return false;
    if (to && dKey > to) return false;
    if (q && !`${t.instrument} ${t.tradeId} ${t.exitReason} ${t.strategyId}`.toUpperCase().includes(q)) return false;
    return true;
  });
}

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
        <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span></td>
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
    b.onclick = () => {
      const t = list.find((x) => x.tradeId === b.dataset.histRep);
      if (!t) return;
      state.activeSymbol = t.underlying || t.instrument;
      navigateTo('dashboard');
      mainChart.focusTimestamp(t.timestamps?.openedAt);
    };
  });
}

document.getElementById('btn-export-csv')?.addEventListener('click', () => {
  const list = getFilteredHistoryTrades();
  const csv = buildTradesCSV(list);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `supertrend-pro-trades-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

// ---------- PAGE 6: ANALYTICS ----------
function renderAnalytics() {
  const modeF = document.getElementById('analytics-mode-filter')?.value || 'NON_DEMO';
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

// ---------- PAGE 7: STRATEGY CENTRE ----------
function renderStrategyCentre() {
  const closed = activeTM().getClosedTrades();
  const statsFor = (sid) => {
    const list = closed.filter((t) => t.strategyId === sid);
    const net = list.reduce((s, t) => s + (t.netPnL ?? t.realizedPnL ?? 0), 0);
    const wins = list.filter((t) => (t.netPnL ?? t.realizedPnL ?? 0) > 0).length;
    return { count: list.length, net, winRate: list.length ? ((wins / list.length) * 100).toFixed(1) : '0.0' };
  };

  const cfg = getActiveStrategyConfig();
  const defs = [
    {
      key: 'supertrend',
      id: 'SUPERTREND_PRO_V2',
      name: 'Supertrend Pro V2 (1:1 Pine Port)',
      desc: 'Non-repainting closed-candle Flip, EMA21 Pullback, Breakout & Reversal signals gated by EMA200, 60m HTF EMA50, ADX, ATR volatility bands, session window, and VWAP confluence.',
      instruments: 'Indices (via CE/PE Options), NSE Stocks, Index/Stock Futures & Options',
      timeframes: '5m Primary + 60m Completed HTF',
      params: `ST(${cfg.stLen}, ${cfg.stMult}) · EMA${cfg.emaLen} · PB${cfg.pbLen} · ADX>${cfg.adxMin} · SL ${cfg.slMult}xATR · R ${cfg.t1R}/${cfg.t2R}/${cfg.t3R}`,
      configurable: true
    },
    {
      key: 'cleanLevelsIntraday',
      id: 'CLEAN_LEVELS_INTRADAY',
      name: 'Clean Levels — 5m Intraday Playbook',
      desc: 'Computes 6 locked high-to-low daily confluence zones from completed previous-day OHLC (PDH/PDL, Pivot, CPR, Classic R1-S2, Camarilla) and generates 4 intraday 5m entry setups with 14% Daily ATR SL buffer.',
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
      state.engines[k] = !state.engines[k];
      localStorage.setItem('st_engines', JSON.stringify(state.engines));
      syncSettingsInputs();
      renderAll();
    };
  });

  document.getElementById('btn-sc-config-st')?.addEventListener('click', () => openStrategyConfigModal());
}

function openStrategyConfigModal() {
  const c = getActiveStrategyConfig();
  openModal('Configure Supertrend Pro V2 Parameters (Requires Confirmation)', `
    <p class="muted" style="font-size:12px;">Default values match <code>Supertrend_Pro_Nifty_Signal_V2 (Final).pine</code> 1:1. Changes are never applied silently.</p>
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
    </div>
  `, `
    <button class="btn btn-sm btn-ghost" id="btn-sc-reset-def">Reset Exact Pine V2 Defaults</button>
    <button class="btn btn-sm" id="btn-sc-save-cfg">Confirm &amp; Save Parameters</button>
  `);

  document.getElementById('btn-sc-reset-def').onclick = () => {
    if (!confirm('Reset all Supertrend Pro V2 parameters back to exact Pine v6 defaults?')) return;
    strategyCfgOverrides = {};
    localStorage.removeItem(STRAT_CFG_KEY);
    closeModal('modal-generic');
    renderAll();
  };
  document.getElementById('btn-sc-save-cfg').onclick = () => {
    if (!confirm('Confirm updating Supertrend Pro V2 parameters? Future evaluations will use these values.')) return;
    strategyCfgOverrides = {
      stLen: Number(document.getElementById('sc-stLen').value) || DEFAULT_STRATEGY_CONFIG.stLen,
      stMult: Number(document.getElementById('sc-stMult').value) || DEFAULT_STRATEGY_CONFIG.stMult,
      emaLen: Number(document.getElementById('sc-emaLen').value) || DEFAULT_STRATEGY_CONFIG.emaLen,
      pbLen: Number(document.getElementById('sc-pbLen').value) || DEFAULT_STRATEGY_CONFIG.pbLen,
      adxMin: Number(document.getElementById('sc-adxMin').value) || DEFAULT_STRATEGY_CONFIG.adxMin,
      slMult: Number(document.getElementById('sc-slMult').value) || DEFAULT_STRATEGY_CONFIG.slMult,
      t1R: Number(document.getElementById('sc-t1R').value) || DEFAULT_STRATEGY_CONFIG.t1R,
      t2R: Number(document.getElementById('sc-t2R').value) || DEFAULT_STRATEGY_CONFIG.t2R,
      t3R: Number(document.getElementById('sc-t3R').value) || DEFAULT_STRATEGY_CONFIG.t3R
    };
    localStorage.setItem(STRAT_CFG_KEY, JSON.stringify(strategyCfgOverrides));
    closeModal('modal-generic');
    showToast({ type: 'NEW_SIGNAL', title: 'Strategy Config Updated', body: 'Supertrend Pro V2 parameters saved.' });
    renderAll();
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
  const unreal = open.reduce((s, t) => s + dtm.calcUnrealizedPnL(t, demoEngine.getCurrentLTP() ?? t.originalEntry), 0);

  document.getElementById('demo-kpi-strip').innerHTML = [
    { lbl: 'Demo Capital', val: fmtINR(dex.riskCfg.availableCapital), sub: 'Isolated Virtual Funds' },
    { lbl: 'Demo Net P&L', val: fmtINR(realPnL + unreal, true), cls: (realPnL + unreal) >= 0 ? 'bull' : 'bear', sub: `Realised ${fmtINR(realPnL, true)}` },
    { lbl: 'Demo Open Positions', val: String(open.length), sub: `${closed.length} closed trades` },
    { lbl: 'Signals Detected', val: String(demoEngine.lastResult?.signals?.length || 0), sub: 'Real Supertrend Pro V2' },
    { lbl: 'Broker Isolation', val: '100% SAFE', cls: 'bull', sub: 'Zero Angel/Sahi calls' }
  ].map((k) => `<div class="kpi-card"><div class="kpi-lbl">${k.lbl}</div><div class="kpi-val num ${k.cls || ''}">${k.val}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  const oBody = document.getElementById('demo-open-tbody');
  oBody.innerHTML = open.length ? open.map((t) => {
    const ltp = demoEngine.getCurrentLTP() ?? t.originalEntry;
    const u = dtm.calcUnrealizedPnL(t, ltp);
    return `<tr>
      <td><strong>${t.instrument}</strong></td>
      <td><span class="badge ${t.direction === 'LONG' ? 'b-bull' : 'b-bear'}">${t.direction}</span></td>
      <td class="num">${t.originalEntry} / ${ltp}</td>
      <td class="num">${t.remainingQuantity}</td>
      <td class="num bear">${t.currentSL}</td>
      <td class="num">${t.targets.t1}/${t.targets.t2}/${t.targets.t3}</td>
      <td class="num ${u >= 0 ? 'bull' : 'bear'}">${fmtINR(u, true)}</td>
      <td><button class="btn btn-sm btn-bear" data-demo-exit="${t.tradeId}">Exit</button></td>
    </tr>`;
  }).join('') : '<tr><td colspan="8" class="muted">Click Play or +1 Bar to simulate signals and demo execution.</td></tr>';

  oBody.querySelectorAll('[data-demo-exit]').forEach((b) => {
    b.onclick = async () => { await dex.exitPosition(b.dataset.demoExit, demoEngine.getCurrentLTP() || 100, 'DEMO_MANUAL_EXIT'); renderAll(); };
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
  const unreal = open.reduce((s, t) => s + tradeManager.calcUnrealizedPnL(t, state.marketQuotes.get(t.instrument)?.ltp ?? t.originalEntry), 0);
  const usedMargin = open.reduce((s, t) => s + (t.originalEntry * t.remainingQuantity), 0);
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
      <td class="num">${fmtISTTime(o.timestamp)}</td>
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

  setChk('cfg-auto-rev', execEngine.autoReversalEnabled);
  setChk('cfg-enforce-ip', uiPrefs.enforceStaticIpGate);
  setVal('inp-worker', state.workerUrl);
  setVal('inp-worker-key', state.workerApiKey);
  setVal('cfg-data-adapter', uiPrefs.dataAdapter);
  setVal('cfg-poll-sec', uiPrefs.pollSeconds);
  setVal('cfg-density', uiPrefs.density);
  setVal('cfg-chart-grid', String(uiPrefs.chartGrid !== false));

  ['supertrend', 'cleanLevelsIntraday', 'cleanLevelsSwing'].forEach((k) => setChk(`eng-${k}`, state.engines[k]));
  setChk('notif-inapp', notifMgr.prefs.inAppEnabled);
  setChk('notif-tg', notifMgr.prefs.telegramEnabled);
  setVal('notif-tg-chat', notifMgr.prefs.telegramChatId || '');
  setChk('notif-email', notifMgr.prefs.emailEnabled);
  setVal('notif-email-to', notifMgr.prefs.emailTo || '');

  // Live pre-flight status readout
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
      renderDashboard();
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
  reportEmergencyResult('Pause Automation', 'PAUSED', 'Local execution controller paused.');
  renderAll();
});
document.getElementById('btn-emg-resume')?.addEventListener('click', () => {
  activeExec().resumeAutomation();
  reportEmergencyResult('Resume Automation', 'ACTIVE', 'Local execution controller resumed.');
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
  const results = await activeExec().exitAllPositions((t) => (isDemoActive() ? demoEngine.getCurrentLTP() : state.marketQuotes.get(t.instrument)?.ltp) ?? t.originalEntry);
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
  switchWorkspaceMode('PAPER');
  reportEmergencyResult('Disable Live Trading', 'CONFIRMED', 'Switched to PAPER mode.');
});

// ---------- System Health, Docs, Notifications & Mobile More Drawers ----------
document.getElementById('btn-open-health')?.addEventListener('click', async () => {
  const h = await verifyWorkerHealth(true);
  openModal('System Health & Diagnostics', `
    <div style="font-size:12px;display:flex;flex-direction:column;gap:6px;">
      <div class="row"><span>Cloudflare Worker</span><span class="badge ${state.conn.worker.state === 'connected' ? 'b-bull' : 'b-bear'}">${CONN_LABELS[state.conn.worker.state]}</span></div>
      <div class="row"><span>Cloudflare D1 Database</span><span class="badge ${h?.d1Bound ? 'b-bull' : 'b-neutral'}">${h?.d1Bound ? 'BOUND' : 'NOT VERIFIED'}</span></div>
      <div class="row"><span>TradeCoordinator Durable Object</span><span class="badge ${h?.durableObjectBound ? 'b-bull' : 'b-neutral'}">${h?.durableObjectBound ? 'BOUND' : 'NOT VERIFIED'}</span></div>
      <div class="row"><span>Angel One SmartAPI</span><span class="badge ${state.conn.angel.state === 'connected' ? 'b-bull' : 'b-warn'}">${CONN_LABELS[state.conn.angel.state]}</span></div>
      <div class="row"><span>Sahi Trade API</span><span class="badge ${state.conn.sahi.state === 'connected' ? 'b-bull' : 'b-warn'}">${CONN_LABELS[state.conn.sahi.state]}</span></div>
      <div class="row"><span>Sahi Static-IP VPS Gateway</span><span class="badge ${state.conn.sahi.staticIpVerified ? 'b-bull' : 'b-bear'}">${state.conn.sahi.staticIpVerified ? 'VERIFIED' : 'NOT VERIFIED'}</span></div>
      <div class="row"><span>Service Worker / Offline PWA</span><span class="badge ${'serviceWorker' in navigator ? 'b-bull' : 'b-neutral'}">${'serviceWorker' in navigator ? 'SUPPORTED' : 'UNAVAILABLE'}</span></div>
      <div class="row"><span>Persistence Source</span><strong class="num">${activeTM().persistenceSource}</strong></div>
    </div>
  `);
});

document.getElementById('btn-open-docs')?.addEventListener('click', () => {
  openModal('Documentation & Application Information (v2.0.0)', `
    <div style="font-size:12px;display:flex;flex-direction:column;gap:8px;">
      <div><strong>Supertrend Pro Auto Trader Workstation v2.0.0</strong> — Desktop-first &amp; Android responsive PWA.</div>
      <div><strong>Preserved Engines:</strong> Supertrend Pro V2 (1:1 Pine v6), Clean Levels Pro v6.10 (6 locked daily levels + 5m Intraday &amp; Swing Playbooks), Fixed/Risk-Based Quantity Engine, Central Trade Manager (T1→Cost, T2→T1, T3→Exit), 15-Step Close-First Reversal State Machine.</div>
      <div><strong>Sahi Static IP Rule:</strong> Order placement/modify/cancel via Sahi API v1 requires a registered static egress IP. Deploy <code>worker/sahi-static-ip-gateway/server.mjs</code> on a static-IP VPS and set Worker secrets before activating Live mode.</div>
      <div><strong>Keyboard Shortcuts (Desktop):</strong> <code>1–9</code> Pages · <code>0</code> Settings · <code>[</code> Toggle Sidebar · <code>F</code> Fullscreen Chart · <code>Esc</code> Close Dialog/Fullscreen.</div>
    </div>
  `);
});

document.getElementById('btn-notif-drawer')?.addEventListener('click', () => {
  notifMgr.markAllRead();
  renderNotifBadge();
  const items = notifMgr.history.length ? notifMgr.history.slice(0, 30).map((n) => `
    <div style="padding:7px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
      <div class="row"><strong>${escapeHtml(n.title)}</strong><span class="num muted" style="font-size:10.5px;">${fmtISTTime(n.timestamp)}</span></div>
      <div class="muted">${escapeHtml(n.body)}</div>
      <div style="margin-top:3px;"><span class="badge b-neutral">${n.type}</span> <span class="muted" style="font-size:10px;">${n.channels.join(', ')}</span></div>
    </div>`).join('') : '<div class="muted">No notifications received in this session.</div>';
  openModal('Notifications Center', items);
});

document.getElementById('btn-mobile-more')?.addEventListener('click', () => {
  openModal('More Workspaces & Tools', `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
      <button class="btn btn-ghost" data-more-go="history">Trade History</button>
      <button class="btn btn-ghost" data-more-go="analytics">Analytics</button>
      <button class="btn btn-ghost" data-more-go="strategies">Strategy Centre</button>
      <button class="btn btn-ghost" data-more-go="demo">Demo Trading</button>
      <button class="btn btn-ghost" data-more-go="paper">Paper Trading</button>
      <button class="btn btn-ghost" data-more-go="settings">Settings</button>
      <button class="btn btn-ghost" id="more-health">System Health</button>
      <button class="btn btn-ghost" id="more-docs">Docs &amp; Info</button>
    </div>
  `);
  document.querySelectorAll('[data-more-go]').forEach((b) => {
    b.onclick = () => { closeModal('modal-generic'); navigateTo(b.dataset.moreGo); };
  });
  document.getElementById('more-health').onclick = () => { closeModal('modal-generic'); document.getElementById('btn-open-health').click(); };
  document.getElementById('more-docs').onclick = () => { closeModal('modal-generic'); document.getElementById('btn-open-docs').click(); };
});

// ---------- Wire All Controls & Listeners ----------
// Dashboard & Chart toolbar
document.getElementById('chart-sym-select')?.addEventListener('change', async (e) => {
  state.activeSymbol = e.target.value;
  if (isDemoActive()) demoEngine.loadScenario(demoEngine.scenarioId, state.activeSymbol, false);
  else if (!state.barsBySymbol.has(state.activeSymbol) && state.workerUrl) {
    await fetchInstrumentData(state.activeSymbol, true).catch(() => {});
  }
  renderAll();
});
document.getElementById('chart-sym-search')?.addEventListener('input', () => renderDashboard());

document.querySelectorAll('[data-tf]').forEach((b) => {
  b.addEventListener('click', () => {
    state.activeTimeframe = b.dataset.tf;
    document.querySelectorAll('[data-tf]').forEach((x) => x.classList.toggle('on', x === b));
    syncMainChart(true);
  });
});

document.querySelectorAll('[data-ov]').forEach((b) => {
  b.addEventListener('click', () => {
    const key = b.dataset.ov;
    const next = !b.classList.contains('on');
    b.classList.toggle('on', next);
    mainChart.setOverlay(key, next);
  });
});

document.getElementById('btn-chart-zin')?.addEventListener('click', () => mainChart.zoom(0.8));
document.getElementById('btn-chart-zout')?.addEventListener('click', () => mainChart.zoom(1.25));
document.getElementById('btn-chart-reset')?.addEventListener('click', () => mainChart.resetZoom());
document.getElementById('btn-chart-fs')?.addEventListener('click', () => {
  document.getElementById('main-chart-panel')?.classList.toggle('is-fullscreen');
  mainChart.render();
});

document.getElementById('btn-run-fetch')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-run-fetch');
  btn.disabled = true; btn.textContent = 'Fetching...';
  try {
    await fetchInstrumentData(state.activeSymbol, false);
    renderAll();
  } catch (err) {
    alert(`Fetch error: ${err.message}`);
  } finally {
    btn.disabled = false; btn.textContent = 'Fetch & Evaluate';
  }
});

document.getElementById('btn-refresh-overview')?.addEventListener('click', () => runBatchedScan(MARKET_OVERVIEW_SYMBOLS));

document.getElementById('csv-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const { bars } = parseTradingViewCSV(await file.text());
    const inst = getInstrumentBySymbol(state.activeSymbol) || { symbol: state.activeSymbol, category: 'INDEX', precision: 2, levelDecimals: 0 };
    const htf = resampleToHTF(bars, 60);
    const daily = resampleToDaily(bars);
    state.barsBySymbol.set(inst.symbol, { bars5m: bars, bars15m: resampleToHTF(bars, 15), bars60m: htf, bars1d: daily, fetchedAt: Date.now(), source: 'CSV_VALIDATION' });
    runUnifiedEvaluation(inst, bars, htf, daily, bars[bars.length - 1]?.close, 'CSV_VALIDATION');
    const out = document.getElementById('csv-validation-out');
    if (out) out.textContent = `Validated ${bars.length} CSV bars for ${inst.symbol}. Found ${state.lastResult.signals.length} Supertrend signals & 6 Clean Levels.`;
    showToast({ type: 'NEW_SIGNAL', title: 'CSV Validated', body: `${bars.length} bars · ${state.lastResult.signals.length} signals on ${inst.symbol}` });
    renderAll();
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

// Signals listeners
document.getElementById('sig-filter-dir')?.addEventListener('change', renderSignals);
document.getElementById('sig-filter-tier')?.addEventListener('change', renderSignals);
document.getElementById('btn-sig-view-table')?.addEventListener('click', () => {
  state.signalView = 'table';
  document.getElementById('btn-sig-view-table').classList.add('on');
  document.getElementById('btn-sig-view-cards').classList.remove('on');
  renderSignals();
});
document.getElementById('btn-sig-view-cards')?.addEventListener('click', () => {
  state.signalView = 'cards';
  document.getElementById('btn-sig-view-cards').classList.add('on');
  document.getElementById('btn-sig-view-table').classList.remove('on');
  renderSignals();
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
});
document.getElementById('demo-symbol')?.addEventListener('change', (e) => {
  demoEngine.loadScenario(demoEngine.scenarioId, e.target.value, false);
  if (isDemoActive()) state.activeSymbol = demoEngine.symbol;
  renderAll();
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
document.getElementById('btn-paper-reset')?.addEventListener('click', () => {
  if (!confirm('Clear local PAPER orders and daily paper stats? (Does not delete Live trades)')) return;
  execEngine.paperAdapter.orders.clear();
  execEngine.paperAdapter.positions.clear();
  execEngine.dailyStats = execEngine._freshDailyStats();
  execEngine.saveConfig();
  renderAll();
});

// Settings listeners
document.getElementById('set-mode-demo')?.addEventListener('click', () => switchWorkspaceMode('DEMO'));
document.getElementById('set-mode-paper')?.addEventListener('click', () => switchWorkspaceMode('PAPER'));
document.getElementById('set-mode-live')?.addEventListener('click', () => switchWorkspaceMode('LIVE'));

document.getElementById('btn-test-angel')?.addEventListener('click', async () => {
  const r = await verifyAngelStatus();
  document.getElementById('angel-test-out').textContent = r ? `${r.state}: ${r.error || r.clientName || 'OK'}` : 'Worker URL required.';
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
  execEngine.liveAdapter.workerUrl = state.workerUrl.replace(/\/+$/, '');
  execEngine.liveAdapter.apiSecret = state.workerApiKey;
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  verifyWorkerHealth(false);
});
document.getElementById('btn-worker-health')?.addEventListener('click', async () => {
  const out = document.getElementById('worker-health-out');
  out.textContent = 'Checking Worker health...';
  const d = await verifyWorkerHealth(true);
  out.textContent = d
    ? `Worker OK (v${d.version || '1'}) | D1: ${d.d1Bound} | DO: ${d.durableObjectBound} | Angel: ${d.angelConfigured} | Sahi: ${d.sahiConfigured} | Static IP Verified: ${d.sahiStaticIpVerified}`
    : `Health check failed: ${state.conn.worker.detail}`;
  syncSettingsInputs();
});
document.getElementById('btn-worker-backup')?.addEventListener('click', async () => {
  if (!state.workerUrl) { alert('Set Worker URL first.'); return; }
  const headers = state.workerApiKey ? { 'X-API-Key': state.workerApiKey } : {};
  const res = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/backup`, { headers });
  const text = await res.text();
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `st-pro-d1-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  URL.revokeObjectURL(url);
});

let pollTimer = null;
function configurePolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (uiPrefs.pollSeconds >= 10 && state.workerUrl && !isDemoActive()) {
    pollTimer = setInterval(() => {
      if (!isDemoActive() && document.visibilityState === 'visible') {
        fetchInstrumentData(state.activeSymbol, true).then(() => renderAll()).catch(() => {});
      }
    }, uiPrefs.pollSeconds * 1000);
  }
}

document.getElementById('btn-save-market')?.addEventListener('click', () => {
  uiPrefs.dataAdapter = document.getElementById('cfg-data-adapter').value;
  uiPrefs.pollSeconds = Math.max(0, Number(document.getElementById('cfg-poll-sec').value) || 0);
  saveUIPrefs();
  configurePolling();
  showToast({ type: 'NEW_SIGNAL', title: 'Market Data Saved', body: `Adapter: ${uiPrefs.dataAdapter}, Poll: ${uiPrefs.pollSeconds}s` });
});

['supertrend', 'cleanLevelsIntraday', 'cleanLevelsSwing'].forEach((k) => {
  document.getElementById(`eng-${k}`)?.addEventListener('change', (e) => {
    state.engines[k] = e.target.checked;
    localStorage.setItem('st_engines', JSON.stringify(state.engines));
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
  execEngine.saveConfig();
  showToast({ type: 'NEW_SIGNAL', title: 'Risk Settings Saved', body: `Capital ₹${r.availableCapital.toLocaleString('en-IN')} · Max Loss ₹${r.maxDailyLoss}` });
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
  execEngine.saveConfig();
  showToast({ type: 'NEW_SIGNAL', title: 'Quantity Settings Saved', body: `Mode: ${r.quantityMode}` });
  renderAll();
});

document.getElementById('btn-save-auto')?.addEventListener('click', () => {
  execEngine.autoReversalEnabled = document.getElementById('cfg-auto-rev').checked;
  uiPrefs.enforceStaticIpGate = document.getElementById('cfg-enforce-ip').checked;
  execEngine.requireStaticIpForLive = uiPrefs.enforceStaticIpGate;
  execEngine.saveConfig();
  saveUIPrefs();
  showToast({ type: 'NEW_SIGNAL', title: 'Automation Saved', body: `Auto-Reversal: ${execEngine.autoReversalEnabled ? 'ON' : 'OFF'}` });
  renderAll();
});

document.getElementById('btn-enable-push')?.addEventListener('click', async () => {
  const res = await notifMgr.requestPushPermission();
  alert(res.ok ? 'Browser Push Notifications enabled!' : `Push not enabled: ${res.reason || res.permission}`);
});
document.getElementById('btn-save-notif')?.addEventListener('click', () => {
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  notifMgr.savePrefs({
    inAppEnabled: document.getElementById('notif-inapp').checked,
    telegramEnabled: document.getElementById('notif-tg').checked,
    telegramChatId: document.getElementById('notif-tg-chat').value.trim(),
    emailEnabled: document.getElementById('notif-email').checked,
    emailTo: document.getElementById('notif-email-to').value.trim()
  });
  showToast({ type: 'NEW_SIGNAL', title: 'Notifications Saved', body: 'Alert channel preferences updated.' });
});
document.getElementById('btn-test-notif')?.addEventListener('click', async () => {
  notifMgr.setWorkerConfig(state.workerUrl, state.workerApiKey);
  await notifMgr.notify({
    eventId: `TEST_${Date.now()}`,
    type: 'NEW_SIGNAL',
    title: 'Supertrend Pro Test Alert',
    body: `Channels verified for ${state.activeSymbol} (${state.workspaceMode} mode).`
  });
});

document.getElementById('inp-inst-search')?.addEventListener('input', (e) => renderInstrumentSearch(e.target.value));
document.getElementById('btn-save-appearance')?.addEventListener('click', () => {
  uiPrefs.density = document.getElementById('cfg-density').value;
  uiPrefs.chartGrid = document.getElementById('cfg-chart-grid').value === 'true';
  saveUIPrefs();
  applyUIPrefs();
  showToast({ type: 'NEW_SIGNAL', title: 'Appearance Updated', body: `Density: ${uiPrefs.density}` });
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
  uiPrefs.density = 'compact';
  uiPrefs.chartGrid = true;
  saveUIPrefs();
  applyUIPrefs();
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
  switch (state.activePage) {
    case 'dashboard': renderDashboard(); break;
    case 'scanner': renderScanner(); break;
    case 'signals': renderSignals(); break;
    case 'trades': renderOpenTrades(); break;
    case 'history': renderHistory(); break;
    case 'analytics': renderAnalytics(); break;
    case 'strategies': renderStrategyCentre(); break;
    case 'demo': renderDemoPage(); break;
    case 'paper': renderPaperPage(); break;
    case 'settings': syncSettingsInputs(); renderInstrumentSearch(document.getElementById('inp-inst-search')?.value || ''); break;
  }
}

function renderAll() {
  renderTopbarStatuses();
  renderNotifBadge();
  renderDashboard();
  if (state.activePage !== 'dashboard') renderCurrentPage();
}

// Initial Boot
tradeManager.restoreAndReconcile().then(() => {
  syncSettingsInputs();
  renderAll();
  configurePolling();
  if (state.workerUrl) verifyWorkerHealth(true);
});
