// tests/phase2-verify.mjs
// Automated verification for Phase 2: Clean Levels Engine + Central Trade Management
import assert from 'node:assert/strict';
import { computeCleanLevels, buildIntradayPlaybook, buildSwingSetups, evaluateLevelConfluence } from '../js/clean-levels.js';
import { CentralTradeManager } from '../js/trade-manager.js';

// 1. Verify exact Clean Levels v6.10 NIFTY seed (2026-11-23 OHLC)
const niftyPrev = { o: 25980, h: 25992.60, l: 25343.85, c: 25349.65 };
const cl = computeCleanLevels(niftyPrev, 25349.65, { levelDecimals: 0 });
assert.equal(cl.levels.length, 6, 'Must produce exactly 6 levels');
assert.equal(cl.levels[0].id, 'L6');
assert.equal(cl.levels[5].id, 'L1');
for (let i = 0; i < 5; i++) {
  assert.ok(cl.levels[i].price > cl.levels[i + 1].price, 'Levels must be strictly sorted High -> Low');
}
// Verify Pivot = (25992.60 + 25343.85 + 25349.65)/3 = 25562.0333
assert.ok(Math.abs(cl.raw.pivot - 25562.0333) < 0.01, 'Daily Pivot mismatch');

// 2. Verify Intraday Playbook & Swing Setups
const pb = buildIntradayPlaybook(cl.levels, 25819.25, 250, 2);
assert.equal(pb.setups.length, 4, 'Intraday playbook must have 4 setups');
assert.equal(pb.slDist, 35, 'Intraday SL buffer must be 0.14 * 250 = 35');

const sw = buildSwingSetups(cl.levels, 25819.25, 250, 2);
assert.equal(sw.length, 4, 'Swing engine must have 4 setups');

// 3. Verify Central Trade Management: T1 -> Cost, T2 -> T1, T3 -> Full Exit
const tm = new CentralTradeManager();
const sigLong = {
  id: 'SIG_1', strategyId: 'SUPERTREND_PRO_V2', instrument: 'NIFTY',
  direction: 'LONG', confirmed: true,
  entry: 25500, sl: 25400, t1: 25600, t2: 25700, t3: 25800
};
const opened = tm.openTradeFromSignal(sigLong, 65);
assert.equal(opened.ok, true);
const tid = opened.trade.tradeId;

// Hit T1 -> SL trails to Entry (25500), remaining qty stays 65 (no partial booking)
tm.updateMarketPrice(tid, 25605);
assert.equal(opened.trade.currentSL, 25500, 'T1 must trail SL to original entry cost');
assert.equal(opened.trade.remainingQuantity, 65, 'No partial booking at T1');

// Same-direction signal with LOOSER SL (25450) must NOT loosen trailed SL (25500)
const sigSameLooser = {
  id: 'SIG_2', instrument: 'NIFTY', direction: 'LONG', confirmed: true,
  entry: 25610, sl: 25450, t1: 25710, t2: 25810, t3: 25910
};
const upd = tm.handleSignalDuringOpenTrade(tid, sigSameLooser);
assert.equal(upd.ok, true);
assert.equal(opened.trade.currentSL, 25500, 'Same-direction signal must NEVER loosen trailing SL');
assert.equal(opened.trade.originalEntry, 25500, 'Original entry must be preserved');
assert.equal(opened.trade.achievedMilestones.t1, true, 'Achieved T1 milestone must NEVER reset');

// Hit T2 (updated to 25810) -> SL trails to T1 (25600)
tm.updateMarketPrice(tid, 25815);
assert.equal(opened.trade.currentSL, 25600, 'T2 must trail SL to T1');

// Opposite-direction signal during open trade -> REVERSAL_PENDING, does NOT open opposite trade
const sigOpp = {
  id: 'SIG_3', instrument: 'NIFTY', direction: 'SHORT', confirmed: true,
  entry: 25750, sl: 25850, t1: 25650, t2: 25550, t3: 25450
};
const rev = tm.handleSignalDuringOpenTrade(tid, sigOpp);
assert.equal(rev.action, 'REVERSAL_PENDING');
assert.equal(tm.getOpenTrades().length, 1, 'Must NEVER open opposite trade before closing old trade');

// Hit T3 (25910) -> Full exit of all remaining quantity
const closed = tm.updateMarketPrice(tid, 25915);
assert.equal(closed.action, 'CLOSED');
assert.equal(opened.trade.remainingQuantity, 0);
assert.equal(opened.trade.exitReason, 'T3_TARGET');

console.log('ALL PHASE 2 TESTS PASSED');
