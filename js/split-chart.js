// js/split-chart.js — Lazy-Loaded Desktop Dual-Chart Split View Controller (v4.5.0)
// Loaded on-demand via dynamic import() ONLY when the user toggles Split 2x on desktop/tablet.
// Zero memory or tick overhead when closed!

import { WorkstationChart } from './chart-engine.js';

export class SplitChartController {
  constructor({
    containerEl,
    canvasEl,
    legendEl,
    symSelectEl,
    tfGroupEl,
    recomputeIndicatorsFn = null,
    onRequestData = null
  }) {
    this.containerEl = containerEl;
    this.canvasEl = canvasEl;
    this.legendEl = legendEl;
    this.symSelectEl = symSelectEl;
    this.tfGroupEl = tfGroupEl;
    this.onRequestData = onRequestData;
    this.active = false;
    this.symbol = 'NIFTY';
    this.timeframe = '1m';
    this.chart = new WorkstationChart(canvasEl, legendEl);
    if (typeof recomputeIndicatorsFn === 'function') {
      this.chart.setIndicatorRecomputer(recomputeIndicatorsFn);
    }
    this._bound = false;
    this._bindControls();
  }

  _bindControls() {
    if (this._bound) return;
    this._bound = true;
    if (this.symSelectEl) {
      this.symSelectEl.addEventListener('change', (e) => {
        this.symbol = e.target.value;
        if (typeof this.onRequestData === 'function') this.onRequestData(this.symbol, this.timeframe, true);
      });
    }
    if (this.tfGroupEl) {
      this.tfGroupEl.querySelectorAll('[data-split-tf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.timeframe = btn.dataset.splitTf || '1m';
          this._syncTfButtons();
          if (typeof this.onRequestData === 'function') this.onRequestData(this.symbol, this.timeframe, true);
        });
      });
    }
  }

  _syncTfButtons() {
    if (!this.tfGroupEl) return;
    this.tfGroupEl.querySelectorAll('[data-split-tf]').forEach((b) => {
      b.classList.toggle('on', b.dataset.splitTf === this.timeframe);
    });
  }

  populateSymbols(symbols = [], preferredSymbol = null) {
    if (!this.symSelectEl) return;
    const prev = preferredSymbol || this.symbol;
    this.symSelectEl.innerHTML = symbols
      .map((s) => `<option value="${s.symbol}">${s.symbol}</option>`)
      .join('');
    if (symbols.some((s) => s.symbol === prev)) {
      this.symbol = prev;
      this.symSelectEl.value = prev;
    } else if (symbols.length) {
      this.symbol = symbols[0].symbol;
      this.symSelectEl.value = this.symbol;
    }
    this._syncTfButtons();
  }

  setActive(isOn, { symbol = null, timeframe = null, overlays = null, chartType = 'candles' } = {}) {
    this.active = Boolean(isOn);
    if (symbol) this.symbol = symbol;
    if (timeframe) this.timeframe = timeframe;
    if (this.containerEl) this.containerEl.classList.toggle('hidden', !this.active);
    if (this.symSelectEl && this.symbol) this.symSelectEl.value = this.symbol;
    this._syncTfButtons();
    if (overlays) {
      Object.entries(overlays).forEach(([k, v]) => { this.chart.overlays[k] = Boolean(v); });
    }
    this.chart.setChartType(chartType || 'candles');
    if (this.active) {
      setTimeout(() => this.chart.render(), 40);
    }
  }

  syncData(payload) {
    if (!this.active || !payload) return;
    this.chart.setData(payload);
  }

  handleLiveTick(symbol, ltp, isMarketOpen = true) {
    if (!this.active || symbol !== this.symbol || !Number.isFinite(ltp)) return;
    this.chart.updateLiveTick(ltp, Date.now(), isMarketOpen);
  }
}
