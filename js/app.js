// js/app.js
import { evaluateSupertrendStrategy } from './strategy-supertrend.js';
import {
  getInstrumentBySymbol,
  searchInstruments,
  fetchWorkerOHLC,
  parseTradingViewCSV,
  resampleToHTF
} from './market-data.js';

const state = {
  workerUrl: localStorage.getItem('st_worker_url') || '',
  watchlist: JSON.parse(localStorage.getItem('st_watchlist') || '["NIFTY","BANKNIFTY","HDFCBANK"]'),
  activeSymbol: 'NIFTY',
  lastResult: null,
  dataSource: 'AWAITING DATA'
};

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
      renderDashboard();
      renderWatchlist();
    });
  });
}

function renderDashboard() {
  const inst = getInstrumentBySymbol(state.activeSymbol);
  document.getElementById('dash-symbol').textContent = inst?.symbol || state.activeSymbol;
  document.getElementById('dash-meta').textContent = inst
    ? `${inst.exchange} · ${inst.category} · Lot ${inst.lotSize}`
    : '';
  document.getElementById('hdr-data-status').textContent = `Phase 1 · Feed: ${state.dataSource}`;

  const res = state.lastResult;
  if (!res || !res.latest) return;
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

function renderSignals() {
  const tbody = document.getElementById('signals-tbody');
  const sigs = state.lastResult?.signals || [];
  if (!sigs.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="color:var(--muted);">No confirmed signals in current dataset.</td></tr>';
    return;
  }
  tbody.innerHTML = [...sigs].reverse().map((s) => {
    const dt = new Date(s.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
    const cls = s.direction === 'LONG' ? 'b-green' : 'b-red';
    return `
      <tr>
        <td class="num">${dt}</td>
        <td><strong>${s.instrument}</strong></td>
        <td><span class="badge ${cls}">${s.tier} ${s.optionBias}</span></td>
        <td>${s.setup}</td>
        <td class="num">${s.quality.label}</td>
        <td class="num">${s.entry}</td>
        <td class="num">${s.sl}</td>
        <td class="num">${s.t1} / ${s.t2} / ${s.t3}</td>
      </tr>`;
  }).join('');
}

document.getElementById('btn-run-fetch').addEventListener('click', async () => {
  if (!state.workerUrl) {
    alert('Configure your Cloudflare Worker URL in Settings, or upload a TradingView CSV for Phase 1 validation.');
    return;
  }
  const inst = getInstrumentBySymbol(state.activeSymbol);
  if (!inst?.yahoo) {
    alert('Direct option chain / broker OHLC feed is added in Phase 3. Select an Index or Stock for Worker OHLC.');
    return;
  }
  const btn = document.getElementById('btn-run-fetch');
  btn.textContent = 'Fetching...';
  btn.disabled = true;
  try {
    const [ltf, htf] = await Promise.all([
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '5m', '5d'),
      fetchWorkerOHLC(state.workerUrl, inst.yahoo, '60m', '1mo')
    ]);
    state.dataSource = ltf.source;
    state.lastResult = evaluateSupertrendStrategy(inst, ltf.bars, htf.bars);
    renderDashboard();
    renderSignals();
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
    const inst = getInstrumentBySymbol(state.activeSymbol) || { symbol: state.activeSymbol, category: 'INDEX', precision: 2 };
    state.dataSource = 'CSV_VALIDATION';
    state.lastResult = evaluateSupertrendStrategy(inst, bars, htfBars);
    renderDashboard();
    renderSignals();
    document.getElementById('csv-validation-out').innerHTML =
      `<strong>Validated ${bars.length} bars</strong> (HTF 60m resampled: ${htfBars.length} bars). Found <strong>${state.lastResult.signals.length}</strong> confirmed signals. Open the <em>Signals</em> tab to compare with TradingView.`;
  } catch (err) {
    document.getElementById('csv-validation-out').textContent = `CSV Error: ${err.message}`;
  }
});

document.getElementById('inp-worker').value = state.workerUrl;
document.getElementById('btn-save-worker').addEventListener('click', () => {
  state.workerUrl = document.getElementById('inp-worker').value.trim();
  localStorage.setItem('st_worker_url', state.workerUrl);
  alert('Worker URL saved.');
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

renderWatchlist();
renderDashboard();
renderInstrumentSearch();
