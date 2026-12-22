import { NotificationManager } from './notifications.js';
// js/app.js — Phase 1 + Phase 2 + Phase 3 Unified Controller
import { evaluateSupertrendStrategy } from './strategy-supertrend.js';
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
import {
  getInstrumentBySymbol,
  searchInstruments,
  fetchWorkerOHLC,
  parseTradingViewCSV,
  resampleToHTF,
  resampleToDaily
} from './market-data.js';

const enginesSaved = JSON.parse(localStorage.getItem('st_engines') || '{"supertrend":true,"cleanLevelsIntraday":true,"cleanLevelsSwing":true}');

const state = {
  workerUrl: localStorage.getItem('st_worker_url') || '',
  watchlist: JSON.parse(localStorage.getItem('st_watchlist') || '["NIFTY","BANKNIFTY","HDFCBANK"]'),
  activeSymbol: 'NIFTY',
  engines: enginesSaved,
  lastResult: null,
  cleanLevels: null,
  playbook: null,
  swings: [],
  dailyATR: null,
  ohlcDate: null,
  ltp: null,
  dataSource: 'AWAITING DATA'
};

const tradeManager = new CentralTradeManager({ workerUrl: state.workerUrl });
const execEngine = new UnifiedExecutionEngine(tradeManager, { workerUrl: state.workerUrl });
execEngine.restoreConfig();

// Navigation
document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.nav;
    document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b === btn));
    ['dashboard', 'signals', 'trades', 'settings'].forEach((id) => {
      document.getElementById(`tab-${id}`).classList.toggle('hidden', id !== target);
    });
  });
});

function renderHeader() {
  const modeBadge = document.getElementById('hdr-mode-badge');
  modeBadge.textContent = `${execEngine.executionMode} MODE`;
  modeBadge.className = `badge ${execEngine.executionMode === 'LIVE' ? 'b-live' : 'b-paper'}`;

  const autoBadge = document.getElementById('hdr-auto-badge');
  autoBadge.textContent = execEngine.automationPaused ? 'AUTO PAUSED' : 'AUTO ON';
  autoBadge.className = `badge ${execEngine.automationPaused ? 'b-amber' : 'b-green'}`;

  document.getElementById('hdr-data-status').textContent =
    `Phase 4 · Feed: ${state.dataSource} · Store: ${tradeManager.persistenceSource}`;
}

function renderWatchlist() {
  const box = document.getElementById('watchlist-chips');
  box.innerHTML = state.watchlist.map((sym) => `
    <button class="btn ${sym === state.activeSymbol ? '' : 'btn-ghost'}" data-sym="${sym}">${sym}</button>
  `).join('');
  box.querySelectorAll('[data-sym]').forEach((b) => {
    b.addEventListener('click', () => {
      state.activeSymbol = b.dataset.sym;
      renderAll();
    });
  });
}

