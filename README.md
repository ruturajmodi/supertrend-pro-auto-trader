# Supertrend Pro Auto Trader — Phase 1

Mobile-first PWA trading workstation powered by `Supertrend_Pro_Nifty_Signal_V2 (Final).pine`.

## Quick Deploy (GitHub Desktop + GitHub Pages)
1. Extract this ZIP into your local GitHub repository folder.
2. Open **GitHub Desktop**, commit all files, and click **Push origin**.
3. On GitHub, go to **Settings → Pages → Build and deployment**, set **Source** to **Deploy from a branch**, choose `main` / `/ (root)`, and click **Save**.
4. Open your live GitHub Pages URL (`https://<username>.github.io/<repo>/`).

## Cloudflare Worker Setup (Optional Live/Delayed OHLC)
1. Open Cloudflare Dashboard → **Workers & Pages** → **Create Worker**.
2. Paste the code from `worker/worker.js` and deploy.
3. Copy your `https://...workers.dev` URL into the app's **Settings → Cloudflare Worker URL**.

## Phase 1 Validation (TradingView CSV)
1. In TradingView (5m NIFTY chart), click **Export chart data...** (at least 250 bars).
2. Upload the CSV in the app's **Dashboard → Phase 1 Validation** card.
3. Verify timestamps, direction, quality score, SL, and T1/T2/T3 in the **Signals** tab.
