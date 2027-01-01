// tests/redesign-verify.mjs — v2.1.0 Verification Suite
import assert from 'node:assert/strict';
import { evaluateSupertrendStrategy, computeChartIndicators } from '../js/strategy-supertrend.js';
import { CentralTradeManager } from '../js/trade-manager.js';
import { UnifiedExecutionEngine } from '../js/execution-engine.js';
import { computeAnalytics, buildTradesCSV, buildSignalsCSV, buildScorecardCSV, buildExecutionLogsCSV, buildOptionChainCSV } from '../js/analytics-engine.js';
import { DemoTradingEngine, generateScenarioBars } from '../js/demo-engine.js';
import { getInstrumentBySymbol, resampleToHTF, parseTradingViewCSV } from '../js/market-data.js';
import { SoundEngine, SOUND_PACKS } from '../js/sound-engine.js';
import { AppSecurityLock } from '../js/security-lock.js';
import { runMultiModelBacktest, runStructureComparisonBacktest, buildBacktestCSV, SL_MODELS } from '../js/backtest-engine.js';
import { buildSpreadFromChain, selectBestBenefitExecutionPlan } from '../js/spread-engine.js';
import { buildEstimatedOptionChain, selectStrikeByGreeks, projectOptionLevelsFromSpot, calcBlackScholesGreeks, getUpcomingExpiries, repriceChainInPlace, OC_COLUMN_DEFS, DEFAULT_OC_CUSTOMISE } from '../js/option-chain-engine.js';

// 1. Verify Supertrend & Multi-Timeframe Chart Indicators (EMA 8, 13, 21, 50, 200, ST, VWAP, BB, RSI)
const gen = generateScenarioBars('BULLISH_TREND_RUN', 'NIFTY');
const bars15m = resampleToHTF(gen.bars, 15);
const stOut = evaluateSupertrendStrategy(getInstrumentBySymbol('NIFTY'), gen.bars, resampleToHTF(gen.bars, 60));
assert.equal(stOut.series.ema8.length, gen.bars.length, '5m EMA 8 length must match bars');
assert.equal(stOut.series.rsi.length, gen.bars.length, '5m RSI length must match bars');

const ind15 = computeChartIndicators(bars15m);
assert.equal(ind15.ema8.length, bars15m.length, '15m EMA 8 must compute on higher timeframes');
assert.equal(ind15.ema13.length, bars15m.length, '15m EMA 13 must compute on higher timeframes');
assert.equal(ind15.ema50.length, bars15m.length, '15m EMA 50 must compute on higher timeframes');
assert.equal(ind15.bbUpper.length, bars15m.length, '15m Bollinger Bands must compute on higher timeframes');
assert.ok(Number.isFinite(ind15.ema8[bars15m.length - 1]), '15m EMA 8 latest value must be finite');
assert.ok(Number.isFinite(ind15.rsi[bars15m.length - 1]), '15m RSI(14) latest value must be finite');

// 2. Verify CSV parser handles CRLF and LF cleanly
const csvOut = parseTradingViewCSV('time,open,high,low,close,volume\r\n1734930900,100,105,99,104,5000\n1734931200,104,108,103,107,6200');
assert.equal(csvOut.bars.length, 2, 'CSV parser must parse CRLF & LF lines');

// 3. Verify Sahi Static-IP Gate blocks LIVE activation when unverified
const tm = new CentralTradeManager();
const ex = new UnifiedExecutionEngine(tm, { requireStaticIpForLive: true, sahiStaticIpVerified: false });
assert.equal(ex.enableLiveMode(true).ok, false, 'Live mode must be blocked when Sahi Static IP is unverified');
assert.equal(ex.enableLiveMode(true, { sahiStaticIpVerified: true }).ok, true);

// 4. Verify Demo Engine is 100% isolated
const demo = new DemoTradingEngine();
assert.equal(demo.tradeManager.disableWorkerSync, true);
assert.equal(demo.execEngine.enableLiveMode(true, { sahiStaticIpVerified: true }).ok, false);

// 5. Verify SL Modification direction validation
const openRes = tm.openTradeFromSignal({
  id: 'MOD_1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'HDFCBANK', direction: 'LONG',
  confirmed: true, entry: 1700, sl: 1680, t1: 1720, t2: 1740, t3: 1760
}, 10);
assert.equal(openRes.ok, true);
assert.equal(tm.modifyStopLoss(openRes.trade.tradeId, 1710, 1700).ok, false);
assert.equal(tm.modifyStopLoss(openRes.trade.tradeId, 1690, 1700).ok, true);