function renderDashboard() {
  const inst = getInstrumentBySymbol(state.activeSymbol);
  document.getElementById('dash-symbol').textContent = inst?.symbol || state.activeSymbol;
  document.getElementById('dash-meta').textContent = inst ? `${inst.exchange} · ${inst.category} · Lot ${inst.lotSize}` : '';

  const pnlEl = document.getElementById('dash-pnl');
  const pnl = execEngine.dailyStats.realizedPnL;
  pnlEl.textContent = `Rs ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}`;
  pnlEl.style.color = pnl >= 0 ? 'var(--green)' : 'var(--red)';
  document.getElementById('dash-trades-today').textContent =
    `Trades: ${execEngine.dailyStats.tradesToday} / ${execEngine.riskCfg.maxDailyTrades}`;

  document.getElementById('dash-cap').textContent = `Rs ${execEngine.riskCfg.availableCapital.toLocaleString('en-IN')}`;
  document.getElementById('dash-qty-mode').textContent = `Qty Mode: ${execEngine.riskCfg.quantityMode}`;

  const res = state.lastResult;
  if (res && res.latest) {
    const L = res.latest;
    const stEl = document.getElementById('dash-st');
    stEl.textContent = `${L.supertrendDir} (${Number.isFinite(L.supertrend) ? L.supertrend.toFixed(2) : '--'})`;
    stEl.style.color = L.supertrendDir === 'BULLISH' ? 'var(--green)' : 'var(--red)';
    document.getElementById('dash-htf').textContent = `HTF 60m: ${L.htfState} · ADX: ${Number.isFinite(L.adx) ? L.adx.toFixed(1) : '--'}`;
    document.getElementById('dash-rejection').textContent =
      `Latest Bar — Long: ${L.rejectionL} (${L.scoreL}/${L.maxScore}) | Short: ${L.rejectionS} (${L.scoreS}/${L.maxScore})`;
  }

  const clBox = document.getElementById('cl-ladder-body');
  if (!state.cleanLevels || !state.cleanLevels.levels.length) {
    clBox.innerHTML = '<div style="font-size:12px;color:var(--muted);">Fetch OHLC or upload CSV to compute locked daily Clean Levels.</div>';
  } else {
    const cmp = state.ltp ?? state.lastResult?.latest?.close ?? 0;
    document.getElementById('cl-ohlc-meta').textContent = `OHLC: ${state.ohlcDate || 'Prev'} · Daily ATR14: ${state.dailyATR ? state.dailyATR.toFixed(2) : '--'}`;
    clBox.innerHTML = state.cleanLevels.levels.map((l) => `
      <div class="row" style="padding:7px 0; border-bottom:1px solid var(--border); font-size:12px;">
        <div>
          <span class="badge ${l.price >= cmp ? 'b-red' : 'b-green'}">${l.id}</span>
          <strong class="num" style="margin-left:6px;">${l.price}</strong>
          <span class="num" style="color:var(--muted);font-size:11px;">(${l.low}-${l.high})</span>
        </div>
        <div style="color:var(--muted);font-size:11px;">${l.tag}</div>
      </div>`).join('');
  }
}

