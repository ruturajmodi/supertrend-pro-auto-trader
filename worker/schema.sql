-- Cloudflare D1 Schema (Production v2.6.0 — Backward-compatible)
CREATE TABLE IF NOT EXISTS trades (
  trade_id TEXT PRIMARY KEY,
  strategy_id TEXT NOT NULL,
  instrument TEXT NOT NULL,
  direction TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trades_instrument_status ON trades(instrument, status);

CREATE TABLE IF NOT EXISTS notifications_sent (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  channel_summary TEXT NOT NULL,
  sent_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
