-- Give customers registered under the old KYC gate a zero-balance account.
-- Existing accounts and balances are left untouched.
INSERT INTO accounts(id,user_id,number,routing_number,card_expiry,kind)
SELECT 'kyc-backfill-' || u.id, u.id,
       'FHB' || printf('%07d',
         (SELECT COALESCE(MAX(CAST(substr(number,4) AS INTEGER)),0)
          FROM accounts WHERE number GLOB 'FHB[0-9]*')
         + ROW_NUMBER() OVER (ORDER BY u.id)),
       '041200100',
       strftime('%m','now','+3 years') || '/' || substr(strftime('%Y','now','+3 years'),3),
       'customer'
FROM users u
WHERE u.role='customer'
  AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.user_id=u.id AND a.kind='customer');

INSERT INTO audit_events(actor_id,action,target_id)
SELECT NULL,'kyc_account_backfilled',a.user_id
FROM accounts a
WHERE a.id='kyc-backfill-' || a.user_id
  AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.action='kyc_account_backfilled' AND e.target_id=a.user_id);
