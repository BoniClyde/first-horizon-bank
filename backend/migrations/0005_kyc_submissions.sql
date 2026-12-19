-- Migration 0005: KYC submissions and gated account creation

-- Remove old KYC columns from migration 0004 if they exist (safe ALTERs)
-- kyc_status already added in 0004, just ensure defaults are right
-- We'll add the submissions table and the account gating

-- KYC document submissions
CREATE TABLE kyc_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  id_front_b64 TEXT NOT NULL,
  id_back_b64 TEXT NOT NULL,
  selfie_b64 TEXT NOT NULL,
  id_type TEXT NOT NULL DEFAULT 'government_id' CHECK(id_type IN ('government_id','passport','drivers_license')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  rejection_reason TEXT,
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reviewed_at TEXT,
  reviewed_by TEXT REFERENCES users(id)
);
CREATE INDEX kyc_submissions_user ON kyc_submissions(user_id);
CREATE INDEX kyc_submissions_status ON kyc_submissions(status, submitted_at);
