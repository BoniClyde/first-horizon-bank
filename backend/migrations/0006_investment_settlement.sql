DROP TRIGGER validate_transfer;
DROP TRIGGER post_transfer;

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

UPDATE notifications SET message='Funds received' WHERE type='credit' AND message='Simulated funds received';
UPDATE notifications SET message='Funds sent' WHERE type='debit' AND message='Simulated funds sent';
