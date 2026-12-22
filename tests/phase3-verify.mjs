// tests/phase3-verify.mjs
// Phase 3 Validation Suite
import assert from 'node:assert/strict';
import { calculateTradeQuantity } from '../js/quantity-risk.js';
import { CentralTradeManager } from '../js/trade-manager.js';
import { UnifiedExecutionEngine } from '../js/execution-engine.js';

const NIFTY_OPT = { symbol: 'NIFTY29DEC2625800CE', category: 'INDEX_OPT', exchange: 'NFO', lotSize: 65 };
const NIFTY_IDX = { symbol: 'NIFTY', category: 'INDEX', exchange: 'NSE', lotSize: 65 };
const HDFCBANK = { symbol: 'HDFCBANK', category: 'STOCK', exchange: 'NSE', lotSize: 1 };

const qFixed = calculateTradeQuantity({
  instrument: NIFTY_OPT, entryPrice: 200, slPrice: 170, strategyId: 'SUPERTREND_PRO_V2',
  riskCfg: { quantityMode: 'FIXED', globalFixedLots: 2, availableCapital: 200000, availableMargin: 200000 }
});
assert.equal(qFixed.ok, true);
assert.equal(qFixed.lots, 2);
assert.equal(qFixed.quantity, 130, '2 lots * 65 lotSize = 130');

const qRisk = calculateTradeQuantity({
  instrument: NIFTY_OPT, entryPrice: 200, slPrice: 170, strategyId: 'SUPERTREND_PRO_V2',
  riskCfg: { quantityMode: 'RISK_BASED', availableCapital: 200000, availableMargin: 200000, maxRiskPerTradePct: 2.0 }
});
assert.equal(qRisk.ok, true);
assert.equal(qRisk.lots, 1, 'Risk budget 4000 / ~2020 per lot = Floor(1.98) = 1 lot (never rounds up)');
assert.equal(qRisk.quantity, 65);

const qTooSmall = calculateTradeQuantity({
  instrument: NIFTY_OPT, entryPrice: 200, slPrice: 150, strategyId: 'SUPERTREND_PRO_V2',
  riskCfg: { quantityMode: 'RISK_BASED', availableCapital: 50000, availableMargin: 50000, maxRiskPerTradePct: 1.0 }
});
assert.equal(qTooSmall.ok, false, 'Must reject when 1 lot loss exceeds risk budget');

const tm = new CentralTradeManager();
const ex = new UnifiedExecutionEngine(tm, { riskCfg: { quantityMode: 'FIXED', globalFixedLots: 1, maxDailyTrades: 3 } });
const now = Date.now();

const sigCE = { id: 'S1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'LONG', confirmed: true, timestamp: now, entry: 25800, sl: 25700, t1: 25900, t2: 26000, t3: 26100, refStrike: 25800 };
const r1 = await ex.processConfirmedSignal(sigCE, NIFTY_IDX, { contractSymbol: 'NIFTY_25800CE', premium: 180, sl: 150, lotSize: 65 }, now);
assert.equal(r1.ok, true);
assert.equal(tm.getOpenTrades().length, 1);

const rDup = await ex.processConfirmedSignal(sigCE, NIFTY_IDX, { contractSymbol: 'NIFTY_25800CE', premium: 180, sl: 150, lotSize: 65 }, now);
assert.equal(rDup.ok, false, 'Duplicate signal event must be blocked');

ex.paperAdapter.simulateExitFailureOnce = true;
const sigPE1 = { id: 'S2', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'SHORT', confirmed: true, timestamp: now, entry: 25750, sl: 25850, t1: 25650, t2: 25550, t3: 25450, refStrike: 25750 };
const rFailRev = await ex.processConfirmedSignal(sigPE1, NIFTY_IDX, { contractSymbol: 'NIFTY_25750PE', premium: 160, sl: 135, lotSize: 65, exitCurrentPremium: 155 }, now);
assert.equal(rFailRev.ok, false);
assert.equal(tm.getOpenTrades().length, 1, 'Old position must still be the ONLY open position when exit fails');

const sigPE2 = { id: 'S3', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY', direction: 'SHORT', confirmed: true, timestamp: now, entry: 25740, sl: 25840, t1: 25640, t2: 25540, t3: 25440, refStrike: 25750 };
const rRev = await ex.processConfirmedSignal(sigPE2, NIFTY_IDX, { contractSymbol: 'NIFTY_25750PE', premium: 165, sl: 140, lotSize: 65, exitCurrentPremium: 152 }, now);
assert.equal(rRev.ok, true);
assert.equal(rRev.action, 'REVERSED');
assert.equal(tm.getOpenTrades().length, 1);
assert.equal(tm.getOpenTrades()[0].instrument, 'NIFTY_25750PE');
assert.equal(tm.getClosedTrades().length, 1);

ex.paperAdapter.disconnected = true;
const sigStock = { id: 'S4', strategyId: 'SUPERTREND_PRO_V2', instrument: 'HDFCBANK', direction: 'LONG', confirmed: true, timestamp: now, entry: 1740, sl: 1720, t1: 1760, t2: 1780, t3: 1800 };
const rDisc = await ex.processConfirmedSignal(sigStock, HDFCBANK, null, now);
assert.equal(rDisc.ok, false, 'Disconnected broker must fail safely');
ex.paperAdapter.disconnected = false;

assert.equal(ex.enableLiveMode(false).ok, false);
assert.equal(ex.enableLiveMode(true).ok, true);
ex.restoreConfig();
assert.equal(ex.executionMode, 'PAPER', 'LIVE mode must NEVER auto-reactivate after restart');

console.log('ALL PHASE 3 TESTS PASSED');
