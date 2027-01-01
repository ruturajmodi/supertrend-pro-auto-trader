// js/chart-engine.js — v2.3.0 Broker-Grade X/Y Adjustable Workstation Chart
// Fixes & Upgrades:
// - Full X-axis (bottom time rail) and Y-axis (right price rail) dragging on BOTH Desktop Mouse (tracked on window)
//   AND Android Touch (wide touch hit zones + passive:false preventDefault so page scroll never hijacks axis stretch!)
// - Visual active highlight + floating "Y-SCALE" / "X-SCALE" badge while stretching axes
// - Programmatic stretchY(factor) and stretchX(factor) methods for toolbar Y+/Y- and X+/X- buttons
// - 2-finger pinch zoom, cursor-anchored wheel zoom, double-click/double-tap axis reset, vertical pan when manual Y-scale active
// - Smooth live forming-candle tick updates via updateLiveTick(ltp)
// NEVER fabricates candles outside Demo Mode.

export class WorkstationChart {
  constructor(canvas, legendEl = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.legendEl = legendEl;
    this.bars = [];
    this.series = null;
    this.cleanLevels = [];
    this.orbRange = null;
    this.signals = [];
    this.trades = [];
    this.precision = 2;
    this.symbol = '';
    this.timeframe = '5m';
    this.chartType = 'candles';
    this.marketOpen = false;
    this._liveCandleCache = new Map(); // `${symbol}|${timeframe}` -> Map<bucketTs, bar>
    this._tradeDragHandles = []; // [{ tradeId, field, lbl, color, isSpot, x, y, w, h, origVal }]
    this._activeTradeDrag = null; // { tradeId, field, lbl, color, isSpot, previewPrice }
    this._onTradeLevelDragCommit = null;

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
      orb: true,
      signals: true,
      sltpBoxes: false,
      trades: true,
      volume: true,
      grid: true
    };

    this.visibleCount = 85;
    this.rightOffset = 0;
    this.autoScaleY = true;
    this.manualMinP = null;
    this.manualMaxP = null;

    this.crosshair = null;
    this.dragMode = null; // 'pan' | 'yscale' | 'xscale'
    this.hoverZone = 'pan';
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.dragStartOffset = 0;
    this.dragStartVisible = 85;
    this.dragStartMinP = 0;
    this.dragStartMaxP = 0;
    this._lastBounds = null;
    this._pinchDist = 0;
    this._lastTapTime = 0;
    this._lastTapZone = '';
    this._rafId = 0;
    this._lastRenderTs = 0;

