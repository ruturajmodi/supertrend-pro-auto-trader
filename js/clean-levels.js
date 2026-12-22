// js/clean-levels.js
// Extracted calculation engine from Clean Levels Pro v6.10:
// - Daily PDH/PDL, Prev Open, Pivot, CPR Top/Base, Classic R1/R2/S1/S2, Camarilla H3/H4/H5/L3/L4
// - Confluence clustering (0.18% tol, 0.25 extra weight, 0.32% min spacing, 6 selected levels, 0.0465% half-zone)
// - 5m Intraday Playbook (4 setups, 14% Daily ATR SL buffer, nearest-level targets)
// - Multi-day Swing Trading (4 setups, 42% Daily ATR SL buffer, daily-close confirmation)
// - Non-mutating confluence context overlay for Supertrend signals

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function roundTo(val, decimals = 2) {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

function fmtNum(val, decimals = 2) {
  if (!isNum(val)) return '--';
  return val.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function calcRR(entry, sl, tp) {
  if (!isNum(entry) || !isNum(sl) || !isNum(tp)) return '1 : 2.0';
  const risk = Math.abs(entry - sl);
  const reward = Math.abs(tp - entry);
  return risk < 1e-6 ? '1 : 2.0' : `1 : ${Math.max(0.5, Math.min(9.9, reward / risk)).toFixed(1)}`;
}

/**
 * Compute 14-day ATR from completed daily OHLC bars (exact Clean Levels v6.10 formula).
 */
export function computeDailyATR14(dailyBars, fallbackPrice = 100) {
  if (!Array.isArray(dailyBars) || dailyBars.length < 2) {
    const last = dailyBars?.[dailyBars.length - 1];
    return last ? Math.max(last.high - last.low, fallbackPrice * 0.01) : fallbackPrice * 0.01;
  }
  const trs = [];
  for (let i = 1; i < dailyBars.length; i++) {
    const cur = dailyBars[i];
    const pc = dailyBars[i - 1].close;
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - pc), Math.abs(cur.low - pc)));
  }
  const recent = trs.slice(-14);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

/**
 * Select the last COMPLETED historical daily session candle.
 * Drops the last bar only if its IST date equals today's IST date.
 */
export function selectCompletedDailyBar(dailyBars, nowMs = Date.now()) {
  if (!Array.isArray(dailyBars) || !dailyBars.length) return null;
  const todayIST = new Date(nowMs + 19800000).toISOString().slice(0, 10);
  const last = dailyBars[dailyBars.length - 1];
  const lastDate = last.date || new Date(last.time + 19800000).toISOString().slice(0, 10);

  if (lastDate === todayIST && dailyBars.length >= 2) {
    return {
      prevBar: dailyBars[dailyBars.length - 2],
      todayBar: last,
      todayOpen: last.open,
      ohlcDate: dailyBars[dailyBars.length - 2].date || new Date(dailyBars[dailyBars.length - 2].time + 19800000).toISOString().slice(0, 10)
    };
  }
  return {
    prevBar: last,
    todayBar: null,
    todayOpen: last.close,
    ohlcDate: lastDate
  };
}

/**
 * Exact Clean Levels Pro v6.10 daily level & confluence clustering engine.
 */
