// js/market-data.js
// Unified Instrument Master & Market Data Adapters (Yahoo via Worker + Angel One via Worker + CSV)

export const INSTRUMENT_MASTER = [
  // Indices
  { symbol: 'NIFTY', yahoo: '^NSEI', angelToken: '99926000', name: 'NIFTY 50', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 65, strikeStep: 50, precision: 2, levelDecimals: 0, expiry: 'TUE (Weekly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'BANKNIFTY', yahoo: '^NSEBANK', angelToken: '99926009', name: 'BANK NIFTY', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 30, strikeStep: 100, precision: 2, levelDecimals: 0, expiry: 'TUE (Monthly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'FINNIFTY', yahoo: 'NIFTY_FIN_SERVICE.NS', angelToken: '99926037', name: 'FIN NIFTY', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 60, strikeStep: 50, precision: 2, levelDecimals: 0, expiry: 'TUE (Monthly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'SENSEX', yahoo: '^BSESN', angelToken: '99919000', name: 'BSE SENSEX', category: 'INDEX', type: 'INDEX', exchange: 'BSE', lotSize: 20, strikeStep: 100, precision: 2, levelDecimals: 0, expiry: 'THU (Weekly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'INDIAVIX', yahoo: '^INDIAVIX', angelToken: '99926017', name: 'India VIX', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 1, strikeStep: 1, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: [], status: 'ACTIVE' },

  // NSE Cash / F&O Stocks
  { symbol: 'RELIANCE', yahoo: 'RELIANCE.NS', angelToken: '2885', name: 'Reliance Industries', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 500, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'HDFCBANK', yahoo: 'HDFCBANK.NS', angelToken: '1333', name: 'HDFC Bank', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 650, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'ICICIBANK', yahoo: 'ICICIBANK.NS', angelToken: '4963', name: 'ICICI Bank', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 700, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'INFY', yahoo: 'INFY.NS', angelToken: '1594', name: 'Infosys', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 400, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'TCS', yahoo: 'TCS.NS', angelToken: '11536', name: 'TCS', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 225, strikeStep: 50, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'SBIN', yahoo: 'SBIN.NS', angelToken: '3045', name: 'State Bank of India', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 750, strikeStep: 10, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'AXISBANK', yahoo: 'AXISBANK.NS', angelToken: '5900', name: 'Axis Bank', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 625, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'LT', yahoo: 'LT.NS', angelToken: '11483', name: 'Larsen & Toubro', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 150, strikeStep: 50, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },

  // Index Futures
  { symbol: 'NIFTY29DEC26FUT', underlying: 'NIFTY', name: 'NIFTY DEC FUT', category: 'INDEX_FUT', type: 'FUTIDX', exchange: 'NFO', expiry: '2026-12-29', lotSize: 65, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'BANKNIFTY29DEC26FUT', underlying: 'BANKNIFTY', name: 'BANKNIFTY DEC FUT', category: 'INDEX_FUT', type: 'FUTIDX', exchange: 'NFO', expiry: '2026-12-29', lotSize: 30, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },

  // Stock Futures
  { symbol: 'RELIANCE29DEC26FUT', underlying: 'RELIANCE', name: 'RELIANCE DEC FUT', category: 'STOCK_FUT', type: 'FUTSTK', exchange: 'NFO', expiry: '2026-12-29', lotSize: 500, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'HDFCBANK29DEC26FUT', underlying: 'HDFCBANK', name: 'HDFCBANK DEC FUT', category: 'STOCK_FUT', type: 'FUTSTK', exchange: 'NFO', expiry: '2026-12-29', lotSize: 650, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },

  // Index Options
  { symbol: 'NIFTY29DEC2625800CE', underlying: 'NIFTY', name: 'NIFTY 25800 CE', category: 'INDEX_OPT', type: 'OPTIDX', exchange: 'NFO', expiry: '2026-12-29', strike: 25800, optionType: 'CE', lotSize: 65, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'NIFTY29DEC2625800PE', underlying: 'NIFTY', name: 'NIFTY 25800 PE', category: 'INDEX_OPT', type: 'OPTIDX', exchange: 'NFO', expiry: '2026-12-29', strike: 25800, optionType: 'PE', lotSize: 65, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'BANKNIFTY29DEC2657800CE', underlying: 'BANKNIFTY', name: 'BANKNIFTY 57800 CE', category: 'INDEX_OPT', type: 'OPTIDX', exchange: 'NFO', expiry: '2026-12-29', strike: 57800, optionType: 'CE', lotSize: 30, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },

  // Stock Options
  { symbol: 'HDFCBANK29DEC261740CE', underlying: 'HDFCBANK', name: 'HDFCBANK 1740 CE', category: 'STOCK_OPT', type: 'OPTSTK', exchange: 'NFO', expiry: '2026-12-29', strike: 1740, optionType: 'CE', lotSize: 650, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'RELIANCE29DEC261300CE', underlying: 'RELIANCE', name: 'RELIANCE 1300 CE', category: 'STOCK_OPT', type: 'OPTSTK', exchange: 'NFO', expiry: '2026-12-29', strike: 1300, optionType: 'CE', lotSize: 500, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' }
];

export const MARKET_OVERVIEW_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'INDIAVIX', 'SENSEX'];

export function searchInstruments(query, category = 'ALL') {
  const q = String(query || '').trim().toUpperCase();
  return INSTRUMENT_MASTER.filter((item) => {
    if (category !== 'ALL' && item.category !== category) return false;
    if (!q) return true;
    return (
      item.symbol.includes(q) ||
      item.name.toUpperCase().includes(q) ||
      item.exchange.includes(q) ||
      item.category.includes(q)
    );
  });
}

export function getInstrumentBySymbol(symbol) {
  return INSTRUMENT_MASTER.find((i) => i.symbol === symbol) || null;
}

export async function fetchWorkerOHLC(workerUrl, yahooSymbol, interval = '5m', range = '5d') {
  const cleanUrl = workerUrl.replace(/\/+$/, '');
  const url = `${cleanUrl}/?symbol=${encodeURIComponent(yahooSymbol)}&range=${range}&interval=${interval}&_t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Worker HTTP ${res.status}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error('Invalid OHLC payload');

  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const bars = [];

  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i] ?? 0;
    if ([o, h, l, c].some((x) => x == null || !Number.isFinite(x))) continue;
    bars.push({
      time: ts[i] * 1000,
      date: new Date(ts[i] * 1000 + 19800000).toISOString().slice(0, 10),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(v) ? v : 0,
      confirmed: i < ts.length - 1
    });
  }

  const meta = result.meta || {};
  const ltp = meta.regularMarketPrice ?? bars[bars.length - 1]?.close ?? null;
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? bars[0]?.open ?? null;
  const change = (Number.isFinite(ltp) && Number.isFinite(prevClose)) ? Number((ltp - prevClose).toFixed(2)) : null;
  const changePct = (Number.isFinite(change) && prevClose > 0) ? Number(((change / prevClose) * 100).toFixed(2)) : null;

  return {
    source: 'DELAYED (Yahoo)',
    bars,
    ltp,
    prevClose,
    change,
    changePct,
    fetchedAt: Date.now()
  };
}

/**
 * Fetch candles from Angel One SmartAPI via Cloudflare Worker proxy (when configured).
 * Falls back cleanly to Yahoo via Worker only when explicitly requested by caller.
 */
export async function fetchAngelOHLC(workerUrl, instrument, interval = 'FIVE_MINUTE', apiSecret = '') {
  const cleanUrl = workerUrl.replace(/\/+$/, '');
  const headers = {};
  if (apiSecret) headers['X-API-Key'] = apiSecret;
  const url = `${cleanUrl}/api/angel/candles?exchange=${encodeURIComponent(instrument.exchange)}&symboltoken=${encodeURIComponent(instrument.angelToken || '')}&interval=${encodeURIComponent(interval)}`;
  const res = await fetch(url, { cache: 'no-store', headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Angel One proxy HTTP ${res.status}`);
  }
  return {
    source: 'LIVE (Angel One)',
    bars: data.bars || [],
    ltp: data.ltp ?? data.bars?.[data.bars.length - 1]?.close ?? null,
    prevClose: data.prevClose ?? null,
    change: data.change ?? null,
    changePct: data.changePct ?? null,
    fetchedAt: Date.now()
  };
}

