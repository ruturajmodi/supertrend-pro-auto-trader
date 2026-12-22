// js/app.js — Phase 1 + Phase 2 Unified Controller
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
  document.getElementById('dash-meta').textContent = inst
    ? `${inst.exchange} · ${inst.category} · Lot ${inst.lotSize}`
    : '';
  document.getElementById('hdr-data-status').textContent =
    `Phase 2 · Feed: ${state.dataSource} · Store: ${tradeManager.persistenceSource}`;

  const res = state.lastResult;
  if (res && res.latest) {
    const L = res.latest;
    const stEl = document.getElementById('dash-st');
    stEl.textContent = `${L.supertrendDir} (${Number.isFinite(L.supertrend) ? L.supertrend.toFixed(2) : '--'})`;
    stEl.style.color = L.supertrendDir === 'BULLISH' ? 'var(--green)' : 'var(--red)';
    document.getElementById('dash-htf').textContent = `HTF 60m: ${L.htfState} · VWAP: ${L.vwapState}`;
    document.getElementById('dash-adx').textContent = Number.isFinite(L.adx) ? L.adx.toFixed(1) : '--';
    document.getElementById('dash-atr').textContent = `ATR: ${Number.isFinite(L.atr) ? L.atr.toFixed(2) : '--'} (${L.atrState})`;
    document.getElementById('dash-sig-count').textContent = String(res.signals.length);
    document.getElementById('dash-warmup').textContent = res.warmedUp
      ? `Warmed up (${res.barsEvaluated} bars)`
      : `Needs >= 205 bars (has ${res.barsEvaluated})`;
    document.getElementById('dash-rejection').textContent =
      `Latest Bar — Long: ${L.rejectionL} (${L.scoreL}/${L.maxScore}) | Short: ${L.rejectionS} (${L.scoreS}/${L.maxScore})`;
  }

  // Render Clean Levels 6-Level Ladder Card
  const clBox = document.getElementById('cl-ladder-body');
  if (!state.cleanLevels || !state.cleanLevels.levels.length) {
    clBox.innerHTML = '<div style="font-size:12px;color:var(--muted);">Fetch OHLC or upload CSV to compute locked daily Clean Levels.</div>';
  } else {
    const cmp = state.ltp ?? state.lastResult?.latest?.close ?? 0;
    document.getElementById('cl-ohlc-meta').textContent =
      `OHLC: ${state.ohlcDate || 'Prev'} · Daily ATR14: ${state.dailyATR ? state.dailyATR.toFixed(2) : '--'}`;
    clBox.innerHTML = state.cleanLevels.levels.map((l) => {
      const isRes = l.price >= cmp;
      const cls = isRes ? 'b-red' : 'b-green';
      return `
        <div class="row" style="padding:7px 0; border-bottom:1px solid var(--border); font-size:12px;">
          <div>
            <span class="badge ${cls}">${l.id}</span>
            <strong class="num" style="margin-left:6px;">${l.price}</strong>
            <span class="num" style="color:var(--muted);font-size:11px;">(${l.low}-${l.high})</span>
          </div>
          <div style="color:var(--muted);font-size:11px;">${l.tag}</div>
        </div>`;
    }).join('');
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
          <td><button class="btn btn-ghost" data-paper-sig="${s.id}">Track Trade</button></td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-paper-sig]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sig = sigs.find((x) => x.id === btn.dataset.paperSig);
        if (!sig) return;
        const inst = getInstrumentBySymbol(sig.instrument);
        const qty = inst?.lotSize || 1;
        const res = tradeManager.openTradeFromSignal(sig, qty);
        alert(res.ok ? `Trade Manager: ${res.action}` : `Rejected: ${res.reason}`);
        renderOpenTrades();
      });
    });
  }

  // Intraday Playbook & Swing Setups
  const pbEl = document.getElementById('playbook-list');
  if (!state.engines.cleanLevelsIntraday || !state.playbook) {
    pbEl.innerHTML = '<div style="font-size:12px;color:var(--muted);">Intraday Playbook disabled or awaiting daily OHLC.</div>';
  } else {
    pbEl.innerHTML = state.playbook.setups.map((s) => `
      <div class="row" style="padding:8px 0; border-bottom:1px solid var(--border); font-size:12px;">
        <div>
          <span class="badge ${s.direction === 'LONG' ? 'b-green' : 'b-red'}">${s.direction}</span>
          <strong style="margin-left:6px;">${s.title}</strong>
          <div style="color:var(--muted);font-size:11px;">${s.confirmation} · R:R ${s.rr}</div>
        </div>
        <div class="num" style="text-align:right;font-size:11px;">
          Entry ${s.entry} · SL ${s.sl}<br/>T1 ${s.t1} · T2 ${s.t2}
        </div>
      </div>`).join('');
  }

  const swEl = document.getElementById('swing-list');
  if (!state.engines.cleanLevelsSwing || !state.swings.length) {
    swEl.innerHTML = '<div style="font-size:12px;color:var(--muted);">Swing Engine disabled or awaiting daily OHLC.</div>';
  } else {
    swEl.innerHTML = state.swings.map((s) => `
      <div class="row" style="padding:8px 0; border-bottom:1px solid var(--border); font-size:12px;">
        <div>
          <span class="badge ${s.direction === 'LONG' ? 'b-green' : 'b-red'}">${s.direction}</span>
          <strong style="margin-left:6px;">${s.title}</strong>
          <div style="color:var(--muted);font-size:11px;">${s.zone} · ${s.confirmation} · R:R ${s.rr}</div>
        </div>
        <div class="num" style="text-align:right;font-size:11px;">
          Zone ${s.entryLow}–${s.entryHigh} · SL ${s.sl}<br/>TP1 ${s.tp1} · TP2 ${s.tp2}
        </div>
      </div>`).join('');
  }
}

