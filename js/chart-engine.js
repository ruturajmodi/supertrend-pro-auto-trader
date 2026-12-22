// js/chart-engine.js — v2.1.0 Broker-Grade Adjustable Workstation Chart
// Features:
// - Chart Styles: Candles, Hollow Candles, Line, Area
// - Multi-Timeframe Indicators: Supertrend, EMA 8, EMA 13, EMA 21, EMA 50, EMA 200, VWAP,
//   Bollinger Bands (20,2), RSI (14) sub-pane, Volume, Clean Levels R/S, Signals, Active/Historical Trades
// - Broker-Style Adjustability:
//   * Right Y-axis vertical drag to stretch/compress price scale (double-click axis -> Auto)
//   * Bottom X-axis horizontal drag to zoom time range
//   * Vertical + horizontal drag pan inside plot when manual Y-scale is active
//   * Cursor-anchored mousewheel zoom + 2-finger touch pinch-zoom on Android
//   * Live horizontal price line + theme-aware Light/Dark/Midnight rendering
// NEVER fabricates candles outside Demo Mode.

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
    this.chartType = 'candles'; // 'candles' | 'hollow' | 'line' | 'area'

    this.overlays = {
      supertrend: true,
      ema8: true,
      ema13: false,
      ema21: true,
      ema50: false,
      ema200: true,
      vwap: true,
      bb: false,
      rsi: false,
      cleanLevels: true,
      signals: true,
      trades: true,
      volume: true,
      grid: true
    };

    // Viewport & Broker Scale Controls
    this.visibleCount = 85;
    this.rightOffset = 0;
    this.autoScaleY = true;
    this.manualMinP = null;
    this.manualMaxP = null;

    this.crosshair = null;
    this.dragMode = null; // 'pan' | 'yscale' | 'xscale'
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.dragStartOffset = 0;
    this.dragStartVisible = 85;
    this.dragStartMinP = 0;
    this.dragStartMaxP = 0;
    this._lastBounds = null;
    this._pinchDist = 0;

    this._bindEvents();
    this._setupResize();
  }

  _theme() {
    const cs = getComputedStyle(document.documentElement);
    const get = (v, fb) => (cs.getPropertyValue(v) || '').trim() || fb;
    return {
      bg: get('--chart-bg', '#FFFFFF'),
      grid: get('--chart-grid', '#EEF1F5'),
      axisText: get('--chart-axis-text', '#64748B'),
      crosshair: get('--chart-crosshair', '#94A3B8'),
      badgeBg: get('--chart-badge-bg', '#0F172A'),
      badgeText: get('--chart-badge-text', '#FFFFFF'),
      ema200: get('--chart-ema200', '#334155'),
      bull: get('--bull', '#059669'),
      bear: get('--bear', '#DC2626'),
      accent: get('--accent', '#1D4ED8'),
      warn: get('--warn', '#D97706')
    };
  }

  setData({ symbol, timeframe, bars, series, cleanLevels, signals, trades, precision = 2, resetView = false }) {
    const symbolChanged = symbol !== this.symbol || timeframe !== this.timeframe;
    this.symbol = symbol || '';
    this.timeframe = timeframe || '5m';
    this.bars = Array.isArray(bars) ? bars : [];
    this.series = series || null;
    this.cleanLevels = Array.isArray(cleanLevels) ? cleanLevels : [];
    this.signals = Array.isArray(signals) ? signals : [];
    this.trades = Array.isArray(trades) ? trades : [];
    this.precision = precision;
    if (resetView || symbolChanged) {
      this.visibleCount = Math.min(90, Math.max(30, this.bars.length || 80));
      this.rightOffset = 0;
      this.autoScaleY = true;
      this.manualMinP = null;
      this.manualMaxP = null;
    }
    this.render();
  }


  /**
   * Smoothly update the forming last candle on sub-second (0.5s / 1s) live ticks
   * without resetting zoom, pan, or triggering DOM reflow.
   */
  updateLiveTick(ltp) {
    if (!Number.isFinite(ltp) || !this.bars.length) return;
    const last = this.bars[this.bars.length - 1];
    last.close = ltp;
    if (ltp > last.high) last.high = ltp;
    if (ltp < last.low) last.low = ltp;
    this.render();
  }

  setChartType(type) {
    if (['candles', 'hollow', 'line', 'area'].includes(type)) {
      this.chartType = type;
      this.render();
    }
  }

  setOverlay(key, enabled) {
    this.overlays[key] = Boolean(enabled);
    this.render();
  }

  setAutoScaleY(enabled = true) {
    this.autoScaleY = Boolean(enabled);
    if (this.autoScaleY) {
      this.manualMinP = null;
      this.manualMaxP = null;
    }
    this.render();
  }

  zoom(factor, anchorRatio = 0.5) {
    if (!this.bars.length) return;
    const oldVis = this.visibleCount;
    const next = Math.round(oldVis * factor);
    const maxBars = Math.max(40, this.bars.length);
    this.visibleCount = Math.max(18, Math.min(maxBars, next));
    // Anchor zoom around cursor position
    const delta = oldVis - this.visibleCount;
    this.rightOffset = Math.round(this.rightOffset + delta * (1 - anchorRatio));
    this._clampOffset();
    this.render();
  }

  resetZoom() {
    this.visibleCount = Math.min(90, Math.max(30, this.bars.length || 80));
    this.rightOffset = 0;
    this.autoScaleY = true;
    this.manualMinP = null;
    this.manualMaxP = null;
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
    this.autoScaleY = true;
    this._clampOffset();
    this.render();
  }

  _clampOffset() {
    const maxOffset = Math.max(0, this.bars.length - Math.min(this.bars.length, this.visibleCount));
    this.rightOffset = Math.max(-10, Math.min(maxOffset, Math.round(this.rightOffset)));
  }

  _setupResize() {
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.render());
      if (this.canvas.parentElement) this._ro.observe(this.canvas.parentElement);
    }
    window.addEventListener('resize', () => this.render());
  }

  _hitZone(x, y, rect) {
    const padRight = 80;
    const padBottom = 26;
    if (x >= rect.width - padRight) return 'yscale';
    if (y >= rect.height - padBottom) return 'xscale';
    return 'pan';
  }

  _bindEvents() {
    const c = this.canvas;

    c.addEventListener('wheel', (e) => {
      if (!this.bars.length) return;
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const plotW = Math.max(100, rect.width - 90);
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - 10) / plotW));
      this.zoom(e.deltaY > 0 ? 1.14 : 0.88, ratio);
    }, { passive: false });

    c.addEventListener('dblclick', (e) => {
      const rect = c.getBoundingClientRect();
      const zone = this._hitZone(e.clientX - rect.left, e.clientY - rect.top, rect);
      if (zone === 'yscale') this.setAutoScaleY(true);
      else this.resetZoom();
    });

    c.addEventListener('mousedown', (e) => {
      if (!this.bars.length) return;
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      this.dragMode = this._hitZone(x, y, rect);
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragStartOffset = this.rightOffset;
      this.dragStartVisible = this.visibleCount;
      if (this._lastBounds) {
        this.dragStartMinP = this._lastBounds.minP;
        this.dragStartMaxP = this._lastBounds.maxP;
      }
      c.style.cursor = this.dragMode === 'yscale' ? 'ns-resize' : this.dragMode === 'xscale' ? 'ew-resize' : 'grabbing';
    });

    window.addEventListener('mouseup', () => {
      if (this.dragMode) {
        this.dragMode = null;
        c.style.cursor = 'crosshair';
      }
    });

    c.addEventListener('mousemove', (e) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (!this.dragMode) {
        const z = this._hitZone(x, y, rect);
        c.style.cursor = z === 'yscale' ? 'ns-resize' : z === 'xscale' ? 'ew-resize' : 'crosshair';
      }

      if (this.dragMode && this.bars.length) {
        const dx = e.clientX - this.dragStartX;
        const dy = e.clientY - this.dragStartY;
        const plotW = Math.max(100, rect.width - 90);

        if (this.dragMode === 'pan') {
          this.rightOffset = this.dragStartOffset + Math.round(dx * (this.visibleCount / plotW));
          this._clampOffset();
          if (!this.autoScaleY && this._lastBounds && this._lastBounds.priceH > 20) {
            const pSpan = this.dragStartMaxP - this.dragStartMinP;
            const shiftP = (dy / this._lastBounds.priceH) * pSpan;
            this.manualMinP = this.dragStartMinP + shiftP;
            this.manualMaxP = this.dragStartMaxP + shiftP;
          }
        } else if (this.dragMode === 'yscale' && this._lastBounds) {
          this.autoScaleY = false;
          const mid = (this.dragStartMinP + this.dragStartMaxP) / 2;
          const half = Math.max(0.01, (this.dragStartMaxP - this.dragStartMinP) / 2);
          const scale = Math.max(0.2, Math.min(5.0, Math.exp(dy * 0.008)));
          this.manualMinP = mid - half * scale;
          this.manualMaxP = mid + half * scale;
        } else if (this.dragMode === 'xscale') {
          const factor = Math.max(0.25, Math.min(4.0, Math.exp(-dx * 0.006)));
          this.visibleCount = Math.max(18, Math.min(Math.max(40, this.bars.length), Math.round(this.dragStartVisible * factor)));
          this._clampOffset();
        }
      }

      this.crosshair = { x, y };
      this.render();
    });

    c.addEventListener('mouseleave', () => {
      if (!this.dragMode) {
        this.crosshair = null;
        this.render();
      }
    });

    // Touch pan + 2-finger pinch zoom for Android
    let touchX = 0;
    let touchY = 0;
    c.addEventListener('touchstart', (e) => {
      if (!this.bars.length) return;
      if (e.touches.length === 1) {
        touchX = e.touches[0].clientX;
        touchY = e.touches[0].clientY;
        this.dragStartOffset = this.rightOffset;
        this._pinchDist = 0;
      } else if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        this._pinchDist = Math.hypot(dx, dy);
        this.dragStartVisible = this.visibleCount;
      }
    }, { passive: true });

    c.addEventListener('touchmove', (e) => {
      if (!this.bars.length) return;
      if (e.touches.length === 1) {
        const rect = c.getBoundingClientRect();
        const dx = e.touches[0].clientX - touchX;
        const dy = e.touches[0].clientY - touchY;
        if (Math.abs(dx) > Math.abs(dy) * 0.6) {
          const plotW = Math.max(100, rect.width - 80);
          this.rightOffset = this.dragStartOffset + Math.round(dx * (this.visibleCount / plotW));
          this._clampOffset();
          this.render();
        }
      } else if (e.touches.length === 2 && this._pinchDist > 10) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const ratio = this._pinchDist / Math.max(10, dist);
        this.visibleCount = Math.max(18, Math.min(Math.max(40, this.bars.length), Math.round(this.dragStartVisible * ratio)));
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
    const height = Math.max(260, parent.clientHeight || 440);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }

    const th = this._theme();
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, width, height);

    if (!this.bars.length) {
      ctx.fillStyle = th.axisText;
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Awaiting Market Data — Fetch via Worker, Import CSV, or Start Demo Mode', width / 2, height / 2 - 8);
      ctx.font = '400 11.5px Inter, system-ui, sans-serif';
      ctx.fillText('Tip: Drag right Y-axis to scale price · Drag bottom X-axis or scroll to zoom · Pinch on Android', width / 2, height / 2 + 14);
      if (this.legendEl) this.legendEl.textContent = 'No OHLC bars loaded.';
      return;
    }

    const padTop = 12;
    const padLeft = 8;
    const padRight = 80;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const rsiH = this.overlays.rsi ? Math.round(plotH * 0.19) : 0;
    const volH = this.overlays.volume ? Math.round(plotH * 0.14) : 0;
    const gaps = (rsiH ? 8 : 0) + (volH ? 6 : 0);
    const priceH = Math.max(120, plotH - volH - rsiH - gaps);

    this._clampOffset();
    const effectiveRight = Math.max(0, this.rightOffset);
    const emptyRightSlots = this.rightOffset < 0 ? Math.abs(this.rightOffset) : 0;
    const endIdx = Math.max(1, this.bars.length - effectiveRight);
    const barsToTake = Math.max(5, this.visibleCount - emptyRightSlots);
    const startIdx = Math.max(0, endIdx - barsToTake);
    const slice = this.bars.slice(startIdx, endIdx);
    if (!slice.length) return;

    // Auto Y-bounds across candles & visible price indicators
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
      if (this.overlays.bb && this.series?.bbUpper && Number.isFinite(this.series.bbUpper[gi])) {
        maxP = Math.max(maxP, this.series.bbUpper[gi]);
        minP = Math.min(minP, this.series.bbLower[gi]);
      }
    }

    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
      minP = slice[0].close * 0.99;
      maxP = slice[0].close * 1.01;
    }
    const padRange = (maxP - minP) * 0.08;
    minP -= padRange;
    maxP += padRange;

    if (!this.autoScaleY && Number.isFinite(this.manualMinP) && Number.isFinite(this.manualMaxP) && this.manualMaxP > this.manualMinP) {
      minP = this.manualMinP;
      maxP = this.manualMaxP;
    }
    this._lastBounds = { minP, maxP, priceH };

    const yOf = (p) => padTop + ((maxP - p) / (maxP - minP)) * priceH;
    const totalSlots = Math.max(slice.length, slice.length + emptyRightSlots);
    const stepX = plotW / totalSlots;
    const xOf = (k) => padLeft + (k + 0.5) * stepX;
    const candleW = Math.max(2, Math.min(15, stepX * 0.68));

    // Clip helper for price pane
    const clipPrice = () => {
      ctx.beginPath();
      ctx.rect(padLeft, padTop, plotW, priceH);
      ctx.clip();
    };

    // Gridlines + Right Y-Axis
    ctx.strokeStyle = th.grid;
    ctx.lineWidth = 1;
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.fillStyle = th.axisText;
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

    // Axis separator lines
    ctx.strokeStyle = th.grid;
    ctx.beginPath();
    ctx.moveTo(padLeft + plotW + 0.5, padTop);
    ctx.lineTo(padLeft + plotW + 0.5, padTop + plotH);
    ctx.moveTo(padLeft, padTop + plotH + 0.5);
    ctx.lineTo(padLeft + plotW, padTop + plotH + 0.5);
    ctx.stroke();

    // Time X-Axis labels
    const labelEvery = Math.max(1, Math.ceil(slice.length / Math.max(4, Math.floor(plotW / 108))));
    ctx.textAlign = 'center';
    for (let k = 0; k < slice.length; k += labelEvery) {
      const x = Math.round(xOf(k)) + 0.5;
      if (this.overlays.grid) {
        ctx.strokeStyle = th.grid;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
      }
      ctx.fillStyle = th.axisText;
      ctx.fillText(this._fmtTime(slice[k].time), x, height - 8);
    }

    // Clean Levels horizontal Resistance/Support lines
    if (this.overlays.cleanLevels && this.cleanLevels.length) {
      const cmp = this.bars[this.bars.length - 1]?.close || 0;
      for (const lv of this.cleanLevels) {
        if (lv.price < minP || lv.price > maxP) continue;
        const y = Math.round(yOf(lv.price)) + 0.5;
        const isRes = lv.price >= cmp;
        ctx.save();
        ctx.strokeStyle = isRes ? 'rgba(220, 38, 38, 0.42)' : 'rgba(5, 150, 105, 0.42)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = isRes ? 'rgba(220, 38, 38, 0.14)' : 'rgba(5, 150, 105, 0.14)';
        ctx.fillRect(padLeft + plotW + 2, y - 8, padRight - 4, 15);
        ctx.fillStyle = isRes ? th.bear : th.bull;
        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${isRes ? 'R' : 'S'} ${this._fmtPrice(lv.price)}`, padLeft + plotW + 4, y + 3);
        ctx.restore();
      }
    }

    // Active Trade Entry / SL / T1-T3 lines
    if (this.overlays.trades && this.trades.length) {
      const activeTrade = this.trades.find((t) => t.status !== 'CLOSED' && (t.instrument === this.symbol || t.underlying === this.symbol));
      if (activeTrade) {
        const lines = [
          { lbl: 'ENTRY', val: activeTrade.originalEntry, color: th.accent },
          { lbl: 'SL', val: activeTrade.currentSL, color: th.bear },
          { lbl: 'T1', val: activeTrade.targets?.t1, color: th.bull },
          { lbl: 'T2', val: activeTrade.targets?.t2, color: th.bull },
          { lbl: 'T3', val: activeTrade.targets?.t3, color: th.bull }
        ];
        lines.forEach((ln) => {
          if (!Number.isFinite(ln.val) || ln.val < minP || ln.val > maxP) return;
          const y = Math.round(yOf(ln.val)) + 0.5;
          ctx.save();
          ctx.strokeStyle = ln.color;
          ctx.lineWidth = ln.lbl === 'SL' || ln.lbl === 'ENTRY' ? 1.5 : 1;
          ctx.setLineDash(ln.lbl === 'ENTRY' ? [] : [5, 3]);
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = ln.color;
          ctx.fillRect(padLeft + 4, y - 8, 48, 15);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(ln.lbl, padLeft + 8, y + 3);
          ctx.restore();
        });
      }
    }

    // Price pane drawings (clipped)
    ctx.save();
    clipPrice();

    // Bollinger Bands shaded fill
    if (this.overlays.bb && this.series?.bbUpper && this.series?.bbLower) {
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let k = 0; k < slice.length; k++) {
        const u = this.series.bbUpper[startIdx + k];
        if (!Number.isFinite(u)) continue;
        if (!started) { ctx.moveTo(xOf(k), yOf(u)); started = true; }
        else ctx.lineTo(xOf(k), yOf(u));
      }
      for (let k = slice.length - 1; k >= 0; k--) {
        const l = this.series.bbLower[startIdx + k];
        if (!Number.isFinite(l)) continue;
        ctx.lineTo(xOf(k), yOf(l));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.fill();
      ctx.restore();
    }

    // Price Series (Candles / Hollow / Line / Area)
    if (this.chartType === 'line' || this.chartType === 'area') {
      ctx.strokeStyle = th.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < slice.length; k++) {
        const x = xOf(k), y = yOf(slice[k].close);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      if (this.chartType === 'area') {
        ctx.lineTo(xOf(slice.length - 1), padTop + priceH);
        ctx.lineTo(xOf(0), padTop + priceH);
        ctx.closePath();
        ctx.fillStyle = 'rgba(29, 78, 216, 0.12)';
        ctx.fill();
      }
    } else {
      for (let k = 0; k < slice.length; k++) {
        const b = slice[k];
        const bull = b.close >= b.open;
        const color = bull ? th.bull : th.bear;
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
        if (this.chartType === 'hollow' && bull) {
          ctx.fillStyle = th.bg;
          ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(x - candleW / 2, bodyTop, candleW, bodyH);
        } else {
          ctx.fillStyle = color;
          ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
        }
      }
    }

    // Indicator Line Helper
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
        if (!Number.isFinite(v)) { started = false; continue; }
        const x = xOf(k);
        const y = yOf(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    if (this.series) {
      if (this.overlays.bb) {
        drawSeries(this.series.bbUpper, '#0EA5E9', 1.1, [3, 3]);
        drawSeries(this.series.bbMid, '#38BDF8', 1.0, [2, 2]);
        drawSeries(this.series.bbLower, '#0EA5E9', 1.1, [3, 3]);
      }
      if (this.overlays.ema200) drawSeries(this.series.emaTrend, th.ema200, 1.5);
      if (this.overlays.ema50) drawSeries(this.series.ema50, '#EC4899', 1.35);
      if (this.overlays.ema21) drawSeries(this.series.emaFast, '#D97706', 1.35);
      if (this.overlays.ema13) drawSeries(this.series.ema13, '#06B6D4', 1.3);
      if (this.overlays.ema8) drawSeries(this.series.ema8, '#2563EB', 1.45);
      if (this.overlays.vwap) drawSeries(this.series.vwap, '#8B5CF6', 1.3, [4, 3]);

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
          ctx.strokeStyle = d1 < 0 ? th.bull : th.bear;
          ctx.beginPath();
          ctx.moveTo(xOf(k - 1), yOf(v0));
          ctx.lineTo(xOf(k), yOf(v1));
          ctx.stroke();
        }
      }
    }

    // Confirmed Signal Markers (timestamp-mapped so they render on ALL timeframes!)
    if (this.overlays.signals && this.signals.length) {
      for (const s of this.signals) {
        let idx = -1;
        if (this.timeframe === '5m' && Number.isInteger(s.barIndex) && this.bars[s.barIndex]?.time === s.timestamp) {
          idx = s.barIndex;
        } else {
          // Map signal timestamp to enclosing bar of active timeframe
          for (let i = startIdx; i < endIdx; i++) {
            const nextT = i + 1 < this.bars.length ? this.bars[i + 1].time : Infinity;
            if (s.timestamp >= this.bars[i].time && s.timestamp < nextT) { idx = i; break; }
          }
        }
        if (idx < startIdx || idx >= endIdx) continue;
        const k = idx - startIdx;
        const b = slice[k];
        const x = xOf(k);
        const isLong = s.direction === 'LONG';
        const y = isLong ? Math.min(padTop + priceH - 14, yOf(b.low) + 14) : Math.max(padTop + 14, yOf(b.high) - 14);
        ctx.fillStyle = isLong ? th.bull : th.bear;
        ctx.beginPath();
        if (isLong) {
          ctx.moveTo(x, y - 7); ctx.lineTo(x - 6, y + 4); ctx.lineTo(x + 6, y + 4);
        } else {
          ctx.moveTo(x, y + 7); ctx.lineTo(x - 6, y - 4); ctx.lineTo(x + 6, y - 4);
        }
        ctx.closePath();
        ctx.fill();
        ctx.font = '700 9px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(s.tier === 'STRONG' ? '★' + s.optionBias : s.optionBias, x, isLong ? y + 14 : y - 9);
      }
    }

    // Live horizontal dashed last-price line across chart
    const lastBar = this.bars[this.bars.length - 1];
    if (lastBar && lastBar.close >= minP && lastBar.close <= maxP) {
      const ly = Math.round(yOf(lastBar.close)) + 0.5;
      const bull = lastBar.close >= lastBar.open;
      ctx.save();
      ctx.strokeStyle = bull ? th.bull : th.bear;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, ly);
      ctx.lineTo(padLeft + plotW, ly);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // End price pane clip

    // Volume Pane
    const volTopY = padTop + priceH + (volH ? 6 : 0);
    if (this.overlays.volume && volH > 0 && maxVol > 0) {
      const volBaseY = volTopY + volH;
      for (let k = 0; k < slice.length; k++) {
        const b = slice[k];
        const vh = ((b.volume || 0) / maxVol) * volH;
        const x = xOf(k) - candleW / 2;
        ctx.fillStyle = b.close >= b.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)';
        ctx.fillRect(x, volBaseY - vh, candleW, vh);
      }
    }

    // RSI (14) Sub-Pane
    if (this.overlays.rsi && rsiH > 0 && this.series?.rsi) {
      const rsiTopY = padTop + plotH - rsiH;
      ctx.strokeStyle = th.grid;
      ctx.beginPath();
      ctx.moveTo(padLeft, rsiTopY);
      ctx.lineTo(padLeft + plotW, rsiTopY);
      ctx.stroke();

      const yRsi = (val) => rsiTopY + ((100 - val) / 100) * rsiH;
      [70, 50, 30].forEach((lvl) => {
        const y = Math.round(yRsi(lvl)) + 0.5;
        ctx.save();
        ctx.strokeStyle = lvl === 50 ? th.grid : 'rgba(148, 163, 184, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
        ctx.restore();
        if (lvl !== 50) {
          ctx.fillStyle = th.axisText;
          ctx.font = '500 9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(String(lvl), padLeft + plotW + 6, y + 3);
        }
      });

      ctx.save();
      ctx.strokeStyle = '#A855F7';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (let k = 0; k < slice.length; k++) {
        const v = this.series.rsi[startIdx + k];
        if (!Number.isFinite(v)) { started = false; continue; }
        const x = xOf(k), y = yRsi(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#A855F7';
      ctx.font = '700 9.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('RSI(14)', padLeft + 4, rsiTopY + 11);
    }

    // Last price pill on Y-axis
    if (lastBar) {
      const ly = Math.max(padTop + 9, Math.min(padTop + priceH - 9, yOf(lastBar.close)));
      const bull = lastBar.close >= lastBar.open;
      ctx.fillStyle = bull ? th.bull : th.bear;
      ctx.fillRect(padLeft + plotW + 1, ly - 9, padRight - 3, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(this._fmtPrice(lastBar.close), padLeft + plotW + 5, ly + 3.5);
    }

    // Crosshair & OHLCV + Indicators Legend
    let inspectIdx = slice.length - 1;
    if (this.crosshair && this.crosshair.x >= padLeft && this.crosshair.x <= padLeft + plotW && this.crosshair.y >= padTop && this.crosshair.y <= padTop + plotH) {
      const cx = this.crosshair.x;
      const cy = this.crosshair.y;
      inspectIdx = Math.max(0, Math.min(slice.length - 1, Math.floor((cx - padLeft) / stepX)));
      const snapX = Math.round(xOf(inspectIdx)) + 0.5;
      const snapY = Math.round(cy) + 0.5;

      ctx.save();
      ctx.strokeStyle = th.crosshair;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snapX, padTop);
      ctx.lineTo(snapX, padTop + plotH);
      ctx.moveTo(padLeft, snapY);
      ctx.lineTo(padLeft + plotW, snapY);
      ctx.stroke();
      ctx.setLineDash([]);

      if (cy <= padTop + priceH) {
        const hoverP = maxP - ((cy - padTop) / priceH) * (maxP - minP);
        ctx.fillStyle = th.badgeBg;
        ctx.fillRect(padLeft + plotW + 1, cy - 9, padRight - 3, 18);
        ctx.fillStyle = th.badgeText;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(this._fmtPrice(hoverP), padLeft + plotW + 5, cy + 3.5);
      }

      const tStr = this._fmtTime(slice[inspectIdx].time);
      ctx.fillStyle = th.badgeBg;
      ctx.fillRect(snapX - 42, padTop + plotH + 2, 84, 18);
      ctx.fillStyle = th.badgeText;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(tStr, snapX, padTop + plotH + 14);
      ctx.restore();
    }

    if (this.legendEl && slice[inspectIdx]) {
      const b = slice[inspectIdx];
      const gi = startIdx + inspectIdx;
      const s = this.series || {};
      const chg = b.close - b.open;
      const col = chg >= 0 ? th.bull : th.bear;
      const parts = [
        `<strong>${this.symbol}</strong> (${this.timeframe})`,
        `<span class="muted">${this._fmtTime(b.time)}</span>`,
        `O <span class="num">${this._fmtPrice(b.open)}</span>`,
        `H <span class="num">${this._fmtPrice(b.high)}</span>`,
        `L <span class="num">${this._fmtPrice(b.low)}</span>`,
        `C <span class="num" style="color:${col};font-weight:700">${this._fmtPrice(b.close)}</span>`,
        `Vol <span class="num">${(b.volume || 0).toLocaleString('en-IN')}</span>`
      ];
      if (this.overlays.supertrend && Number.isFinite(s.st?.[gi])) parts.push(`<span style="color:${s.dir[gi] < 0 ? th.bull : th.bear}">ST ${this._fmtPrice(s.st[gi])}</span>`);
      if (this.overlays.ema8 && Number.isFinite(s.ema8?.[gi])) parts.push(`<span style="color:#2563EB">EMA8 ${this._fmtPrice(s.ema8[gi])}</span>`);
      if (this.overlays.ema13 && Number.isFinite(s.ema13?.[gi])) parts.push(`<span style="color:#06B6D4">EMA13 ${this._fmtPrice(s.ema13[gi])}</span>`);
      if (this.overlays.ema21 && Number.isFinite(s.emaFast?.[gi])) parts.push(`<span style="color:#D97706">EMA21 ${this._fmtPrice(s.emaFast[gi])}</span>`);
      if (this.overlays.ema50 && Number.isFinite(s.ema50?.[gi])) parts.push(`<span style="color:#EC4899">EMA50 ${this._fmtPrice(s.ema50[gi])}</span>`);
      if (this.overlays.ema200 && Number.isFinite(s.emaTrend?.[gi])) parts.push(`<span style="color:${th.ema200}">EMA200 ${this._fmtPrice(s.emaTrend[gi])}</span>`);
      if (this.overlays.vwap && Number.isFinite(s.vwap?.[gi])) parts.push(`<span style="color:#8B5CF6">VWAP ${this._fmtPrice(s.vwap[gi])}</span>`);
      if (this.overlays.rsi && Number.isFinite(s.rsi?.[gi])) parts.push(`<span style="color:#A855F7">RSI ${s.rsi[gi].toFixed(1)}</span>`);
      this.legendEl.innerHTML = parts.join(' · ');
    }
  }
}