// 6. Verify Analytics math & UTF-8 BOM CSV export
const sampleClosed = [
  { tradeId: 'T1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY_25800CE', direction: 'LONG', originalEntry: 100, initialSL: 90, exitPrice: 120, executedQuantity: 65, realizedPnL: 1300, charges: 60, netPnL: 1240, status: 'CLOSED', timestamps: { closedAt: Date.now() - 3000 } },
  { tradeId: 'T2', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY_25800CE', direction: 'LONG', originalEntry: 100, initialSL: 90, exitPrice: 90, executedQuantity: 65, realizedPnL: -650, charges: 55, netPnL: -705, status: 'CLOSED', timestamps: { closedAt: Date.now() - 2000 } },
  { tradeId: 'T3', strategyId: 'CLEAN_LEVELS_INTRADAY', instrument: 'HDFCBANK', direction: 'SHORT', originalEntry: 1700, initialSL: 1720, exitPrice: 1660, executedQuantity: 10, realizedPnL: 400, charges: 45, netPnL: 355, status: 'CLOSED', timestamps: { closedAt: Date.now() - 1000 } }
];
const an = computeAnalytics(sampleClosed, 200000);
assert.equal(an.grossPnL, 1050);
assert.equal(an.netPnL, 890);
assert.equal(an.maxDrawdown, 705);
const csv = buildTradesCSV(sampleClosed);
assert.ok(csv.startsWith('\uFEFF') && csv.includes('\r\n'));

// 7. Verify closed 5m candle freshness uses candle CLOSE time (timestamp + 5m) so just-closed 5m bars execute automatically
const tmAuto = new CentralTradeManager();
const exAuto = new UnifiedExecutionEngine(tmAuto, { signalMaxAgeMs: 10 * 60 * 1000, riskCfg: { quantityMode: 'FIXED', globalFixedShares: 5 } });
const justClosedOpenTs = Date.now() - (5 * 60 * 1000 + 30 * 1000); // opened 5m30s ago -> closed 30s ago!
const autoRes = await exAuto.processConfirmedSignal(
  { id: 'AUTO_FRESH_1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'HDFCBANK', direction: 'LONG', confirmed: true, timestamp: justClosedOpenTs, entry: 1700, sl: 1680, t1: 1720, t2: 1740, t3: 1760 },
  { symbol: 'HDFCBANK', category: 'STOCK', exchange: 'NSE', lotSize: 1 },
  null,
  Date.now()
);
assert.equal(autoRes.ok, true, 'Just-closed 5m bar must NOT be rejected as stale');

// 8. Verify SoundEngine & AppSecurityLock imports & PIN hash verification
assert.ok(SOUND_PACKS.FINTECH && SOUND_PACKS.BELL && SOUND_PACKS.MARIMBA && SOUND_PACKS.TERMINAL);
const se = new SoundEngine();
assert.equal(se.prefs.pack, 'FINTECH');
const sec = new AppSecurityLock();
assert.equal((await sec.setupPin('12')).ok, false, 'PIN shorter than 4 digits must fail');
assert.equal((await sec.setupPin('2580')).ok, true, 'Valid 4-digit PIN must succeed');
assert.equal((await sec.verifyPin('9999')).ok, false, 'Wrong PIN must fail');
assert.equal((await sec.verifyPin('2580')).ok, true, 'Correct PIN must unlock');

// 9. Verify Index Spot Trading Instrument Allow-List (Blocks Stocks & Unselected Indices, Allows Selected Index Spots)
const tmScope = new CentralTradeManager();
const exScope = new UnifiedExecutionEngine(tmScope, {
  indexSpotOnly: true,
  allowedTradeInstruments: ['NIFTY', 'SENSEX'],
  riskCfg: { quantityMode: 'FIXED', globalFixedLots: 1 }
});
const nowTs = Date.now();
const stockBlocked = await exScope.processConfirmedSignal(
  { id: 'SC_STK', strategyId: 'SUPERTREND_PRO_V2', instrument: 'HDFCBANK', direction: 'LONG', confirmed: true, timestamp: nowTs, entry: 1700, sl: 1680, t1: 1720, t2: 1740, t3: 1760 },
  { symbol: 'HDFCBANK', category: 'STOCK', exchange: 'NSE', lotSize: 1 },
  null, nowTs
);
assert.equal(stockBlocked.ok, false, 'Stock must be blocked when indexSpotOnly is true');

const unselectedIdxBlocked = await exScope.processConfirmedSignal(
  { id: 'SC_BN', strategyId: 'SUPERTREND_PRO_V2', instrument: 'BANKNIFTY', direction: 'LONG', confirmed: true, timestamp: nowTs, entry: 57400, sl: 57200, t1: 57600, t2: 57800, t3: 58000, refStrike: 57400 },
  { symbol: 'BANKNIFTY', category: 'INDEX', exchange: 'NSE', lotSize: 30 },
  { contractSymbol: 'BANKNIFTY_57400CE', premium: 250, sl: 210, lotSize: 30 }, nowTs
);
assert.equal(unselectedIdxBlocked.ok, false, 'Unselected index (BANKNIFTY) must be blocked');

const selectedIdxAllowed = await exScope.processConfirmedSignal(
  { id: 'SC_NF', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'LONG', confirmed: true, timestamp: nowTs, entry: 25800, sl: 25700, t1: 25900, t2: 26000, t3: 26100, refStrike: 25800 },
  { symbol: 'NIFTY', category: 'INDEX', exchange: 'NSE', lotSize: 65 },
  { contractSymbol: 'NIFTY_25800CE', premium: 180, sl: 150, lotSize: 65 }, nowTs
);
assert.equal(selectedIdxAllowed.ok, true, 'Selected Index Spot (NIFTY) must execute cleanly');

// 10. Verify 12-Model Signal Backtester (As of Now, Prev 3 Candles, Half Candle, Supertrend, Hybrid Clamped, etc.)
const btReport = runMultiModelBacktest({
  instrument: getInstrumentBySymbol('NIFTY'),
  bars5m: gen.bars,
  options: { targetMode: 'R_MULTIPLE', exitStyle: 'TRAIL_T1_T2_T3', invalidPolicy: 'FALLBACK' }
});
assert.equal(btReport.ok, true, 'Multi-model backtest must succeed');
assert.equal(btReport.results.length, SL_MODELS.length, 'Must evaluate all 12 SL models simultaneously');
assert.ok(btReport.ranked[0].metrics.netINR >= btReport.ranked[btReport.ranked.length - 1].metrics.netINR, 'Results must be ranked descending by Net INR');
const btCsv = buildBacktestCSV(btReport.ranked[0]);
assert.ok(btCsv.startsWith('\uFEFF') && btCsv.includes('SL Strategy'));

// 11. Verify Option Chain Greeks, Greeks-Based Strike Selection, and Spot-SL/TP Option Projection
const bsCE = calcBlackScholesGreeks({ spot: 25800, strike: 25800, dteDays: 4, ivPct: 14, optionType: 'CE' });
assert.ok(bsCE.delta > 0.45 && bsCE.delta < 0.60, 'ATM Call Delta must be ~0.50');
assert.ok(bsCE.theta < 0, 'Option Theta must be negative');

const estChain = buildEstimatedOptionChain({ symbol: 'NIFTY', spot: 25800, strikeStep: 50, expiry: '29DEC2026', vix: 14.5 });
assert.equal(estChain.rows.length, 21, 'Option chain must contain 21 strikes (ATM ± 10)');
const picked = selectStrikeByGreeks(estChain, 'LONG', { targetDelta: 0.55 });
assert.equal(picked.ok, true);
assert.equal(picked.optionType, 'CE');

const proj = projectOptionLevelsFromSpot({
  spotEntry: 25800, spotSL: 25740, spotT1: 25860, spotT2: 25920, spotT3: 25980,
  optionLeg: picked.leg, lotSize: 65
});
assert.ok(proj.sl < proj.premium && proj.t1 > proj.premium && proj.t2 > proj.t1 && proj.t3 > proj.t2, 'Projected Option SL/T1/T2/T3 must be monotonic');

// 12. Verify Dual Spot-SL/TP Trailing closes Option Strike at live Option LTP!
const tmDual = new CentralTradeManager({ modeTag: 'PAPER' });
const dualOpen = tmDual.openTradeFromSignal({
  id: 'DUAL_1', strategyId: 'SUPERTREND_PRO_V2', instrument: proj.contractSymbol, direction: 'LONG',
  confirmed: true, entry: proj.premium, sl: proj.sl, t1: proj.t1, t2: proj.t2, t3: proj.t3,
  spotTracking: proj.spotTracking, greeks: proj.greeks
}, 65);
assert.equal(dualOpen.ok, true);
dualOpen.trade.underlying = 'NIFTY';
dualOpen.trade.underlyingDirection = 'LONG';
tmDual.updateSpotAndOptionPrice(dualOpen.trade.tradeId, 25865, proj.t1);
assert.equal(dualOpen.trade.spotTracking.currentSpotSL, 25800, 'Spot T1 must trail Spot SL to Spot Entry');
const dualClose = tmDual.updateSpotAndOptionPrice(dualOpen.trade.tradeId, 25799, proj.premium + 3);
assert.equal(dualClose.action, 'CLOSED');
assert.equal(dualClose.trade.exitPrice, proj.premium + 3, 'Must exit Option Strike at real live Option LTP');

// 13. Verify PE -> CE Option Reversal (previously failed due to LONG PE vs SHORT Spot direction mismatch!)
const tmRevOpt = new CentralTradeManager({ modeTag: 'PAPER' });
const exRevOpt = new UnifiedExecutionEngine(tmRevOpt, { riskCfg: { quantityMode: 'FIXED', globalFixedLots: 1 } });
const tNow = Date.now();
const nifIdx = { symbol: 'NIFTY', category: 'INDEX', exchange: 'NSE', lotSize: 65 };
// Step A: Open SHORT Spot -> BUY PE @ ₹160
const sigShortPE = { id: 'R_PE_1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'SHORT', confirmed: true, timestamp: tNow, entry: 25800, sl: 25880, t1: 25720, t2: 25640, t3: 25560, refStrike: 25800 };
const resPE = await exRevOpt.processConfirmedSignal(sigShortPE, nifIdx, { contractSymbol: 'NIFTY_25800PE', premium: 160, sl: 130, lotSize: 65 }, tNow);
assert.equal(resPE.ok, true, 'Opening PE position must succeed');
resPE.trade.lastMarkedPrice = 148;
// Step B: Opposite LONG Spot signal -> MUST close PE @ ₹148 (NOT 25850!) and open CE!
const sigLongCE = { id: 'R_CE_2', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'LONG', confirmed: true, timestamp: tNow, entry: 25850, sl: 25770, t1: 25930, t2: 26010, t3: 26090, refStrike: 25850 };
const resRevCE = await exRevOpt.processConfirmedSignal(sigLongCE, nifIdx, { contractSymbol: 'NIFTY_25850CE', premium: 175, sl: 145, lotSize: 65 }, tNow);
assert.equal(resRevCE.ok, true, 'PE -> CE close-first reversal MUST succeed');
assert.equal(resRevCE.action, 'REVERSED');
assert.ok(resRevCE.closedTrade.exitPrice < 200, 'PE exit must book at Option premium (~148), NEVER Spot (25850)!');
assert.equal(tmRevOpt.getOpenTrades().length, 1);
assert.equal(tmRevOpt.getOpenTrades()[0].instrument, 'NIFTY_25850CE');

// Step C: Manual multi-strike execution bypasses staleness & opens cleanly
const oldSig = { ...sigLongCE, id: 'OLD_MAN_1', timestamp: tNow - 3 * 3600 * 1000 };
const resManAdd = await exRevOpt.processConfirmedSignal(oldSig, nifIdx, { contractSymbol: 'NIFTY_25900CE', premium: 140, sl: 115, lotSize: 65 }, tNow, { isManual: true, allowMultiple: true });
assert.equal(resManAdd.ok, true, 'Manual execution from broker ticket must succeed even on older signal');
assert.equal(tmRevOpt.getOpenTrades().length, 2, 'Manual allowMultiple must open separate strike cleanly');

// 14. Verify Sahi-Style Option Chain Column Catalogue & Enriched Metrics (Intrinsic, Time Value, Breakeven)
assert.ok(OC_COLUMN_DEFS.length >= 26, 'Option chain must provide full customisable column catalogue');
assert.deepEqual(DEFAULT_OC_CUSTOMISE.columns, ['ltp', 'oi', 'oiChg', 'oiChgPct', 'delta', 'gamma', 'iv', 'theta']);
const atmRow = estChain.rows.find((r) => r.isATM);
assert.ok(Number.isFinite(atmRow.ce.breakeven) && atmRow.ce.breakeven > atmRow.strike, 'CE breakeven must be Strike + LTP');
assert.ok(Number.isFinite(atmRow.ce.timeValue) && atmRow.ce.timeValue >= 0, 'CE time value must be computed');

// 15. Verify v3.0.0 Option Spreads, Buy-First/Sell-First Hedge Sequencing, Single+Spread Co-Execution & Structure Backtester
const nifInst = getInstrumentBySymbol('NIFTY');
const bullPut = buildSpreadFromChain({ chain: estChain, instrument: nifInst, presetType: 'BULL_PUT_CREDIT' });
assert.equal(bullPut.ok, true, 'Bull Put Credit Spread must build cleanly');
assert.equal(bullPut.legs[0].side, 'BUY', 'BUY protective hedge MUST execute first');
assert.equal(bullPut.legs[1].side, 'SELL', 'SELL short leg MUST execute second');
assert.equal(bullPut.isCredit, true);

const icPlan = buildSpreadFromChain({ chain: estChain, instrument: nifInst, presetType: 'IRON_CONDOR' });
assert.equal(icPlan.ok, true);
assert.equal(icPlan.legs.length, 4);
assert.ok(icPlan.legs[0].side === 'BUY' && icPlan.legs[1].side === 'BUY');

const sigDemoLong = { id: 'COEX_1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'LONG', tier: 'NORMAL', confirmed: true, timestamp: Date.now(), entry: 25800, sl: 25730, t1: 25870, t2: 25940, t3: 26010, refStrike: 25800 };
const smartPlan = selectBestBenefitExecutionPlan({ chain: estChain, instrument: nifInst, signal: sigDemoLong, regime: { adx: 21, atmIV: 18.5, dteDays: 2 }, spreadCfg: { singleOptEnabled: true, spreadEnabled: true, coExecMode: 'SMART_AUTO' } });
assert.equal(smartPlan.ok, true);
assert.equal(smartPlan.decisions[0].structureType, 'SPREAD');
assert.equal(smartPlan.decisions[0].spreadPlan.isCredit, true);

const parPlan = selectBestBenefitExecutionPlan({ chain: estChain, instrument: nifInst, signal: sigDemoLong, regime: { adx: 25, atmIV: 15, dteDays: 3 }, spreadCfg: { singleOptEnabled: true, spreadEnabled: true, coExecMode: 'PARALLEL' } });
assert.equal(parPlan.ok, true);
assert.equal(parPlan.decisions.length, 2);

const tmCo = new CentralTradeManager({ modeTag: 'PAPER' });
const exCo = new UnifiedExecutionEngine(tmCo, { riskCfg: { quantityMode: 'FIXED', globalFixedLots: 1, availableCapital: 300000, availableMargin: 300000 } });
const spExec = await exCo.executeSpreadPlan(bullPut, nifInst, { isManual: true });
assert.equal(spExec.ok, true);
assert.equal(spExec.trade.structureType, 'SPREAD');
const sglExec = await exCo.processConfirmedSignal(sigDemoLong, nifInst, { contractSymbol: 'NIFTY_25800CE', premium: 155, sl: 125, lotSize: 65 }, Date.now(), { isManual: true });
assert.equal(sglExec.ok, true);
assert.equal(tmCo.getOpenTrades().length, 2);

const spExit = await exCo.exitSpreadPosition(spExec.trade.tradeId, 'TEST_SPREAD_EXIT');
assert.equal(spExit.ok, true);
assert.equal(tmCo.getOpenTrades().length, 1);
assert.equal(tmCo.getOpenTrades()[0].structureType, 'SINGLE_OPT');

const structBt = runStructureComparisonBacktest({ instrument: nifInst, bars5m: gen.bars, slModelId: 'ATR_BASELINE' });
assert.equal(structBt.ok, true);
assert.equal(structBt.structures.length, 4);

// 16. Verify v3.1.0 Exact 2026 SEBI Expiry Calendar, Live In-Place Chain Repricing & Ticket Custom Lot Override
const bnExps = getUpcomingExpiries('BANKNIFTY', 3, Date.UTC(2026, 11, 25, 6, 0, 0));
assert.equal(bnExps.length, 3);
assert.ok(bnExps.every((e) => e.isMonthly), 'BANKNIFTY must ONLY list monthly expiries under SEBI 2026 rules');
assert.equal(bnExps[0].isoDate, '2026-12-29', 'BANKNIFTY Dec 2026 expiry must be Tue 29 Dec 2026');
assert.equal(bnExps[1].isoDate, '2027-01-25', 'BANKNIFTY Jan 2027 expiry must shift from Tue 26 Jan (Republic Day) to Mon 25 Jan 2027');

const sxExps = getUpcomingExpiries('SENSEX', 2, Date.UTC(2026, 11, 25, 6, 0, 0));
assert.equal(sxExps[0].isoDate, '2026-12-31', 'SENSEX next weekly/monthly expiry must be Thu 31 Dec 2026');

const liveUpds = repriceChainInPlace(estChain, estChain.spot + 45);
assert.ok(liveUpds.length > 10, 'repriceChainInPlace must smoothly update live CE/PE rows on Spot ticks');

const resCustomLots = await exCo.processConfirmedSignal(sigDemoLong, nifInst, { contractSymbol: 'NIFTY_25850CE', premium: 120, sl: 95, lotSize: 65 }, Date.now(), { isManual: true, allowMultiple: true, overrideLots: 3 });
assert.equal(resCustomLots.ok, true);
assert.equal(resCustomLots.trade.lots, 3, 'Manual broker ticket overrideLots must execute exact chosen lots');

// 17. Verify v3.2.0 Holiday-Aware Calendar, IST 09:15 Candle Alignment & Signal Prediction vs Actual Scorecard
const xmas = getIndianMarketStatus(Date.UTC(2026, 11, 25, 6, 0, 0)); // 25 Dec 2026 11:30 IST (Christmas)
assert.equal(xmas.isHoliday, true, '25 Dec 2026 must be detected as Christmas holiday');
assert.equal(xmas.isAutoFetchAllowed, false, 'Auto-fetch must pause on trading holidays');

const liveTue = getIndianMarketStatus(Date.UTC(2026, 11, 29, 5, 30, 0)); // 29 Dec 2026 11:00 IST (Live Tue)
assert.equal(liveTue.isOpen, true);
assert.equal(liveTue.isAutoFetchAllowed, true);

// Verify 60m IST 09:15 anchor (10:20 IST -> 10:15 IST bucket, NOT 10:30 or 09:30!)
const ts1020Ist = Date.UTC(2026, 11, 29, 4, 50, 0); // 10:20 IST
const b60 = getISTIntradayBucketStart(ts1020Ist, 60);
const b60Ist = new Date(b60 + 19800000);
assert.equal(b60Ist.getUTCHours(), 10);
assert.equal(b60Ist.getUTCMinutes(), 15, '60m NSE candles must anchor cleanly to 09:15 / 10:15 / 11:15 IST');

// Verify Signal Prediction vs Actual Scorecard
const scOut = evaluateSignalsPredictionVsActual(stDemo.signals, gen.bars);
assert.equal(scOut.summary.total, stDemo.signals.length);
assert.ok(scOut.summary.accuracyPct >= 0 && scOut.summary.accuracyPct <= 100);

// 18. Verify v3.2.1 Zero-Volume Index Spot VWAP(TWAP) Fallback & Full Indicator Suite
const zeroVolBars = gen.bars.map((b) => ({ ...b, volume: 0 }));
const indZeroVol = computeChartIndicators(zeroVolBars);
assert.equal(indZeroVol.vwapIsTwap, true, 'Zero-volume Index Spot must activate intraday TWAP fallback for VWAP overlay');
assert.ok(Number.isFinite(indZeroVol.vwap[indZeroVol.vwap.length - 1]), 'Chart VWAP(TWAP) must produce valid finite values on zero-volume indices');
assert.ok(Number.isFinite(indZeroVol.ema8[indZeroVol.ema8.length - 1]), 'EMA 8 must be finite');
assert.ok(Number.isFinite(indZeroVol.ema13[indZeroVol.ema13.length - 1]), 'EMA 13 must be finite');
assert.ok(Number.isFinite(indZeroVol.emaFast[indZeroVol.emaFast.length - 1]), 'EMA 21 must be finite');
assert.ok(Number.isFinite(indZeroVol.ema50[indZeroVol.ema50.length - 1]), 'EMA 50 must be finite');
assert.ok(Number.isFinite(indZeroVol.emaTrend[indZeroVol.emaTrend.length - 1]), 'EMA 200 must be finite on 200+ bar feeds');
assert.ok(Number.isFinite(indZeroVol.bbUpper[indZeroVol.bbUpper.length - 1]), 'Bollinger Bands must be finite');
assert.ok(Number.isFinite(indZeroVol.rsi[indZeroVol.rsi.length - 1]), 'RSI(14) must be finite');
assert.ok(Number.isFinite(indZeroVol.st[indZeroVol.st.length - 1]), 'Supertrend(10,3) must be finite');

// 19. Verify v3.3.0 Upstox Free API Instrument Keys & Greeks-Adjusted Option Prediction vs Actual Scorecard
const niftyInst = getInstrumentBySymbol('NIFTY');
const sensexInst = getInstrumentBySymbol('SENSEX');
assert.equal(niftyInst.upstoxKey, 'NSE_INDEX|Nifty 50', 'NIFTY must map to exact Upstox V2/V3 instrument key');
assert.equal(sensexInst.upstoxKey, 'BSE_INDEX|SENSEX', 'SENSEX must map to exact Upstox BSE_INDEX|SENSEX key');

const scGreeksSingle = evaluateSignalsPredictionVsActual(stDemo.signals, gen.bars, { periodFilter: 'ALL', executionLens: 'SINGLE_OPT', symbol: 'NIFTY', lotSize: 65, strikeStep: 50, ivPct: 14.5, targetDelta: 0.55 });
assert.ok(scGreeksSingle.periodInfo.fromTime && scGreeksSingle.periodInfo.toTime && scGreeksSingle.periodInfo.tradingDays >= 1, 'Scorecard must expose explicit evaluated Time Period');
assert.ok(scGreeksSingle.verdict && scGreeksSingle.verdict.grade, 'Scorecard must compute Effectiveness Grade & Verdict');
if (scGreeksSingle.rows.length) {
  const row0 = scGreeksSingle.rows[0];
  assert.ok(row0.optEntryPx > 0 && row0.optExitPx > 0, 'Each signal must compute Greeks-adjusted Option Entry & Exit ₹');
  assert.ok(Number.isFinite(row0.optDelta) && Number.isFinite(row0.thetaBurnINR) && Number.isFinite(row0.optNetINR), 'Each signal must include Delta, Theta Burn & Net Option ₹');
}
const scGreeksCredit = evaluateSignalsPredictionVsActual(stDemo.signals, gen.bars, { periodFilter: 'ALL', executionLens: 'CREDIT_SPREAD', symbol: 'NIFTY', lotSize: 65, strikeStep: 50, ivPct: 14.5 });
assert.equal(scGreeksCredit.periodInfo.executionLens, 'CREDIT_SPREAD');

// 20. Verify v3.4.0 Next-Candle Open Entry (09:35:01), 09:30-09:35 ORB (Breakout + Post/Pre Rejections) & VWAP Price Action
if (stDemo.signals.length) {
  const s0 = stDemo.signals[0];
  assert.equal(s0.entryTime, s0.timestamp + 301000, 'Signal on candle close must set exact HH:MM:01 entryTime');
  if (s0.barIndex + 1 < gen.bars.length) assert.equal(s0.entryBarIndex, s0.barIndex + 1);
}

const baseDayUtc = Date.UTC(2026, 11, 29, 3, 45, 0);
const orbBars = [];
for (let k = 0; k < 25; k++) {
  const ts = baseDayUtc + k * 300000;
  let o = 25800, h = 25820, l = 25780, c = 25805;
  if (k === 3) { o = 25800; h = 25840; l = 25790; c = 25825; }
  if (k === 4) { o = 25825; h = 25846; l = 25800; c = 25808; }
  if (k === 5) { o = 25806; h = 25812; l = 25795; c = 25802; }
  if (k === 7) { o = 25825; h = 25870; l = 25822; c = 25866; }
  if (k === 8) { o = 25868; h = 25875; l = 25855; c = 25860; }
  if (k === 10) { o = 25852; h = 25868; l = 25838; c = 25862; }
  orbBars.push({ time: ts, date: '2026-12-29', open: o, high: h, low: l, close: c, volume: 1000, confirmed: true });
}
const orbOut = evaluateORB930Strategy(niftyInst, orbBars, { maxOrbTradesPerSide: 2 });
assert.ok(orbOut.latestOrb && orbOut.latestOrb.high === 25840 && orbOut.latestOrb.low === 25790);
const orbSetups = new Set(orbOut.signals.map((s) => s.setup));
assert.ok(orbSetups.has('ORB_LINE_REJECTION'));
assert.ok(orbSetups.has('ORB_BREAKOUT'));
assert.ok(orbSetups.has('ORB_RETEST_REJECTION'));

const vwapOut = evaluateVwapPriceActionStrategy(niftyInst, gen.bars);
assert.ok(Array.isArray(vwapOut.signals));

// 21. Verify v3.5.1 Real Near-Month Futures Volume & Basis-Adjusted Futures VWAP Merger + Strict Volume Gate
const spotNoVol = gen.bars.map((b) => ({ ...b, volume: 0 }));
const synthFut = gen.bars.map((b, idx) => ({ ...b, open: b.open + 65, high: b.high + 65, low: b.low + 65, close: b.close + 65, volume: 50000 + (idx % 5) * 20000 }));
const mergedSpot = mergeVolumeProxyOntoSpotBars(spotNoVol, { ok: true, proxyType: 'FUTURES', proxySymbol: 'NIFTY29DEC26FUT', bars: synthFut });
assert.equal(mergedSpot[mergedSpot.length - 1].volumeSource, 'FUTURES', 'Spot bar must tag FUTURES volume source');
assert.ok(mergedSpot[mergedSpot.length - 1].volume >= 50000, 'Spot bar must receive real Futures volume');
assert.ok(Number.isFinite(mergedSpot[mergedSpot.length - 1].mappedVwap), 'Spot bar must compute basis-adjusted Futures VWAP');
assert.ok(Math.abs(mergedSpot[mergedSpot.length - 1].mappedVwap - mergedSpot[mergedSpot.length - 1].close) < 400, 'Basis-adjusted Futures VWAP must align tightly on Spot price scale');

const indFut = computeChartIndicators(mergedSpot);
assert.equal(indFut.vwapMode, 'FUTURES_VWAP', 'Indicator suite must detect FUTURES_VWAP mode');
assert.equal(indFut.volSource, 'FUTURES', 'Indicator suite must expose FUTURES volume source');
assert.ok(Number.isFinite(indFut.volRatio[indFut.volRatio.length - 1]), 'Indicator suite must compute 20-SMA Volume Ratio');

// 22. Verify v3.6.0 Greeks Option Entry/SL/T1-T3 Projection from Given Spot Signal (with currentSpot adjustment + Theta)
const sampleCeLeg = { tradingSymbol: 'NIFTY29DEC2625800CE', strike: 25800, optionType: 'CE', ltp: 160, delta: 0.54, gamma: 0.0007, theta: -18, vega: 11, iv: 14.2, greeksSource: 'UPSTOX_LIVE' };
const projLive = projectOptionLevelsFromSpot({ spotEntry: 25800, spotSL: 25740, spotT1: 25860, spotT2: 25920, spotT3: 25980, currentSpot: 25800, optionLeg: sampleCeLeg, lotSize: 65, side: 'BUY' });
assert.equal(projLive.optionEntry, 160, 'When spotEntry === currentSpot, Option Entry must match live LTP');
assert.ok(projLive.sl < projLive.optionEntry && projLive.t1 > projLive.optionEntry && projLive.t2 > projLive.t1 && projLive.t3 > projLive.t2, 'Option SL < Entry < T1 < T2 < T3 must hold for CE BUY');

const projShifted = projectOptionLevelsFromSpot({ spotEntry: 25760, spotSL: 25700, spotT1: 25820, spotT2: 25880, spotT3: 25940, currentSpot: 25800, optionLeg: sampleCeLeg, lotSize: 65, side: 'BUY' });
assert.ok(projShifted.optionEntry < 160, 'When given Spot Entry is 40pts below live Spot, Greeks-projected CE Option Entry must adjust lower from live LTP');

// 23. Verify v3.6.1 Signals/Scorecard/Trades/Logs/OptionChain CSV Exporters with Full IST Dates
const sigCsv = buildSignalsCSV(stDemo.signals.slice(0, 3));
assert.ok(sigCsv.includes('Signal Date (IST)') && sigCsv.includes('Option Entry (Greeks)'), 'Signals CSV must include full IST Date & Greeks columns');
const scCsv = buildScorecardCSV(scGreeksSingle.rows.slice(0, 3), scGreeksSingle.periodInfo);
assert.ok(scCsv.includes('Entry Date & Time (IST)') && scCsv.includes('Net Option P&L (INR)'), 'Scorecard CSV must include Date & Net Option P&L');
const ocCsv = buildOptionChainCSV(estChain);
assert.ok(ocCsv.includes('CE Delta') && ocCsv.includes('PE Delta'), 'Option Chain CSV must export full Call/Put Greeks');
const logCsv = buildExecutionLogsCSV([{ timestamp: Date.now(), mode: 'PAPER', level: 'INFO', action: 'TEST', message: 'OK' }]);
assert.ok(logCsv.includes('Date & Time (IST)'), 'Execution logs CSV must include Date & Time');

// 24. Verify v3.6.3 What-If Book at T1/SL Exit Matrix, Historical Strike Estimator & Telegram Notification Formatter
const wiMatrix = evaluateWhatIfExitComparison(stDemo.signals, gen.bars, { periodFilter: 'ALL', executionLens: 'SINGLE_OPT', symbol: 'NIFTY', lotSize: 65, strikeStep: 50, ivPct: 14.0 });
assert.ok(Array.isArray(wiMatrix) && wiMatrix.length >= 1 && wiMatrix[0].id === 'ALL', 'What-If Exit Comparison must include ALL COMBINED row');
assert.ok(Number.isFinite(wiMatrix[0].t1Book.optionNetWinPct) && Number.isFinite(wiMatrix[0].fullTrail.optionNetWinPct), 'What-If matrix must compare Book 100% at T1 vs Full Trail');

if (stDemo.signals.length) {
  const histEst = estimateHistoricalOptionSetupForSignal(stDemo.signals[0], { lotSize: 65, strikeStep: 50, targetDelta: 0.55, ivPct: 13.5 });
  assert.ok(histEst && histEst.optSL < histEst.optEntry && histEst.optT1 > histEst.optEntry, 'Historical Greeks estimator must anchor strike cleanly to signal Spot Entry');
  const sigMsg = buildSignalNotificationMessages({ signal: stDemo.signals[0], mode: 'PAPER' });
  assert.ok(sigMsg.telegramHtml.includes('INDEX SPOT LEVELS') && sigMsg.title.includes('NIFTY'), 'Redesigned Telegram Signal message must format clean HTML card');
}
const cap = buildLevelsTelegramCaption({ symbol: 'NIFTY', name: 'NIFTY 50', spot: 25326, dailyATR: 172, playbook: { setups: [] }, mode: 'PAPER' });
assert.ok(cap.includes('NIFTY 50') && !cap.includes('Camarilla') && !cap.includes('PDH'), 'Levels Telegram caption must not include Camarilla/PDH jargon');

// 25. Verify v3.7.1 Pre-Market & Post-Market Session Level Reaction Analyzer + Chart Telegram Captions
const reactOut = analyzeSessionLevelReactions(gen.bars.slice(-78), demoCL.levels, 175);
assert.ok(Array.isArray(reactOut.levelStats) && reactOut.levelStats.length === demoCL.levels.length, 'Reaction analyzer must score all 6 Clean Levels');
const preCap = buildChartTelegramCaption({ phase: 'PRE', symbol: 'NIFTY', name: 'NIFTY 50', spot: 25326, prevClose: 25312, levels: demoCL.levels });
const postCap = buildChartTelegramCaption({ phase: 'POST', symbol: 'NIFTY', name: 'NIFTY 50', spot: 25390, prevClose: 25312, levels: demoCL.levels, analysis: reactOut });
assert.ok(preCap.includes('PRE-MARKET CHART') && postCap.includes('POST-MARKET LEVELS REVIEW'), 'Chart captions must format PRE & POST market Telegram briefings');

// 26. Verify v3.8.1 Anchored Black-Scholes Option S/R from Spot Clean Levels (CE & PE Inversion + Theta Shift + OI Confluence)
const atmRowV38 = estChain.rows.find((r) => r.strike === estChain.atmStrike) || estChain.rows[Math.floor(estChain.rows.length / 2)];
const ceSR = computeOptionSRFromSpotLevels({ spotLevels: demoCL.levels, optionLeg: atmRowV38.ce, spot: estChain.spot, dteDays: estChain.dteDays, thetaShiftMins: 0 });
const peSR = computeOptionSRFromSpotLevels({ spotLevels: demoCL.levels, optionLeg: atmRowV38.pe, spot: estChain.spot, dteDays: estChain.dteDays, thetaShiftMins: 0 });
assert.ok(ceSR && ceSR.levels.length === 6 && ceSR.levels[0].optPrice > ceSR.levels[5].optPrice, 'CE Option S/R must map all 6 Spot levels sorted High -> Low');
assert.ok(peSR && peSR.levels.length === 6 && peSR.levels[0].optPrice > peSR.levels[5].optPrice, 'PE Option S/R must invert cleanly (low Spot = high PE price)');
assert.ok(ceSR.levels[0].spotPrice > ceSR.levels[5].spotPrice && peSR.levels[0].spotPrice < peSR.levels[5].spotPrice, 'CE Resistance maps to higher Spot while PE Resistance maps to lower Spot');

const ceSR60 = computeOptionSRFromSpotLevels({ spotLevels: demoCL.levels, optionLeg: atmRowV38.ce, spot: estChain.spot, dteDays: estChain.dteDays, thetaShiftMins: 60 });
assert.ok(ceSR60.levels[0].optPrice <= ceSR.levels[0].optPrice, '+60m Theta shift must reduce projected option price realistically');

const srStrikeMap = mapSpotSRToOptionChainStrikes(demoCL.levels, estChain.rows, estChain.spot, 50, estChain.analytics);
assert.ok(srStrikeMap instanceof Map && srStrikeMap.size > 0, 'Spot S/R must map onto Option Chain strikes');
const srCsv = buildOptionSRCSV(ceSR, peSR, 'NIFTY', estChain.expiry);
assert.ok(srCsv.includes('Option Role') && srCsv.includes('Mapped Spot Level'), 'Option S/R CSV must export complete CE & PE mapped levels');

// 27. Verify v3.8.2 Real Broker LTP Integrity: repriceChainInPlace MUST NEVER mutate LIVE UPSTOX LTPs!
const fakeLiveChain = {
  isLiveBrokerData: true, feedTier: 'UPSTOX_LIVE', spot: 25326.5,
  rows: [{ strike: 25350, ce: { symbolToken: 'NSE_FO|101', ltp: 112.4, prevClose: 100, delta: 0.52, gamma: 0.001 }, pe: { symbolToken: 'NSE_FO|102', ltp: 134.6, prevClose: 140, delta: -0.48, gamma: 0.001 } }]
};
const blockedUpdates = repriceChainInPlace(fakeLiveChain, 25300.0);
assert.equal(blockedUpdates.length, 0, 'repriceChainInPlace must NEVER synthetically overwrite real broker option LTPs');
assert.equal(fakeLiveChain.rows[0].pe.ltp, 134.6, 'Real broker PE LTP must remain untouched at 134.60');

const realUpdates = applyLiveOptionQuotesToChain(fakeLiveChain, { 'NSE_FO|102': { ltp: 135.25, prevClose: 140, volume: 120000 } }, 25325.0);
assert.equal(realUpdates.length, 1, 'applyLiveOptionQuotesToChain must apply exact real exchange quote updates');
assert.equal(fakeLiveChain.rows[0].pe.ltp, 135.25, 'Exact exchange LTP 135.25 must be applied cleanly');

// 28. Verify v4.0.0 2-Step 1-Minute ORB Wick Retest Strategy (Candle/Wick SL + ATR SL Mode + Min 1:2 Targets)
const synth1m = [];
const baseDay = Date.UTC(2026, 11, 28, 3, 45, 0); // 09:15 IST
for (let m = 0; m < 45; m++) {
  const ts = baseDay + m * 60000;
  let o = 25208, h = 25216, l = 25202, c = 25212;
  if (m === 21) { o = 25214; h = 25236; l = 25212; c = 25232; } // 09:36: Breakout close ABOVE ORB High (25216) -> ARMS LONG!
  else if (m === 23) { o = 25228; h = 25238; l = 25214; c = 25235; } // 09:38: Dips to touch ORB High (25214), forms big lower rejection wick (>50%), closes outside!
  else if (m > 23) { o = 25235; h = 25265; l = 25232; c = 25260; }
  synth1m.push({ time: ts, open: o, high: h, low: l, close: c, volume: 12000, confirmed: true });
}
const orbWickOut = evaluateORB930Strategy(niftyInst, gen.bars, { orbUse1mEntry: true, orbSlMode: 'WICK_STRUCT', orbMinRR: 2.0 }, synth1m);
assert.ok(orbWickOut.uses1mEntry === true, 'ORB engine must activate 1m entry stream');
const wickSig = orbWickOut.signals.find((s) => s.entryTimeframe === '1m' && s.setup === 'ORB_WICK_RETEST');
assert.ok(wickSig && wickSig.riskReward.startsWith('1:2'), '2-step 1m ORB Wick Retest must fire with minimum 1:2 target');

const orbAtrOut = evaluateORB930Strategy(niftyInst, gen.bars, { orbUse1mEntry: true, orbSlMode: 'ATR', orbAtrSlMult: 1.2, orbMinRR: 2.0 }, synth1m);
const atrSig = orbAtrOut.signals.find((s) => s.entryTimeframe === '1m' && s.slModel === 'ORB_ATR_1.2x');
assert.ok(atrSig && atrSig.riskReward.startsWith('1:2'), 'ORB ATR SL mode must apply 1.2x ATR SL and minimum 1:2 target');

// 29. Verify v4.0.0 New-Line Telegram Format
const nlMsg = buildSignalNotificationMessages({ signal: wickSig, mode: 'PAPER' });
assert.ok(nlMsg.telegramHtml.includes('ORB 1m') && nlMsg.telegramHtml.includes('📍') && (nlMsg.telegramHtml.includes('STRONG') || nlMsg.telegramHtml.includes('NORMAL')), 'v4.3.0 Telegram signal must show Strategy + Strength in notification-first format');

// 30. Verify v4.2.0 2027 SENSEX Lot Size (25), Hero-Zero Strike Selector & Upstox V3 Protobuf Frame Decoder
const sensexInstV41 = getInstrumentBySymbol('SENSEX');
assert.equal(sensexInstV41.lotSize, 25, 'BSE SENSEX lot size must be 25 for Jan 2027+ contracts (BSE Notice 20260930-58)');
const hzPick = selectHeroZeroOptionLeg(estChain, 'LONG', 'NIFTY');
assert.ok(hzPick && (hzPick.ok || hzPick.reason), 'Hero-Zero strike selector must evaluate cleanly');
const decodedEmpty = decodeUpstoxV3FeedFrame(new Uint8Array(0));
assert.ok(decodedEmpty && typeof decodedEmpty.feeds === 'object', 'Upstox V3 Protobuf decoder must handle empty/binary frames safely');

// 31. Verify v4.2.0 IST Bucket Normalization eliminates off-grid flat ticks (09:16:04, 09:18, 09:21) on 5m charts
const t0915 = Date.UTC(2026, 11, 31, 3, 45, 0); // 09:15:00 IST
const messyBars = [
  { time: t0915, open: 25080, high: 25115, low: 25075, close: 25105, volume: 1000 },
  { time: t0915 + 64000, open: 25102, high: 25102, low: 25102, close: 25102, volume: 0 },     // 09:16:04 flat tick
  { time: t0915 + 180000, open: 25110, high: 25110, low: 25110, close: 25110, volume: 0 },    // 09:18:00 flat tick
  { time: t0915 + 360000, open: 25110, high: 25120, low: 25095, close: 25098, volume: 800 }   // 09:21:00 off-grid bar
];
const clean5m = normalizeIntradayBars(messyBars, 5, t0915 + 600000);
assert.equal(clean5m.length, 2, 'normalizeIntradayBars must collapse 09:15/09:16/09:18 into 1 bar and snap 09:21 to 09:20');
assert.equal(clean5m[0].time, t0915, 'First bucket must anchor cleanly at 09:15:00 IST');
assert.equal(clean5m[0].high, 25115, 'Merged 09:15 bar must preserve real high/low wicks');
assert.equal(clean5m[1].time, t0915 + 300000, 'Second bucket must snap cleanly to 09:20:00 IST');

// 32. Verify v4.2.2 TradeManager Auto-Healing for Corrupted Cloud `null` Entry/Qty Trades
const badTrade = {
  tradeId: 'TRD_BAD_NULL', instrument: 'NIFTY_25100PE', underlying: 'NIFTY',
  direction: 'LONG', status: 'OPEN', originalEntry: null, averagePrice: null,
  executedQuantity: null, remainingQuantity: null, lots: null, lastMarkedPrice: 122.9,
  currentSL: null, initialSL: null, targets: null
};
const healedFlag = tm._sanitizeTrade(badTrade);
assert.equal(healedFlag, true, '_sanitizeTrade must detect and heal null/NaN fields');
assert.equal(badTrade.originalEntry, 122.9, 'Healed originalEntry must recover from lastMarkedPrice');
assert.equal(badTrade.remainingQuantity, 65, 'Healed remainingQuantity must recover to 1 NIFTY lot (65)');
const liveUpnl = tm.calcUnrealizedPnL(badTrade, 132.9);
assert.equal(liveUpnl, 650, 'calcUnrealizedPnL must compute real ₹650 P&L on healed trade');

// 33. Verify v4.3.0 Trade Manager Daily P&L Ledger + Authoritative Daily Limit Stats + Notification-First Trade Lifecycle Alerts
const ledSum = tm.getDailyLedgerSummary(200000);
assert.ok(ledSum && Number.isFinite(ledSum.currentEquity) && Array.isArray(ledSum.daysDesc), 'getDailyLedgerSummary must compute persistent running equity & daily rows');
const authSt = tm.getTodayAuthoritativeStats();
assert.ok(authSt && Number.isFinite(authSt.normalTradesToday), 'getTodayAuthoritativeStats must compute authoritative today trade count');
const entMsg = buildTradeEventNotificationMessages({
  eventKind: 'ENTRY',
  trade: { instrument: 'NIFTY29DEC2625300CE', strategyId: 'ORB_930_935', signalTier: 'STRONG', signalStrength: '6/6', direction: 'LONG', originalEntry: 128.4, executedQuantity: 130, lots: 2, spotTracking: { currentSpotSL: 25288, spotTargets: { t1: 25355.5, t2: 25378, t3: 25400.5 } } },
  mode: 'PAPER'
});
assert.ok(entMsg.telegramHtml.includes('STRONG (6/6)') && entMsg.telegramHtml.includes('ORB 1m') && entMsg.telegramHtml.includes('ENTERED BUY'), 'Entry alert must display Trade Strength & Strategy in top lines');

// 34. Verify v4.4.0 Jan 2027 F&O Lots + Daily Profit Shield + Cooldown + Bid-Ask Spread Guard
assert.equal(getInstrumentBySymbol('HDFCBANK').foLotSize, 750, 'HDFCBANK Jan 2027 F&O lot must be 750');
assert.equal(getInstrumentBySymbol('INFY').foLotSize, 500, 'INFY Jan 2027 F&O lot must be 500');
assert.equal(getInstrumentBySymbol('TCS').foLotSize, 250, 'TCS Jan 2027 F&O lot must be 250');
const wideSp = evaluateSpreadAndLimitGuard({ bid: 100, ask: 106, ltp: 103 }, { spreadGuardEnabled: true, maxSpreadPct: 2.5, maxSpreadINR: 3.5 });
assert.equal(wideSp.ok, false, 'Bid-Ask spread guard must block wide ₹6 / 5.8% option spreads');
const tightSp = evaluateSpreadAndLimitGuard({ bid: 100, ask: 101, ltp: 100.5 }, { spreadGuardEnabled: true, maxSpreadPct: 2.5, maxSpreadINR: 3.5, smartLimitBufferINR: 0.5 });
assert.equal(tightSp.ok, true, 'Tight ₹1 spread must pass with smart limit cap');
assert.equal(tightSp.limitCap, 101.5, 'Smart limit cap must equal Ask + ₹0.50');
const plockChk = checkRiskControls({
  instrument: getInstrumentBySymbol('NIFTY'), strategyId: 'ORB_930_935', requiredCapital: 10000, estMaxLoss: 1500,
  openTrades: [], dailyStats: { tradesToday: 2, realizedPnL: 2800, peakTodayNet: 5400 },
  riskCfg: { ...DEFAULT_RISK_CONFIG, profitLockEnabled: true, profitLockTriggerINR: 5000, profitLockFloorINR: 3000 }
});
assert.equal(plockChk.ok, false, 'Daily Profit Shield must block fresh entries once peak profit drops to floor');

// 35. Verify v4.5.0 Trade Journal Tags/Notes Persistence & Time-of-Day/Strength Heatmaps
assert.ok(JOURNAL_RULE_TAGS.length >= 6, 'Trade Journal must expose predefined rule tags');
const jSample = [
  { status: 'CLOSED', netPnL: 2400, signalTier: 'STRONG', timestamps: { openedAt: Date.UTC(2026, 11, 31, 4, 15, 0) }, journal: { tags: ['FOLLOWED_PLAN'] } },
  { status: 'CLOSED', netPnL: -900, signalTier: 'NORMAL', timestamps: { openedAt: Date.UTC(2026, 11, 31, 7, 10, 0) }, journal: { tags: ['EXPIRY_CHOP'] } }
];
const jBreak = computeJournalBreakdowns(jSample);
assert.equal(jBreak.byTimeWindow[0].net, 2400, '09:15-10:30 IST window must capture ₹2,400 opening profit');
assert.equal(jBreak.byStrength.find((x) => x.id === 'STRONG').winPct, 100, 'STRONG bucket must reflect 100% win rate');
const firstT = tm.trades[0];
if (firstT) {
  const jRes = tm.updateTradeJournal(firstT.tradeId, { tags: ['FOLLOWED_PLAN', 'PERFECT_RETEST'], note: 'Clean ORB retest' });
  assert.equal(jRes.ok, true, 'updateTradeJournal must persist tags & notes onto trade');
  assert.equal(firstT.journal.tags.length, 2, 'Trade must store deduplicated tags');
}

// 36. Verify v4.6.2 On-Demand 5-Level Depth Ladder Renderer & Full Depth Protobuf Decoding
const depthHtml = renderDepthLadderHTML({
  source: 'WS FULL', tbq: 45000, tsq: 35000, atp: 124.5, oi: 240000,
  levels: [
    { bidP: 128.1, bidQ: 650, askP: 128.4, askQ: 520 },
    { bidP: 128.0, bidQ: 1300, askP: 128.6, askQ: 910 }
  ]
});
assert.ok(depthHtml.includes('Spread ₹0.30') && depthHtml.includes('Buy 56%') && depthHtml.includes('ATP ₹124.50'), '5-Level depth ladder must render spread %, buy/sell pressure & ATP cleanly');

// 37. Verify v4.6.3 Pre/Post 75-Candle Chart Reaction Analyzer (`barIdx`, `bestMovePts`, `respectPct`)
const sample75 = Array.from({ length: 75 }, (_, i) => {
  const base = 25100 + Math.sin(i / 8) * 65;
  return { time: Date.UTC(2026, 11, 31, 3, 45, 0) + i * 300000, open: base - 4, high: base + 12, low: base - 12, close: base + 4, volume: 12000 };
});
const sampleLvls = [
  { id: 'R2', price: 25220, high: 25228, low: 25212 },
  { id: 'R1', price: 25150, high: 25158, low: 25142 },
  { id: 'S1', price: 25040, high: 25048, low: 25032 }
];
const rxOut = analyzeSessionLevelReactions(sample75, sampleLvls, 150);
assert.ok(Number.isFinite(rxOut.respectPct) && rxOut.levelStats.length === 3, 'Reaction analyzer must compute respectPct & levelStats');
for (const ev of rxOut.events) {
  assert.ok(Number.isFinite(ev.barIdx) && ev.barIdx >= 0 && ev.barIdx < 75, 'Every reaction event must expose valid barIdx (0..74)');
}
for (const st of rxOut.levelStats) {
  assert.ok(Number.isFinite(st.bestMovePts), 'Every levelStat must expose numeric bestMovePts');
}

// 38. Verify v4.7.0 Strategy-Wise Chart Meta & Notification-First Telegram Caption (SL/TP Boxes up to T3)
assert.ok(STRATEGY_CHART_META.SUPERTREND_PRO_V2 && STRATEGY_CHART_META.ORB_930_935 && STRATEGY_CHART_META.VWAP_PRICE_ACTION, 'Strategy chart meta must cover all core engines');
const stCap = buildStrategyChartTelegramCaption({
  symbol: 'NIFTY', strategyId: 'ORB_930_935', sessionDate: '2026-12-31',
  exitRule: 'PARTIAL_T1_TRAIL', summary: { total: 3, wins: 2, losses: 1, winPct: 67, sumPts: 92, sumNetINR: 5400, avgR: 1.45 }
});
assert.ok(stCap.includes('NIFTY') && stCap.includes('ORB') && stCap.includes('SL → T3'), 'Strategy chart caption must summarize signals, net ₹ & SL->T3 boxes');

// 39. Verify v4.7.1 Canonical 1-Signal-1-Trade Key & Dual Anti-Chase Gate (45s/25s + 35% T1 + 65% SL Drift + 6% Opt Spike)
const nowT = Date.now();
const freshSig = { id: 'NIFTY_1_LONG_PB', strategyId: 'SUPERTREND_PRO_V2', entryTimeframe: '5m', instrument: 'NIFTY', direction: 'LONG', timestamp: nowT - 305000, signalCloseTime: nowT - 5000, entry: 25300, sl: 25260, t1: 25340 };
assert.equal(canonicalSignalKey(freshSig), `SIG_NIFTY_SUPERTREND_PRO_V2_LONG_${freshSig.timestamp}`, 'Canonical signal key must be deterministic across Browser & Cloud');
assert.equal(evaluateAntiChaseGuard({ signal: freshSig, liveSpot: 25308, nowMs: nowT }).ok, true, 'Fresh 5s signal at +20% of T1 must pass Anti-Chase Gate');
assert.equal(evaluateAntiChaseGuard({ signal: freshSig, liveSpot: 25318, nowMs: nowT }).ok, false, 'Spot chased +45% of T1 must be blocked by Chase Guard');
assert.equal(evaluateAntiChaseGuard({ signal: freshSig, liveSpot: 25270, nowMs: nowT }).ok, false, 'Spot drifted 75% toward SL must be blocked by SL-Invalidation Guard');
assert.equal(evaluateAntiChaseGuard({ signal: freshSig, liveSpot: 25302, nowMs: nowT + 60000 }).ok, false, '65s late signal (>45s cutoff) must be blocked');
assert.equal(evaluateAntiChaseGuard({ signal: freshSig, liveSpot: 25302, liveOptPx: 112, refOptPx: 100, nowMs: nowT }).ok, false, '+12% option premium spike (>6% cap) must be blocked');

console.log('ALL v4.7.1 REDESIGN TESTS PASSED');










