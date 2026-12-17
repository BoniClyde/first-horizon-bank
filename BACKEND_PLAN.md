# School Banking Simulator: Backend Implementation Plan

## Objective and boundaries

Build a complete educational banking experience: create an account, sign in, receive fictional funds, transfer them to other users, see balances and transaction history, and receive alerts. All balances are simulation credits, never real money.

Display “School project — simulated funds — not a real bank” on registration, dashboard, receipts, and alerts. Use fictional bank branding for the application. Replace the existing external banking login action with this application's own authentication before enabling sign-in. Never ask for real bank credentials, real account/card numbers, government IDs, or payment deposits. No connection to payment networks or real financial institutions is required.

Default MVP decisions: one demo currency (USD displayed as simulated dollars), checking accounts, immediate internal transfers, no overdrafts, in-app alerts, and administrator-issued test funds. Savings accounts and email alerts follow after the core is reliable.

## Existing project and proposed architecture

The current project serves static HTML client pages from a Cloudflare Worker. It does not yet provide authentication, a database, or a banking dashboard. Its existing React Router server reads HTML files from disk, so it should not be treated as a completed banking backend.

Deploy a separate TypeScript backend Worker for `/api/*`; the existing client Worker forwards API requests through a private service binding while continuing to serve assets. Route API requests through the Worker before asset handling and use the asset binding for other requests. Keep authentication and APIs on the same origin as the client. Add a separate development database and Worker environment before working with shared demo data.

| Component | Purpose | Initial choice |
| --- | --- | --- |
| API Worker | Authentication, account access, transfers, admin operations | TypeScript with a small routing layer |
| D1 database | Users, sessions, accounts, ledger, alerts, audit trail | SQL migrations with foreign keys and constraints |
| Session cookies | Browser authentication | Random opaque tokens; only token hashes stored in database |
| Scheduled job | Retry alert delivery, expire tokens, reconcile balances | Worker scheduled handler |
| Email adapter | Optional verification, recovery, and transaction emails | Local/demo mail capture first; approved email provider later |
| Automated tests | Prove transfer safety and access controls | Unit tests plus integration tests against D1-compatible runtime |

Do not put balances or authoritative transaction state in browser storage or an eventually consistent cache. The database is authoritative. Queues and real-time sockets are optional upgrades, not MVP dependencies.

## User capabilities

### Registration and security

- Register with a name, email, and password; use fake profile details for demonstrations.
- Verify email before unrestricted use when real email delivery is enabled. For classroom demos, provide explicitly labeled seeded test accounts instead of pretending an email was delivered.
- Create one checking account with an internal UUID and a unique, clearly simulated identifier such as `DEMO-12345678`.
- Log in, log out, view active sessions, and revoke sessions.
- Implement password reset with expiring, single-use tokens and generic responses that do not reveal whether an email exists.
- Use a vetted password hashing implementation compatible with Workers, with salts and versioned parameters; never design custom cryptography.
- Use Secure, HttpOnly, SameSite cookies, session expiry and rotation, CSRF protection for mutations, server-side authorization, and login rate limits.
- Optional later: authenticator-app MFA and additional verification before sensitive actions.

### Accounts and balances

- Show account identifier, account status, current balance, and recent transactions.
- Start new accounts at zero; administrators issue demo funds through a recorded funding transaction.
- Store amounts as integer cents, never floating-point values; parse decimal input exactly and reject excess precision.
- Enforce a single currency in MVP, positive transfer amounts, configured limits, and no negative customer balances.
- Account states: active, frozen, closed. Freeze blocks outgoing transfers; receiving while frozen must follow an explicit documented rule (default: block both directions). Close only at zero balance with no pending work.

### Sending and receiving

- Find a recipient by exact demo account identifier; return only the minimum display name needed for confirmation and rate-limit lookup.
- Enter amount and optional reference; review recipient and amount before confirming.
- Send to another active user in this simulator; the recipient receives funds automatically when the transfer commits.
- Return a unique transfer reference, status, time, amount, and updated sender balance.
- Reject insufficient funds, self-transfers, invalid recipients, cross-currency transfers, and unauthorized source accounts.
- Support administrator demo deposits and withdrawals through the same ledger rules. No direct balance editing.
- Later: fictional external-bank recipients, pending settlement, failure scenarios, payment requests, scheduled transfers, and simulated bill payments. External transfers must be clearly labeled as simulations.

### History and alerts

- Paginated transaction history with incoming/outgoing filters, dates, status, references, and receipts.
- In-app debit and credit alerts for both participants, plus security and account-status alerts.
- Unread count, mark-as-read, and notification preferences; refresh alerts periodically while the dashboard is open.
- Optional real email delivery only to a user's verified address. Subject and body must identify the school simulator; never include passwords, tokens, or sensitive profile data.
- CSV statement export first; printable statements later. Escape spreadsheet formula prefixes in exported user-entered text.

## Money model and transfer correctness

