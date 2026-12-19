-- Migration 0004: KYC fields on users
ALTER TABLE users ADD COLUMN kyc_status TEXT NOT NULL DEFAULT 'none' CHECK(kyc_status IN ('none','pending','approved','rejected'));
ALTER TABLE users ADD COLUMN kyc_submitted_at TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN date_of_birth TEXT;
-- last_4_ssn stored hashed — never store full SSN
ALTER TABLE users ADD COLUMN ssn_last4_hash TEXT;