function renderOpenTrades() {
  const openBox = document.getElementById('open-trades-list');
  const open = tradeManager.getOpenTrades();
  if (!open.length) {
    openBox.innerHTML = '<div style="font-size:12px;color:var(--muted);">No active trades. Click "Track Trade" on any confirmed signal in the Signals tab.</div>';
  } else {
    openBox.innerHTML = open.map((t) => {
      const cmp = state.ltp ?? t.originalEntry;
      const upnl = tradeManager.calcUnrealizedPnL(t, cmp);
      const ms = [t.achievedMilestones.t1 ? 'T1✓' : 'T1', t.achievedMilestones.t2 ? 'T2✓' : 'T2', t.achievedMilestones.t3 ? 'T3✓' : 'T3'].join(' · ');
      return `
        <div style="padding:10px; border:1px solid var(--border); border-radius:10px; margin-bottom:8px;">
          <div class="row">
            <div>
              <span class="badge ${t.direction === 'LONG' ? 'b-green' : 'b-red'}">${t.direction}</span>
              <strong style="margin-left:6px;">${t.instrument}</strong>
              <span class="badge b-amber" style="margin-left:4px;">${t.status}</span>
            </div>
            <div class="num" style="font-weight:800; color:${upnl >= 0 ? 'var(--green)' : 'var(--red)'};">
              uP&amp;L: ${upnl >= 0 ? '+' : ''}${upnl}
            </div>
          </div>
          <div class="num" style="font-size:11.5px; color:var(--muted); margin-top:6px;">
            Entry: ${t.originalEntry} · Qty: ${t.remainingQuantity}/${t.executedQuantity} · Current SL: <strong>${t.currentSL}</strong> (Init ${t.initialSL})<br/>
            Targets: T1 ${t.targets.t1} | T2 ${t.targets.t2} | T3 ${t.targets.t3} · Milestones: ${ms}
          </div>
          <div class="row" style="margin-top:8px;">
            <input type="number" step="0.05" placeholder="Simulate Tick Price" class="inp num" style="max-width:160px;" data-tick-inp="${t.tradeId}" value="${cmp}" />
            <div style="display:flex; gap:6px;">
              <button class="btn btn-ghost" data-tick-btn="${t.tradeId}">Evaluate Tick</button>
              <button class="btn" style="background:var(--red);" data-exit-btn="${t.tradeId}">Manual Exit</button>
            </div>
          </div>
        </div>`;
    }).join('');

    openBox.querySelectorAll('[data-tick-btn]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.tickBtn;
        const val = Number(openBox.querySelector(`[data-tick-inp="${id}"]`).value);
        const res = tradeManager.updateMarketPrice(id, val);
        if (!res.ok) alert(res.reason);
        renderOpenTrades();
      });
    });

    openBox.querySelectorAll('[data-exit-btn]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.exitBtn;
        const val = Number(openBox.querySelector(`[data-tick-inp="${id}"]`).value);
        tradeManager.manualExit(id, val);
        renderOpenTrades();
      });
    });
  }

  const histBox = document.getElementById('closed-trades-list');
  const closed = tradeManager.getClosedTrades();
  histBox.innerHTML = closed.length
    ? closed.slice(0, 20).map((t) => `
        <div class="row" style="padding:6px 0; border-bottom:1px solid var(--border); font-size:12px;">
          <div><strong>${t.instrument}</strong> (${t.direction}) · ${t.exitReason}</div>
          <div class="num" style="color:${t.realizedPnL >= 0 ? 'var(--green)' : 'var(--red)'};">
            ${t.originalEntry} → ${t.exitPrice} (${t.realizedPnL >= 0 ? '+' : ''}${t.realizedPnL})
          </div>
        </div>`).join('')
    : '<div style="font-size:12px;color:var(--muted);">No closed trades yet.</div>';
}