export function computeCleanLevels(ohlc, todayOpen = null, options = {}) {
  const levelDecimals = isNum(options.levelDecimals) ? options.levelDecimals : 0;
  const o = Number(ohlc.open ?? ohlc.o);
  const h = Number(ohlc.high ?? ohlc.h);
  const l = Number(ohlc.low ?? ohlc.l);
  const c = Number(ohlc.close ?? ohlc.c);
  const range = h - l;

  const P = (h + l + c) / 3;
  const bcRaw = (h + l) / 2;
  const tcRaw = (2 * P) - bcRaw;
  const cprTop = Math.max(bcRaw, tcRaw);
  const cprBase = Math.min(bcRaw, tcRaw);
  const R1 = 2 * P - l;
  const S1 = 2 * P - h;
  const R2 = P + range;
  const S2 = P - range;
  const camH3 = c + (range * 1.1) / 4;
  const camH4 = c + (range * 1.1) / 2;
  const camH5 = (h / l) * c;
  const camL3 = c - (range * 1.1) / 4;
  const camL4 = c - (range * 1.1) / 2;

  const r = (v) => roundTo(v, levelDecimals);
  const f = (v) => fmtNum(r(v), levelDecimals);

  const candidates = [
    { price: h, label: `PDH (${f(h)})`, short: 'PDH', weight: 10, core: true },
    { price: l, label: `PDL (${f(l)})`, short: 'PDL', weight: 10, core: true },
    { price: P, label: `Daily Pivot (${f(P)})`, short: 'Daily Pivot', weight: 10, core: true },
    { price: cprTop, label: `CPR Top (${f(cprTop)})`, short: 'CPR Top', weight: 9, core: true },
    { price: cprBase, label: `CPR Base (${f(cprBase)})`, short: 'CPR Base', weight: 9, core: true },
    { price: R1, label: `Classic R1 (${f(R1)})`, short: 'Classic R1', weight: 8.5, core: true },
    { price: S1, label: `Classic S1 (${f(S1)})`, short: 'Classic S1', weight: 8.5, core: false },
    { price: camH4, label: 'Camarilla H4', short: 'Camarilla H4', weight: 6, core: false },
    { price: camL4, label: 'Camarilla L4', short: 'Camarilla L4', weight: 6, core: false },
    { price: camH3, label: 'Camarilla H3', short: 'Camarilla H3', weight: 5, core: false },
    { price: camL3, label: 'Camarilla L3', short: 'Camarilla L3', weight: 5, core: false },
    { price: o, label: 'Prev Day Open', short: 'Prev Day Open', weight: 5, core: false },
    { price: R2, label: `Classic R2 (${f(R2)})`, short: 'Classic R2', weight: 4, core: false },
    { price: S2, label: `Classic S2 (${f(S2)})`, short: 'Classic S2', weight: 4, core: false },
    { price: camH5, label: 'Camarilla H5', short: 'Camarilla H5', weight: 3, core: false }
  ];

  if (isNum(todayOpen) && todayOpen > 0) {
    candidates.push({ price: todayOpen, label: 'Today Open', short: 'Today Open', weight: 5, core: false });
  }

  // Confluence clustering within 0.18% of price
  const clusters = [];
  candidates
    .filter((x) => isNum(x.price) && x.price > 0)
    .sort((a, b) => b.weight - a.weight)
    .forEach((cand) => {
      const tol = cand.price * 0.0018;
      const match = clusters.find((cl) => Math.abs(cl.anchorPrice - cand.price) <= tol);
      if (match) {
        if (!match.extraLabels.includes(cand.short) && !match.primaryLabel.startsWith(cand.short)) {
          match.extraLabels.push(cand.short);
        }
        match.totalWeight += cand.weight * 0.25;
        if (cand.core) match.isCore = true;
      } else {
        clusters.push({
          anchorPrice: cand.price,
          primaryLabel: cand.label,
          extraLabels: [],
          weight: cand.weight,
          totalWeight: cand.weight,
          isCore: cand.core
        });
      }
    });

  // Select top 6 non-overlapping clusters (min spacing 0.32%)
  clusters.sort((a, b) => {
    if (a.isCore !== b.isCore) return a.isCore ? -1 : 1;
    return b.totalWeight - a.totalWeight;
  });

  const selected = [];
  clusters.forEach((cl) => {
    if (selected.length >= 6) return;
    const minSpace = cl.anchorPrice * 0.0032;
    if (!selected.some((s) => Math.abs(s.anchorPrice - cl.anchorPrice) < minSpace)) {
      selected.push(cl);
    }
  });

  const fallbackStep = Math.max(range * 0.25, c * 0.0035);
  while (selected.length < 6) {
    selected.sort((a, b) => b.anchorPrice - a.anchorPrice);
    const hi = selected.length ? selected[0].anchorPrice : c;
    const lo = selected.length ? selected[selected.length - 1].anchorPrice : c;
    const up = selected.length % 2 === 0;
    selected.push({
      anchorPrice: up ? hi + fallbackStep : Math.max(0.0001, lo - fallbackStep),
      primaryLabel: up ? 'Upper Range Extension' : 'Lower Range Extension',
      extraLabels: []
    });
  }

  // Sort strictly HIGH -> LOW (L6 down to L1) & attach bracket zone (price * 0.000465)
  selected.sort((a, b) => b.anchorPrice - a.anchorPrice);

  const levels = selected.slice(0, 6).map((cl, idx) => {
    const p = r(cl.anchorPrice);
    const halfZone = r(p * 0.000465);
    const fullTag = cl.extraLabels.length
      ? `${cl.primaryLabel} + ${cl.extraLabels.join(' + ')}`
      : cl.primaryLabel;

    return {
      id: `L${6 - idx}`,
      price: p,
      low: r(p - halfZone),
      high: r(p + halfZone),
      tag: fullTag
    };
  });

  return {
    raw: {
      pdh: h, pdl: l, prevOpen: o, prevClose: c,
      pivot: P, cprTop, cprBase,
      r1: R1, r2: R2, s1: S1, s2: S2,
      camH3, camH4, camH5, camL3, camL4
    },
    levels
  };
}