function renderSignals() {
  const tbody = document.getElementById('signals-tbody');
  const sigs = state.engines.supertrend ? (state.lastResult?.signals || []) : [];
  if (!sigs.length) {
    tbody.innerHTML = '<tr><td colspan="9" style="color:var(--muted);">No confirmed Supertrend signals in current dataset.</td></tr>';
  } else {
    tbody.innerHTML = [...sigs].reverse().map((s) => {
      const dt = new Date(s.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
      const cls = s.direction === 'LONG' ? 'b-green' : 'b-red';
      const confTxt = s.levelConfluence ? s.levelConfluence.alignment.replace(/_/g, ' ') : '--';
      return `
        <tr>
          <td class="num">${dt}</td>
          <td><strong>${s.instrument}</strong></td>
          <td><span class="badge ${cls}">${s.tier} ${s.optionBias}</span></td>
          <td>${s.setup}</td>
          <td class="num">${s.quality.label}</td>
          <td style="font-size:11px;">${confTxt}</td>
          <td class="num">${s.entry} / SL ${s.sl}</td>
          <td class="num">${s.t1} / ${s.t2} / ${s.t3}</td>
          <td><button class="btn" data-exec-sig="${s.id}">Execute (${execEngine.executionMode})</button></td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-exec-sig]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sig = sigs.find((x) => x.id === btn.dataset.execSig);
        const inst = getInstrumentBySymbol(sig.instrument);
        let optQuote = null;
        if (inst.category === 'INDEX') {
          const premStr = prompt(`Index ${inst.symbol} executes via ${sig.refStrike} ${sig.optionBias} option. Enter actual option premium (Rs):`, '180');
          if (!premStr) return;
          const prem = Number(premStr);
          optQuote = {
            contractSymbol: `${inst.symbol}_${sig.refStrike}${sig.optionBias}`,
            premium: prem,
            sl: Number((prem * 0.85).toFixed(2)),
            lotSize: inst.lotSize
          };
        }
        const res = await execEngine.processConfirmedSignal(sig, inst, optQuote, sig.timestamp);
        alert(res.ok ? `Executed: ${res.action}` : `Rejected: ${res.reason}`);
        renderAll();
      });
    });
  }

  const pbEl = document.getElementById('playbook-list');
  pbEl.innerHTML = (!state.engines.cleanLevelsIntraday || !state.playbook)
    ? '<div style="font-size:12px;color:var(--muted);">Intraday Playbook disabled or awaiting daily OHLC.</div>'
    : state.playbook.setups.map((s) => `
        <div class="row" style="padding:8px 0; border-bottom:1px solid var(--border); font-size:12px;">
          <div><span class="badge ${s.direction === 'LONG' ? 'b-green' : 'b-red'}">${s.direction}</span> <strong style="margin-left:6px;">${s.title}</strong><div style="color:var(--muted);font-size:11px;">${s.confirmation} · R:R ${s.rr}</div></div>
          <div class="num" style="text-align:right;font-size:11px;">Entry ${s.entry} · SL ${s.sl}<br/>T1 ${s.t1} · T2 ${s.t2}</div>
        </div>`).join('');

  const swEl = document.getElementById('swing-list');
  swEl.innerHTML = (!state.engines.cleanLevelsSwing || !state.swings.length)
    ? '<div style="font-size:12px;color:var(--muted);">Swing Engine disabled or awaiting daily OHLC.</div>'
    : state.swings.map((s) => `
        <div class="row" style="padding:8px 0; border-bottom:1px solid var(--border); font-size:12px;">
          <div><span class="badge ${s.direction === 'LONG' ? 'b-green' : 'b-red'}">${s.direction}</span> <strong style="margin-left:6px;">${s.title}</strong><div style="color:var(--muted);font-size:11px;">${s.zone} · ${s.confirmation} · R:R ${s.rr}</div></div>
          <div class="num" style="text-align:right;font-size:11px;">Zone ${s.entryLow}–${s.entryHigh} · SL ${s.sl}<br/>TP1 ${s.tp1} · TP2 ${s.tp2}</div>
        </div>`).join('');
}

function renderOpenTrades() {
  document.getElementById('trades-rev-badge').textContent = `Auto-Reversal: ${execEngine.autoReversalEnabled ? 'ON' : 'OFF'}`;
  const openBox = document.getElementById('open-trades-list');
  const open = tradeManager.getOpenTrades();
  if (!open.length) {
    openBox.innerHTML = '<div style="font-size:12px;color:var(--muted);">No active positions. Execute a confirmed signal from the Signals tab.</div>';
  } else {
    openBox.innerHTML = open.map((t) => {
      const cmp = state.ltp && t.instrument === state.activeSymbol ? state.ltp : t.originalEntry;
      const upnl = tradeManager.calcUnrealizedPnL(t, cmp);
      const ms = [t.achievedMilestones.t1 ? 'T1✓' : 'T1', t.achievedMilestones.t2 ? 'T2✓' : 'T2', t.achievedMilestones.t3 ? 'T3✓' : 'T3'].join(' · ');
      return `
        <div style="padding:10px; border:1px solid var(--border); border-radius:10px; margin-bottom:8px;">
          <div class="row">
            <div>
              <span class="badge ${t.executionMode === 'LIVE' ? 'b-live' : 'b-paper'}">${t.executionMode || 'PAPER'}</span>
              <span class="badge ${t.direction === 'LONG' ? 'b-green' : 'b-red'}">${t.direction}</span>
              <strong style="margin-left:4px;">${t.instrument}</strong>
              <span class="badge b-amber">${t.status}</span>
            </div>
            <div class="num" style="font-weight:800; color:${upnl >= 0 ? 'var(--green)' : 'var(--red)'};">uP&amp;L: Rs ${upnl >= 0 ? '+' : ''}${upnl}</div>
          </div>
          <div class="num" style="font-size:11.5px; color:var(--muted); margin-top:6px;">
            Entry: ${t.originalEntry} · Qty: ${t.remainingQuantity}/${t.executedQuantity} (${t.quantityMode || 'FIXED'}) · Current SL: <strong>${t.currentSL}</strong><br/>
            Targets: T1 ${t.targets.t1} | T2 ${t.targets.t2} | T3 ${t.targets.t3} · ${ms}
          </div>
          <div class="row" style="margin-top:8px;">
            <input type="number" step="0.05" class="inp num" style="max-width:150px;" data-tick-inp="${t.tradeId}" value="${cmp}" />
            <div style="display:flex; gap:6px;">
              <button class="btn btn-ghost" data-tick-btn="${t.tradeId}">Evaluate Tick</button>
              <button class="btn btn-red" data-exit-btn="${t.tradeId}">Exit Position</button>
            </div>
          </div>
        </div>`;
    }).join('');

    openBox.querySelectorAll('[data-tick-btn]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.tickBtn;
        const val = Number(openBox.querySelector(`[data-tick-inp="${id}"]`).value);
        tradeManager.updateMarketPrice(id, val);
        renderAll();
      });
    });

    openBox.querySelectorAll('[data-exit-btn]').forEach((b) => {
      b.addEventListener('click', async () => {
        const id = b.dataset.exitBtn;
        const val = Number(openBox.querySelector(`[data-tick-inp="${id}"]`).value);
        await execEngine.exitPosition(id, val, 'MANUAL_EXIT');
        renderAll();
      });
    });
  }

  const closed = tradeManager.getClosedTrades();
  document.getElementById('closed-trades-list').innerHTML = closed.length
    ? closed.slice(0, 20).map((t) => {
        const net = t.netPnL ?? t.realizedPnL;
        return `
          <div class="row" style="padding:6px 0; border-bottom:1px solid var(--border); font-size:12px;">
            <div><span class="badge ${t.executionMode === 'LIVE' ? 'b-live' : 'b-paper'}">${t.executionMode || 'PAPER'}</span> <strong>${t.instrument}</strong> · ${t.exitReason}</div>
            <div class="num" style="color:${net >= 0 ? 'var(--green)' : 'var(--red)'};">${t.originalEntry} → ${t.exitPrice} (Net Rs ${net >= 0 ? '+' : ''}${net})</div>
          </div>`;
      }).join('')
    : '<div style="font-size:12px;color:var(--muted);">No closed trades yet.</div>';

  document.getElementById('exec-logs-list').innerHTML = execEngine.executionLogs.length
    ? execEngine.executionLogs.slice(0, 30).map((l) => `
        <div style="padding:4px 0; border-bottom:1px solid var(--border);">
          <span class="num" style="color:var(--muted);">[${new Date(l.timestamp).toLocaleTimeString('en-IN', { hour12: false })}]</span>
          <strong>[${l.mode}/${l.action}]</strong> ${l.message}
        </div>`).join('')
    : '<div style="color:var(--muted);">No execution logs yet.</div>';
}

function syncSettingsInputs() {
  const r = execEngine.riskCfg;
  document.getElementById('cfg-qty-mode').value = r.quantityMode;
  document.getElementById('cfg-capital').value = r.availableCapital;
  document.getElementById('cfg-risk-pct').value = r.maxRiskPerTradePct;
  document.getElementById('cfg-fixed-lots').value = r.globalFixedLots;
  document.getElementById('cfg-fixed-shares').value = r.globalFixedShares;
  document.getElementById('cfg-max-trades').value = r.maxDailyTrades;
  document.getElementById('cfg-max-loss').value = r.maxDailyLoss;
  document.getElementById('cfg-max-open').value = r.maxOpenPositions;
  document.getElementById('cfg-auto-rev').checked = execEngine.autoReversalEnabled;
  document.getElementById('inp-worker').value = state.workerUrl;
}

document.getElementById('btn-save-risk').addEventListener('click', () => {
  execEngine.riskCfg.quantityMode = document.getElementById('cfg-qty-mode').value;
  execEngine.riskCfg.availableCapital = Number(document.getElementById('cfg-capital').value) || 200000;
  execEngine.riskCfg.availableMargin = execEngine.riskCfg.availableCapital;
  execEngine.riskCfg.maxRiskPerTradePct = Number(document.getElementById('cfg-risk-pct').value) || 1.5;
  execEngine.riskCfg.globalFixedLots = Number(document.getElementById('cfg-fixed-lots').value) || 1;
  execEngine.riskCfg.globalFixedShares = Number(document.getElementById('cfg-fixed-shares').value) || 10;
  execEngine.riskCfg.maxDailyTrades = Number(document.getElementById('cfg-max-trades').value) || 6;
  execEngine.riskCfg.maxDailyLoss = Number(document.getElementById('cfg-max-loss').value) || 6000;
  execEngine.riskCfg.maxOpenPositions = Number(document.getElementById('cfg-max-open').value) || 3;
  execEngine.autoReversalEnabled = document.getElementById('cfg-auto-rev').checked;
  execEngine.paperAdapter.riskCfg = execEngine.riskCfg;
  execEngine.saveConfig();
  renderAll();
  alert('Quantity & Risk settings saved.');
});

// Emergency & Mode Buttons
document.getElementById('btn-emg-pause').addEventListener('click', () => { execEngine.pauseAutomation(); renderAll(); });
document.getElementById('btn-emg-resume').addEventListener('click', () => { execEngine.resumeAutomation(); renderAll(); });
document.getElementById('btn-emg-cancel').addEventListener('click', async () => { await execEngine.cancelAllPendingOrders(); renderAll(); });
document.getElementById('btn-emg-exit-all').addEventListener('click', async () => {
  if (!confirm('Exit ALL open positions immediately?')) return;
  await execEngine.exitAllPositions((t) => t.originalEntry);
  renderAll();
});
document.getElementById('btn-emg-kill-live').addEventListener('click', () => { execEngine.disableLiveMode(); renderAll(); });
document.getElementById('btn-switch-paper').addEventListener('click', () => { execEngine.disableLiveMode(); renderAll(); });
document.getElementById('btn-activate-live').addEventListener('click', () => {
  if (!state.workerUrl) { alert('Configure your Cloudflare Worker URL first.'); return; }
  const ok = confirm('WARNING: Activate LIVE broker execution? Real orders will route via your Cloudflare Worker.');
  if (ok) { execEngine.enableLiveMode(true); renderAll(); }
});

function runUnifiedEvaluation(inst, ltfBars, htfBars, dailyBars, ltp) {
  state.ltp = ltp ?? ltfBars[ltfBars.length - 1]?.close ?? null;
  const completed = selectCompletedDailyBar(dailyBars);
  if (completed && completed.prevBar) {
    state.ohlcDate = completed.ohlcDate;
    state.dailyATR = computeDailyATR14(dailyBars, state.ltp || completed.prevBar.close);
    state.cleanLevels = computeCleanLevels(completed.prevBar, completed.todayOpen, { levelDecimals: inst.levelDecimals ?? 0 });
    const refCmp = state.ltp || completed.prevBar.close;
    state.playbook = buildIntradayPlaybook(state.cleanLevels.levels, refCmp, state.dailyATR, inst.precision ?? 2);
    state.swings = buildSwingSetups(state.cleanLevels.levels, refCmp, state.dailyATR, inst.precision ?? 2);
  }
  const stRes = evaluateSupertrendStrategy(inst, ltfBars, htfBars);
  if (state.cleanLevels) {
    stRes.signals.forEach((s) => { s.levelConfluence = evaluateLevelConfluence(s, state.cleanLevels.levels, state.dailyATR); });
  }
  state.lastResult = stRes;
  renderAll();
}

document.getElementById('btn-run-fetch').addEventListener('click', async () => {
  if (!state.workerUrl) { alert('Configure your Cloudflare Worker URL in Settings, or upload a TradingView CSV.'); return; }
  const inst = getInstrumentBySymbol(state.activeSymbol);
  if (!inst?.yahoo) { alert('Select an Index or Stock for Worker OHLC.'); return; }
  const btn = document.getElementById('btn-run-fetch');
  btn.textContent = 'Fetching...'; btn.disabled = true;
  try {
    const [ltf, htf, daily] = await Promise.all([
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '5m', '5d'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '60m', '1mo'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '1d', '3mo')
    ]);
    state.dataSource = ltf.source;
    runUnifiedEvaluation(inst, ltf.bars, htf.bars, daily.bars, ltf.ltp);
  } catch (err) { alert(`Fetch error: ${err.message}`); }
  finally { btn.textContent = 'Fetch & Evaluate'; btn.disabled = false; }
});

document.getElementById('btn-validate-csv').addEventListener('click', async () => {
  const file = document.getElementById('csv-file').files?.[0];
  if (!file) { alert('Select a TradingView CSV file first.'); return; }
  try {
    const { bars } = parseTradingViewCSV(await file.text());
    const inst = getInstrumentBySymbol(state.activeSymbol) || { symbol: state.activeSymbol, category: 'INDEX', precision: 2, levelDecimals: 0 };
    state.dataSource = 'CSV_VALIDATION';
    runUnifiedEvaluation(inst, bars, resampleToHTF(bars, 60), resampleToDaily(bars), bars[bars.length - 1]?.close);
    document.getElementById('csv-validation-out').innerHTML =
      `<strong>Validated ${bars.length} bars</strong>. Found <strong>${state.lastResult.signals.length}</strong> Supertrend signals &amp; 6 Clean Levels.`;
  } catch (err) { document.getElementById('csv-validation-out').textContent = `CSV Error: ${err.message}`; }
});

document.getElementById('btn-save-worker').addEventListener('click', () => {
  state.workerUrl = document.getElementById('inp-worker').value.trim();
  localStorage.setItem('st_worker_url', state.workerUrl);
  tradeManager.setWorkerUrl(state.workerUrl);
  execEngine.liveAdapter.workerUrl = state.workerUrl.replace(/\/+$/, '');
  alert('Worker URL saved.');
});

['supertrend', 'cleanLevelsIntraday', 'cleanLevelsSwing'].forEach((key) => {
  const el = document.getElementById(`eng-${key}`);
  if (!el) return;
  el.checked = Boolean(state.engines[key]);
  el.addEventListener('change', () => {
    state.engines[key] = el.checked;
    localStorage.setItem('st_engines', JSON.stringify(state.engines));
    renderSignals();
  });
});

function renderInstrumentSearch(q = '') {
  const el = document.getElementById('inst-search-results');
  el.innerHTML = searchInstruments(q).map((i) => {
    const inWL = state.watchlist.includes(i.symbol);
    return `<div class="row" style="padding:8px 0; border-bottom:1px solid var(--border);">
      <div><strong>${i.symbol}</strong><div style="font-size:11px;color:var(--muted);">${i.name} · ${i.exchange} · ${i.category} · Lot ${i.lotSize}</div></div>
      <button class="btn ${inWL ? 'btn-ghost' : ''}" data-toggle-wl="${i.symbol}">${inWL ? 'Remove' : '+ Watchlist'}</button>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-toggle-wl]').forEach((b) => {
    b.addEventListener('click', () => {
      const sym = b.dataset.toggleWl;
      state.watchlist = state.watchlist.includes(sym) ? state.watchlist.filter((s) => s !== sym) : [...state.watchlist, sym];
      localStorage.setItem('st_watchlist', JSON.stringify(state.watchlist));
      renderWatchlist(); renderInstrumentSearch(document.getElementById('inp-inst-search').value);
    });
  });
}
document.getElementById('inp-inst-search').addEventListener('input', (e) => renderInstrumentSearch(e.target.value));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; document.getElementById('btn-install').classList.remove('hidden'); });
document.getElementById('btn-install').addEventListener('click', async () => { if (!deferredPrompt) return; deferredPrompt.prompt(); deferredPrompt = null; document.getElementById('btn-install').classList.add('hidden'); });

