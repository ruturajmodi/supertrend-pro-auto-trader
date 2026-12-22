# Supertrend Pro Auto Trader — Phase 2

Retains all Phase 1 features and adds:
- **Clean Levels Engine** (`js/clean-levels.js`): Exact v6.10 Daily Pivots, CPR, Classic R1/R2/S1/S2, Camarilla H3/H4/H5/L3/L4, 0.18% confluence clustering, 6 locked levels, 5m Intraday Playbook, and Multi-Day Swing Setups.
- **Unified Strategy View**: Supertrend Pro remains the primary signal engine (unmodified); Clean Levels adds market context, S/R confluence tags, and independent intraday/swing setups with individual engine toggles.
- **Central Trade Management** (`js/trade-manager.js`): Unified position manager with T1→Cost trailing SL, T2→T1 trailing SL, T3→Full Exit, SL→Full Exit, safe same-direction signal updates, close-first opposite-signal reversal hook, and D1/localStorage persistence.
- **Cloudflare Worker + D1 Schema** (`worker/worker.js`, `worker/schema.sql`).

## Deploy via GitHub Desktop
1. Extract this ZIP into your repository root (overwriting Phase 1 files).
2. Commit and Push in **GitHub Desktop**.
3. Update your Cloudflare Worker with `worker/worker.js` (and run `worker/schema.sql` on your D1 database if enabling backend trade persistence).
