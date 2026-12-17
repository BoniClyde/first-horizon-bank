PRAGMA foreign_keys = ON;
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','admin')),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE accounts (
 id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id),
 number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('customer','system')),
 currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','frozen','closed')),
 balance_cents INTEGER NOT NULL DEFAULT 0 CHECK(typeof(balance_cents)='integer'),
 CHECK(kind='system' OR balance_cents >= 0),
 CHECK((kind='customer' AND user_id IS NOT NULL) OR (kind='system' AND user_id IS NULL))
);
INSERT INTO accounts(id,number,kind) VALUES ('system-funding','SYSTEM-FUNDING','system');
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE transfers (
 id TEXT PRIMARY KEY, actor_id TEXT NOT NULL REFERENCES users(id),
 sender_id TEXT NOT NULL REFERENCES accounts(id), recipient_id TEXT NOT NULL REFERENCES accounts(id),
 amount_cents INTEGER NOT NULL CHECK(typeof(amount_cents)='integer' AND amount_cents > 0 AND amount_cents <= 10000000),
 currency TEXT NOT NULL CHECK(currency='USD'), memo TEXT NOT NULL DEFAULT '',
 kind TEXT NOT NULL CHECK(kind IN ('transfer','funding')),
 idempotency_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(actor_id,idempotency_key), CHECK(sender_id <> recipient_id)
);
CREATE INDEX transfers_sender ON transfers(sender_id,created_at);
CREATE INDEX transfers_recipient ON transfers(recipient_id,created_at);
CREATE TABLE ledger_entries (
 id INTEGER PRIMARY KEY, transfer_id TEXT NOT NULL REFERENCES transfers(id),
 account_id TEXT NOT NULL REFERENCES accounts(id), side TEXT NOT NULL CHECK(side IN ('debit','credit')),
 amount_cents INTEGER NOT NULL CHECK(typeof(amount_cents)='integer' AND amount_cents > 0),
 UNIQUE(transfer_id,side)
);
CREATE TABLE notifications (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 transfer_id TEXT REFERENCES transfers(id), type TEXT NOT NULL, message TEXT NOT NULL,
 read_at TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(user_id,transfer_id,type)
);
CREATE INDEX notifications_user ON notifications(user_id,created_at);
CREATE TABLE audit_events (
 id INTEGER PRIMARY KEY, actor_id TEXT REFERENCES users(id), action TEXT NOT NULL,
 target_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TRIGGER validate_transfer BEFORE INSERT ON transfers BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.sender_id AND status='active')
   OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.recipient_id AND status='active' AND kind='customer')
   THEN RAISE(ABORT,'ACCOUNT_UNAVAILABLE') END;
 SELECT CASE WHEN NEW.kind='transfer' AND NOT EXISTS(
   SELECT 1 FROM accounts WHERE id=NEW.sender_id AND user_id=NEW.actor_id AND kind='customer')
   THEN RAISE(ABORT,'FORBIDDEN_SOURCE') END;
 SELECT CASE WHEN NEW.kind='funding' AND (NEW.sender_id <> 'system-funding' OR NOT EXISTS(
   SELECT 1 FROM users WHERE id=NEW.actor_id AND role='admin'))
   THEN RAISE(ABORT,'FORBIDDEN_FUNDING') END;
 SELECT CASE WHEN NEW.kind='transfer' AND (SELECT balance_cents FROM accounts WHERE id=NEW.sender_id) < NEW.amount_cents
   THEN RAISE(ABORT,'INSUFFICIENT_FUNDS') END;
END;
CREATE TRIGGER post_transfer AFTER INSERT ON transfers BEGIN
 INSERT INTO ledger_entries(transfer_id,account_id,side,amount_cents) VALUES(NEW.id,NEW.sender_id,'debit',NEW.amount_cents);
 INSERT INTO ledger_entries(transfer_id,account_id,side,amount_cents) VALUES(NEW.id,NEW.recipient_id,'credit',NEW.amount_cents);
 UPDATE accounts SET balance_cents=balance_cents-NEW.amount_cents WHERE id=NEW.sender_id;
 UPDATE accounts SET balance_cents=balance_cents+NEW.amount_cents WHERE id=NEW.recipient_id;
 INSERT INTO notifications(id,user_id,transfer_id,type,message)
 SELECT NEW.id || '-debit', user_id, NEW.id, 'debit', 'Funds sent'
 FROM accounts WHERE id=NEW.sender_id AND user_id IS NOT NULL;
 INSERT INTO notifications(id,user_id,transfer_id,type,message)
 SELECT NEW.id || '-credit', user_id, NEW.id, 'credit', 'Funds received'
 FROM accounts WHERE id=NEW.recipient_id;
 INSERT INTO audit_events(actor_id,action,target_id) VALUES(NEW.actor_id,NEW.kind,NEW.id);
END;
CREATE TRIGGER immutable_transfer_update BEFORE UPDATE ON transfers BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TRANSFER'); END;
CREATE TRIGGER immutable_transfer_delete BEFORE DELETE ON transfers BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TRANSFER'); END;
CREATE TRIGGER immutable_ledger_update BEFORE UPDATE ON ledger_entries BEGIN SELECT RAISE(ABORT,'IMMUTABLE_LEDGER'); END;
CREATE TRIGGER immutable_ledger_delete BEFORE DELETE ON ledger_entries BEGIN SELECT RAISE(ABORT,'IMMUTABLE_LEDGER'); END;

