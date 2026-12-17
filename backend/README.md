# School banking backend

A separate Cloudflare Worker for the school banking simulator. All balances are fictional USD cents. No payment network, real bank login, card funding, or cash withdrawal is connected.

## Implemented

- Registration (name, email, password and explicit simulation acknowledgment).
- Login/logout, opaque hashed server sessions, secure HttpOnly cookies, expiry.
- One demo account per registered user.
- Admin-only recorded demo funding.
- Atomic internal transfers with idempotency, ownership and balance checks.
- Balanced immutable ledger entries, transaction history, debit/credit notifications.
- Read/unread notification state, request validation, origin checks and database-backed rate limits.
- Hourly expired-session/rate-limit cleanup.

Login, registration, dashboard, transfer, transaction history, notifications, and a minimal admin dashboard are implemented. Admins can search accounts, add fictional funds, and review funding history. Email verification, password recovery, MFA, email/SMS alerts, reversals, statements, and account freezing/closing screens are not implemented yet. Do not claim email delivery or email verification in the interface.

## Worker separation

The existing client Worker forwards only `/api` and `/api/*` to the private `school-bank-backend` Worker through a `BANK_API` service binding. The backend owns the D1 binding and has no public workers.dev URL. Cookies stay on the client origin. Client assets continue to be served by the client Worker.

Production origin: `https://first-horizon-bank.osullivanfergus4.workers.dev`.
Use a separate local D1 database for development; never use the remote migration flag for tests.

## Commands

Run from this directory:

```sh
npm ci
npm run typecheck
npm test
npm run db:local
npm run dev
```

For local browser integration, run the client Worker on port 8787 in a second terminal using `npm run dev:worker` from the repository root. The backend dev script uses port 8788 and allows the client origin `http://localhost:8787`. Both development processes must run for service-binding discovery.

`npm test` builds a temporary Worker bundle and uses an isolated, in-memory Miniflare D1 database. It creates only synthetic users. The intentionally injected posting failure produces one structured error log; this is part of the rollback test.

## Frontend contract

Use relative API paths, `credentials: "same-origin"`, and JSON request bodies. Registration and login set the session cookie and return `{ user, simulation: true }`. The cookie is never available to JavaScript. Query `GET /api/auth/me` to restore a session.

Registration:
```json
{
  "name": "Demo Student",
  "email": "student@example.test",
  "password": "a unique demo password of 12+ characters",
  "simulationAcknowledged": true
}
```

Login takes `email` and `password`. Passwords must be 12–128 characters. Registration creates a zero-balance account. There is no automatic grant of funds and no public endpoint to make a user an administrator.

Transfer:
```json
{
  "sourceAccountId": "account UUID returned by /api/accounts",
  "recipientAccount": "DEMO-...",
  "amount": "125.50",
  "memo": "School demonstration"
}
```

Send a unique `Idempotency-Key` header per confirmed transfer. Reuse it for retries of that same request, including after a timeout. Never generate a new key merely because the response was lost. Amounts are decimal strings; API balances and notification amounts are integer cents.

A successful transfer returns `transferId` and `status: "completed"`. Refresh accounts, history and notifications afterwards. Poll notifications while the app is open (for example every 15 seconds), and stop when logged out or the tab is hidden. In-app alerts are persisted; email is not configured.

## Endpoints

| Method | Path | Access |
| --- | --- | --- |
| GET | /api/health | Public through client gateway |
| POST | /api/auth/register | Public; simulation acknowledgment required |
| POST | /api/auth/login | Public |
| GET | /api/auth/me | Signed in |
| POST | /api/auth/logout | Signed in |
| GET | /api/accounts | Own accounts |
| GET | /api/recipients/lookup?account=DEMO-... | Signed in, rate limited |
| POST | /api/transfers | Own source account, idempotency key required |
| GET | /api/transactions?offset=0 | Own history, 50 per page |
| GET | /api/notifications | Own latest 50 alerts and total unread count |
| PATCH | /api/notifications/:id | Mark own alert read |
| GET | /api/admin/accounts?q=&offset=0 | Administrator; account search, 50 per page |
| GET | /api/admin/funding-history?offset=0 | Administrator; recorded grants, 50 per page |
| POST | /api/admin/demo-funding | Administrator, idempotency key required |

Errors use `{ error: { code, message, requestId } }`. Show text as text, not raw HTML. Do not log passwords, cookies, or complete requests.

## Provisioning an administrator

An account owner must deliberately promote a known classroom administrator using a reviewed database command. Registration never accepts a role. Do not make the first public registrant an administrator. Keep this step manual until a secured admin-management flow exists.

After promotion, the funding endpoint accepts `recipientAccount`, an exact decimal `amount`, optional `memo`, and an idempotency key. Every grant creates a ledger movement from the system funding account and a recipient alert. Do not edit account balances directly.

## Database behavior

The transfer insert runs validation and posting triggers in one SQL operation. It validates source ownership, active account status, amount and funds before creating ledger entries, updating balances and inserting both alerts. An error anywhere aborts the entire operation. A unique actor/idempotency-key constraint prevents duplicate postings, including concurrent requests.

Money fields are integers. There is no overdraft for customer accounts. Demo credits are balanced against a system funding account. Posted transfers and ledger entries cannot be edited or deleted. Reversals need a separate future implementation.

## Deployment

Apply migrations to the intended D1 database, deploy the backend first, then deploy the client gateway. The root and backend configurations must refer to the same backend service name and Cloudflare account. Changing the client domain also requires updating the backend's allowed origin.

Never deploy a placeholder database ID. New environments require their own database and configuration. Take a database backup before future destructive migrations; Worker rollback does not roll back stored data.

## Browser flows

Open `/register` or `/login` for the customer flow. The dashboard links to transfers, history, and notifications. `/admin` is for manually provisioned administrators; customers are rejected by both the page and the API. Grants use the existing immutable ledger and never directly edit balances.

Transfer and funding requests retain their idempotency key and exact payload in per-user session storage until a definitive response. On network/server uncertainty, keep the same tab open (refresh is safe) and retry the pending action. Closing the tab clears session storage; check history before starting another action.

## Browser verification

Run the backend test bundle and client build first: `npm run test:backend` and `npm run build:worker` from the root. Then run `node scripts/test-browser.mjs` with `PLAYWRIGHT_MODULE` pointing to an installed playwright-core `index.mjs` and an installed matching Chromium. This starts an isolated local API and static server on port 8799. It registers synthetic users, tests admin denial, funds an account, transfers, verifies balances and notifications, logs out/in, checks memo escaping, and simulates lost successful funding/transfer responses followed by refresh and retry. Screenshots go to ignored `test-results/`.

The deployed frontend uses the Worker static build. The React Router development server alone does not provide the API service binding; use the two Worker processes described above for manual local testing.

## Persistent local demo

From the repository root, run `npm run demo`. Open http://localhost:8799/login or http://localhost:8799/admin. The first run provisions Alice, Bob, and a designated local administrator; Alice receives $1,000 fictional funds through the funding API. Credentials are generated into `.demo-accounts.json` (Git-ignored). Data persists in `.wrangler/local-demo`. Restarting reuses the accounts and does not duplicate the initial funding. This setup never modifies the remote database.
