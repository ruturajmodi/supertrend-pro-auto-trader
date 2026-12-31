// js/market-data.js — v2.2.0
// Unified Instrument Master & Multi-Tier Live Market Data Adapters
// Supports Upstox Free API (v2/v3 Analytics Token) via Worker, Cloudflare Worker Batch /api/quotes,
// Worker Legacy Proxy, Zero-Config Public Proxy fallback (never fake prices), and CSV.

export const INSTRUMENT_MASTER = [
  { symbol: 'NIFTY', yahoo: '^NSEI', upstoxKey: 'NSE_INDEX|Nifty 50', name: 'NIFTY 50', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 65, strikeStep: 50, precision: 2, levelDecimals: 0, expiry: 'TUE (Weekly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'BANKNIFTY', yahoo: '^NSEBANK', upstoxKey: 'NSE_INDEX|Nifty Bank', name: 'BANK NIFTY', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 30, strikeStep: 100, precision: 2, levelDecimals: 0, expiry: 'TUE (Monthly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'FINNIFTY', yahoo: 'NIFTY_FIN_SERVICE.NS', upstoxKey: 'NSE_INDEX|Nifty Fin Service', name: 'FIN NIFTY', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 60, strikeStep: 50, precision: 2, levelDecimals: 0, expiry: 'TUE (Monthly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'SENSEX', yahoo: '^BSESN', upstoxKey: 'BSE_INDEX|SENSEX', name: 'BSE SENSEX', category: 'INDEX', type: 'INDEX', exchange: 'BSE', lotSize: 25, strikeStep: 100, precision: 2, levelDecimals: 0, expiry: 'THU (Weekly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'MIDCPNIFTY', yahoo: 'NIFTY_MID_SELECT.NS', upstoxKey: 'NSE_INDEX|NIFTY MID SELECT', name: 'MIDCAP NIFTY', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 120, strikeStep: 25, precision: 2, levelDecimals: 0, expiry: 'TUE (Monthly)', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'INDIAVIX', yahoo: '^INDIAVIX', upstoxKey: 'NSE_INDEX|India VIX', name: 'India VIX', category: 'INDEX', type: 'INDEX', exchange: 'NSE', lotSize: 1, strikeStep: 1, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: [], status: 'ACTIVE' },

  { symbol: 'RELIANCE', yahoo: 'RELIANCE.NS', upstoxKey: 'NSE_EQ|INE002A01018', name: 'Reliance Industries', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 500, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'HDFCBANK', yahoo: 'HDFCBANK.NS', upstoxKey: 'NSE_EQ|INE040A01034', name: 'HDFC Bank', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 650, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'ICICIBANK', yahoo: 'ICICIBANK.NS', upstoxKey: 'NSE_EQ|INE090A01021', name: 'ICICI Bank', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 700, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'INFY', yahoo: 'INFY.NS', upstoxKey: 'NSE_EQ|INE009A01021', name: 'Infosys', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 400, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'TCS', yahoo: 'TCS.NS', upstoxKey: 'NSE_EQ|INE467B01029', name: 'TCS', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 225, strikeStep: 50, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'SBIN', yahoo: 'SBIN.NS', upstoxKey: 'NSE_EQ|INE062A01020', name: 'State Bank of India', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 750, strikeStep: 10, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'AXISBANK', yahoo: 'AXISBANK.NS', upstoxKey: 'NSE_EQ|INE238A01034', name: 'Axis Bank', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 625, strikeStep: 20, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },
  { symbol: 'LT', yahoo: 'LT.NS', upstoxKey: 'NSE_EQ|INE018A01030', name: 'Larsen & Toubro', category: 'STOCK', type: 'EQ', exchange: 'NSE', lotSize: 1, foLotSize: 150, strikeStep: 50, precision: 2, levelDecimals: 2, expiry: 'N/A', strategies: ['SUPERTREND_PRO_V2', 'CLEAN_LEVELS_INTRADAY', 'CLEAN_LEVELS_SWING'], status: 'ACTIVE' },

  { symbol: 'NIFTY29DEC26FUT', underlying: 'NIFTY', name: 'NIFTY DEC FUT', category: 'INDEX_FUT', type: 'FUTIDX', exchange: 'NFO', expiry: '2026-12-29', lotSize: 65, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'BANKNIFTY29DEC26FUT', underlying: 'BANKNIFTY', name: 'BANKNIFTY DEC FUT', category: 'INDEX_FUT', type: 'FUTIDX', exchange: 'NFO', expiry: '2026-12-29', lotSize: 30, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'RELIANCE29DEC26FUT', underlying: 'RELIANCE', name: 'RELIANCE DEC FUT', category: 'STOCK_FUT', type: 'FUTSTK', exchange: 'NFO', expiry: '2026-12-29', lotSize: 500, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'HDFCBANK29DEC26FUT', underlying: 'HDFCBANK', name: 'HDFCBANK DEC FUT', category: 'STOCK_FUT', type: 'FUTSTK', exchange: 'NFO', expiry: '2026-12-29', lotSize: 650, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },

  { symbol: 'NIFTY29DEC2625800CE', underlying: 'NIFTY', name: 'NIFTY 25800 CE', category: 'INDEX_OPT', type: 'OPTIDX', exchange: 'NFO', expiry: '2026-12-29', strike: 25800, optionType: 'CE', lotSize: 65, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'NIFTY29DEC2625800PE', underlying: 'NIFTY', name: 'NIFTY 25800 PE', category: 'INDEX_OPT', type: 'OPTIDX', exchange: 'NFO', expiry: '2026-12-29', strike: 25800, optionType: 'PE', lotSize: 65, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'BANKNIFTY29DEC2657800CE', underlying: 'BANKNIFTY', name: 'BANKNIFTY 57800 CE', category: 'INDEX_OPT', type: 'OPTIDX', exchange: 'NFO', expiry: '2026-12-29', strike: 57800, optionType: 'CE', lotSize: 30, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'HDFCBANK29DEC261740CE', underlying: 'HDFCBANK', name: 'HDFCBANK 1740 CE', category: 'STOCK_OPT', type: 'OPTSTK', exchange: 'NFO', expiry: '2026-12-29', strike: 1740, optionType: 'CE', lotSize: 650, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' },
  { symbol: 'RELIANCE29DEC261300CE', underlying: 'RELIANCE', name: 'RELIANCE 1300 CE', category: 'STOCK_OPT', type: 'OPTSTK', exchange: 'NFO', expiry: '2026-12-29', strike: 1300, optionType: 'CE', lotSize: 500, precision: 2, levelDecimals: 2, strategies: ['SUPERTREND_PRO_V2'], status: 'ACTIVE' }
];


// Official NSE / BSE Equity & Derivatives Trading Holidays (2026–2027)
export const INDIAN_MARKET_HOLIDAYS = Object.freeze({
  '2026-01-26': 'Republic Day',
  '2026-03-03': 'Holi',
  '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day',
  '2026-05-28': 'Bakri Id',
  '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra',
  '2026-11-10': 'Diwali-Balipratipada',
  '2026-11-24': 'Prakash Gurpurb Sri Guru Nanak Dev',
  '2026-12-25': 'Christmas',
  '2027-01-26': 'Republic Day',
  '2027-03-06': 'Mahashivratri',
  '2027-03-10': 'Eid-Ul-Fitr (Ramzan Eid)',
  '2027-03-22': 'Holi',
  '2027-03-26': 'Good Friday',
  '2027-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2027-04-15': 'Shri Ram Navami',
  '2027-04-19': 'Shri Mahavir Jayanti',
  '2027-05-01': 'Maharashtra Day',
  '2027-05-17': 'Bakri Eid (Eid-ul-Zuha)',
  '2027-06-16': 'Muharram',
  '2027-08-15': 'Independence Day',
  '2027-09-04': 'Ganesh Chaturthi',
  '2027-10-02': 'Mahatma Gandhi Jayanti',
  '2027-10-09': 'Dussehra',
  '2027-10-29': 'Diwali-Laxmi Pujan (Muhurat Trading)',
  '2027-10-30': 'Diwali-Balipratipada',
  '2027-11-14': 'Prakash Gurpurb Sri Guru Nanak Dev',
  '2027-12-25': 'Christmas'
});

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getNextTradingSessionLabel(nowMs = Date.now()) {
  const ist = new Date(nowMs + 19800000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const baseUtc = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  for (let offset = 0; offset <= 10; offset++) {
    const d = new Date(baseUtc.getTime() + offset * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6 || INDIAN_MARKET_HOLIDAYS[iso]) continue;
    if (offset === 0 && mins >= 930) continue;
    if (offset === 0) return 'Today 09:15 IST';
    return `${SHORT_DAYS[dow]} ${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]} 09:15 IST`;
  }
  return 'Next Trading Day 09:15 IST';
}

/**
 * Complete Holiday-Aware NSE/BSE Market Session Inspector (IST).
 * Auto-fetching pauses when `isAutoFetchAllowed` is false; manual fetches always remain permitted.
 */
export function getIndianMarketStatus(nowMs = Date.now()) {
  const ist = new Date(nowMs + 19800000);
  const dateKey = ist.toISOString().slice(0, 10);
  const dow = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const holidayName = INDIAN_MARKET_HOLIDAYS[dateKey] || null;
  const isWeekend = dow === 0 || dow === 6;
  const isHoliday = Boolean(holidayName);
  const nextOpen = getNextTradingSessionLabel(nowMs);

  if (isHoliday) {
    return {
      code: 'HOLIDAY',
      label: `HOLIDAY · ${holidayName}`,
      shortLabel: 'HOLIDAY',
      badgeCls: 'badge b-warn',
      isOpen: false,
      isPreOpen: false,
      isAutoFetchAllowed: false,
      isHoliday: true,
      holidayName,
      isWeekend,
      dateKey,
      nextOpen
    };
  }
  if (isWeekend) {
    return {
      code: 'WEEKEND',
      label: 'NSE CLOSED (WKND)',
      shortLabel: 'WEEKEND',
      badgeCls: 'badge b-neutral',
      isOpen: false,
      isPreOpen: false,
      isAutoFetchAllowed: false,
      isHoliday: false,
      holidayName: null,
      isWeekend: true,
      dateKey,
      nextOpen
    };
  }
  if (mins >= 540 && mins < 555) {
    return {
      code: 'PRE_OPEN',
      label: 'PRE-OPEN',
      shortLabel: 'PRE-OPEN',
      badgeCls: 'badge b-warn',
      isOpen: false,
      isPreOpen: true,
      isAutoFetchAllowed: true,
      isHoliday: false,
      holidayName: null,
      isWeekend: false,
      dateKey,
      nextOpen: '09:15 IST'
    };
  }
  if (mins >= 555 && mins <= 930) {
    return {
      code: 'LIVE',
      label: 'NSE LIVE',
      shortLabel: 'LIVE',
      badgeCls: 'badge b-bull',
      isOpen: true,
      isPreOpen: false,
      isAutoFetchAllowed: true,
      isHoliday: false,
      holidayName: null,
      isWeekend: false,
      dateKey,
      nextOpen: 'Open Now'
    };
  }
  if (mins > 930 && mins <= 960) {
    return {
      code: 'POST_CLOSE',
      label: 'POST-CLOSE',
      shortLabel: 'POST-CLOSE',
      badgeCls: 'badge b-neutral',
      isOpen: false,
      isPreOpen: false,
      isAutoFetchAllowed: false,
      isHoliday: false,
      holidayName: null,
      isWeekend: false,
      dateKey,
      nextOpen
    };
  }
  return {
    code: 'CLOSED',
    label: 'NSE CLOSED',
    shortLabel: 'CLOSED',
    badgeCls: 'badge b-neutral',
    isOpen: false,
    isPreOpen: false,
    isAutoFetchAllowed: false,
    isHoliday: false,
    holidayName: null,
    isWeekend: false,
    dateKey,
    nextOpen
  };
}

export const MARKET_OVERVIEW_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'MIDCPNIFTY', 'INDIAVIX'];

// Only Index Spot instruments eligible for execution (Stocks & India VIX strictly excluded)
export const TRADABLE_INDEX_SPOTS = INSTRUMENT_MASTER.filter(
  (i) => i.category === 'INDEX' && i.symbol !== 'INDIAVIX'
);

export const TRADABLE_INDEX_SPOT_SYMBOLS = TRADABLE_INDEX_SPOTS.map((i) => i.symbol);

export function isTradableIndexSpot(symbol) {
  return TRADABLE_INDEX_SPOT_SYMBOLS.includes(symbol);
}

const PUBLIC_PROXIES = [
  (targetUrl) => `https://corsproxy.io/?url=${encodeURIComponent(targetUrl)}`,
  (targetUrl) => `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`
];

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

function parseYahooChartJson(json, sourceLabel) {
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
      open: o, high: h, low: l, close: c,
      volume: Number.isFinite(v) ? v : 0,
      confirmed: i < ts.length - 1
    });
  }

  const meta = result.meta || {};
  const ltp = meta.regularMarketPrice ?? bars[bars.length - 1]?.close ?? null;
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? bars[0]?.open ?? null;
  const change = (Number.isFinite(ltp) && Number.isFinite(prevClose)) ? Number((ltp - prevClose).toFixed(2)) : null;
  const changePct = (Number.isFinite(change) && prevClose > 0) ? Number(((change / prevClose) * 100).toFixed(2)) : null;

  const gran = String(meta.dataGranularity || '').toLowerCase();
  const tfMap = { '1m': 1, '2m': 2, '5m': 5, '15m': 15, '30m': 30, '60m': 60, '1h': 60 };
  const tfMin = tfMap[gran] || 0;
  const cleanBars = tfMin > 0 ? normalizeIntradayBars(bars, tfMin) : bars;
  return { source: sourceLabel, bars: cleanBars, ltp, prevClose, change, changePct, fetchedAt: Date.now() };
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, cache: 'no-store' });
  } finally {
    clearTimeout(id);
  }
}