export function parseTradingViewCSV(csvText) {
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error('CSV must include header and OHLC rows');
  const headers = lines[0].toLowerCase().split(',').map((h) => h.trim());

  const idx = {
    time: headers.findIndex((h) => h.includes('time') || h.includes('date')),
    open: headers.indexOf('open'),
    high: headers.indexOf('high'),
    low: headers.indexOf('low'),
    close: headers.indexOf('close'),
    volume: headers.findIndex((h) => h.includes('vol'))
  };

  if (idx.time < 0 || idx.open < 0 || idx.high < 0 || idx.low < 0 || idx.close < 0) {
    throw new Error('CSV missing required columns: time, open, high, low, close');
  }

  const bars = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    if (cols.length < 5) continue;
    const rawTime = cols[idx.time];
    const ts = /^\d+$/.test(rawTime)
      ? (rawTime.length <= 10 ? Number(rawTime) * 1000 : Number(rawTime))
      : Date.parse(rawTime);
    const open = Number(cols[idx.open]);
    const high = Number(cols[idx.high]);
    const low = Number(cols[idx.low]);
    const close = Number(cols[idx.close]);
    const volume = idx.volume >= 0 ? (Number(cols[idx.volume]) || 0) : 0;

    if (!Number.isFinite(ts) || !Number.isFinite(close)) continue;
    bars.push({
      time: ts,
      date: new Date(ts + 19800000).toISOString().slice(0, 10),
      open, high, low, close, volume, confirmed: true
    });
  }
  return { source: 'CSV_VALIDATION', bars };
}

export function resampleToHTF(bars, htfMinutes = 60) {
  const bucketMs = htfMinutes * 60 * 1000;
  const map = new Map();
  for (const b of bars) {
    const bucketStart = Math.floor(b.time / bucketMs) * bucketMs;
    if (!map.has(bucketStart)) {
      map.set(bucketStart, { time: bucketStart, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 });
    } else {
      const cur = map.get(bucketStart);
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += (b.volume || 0);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

export function resampleToDaily(bars) {
  const map = new Map();
  for (const b of bars) {
    const dateKey = b.date || new Date(b.time + 19800000).toISOString().slice(0, 10);
    if (!map.has(dateKey)) {
      map.set(dateKey, { date: dateKey, time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
    } else {
      const cur = map.get(dateKey);
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}