function runUnifiedEvaluation(inst, ltfBars, htfBars, dailyBars, ltp) {
  state.ltp = ltp ?? ltfBars[ltfBars.length - 1]?.close ?? null;

  // 1. Clean Levels Engine (completed historical daily session)
  const completed = selectCompletedDailyBar(dailyBars);
  if (completed && completed.prevBar) {
    state.ohlcDate = completed.ohlcDate;
    state.dailyATR = computeDailyATR14(dailyBars, state.ltp || completed.prevBar.close);
    state.cleanLevels = computeCleanLevels(completed.prevBar, completed.todayOpen, {
      levelDecimals: inst.levelDecimals ?? 0
    });
    const refCmp = state.ltp || completed.prevBar.close;
    state.playbook = buildIntradayPlaybook(state.cleanLevels.levels, refCmp, state.dailyATR, inst.precision ?? 2);
    state.swings = buildSwingSetups(state.cleanLevels.levels, refCmp, state.dailyATR, inst.precision ?? 2);
  }

  // 2. Primary Supertrend Strategy Engine (unmodified conditions)
  const stRes = evaluateSupertrendStrategy(inst, ltfBars, htfBars);
  if (state.cleanLevels) {
    stRes.signals.forEach((s) => {
      s.levelConfluence = evaluateLevelConfluence(s, state.cleanLevels.levels, state.dailyATR);
    });
  }
  state.lastResult = stRes;

  // 3. Reconcile open trades on this instrument with latest LTP
  const activeTrade = tradeManager.getActiveTradeForInstrument(inst.symbol);
  if (activeTrade && Number.isFinite(state.ltp)) {
    tradeManager.updateMarketPrice(activeTrade.tradeId, state.ltp);
  }
  renderAll();
}