function renderAll() {
  renderHeader();
  renderWatchlist();
  renderDashboard();
  renderSignals();
  renderOpenTrades();
}

tradeManager.restoreAndReconcile().then(() => {
  syncSettingsInputs();
  renderAll();
  renderInstrumentSearch();
});


// ---------- Phase 4: Notification Manager & Worker Health Wiring ----------
function showToast(rec) {
  const bar = document.getElementById('toast-bar');
  if (!bar) return;
  const el = document.createElement('div');
  el.style.cssText = 'background:#0F172A;color:#F8FAFC;padding:10px 12px;border-radius:10px;font-size:12px;box-shadow:0 8px 20px rgba(0,0,0,0.2);';
  el.innerHTML = `<strong>${rec.title}</strong><div style="opacity:0.85;margin-top:2px;">${rec.body}</div>`;
  bar.prepend(el);
  setTimeout(() => el.remove(), 4500);
}

const notifMgr = new NotificationManager({
  workerUrl: state.workerUrl,
  onInApp: showToast
});

function syncNotifUI() {
  document.getElementById('notif-inapp').checked = notifMgr.prefs.inAppEnabled;
  document.getElementById('notif-tg').checked = notifMgr.prefs.telegramEnabled;
  document.getElementById('notif-tg-chat').value = notifMgr.prefs.telegramChatId || '';
  document.getElementById('notif-email').checked = notifMgr.prefs.emailEnabled;
  document.getElementById('notif-email-to').value = notifMgr.prefs.emailTo || '';
}
syncNotifUI();

