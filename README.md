# Supertrend Pro Auto Trader — Final (Phases 1–4 Complete)

Lightweight, responsive, installable PWA trading workstation built on GitHub Pages and Cloudflare Workers.

- **Phase 1:** Exact 1:1 Pine v6 (`Supertrend_Pro_Nifty_Signal_V2`) -> JS engine, Unified Instrument Master, OHLC/HTF/CSV adapters.
- **Phase 2:** Exact Clean Levels Pro v6.10 daily levels, confluence clustering, 5m Intraday Playbook, Swing Setups, and Central Trade Management (T1->Cost, T2->T1, T3->Full Exit).
- **Phase 3:** Fixed & Automatic Risk-Based Quantity sizing, Paper Trading Simulator, Secure Live Broker Worker Gateway, 15-Step Close-First Automatic Reversal State Machine, and Emergency Controls.
- **Phase 4:** Cloudflare Worker with D1 persistence, `TradeCoordinator` Durable Object, 1-minute Cron Trigger background monitoring, and unified In-App / PWA Push / Telegram / Email notifications.

See `DEPLOYMENT.md` for full setup, secrets, backup, and monitoring instructions.