document.getElementById('btn-run-fetch').addEventListener('click', async () => {
  if (!state.workerUrl) {
    alert('Configure your Cloudflare Worker URL in Settings, or upload a TradingView CSV.');
    return;
  }
  const inst = getInstrumentBySymbol(state.activeSymbol);
  if (!inst?.yahoo) {
    alert('Select an Index or Stock for Worker OHLC (broker option feeds arrive in Phase 3).');
    return;
  }
  const btn = document.getElementById('btn-run-fetch');
  btn.textContent = 'Fetching...';
  btn.disabled = true;
  try {
    const [ltf, htf, daily] = await Promise.all([
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '5m', '5d'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '60m', '1mo'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '1d', '3mo')
    ]);
    state.dataSource = ltf.source;
    runUnifiedEvaluation(inst, ltf.bars, htf.bars, daily.bars, ltf.ltp);
  } catch (err) {
    alert(`Fetch error: ${err.message}`);
  } finally {
    btn.textContent = 'Fetch & Evaluate';
    btn.disabled = false;
  }
});

document.getElementById('btn-validate-csv').addEventListener('click', async () => {
  const file = document.getElementById('csv-file').files?.[0];
  if (!file) { alert('Select a TradingView CSV file first.'); return; }
  try {
    const text = await file.text();
    const { bars } = parseTradingViewCSV(text);
    const htfBars = resampleToHTF(bars, 60);
    const dailyBars = resampleToDaily(bars);
    const inst = getInstrumentBySymbol(state.activeSymbol) || { symbol: state.activeSymbol, category: 'INDEX', precision: 2, levelDecimals: 0 };
    state.dataSource = 'CSV_VALIDATION';
    runUnifiedEvaluation(inst, bars, htfBars, dailyBars, bars[bars.length - 1]?.close);
    document.getElementById('csv-validation-out').innerHTML =
      `<strong>Validated ${bars.length} bars</strong> (Daily sessions: ${dailyBars.length}). Found <strong>${state.lastResult.signals.length}</strong> Supertrend signals &amp; 6 Clean Levels.`;
  } catch (err) {
    document.getElementById('csv-validation-out').textContent = `CSV Error: ${err.message}`;
  }
});

// Settings: Worker, Engine Toggles, Instrument Search
document.getElementById('inp-worker').value = state.workerUrl;
document.getElementById('btn-save-worker').addEventListener('click', () => {
  state.workerUrl = document.getElementById('inp-worker').value.trim();
  localStorage.setItem('st_worker_url', state.workerUrl);
  tradeManager.setWorkerUrl(state.workerUrl);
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
  const results = searchInstruments(q);
  const el = document.getElementById('inst-search-results');
  el.innerHTML = results.map((i) => {
    const inWL = state.watchlist.includes(i.symbol);
    return `
      <div class="row" style="padding:8px 0; border-bottom:1px solid var(--border);">
        <div>
          <strong>${i.symbol}</strong>
          <div style="font-size:11px;color:var(--muted);">${i.name} · ${i.exchange} · ${i.category} · Lot ${i.lotSize}</div>
        </div>
        <button class="btn ${inWL ? 'btn-ghost' : ''}" data-toggle-wl="${i.symbol}">${inWL ? 'Remove' : '+ Watchlist'}</button>
      </div>`;
  }).join('');
  el.querySelectorAll('[data-toggle-wl]').forEach((b) => {
    b.addEventListener('click', () => {
      const sym = b.dataset.toggleWl;
      if (state.watchlist.includes(sym)) state.watchlist = state.watchlist.filter((s) => s !== sym);
      else state.watchlist.push(sym);
      localStorage.setItem('st_watchlist', JSON.stringify(state.watchlist));
      renderWatchlist();
      renderInstrumentSearch(document.getElementById('inp-inst-search').value);
    });
  });
}
document.getElementById('inp-inst-search').addEventListener('input', (e) => renderInstrumentSearch(e.target.value));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  document.getElementById('btn-install').classList.remove('hidden');
});
document.getElementById('btn-install').addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  deferredPrompt = null;
  document.getElementById('btn-install').classList.add('hidden');
});

function renderAll() {
  renderWatchlist();
  renderDashboard();
  renderSignals();
  renderOpenTrades();
}

tradeManager.restoreAndReconcile().then(() => {
  renderAll();
  renderInstrumentSearch();
});
