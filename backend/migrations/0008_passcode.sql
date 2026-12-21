-- Migration 0008: 4-digit passcode for login step 2
ALTER TABLE users ADD COLUMN passcode_hash TEXT;
