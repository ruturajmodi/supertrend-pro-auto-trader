// js/chart-engine.js
// Institutional Light-First HTML5 Canvas Candlestick Chart Engine
// Features: Candlesticks, Volume, Supertrend, EMA 200, EMA 21, VWAP, Clean Levels S/R,
// Signal markers, Active/Historical Trade Entry/SL/T1/T2/T3 lines, Crosshair, Zoom & Pan, Fullscreen.
// NEVER fabricates market candles.

export class WorkstationChart {
  constructor(canvas, legendEl = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.legendEl = legendEl;
    this.bars = [];
    this.series = null;
    this.cleanLevels = [];
    this.signals = [];
    this.trades = [];
    this.precision = 2;
    this.symbol = '';
    this.timeframe = '5m';
    this.overlays = {
      supertrend: true,
      ema200: true,
      ema21: true,
      vwap: true,
      cleanLevels: true,
      signals: true,
      trades: true,
      volume: true,
      grid: true
    };

    // Viewport: number of visible bars and right-offset from end
    this.visibleCount = 85;
    this.rightOffset = 0; // 0 = pinned to latest bar
    this.crosshair = null;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartOffset = 0;

    this._bindEvents();
    this._setupResize();
  }

  setData({ symbol, timeframe, bars, series, cleanLevels, signals, trades, precision = 2, resetView = false }) {
    this.symbol = symbol || '';
    this.timeframe = timeframe || '5m';
    this.bars = Array.isArray(bars) ? bars : [];
    this.series = series || null;
    this.cleanLevels = Array.isArray(cleanLevels) ? cleanLevels : [];
    this.signals = Array.isArray(signals) ? signals : [];
    this.trades = Array.isArray(trades) ? trades : [];
    this.precision = precision;
    if (resetView) {
      this.visibleCount = Math.min(90, Math.max(30, this.bars.length || 80));
      this.rightOffset = 0;
    }
    this.render();
  }

  setOverlay(key, enabled) {
    this.overlays[key] = Boolean(enabled);
    this.render();
  }

  zoom(factor) {
    if (!this.bars.length) return;
    const next = Math.round(this.visibleCount * factor);
    this.visibleCount = Math.max(20, Math.min(Math.max(40, this.bars.length), next));
    this._clampOffset();
    this.render();
  }

  resetZoom() {
    this.visibleCount = Math.min(90, Math.max(30, this.bars.length || 80));
    this.rightOffset = 0;
    this.render();
  }

  focusTimestamp(tsMs) {
    if (!this.bars.length || !Number.isFinite(tsMs)) return;
    let bestIdx = this.bars.length - 1;
    let bestDiff = Infinity;
    for (let i = 0; i < this.bars.length; i++) {
      const diff = Math.abs(this.bars[i].time - tsMs);
      if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
    }
    this.visibleCount = Math.min(70, Math.max(25, this.bars.length));
    const desiredEnd = Math.min(this.bars.length, bestIdx + Math.floor(this.visibleCount * 0.5));
    this.rightOffset = Math.max(0, this.bars.length - desiredEnd);
    this._clampOffset();
    this.render();
  }

  _clampOffset() {
    const maxOffset = Math.max(0, this.bars.length - this.visibleCount);
    this.rightOffset = Math.max(0, Math.min(maxOffset, Math.round(this.rightOffset)));
  }

