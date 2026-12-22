# Supertrend Pro Auto Trader — Phase 3

Retains all Phase 1 and Phase 2 modules and adds:
- **Quantity Management (`js/quantity-risk.js`)**: Both Fixed (lots/shares) and Automatic Risk-Based sizing (floor-only, never rounds upward, includes brokerage/taxes and margin checks).
- **Unified Execution Engine (`js/execution-engine.js`)**:
  - Genuine Paper Trading Simulator (spread, slippage, brokerage/taxes, daily stats, execution logs).
  - Secure Live Broker Gateway Client (`LiveBrokerWorkerAdapter` via Cloudflare Worker; zero secrets in frontend; explicit activation required and never auto-reactivates on restart).
  - All-instrument routing (Stocks, Indices mapped to actual Option contracts with independent premium SL/targets, Options).
  - 15-Step Close-First Automatic Opposite-Signal Reversal State Machine.
  - Capital & Risk Controls + Emergency Controls (Pause, Resume, Cancel Pending, Exit Selected, Exit All, Disable Live Mode).
- **Validation Suite (`tests/phase3-verify.mjs`)**: Run `node tests/phase3-verify.mjs` locally.
