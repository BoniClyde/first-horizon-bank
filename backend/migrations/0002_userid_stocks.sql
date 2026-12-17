-- Add userId login field to users
ALTER TABLE users ADD COLUMN user_id TEXT;
CREATE UNIQUE INDEX users_user_id ON users(user_id) WHERE user_id IS NOT NULL;

-- Stocks table (admin-managed)
CREATE TABLE stocks (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sector TEXT NOT NULL DEFAULT '',
  current_price_cents INTEGER NOT NULL DEFAULT 0,
  change_pct REAL NOT NULL DEFAULT 0,
  min_amount_cents INTEGER NOT NULL DEFAULT 1000,
  max_amount_cents INTEGER NOT NULL DEFAULT 10000000,
  profit_pct REAL NOT NULL DEFAULT 5.0,
  duration_hours INTEGER NOT NULL DEFAULT 24,
  featured INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Stock trades (customer investments)
-- Column definitions must all come before table-level constraints in SQLite
CREATE TABLE stock_trades (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  stock_id TEXT NOT NULL REFERENCES stocks(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL CHECK(typeof(amount_cents)='integer' AND amount_cents > 0),
  profit_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','credited','cancelled')),
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at TEXT,
  UNIQUE(user_id, idempotency_key)
);
CREATE INDEX stock_trades_user ON stock_trades(user_id, created_at);
CREATE INDEX stock_trades_stock ON stock_trades(stock_id);
