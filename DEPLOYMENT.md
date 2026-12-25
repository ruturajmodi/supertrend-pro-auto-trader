# Deployment, Testing & Broker Setup Guide (v2.0.0)

Frontend (GitHub Pages), Cloudflare Worker (Data/D1/Notifications/Read-Only), and Optional Sahi Static-IP Execution Gateway deploy independently.

## 1. Local Verification & Preview (Windows PC)
Run the automated verification suites with Node.js (v18+):
```bash
node tests/phase2-verify.mjs
node tests/phase3-verify.mjs
node tests/redesign-verify.mjs
```

Preview locally (any static HTTP server from the repo root):
```bash
npx serve .
# or with Python:
python -m http.server 8080
```
Open `http://localhost:8080` in Chrome/Edge (test both desktop 1366px/1440px and DevTools Android mobile viewports).

## 2. Frontend Deployment via GitHub Desktop -> GitHub Pages
1. Create a backup branch in GitHub Desktop first (e.g. `backup/pre-v2-redesign`).
2. Extract `supertrend-pro-auto-trader-v2-redesign.zip` and copy its contents into your local `supertrend-pro-auto-trader` repository folder (do NOT delete `.git/`).
3. Review the changed files in **GitHub Desktop**, commit to `main`, and click **Push origin**.
4. Verify **Repository Settings -> Pages** deploys from `main` / `/ (root)`.

## 3. Cloudflare Worker Deployment (D1 + Durable Objects + Cron)
Run from the `worker/` directory using Wrangler CLI (`npm i -g wrangler`):
```bash
wrangler login
wrangler d1 create st_pro_trader_db
# Paste returned database_id into worker/wrangler.toml
wrangler d1 execute st_pro_trader_db --remote --file=./schema.sql
wrangler deploy
```

## 4. Configure Worker Secrets (NEVER commit secrets to GitHub or Frontend JS)
```bash
# Core & Notifications
wrangler secret put APP_API_SECRET
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_CHAT_ID
wrangler secret put RESEND_API_KEY
wrangler secret put EMAIL_FROM

# Upstox Free API (v2/v3) (Market Data)
wrangler secret put UPSTOX_ANALYTICS_TOKEN
wrangler secret put UPSTOX_ACCESS_TOKEN

# Sahi Trade API v1 (Read-Only + Execution)
wrangler secret put SAHI_ACCESS_TOKEN
```

## 5. Mandatory Sahi Static-IP Execution Gateway (Required for Live Orders)
Per Sahi Trade API v1 & SEBI retail algo rules, placing, modifying, or cancelling orders MUST originate from a registered static IP (`403 IP_NOT_ALLOWED` from dynamic Cloudflare Worker IPs).
1. Provision a small cloud VPS with a fixed public IPv4 address.
2. Check its public IP (`curl https://checkip.amazonaws.com`) and register it in **Sahi API Dashboard -> Add static IP**.
3. Run `worker/sahi-static-ip-gateway/server.mjs` behind HTTPS (e.g., Caddy or Nginx reverse proxy):
   ```bash
   SAHI_GATEWAY_SECRET="<strong-random-secret>" PORT=8788 node server.mjs
   ```
4. Bind the gateway secrets in Cloudflare Worker:
   ```bash
   wrangler secret put SAHI_EXECUTION_GATEWAY_URL
   wrangler secret put SAHI_GATEWAY_SECRET
   wrangler secret put SAHI_STATIC_IP_VERIFIED   # enter: true
   ```
5. Inside the workstation, open **Settings -> 3. Sahi API & Static IP** and click **Verify Sahi Connection & Static IP Gate** before enabling Live mode.