    this._bindEvents();
    this._setupResize();
  }

  _theme() {
    const cs = getComputedStyle(document.documentElement);
    const get = (v, fb) => (cs.getPropertyValue(v) || '').trim() || fb;
    return {
      bg: get('--chart-bg', '#FFFFFF'),
      text: get('--text-primary', '#0F172A'),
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

  setIndicatorRecomputer(fn) {
    this._recomputeIndicators = typeof fn === 'function' ? fn : null;
  }

  setTradeLevelDragHandler(fn) {
    this._onTradeLevelDragCommit = typeof fn === 'function' ? fn : null;
  }

  _hitTradeHandle(x, y, isTouch = false) {
    if (!this._tradeDragHandles?.length) return null;
    const pad = isTouch ? 12 : 6;
    for (let i = this._tradeDragHandles.length - 1; i >= 0; i--) {
      const h = this._tradeDragHandles[i];
      if (x >= h.x - pad && x <= h.x + h.w + pad && y >= h.y - pad && y <= h.y + h.h + pad) {
        return h;
      }
    }
    return null;
  }

  _getLiveCacheMap(symbol = this.symbol, timeframe = this.timeframe) {
    const key = `${symbol || ''}|${timeframe || '5m'}`;
    let m = this._liveCandleCache.get(key);
    if (!m) { m = new Map(); this._liveCandleCache.set(key, m); }
    return m;
  }

  _rememberLiveBar(bar, symbol = this.symbol, timeframe = this.timeframe) {
    if (!bar || !Number.isFinite(bar.time)) return;
    const m = this._getLiveCacheMap(symbol, timeframe);
    m.set(bar.time, { ...bar });
    if (m.size > 6) {
      const oldest = Array.from(m.keys()).sort((a, b) => a - b)[0];
      if (oldest !== undefined) m.delete(oldest);
    }
  }

  setData({ symbol, timeframe, bars, series, cleanLevels, orbRange = null, signals, trades, precision = 2, resetView = false, isMarketOpen = null }) {
    const symbolChanged = symbol !== this.symbol || timeframe !== this.timeframe;
    if (typeof isMarketOpen === 'boolean') this.marketOpen = isMarketOpen;

    // Save current forming bar AND immediately preceding bar into live cache before replacing array
    if (!symbolChanged && this.bars.length && this.marketOpen) {
      const nPrev = this.bars.length;
      this._rememberLiveBar(this.bars[nPrev - 1], this.symbol, this.timeframe);
      if (nPrev >= 2) this._rememberLiveBar(this.bars[nPrev - 2], this.symbol, this.timeframe);
    }

    this.symbol = symbol || '';
    this.timeframe = timeframe || '5m';
    const tfMin = this._tfMinutes();

    // Normalize incoming intraday bars onto exact IST buckets (eliminates any unaligned flat bars!)
    let nextBars = [];
    if (Array.isArray(bars) && bars.length) {
      if (tfMin < 1440) {
        const byBucket = new Map();
        for (const raw of bars) {
          if (!raw || !Number.isFinite(raw.time) || !Number.isFinite(raw.close)) continue;
          const bTs = this._getCurrentISTBucket(raw.time);
          const prev = byBucket.get(bTs);
          if (!prev) {
            byBucket.set(bTs, { ...raw, time: bTs });
          } else {
            const prevHasRng = (prev.high - prev.low) > 0.0001;
            const incHasRng = (raw.high - raw.low) > 0.0001;
            prev.high = Math.max(prev.high, raw.high);
            prev.low = Math.min(prev.low, raw.low);
            prev.close = raw.close;
            if (!prevHasRng && incHasRng) prev.open = raw.open;
            prev.volume = Math.max(prev.volume || 0, raw.volume || 0);
          }
        }
        nextBars = Array.from(byBucket.values()).sort((a, b) => a.time - b.time);
      } else {
        nextBars = bars.map((b) => ({ ...b }));
      }
    }

    // Reconcile against live tick-built candles (both current forming bucket AND just-closed bucket!)
    // Prevents closed or running candles from collapsing flat when API lags or returns 1-tick flat bars!
    if (this.marketOpen && tfMin < 1440 && nextBars.length) {
      const curBucket = this._getCurrentISTBucket(Date.now());
      const prevBucket = curBucket - tfMin * 60000;
      const liveMap = this._getLiveCacheMap(this.symbol, this.timeframe);
      const byTs = new Map(nextBars.map((b) => [b.time, b]));

      for (const targetTs of [prevBucket, curBucket]) {
        const liveBar = liveMap.get(targetTs);
        if (!liveBar) continue;
        const apiBar = byTs.get(targetTs);
        const isCurrent = targetTs === curBucket;
        if (apiBar) {
          const apiIsFlat = Math.abs(apiBar.high - apiBar.low) < 0.01;
          const liveHasBody = Math.abs(liveBar.high - liveBar.low) >= 0.01;
          if (apiIsFlat && liveHasBody) {
            // Exchange API returned flat 1-tick bar -> preserve our live tick-accumulated OHLC!
            apiBar.open = liveBar.open;
            apiBar.high = Math.max(apiBar.high, liveBar.high);
            apiBar.low = Math.min(apiBar.low, liveBar.low);
            apiBar.close = liveBar.close;
          } else {
            // Exchange API returned real OHLC -> trust open & widen high/low with live ticks
            apiBar.high = Math.max(apiBar.high, liveBar.high);
            apiBar.low = Math.min(apiBar.low, liveBar.low);
            if (isCurrent) apiBar.close = liveBar.close;
          }
          apiBar.confirmed = !isCurrent;
        } else {
          const lastApiTs = nextBars[nextBars.length - 1]?.time || 0;
          if (targetTs > lastApiTs) {
            byTs.set(targetTs, { ...liveBar, confirmed: !isCurrent });
          }
        }
      }
      nextBars = Array.from(byTs.values()).sort((a, b) => a.time - b.time);
    }

    this.bars = nextBars;
    // Recompute indicators whenever passed `series` doesn't match `this.bars.length` (keeps EMA/VWAP/ST synced!)
    const seriesMatches = Boolean(series && Array.isArray(series.ema8) && series.ema8.length === this.bars.length);
    this.series = seriesMatches
      ? series
      : (this._recomputeIndicators && this.bars.length ? this._recomputeIndicators(this.bars) : series || null);
    this.cleanLevels = Array.isArray(cleanLevels) ? cleanLevels : [];
    this.orbRange = orbRange || null;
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

  _tfMinutes() {
    if (this.timeframe === '1m') return 1;
    if (this.timeframe === '15m') return 15;
    if (this.timeframe === '60m') return 60;
    if (this.timeframe === '1d') return 1440;
    return 5;
  }

  _getCurrentISTBucket(tsMs) {
    const IST_OFFSET = 19800000;
    const ist = new Date(tsMs + IST_OFFSET);
    const dayStartUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET;
    const tfMin = this._tfMinutes();
    if (tfMin >= 1440) return dayStartUtc + (9 * 60 + 15) * 60000;
    const anchor = dayStartUtc + (9 * 60 + 15) * 60000;
    const bucketMs = tfMin * 60000;
    const idx = Math.floor((tsMs - anchor) / bucketMs);
    return anchor + idx * bucketMs;
  }

  _getCandleCountdownText(nowMs = Date.now()) {
    if (!this.marketOpen) return 'CLOSED';
    const tfMin = this._tfMinutes();
    if (tfMin >= 1440) return '1D LIVE';
    const bucketMs = tfMin * 60000;
    const curStart = this._getCurrentISTBucket(nowMs);
    const remSec = Math.max(0, Math.floor((curStart + bucketMs - nowMs) / 1000));
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  updateLiveTick(ltp, tsMs = Date.now(), isMarketOpen = true) {
    this.marketOpen = Boolean(isMarketOpen);
    if (!Number.isFinite(ltp) || ltp <= 0 || !this.bars.length) return;
    if (!this.marketOpen) {
      this.render();
      return;
    }

    // Sanitize tick timestamp: never let a stale quote timestamp (>10s behind system clock) freeze candle rollover!
    const nowMs = Date.now();
    const safeTs = (Number.isFinite(tsMs) && Math.abs(nowMs - tsMs) <= 10000) ? tsMs : nowMs;
    const last = this.bars[this.bars.length - 1];
    const tfMin = this._tfMinutes();
    const bucketStart = this._getCurrentISTBucket(safeTs);
    const dateKey = new Date(bucketStart + 19800000).toISOString().slice(0, 10);

    // If last bar itself somehow carried an unaligned timestamp inside the same bucket, snap it cleanly first
    if (tfMin < 1440 && Number.isFinite(last.time) && this._getCurrentISTBucket(last.time) === bucketStart) {
      last.time = bucketStart;
    }

    const isNewBar = tfMin >= 1440
      ? (last.date && last.date !== dateKey)
      : (Number.isFinite(last.time) && bucketStart > last.time);

    if (isNewBar) {
      last.confirmed = true;
      this._rememberLiveBar(last, this.symbol, this.timeframe);
      const openPx = Number.isFinite(last.close) ? last.close : ltp;
      const freshBar = {
        time: bucketStart,
        date: dateKey,
        open: openPx,
        high: Math.max(openPx, ltp),
        low: Math.min(openPx, ltp),
        close: ltp,
        volume: 0,
        confirmed: false
      };
      this.bars.push(freshBar);
      this._rememberLiveBar(freshBar, this.symbol, this.timeframe);
      if (this.rightOffset === 0 && this.bars.length > 1800) {
        this.bars.shift();
      }
      if (this._recomputeIndicators && this.bars.length) {
        this.series = this._recomputeIndicators(this.bars);
      }
    } else {
      last.close = ltp;
      if (ltp > last.high) last.high = ltp;
      if (ltp < last.low) last.low = ltp;
      last.confirmed = false;
      this._rememberLiveBar(last, this.symbol, this.timeframe);
    }
    this.scheduleRender();
  }

  scheduleRender() {
    if (this._rafId) return;
    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame(() => {
        this._rafId = 0;
        this.render();
      });
    } else {
      this.render();
    }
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

  /**
   * Stretch or compress Y-axis price scale (factor < 1 stretches/zooms price taller; factor > 1 compresses).
   */
  stretchY(factor) {
    if (!this.bars.length || !this._lastBounds) return;
    this.autoScaleY = false;
    const minP = Number.isFinite(this.manualMinP) ? this.manualMinP : this._lastBounds.minP;
    const maxP = Number.isFinite(this.manualMaxP) ? this.manualMaxP : this._lastBounds.maxP;
    const mid = (minP + maxP) / 2;
    const half = Math.max(0.01, (maxP - minP) / 2);
    const nextHalf = Math.max(mid * 0.0004, Math.min(mid * 0.85, half * factor));
    this.manualMinP = mid - nextHalf;
    this.manualMaxP = mid + nextHalf;
    this.render();
  }

  /**
   * Stretch or compress X-axis time scale (factor < 1 expands candles wider; factor > 1 fits more bars).
   */
  stretchX(factor) {
    this.zoom(factor, 1.0);
  }

  zoom(factor, anchorRatio = 0.5) {
    if (!this.bars.length) return;
    const oldVis = this.visibleCount;
    const next = Math.round(oldVis * factor);
    const maxBars = Math.max(40, this.bars.length + 12);
    this.visibleCount = Math.max(12, Math.min(maxBars, next));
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
    this.rightOffset = Math.max(-12, Math.min(maxOffset, Math.round(this.rightOffset)));
  }

  _setupResize() {
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.render());
      if (this.canvas.parentElement) this._ro.observe(this.canvas.parentElement);
    }
    window.addEventListener('resize', () => this.render());
  }

  _hitZone(x, y, rect, isTouch = false) {
    const yAxisW = isTouch ? 92 : 84;
    const xAxisH = isTouch ? 46 : 34;
    if (x >= rect.width - yAxisW && y < rect.height - xAxisH) return 'yscale';
    if (y >= rect.height - xAxisH) return 'xscale';
    return 'pan';
  }

  _beginDrag(clientX, clientY, isTouch = false) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const hitHandle = this._hitTradeHandle(x, y, isTouch);
    if (hitHandle && typeof this._onTradeLevelDragCommit === 'function') {
      this.dragMode = 'trade_level';
      this._activeTradeDrag = { ...hitHandle, previewPrice: hitHandle.origVal };
      this.dragStartX = clientX;
      this.dragStartY = clientY;
      this.canvas.style.cursor = 'ns-resize';
      this.render();
      return;
    }
    this.dragMode = this._hitZone(x, y, rect, isTouch);
    this.dragStartX = clientX;
    this.dragStartY = clientY;
    this.dragStartOffset = this.rightOffset;
    this.dragStartVisible = this.visibleCount;
    if (this._lastBounds) {
      this.dragStartMinP = this._lastBounds.minP;
      this.dragStartMaxP = this._lastBounds.maxP;
    }
    this.canvas.style.cursor = this.dragMode === 'yscale' ? 'ns-resize' : this.dragMode === 'xscale' ? 'ew-resize' : 'grabbing';
    this.render();
  }

  _moveDrag(clientX, clientY) {
    if (!this.dragMode || !this.bars.length) return;
    const rect = this.canvas.getBoundingClientRect();
    const dx = clientX - this.dragStartX;
    const dy = clientY - this.dragStartY;
    const plotW = Math.max(100, rect.width - 92);

    if (this.dragMode === 'trade_level' && this._activeTradeDrag && this._lastBounds && this._lastBounds.priceH > 20) {
      const yNow = clientY - rect.top;
      const bnd = this._lastBounds;
      const ratio = Math.max(-0.08, Math.min(1.08, (yNow - bnd.padTop) / bnd.priceH));
      const rawPx = bnd.maxP - ratio * (bnd.maxP - bnd.minP);
      const step = this.precision === 0 ? 1 : 0.05;
      this._activeTradeDrag.previewPrice = Number((Math.round(rawPx / step) * step).toFixed(this.precision));
      this.crosshair = { x: clientX - rect.left, y: yNow };
      this.scheduleRender();
      return;
    }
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
      // Drag UP (dy < 0) stretches/zooms price taller; drag DOWN (dy > 0) compresses price scale
      const scale = Math.max(0.15, Math.min(6.0, Math.exp(dy * 0.0095)));
      this.manualMinP = mid - half * scale;
      this.manualMaxP = mid + half * scale;
    } else if (this.dragMode === 'xscale') {
      // Drag RIGHT (dx > 0) stretches candles wider (fewer visible bars); drag LEFT (dx < 0) compresses more bars
      const factor = Math.max(0.18, Math.min(5.0, Math.exp(-dx * 0.0075)));
      const maxBars = Math.max(40, this.bars.length + 12);
      this.visibleCount = Math.max(12, Math.min(maxBars, Math.round(this.dragStartVisible * factor)));
      this._clampOffset();
    }

    const x = clientX - rect.left;
    const y = clientY - rect.top;
    this.crosshair = { x, y };
    this.scheduleRender();
  }

  _endDrag() {
    if (this.dragMode === 'trade_level' && this._activeTradeDrag) {
      const committed = { ...this._activeTradeDrag };
      this._activeTradeDrag = null;
      this.dragMode = null;
      this.canvas.style.cursor = 'crosshair';
      if (typeof this._onTradeLevelDragCommit === 'function' && Number.isFinite(committed.previewPrice) && Math.abs(committed.previewPrice - committed.origVal) >= 0.05) {
        this._onTradeLevelDragCommit({ ...committed, newPrice: committed.previewPrice });
      }
      this.render();
      return;
    }
    if (this.dragMode) {
      this.dragMode = null;
      this.canvas.style.cursor = 'crosshair';
      this.render();
    }
  }

  _bindEvents() {
    const c = this.canvas;

    c.addEventListener('wheel', (e) => {
      if (!this.bars.length) return;
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const zone = this._hitZone(x, y, rect, false);
      if (zone === 'yscale') {
        this.stretchY(e.deltaY > 0 ? 1.15 : 0.87);
      } else {
        const plotW = Math.max(100, rect.width - 92);
        const ratio = Math.max(0, Math.min(1, (x - 8) / plotW));
        this.zoom(e.deltaY > 0 ? 1.14 : 0.88, ratio);
      }
    }, { passive: false });

    c.addEventListener('dblclick', (e) => {
      const rect = c.getBoundingClientRect();
      const zone = this._hitZone(e.clientX - rect.left, e.clientY - rect.top, rect, false);
      if (zone === 'yscale') this.setAutoScaleY(true);
      else this.resetZoom();
    });

    // Mouse drag — tracked on WINDOW so dragging outside the axis rail edge keeps stretching smoothly!
    c.addEventListener('mousedown', (e) => {
      if (!this.bars.length || e.button !== 0) return;
      e.preventDefault();
      this._beginDrag(e.clientX, e.clientY, false);
    });

    window.addEventListener('mousemove', (e) => {
      if (this.dragMode) {
        this._moveDrag(e.clientX, e.clientY);
        return;
      }
      const rect = c.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const z = this._hitZone(x, y, rect, false);
      this.hoverZone = z;
      const overHandle = Boolean(this._onTradeLevelDragCommit && this._hitTradeHandle(x, y, false));
      c.style.cursor = overHandle ? 'ns-resize' : (z === 'yscale' ? 'ns-resize' : z === 'xscale' ? 'ew-resize' : 'crosshair');
      this.crosshair = { x, y };
      this.render();
    });

    window.addEventListener('mouseup', () => this._endDrag());

    c.addEventListener('mouseleave', () => {
      if (!this.dragMode) {
        this.crosshair = null;
        this.hoverZone = 'pan';
        this.render();
      }
    });

    // Full Android Touch Support: Y-axis vertical stretch, X-axis horizontal stretch, Plot pan, 2-finger pinch, double-tap reset
    c.addEventListener('touchstart', (e) => {
      if (!this.bars.length) return;
      if (e.touches.length === 1) {
        const t = e.touches[0];
        const rect = c.getBoundingClientRect();
        const zone = this._hitZone(t.clientX - rect.left, t.clientY - rect.top, rect, true);

        // Detect double-tap on axis/plot to reset
        const now = Date.now();
        if (now - this._lastTapTime < 300 && this._lastTapZone === zone) {
          this._lastTapTime = 0;
          if (zone === 'yscale') this.setAutoScaleY(true);
          else this.resetZoom();
          return;
        }
        this._lastTapTime = now;
        this._lastTapZone = zone;

        this._pinchDist = 0;
        this._beginDrag(t.clientX, t.clientY, true);
      } else if (e.touches.length === 2) {
        this.dragMode = null;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        this._pinchDist = Math.hypot(dx, dy);
        this.dragStartVisible = this.visibleCount;
      }
    }, { passive: false });

    c.addEventListener('touchmove', (e) => {
      if (!this.bars.length) return;
      if (e.touches.length === 1 && this.dragMode) {
        e.preventDefault(); // Prevent mobile browser scroll while stretching X/Y axis or panning
        this._moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      } else if (e.touches.length === 2 && this._pinchDist > 10) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const ratio = this._pinchDist / Math.max(10, dist);
        const maxBars = Math.max(40, this.bars.length + 12);
        this.visibleCount = Math.max(12, Math.min(maxBars, Math.round(this.dragStartVisible * ratio)));
        this._clampOffset();
        this.render();
      }
    }, { passive: false });

    c.addEventListener('touchend', () => this._endDrag());
    c.addEventListener('touchcancel', () => this._endDrag());
  }

  _fmtPrice(v) {
    if (!Number.isFinite(v)) return '--';
    return v.toFixed(this.precision);
  }

  _fmtTime(ts) {
    if (!Number.isFinite(ts)) return '--';
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const d = new Date(ts + 19800000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mon = MONTHS[d.getUTCMonth()];
    if (this.timeframe === '1d') return `${dd} ${mon} ${String(d.getUTCFullYear()).slice(-2)}`;
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${dd} ${mon} ${hh}:${mi}`;
  }

  _fmtAxisTime(ts, prevTs = null) {
    if (!Number.isFinite(ts)) return '';
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const d = new Date(ts + 19800000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mon = MONTHS[d.getUTCMonth()];
    if (this.timeframe === '1d') return `${dd} ${mon}`;
    const prevDay = Number.isFinite(prevTs) ? new Date(prevTs + 19800000).getUTCDate() : null;
    if (prevDay !== null && prevDay !== d.getUTCDate()) {
      return `${dd} ${mon}`;
    }
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mi}`;
  }

  _calcNicePriceTicks(minP, maxP, targetCount = 6) {
    const span = maxP - minP;
    if (!Number.isFinite(span) || span <= 0) return [minP, maxP];
    const rough = span / Math.max(2, targetCount);
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / mag;
    let step = mag;
    if (norm >= 7.5) step = 10 * mag;
    else if (norm >= 3.5) step = 5 * mag;
    else if (norm >= 1.75) step = 2.5 * mag;
    else if (norm >= 1.2) step = 2 * mag;
    const first = Math.ceil(minP / step) * step;
    const ticks = [];
    for (let v = first; v <= maxP + step * 0.001 && ticks.length < 16; v += step) {
      ticks.push(Number(v.toFixed(this.precision)));
    }
    return ticks.length >= 2 ? ticks : [minP, (minP + maxP) / 2, maxP];
  }

  render() {
    this._lastRenderTs = Date.now();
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
      ctx.fillText('Drag Right Price Axis (Y) or Bottom Time Axis (X) to stretch · Double-tap axis to Auto', width / 2, height / 2 + 14);
      if (this.legendEl) this.legendEl.textContent = 'No OHLC bars loaded.';
      return;
    }

    const padTop = 12;
    const padLeft = 8;
    const padRight = 84;
    const padBottom = 34;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    this._clampOffset();
    const effectiveRight = Math.max(0, this.rightOffset);
    const emptyRightSlots = this.rightOffset < 0 ? Math.abs(this.rightOffset) : 0;
    const endIdx = Math.max(1, this.bars.length - effectiveRight);
    const barsToTake = Math.max(5, this.visibleCount - emptyRightSlots);
    const startIdx = Math.max(0, endIdx - barsToTake);
    const slice = this.bars.slice(startIdx, endIdx);
    if (!slice.length) return;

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

    const rsiH = this.overlays.rsi ? Math.round(plotH * 0.19) : 0;
    const volH = (this.overlays.volume && maxVol > 0) ? Math.round(plotH * 0.14) : 0;
    const gaps = (rsiH ? 8 : 0) + (volH ? 6 : 0);
    const priceH = Math.max(120, plotH - volH - rsiH - gaps);

    // Subtle visual highlight on active/hovered Y-axis and X-axis stretch rails
    if (this.dragMode === 'yscale' || this.hoverZone === 'yscale') {
      ctx.fillStyle = this.dragMode === 'yscale' ? 'rgba(59, 130, 246, 0.14)' : 'rgba(59, 130, 246, 0.06)';
      ctx.fillRect(padLeft + plotW, padTop, padRight, plotH);
    }
    if (this.dragMode === 'xscale' || this.hoverZone === 'xscale') {
      ctx.fillStyle = this.dragMode === 'xscale' ? 'rgba(59, 130, 246, 0.14)' : 'rgba(59, 130, 246, 0.06)';
      ctx.fillRect(padLeft, padTop + plotH, plotW, padBottom);
    }

    if (!this.autoScaleY && Number.isFinite(this.manualMinP) && Number.isFinite(this.manualMaxP) && this.manualMaxP > this.manualMinP) {
      minP = this.manualMinP;
      maxP = this.manualMaxP;
    }
    this._lastBounds = { minP, maxP, priceH, padTop };

    const yOf = (p) => padTop + ((maxP - p) / (maxP - minP)) * priceH;
    const totalSlots = Math.max(slice.length, slice.length + emptyRightSlots);
    const stepX = plotW / totalSlots;
    const xOf = (k) => padLeft + (k + 0.5) * stepX;
    const candleW = Math.max(2, Math.min(18, stepX * 0.68));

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

    const priceTicks = this._calcNicePriceTicks(minP, maxP, 6);
    for (const pVal of priceTicks) {
      const y = Math.round(yOf(pVal)) + 0.5;
      if (y < padTop + 4 || y > padTop + priceH - 4) continue;
      if (this.overlays.grid) {
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
      }
      ctx.fillText(this._fmtPrice(pVal), padLeft + plotW + 6, y + 3);
    }

    // Axis separator borders
    ctx.strokeStyle = th.grid;
    ctx.beginPath();
    ctx.moveTo(padLeft + plotW + 0.5, padTop);
    ctx.lineTo(padLeft + plotW + 0.5, padTop + plotH);
    ctx.moveTo(padLeft, padTop + plotH + 0.5);
    ctx.lineTo(padLeft + plotW, padTop + plotH + 0.5);
    ctx.stroke();

    // Smart Non-Clipping IST Time X-Axis Labels (Day boundaries bolded, clean HH:MM intraday)
    const minLabelGapPx = 76;
    let lastDrawnX = -999;
    let prevLabelTs = null;
    ctx.textAlign = 'center';
    for (let k = 0; k < slice.length; k++) {
      const x = Math.round(xOf(k)) + 0.5;
      const curTs = slice[k].time;
      const prevBarTs = k > 0 ? slice[k - 1].time : null;
      const isDayChange = Number.isFinite(prevBarTs) && this.timeframe !== '1d' &&
        (new Date(curTs + 19800000).getUTCDate() !== new Date(prevBarTs + 19800000).getUTCDate());
      const spacedOk = (x - lastDrawnX) >= minLabelGapPx;
      const withinEdges = x >= padLeft + 26 && x <= padLeft + plotW - 26;
      if (!withinEdges) continue;
      if (!spacedOk && !(isDayChange && (x - lastDrawnX) >= 48)) continue;

      if (this.overlays.grid) {
        ctx.strokeStyle = isDayChange ? th.axisText + '33' : th.grid;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();
      }
      const lbl = this._fmtAxisTime(curTs, isDayChange ? prevBarTs : prevLabelTs);
      ctx.fillStyle = isDayChange ? th.text : th.axisText;
      ctx.font = isDayChange ? '700 10.5px "JetBrains Mono", monospace' : '500 10.5px "JetBrains Mono", monospace';
      ctx.fillText(lbl, x, padTop + plotH + 16);
      lastDrawnX = x;
      prevLabelTs = curTs;
    }
    ctx.font = '500 10.5px "JetBrains Mono", monospace';

    // Subtle axis drag-cue labels in corner
    ctx.fillStyle = th.axisText;
    ctx.font = '700 8.5px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.autoScaleY ? 'AUTO Y' : 'MAN Y', padLeft + plotW + padRight / 2, padTop + plotH + 16);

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


    // 09:30–09:35 ORB High / Mid / Low session range lines
    if (this.overlays.orb && this.orbRange && this.timeframe !== '1d') {
      const orbLines = [
        { lbl: 'ORB H', val: this.orbRange.high, color: th.bull, dash: [6, 3] },
        { lbl: 'ORB M', val: this.orbRange.mid,  color: th.warn, dash: [2, 3] },
        { lbl: 'ORB L', val: this.orbRange.low,  color: th.bear, dash: [6, 3] }
      ];
      const orbStartK = slice.findIndex((b) => b.time >= this.orbRange.barTime);
      const xStart = orbStartK >= 0 ? Math.max(padLeft, xOf(orbStartK)) : padLeft;
      orbLines.forEach((ln) => {
        if (!Number.isFinite(ln.val) || ln.val < minP || ln.val > maxP) return;
        const y = Math.round(yOf(ln.val)) + 0.5;
        ctx.save();
        ctx.strokeStyle = ln.color;
        ctx.lineWidth = ln.lbl === 'ORB M' ? 1 : 1.35;
        ctx.setLineDash(ln.dash);
        ctx.beginPath(); ctx.moveTo(xStart, y); ctx.lineTo(padLeft + plotW, y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = ln.color;
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${ln.lbl} ${this._fmtPrice(ln.val)}`, padLeft + plotW - 4, y - 3);
        ctx.restore();
      });
    }

    // Active Trade Entry / SL / T1-T3 lines (Spot-Anchored for Index Options & Spreads!)
    this._tradeDragHandles = [];
    if (this.overlays.trades && this.trades.length) {
      const matchingTrades = this.trades.filter((t) => t.status !== 'CLOSED' && (t.instrument === this.symbol || t.underlying === this.symbol));
      matchingTrades.slice(0, 2).forEach((activeTrade, tIdx) => {
        const useSpot = activeTrade.underlying === this.symbol && activeTrade.spotTracking;
        const isSp = activeTrade.structureType === 'SPREAD';
        const tagPrefix = isSp ? 'SPD ' : '';
        let lines = [];

        if (useSpot) {
          const st = activeTrade.spotTracking;
          if (isSp && activeTrade.spreadMeta?.bias === 'NEUTRAL') {
            lines = [
              { lbl: 'IC SPOT', val: st.spotEntry, color: th.accent, field: null },
              { lbl: 'IC LOW SL', val: st.rangeLowerSL, color: th.bear, field: 'rangeLowerSL' },
              { lbl: 'IC HIGH SL', val: st.rangeUpperSL, color: th.bear, field: 'rangeUpperSL' }
            ];
          } else {
            lines = [
              { lbl: `${tagPrefix}ENTRY`, val: st.spotEntry, color: th.accent, field: null },
              { lbl: `${tagPrefix}SL`, val: st.currentSpotSL, color: th.bear, field: 'spotSL' },
              { lbl: `${tagPrefix}T1`, val: st.spotTargets?.t1, color: th.bull, field: 'spotT1' },
              { lbl: `${tagPrefix}T2`, val: st.spotTargets?.t2, color: th.bull, field: 'spotT2' },
              { lbl: `${tagPrefix}T3`, val: st.spotTargets?.t3, color: th.bull, field: 'spotT3' }
            ];
          }
        } else {
          lines = [
            { lbl: 'ENTRY', val: activeTrade.originalEntry, color: th.accent, field: null },
            { lbl: 'SL', val: activeTrade.currentSL, color: th.bear, field: 'optSL' },
            { lbl: 'T1', val: activeTrade.targets?.t1, color: th.bull, field: 'optT1' },
            { lbl: 'T2', val: activeTrade.targets?.t2, color: th.bull, field: 'optT2' },
            { lbl: 'T3', val: activeTrade.targets?.t3, color: th.bull, field: 'optT3' }
          ];
        }

        const pillOffsetX = tIdx * 82;
        lines.forEach((ln) => {
          const isBeingDragged = Boolean(
            this._activeTradeDrag &&
            this._activeTradeDrag.tradeId === activeTrade.tradeId &&
            this._activeTradeDrag.field === ln.field
          );
          const drawVal = isBeingDragged ? this._activeTradeDrag.previewPrice : ln.val;
          if (!Number.isFinite(drawVal) || drawVal < minP || drawVal > maxP) return;
          const y = Math.round(yOf(drawVal)) + 0.5;
          const canDrag = Boolean(ln.field && typeof this._onTradeLevelDragCommit === 'function');
          ctx.save();
          ctx.strokeStyle = ln.color;
          ctx.lineWidth = isBeingDragged ? 2.4 : (ln.lbl.includes('SL') || ln.lbl.includes('ENTRY') ? 1.5 : 1);
          ctx.setLineDash(isBeingDragged ? [3, 2] : (ln.lbl.includes('ENTRY') || ln.lbl.includes('SPOT') ? [] : [5, 3]));
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);

          const dispTxt = canDrag ? `⋮ ${ln.lbl} ${drawVal.toFixed(this.precision === 0 ? 0 : 1)}` : ln.lbl;
          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          const pillW = Math.max(54, ctx.measureText(dispTxt).width + 12);
          const pillX = padLeft + 4 + pillOffsetX;
          const pillY = y - 8;
          ctx.fillStyle = ln.color;
          ctx.fillRect(pillX, pillY, pillW, 16);
          if (isBeingDragged) {
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(pillX, pillY, pillW, 16);
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'left';
          ctx.fillText(dispTxt, pillX + 5, y + 3);
          ctx.restore();

          if (canDrag) {
            this._tradeDragHandles.push({
              tradeId: activeTrade.tradeId,
              field: ln.field,
              lbl: ln.lbl,
              color: ln.color,
              isSpot: Boolean(useSpot),
              origVal: ln.val,
              x: pillX,
              y: pillY,
              w: pillW,
              h: 16
            });
          }
        });
      });
    }

    // Price pane drawings (clipped)
    ctx.save();
    clipPrice();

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
        const x = xOf(k), y = yOf(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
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
          const g0 = startIdx + k - 1, g1 = startIdx + k;
          const v0 = this.series.st[g0], v1 = this.series.st[g1];
          const d0 = this.series.dir[g0], d1 = this.series.dir[g1];
          if (!Number.isFinite(v0) || !Number.isFinite(v1) || d0 !== d1) continue;
          ctx.strokeStyle = d1 < 0 ? th.bull : th.bear;
          ctx.beginPath();
          ctx.moveTo(xOf(k - 1), yOf(v0));
          ctx.lineTo(xOf(k), yOf(v1));
          ctx.stroke();
        }
      }
    }

    // Optional TradingView-Style SL/TP Risk-Reward Boxes (Up to T3 with T1/T2 dividers — 0ms cost when OFF!)
    if (this.overlays.sltpBoxes && this.signals.length) {
      for (const s of this.signals) {
        if (!Number.isFinite(s.entry) || !Number.isFinite(s.sl) || !Number.isFinite(s.t3)) continue;
        let idx = -1;
        if (this.timeframe === '5m' && Number.isInteger(s.barIndex) && this.bars[s.barIndex]?.time === s.timestamp) {
          idx = s.barIndex;
        } else {
          for (let i = startIdx; i < endIdx; i++) {
            const nextT = i + 1 < this.bars.length ? this.bars[i + 1].time : Infinity;
            if (s.timestamp >= this.bars[i].time && s.timestamp < nextT) { idx = i; break; }
          }
        }
        if (idx < startIdx || idx >= endIdx) continue;
        // Simulate exact exit candle index within visible bars so box ends where trade actually exited!
        const isLong = s.direction === 'LONG';
        let exIdx = Math.min(this.bars.length - 1, idx + 14);
        let curSL = s.sl, hitT1 = false, hitT2 = false;
        const sigDay = new Date(s.timestamp + 19800000).toISOString().slice(0, 10);
        for (let j = idx + 1; j < this.bars.length; j++) {
          const bj = this.bars[j];
          if (new Date(bj.time + 19800000).toISOString().slice(0, 10) !== sigDay) { exIdx = j - 1; break; }
          if (isLong ? bj.low <= curSL : bj.high >= curSL) { exIdx = j; break; }
          if (isLong ? bj.high >= s.t3 : bj.low <= s.t3) { exIdx = j; break; }
          if (Number.isFinite(s.t2) && (isLong ? bj.high >= s.t2 : bj.low <= s.t2)) { hitT1 = true; hitT2 = true; curSL = isLong ? Math.max(curSL, s.t1) : Math.min(curSL, s.t1); }
          else if (Number.isFinite(s.t1) && (isLong ? bj.high >= s.t1 : bj.low <= s.t1)) { hitT1 = true; curSL = isLong ? Math.max(curSL, s.entry) : Math.min(curSL, s.entry); }
          exIdx = j;
        }
        const k0 = idx - startIdx;
        const k1 = Math.max(k0 + 2, Math.min(slice.length - 1, exIdx - startIdx));
        const bx0 = xOf(k0) - barStep * 0.35;
        const bw = Math.max(barStep * 2.2, (xOf(k1) + barStep * 0.35) - bx0);
        const yE = yOf(s.entry), ySL = yOf(s.sl), yT3 = yOf(s.t3);
        ctx.save();
        // Risk box (Entry -> SL)
        ctx.fillStyle = 'rgba(239, 68, 68, 0.13)';
        ctx.fillRect(bx0, Math.min(yE, ySL), bw, Math.max(2, Math.abs(ySL - yE)));
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.8)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(bx0, ySL); ctx.lineTo(bx0 + bw, ySL); ctx.stroke();
        // Reward box (Entry -> T3)
        ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
        ctx.fillRect(bx0, Math.min(yE, yT3), bw, Math.max(3, Math.abs(yT3 - yE)));
        ctx.strokeStyle = 'rgba(5, 150, 105, 0.8)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(bx0, yT3); ctx.lineTo(bx0 + bw, yT3); ctx.stroke();
        // Internal T1 & T2 dashed lines
        ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)'; ctx.lineWidth = 1;
        if (Number.isFinite(s.t1)) { const yt1 = yOf(s.t1); ctx.beginPath(); ctx.moveTo(bx0, yt1); ctx.lineTo(bx0 + bw, yt1); ctx.stroke(); }
        if (Number.isFinite(s.t2)) { const yt2 = yOf(s.t2); ctx.beginPath(); ctx.moveTo(bx0, yt2); ctx.lineTo(bx0 + bw, yt2); ctx.stroke(); }
        ctx.setLineDash([]);
        ctx.strokeStyle = th.accent; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(bx0, yE); ctx.lineTo(bx0 + bw, yE); ctx.stroke();
        ctx.restore();
      }
    }

    if (this.overlays.signals && this.signals.length) {
      for (const s of this.signals) {
        let idx = -1;
        if (this.timeframe === '5m' && Number.isInteger(s.barIndex) && this.bars[s.barIndex]?.time === s.timestamp) {
          idx = s.barIndex;
        } else {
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
        const tagPfx = s.strategyTag && s.strategyTag !== 'ST' ? `${s.strategyTag} ` : (s.tier === 'STRONG' ? '★' : '');
        ctx.fillText(`${tagPfx}${s.optionBias}`, x, isLong ? y + 14 : y - 9);
      }
    }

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

    ctx.restore(); // End price clip

    // Volume Pane (Real Exchange Volume OR Real Near-Month Futures / ETF Proxy Volume + 20-SMA Surge Line!)
    const volTopY = padTop + priceH + (volH ? 6 : 0);
    if (this.overlays.volume && volH > 0 && maxVol > 0) {
      const volBaseY = volTopY + volH;
      const vRatioArr = this.series?.volRatio || null;
      const vSmaArr = this.series?.volSma || null;
      for (let k = 0; k < slice.length; k++) {
        const b = slice[k];
        const gi = startIdx + k;
        const vh = ((b.volume || 0) / maxVol) * volH;
        const x = xOf(k) - candleW / 2;
        const isSurge = Number.isFinite(vRatioArr?.[gi]) && vRatioArr[gi] >= 1.25;
        ctx.fillStyle = b.close >= b.open
          ? (isSurge ? 'rgba(16, 185, 129, 0.65)' : 'rgba(16, 185, 129, 0.28)')
          : (isSurge ? 'rgba(239, 68, 68, 0.65)' : 'rgba(239, 68, 68, 0.28)');
        ctx.fillRect(x, volBaseY - vh, candleW, vh);
      }
      if (vSmaArr) {
        ctx.save();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        let vStarted = false;
        for (let k = 0; k < slice.length; k++) {
          const sv = vSmaArr[startIdx + k];
          if (!Number.isFinite(sv) || sv <= 0) { vStarted = false; continue; }
          const x = xOf(k), y = volBaseY - (sv / maxVol) * volH;
          if (!vStarted) { ctx.moveTo(x, y); vStarted = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }
      const vSrc = this.series?.volSource;
      const vTag = vSrc === 'FUTURES' ? `FUT VOL (${this.series?.volProxySymbol || 'NEAR FUT'})` : vSrc === 'ETF_PROXY' ? `ETF VOL (${this.series?.volProxySymbol || 'PROXY'})` : 'VOL (20 SMA)';
      ctx.fillStyle = th.axisText;
      ctx.font = '700 9px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(vTag, padLeft + 4, volTopY + 10);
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

    // Last price pill + live candle countdown timer on Y-axis
    if (lastBar) {
      const ly = Math.max(padTop + 14, Math.min(padTop + priceH - 18, yOf(lastBar.close)));
      const bull = lastBar.close >= lastBar.open;
      ctx.fillStyle = bull ? th.bull : th.bear;
      ctx.fillRect(padLeft + plotW + 1, ly - 10, padRight - 3, 28);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(this._fmtPrice(lastBar.close), padLeft + plotW + 5, ly + 1.5);
      ctx.fillStyle = 'rgba(255,255,255,0.86)';
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.fillText(this._getCandleCountdownText(), padLeft + plotW + 5, ly + 13.5);
    }

    // Floating active scale pill while stretching X or Y axis
    if (this.dragMode === 'yscale' || this.dragMode === 'xscale') {
      const txt = this.dragMode === 'yscale' ? 'STRETCHING Y-AXIS (Double-tap to Auto)' : `STRETCHING X-AXIS (${this.visibleCount} bars)`;
      ctx.save();
      ctx.fillStyle = th.accent;
      ctx.fillRect(padLeft + 8, padTop + 6, Math.min(plotW - 16, 236), 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(txt, padLeft + 14, padTop + 19);
      ctx.restore();
    }

    // Crosshair & Legend
    let inspectIdx = slice.length - 1;
    if (this.crosshair && !this.dragMode && this.crosshair.x >= padLeft && this.crosshair.x <= padLeft + plotW && this.crosshair.y >= padTop && this.crosshair.y <= padTop + plotH) {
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
      const pillW = 94;
      const clampedX = Math.max(padLeft + pillW / 2, Math.min(padLeft + plotW - pillW / 2, snapX));
      ctx.fillStyle = th.badgeBg;
      ctx.fillRect(clampedX - pillW / 2, padTop + plotH + 3, pillW, 18);
      ctx.fillStyle = th.badgeText;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(tStr, clampedX, padTop + plotH + 15);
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
        `${b.volumeSource === 'FUTURES' ? 'FutVol' : b.volumeSource === 'ETF_PROXY' ? 'EtfVol' : 'Vol'} <span class="num">${(b.volume || 0).toLocaleString('en-IN')}${Number.isFinite(s.volRatio?.[gi]) ? ` (${s.volRatio[gi].toFixed(1)}×)` : ''}</span>`
      ];
      if (this.overlays.supertrend && Number.isFinite(s.st?.[gi])) parts.push(`<span style="color:${s.dir[gi] < 0 ? th.bull : th.bear}">ST ${this._fmtPrice(s.st[gi])}</span>`);
      if (this.overlays.ema8 && Number.isFinite(s.ema8?.[gi])) parts.push(`<span style="color:#2563EB">EMA8 ${this._fmtPrice(s.ema8[gi])}</span>`);
      if (this.overlays.ema13 && Number.isFinite(s.ema13?.[gi])) parts.push(`<span style="color:#06B6D4">EMA13 ${this._fmtPrice(s.ema13[gi])}</span>`);
      if (this.overlays.ema21 && Number.isFinite(s.emaFast?.[gi])) parts.push(`<span style="color:#D97706">EMA21 ${this._fmtPrice(s.emaFast[gi])}</span>`);
      if (this.overlays.ema50 && Number.isFinite(s.ema50?.[gi])) parts.push(`<span style="color:#EC4899">EMA50 ${this._fmtPrice(s.ema50[gi])}</span>`);
      if (this.overlays.ema200 && Number.isFinite(s.emaTrend?.[gi])) parts.push(`<span style="color:${th.ema200}">EMA200 ${this._fmtPrice(s.emaTrend[gi])}</span>`);
      if (this.overlays.vwap && Number.isFinite(s.vwap?.[gi])) { const vLbl = s.vwapMode === 'FUTURES_VWAP' ? 'VWAP(FUT)' : s.vwapMode === 'ETF_VWAP' ? 'VWAP(ETF)' : s.vwapIsTwap ? 'VWAP(TWAP)' : 'VWAP'; parts.push(`<span style="color:#8B5CF6">${vLbl} ${this._fmtPrice(s.vwap[gi])}</span>`); }
      if (this.overlays.bb && Number.isFinite(s.bbUpper?.[gi]) && Number.isFinite(s.bbLower?.[gi])) parts.push(`<span style="color:#0EA5E9">BB ${this._fmtPrice(s.bbUpper[gi])}/${this._fmtPrice(s.bbMid?.[gi])}/${this._fmtPrice(s.bbLower[gi])}</span>`);
      if (this.overlays.rsi && Number.isFinite(s.rsi?.[gi])) parts.push(`<span style="color:#A855F7">RSI ${s.rsi[gi].toFixed(1)}</span>`);
      this.legendEl.innerHTML = parts.join(' · ');
    }
  }
}
