# Deployment, Backup & Monitoring Guide (Phase 4)

Frontend (GitHub Pages) and Backend (Cloudflare Worker) deploy independently.

## 1. Frontend Deployment (GitHub Desktop -> GitHub Pages)
1. Extract `supertrend-pro-auto-trader-phase4.zip` into your local GitHub repo root.
2. Commit and push via **GitHub Desktop**.
3. Ensure **Settings -> Pages** is set to **Deploy from a branch** (`main` / `/ (root)`).

## 2. Backend Deployment (Cloudflare Worker + D1 + Durable Objects + Cron)
Run from the `worker/` directory using Wrangler CLI (`npm i -g wrangler`):
```bash
wrangler login
wrangler d1 create st_pro_trader_db
# Copy the returned database_id into worker/wrangler.toml
wrangler d1 execute st_pro_trader_db --remote --file=./schema.sql
wrangler deploy
```

## 3. Configure Secrets (Never store in GitHub or Frontend JS)
```bash
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_CHAT_ID
wrangler secret put RESEND_API_KEY
wrangler secret put EMAIL_FROM
wrangler secret put BROKER_ACCESS_TOKEN
# Optional API key to protect /api/* endpoints:
wrangler secret put APP_API_SECRET
```

## 4. Backup, Recovery & Error Monitoring
- **Database Backup:** Call `GET https://<your-worker>.workers.dev/api/backup` (with `X-API-Key` if configured) to export all D1 trades and recent error logs as JSON.
- **Live Error Monitoring:** Run `wrangler tail` or check **Cloudflare Dashboard -> Workers & Pages -> Logs** and the D1 `error_logs` table.
- **Health Verification:** Click **Settings -> Check Worker Health** inside the PWA to confirm D1, Telegram, Email, and Broker secret bindings.
