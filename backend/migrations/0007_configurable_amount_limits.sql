-- Preserve transfer history and its references while expanding the exact-cent range.
PRAGMA defer_foreign_keys = ON;
CREATE TABLE transfers_expanded (
 id TEXT PRIMARY KEY, actor_id TEXT NOT NULL REFERENCES users(id),
 sender_id TEXT NOT NULL REFERENCES accounts(id), recipient_id TEXT NOT NULL REFERENCES accounts(id),
 amount_cents INTEGER NOT NULL CHECK(typeof(amount_cents)='integer' AND amount_cents > 0 AND amount_cents <= 9007199254740991),
 currency TEXT NOT NULL CHECK(currency='USD'), memo TEXT NOT NULL DEFAULT '',
 kind TEXT NOT NULL CHECK(kind IN ('transfer','funding')),
 idempotency_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(actor_id,idempotency_key), CHECK(sender_id <> recipient_id)
);
INSERT INTO transfers_expanded(id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint,created_at) SELECT id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint,created_at FROM transfers;
DROP TABLE transfers;
ALTER TABLE transfers_expanded RENAME TO transfers;
CREATE INDEX transfers_sender ON transfers(sender_id,created_at);
CREATE INDEX transfers_recipient ON transfers(recipient_id,created_at);
CREATE TRIGGER validate_transfer BEFORE INSERT ON transfers BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.sender_id AND status='active')
   OR NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.recipient_id AND status='active' AND (kind='customer' OR (
     id='system-funding' AND kind='system' AND NEW.kind='transfer' AND EXISTS(
       SELECT 1 FROM stock_trades st WHERE NEW.idempotency_key='stock-trade-deduct:' || st.id
         AND st.user_id=NEW.actor_id AND st.account_id=NEW.sender_id
         AND st.amount_cents=NEW.amount_cents AND st.status='open'
     )
   )))
   THEN RAISE(ABORT,'ACCOUNT_UNAVAILABLE') END;
 SELECT CASE WHEN NEW.kind='transfer' AND NOT EXISTS(
   SELECT 1 FROM accounts WHERE id=NEW.sender_id AND user_id=NEW.actor_id AND kind='customer')
   THEN RAISE(ABORT,'FORBIDDEN_SOURCE') END;
 SELECT CASE WHEN NEW.kind='funding' AND (NEW.sender_id <> 'system-funding' OR NOT EXISTS(
   SELECT 1 FROM users WHERE id=NEW.actor_id AND role='admin'))
   THEN RAISE(ABORT,'FORBIDDEN_FUNDING') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM accounts WHERE id=NEW.recipient_id AND kind='customer' AND balance_cents > 9007199254740991 - NEW.amount_cents)
   THEN RAISE(ABORT,'BALANCE_RANGE_EXCEEDED') END;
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
 FROM accounts WHERE id=NEW.recipient_id AND user_id IS NOT NULL;
 INSERT INTO audit_events(actor_id,action,target_id) VALUES(NEW.actor_id,NEW.kind,NEW.id);
END;
CREATE TRIGGER immutable_transfer_update BEFORE UPDATE ON transfers BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TRANSFER'); END;
CREATE TRIGGER immutable_transfer_delete BEFORE DELETE ON transfers BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TRANSFER'); END;

-- Abort if any actual references are broken before clearing deferred counters.
CREATE TABLE migration_fk_guard (violations INTEGER CHECK (violations = 0));
INSERT INTO migration_fk_guard SELECT COUNT(*) FROM pragma_foreign_key_check;
DROP TABLE migration_fk_guard;
PRAGMA defer_foreign_keys = OFF;
PRAGMA foreign_key_check;