document.getElementById('btn-enable-push')?.addEventListener('click', async () => {
  const res = await notifMgr.requestPushPermission();
  alert(res.ok ? 'Browser Push Notifications enabled!' : `Push not enabled: ${res.reason || res.permission}`);
});

document.getElementById('btn-save-notif')?.addEventListener('click', () => {
  notifMgr.setWorkerConfig(state.workerUrl);
  notifMgr.savePrefs({
    inAppEnabled: document.getElementById('notif-inapp').checked,
    telegramEnabled: document.getElementById('notif-tg').checked,
    telegramChatId: document.getElementById('notif-tg-chat').value.trim(),
    emailEnabled: document.getElementById('notif-email').checked,
    emailTo: document.getElementById('notif-email-to').value.trim()
  });
  alert('Notification preferences saved.');
});

document.getElementById('btn-test-notif')?.addEventListener('click', async () => {
  notifMgr.setWorkerConfig(state.workerUrl);
  const res = await notifMgr.notify({
    eventId: `TEST_${Date.now()}`,
    type: 'NEW_SIGNAL',
    title: 'Supertrend Pro Test Alert',
    body: `Channels active for ${state.activeSymbol} (${execEngine.executionMode} mode).`
  });
  if (!res.ok) alert(`Notification skipped: ${res.reason}`);
});

document.getElementById('btn-worker-health')?.addEventListener('click', async () => {
  const out = document.getElementById('worker-health-out');
  if (!state.workerUrl) { out.textContent = 'Set Cloudflare Worker URL first.'; return; }
  out.textContent = 'Checking Worker health...';
  try {
    const r = await fetch(`${state.workerUrl.replace(/\/+$/, '')}/api/health`);
    const d = await r.json();
    out.textContent = `Worker OK | D1: ${d.d1Bound} | Telegram: ${d.telegramConfigured} | Email: ${d.emailConfigured} | Broker: ${d.brokerConfigured}`;
  } catch (err) {
    out.textContent = `Worker health check failed: ${err.message}`;
  }
});
