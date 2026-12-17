-- Migration 0003: Realism features
-- routing number, card expiry, daily limits, beneficiaries, scheduled transfers

-- Add routing number and card expiry to accounts
ALTER TABLE accounts ADD COLUMN routing_number TEXT NOT NULL DEFAULT '041200100';
ALTER TABLE accounts ADD COLUMN card_expiry TEXT NOT NULL DEFAULT '12/28';
ALTER TABLE accounts ADD COLUMN daily_limit_cents INTEGER NOT NULL DEFAULT 1000000;

-- Beneficiaries (saved recipients)
CREATE TABLE beneficiaries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  bank_name TEXT NOT NULL DEFAULT 'First Horizon Bank',
  routing_number TEXT NOT NULL DEFAULT '041200100',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, account_number)
);
CREATE INDEX beneficiaries_user ON beneficiaries(user_id);

-- Scheduled / recurring transfers
CREATE TABLE scheduled_transfers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  source_account_id TEXT NOT NULL REFERENCES accounts(id),
  recipient_account TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(typeof(amount_cents)='integer' AND amount_cents > 0),
  memo TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL CHECK(frequency IN ('once','weekly','biweekly','monthly')),
  next_run_date TEXT NOT NULL,
  last_run_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX scheduled_transfers_user ON scheduled_transfers(user_id);
CREATE INDEX scheduled_transfers_next ON scheduled_transfers(next_run_date, status);

-- Email notification log (mock)
CREATE TABLE email_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  type TEXT NOT NULL,
  transfer_id TEXT REFERENCES transfers(id),
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX email_notifs_user ON email_notifications(user_id, sent_at);

-- Daily transfer tracking
CREATE TABLE daily_transfer_totals (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  date TEXT NOT NULL,
  total_cents INTEGER NOT NULL DEFAULT 0,
  UNIQUE(account_id, date)
);