/**
 * Exact Clean Levels Pro v6.10 Intraday 5m Entry Playbook (4 setups).
 */
export function buildIntradayPlaybook(levels, cmp, dailyATR, decimals = 2) {
  const slDist = roundTo((dailyATR || cmp * 0.01) * 0.14, decimals);
  const above = levels.filter((l) => l.price >= cmp).sort((a, b) => a.price - b.price);
  const below = levels.filter((l) => l.price < cmp).sort((a, b) => b.price - a.price);

  const r1 = above[0] || levels[0];
  const r2 = above[1] || { id: 'EXT-R', price: roundTo(r1.price + slDist * 3, decimals) };
  const s1 = below[0] || levels[levels.length - 1];
  const s2 = below[1] || { id: 'EXT-S', price: roundTo(s1.price - slDist * 3, decimals) };

  const rejSL = roundTo(r1.price + slDist, decimals);
  const rejTP1 = roundTo((r1.price + s1.price) / 2, decimals);
  const boSL = roundTo(r1.price - slDist, decimals);
  const boTP1 = roundTo((r1.price + r2.price) / 2, decimals);
  const pbSL = roundTo(s1.price - slDist, decimals);
  const pbTP1 = roundTo((s1.price + r1.price) / 2, decimals);
  const bdSL = roundTo(s1.price + slDist, decimals);
  const bdTP1 = roundTo((s1.price + s2.price) / 2, decimals);

  return {
    r1, r2, s1, s2, slDist,
    setups: [
      {
        id: 'CL_RES_REJECTION',
        strategyId: 'CLEAN_LEVELS_INTRADAY',
        setupType: 'RESISTANCE_REJECTION',
        direction: 'SHORT',
        title: `Resistance Rejection at ${r1.id}`,
        confirmation: `Bearish 5m wick/close at ${r1.price}`,
        entry: r1.price,
        sl: rejSL,
        t1: rejTP1,
        t2: s1.price,
        t3: s2.price,
        rr: calcRR(r1.price, rejSL, s1.price)
      },
      {
        id: 'CL_RES_BREAKOUT',
        strategyId: 'CLEAN_LEVELS_INTRADAY',
        setupType: 'RESISTANCE_BREAKOUT',
        direction: 'LONG',
        title: `Resistance Breakout above ${r1.id}`,
        confirmation: `Clean 5m body close above ${r1.price}`,
        entry: r1.price,
        sl: boSL,
        t1: boTP1,
        t2: r2.price,
        t3: roundTo(r2.price + slDist * 2, decimals),
        rr: calcRR(r1.price, boSL, r2.price)
      },
      {
        id: 'CL_SUP_BOUNCE',
        strategyId: 'CLEAN_LEVELS_INTRADAY',
        setupType: 'SUPPORT_BOUNCE',
        direction: 'LONG',
        title: `Support Bounce at ${s1.id}`,
        confirmation: `Bullish 5m reversal candle at ${s1.price}`,
        entry: s1.price,
        sl: pbSL,
        t1: pbTP1,
        t2: r1.price,
        t3: r2.price,
        rr: calcRR(s1.price, pbSL, r1.price)
      },
      {
        id: 'CL_SUP_BREAKDOWN',
        strategyId: 'CLEAN_LEVELS_INTRADAY',
        setupType: 'SUPPORT_BREAKDOWN',
        direction: 'SHORT',
        title: `Support Breakdown below ${s1.id}`,
        confirmation: `Clean 5m body close below ${s1.price}`,
        entry: s1.price,
        sl: bdSL,
        t1: bdTP1,
        t2: s2.price,
        t3: roundTo(s2.price - slDist * 2, decimals),
        rr: calcRR(s1.price, bdSL, s2.price)
      }
    ]
  };
}

/**
 * Exact Clean Levels Pro v6.10 Multi-Day Swing Setups (4 setups, Daily Close SL).
 */