Use an append-only double-entry ledger. Every posted movement has balanced debit and credit entries in one currency. Customer balances are derived from their ledger entries; a cached account balance may be maintained atomically for fast checks and reconciled against the ledger.

For this simulated bank, customer balances represent liabilities: an internal transfer debits the sender's liability and credits the recipient's liability. Demo funding debits a system funding/clearing account and credits the customer's liability account. The system account is not a spendable customer account.

Never overwrite or delete posted entries. Correct mistakes with a linked reversal transaction, created once and subject to sufficient funds and authorization rules. A completed transfer is reversed, not silently changed to failed.

### Atomic transfer sequence

1. Authenticate the caller and validate the request schema, amount, currency, recipient, and idempotency key.
2. Compute a canonical request fingerprint. Scope idempotency uniqueness to actor and operation. The same key with a different payload returns a conflict; the same key with the same payload returns the original result.
3. Commit the transfer record, balance changes, balanced ledger entries, audit event, and alert outbox records as one database transaction.
4. Enforce ownership, account status, sufficient funds, and limits inside the atomic database operation, not just in a prior JavaScript read.
5. Return success only after commit. A timeout followed by a retry must return the original committed transfer without moving funds twice.
6. Deliver alerts after commit. Delivery failures must not undo a completed transfer.

D1 `batch()` executes statements together in a transaction and rolls back on statement failure. A zero-row conditional update is not itself a SQL error: design SQL constraints/triggers or guarded writes so a rejected debit cannot be followed by a successful credit. Do not assume a pre-check followed by separate statements is safe. Prove this design with simultaneous-transfer tests before enabling the transfer endpoint. See [Cloudflare D1 batch documentation](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch).

For immediate transfers, either post the complete movement or leave balances unchanged. Pending states are reserved for future scheduled/external simulations and require an explicit reservation model. Keep failed-attempt/security logs separate from posted monetary entries.

## Database outline

| Table | Main fields and constraints |
| --- | --- |
| users | ID, normalized unique email, display name, password hash, role, verification status, timestamps |
| sessions | Hashed token, user ID, expiry, revocation time |
| auth_tokens | Hashed token, purpose, expiry, used time; verification/reset only |
| accounts | ID, owner, unique demo identifier, type, currency, status, integer cached balance |
| transfers | ID, sender/recipient or system account, integer amount, currency, status, unique reference, reversal link |
| ledger_entries | Transfer ID, account ID, debit/credit side, positive integer amount; immutable once posted |
| idempotency_requests | Actor, operation, unique key, request fingerprint, resulting transfer/result |
| notifications | Recipient, event ID, type, display payload, created/read timestamps |
| notification_outbox | Event/channel dedupe key, payload, status, attempts, next attempt time, delivery lease |
| notification_preferences | User, channel and event preferences |
| audit_events | Actor, action, target, outcome, request ID, timestamp; no secrets |

Use foreign keys, unique indexes, amount/status checks, and indexes for account history, unread notifications, and outbox processing. Save UTC timestamps and format them in the browser. Specify retention and reset procedures for classroom data. A demo reset must be an explicit development/admin action, not an ordinary API available to users.

## API outline

All routes below use the `/api` prefix. Validate every input, return consistent error codes and request IDs, and never trust user IDs or roles supplied by the browser.

| Method and route | Purpose |
| --- | --- |
| POST /auth/register | Register and create initial demo account |
| POST /auth/login, /auth/logout | Start/end session |
| GET /auth/me | Current user/session |
| POST /auth/verify-email | Consume verification token |
| POST /auth/forgot-password, /auth/reset-password | Recovery |
| GET /accounts | List caller's accounts |
| GET /accounts/:id | Owned account and balance |
| GET /recipients/lookup?account=... | Minimal exact-match recipient confirmation |
| POST /transfers | Execute transfer; require Idempotency-Key header |
| GET /transactions | Paginated history for caller |
| GET /transactions/:id | Authorized receipt/details |
| GET /statements?from=...&to=... | Export owned-account statement |
| GET /notifications | Paginated alerts and unread count |
| PATCH /notifications/:id | Mark owned notification as read |
| GET/PATCH /notification-preferences | User preferences |
| POST /admin/demo-funding | Issue recorded simulated credits |
| POST /admin/demo-withdrawals | Remove available simulated credits |
| POST /admin/accounts/:id/freeze | Freeze with recorded reason |
| POST /admin/accounts/:id/unfreeze | Unfreeze |
| POST /admin/transfers/:id/reverse | Authorized single reversal |
| GET /admin/audit-events | Restricted audit history |
| GET /health | Minimal service health without sensitive configuration |

Use 401 for missing authentication, 403 for denied operations, 404 where appropriate to avoid exposing another user's objects, 409 for idempotency/state conflicts, and 422 for business-rule rejection. Rate-limit authentication, recipient lookup, transfer submission, and recovery.

## Reliable alerts

Create durable notification/outbox records in the transfer transaction. A scheduled processor claims due events with a lease, sends them through a channel adapter, and records the result. Retry transient failures with backoff; move exhausted attempts to a visible failed state for administrator review.

