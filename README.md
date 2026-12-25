# Supertrend Pro Auto Trader — Institutional Workstation (v2.0.0)

Desktop-first, Android-responsive institutional trading workstation PWA built on GitHub Pages and Cloudflare Workers.

## Preserved Core Engines (Phases 1–4)
- **Supertrend Pro V2 (`js/strategy-supertrend.js`)**: Exact 1:1 Pine v6 (`Supertrend_Pro_Nifty_Signal_V2`) port with non-repainting closed-candle confirmation, EMA 200, EMA 21, 60m HTF EMA 50, ADX, ATR volatility bands, VWAP, and score gating.
- **Clean Levels Pro v6.10 (`js/clean-levels.js`)**: 6 locked high-to-low daily confluence levels, 5m Intraday Playbook (4 setups), Multi-Day Swing Setups (4 setups), and non-mutating signal confluence context.
- **Quantity & Risk Engine (`js/quantity-risk.js`)**: Fixed & Automatic Risk-Based sizing (never rounds upward), exchange lot sizes, capital/margin/exposure/daily-loss gates, and realistic Indian brokerage/STT/spread/slippage estimation.
- **Central Trade Manager (`js/trade-manager.js`)**: T1 → SL to Entry Cost, T2 → SL to T1, T3 → Full Exit, SL → Full Exit, same-direction tightening without loosening SL or resetting milestones, and D1/localStorage persistence.
- **Unified Execution & 15-Step Reversal (`js/execution-engine.js`)**: Paper trading simulator, Sahi Live Broker Worker Gateway with mandatory Static-IP verification gate, close-first opposite-signal reversal state machine, and Emergency Controls.

## Redesigned Workstation Architecture (v2.0.0)
- **10 Dedicated Views**: Dashboard, Market Scanner, Live Signals, Open Trades, Trade History, Analytics, Strategy Centre, Demo Trading (100% isolated), Paper Trading, and 13-Section Settings.
- **Institutional Light-First UI**: Collapsible desktop sidebar, real-time IST market status bar, verified 6-state Upstox / Sahi / Worker indicators, HTML5 Canvas candlestick chart with overlays/crosshair/zoom/pan/fullscreen, and Android bottom navigation.
- **Broker Compliance**: Upstox Free API (v2/v3) market-data proxy + Sahi Trade API v1 read-only endpoints directly on Worker and order mutations strictly gated behind a Static-IP VPS execution proxy (`worker/sahi-static-ip-gateway/server.mjs`).

See `DEPLOYMENT.md` for local testing, GitHub Desktop publishing, Cloudflare Worker deployment, and Sahi Static IP setup.
