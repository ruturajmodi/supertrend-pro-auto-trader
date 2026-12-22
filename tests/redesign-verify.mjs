// tests/redesign-verify.mjs
// Verification suite for v2.0.0 Redesign & Safety Upgrades
import assert from 'node:assert/strict';
import { evaluateSupertrendStrategy } from '../js/strategy-supertrend.js';
import { CentralTradeManager } from '../js/trade-manager.js';
import { UnifiedExecutionEngine } from '../js/execution-engine.js';
import { computeAnalytics, buildTradesCSV } from '../js/analytics-engine.js';
import { DemoTradingEngine, generateScenarioBars } from '../js/demo-engine.js';
import { getInstrumentBySymbol, resampleToHTF } from '../js/market-data.js';

// 1. Verify Supertrend non-breaking `series` export matches bar count
const gen = generateScenarioBars('BULLISH_TREND_RUN', 'NIFTY');
const stOut = evaluateSupertrendStrategy(getInstrumentBySymbol('NIFTY'), gen.bars, resampleToHTF(gen.bars, 60));
assert.equal(stOut.series.st.length, gen.bars.length, 'Supertrend series length must match bars');
assert.equal(stOut.series.emaTrend.length, gen.bars.length);
assert.equal(stOut.series.vwap.length, gen.bars.length);

// 2. Verify Sahi Static-IP Gate blocks LIVE activation when unverified
const tm = new CentralTradeManager();
const ex = new UnifiedExecutionEngine(tm, { requireStaticIpForLive: true, sahiStaticIpVerified: false });
const blockedLive = ex.enableLiveMode(true);
assert.equal(blockedLive.ok, false, 'Live mode must be blocked when Sahi Static IP is unverified');
const allowedLive = ex.enableLiveMode(true, { sahiStaticIpVerified: true });
assert.equal(allowedLive.ok, true, 'Live mode should activate only after static IP verification + explicit confirmation');

// 3. Verify Demo Engine is 100% isolated and can NEVER enable Live mode
const demo = new DemoTradingEngine();
assert.equal(demo.tradeManager.disableWorkerSync, true);
assert.equal(demo.execEngine.enableLiveMode(true, { sahiStaticIpVerified: true }).ok, false, 'Demo engine must NEVER allow Live mode');

// 4. Verify SL Modification direction validation
const openRes = tm.openTradeFromSignal({
  id: 'MOD_1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'HDFCBANK', direction: 'LONG',
  confirmed: true, entry: 1700, sl: 1680, t1: 1720, t2: 1740, t3: 1760
}, 10);
assert.equal(openRes.ok, true);
assert.equal(tm.modifyStopLoss(openRes.trade.tradeId, 1710, 1700).ok, false, 'LONG SL above reference price must be rejected');
assert.equal(tm.modifyStopLoss(openRes.trade.tradeId, 1690, 1700).ok, true, 'Valid LONG SL modification must succeed');

// 5. Verify Analytics math (Gross vs Net, Win Rate, Profit Factor, Drawdown, Streaks)
const sampleClosed = [
  { tradeId: 'T1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY_25800CE', direction: 'LONG', originalEntry: 100, initialSL: 90, exitPrice: 120, executedQuantity: 65, realizedPnL: 1300, charges: 60, netPnL: 1240, status: 'CLOSED', timestamps: { closedAt: Date.now() - 3000 } },
  { tradeId: 'T2', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY_25800CE', direction: 'LONG', originalEntry: 100, initialSL: 90, exitPrice: 90, executedQuantity: 65, realizedPnL: -650, charges: 55, netPnL: -705, status: 'CLOSED', timestamps: { closedAt: Date.now() - 2000 } },
  { tradeId: 'T3', strategyId: 'CLEAN_LEVELS_INTRADAY', instrument: 'HDFCBANK', direction: 'SHORT', originalEntry: 1700, initialSL: 1720, exitPrice: 1660, executedQuantity: 10, realizedPnL: 400, charges: 45, netPnL: 355, status: 'CLOSED', timestamps: { closedAt: Date.now() - 1000 } }
];
const an = computeAnalytics(sampleClosed, 200000);
assert.equal(an.totalTrades, 3);
assert.equal(an.grossPnL, 1050);
assert.equal(an.totalCharges, 160);
assert.equal(an.netPnL, 890);
assert.equal(an.wins, 2);
assert.equal(an.losses, 1);
assert.equal(an.maxDrawdown, 705);
assert.ok(Math.abs(an.profitFactor - (1595 / 705)) < 0.02);

// 6. Verify UTF-8 BOM CSV export
const csv = buildTradesCSV(sampleClosed);
assert.ok(csv.startsWith('﻿'), 'CSV must start with UTF-8 BOM');
assert.ok(csv.includes('NIFTY_25800CE') && csv.includes('HDFCBANK'));

console.log('ALL v2.0.0 REDESIGN TESTS PASSED');