Enforce a unique event/recipient/channel key for in-app alerts. For email, use a provider idempotency key where available and document that delivery may be at least once if the provider cannot deduplicate a retry after a timeout. Alert text should show simulated amount, direction, reference, and time. Never treat successful email delivery as proof a monetary transaction succeeded.

## Frontend integration required

The existing marketing pages are not the banking application. Add registration, login/recovery, dashboard, send-money review/result, receive/account-details, history/receipt, notifications, profile/security, and restricted administrator screens.

Remove the existing external bank login form action when integrating app authentication. Use fictional branding and persistent school-project labeling. Replace any existing dead-end contact or account-opening forms with explicit demo behavior or the relevant simulator flow.

The browser must obtain balances and transaction results from the API. Disable repeated submission for usability, but rely on server idempotency for correctness. Show loading, validation errors, expired sessions, rejected transfers, and retry-safe outcomes clearly. Refresh balances/history/alerts after a successful transfer.

## Implementation phases and acceptance gates

### Phase 1 — Foundation

Create API Worker entrypoint, API-first routing, development environment, D1 binding, migrations, validation/error helpers, and seed data. Keep current client assets working. Prepare two demo users and one restricted administrator; keep credentials out of the repository.

**Done when:** local API and assets work together, migrations apply to an empty database, and environments cannot accidentally share data.

### Phase 2 — Authentication and account creation

Implement registration, sessions, authorization, account creation, logout, and recovery adapter. Build login/registration/dashboard screens and the simulator branding/disclaimer.

**Done when:** registration persists, login/logout works, invalid sessions fail, and one user cannot access another user's private account information.

### Phase 3 — Ledger and funding

Implement ledger constraints, account balance calculation, recorded admin funding/withdrawals, audit trail, and reconciliation tooling.

**Done when:** funding 1,000.00 simulated dollars creates balanced entries, the dashboard shows the correct balance, and duplicate funding requests do not add funds twice.

### Phase 4 — Transfers and receipts

Implement atomic internal transfers, idempotency, history, receipt views, and guarded reversals. Add send/receive screens.

**Done when:** user A sends 125.50 to user B; A changes from 1,000.00 to 874.50 and B from 0.00 to 125.50. Both histories share one reference. Concurrent transfers cannot overspend, and retrying the request does not charge again.

### Phase 5 — Alerts and administration

Implement in-app alerts, outbox retries, preferences, admin freeze/unfreeze and audit views. Connect email only after verified sender/account configuration is supplied.

**Done when:** both users receive one in-app transaction alert; failed email attempts retry without repeating a transfer; ordinary users cannot call admin endpoints.

### Phase 6 — Deployment and demonstration

Run the full acceptance suite, apply reviewed migrations to the shared demo database, deploy the Worker, and smoke-test registration, login, transfer, history, and alerts with synthetic data. Provide a demo script and recovery/reset instructions. Take a database backup/export before risky migrations; a Worker rollback alone does not undo schema/data changes.

**Done when:** the complete two-user demonstration works on the hosted URL and there are no real banking integrations or misleading real-bank login flows.

## Required verification

- Successful registration, duplicate email handling, password verification, expired/revoked sessions, and single-use reset tokens.
- Object-level access controls for accounts, receipts, exports, and alerts; admin privilege checks.
- Exact amount parsing; zero/negative/overprecision/overflow rejection; invalid/frozen recipient and insufficient funds handling.
- Concurrent withdrawals/transfers from one account; no negative balances or partial credits.
- Same idempotency key/same request, same key/different request, and retries after response loss.
- Database failure during posting leaves no partial ledger movement or notifications.
- Every posted transaction balances; cached balances reconcile with ledger balances.
- Alert retries/deduplication, dead-letter visibility, and reversal replay prevention.
- CSRF, unsafe HTML rendering, SQL injection protections, enumeration limits, and sensitive-log checks.
- End-to-end two-user flow on the deployed Worker, including an actual page refresh to prove persistence.

## What is needed before implementation

1. Existing Cloudflare account access for Worker/D1 provisioning and separate development configuration.
2. Approval of the defaults above, or changes to currency, initial demo funding policy, and account types. These are product choices, not blockers to implementing the default MVP.
3. A fictional bank name and visual identity for the simulator; use a clearly labeled temporary school-project name until selected.
4. An email provider account and verified sender only if real email alerts/recovery are required. In-app alerts and demo mail capture can be completed first.
5. A small set of synthetic users and a teacher/admin role for demonstrations. No real identity documents are needed.

## Optional later features

Savings accounts, internal transfers between a user's own accounts, beneficiaries, scheduled payments, simulated salary deposits, bill payments, payment requests, MFA, PDF statements, spending summaries, fictional cards with freeze/unfreeze (no real card network), and loan/interest simulations.

Implement these after the ledger, authorization, and retry behavior pass their acceptance gates. The MVP is complete when account creation, simulated funding, sending/receiving, persistent history, receipts, and alerts work end to end.