async function fetchYahooViaPublicProxy(yahooSymbol, interval = '5m', range = '5d') {
  const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
  let lastErr = null;
  for (const build of PUBLIC_PROXIES) {
    try {
      const res = await fetchWithTimeout(build(upstream), {}, 4500);
      if (!res.ok) throw new Error(`Proxy HTTP ${res.status}`);
      const json = await res.json();
      return parseYahooChartJson(json, 'PUBLIC FEED (Delayed)');
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Public market feed unavailable — configure Cloudflare Worker URL in Settings.');
}

export async function fetchWorkerOHLC(workerUrl, yahooSymbol, interval = '5m', range = '5d') {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) {
    return fetchYahooViaPublicProxy(yahooSymbol, interval, range);
  }
  const url = `${cleanUrl}/?symbol=${encodeURIComponent(yahooSymbol)}&range=${range}&interval=${interval}&_t=${Date.now()}`;
  const res = await fetchWithTimeout(url, {}, 6500);
  if (!res.ok) throw new Error(`Worker HTTP ${res.status}`);
  const json = await res.json();
  return parseYahooChartJson(json, 'DELAYED (Yahoo via Worker)');
}


/**
 * Fetch extended 5m intraday historical candles (5d, 15d, 30d, or 55d — safely within Yahoo's 60-day 5m cap).
 */
export async function fetchHistorical5mRange(workerUrl, yahooSymbol, days = 30) {
  const safeDays = Math.max(5, Math.min(55, Number(days) || 30));
  if (safeDays <= 5) return fetchWorkerOHLC(workerUrl, yahooSymbol, '5m', '5d');
  if (safeDays === 30) return fetchWorkerOHLC(workerUrl, yahooSymbol, '5m', '1mo');

  const p2 = Math.floor(Date.now() / 1000);
  const p1 = p2 - safeDays * 86400;
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');

  if (cleanUrl) {
    try {
      const url = `${cleanUrl}/?symbol=${encodeURIComponent(yahooSymbol)}&period1=${p1}&period2=${p2}&interval=5m&_t=${Date.now()}`;
      const res = await fetchWithTimeout(url, {}, 9000);
      if (res.ok) {
        const json = await res.json();
        return parseYahooChartJson(json, `HISTORICAL ${safeDays}D (Worker)`);
      }
    } catch (_) {}
  }

  const upstream = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?period1=${p1}&period2=${p2}&interval=5m`;
  let lastErr = null;
  for (const build of PUBLIC_PROXIES) {
    try {
      const res = await fetchWithTimeout(build(upstream), {}, 9000);
      if (!res.ok) throw new Error(`Proxy HTTP ${res.status}`);
      const json = await res.json();
      return parseYahooChartJson(json, `HISTORICAL ${safeDays}D (Public Feed)`);
    } catch (err) {
      lastErr = err;
    }
  }
  // Fallback to 1mo standard range if period1/period2 was rejected by a legacy worker
  return fetchWorkerOHLC(workerUrl, yahooSymbol, '5m', '1mo');
}

export async function fetchUpstoxOHLC(workerUrl, instrument, interval = '5m', apiSecret = '', days = null, { intradayOnly = false } = {}) {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl || !instrument?.upstoxKey) throw new Error('Upstox Worker URL or instrument key missing.');
  const headers = {};
  if (apiSecret) headers['X-API-Key'] = apiSecret;
  const daysQs = Number.isFinite(days) && days > 0 ? `&days=${Math.round(days)}` : '';
  const intraQs = intradayOnly ? '&intraday_only=1' : '';
  const url = `${cleanUrl}/api/upstox/candles?instrument_key=${encodeURIComponent(instrument.upstoxKey)}&interval=${encodeURIComponent(interval)}${daysQs}${intraQs}&_t=${Date.now()}`;
  const res = await fetchWithTimeout(url, { headers }, 18000);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !Array.isArray(data.bars) || !data.bars.length) {
    throw new Error(data.error || `Upstox Candles HTTP ${res.status}`);
  }
  const ivStr = String(interval || '5m').toLowerCase();
  const ivMin = ivStr === '1m' ? 1 : ivStr === '5m' ? 5 : ivStr === '15m' ? 15 : (ivStr === '60m' || ivStr === '1h') ? 60 : 0;
  const normBars = ivMin > 0 ? normalizeIntradayBars(data.bars, ivMin) : data.bars;
  return {
    source: 'LIVE (Upstox Free API)',
    bars: normBars,
    ltp: data.ltp ?? data.bars[data.bars.length - 1]?.close ?? null,
    prevClose: data.prevClose ?? null,
    change: data.change ?? null,
    changePct: data.changePct ?? null,
    fetchedAt: Date.now()
  };
}

/**
 * Ultra-fast batch live quote fetcher for 0.5s / 1s broker-like live streaming.
 * Priority:
 * 1. Upstox Free API V3 Batch LTP Quote via Worker (1-shot real-time feed)
 * 2. Cloudflare Worker `/api/quotes` fast scoped batch endpoint
 * 3. Cloudflare Worker legacy `/?symbol=...&fast=1` parallel fallback
 * 4. Public read-only CORS proxy fallback when Worker URL is not configured yet (never fake prices)
 */
export async function fetchBatchQuotes(workerUrl, symbols = MARKET_OVERVIEW_SYMBOLS, options = {}) {
  const t0 = performance.now();
  const insts = symbols.map((s) => getInstrumentBySymbol(s)).filter((i) => i && (i.yahoo || i.upstoxKey));
  if (!insts.length) return { ok: false, quotes: {}, source: 'NONE', latencyMs: 0 };

  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  const apiSecret = options.apiSecret || '';

  // 1. Upstox Free API V3 1-Shot Batch LTP Quote
  if (cleanUrl && options.useUpstox && options.upstoxConnected) {
    try {
      const keyToSym = new Map();
      const keys = [];
      insts.forEach((i) => {
        if (!i.upstoxKey) return;
        keys.push(i.upstoxKey);
        keyToSym.set(i.upstoxKey, i.symbol);
      });
      if (keys.length > 0) {
        // Zero custom headers on GET -> CORS Simple Request (eliminates 350-450ms OPTIONS preflight on every tick!)
        const url = `${cleanUrl}/api/upstox/quotes?keys=${encodeURIComponent(keys.join(','))}`;
        const res = await fetchWithTimeout(url, {}, 3000);
        if (res.ok) {
          const data = await res.json();
          if (data.ok && data.quotes && Object.keys(data.quotes).length) {
            const quotes = {};
            for (const [ikey, q] of Object.entries(data.quotes)) {
              const sym = keyToSym.get(ikey);
              if (!sym || !Number.isFinite(q?.ltp)) continue;
              quotes[sym] = {
                ltp: q.ltp, prevClose: q.prevClose ?? q.ltp, change: q.change ?? 0, changePct: q.changePct ?? 0,
                volume: Number(q.volume) || 0, updatedAt: Date.now(), source: 'LIVE (Upstox Free API)'
              };
            }
            if (Object.keys(quotes).length) {
              return { ok: true, quotes, source: 'LIVE (Upstox Free API)', latencyMs: Math.round(performance.now() - t0), workerLatencyMs: data.workerLatencyMs ?? null, symbolCount: Object.keys(quotes).length };
            }
          }
        }
      }
    } catch (_) {}
  }

  // 2. Worker v2.2 single-request batch `/api/quotes`
  const yahooInsts = insts.filter((i) => i.yahoo);
  if (cleanUrl && yahooInsts.length) {
    try {
      const yList = yahooInsts.map((i) => i.yahoo).join(',');
      const res = await fetchWithTimeout(`${cleanUrl}/api/quotes?symbols=${encodeURIComponent(yList)}`, {}, 3500);
      if (res.ok) {
        const data = await res.json();
        if (data.ok && data.quotes && Object.keys(data.quotes).length) {
          const quotes = {};
          yahooInsts.forEach((i) => {
            const q = data.quotes[i.yahoo];
            if (q && Number.isFinite(q.ltp)) {
              quotes[i.symbol] = { ...q, updatedAt: Date.now(), source: 'WORKER (Fast)' };
            }
          });
          if (Object.keys(quotes).length) {
            return { ok: true, quotes, source: 'WORKER (Fast)', latencyMs: Math.round(performance.now() - t0) };
          }
        }
      }
    } catch (_) {}

    // 3. Legacy Worker fallback (`/?symbol=...&fast=1` in parallel)
    const settled = await Promise.allSettled(
      yahooInsts.map((i) => fetchWithTimeout(`${cleanUrl}/?symbol=${encodeURIComponent(i.yahoo)}&fast=1&_t=${Date.now()}`, {}, 4000).then((r) => r.json()))
    );
    const quotes = {};
    settled.forEach((res, idx) => {
      if (res.status !== 'fulfilled') return;
      try {
        const parsed = parseYahooChartJson(res.value, 'WORKER (Yahoo)');
        if (Number.isFinite(parsed.ltp)) {
          quotes[yahooInsts[idx].symbol] = {
            ltp: parsed.ltp, prevClose: parsed.prevClose, change: parsed.change, changePct: parsed.changePct,
            volume: parsed.bars[parsed.bars.length - 1]?.volume ?? 0,
            updatedAt: Date.now(), source: 'WORKER (Yahoo)'
          };
        }
      } catch (_) {}
    });
    if (Object.keys(quotes).length) {
      return { ok: true, quotes, source: 'WORKER (Yahoo)', latencyMs: Math.round(performance.now() - t0) };
    }
  }

  // 4. Zero-config Public CORS proxy fallback (so a fresh phone shows live real index prices immediately)
  if (yahooInsts.length) {
    const settled = await Promise.allSettled(
      yahooInsts.map((i) => fetchYahooViaPublicProxy(i.yahoo, '1m', '1d'))
    );
    const quotes = {};
    settled.forEach((res, idx) => {
      if (res.status !== 'fulfilled') return;
      const p = res.value;
      if (Number.isFinite(p.ltp)) {
        quotes[yahooInsts[idx].symbol] = {
          ltp: p.ltp, prevClose: p.prevClose, change: p.change, changePct: p.changePct,
          volume: p.bars[p.bars.length - 1]?.volume ?? 0,
          updatedAt: Date.now(), source: 'PUBLIC FEED (Delayed)'
        };
      }
    });
    if (Object.keys(quotes).length) {
      return { ok: true, quotes, source: 'PUBLIC FEED (Delayed)', latencyMs: Math.round(performance.now() - t0) };
    }
  }

  return { ok: false, quotes: {}, source: 'UNAVAILABLE', latencyMs: Math.round(performance.now() - t0) };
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

export export function getISTIntradayBucketStart(tsMs, tfMinutes = 5) {
  const IST_OFFSET = 19800000;
  const ist = new Date(tsMs + IST_OFFSET);
  const dayStartUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET;
  if (tfMinutes >= 1440) return dayStartUtc + (9 * 60 + 15) * 60000;
  const sessionAnchorUtc = dayStartUtc + (9 * 60 + 15) * 60000; // Exact 09:15 IST market open anchor!
  const bucketMs = tfMinutes * 60000;
  const offsetFromAnchor = tsMs - sessionAnchorUtc;
  const bucketIdx = Math.floor(offsetFromAnchor / bucketMs);
  return sessionAnchorUtc + bucketIdx * bucketMs;
}

/**
 * Snap every intraday bar onto its exact IST market-anchored bucket (e.g. 09:15, 09:20, 09:25 for 5m)
 * and merge duplicate/off-grid bars properly (`open` from earliest, `high=max`, `low=min`, `close` from latest).
 * Eliminates Yahoo's unaligned flat ticks (09:16:04, 09:18, 09:21) that pollute 5m charts!
 */
export function normalizeIntradayBars(bars = [], tfMinutes = 5, nowMs = Date.now()) {
  if (!Array.isArray(bars) || !bars.length) return [];
  const tf = Math.max(1, Number(tfMinutes) || 5);
  const tfMs = tf * 60000;
  const sorted = [...bars]
    .filter((b) => b && Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close))
    .sort((a, b) => a.time - b.time);

  const byBucket = new Map();
  for (const b of sorted) {
    const bucketStart = tf >= 1440 ? b.time : getISTIntradayBucketStart(b.time, tf);
    const dateKey = b.date || new Date(bucketStart + 19800000).toISOString().slice(0, 10);
    const prev = byBucket.get(bucketStart);
    if (!prev) {
      byBucket.set(bucketStart, {
        ...b,
        time: bucketStart,
        date: dateKey,
        open: Number(b.open),
        high: Number(b.high),
        low: Number(b.low),
        close: Number(b.close),
        volume: Number(b.volume) || 0,
        _rawLastTs: b.time
      });
    } else {
      const incomingHasRange = (Number(b.high) - Number(b.low)) > 0.0001;
      const prevHasRange = (prev.high - prev.low) > 0.0001;
      // Preserve real OHLC open/wicks when merging a real bar with an off-grid 1-tick snapshot
      prev.high = Math.max(prev.high, Number(b.high));
      prev.low = Math.min(prev.low, Number(b.low));
      if (b.time >= (prev._rawLastTs || 0)) {
        prev.close = Number(b.close);
        prev._rawLastTs = b.time;
      }
      if (!prevHasRange && incomingHasRange) {
        prev.open = Number(b.open);
      }
      prev.volume = Math.max(prev.volume || 0, Number(b.volume) || 0);
      if (b.volumeSource && !prev.volumeSource) {
        prev.volumeSource = b.volumeSource;
        prev.volumeProxySymbol = b.volumeProxySymbol;
        prev.mappedVwap = b.mappedVwap;
      }
    }
  }

  const out = Array.from(byBucket.values()).sort((a, b) => a.time - b.time);
  const confirmCutoff = nowMs - 1500;
  return out.map((b, idx, arr) => {
    const clean = { ...b };
    delete clean._rawLastTs;
    clean.confirmed = tf >= 1440
      ? (idx < arr.length - 1)
      : ((idx < arr.length - 1) || ((clean.time + tfMs) <= confirmCutoff));
    return clean;
  });
}

export function resampleToHTF(bars, htfMinutes = 60) {
  const map = new Map();
  for (const b of bars) {
    const bucketStart = getISTIntradayBucketStart(b.time, htfMinutes);
    if (!map.has(bucketStart)) {
      map.set(bucketStart, {
        time: bucketStart,
        date: b.date || new Date(bucketStart + 19800000).toISOString().slice(0, 10),
        open: b.open, high: b.high, low: b.low, close: b.close,
        volume: b.volume || 0,
        confirmed: Boolean(b.confirmed)
      });
    } else {
      const cur = map.get(bucketStart);
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += (b.volume || 0);
      cur.confirmed = cur.confirmed && Boolean(b.confirmed);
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

export async function fetchUpstoxExpiries(workerUrl, symbol, apiSecret = '') {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) throw new Error('Worker URL missing.');
  const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
  const res = await fetchWithTimeout(`${cleanUrl}/api/upstox/expiries?symbol=${encodeURIComponent(symbol)}&_t=${Date.now()}`, { headers }, 5000);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !Array.isArray(data.expiries) || !data.expiries.length) throw new Error(data.error || `Upstox expiries HTTP ${res.status}`);
  return data.expiries;
}

export async function fetchExtended5mHistory({ workerUrl, instrument, days = 30, useUpstox = true, upstoxConnected = false, apiSecret = '', onProgress = null }) {
  const safeDays = Math.max(5, Math.min(730, Number(days) || 30));
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (cleanUrl && useUpstox && upstoxConnected && instrument?.upstoxKey) {
    try {
      const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
      if (safeDays <= 90) {
        if (onProgress) onProgress(`Loading ${safeDays}D Upstox V3 5m candles…`);
        const res = await fetchWithTimeout(`${cleanUrl}/api/upstox/candles?instrument_key=${encodeURIComponent(instrument.upstoxKey)}&interval=5m&days=${safeDays}&_t=${Date.now()}`, { headers }, 22000);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok && Array.isArray(data.bars) && data.bars.length) {
          return { source: `UPSTOX V3 (${safeDays}D)`, bars: data.bars, ltp: data.ltp ?? data.bars[data.bars.length - 1]?.close };
        }
      } else {
        const istNow = new Date(Date.now() + 19800000);
        const endUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());
        const startUtc = endUtc - safeDays * 86400000;
        const windows = [];
        let curEnd = endUtc;
        while (curEnd >= startUtc && windows.length < 12) {
          const curStart = Math.max(startUtc, curEnd - 80 * 86400000);
          windows.push({ from: new Date(curStart).toISOString().slice(0, 10), to: new Date(curEnd).toISOString().slice(0, 10), isLatest: windows.length === 0 });
          curEnd = curStart - 86400000;
        }
        const merged = new Map();
        for (let idx = 0; idx < windows.length; idx++) {
          const w = windows[idx];
          if (onProgress) onProgress(`Loading Upstox V3 5m chunk ${idx + 1}/${windows.length} (${w.from} → ${w.to})…`);
          const qs = w.isLatest ? `instrument_key=${encodeURIComponent(instrument.upstoxKey)}&interval=5m&from=${w.from}` : `instrument_key=${encodeURIComponent(instrument.upstoxKey)}&interval=5m&from=${w.from}&to=${w.to}`;
          const res = await fetchWithTimeout(`${cleanUrl}/api/upstox/candles?${qs}&_t=${Date.now()}`, { headers }, 22000);
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok && Array.isArray(data.bars)) { for (const b of data.bars) merged.set(b.time, b); }
        }
        if (merged.size >= 30) {
          const bars = Array.from(merged.values()).sort((a, b) => a.time - b.time).map((b, i, arr) => ({ ...b, confirmed: i < arr.length - 1 }));
          return { source: `UPSTOX V3 (${safeDays}D · ${bars.length} bars)`, bars, ltp: bars[bars.length - 1]?.close };
        }
      }
    } catch (_) {}
  }
  if (!instrument?.yahoo) throw new Error('Connect Upstox Free API for extended history on this instrument.');
  const yahooDays = Math.min(55, safeDays);
  if (onProgress) onProgress(`Loading ${yahooDays}D 5m history (Yahoo fallback${safeDays > 55 ? ' · Connect Upstox for 90D–2Y' : ''})…`);
  return fetchHistorical5mRange(workerUrl, instrument.yahoo, yahooDays);
}

export const INDEX_ETF_YAHOO_PROXY = Object.freeze({
  NIFTY:      { yahoo: 'NIFTYBEES.NS', symbol: 'NIFTYBEES' },
  BANKNIFTY:  { yahoo: 'BANKBEES.NS',  symbol: 'BANKBEES' },
  SENSEX:     { yahoo: 'NIFTYBEES.NS', symbol: 'NIFTYBEES' },
  FINNIFTY:   { yahoo: 'BANKBEES.NS',  symbol: 'BANKBEES' },
  MIDCPNIFTY: { yahoo: 'MID150BEES.NS', symbol: 'MID150BEES' }
});

export async function refreshUpstoxFuturesKeys(workerUrl, apiSecret = '', force = true) {
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) throw new Error('Worker URL not configured.');
  const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
  const res = await fetchWithTimeout(`${cleanUrl}/api/upstox/futures-keys?refresh=${force ? '1' : '0'}&_t=${Date.now()}`, { headers }, 18000);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || `Futures keys HTTP ${res.status}`);
  return data;
}

/**
 * Fetch real institutional volume proxy candles for a zero-volume Spot Index:
 *  - Tier 1: Near-Month Index Futures via Upstox Free API V3 (`/api/upstox/futures-candles`)
 *  - Tier 2: Liquid Index ETF (`NIFTYBEES` / `BANKBEES`) via Upstox V3 or Yahoo Worker fallback
 */
export async function fetchSpotVolumeProxyCandles({
  workerUrl,
  symbol,
  days = 25,
  useUpstox = true,
  upstoxConnected = false,
  apiSecret = ''
}) {
  const sym = String(symbol || '').toUpperCase();
  if (!['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'MIDCPNIFTY'].includes(sym)) return null;
  const cleanUrl = (workerUrl || '').replace(/\/+$/, '');

  if (cleanUrl && useUpstox && upstoxConnected) {
    try {
      const headers = apiSecret ? { 'X-API-Key': apiSecret } : {};
      const res = await fetchWithTimeout(
        `${cleanUrl}/api/upstox/futures-candles?symbol=${encodeURIComponent(sym)}&interval=5m&days=${Math.min(90, Math.max(5, Number(days) || 25))}&_t=${Date.now()}`,
        { headers },
        18000
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && Array.isArray(data.bars) && data.bars.length) {
        return {
          ok: true,
          proxyType: data.proxyType || 'FUTURES',
          proxySymbol: data.proxySymbol || `${sym}_FUT`,
          proxyExpiry: data.proxyExpiry || null,
          bars: data.bars
        };
      }
    } catch (_) {}
  }

  // Fallback: Liquid NSE ETF via Yahoo Worker (e.g. NIFTYBEES.NS, BANKBEES.NS)
  const etf = INDEX_ETF_YAHOO_PROXY[sym];
  if (!etf) return null;
  try {
    const range = days <= 5 ? '5d' : '1mo';
    const fetched = await fetchWorkerOHLC(workerUrl, etf.yahoo, '5m', range);
    if (fetched?.bars?.length) {
      return {
        ok: true,
        proxyType: 'ETF_PROXY',
        proxySymbol: etf.symbol,
        proxyExpiry: null,
        bars: fetched.bars
      };
    }
  } catch (_) {}
  return null;
}

/**
 * Align real Near-Month Futures (or ETF) volume + true Volume-Weighted VWAP onto Spot Index 5m bars.
 * - Futures VWAP is basis-adjusted onto Spot: SpotVWAP_i = FutVWAP_i - (FutClose_i - SpotClose_i)
 * - ETF VWAP is ratio-scaled onto Spot:      SpotVWAP_i = SpotClose_i * (EtfVWAP_i / EtfClose_i)
 * Never alters Spot OHLC prices; attaches real `volume`, `volumeSource`, `volumeProxySymbol`, and `mappedVwap`.
 */
export function mergeVolumeProxyOntoSpotBars(spotBars = [], proxyPack = null) {
  if (!Array.isArray(spotBars) || !spotBars.length || !proxyPack?.ok || !Array.isArray(proxyPack.bars) || !proxyPack.bars.length) {
    return spotBars;
  }

  // Pre-compute daily-reset true Volume-Weighted VWAP on proxy bars
  const pMap = new Map();
  let curDay = null, cumPV = 0, cumV = 0;
  for (const pb of proxyPack.bars) {
    const dayKey = pb.date || new Date(pb.time + 19800000).toISOString().slice(0, 10);
    if (dayKey !== curDay) { curDay = dayKey; cumPV = 0; cumV = 0; }
    const v = Number(pb.volume) || 0;
    const hlc3 = (pb.high + pb.low + pb.close) / 3;
    if (v > 0 && Number.isFinite(hlc3)) {
      cumPV += hlc3 * v;
      cumV += v;
    }
    const pVwap = cumV > 0 ? (cumPV / cumV) : NaN;
    // Key by 5-minute aligned minute bucket so slight second offsets match cleanly
    const bucketKey = Math.floor(pb.time / 300000);
    pMap.set(bucketKey, { vol: v, close: pb.close, vwap: pVwap });
  }

  const isFut = proxyPack.proxyType === 'FUTURES';
  return spotBars.map((sb) => {
    const match = pMap.get(Math.floor(sb.time / 300000));
    if (!match || match.vol <= 0) return sb;
    let mappedVwap = NaN;
    if (Number.isFinite(match.vwap) && Number.isFinite(match.close) && match.close > 0) {
      mappedVwap = isFut
        ? Number((match.vwap - (match.close - sb.close)).toFixed(2))
        : Number((sb.close * (match.vwap / match.close)).toFixed(2));
    }
    return {
      ...sb,
      volume: match.vol,
      volumeSource: proxyPack.proxyType,
      volumeProxySymbol: proxyPack.proxySymbol,
      basisPts: isFut ? Number((match.close - sb.close).toFixed(2)) : null,
      mappedVwap: Number.isFinite(mappedVwap) ? mappedVwap : undefined
    };
  });
}