export function buildSwingSetups(levels, cmp, dailyATR, decimals = 2) {
  const swSL = roundTo((dailyATR || cmp * 0.01) * 0.42, decimals);
  const hi = levels[0].price;
  const hi2 = levels[1].price;
  const mid = levels[2].price;
  const lo2 = levels[4].price;
  const lo = levels[5].price;

  return [
    {
      id: 'CL_SWING_DEMAND_BASE',
      strategyId: 'CLEAN_LEVELS_SWING',
      direction: 'LONG',
      badge: 'BEST R:R',
      title: 'Demand Base Swing Long',
      zone: `${levels[5].id} (${levels[5].tag})`,
      entryLow: lo,
      entryHigh: lo2,
      sl: roundTo(lo - swSL, decimals),
      confirmation: 'Daily Close SL',
      tp1: mid,
      tp2: hi2,
      rr: calcRR(lo, lo - swSL, hi2)
    },
    {
      id: 'CL_SWING_DEEP_LONG',
      strategyId: 'CLEAN_LEVELS_SWING',
      direction: 'LONG',
      badge: 'DEEP VALUE',
      title: 'Deep Swing Long',
      zone: `Extended Demand below ${levels[5].id}`,
      entryLow: roundTo(lo - swSL * 1.2, decimals),
      entryHigh: lo,
      sl: roundTo(lo - swSL * 2.2, decimals),
      confirmation: 'Daily Close SL',
      tp1: lo2,
      tp2: mid,
      rr: calcRR(lo - swSL * 0.6, lo - swSL * 2.2, mid)
    },
    {
      id: 'CL_SWING_BREAKOUT_MOMENTUM',
      strategyId: 'CLEAN_LEVELS_SWING',
      direction: 'LONG',
      badge: 'MOMENTUM',
      title: 'Breakout Momentum Long',
      zone: `Daily Close above ${levels[1].id} (${hi2})`,
      entryLow: hi2,
      entryHigh: hi2,
      sl: mid,
      confirmation: 'Daily Close above L5',
      tp1: hi,
      tp2: roundTo(hi + swSL * 1.4, decimals),
      rr: calcRR(hi2, mid, hi + swSL * 1.4)
    },
    {
      id: 'CL_SWING_SUPPLY_SHORT',
      strategyId: 'CLEAN_LEVELS_SWING',
      direction: 'SHORT',
      badge: 'SUPPLY',
      title: 'Supply Swing Short',
      zone: `Daily rejection at ${levels[0].id} (${levels[0].tag})`,
      entryLow: hi2,
      entryHigh: hi,
      sl: roundTo(hi + swSL, decimals),
      confirmation: 'Daily Close SL',
      tp1: mid,
      tp2: lo2,
      rr: calcRR(hi, hi + swSL, lo2)
    }
  ];
}

/**
 * Evaluate Clean Levels market context & confluence for any Supertrend signal
 * WITHOUT modifying the original Supertrend trigger conditions.
 */
export function evaluateLevelConfluence(signal, levels, dailyATR) {
  if (!levels || !levels.length) return null;
  const price = signal.entry;
  const zoneThreshold = (dailyATR || price * 0.01) * 0.06;

  const above = levels.filter((l) => l.price >= price).sort((a, b) => a.price - b.price);
  const below = levels.filter((l) => l.price < price).sort((a, b) => b.price - a.price);
  const nearestRes = above[0] || null;
  const nearestSup = below[0] || null;
  const nearestAny = [...levels].sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))[0];
  const inZone = nearestAny && Math.abs(nearestAny.price - price) <= zoneThreshold;

  let alignment = 'NEUTRAL';
  if (signal.direction === 'LONG') {
    if (nearestRes && (nearestRes.price - price) <= zoneThreshold) {
      alignment = 'CAUTION_NEAR_RESISTANCE';
    } else if (nearestSup && (price - nearestSup.price) <= zoneThreshold * 2.5) {
      alignment = 'CONFLUENCE_SUPPORT';
    } else {
      alignment = 'CLEAR_ROOM_UP';
    }
  } else {
    if (nearestSup && (price - nearestSup.price) <= zoneThreshold) {
      alignment = 'CAUTION_NEAR_SUPPORT';
    } else if (nearestRes && (nearestRes.price - price) <= zoneThreshold * 2.5) {
      alignment = 'CONFLUENCE_RESISTANCE';
    } else {
      alignment = 'CLEAR_ROOM_DOWN';
    }
  }

  return {
    nearestRes: nearestRes ? { id: nearestRes.id, price: nearestRes.price, dist: Number((nearestRes.price - price).toFixed(2)) } : null,
    nearestSup: nearestSup ? { id: nearestSup.id, price: nearestSup.price, dist: Number((price - nearestSup.price).toFixed(2)) } : null,
    inZone: Boolean(inZone),
    zoneLevel: inZone ? nearestAny.id : null,
    alignment
  };
}