  _setupResize() {
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.render());
      if (this.canvas.parentElement) this._ro.observe(this.canvas.parentElement);
    }
    window.addEventListener('resize', () => this.render());
  }

  _bindEvents() {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      if (!this.bars.length) return;
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 1.15 : 0.87);
    }, { passive: false });

    c.addEventListener('mousedown', (e) => {
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartOffset = this.rightOffset;
      c.style.cursor = 'grabbing';
    });

    window.addEventListener('mouseup', () => {
      if (this.isDragging) {
        this.isDragging = false;
        c.style.cursor = 'crosshair';
      }
    });

    c.addEventListener('mousemove', (e) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (this.isDragging && this.bars.length) {
        const dx = e.clientX - this.dragStartX;
        const plotW = Math.max(100, rect.width - 78);
        const barsPerPx = this.visibleCount / plotW;
        this.rightOffset = this.dragStartOffset + Math.round(dx * barsPerPx);
        this._clampOffset();
      }
      this.crosshair = { x, y };
      this.render();
    });

    c.addEventListener('mouseleave', () => {
      this.crosshair = null;
      this.render();
    });

    // Touch pan support for Android
    let touchX = 0;
    c.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        touchX = e.touches[0].clientX;
        this.dragStartOffset = this.rightOffset;
      }
    }, { passive: true });

    c.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1 && this.bars.length) {
        const rect = c.getBoundingClientRect();
        const dx = e.touches[0].clientX - touchX;
        const plotW = Math.max(100, rect.width - 78);
        this.rightOffset = this.dragStartOffset + Math.round(dx * (this.visibleCount / plotW));
        this._clampOffset();
        this.render();
      }
    }, { passive: true });
  }

  _fmtPrice(v) {
    if (!Number.isFinite(v)) return '--';
    return v.toFixed(this.precision);
  }

  _fmtTime(ts) {
    if (!Number.isFinite(ts)) return '--';
    const d = new Date(ts + 19800000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${dd}/${mm} ${hh}:${mi}`;
  }

  render() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = Math.max(280, parent.clientWidth);
    const height = Math.max(260, parent.clientHeight || 420);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    if (!this.bars.length) {
      ctx.fillStyle = '#64748B';
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Awaiting Market Data — Fetch via Worker, Upload TradingView CSV, or Start Demo Mode', width / 2, height / 2 - 6);
      ctx.fillStyle = '#94A3B8';
      ctx.font = '400 11.5px Inter, system-ui, sans-serif';
      ctx.fillText('Live & Paper modes never fabricate candles. Zero synthetic data outside Demo Mode.', width / 2, height / 2 + 14);
      if (this.legendEl) this.legendEl.textContent = 'No OHLC bars loaded.';
      return;
    }

    const padTop = 14;
    const padLeft = 10;
    const padRight = 76;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const volH = this.overlays.volume ? Math.round(plotH * 0.16) : 0;
    const priceH = plotH - volH - (volH ? 8 : 0);

    this._clampOffset();
    const endIdx = this.bars.length - this.rightOffset;
    const startIdx = Math.max(0, endIdx - this.visibleCount);
    const slice = this.bars.slice(startIdx, endIdx);
    if (!slice.length) return;

    // Price bounds across candles + visible indicators
    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;

    for (let k = 0; k < slice.length; k++) {
      const b = slice[k];
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
      if ((b.volume || 0) > maxVol) maxVol = b.volume || 0;
      const gi = startIdx + k;
      if (this.overlays.supertrend && this.series?.st && Number.isFinite(this.series.st[gi])) {
        minP = Math.min(minP, this.series.st[gi]);
        maxP = Math.max(maxP, this.series.st[gi]);
      }
    }

    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
      minP = slice[0].close * 0.99;
      maxP = slice[0].close * 1.01;
    }
    const padRange = (maxP - minP) * 0.08;
    minP -= padRange;
    maxP += padRange;

    const yOf = (p) => padTop + ((maxP - p) / (maxP - minP)) * priceH;
    const stepX = plotW / slice.length;
    const xOf = (k) => padLeft + (k + 0.5) * stepX;
    const candleW = Math.max(2, Math.min(14, stepX * 0.68));

    // Gridlines + Right Y-Axis
    ctx.strokeStyle = '#EEF1F5';
    ctx.lineWidth = 1;
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'left';

    const rows = 6;
    for (let r = 0; r <= rows; r++) {
      const y = Math.round(padTop + (priceH / rows) * r) + 0.5;
      if (this.overlays.grid) {
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
      }
      const pVal = maxP - ((maxP - minP) / rows) * r;
      ctx.fillText(this._fmtPrice(pVal), padLeft + plotW + 6, y + 3);
    }

    // Time X-Axis labels
    const labelEvery = Math.max(1, Math.ceil(slice.length / Math.max(4, Math.floor(plotW / 110))));
    ctx.textAlign = 'center';
    for (let k = 0; k < slice.length; k += labelEvery) {
      const x = Math.round(xOf(k)) + 0.5;
      if (this.overlays.grid) {
        ctx.strokeStyle = '#F1F5F9';
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
      }
      ctx.fillStyle = '#64748B';
      ctx.fillText(this._fmtTime(slice[k].time), x, height - 8);
    }

    // Clean Levels horizontal S/R lines
    if (this.overlays.cleanLevels && this.cleanLevels.length) {
      const cmp = this.bars[this.bars.length - 1]?.close || 0;
      for (const lv of this.cleanLevels) {
        if (lv.price < minP || lv.price > maxP) continue;
        const y = Math.round(yOf(lv.price)) + 0.5;
        const isRes = lv.price >= cmp;
        ctx.save();
        ctx.strokeStyle = isRes ? 'rgba(220, 38, 38, 0.38)' : 'rgba(5, 150, 105, 0.38)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = isRes ? '#FEF2F2' : '#ECFDF5';
        ctx.fillRect(padLeft + plotW + 2, y - 8, padRight - 4, 15);
        ctx.fillStyle = isRes ? '#B91C1C' : '#047857';
        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${lv.id} ${this._fmtPrice(lv.price)}`, padLeft + plotW + 4, y + 3);
        ctx.restore();
      }
    }

    // Active / Historical Trade Entry, SL, T1, T2, T3 horizontal lines
    if (this.overlays.trades && this.trades.length) {
      const relevant = this.trades.filter((t) => t.instrument === this.symbol || t.underlying === this.symbol);
      const activeTrade = relevant.find((t) => t.status !== 'CLOSED');
      if (activeTrade) {
        const lines = [
          { lbl: 'ENTRY', val: activeTrade.originalEntry, color: '#1D4ED8' },
          { lbl: 'SL', val: activeTrade.currentSL, color: '#DC2626' },
          { lbl: 'T1', val: activeTrade.targets?.t1, color: '#059669' },
          { lbl: 'T2', val: activeTrade.targets?.t2, color: '#047857' },
          { lbl: 'T3', val: activeTrade.targets?.t3, color: '#065F46' }
        ];
        lines.forEach((ln) => {
          if (!Number.isFinite(ln.val) || ln.val < minP || ln.val > maxP) return;
          const y = Math.round(yOf(ln.val)) + 0.5;
          ctx.save();
          ctx.strokeStyle = ln.color;
          ctx.lineWidth = ln.lbl === 'SL' || ln.lbl === 'ENTRY' ? 1.4 : 1;
          ctx.setLineDash(ln.lbl === 'ENTRY' ? [] : [5, 3]);
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = ln.color;
          ctx.fillRect(padLeft + 4, y - 8, 54, 15);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`${ln.lbl}`, padLeft + 8, y + 3);
          ctx.restore();
        });
      }
    }

    // Volume histogram
    if (this.overlays.volume && volH > 0 && maxVol > 0) {
      const volBaseY = padTop + plotH;
      for (let k = 0; k < slice.length; k++) {
        const b = slice[k];
        const vh = ((b.volume || 0) / maxVol) * volH;
        const x = xOf(k) - candleW / 2;
        ctx.fillStyle = b.close >= b.open ? 'rgba(5, 150, 105, 0.22)' : 'rgba(220, 38, 38, 0.22)';
        ctx.fillRect(x, volBaseY - vh, candleW, vh);
      }
    }

    // Candlesticks
    for (let k = 0; k < slice.length; k++) {
      const b = slice[k];
      const bull = b.close >= b.open;
      const color = bull ? '#059669' : '#DC2626';
      const x = xOf(k);
      const yH = yOf(b.high);
      const yL = yOf(b.low);
      const yO = yOf(b.open);
      const yC = yOf(b.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yH);
      ctx.lineTo(Math.round(x) + 0.5, yL);
      ctx.stroke();

      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1.5, Math.abs(yC - yO));
      ctx.fillStyle = color;
      ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
    }

    // Helper for continuous indicator lines
    const drawSeries = (arr, color, widthPx = 1.4, dash = []) => {
      if (!arr) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let k = 0; k < slice.length; k++) {
        const v = arr[startIdx + k];
        if (!Number.isFinite(v) || v < minP - padRange * 2 || v > maxP + padRange * 2) {
          started = false;
          continue;
        }
        const x = xOf(k);
        const y = yOf(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    if (this.series) {
      if (this.overlays.ema200) drawSeries(this.series.emaTrend, '#334155', 1.4);
      if (this.overlays.ema21) drawSeries(this.series.emaFast, '#D97706', 1.3);
      if (this.overlays.vwap) drawSeries(this.series.vwap, '#7C3AED', 1.2, [3, 3]);

      // Supertrend (color-segmented by direction)
      if (this.overlays.supertrend && this.series.st && this.series.dir) {
        ctx.lineWidth = 2;
        for (let k = 1; k < slice.length; k++) {
          const g0 = startIdx + k - 1;
          const g1 = startIdx + k;
          const v0 = this.series.st[g0];
          const v1 = this.series.st[g1];
          const d0 = this.series.dir[g0];
          const d1 = this.series.dir[g1];
          if (!Number.isFinite(v0) || !Number.isFinite(v1) || d0 !== d1) continue;
          ctx.strokeStyle = d1 < 0 ? '#059669' : '#DC2626';
          ctx.beginPath();
          ctx.moveTo(xOf(k - 1), yOf(v0));
          ctx.lineTo(xOf(k), yOf(v1));
          ctx.stroke();
        }
      }
    }

    // Confirmed Signal Markers
    if (this.overlays.signals && this.signals.length) {
      for (const s of this.signals) {
        const idx = Number.isInteger(s.barIndex) ? s.barIndex : this.bars.findIndex((b) => b.time === s.timestamp);
        if (idx < startIdx || idx >= endIdx) continue;
        const k = idx - startIdx;
        const b = slice[k];
        const x = xOf(k);
        const isLong = s.direction === 'LONG';
        const y = isLong ? Math.min(padTop + priceH - 12, yOf(b.low) + 14) : Math.max(padTop + 12, yOf(b.high) - 14);
        ctx.fillStyle = isLong ? '#059669' : '#DC2626';
        ctx.beginPath();
        if (isLong) {
          ctx.moveTo(x, y - 7);
          ctx.lineTo(x - 6, y + 4);
          ctx.lineTo(x + 6, y + 4);
        } else {
          ctx.moveTo(x, y + 7);
          ctx.lineTo(x - 6, y - 4);
          ctx.lineTo(x + 6, y - 4);
        }
        ctx.closePath();
        ctx.fill();
        ctx.font = '700 9px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(s.tier === 'STRONG' ? '★' + s.optionBias : s.optionBias, x, isLong ? y + 14 : y - 9);
      }
    }

    // Historical Trade Markers (closed trades matching symbol)
    if (this.overlays.trades && this.trades.length) {
      const closed = this.trades.filter((t) => t.status === 'CLOSED' && (t.instrument === this.symbol || t.underlying === this.symbol));
      for (const t of closed) {
        const openTs = t.timestamps?.openedAt;
        if (!openTs) continue;
        const idx = this.bars.findIndex((b) => Math.abs(b.time - openTs) <= 5 * 60 * 1000);
        if (idx < startIdx || idx >= endIdx) continue;
        const k = idx - startIdx;
        const x = xOf(k);
        const y = yOf(t.originalEntry);
        ctx.fillStyle = '#1D4ED8';
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Last price pill on Y-axis
    const lastBar = this.bars[this.bars.length - 1];
    if (lastBar) {
      const ly = Math.max(padTop + 8, Math.min(padTop + priceH - 8, yOf(lastBar.close)));
      const bull = lastBar.close >= lastBar.open;
      ctx.fillStyle = bull ? '#059669' : '#DC2626';
      ctx.fillRect(padLeft + plotW + 1, ly - 9, padRight - 3, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(this._fmtPrice(lastBar.close), padLeft + plotW + 5, ly + 3.5);
    }

    // Crosshair & Legend update
    let inspectIdx = slice.length - 1;
    if (this.crosshair && this.crosshair.x >= padLeft && this.crosshair.x <= padLeft + plotW && this.crosshair.y >= padTop && this.crosshair.y <= padTop + plotH) {
      const cx = this.crosshair.x;
      const cy = this.crosshair.y;
      inspectIdx = Math.max(0, Math.min(slice.length - 1, Math.floor((cx - padLeft) / stepX)));
      const snapX = Math.round(xOf(inspectIdx)) + 0.5;
      const snapY = Math.round(cy) + 0.5;

      ctx.save();
      ctx.strokeStyle = '#94A3B8';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snapX, padTop);
      ctx.lineTo(snapX, padTop + plotH);
      ctx.moveTo(padLeft, snapY);
      ctx.lineTo(padLeft + plotW, snapY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Price badge on Y-axis
      if (cy <= padTop + priceH) {
        const hoverP = maxP - ((cy - padTop) / priceH) * (maxP - minP);
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(padLeft + plotW + 1, cy - 9, padRight - 3, 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(this._fmtPrice(hoverP), padLeft + plotW + 5, cy + 3.5);
      }

      // Time badge on X-axis
      const tStr = this._fmtTime(slice[inspectIdx].time);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(snapX - 42, padTop + plotH + 2, 84, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(tStr, snapX, padTop + plotH + 14);
      ctx.restore();
    }

    if (this.legendEl && slice[inspectIdx]) {
      const b = slice[inspectIdx];
      const gi = startIdx + inspectIdx;
      const stVal = this.series?.st?.[gi];
      const ema200 = this.series?.emaTrend?.[gi];
      const ema21 = this.series?.emaFast?.[gi];
      const vwap = this.series?.vwap?.[gi];
      const chg = b.close - b.open;
      const col = chg >= 0 ? '#059669' : '#DC2626';
      this.legendEl.innerHTML =
        `<strong>${this.symbol}</strong> (${this.timeframe}) ` +
        `<span style="color:#64748B">${this._fmtTime(b.time)}</span> ` +
        `O <span class="num">${this._fmtPrice(b.open)}</span> ` +
        `H <span class="num">${this._fmtPrice(b.high)}</span> ` +
        `L <span class="num">${this._fmtPrice(b.low)}</span> ` +
        `C <span class="num" style="color:${col};font-weight:700">${this._fmtPrice(b.close)}</span> ` +
        `Vol <span class="num">${(b.volume || 0).toLocaleString('en-IN')}</span>` +
        (Number.isFinite(stVal) ? ` · <span style="color:${this.series.dir[gi] < 0 ? '#059669' : '#DC2626'}">ST ${this._fmtPrice(stVal)}</span>` : '') +
        (Number.isFinite(ema21) ? ` · <span style="color:#D97706">EMA21 ${this._fmtPrice(ema21)}</span>` : '') +
        (Number.isFinite(ema200) ? ` · <span style="color:#334155">EMA200 ${this._fmtPrice(ema200)}</span>` : '') +
        (Number.isFinite(vwap) ? ` · <span style="color:#7C3AED">VWAP ${this._fmtPrice(vwap)}</span>` : '');
    }
  }
}
