-- Cloudflare D1 Schema (Phase 2 Trade Persistence)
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
