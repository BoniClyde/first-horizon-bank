import { amountCents, digest, hashPassword, token, verifyPassword } from './security';
function generateAccountNumber(): string {
  // 10-digit account number: FHB + 7 random digits
  const digits = Array.from(crypto.getRandomValues(new Uint8Array(7))).map(b => b % 10).join('');
  return 'FHB' + digits;
}
function generateCardExpiry(): string {
  // 3-5 years from now
  const d = new Date();
  d.setFullYear(d.getFullYear() + 3 + (crypto.getRandomValues(new Uint8Array(1))[0] % 3));
  return String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getFullYear()).slice(-2);
}
// First Horizon Bank ABA routing number (Ohio)
const ROUTING_NUMBER = '041200100';

interface Env { DB: D1Database; APP_ORIGIN: string; RESEND_API_KEY?: string; FROM_EMAIL?: string; COMPANY_ADDRESS?: string; TEST_EMAIL_OVERRIDE?: string }
interface User { id: string; email: string; name: string; role: string; user_id?: string | null; created_at?: string; kyc_status?: string }
type RecordValue = Record<string, unknown>;
const COOKIE = '__Host-school_session';
const SESSION_SECONDS = 60 * 60 * 8;
const now = () => Math.floor(Date.now() / 1000);

async function sendEmail(env: Env, to: string, subject: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  // Until a custom domain is verified on Resend, onboarding@resend.dev can only
  // deliver to the Resend account owner's email. Override the recipient in that case.
  const from = env.FROM_EMAIL || 'First Horizon Bank <onboarding@resend.dev>';
  const isTestSender = from.includes('onboarding@resend.dev');
  const effectiveTo = (isTestSender && env.TEST_EMAIL_OVERRIDE) ? env.TEST_EMAIL_OVERRIDE : to;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [effectiveTo],
        subject: isTestSender && effectiveTo !== to ? '[TO: ' + to + '] ' + subject : subject,
        html,
      }),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      console.error('[sendEmail] Resend error', res.status, err);
    }
  } catch (e) { console.error('[sendEmail] fetch failed', e); }
}
class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
function fail(status: number, code: string, message: string): never { throw new ApiError(status, code, message); }
function validateStockLimits(min: unknown, max: unknown) {
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min)
    fail(422, 'INVALID_STOCK_LIMITS', 'Stock minimum and maximum must be positive exact amounts, with maximum at least minimum.');
}
function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, {
    status, headers: {
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', ...headers,
    }
  });
}
function string(value: unknown, name: string, min: number, max: number) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max)
    return fail(422, 'INVALID_INPUT', name + ' is invalid.');
  return value.trim();
}
async function body(request: Request, maxBytes = 8192): Promise<RecordValue> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return fail(415, 'JSON_REQUIRED', 'Send JSON.');
  const reader = request.body?.getReader();
  if (!reader) return fail(400, 'INVALID_JSON', 'A JSON object is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (; ;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); return fail(413, 'BODY_TOO_LARGE', 'Request is too large.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return fail(400, 'INVALID_JSON', 'A JSON object is required.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(400, 'INVALID_JSON', 'A JSON object is required.');
  return value as RecordValue;
}
async function rate(env: Env, key: string, limit: number, seconds: number) {
  const timestamp = now();
  const window = Math.floor(timestamp / seconds);
  const row = await env.DB.prepare(
    'INSERT INTO rate_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count'
  ).bind(digest(key + ':' + window), (window + 1) * seconds).first<{ count: number }>();
  if (!row || row.count > limit) fail(429, 'RATE_LIMITED', 'Too many requests. Try again later.');
}
function sessionToken(request: Request) {
  return request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
}
async function userFor(request: Request, env: Env): Promise<User> {
  const value = sessionToken(request);
  if (!value || !/^[a-f0-9]{64}$/.test(value)) return fail(401, 'UNAUTHENTICATED', 'Please sign in.');
  const user = await env.DB.prepare(
    'SELECT u.id,u.email,u.name,u.role,u.user_id,u.created_at,u.kyc_status FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?'
  ).bind(digest(value), now()).first<User>();
  return user ?? fail(401, 'UNAUTHENTICATED', 'Please sign in.');
}
const cookie = (value: string, age = SESSION_SECONDS) =>
  COOKIE + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + age;
async function loginSession(env: Env, user: User) {
  const value = token();
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
    .bind(digest(value), user.id, now() + SESSION_SECONDS).run();
  return json({ user }, 200, { 'Set-Cookie': cookie(value) });
}
async function auth(request: Request, env: Env, path: string) {
  const input = await body(request);

  // Rate limit by IP first
  await rate(env, 'auth-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'), 30, 900);

  // Passcode login: 4-digit PIN submitted from the numpad UI
  const isPasscode = typeof input.passcode === 'string' && /^\d{4}$/.test(input.passcode);

  if (!isPasscode) {
    if (typeof input.password !== 'string' || input.password.length < 12 || input.password.length > 128)
      return fail(422, 'INVALID_INPUT', 'Use a password between 12 and 128 characters.');
  }

  if (path === '/api/auth/register') {
    const email = string(input.email, 'Email', 3, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(422, 'INVALID_INPUT', 'Email is invalid.');
    await rate(env, 'auth-email:' + email, 10, 900);
    const name = string(input.name, 'Name', 1, 80);

    let userId: string | null = null;
    if (input.userId !== undefined) {
      userId = string(input.userId, 'User ID', 3, 40);
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(userId)) fail(422, 'INVALID_INPUT', 'User ID may only contain letters, numbers, dots, hyphens, and underscores (3–40 characters).');
    }

    // Password strength
    const pw = input.password as string;
    if (!/[A-Z]/.test(pw)) fail(422, 'WEAK_PASSWORD', 'Password must contain at least one uppercase letter.');
    if (!/[0-9]/.test(pw)) fail(422, 'WEAK_PASSWORD', 'Password must contain at least one number.');
    if (!/[^a-zA-Z0-9]/.test(pw)) fail(422, 'WEAK_PASSWORD', 'Password must contain at least one special character.');
    const commonPasswords = ['Password1!', 'Password123!', 'Welcome1!', 'Qwerty123!', 'Admin1234!', 'Letmein1!', 'Monkey123!', 'Dragon123!'];
    if (commonPasswords.some(c => c.toLowerCase() === pw.toLowerCase())) fail(422, 'WEAK_PASSWORD', 'This password is too common. Choose a stronger one.');

    const user: User = { id: crypto.randomUUID(), email, name, role: 'customer', kyc_status: 'none' };
    const hash = await hashPassword(pw);
    const accountId = crypto.randomUUID();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users(id,email,name,password_hash,user_id,kyc_status) VALUES(?,?,?,?,?,?)')
          .bind(user.id, email, name, hash, userId, 'none'),
        // Create account immediately on registration — no KYC gate
        env.DB.prepare("INSERT INTO accounts(id,user_id,number,routing_number,card_expiry,kind) VALUES(?,?,?,?,?,'customer')")
          .bind(accountId, user.id, generateAccountNumber(), ROUTING_NUMBER, generateCardExpiry()),
        env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'registered',?)").bind(user.id, user.id),
      ]);
    } catch (error) {
      const msg = String(error);
      if (msg.includes('users.email')) fail(409, 'REGISTRATION_UNAVAILABLE', 'Unable to register with these details.');
      if (msg.includes('users_user_id') || msg.includes('UNIQUE constraint failed: users.user_id')) fail(409, 'USER_ID_TAKEN', 'That User ID is already taken.');
      throw error;
    }
    return loginSession(env, user);
  }

  // Login: support both userId and email
  const hasUserId = typeof input.userId === 'string' && input.userId.trim().length > 0;
  const hasEmail = typeof input.email === 'string' && input.email.trim().length > 0;

  if (!hasUserId && !hasEmail) fail(422, 'INVALID_INPUT', 'Provide a User ID or email address.');

  // Timing-safe dummy hash
  const dummy = 'scrypt-v1$00000000000000000000000000000000$' + '00'.repeat(64);

  let row: (User & { password_hash: string; passcode_hash?: string | null }) | null = null;

  if (hasUserId) {
    const userId = string(input.userId, 'User ID', 1, 40);
    await rate(env, 'auth-uid:' + userId, 10, 900);
    row = await env.DB.prepare('SELECT id,email,name,role,user_id,created_at,password_hash,passcode_hash,kyc_status FROM users WHERE user_id=?').bind(userId)
      .first<User & { password_hash: string; passcode_hash?: string | null }>();
  } else {
    const email = string(input.email, 'Email', 3, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(422, 'INVALID_INPUT', 'Email is invalid.');
    await rate(env, 'auth-email:' + email, 10, 900);
    row = await env.DB.prepare('SELECT id,email,name,role,user_id,created_at,password_hash,passcode_hash,kyc_status FROM users WHERE email=?').bind(email)
      .first<User & { password_hash: string; passcode_hash?: string | null }>();
  }

  // If user has no passcode yet, signal the client to set one after password auth
  if (isPasscode) {
    // Passcode login path
    if (!row || !row.passcode_hash) fail(401, 'NO_PASSCODE', 'No passcode set. Please sign in with your password first.');
    const valid = await verifyPassword(input.passcode as string, row!.passcode_hash!);
    if (!row || !valid) fail(401, 'INVALID_CREDENTIALS', 'Incorrect passcode.');
    const { password_hash: _p, passcode_hash: _pc, ...user } = row!;
    return loginSession(env, user);
  }

  // Password login path
  const valid = await verifyPassword(input.password as string, row?.password_hash || dummy);
  if (!row || !valid) fail(401, 'INVALID_CREDENTIALS', hasUserId ? 'User ID or password is incorrect.' : 'Email or password is incorrect.');
  const { password_hash: _, passcode_hash: _pc, ...user } = row!;

  // If user has no passcode, include a flag so the client prompts them to create one
  const needsPasscode = !row!.passcode_hash;
  if (needsPasscode) {
    // Issue a short-lived session so they can call /api/auth/set-passcode immediately
    const value = token();
    await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
      .bind(digest(value), user.id, now() + SESSION_SECONDS).run();
    return json({ user, needsPasscode: true }, 200, { 'Set-Cookie': cookie(value) });
  }

  return loginSession(env, user);
}
async function transfer(request: Request, env: Env, user: User, funding: boolean) {
  if (funding && user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
  const input = await body(request);
  const key = string(request.headers.get('Idempotency-Key'), 'Idempotency-Key', 8, 128);
  const cents = amountCents(input.amount, funding ? Number.MAX_SAFE_INTEGER : 10000000);
  if (cents === null) return fail(422, 'INVALID_AMOUNT', funding ? 'Enter a positive amount within the supported currency range, with at most two decimal places.' : 'Enter an exact positive amount up to 100000.00.');
  const recipientNumber = string(input.recipientAccount, 'Recipient account', 6, 40).toUpperCase();
  const source = funding ? 'system-funding' : string(input.sourceAccountId, 'Source account', 1, 64);
  const memo = input.memo === undefined ? '' : string(input.memo, 'Memo', 0, 140);
  const fingerprint = digest(JSON.stringify([funding, source, recipientNumber, cents, memo]));
  const previous = await env.DB.prepare('SELECT id,fingerprint FROM transfers WHERE actor_id=? AND idempotency_key=?')
    .bind(user.id, key).first<{ id: string; fingerprint: string }>();
  if (previous) {
    if (previous.fingerprint !== fingerprint) fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was used for different details.');
    return json({ transferId: previous.id, status: 'completed', replayed: true });
  }
  await rate(env, 'transfer:' + user.id, 30, 60);
  const recipient = await env.DB.prepare("SELECT id FROM accounts WHERE number=? AND kind='customer'")
    .bind(recipientNumber).first<{ id: string }>();
  if (!recipient) fail(422, 'RECIPIENT_UNAVAILABLE', 'Recipient account is unavailable.');
  if (source === recipient!.id) fail(422, 'SELF_TRANSFER', 'Choose a different account.');
  // Enforce daily transfer limit (non-funding transfers only)
  if (!funding) {
    const today = new Date().toISOString().slice(0, 10);
    const dailyRow = await env.DB.prepare('SELECT total_cents FROM daily_transfer_totals WHERE account_id=? AND date=?').bind(source, today).first<{ total_cents: number }>();
    const dailyTotal = (dailyRow?.total_cents || 0) + cents!;
    const limitRow = await env.DB.prepare('SELECT daily_limit_cents FROM accounts WHERE id=?').bind(source).first<{ daily_limit_cents: number }>();
    const limit = limitRow?.daily_limit_cents || 1000000;
    if (dailyTotal > limit) fail(422, 'DAILY_LIMIT_EXCEEDED', `Daily transfer limit of ${(limit / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} exceeded.`);
  }
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare(
      'INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)'
    ).bind(id, user.id, source, recipient!.id, cents, 'USD', memo, funding ? 'funding' : 'transfer', key, fingerprint).run();
  } catch (error) {
    const existing = await env.DB.prepare('SELECT id,fingerprint FROM transfers WHERE actor_id=? AND idempotency_key=?')
      .bind(user.id, key).first<{ id: string; fingerprint: string }>();
    if (existing) {
      if (existing.fingerprint !== fingerprint) fail(409, 'IDEMPOTENCY_CONFLICT', 'This request key was used for different details.');
      return json({ transferId: existing.id, status: 'completed', replayed: true });
    }
    const message = String(error);
    if (message.includes('BALANCE_RANGE_EXCEEDED')) fail(422, 'BALANCE_RANGE_EXCEEDED', 'This credit would exceed the supported account balance range.');
    if (message.includes('INSUFFICIENT_FUNDS')) fail(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds.');
    if (message.includes('FORBIDDEN_')) fail(403, 'FORBIDDEN', 'This source account is unavailable.');
    if (message.includes('ACCOUNT_UNAVAILABLE')) fail(422, 'ACCOUNT_UNAVAILABLE', 'An account is unavailable or frozen.');
    throw error;
  }
  // Update daily total (best-effort, non-blocking)
  if (!funding) {
    const today = new Date().toISOString().slice(0, 10);
    try {
      await env.DB.prepare('INSERT INTO daily_transfer_totals(id,account_id,date,total_cents) VALUES(?,?,?,?) ON CONFLICT(account_id,date) DO UPDATE SET total_cents=total_cents+?')
        .bind(crypto.randomUUID(), source, today, cents, cents).run();
    } catch { /* non-critical */ }
  }
  // Log email notification (best-effort)
  try {
    const senderAcct = await env.DB.prepare('SELECT u.name,u.email,a.number FROM accounts a JOIN users u ON u.id=a.user_id WHERE a.id=?').bind(source).first<{ name: string; email: string; number: string }>();
    const recipientAcct = await env.DB.prepare('SELECT u.name,u.email,a.number FROM accounts a JOIN users u ON u.id=a.user_id WHERE a.id=?').bind(recipient!.id).first<{ name: string; email: string; number: string }>();
    const fmtAmt = '$' + (cents! / 100).toFixed(2);
    const dt = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    const yr = new Date().getFullYear().toString();
    const addr = '100 East Broad Street, Athens, OH 45701';
    const origin = env.APP_ORIGIN || 'https://fhb-campus.osullivanfergus4.workers.dev';

    if (senderAcct && !funding) {
      const firstName = senderAcct.name.split(' ')[0];
      const last4 = senderAcct.number.slice(-4);
      const sentBody = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f5f6;font-family:sans-serif">
<div style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="background:#0e4d90;padding:20px 32px;border-radius:4px 4px 0 0">
<img src="${origin}/assets/img/fhb-logo.png" alt="First Horizon Bank" style="height:48px;width:auto;filter:brightness(0) invert(1)">
</div>
<div style="background:#fff;padding:32px;border-radius:0 0 4px 4px">
<h2 style="font-size:22px;font-weight:700;color:#14181d;margin:0 0 8px">Transfer completed</h2>
<p style="font-size:14px;color:#4b5563;margin:0 0 24px">Hi ${firstName}, your transfer went through.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:24px">
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280;width:40%">Amount sent</td><td style="padding:10px 0;color:#c62828;font-weight:700">-${fmtAmt}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">To</td><td style="padding:10px 0;color:#14181d;font-weight:700">${recipientAcct?.name || 'Recipient'}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">From account</td><td style="padding:10px 0;color:#14181d;font-weight:700">Checking (••${last4})</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">Date and time</td><td style="padding:10px 0;color:#14181d;font-weight:700">${dt}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">Reference</td><td style="padding:10px 0;color:#14181d;font-weight:700;font-family:monospace;font-size:12px">${id}</td></tr>
</table>
<a href="${origin}/dashboard/transactions" style="display:inline-block;background:#0e4d90;color:#fff;text-decoration:none;padding:12px 28px;border-radius:6px;font-weight:700;font-size:14px">View transaction</a>
<div style="margin-top:24px;background:#f8fafc;border-left:3px solid #0e4d90;padding:12px 16px;font-size:12px;color:#6b7280">First Horizon Bank will never ask for your password or full card number by email, text or phone.</div>
</div>
<p style="font-size:11px;color:#9ca3af;text-align:center;margin-top:16px">© ${yr} First Horizon Bank · ${addr}<br>School project. Simulated funds, not a real bank.</p>
</div></body></html>`;
      await env.DB.prepare('INSERT INTO email_notifications(id,user_id,subject,body,type,transfer_id) VALUES(?,?,?,?,?,?)')
        .bind(crypto.randomUUID(), user.id, `You sent ${fmtAmt} to ${recipientAcct?.name || 'recipient'}`, sentBody, 'transfer_sent', id).run();
      await sendEmail(env, senderAcct.email, `You sent ${fmtAmt} to ${recipientAcct?.name || 'recipient'}`, sentBody);
    }
    if (recipientAcct) {
      const recipUser = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(recipientAcct.email).first<{ id: string }>();
      const recipUserId = recipUser?.id || user.id;
      const firstName = recipientAcct.name.split(' ')[0];
      const last4 = recipientAcct.number.slice(-4);
      const receivedBody = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f5f6;font-family:sans-serif">
<div style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="background:#0e4d90;padding:20px 32px;border-radius:4px 4px 0 0">
<img src="${origin}/assets/img/fhb-logo.png" alt="First Horizon Bank" style="height:48px;width:auto;filter:brightness(0) invert(1)">
</div>
<div style="background:#fff;padding:32px;border-radius:0 0 4px 4px">
<h2 style="font-size:22px;font-weight:700;color:#14181d;margin:0 0 8px">Funds received</h2>
<p style="font-size:14px;color:#4b5563;margin:0 0 24px">Hi ${firstName}, you have received funds in your account.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:24px">
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280;width:40%">Amount received</td><td style="padding:10px 0;color:#15803d;font-weight:700">+${fmtAmt}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">From</td><td style="padding:10px 0;color:#14181d;font-weight:700">${senderAcct?.name || 'Sender'}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">To account</td><td style="padding:10px 0;color:#14181d;font-weight:700">Checking (••${last4})</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">Date and time</td><td style="padding:10px 0;color:#14181d;font-weight:700">${dt}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">Reference</td><td style="padding:10px 0;color:#14181d;font-weight:700;font-family:monospace;font-size:12px">${id}</td></tr>
</table>
<a href="${origin}/dashboard/transactions" style="display:inline-block;background:#0e4d90;color:#fff;text-decoration:none;padding:12px 28px;border-radius:6px;font-weight:700;font-size:14px">View transaction</a>
<div style="margin-top:24px;background:#f8fafc;border-left:3px solid #0e4d90;padding:12px 16px;font-size:12px;color:#6b7280">First Horizon Bank will never ask for your password or full card number by email, text or phone.</div>
</div>
<p style="font-size:11px;color:#9ca3af;text-align:center;margin-top:16px">© ${yr} First Horizon Bank · ${addr}<br>School project. Simulated funds, not a real bank.</p>
</div></body></html>`;
      await env.DB.prepare('INSERT INTO email_notifications(id,user_id,subject,body,type,transfer_id) VALUES(?,?,?,?,?,?)')
        .bind(crypto.randomUUID(), recipUserId, `You received ${fmtAmt} from ${senderAcct?.name || 'sender'}`, receivedBody, 'transfer_received', id).run();
      await sendEmail(env, recipientAcct.email, `You received ${fmtAmt} from ${senderAcct?.name || 'sender'}`, receivedBody);
    }
  } catch { /* non-critical */ }
  return json({ transferId: id, status: 'completed' }, 201);
}
async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (method === 'GET' && path === '/api/health') return json({ ok: true, service: 'school-bank-backend' });
  if (!['GET', 'HEAD'].includes(method) && request.headers.get('Origin') !== env.APP_ORIGIN) {
    // Also allow localhost origins in dev (Vite proxy on any port)
    const origin = request.headers.get('Origin') || '';
    const isLocalhost = /^https?:\/\/localhost(:\d+)?$/.test(origin);
    if (!isLocalhost) fail(403, 'ORIGIN_REJECTED', 'Request origin is not allowed.');
  }
  if (method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(path)) return auth(request, env, path);

  // Set passcode — requires an active session (issued during password login)
  if (method === 'POST' && path === '/api/auth/set-passcode') {
    const sessionUser = await userFor(request, env);
    const input = await body(request);
    const pin = typeof input.passcode === 'string' ? input.passcode : '';
    if (!/^\d{4}$/.test(pin)) fail(422, 'INVALID_INPUT', 'Passcode must be exactly 4 digits.');
    const hash = await hashPassword(pin);
    await env.DB.prepare('UPDATE users SET passcode_hash=? WHERE id=?').bind(hash, sessionUser.id).run();
    return json({ ok: true });
  }

  // Check if a user ID has a passcode set (public, used by login UI — returns no sensitive info)
  if (method === 'POST' && path === '/api/auth/passcode-status') {
    const input = await body(request);
    await rate(env, 'auth-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'), 30, 900);
    const hasUserId = typeof input.userId === 'string' && input.userId.trim().length > 0;
    if (!hasUserId) fail(422, 'INVALID_INPUT', 'Provide a User ID.');
    const userId = string(input.userId, 'User ID', 1, 40);
    const row = await env.DB.prepare('SELECT passcode_hash FROM users WHERE user_id=?').bind(userId).first<{ passcode_hash: string | null }>();
    // Always return a result — don't reveal whether the user exists
    return json({ hasPasscode: !!(row && row.passcode_hash) });
  }

  // Public stock routes (no auth required)
  if (method === 'GET' && path === '/api/stocks') {
    const rows = await env.DB.prepare('SELECT id,symbol,name,sector,current_price_cents,change_pct,profit_pct,duration_hours,min_amount_cents,max_amount_cents,featured FROM stocks WHERE status=1 ORDER BY featured DESC,symbol ASC').all();
    return json({ stocks: rows.results });
  }
  const stockDetail = path.match(/^\/api\/stocks\/([^/]+)$/);
  if (method === 'GET' && stockDetail) {
    const stock = await env.DB.prepare('SELECT id,symbol,name,sector,current_price_cents,change_pct,profit_pct,duration_hours,min_amount_cents,max_amount_cents,featured FROM stocks WHERE id=? AND status=1').bind(stockDetail[1]).first();
    if (!stock) fail(404, 'NOT_FOUND', 'Stock not found.');
    return json({ stock });
  }

  const user = await userFor(request, env);
  if (path.startsWith('/api/admin/') && user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');

  // ── KYC: submit documents ───────────────────────────────────────────────
  if (method === 'POST' && path === '/api/kyc/submit') {
    const input = await body(request, 20 * 1024 * 1024); // 20MB for 3 ID images
    if (user.kyc_status === 'approved') fail(409, 'ALREADY_APPROVED', 'Your identity has already been verified.');
    const idFront = string(input.idFront, 'ID front', 10, 5_000_000);
    const idBack = string(input.idBack, 'ID back', 10, 5_000_000);
    const selfie = string(input.selfie, 'Selfie', 10, 5_000_000);
    const idType = typeof input.idType === 'string' ? input.idType : 'government_id';
    if (!['government_id', 'passport', 'drivers_license'].includes(idType)) fail(422, 'INVALID_INPUT', 'Invalid ID type.');
    // Cancel any previous pending submission
    const subId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("UPDATE kyc_submissions SET status='rejected',rejection_reason='Superseded by new submission' WHERE user_id=? AND status='pending'").bind(user.id),
      env.DB.prepare('INSERT INTO kyc_submissions(id,user_id,id_front_b64,id_back_b64,selfie_b64,id_type) VALUES(?,?,?,?,?,?)').bind(subId, user.id, idFront, idBack, selfie, idType),
      env.DB.prepare("UPDATE users SET kyc_status='pending',kyc_submitted_at=? WHERE id=?").bind(new Date().toISOString(), user.id),
      env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'kyc_submitted',?)").bind(user.id, subId),
    ]);
    return json({ submissionId: subId, status: 'pending' });
  }

  // ── Admin: upload KYC on behalf of a user ──────────────────────────────────
  const adminKycUploadMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/kyc-upload$/);
  if (method === 'POST' && adminKycUploadMatch) {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const targetId = adminKycUploadMatch[1];
    const input = await body(request, 20 * 1024 * 1024);
    const target = await env.DB.prepare('SELECT id,kyc_status FROM users WHERE id=?').bind(targetId).first<{ id: string; kyc_status: string }>();
    if (!target) fail(404, 'NOT_FOUND', 'User not found.');
    const idFront = string(input.idFront, 'ID front', 10, 5_000_000);
    const idBack = string(input.idBack, 'ID back', 10, 5_000_000);
    const selfie = string(input.selfie, 'Selfie', 10, 5_000_000);
    const idType = typeof input.idType === 'string' ? input.idType : 'government_id';
    if (!['government_id', 'passport', 'drivers_license'].includes(idType)) fail(422, 'INVALID_INPUT', 'Invalid ID type.');
    // Cancel any previous pending submission
    const subId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("UPDATE kyc_submissions SET status='rejected',rejection_reason='Superseded by admin upload' WHERE user_id=? AND status='pending'").bind(targetId),
      env.DB.prepare('INSERT INTO kyc_submissions(id,user_id,id_front_b64,id_back_b64,selfie_b64,id_type) VALUES(?,?,?,?,?,?)').bind(subId, targetId, idFront, idBack, selfie, idType),
      env.DB.prepare("UPDATE users SET kyc_status='pending',kyc_submitted_at=? WHERE id=?").bind(new Date().toISOString(), targetId),
      env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'admin_kyc_uploaded',?)").bind(user.id, subId),
    ]);
    return json({ submissionId: subId, status: 'pending' });
  }

  // ── KYC: check status ───────────────────────────────────────────────────
  if (method === 'GET' && path === '/api/kyc/status') {
    const row = await env.DB.prepare("SELECT status,rejection_reason,submitted_at,reviewed_at FROM kyc_submissions WHERE user_id=? ORDER BY submitted_at DESC LIMIT 1").bind(user.id).first<{ status: string; rejection_reason: string | null; submitted_at: string; reviewed_at: string | null }>();
    return json({ kyc_status: user.kyc_status, latest: row || null });
  }

  // ── Admin: list KYC submissions ─────────────────────────────────────────
  if (method === 'GET' && path === '/api/admin/kyc') {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const status = new URL(request.url).searchParams.get('status') || 'all';
    let rows;
    if (status === 'all') {
      rows = await env.DB.prepare(
        "SELECT k.id,k.user_id,k.id_type,k.status,k.rejection_reason,k.submitted_at,k.reviewed_at,u.name,u.email,u.user_id as user_uid FROM kyc_submissions k JOIN users u ON u.id=k.user_id ORDER BY k.submitted_at DESC LIMIT 100"
      ).all();
    } else {
      rows = await env.DB.prepare(
        "SELECT k.id,k.user_id,k.id_type,k.status,k.rejection_reason,k.submitted_at,k.reviewed_at,u.name,u.email,u.user_id as user_uid FROM kyc_submissions k JOIN users u ON u.id=k.user_id WHERE k.status=? ORDER BY k.submitted_at DESC LIMIT 100"
      ).bind(status).all();
    }
    return json({ submissions: rows.results });
  }

  // ── Admin: get KYC submission images ───────────────────────────────────
  const kycImgMatch = path.match(/^\/api\/admin\/kyc\/([^/]+)\/images$/);
  if (method === 'GET' && kycImgMatch) {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const row = await env.DB.prepare('SELECT id_front_b64,id_back_b64,selfie_b64,id_type FROM kyc_submissions WHERE id=?').bind(kycImgMatch[1]).first();
    if (!row) fail(404, 'NOT_FOUND', 'Submission not found.');
    return json(row);
  }

  // ── Admin: approve KYC ─────────────────────────────────────────────────
  const kycApproveMatch = path.match(/^\/api\/admin\/kyc\/([^/]+)\/approve$/);
  if (method === 'POST' && kycApproveMatch) {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const sub = await env.DB.prepare('SELECT id,user_id,status FROM kyc_submissions WHERE id=?').bind(kycApproveMatch[1]).first<{ id: string; user_id: string; status: string }>();
    if (!sub) fail(404, 'NOT_FOUND', 'Submission not found.');
    if (sub!.status === 'approved') fail(409, 'ALREADY_APPROVED', 'Already approved.');
    // Check if user already has an account
    const existing = await env.DB.prepare("SELECT id FROM accounts WHERE user_id=? AND kind='customer'").bind(sub!.user_id).first();
    const accountId = crypto.randomUUID();
    const accountNumber = generateAccountNumber();
    const now2 = new Date().toISOString();
    const batches: ReturnType<D1Database['prepare']>[] = [
      env.DB.prepare("UPDATE kyc_submissions SET status='approved',reviewed_at=?,reviewed_by=? WHERE id=?").bind(now2, user.id, sub!.id),
      env.DB.prepare("UPDATE users SET kyc_status='approved' WHERE id=?").bind(sub!.user_id),
      env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'kyc_approved',?)").bind(user.id, sub!.user_id),
    ];
    if (!existing) {
      batches.push(
        env.DB.prepare("INSERT INTO accounts(id,user_id,number,routing_number,card_expiry,kind) VALUES(?,?,?,?,?,'customer')").bind(accountId, sub!.user_id, accountNumber, ROUTING_NUMBER, generateCardExpiry())
      );
    }
    // Always fetch user and send approval email
    const targetUser = await env.DB.prepare('SELECT name,email FROM users WHERE id=?').bind(sub!.user_id).first<{ name: string; email: string }>();
    if (targetUser) {
      const firstName = targetUser.name.split(' ')[0];
      const yr = new Date().getFullYear().toString();
      const addr = env.COMPANY_ADDRESS || '100 East Broad Street, Athens, OH 45701';
      const origin = env.APP_ORIGIN || 'https://fhb-campus.osullivanfergus4.workers.dev';
      const displayAccountNumber = existing ? '(see your dashboard)' : accountNumber;
      const approvedHtml = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f5f6;font-family:sans-serif">
<div style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="background:#0e4d90;padding:20px 32px;border-radius:4px 4px 0 0">
<img src="${origin}/assets/img/fhb-logo.png" alt="First Horizon Bank" style="height:48px;width:auto;filter:brightness(0) invert(1)">
</div>
<div style="background:#fff;padding:32px;border-radius:0 0 4px 4px">
<div style="text-align:center;margin-bottom:20px"><span style="background:#f0fdf4;border-radius:50%;display:inline-block;padding:14px"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#15803d" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span></div>
<h2 style="font-size:22px;font-weight:700;color:#14181d;margin:0 0 8px;text-align:center">Identity verified!</h2>
<p style="font-size:14px;color:#4b5563;margin:0 0 24px;text-align:center">Hi ${firstName}, your identity has been verified and your account is ready.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:24px">
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280;width:40%">Account number</td><td style="padding:10px 0;color:#14181d;font-weight:700;font-family:monospace">${displayAccountNumber}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">Routing number</td><td style="padding:10px 0;color:#14181d;font-weight:700;font-family:monospace">${ROUTING_NUMBER}</td></tr>
<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:10px 0;color:#6b7280">Account type</td><td style="padding:10px 0;color:#14181d;font-weight:700">Checking</td></tr>
</table>
<div style="text-align:center"><a href="${origin}/login" style="display:inline-block;background:#0e4d90;color:#fff;text-decoration:none;padding:12px 28px;border-radius:6px;font-weight:700;font-size:14px">Sign in to your account</a></div>
<div style="margin-top:24px;background:#f8fafc;border-left:3px solid #0e4d90;padding:12px 16px;font-size:12px;color:#6b7280">First Horizon Bank will never ask for your password or full card number by email, text or phone.</div>
</div>
<p style="font-size:11px;color:#9ca3af;text-align:center;margin-top:16px">© ${yr} First Horizon Bank · ${addr}<br>School project. Simulated funds, not a real bank.</p>
</div></body></html>`;
      const subject = 'Your First Horizon Bank account is ready';
      batches.push(
        env.DB.prepare("INSERT INTO email_notifications(id,user_id,subject,body,type) VALUES(?,?,?,?,?)").bind(
          crypto.randomUUID(), sub!.user_id, subject, approvedHtml, 'kyc_approved'
        )
      );
      await env.DB.batch(batches);
      await sendEmail(env, targetUser.email, subject, approvedHtml);
      return json({ approved: true, accountNumber: existing ? null : accountNumber });
    }
    await env.DB.batch(batches);
    return json({ approved: true, accountNumber: existing ? null : accountNumber });
  }

  // ── Admin: reject KYC ─────────────────────────────────────────────────
  const kycRejectMatch = path.match(/^\/api\/admin\/kyc\/([^/]+)\/reject$/);
  if (method === 'POST' && kycRejectMatch) {
    const input = await body(request);
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const reason = string(input.reason, 'Reason', 1, 500);
    const sub = await env.DB.prepare('SELECT id,user_id FROM kyc_submissions WHERE id=?').bind(kycRejectMatch[1]).first<{ id: string; user_id: string }>();
    if (!sub) fail(404, 'NOT_FOUND', 'Submission not found.');
    const now2 = new Date().toISOString();
    const targetUser = await env.DB.prepare('SELECT name,email FROM users WHERE id=?').bind(sub!.user_id).first<{ name: string; email: string }>();
    const firstName = targetUser?.name.split(' ')[0] || 'Applicant';
    const yr = new Date().getFullYear().toString();
    const addr = env.COMPANY_ADDRESS || '100 East Broad Street, Athens, OH 45701';
    const origin = env.APP_ORIGIN || 'https://fhb-campus.osullivanfergus4.workers.dev';
    const rejectedHtml = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f5f6;font-family:sans-serif">
<div style="max-width:600px;margin:0 auto;padding:24px 16px">
<div style="background:#0e4d90;padding:20px 32px;border-radius:4px 4px 0 0">
<img src="${origin}/assets/img/fhb-logo.png" alt="First Horizon Bank" style="height:48px;width:auto;filter:brightness(0) invert(1)">
</div>
<div style="background:#fff;padding:32px;border-radius:0 0 4px 4px">
<div style="text-align:center;margin-bottom:20px"><span style="background:#fef2f2;border-radius:50%;display:inline-block;padding:14px"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#c62828" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span></div>
<h2 style="font-size:22px;font-weight:700;color:#14181d;margin:0 0 8px;text-align:center">Action required</h2>
<p style="font-size:14px;color:#4b5563;margin:0 0 20px;text-align:center">Hi ${firstName}, we were unable to verify your identity.</p>
<div style="background:#fef2f2;border-left:3px solid #c62828;padding:14px 16px;border-radius:0 4px 4px 0;margin-bottom:24px;font-size:14px;color:#14181d"><strong>Reason:</strong> ${reason}</div>
<p style="font-size:14px;color:#4b5563;margin:0 0 24px">Please sign in and resubmit your documents with clearer images. Make sure all details are visible and unobstructed.</p>
<div style="text-align:center"><a href="${origin}/dashboard/kyc" style="display:inline-block;background:#0e4d90;color:#fff;text-decoration:none;padding:12px 28px;border-radius:6px;font-weight:700;font-size:14px">Resubmit documents</a></div>
<div style="margin-top:24px;background:#f8fafc;border-left:3px solid #0e4d90;padding:12px 16px;font-size:12px;color:#6b7280">First Horizon Bank will never ask for your password or full card number by email, text or phone.</div>
</div>
<p style="font-size:11px;color:#9ca3af;text-align:center;margin-top:16px">© ${yr} First Horizon Bank · ${addr}<br>School project. Simulated funds, not a real bank.</p>
</div></body></html>`;
    const subject = 'Action required: Identity verification unsuccessful';
    await env.DB.batch([
      env.DB.prepare("UPDATE kyc_submissions SET status='rejected',rejection_reason=?,reviewed_at=?,reviewed_by=? WHERE id=?").bind(reason, now2, user.id, sub!.id),
      env.DB.prepare("UPDATE users SET kyc_status='rejected' WHERE id=?").bind(sub!.user_id),
      env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'kyc_rejected',?)").bind(user.id, sub!.user_id),
      env.DB.prepare("INSERT INTO email_notifications(id,user_id,subject,body,type) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(), sub!.user_id, subject, rejectedHtml, 'kyc_rejected'),
    ]);
    if (targetUser?.email) await sendEmail(env, targetUser.email, subject, rejectedHtml);
    return json({ rejected: true });
  }

  if (method === 'GET' && ['/api/admin/accounts', '/api/admin/funding-history'].includes(path)) {
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(422, 'INVALID_INPUT', 'Invalid pagination.');
    if (path === '/api/admin/accounts') {
      const query = string(url.searchParams.get('q') || '', 'Search', 0, 100).toLowerCase();
      const rows = await env.DB.prepare("SELECT a.id,a.number,a.balance_cents,a.status,u.id user_id_pk,u.name,u.email,u.role,u.user_id FROM accounts a JOIN users u ON u.id=a.user_id WHERE a.kind='customer' AND (?='' OR instr(lower(u.name),?)>0 OR instr(lower(u.email),?)>0 OR instr(lower(a.number),?)>0) ORDER BY u.name,a.id LIMIT 51 OFFSET ?")
        .bind(query, query, query, query, offset).all();
      return json({ accounts: rows.results.slice(0, 50), nextOffset: rows.results.length > 50 ? offset + 50 : null });
    }
    const rows = await env.DB.prepare("SELECT t.id,t.amount_cents,t.memo,t.created_at,a.number recipient_account,u.name recipient_name,actor.name administrator FROM transfers t JOIN accounts a ON a.id=t.recipient_id JOIN users u ON u.id=a.user_id JOIN users actor ON actor.id=t.actor_id WHERE t.kind='funding' ORDER BY t.created_at DESC,t.id DESC LIMIT 51 OFFSET ?").bind(offset).all();
    return json({ funding: rows.results.slice(0, 50), nextOffset: rows.results.length > 50 ? offset + 50 : null });
  }
  if (method === 'GET' && path === '/api/auth/me') return json({ user });
  if (method === 'POST' && path === '/api/auth/logout') {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(digest(sessionToken(request)!)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
  }
  if (method === 'GET' && path === '/api/accounts') {
    const result = await env.DB.prepare('SELECT id,number,routing_number,card_expiry,currency,status,balance_cents,daily_limit_cents FROM accounts WHERE user_id=?').bind(user.id).all();
    return json({ accounts: result.results });
  }
  // Freeze / unfreeze own account (or admin can freeze any customer account)
  const accountStatusMatch = path.match(/^\/api\/accounts\/([^/]+)\/status$/);
  if (method === 'PATCH' && accountStatusMatch) {
    const accountId = accountStatusMatch[1];
    const input = await body(request);
    const newStatus = string(input.status, 'status', 1, 10);
    if (!['active', 'frozen'].includes(newStatus)) fail(422, 'INVALID_INPUT', 'Status must be active or frozen.');
    // Owner can freeze/unfreeze their own account; admin can freeze any customer account
    const acct = await env.DB.prepare('SELECT id,user_id,status FROM accounts WHERE id=? AND kind=\'customer\'').bind(accountId).first<{ id: string; user_id: string; status: string }>();
    if (!acct) fail(404, 'NOT_FOUND', 'Account not found.');
    if (acct!.user_id !== user.id && user.role !== 'admin') fail(403, 'FORBIDDEN', 'You can only manage your own accounts.');
    await env.DB.prepare('UPDATE accounts SET status=? WHERE id=?').bind(newStatus, accountId).run();
    await env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,?,?)").bind(user.id, newStatus === 'frozen' ? 'account_frozen' : 'account_unfrozen', accountId).run();
    return json({ ok: true, status: newStatus });
  }
  if (method === 'GET' && path === '/api/recipients/lookup') {
    await rate(env, 'lookup:' + user.id, 20, 60);
    const number = string(url.searchParams.get('account'), 'Account', 6, 40).toUpperCase();
    const result = await env.DB.prepare("SELECT a.number,u.name FROM accounts a JOIN users u ON u.id=a.user_id WHERE a.number=? AND a.status='active'")
      .bind(number).first();
    if (!result) fail(404, 'NOT_FOUND', 'Account unavailable.');
    return json({ recipient: result });
  }
  if (method === 'POST' && path === '/api/transfers') return transfer(request, env, user, false);
  if (method === 'POST' && path === '/api/admin/demo-funding') return transfer(request, env, user, true);

  // ── Admin: create user ─────────────────────────────────────────────────────
  if (method === 'POST' && path === '/api/admin/users') {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const input = await body(request);
    const name = string(input.name, 'Name', 1, 80);
    const email = string(input.email, 'Email', 3, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(422, 'INVALID_INPUT', 'Email is invalid.');
    if (typeof input.password !== 'string' || input.password.length < 12 || input.password.length > 128)
      fail(422, 'INVALID_INPUT', 'Use a password between 12 and 128 characters.');
    let userId: string | null = null;
    if (input.userId) {
      userId = string(input.userId, 'User ID', 3, 40);
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(userId)) fail(422, 'INVALID_INPUT', 'User ID may only contain letters, numbers, dots, hyphens, and underscores.');
    }
    const role = input.role === 'admin' ? 'admin' : 'customer';
    const newUserId = crypto.randomUUID();
    const hash = await hashPassword(input.password as string);
    const accountId = crypto.randomUUID();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users(id,email,name,password_hash,role,user_id) VALUES(?,?,?,?,?,?)').bind(newUserId, email, name, hash, role, userId),
        env.DB.prepare("INSERT INTO accounts(id,user_id,number,routing_number,card_expiry,kind) VALUES(?,?,?,?,?,'customer')").bind(accountId, newUserId, generateAccountNumber(), ROUTING_NUMBER, generateCardExpiry()),
        env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'admin_created_user',?)").bind(user.id, newUserId),
      ]);
    } catch (error) {
      const msg = String(error);
      if (msg.includes('users.email')) fail(409, 'EMAIL_TAKEN', 'That email is already registered.');
      if (msg.includes('users_user_id')) fail(409, 'USER_ID_TAKEN', 'That User ID is already taken.');
      throw error;
    }
    return json({ ok: true, userId: newUserId }, 201);
  }

  // ── Admin: edit user ───────────────────────────────────────────────────────
  const editUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (method === 'PATCH' && editUserMatch) {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const targetId = editUserMatch[1];
    const input = await body(request);
    const existing = await env.DB.prepare('SELECT id,role FROM users WHERE id=?').bind(targetId).first<{ id: string; role: string }>();
    if (!existing) fail(404, 'NOT_FOUND', 'User not found.');
    const updates: string[] = [];
    const vals: unknown[] = [];
    if (input.name !== undefined) { updates.push('name=?'); vals.push(string(input.name, 'Name', 1, 80)); }
    if (input.email !== undefined) {
      const e = string(input.email, 'Email', 3, 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail(422, 'INVALID_INPUT', 'Email is invalid.');
      updates.push('email=?'); vals.push(e);
    }
    if (input.userId !== undefined) {
      const uid = input.userId === '' ? null : string(input.userId, 'User ID', 3, 40);
      if (uid && !/^[a-zA-Z0-9._-]{3,40}$/.test(uid)) fail(422, 'INVALID_INPUT', 'Invalid User ID format.');
      updates.push('user_id=?'); vals.push(uid);
    }
    if (input.role !== undefined) {
      if (!['customer', 'admin'].includes(input.role as string)) fail(422, 'INVALID_INPUT', 'Invalid role.');
      updates.push('role=?'); vals.push(input.role);
    }
    if (input.password !== undefined) {
      if (typeof input.password !== 'string' || input.password.length < 12) fail(422, 'INVALID_INPUT', 'Password must be at least 12 characters.');
      updates.push('password_hash=?'); vals.push(await hashPassword(input.password as string));
    }
    if (!updates.length) fail(422, 'INVALID_INPUT', 'Nothing to update.');
    vals.push(targetId);
    try {
      await env.DB.prepare('UPDATE users SET ' + updates.join(',') + '  WHERE id=?').bind(...vals).run();
    } catch (error) {
      const msg = String(error);
      if (msg.includes('users.email')) fail(409, 'EMAIL_TAKEN', 'That email is already registered.');
      if (msg.includes('users_user_id')) fail(409, 'USER_ID_TAKEN', 'That User ID is already taken.');
      throw error;
    }
    await env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'admin_edited_user',?)").bind(user.id, targetId).run();
    return json({ ok: true });
  }

  // ── Admin: block / unblock user (set role or disable sessions) ─────────────
  const blockUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/block$/);
  if (method === 'PATCH' && blockUserMatch) {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const targetId = blockUserMatch[1];
    const input = await body(request);
    const block = input.block === true;
    // Block: expire all sessions + freeze all accounts
    if (block) {
      await env.DB.batch([
        env.DB.prepare('UPDATE sessions SET expires_at=0 WHERE user_id=?').bind(targetId),
        env.DB.prepare("UPDATE accounts SET status='frozen' WHERE user_id=? AND kind='customer'").bind(targetId),
        env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'admin_blocked_user',?)").bind(user.id, targetId),
      ]);
    } else {
      await env.DB.batch([
        env.DB.prepare("UPDATE accounts SET status='active' WHERE user_id=? AND kind='customer'").bind(targetId),
        env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'admin_unblocked_user',?)").bind(user.id, targetId),
      ]);
    }
    return json({ ok: true, blocked: block });
  }

  // ── Admin: delete user ────────────────────────────────────────────────────
  const deleteUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (method === 'DELETE' && deleteUserMatch) {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const targetId = deleteUserMatch[1];
    if (targetId === user.id) fail(409, 'SELF_DELETE', 'You cannot delete your own account.');
    const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(targetId).first<{ id: string }>();
    if (!target) fail(404, 'NOT_FOUND', 'User not found.');
    // Log audit event first (while actor and target still exist)
    await env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'admin_deleted_user',?)").bind(user.id, targetId).run();
    // Nullify FKs that reference this user but can't be deleted (immutable rows)
    await env.DB.prepare('UPDATE transfers SET actor_id=NULL WHERE actor_id=?').bind(targetId).run();
    // Nullify reviewed_by on KYC submissions this admin may have reviewed
    await env.DB.prepare('UPDATE kyc_submissions SET reviewed_by=NULL WHERE reviewed_by=?').bind(targetId).run();
    // audit_events.actor_id is nullable — null it out for any other events this user created
    await env.DB.prepare('UPDATE audit_events SET actor_id=NULL WHERE actor_id=?').bind(targetId).run();
    // Cascade-delete all child rows, then the user
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(targetId),
      env.DB.prepare('DELETE FROM stock_trades WHERE user_id=?').bind(targetId),
      env.DB.prepare('DELETE FROM scheduled_transfers WHERE user_id=?').bind(targetId),
      env.DB.prepare('DELETE FROM beneficiaries WHERE user_id=?').bind(targetId),
      env.DB.prepare('DELETE FROM notifications WHERE user_id=?').bind(targetId),
      env.DB.prepare('DELETE FROM email_notifications WHERE user_id=?').bind(targetId),
      env.DB.prepare('DELETE FROM kyc_submissions WHERE user_id=?').bind(targetId),
      env.DB.prepare("DELETE FROM accounts WHERE user_id=? AND kind='customer'").bind(targetId),
      env.DB.prepare('DELETE FROM users WHERE id=?').bind(targetId),
    ]);
    return json({ ok: true });
  }

  // ── Admin: credit or debit user account ───────────────────────────────────
  if (method === 'POST' && path === '/api/admin/account-adjustment') {
    if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Administrator access is required.');
    const input = await body(request);
    const key = string(request.headers.get('Idempotency-Key') ?? (input.idempotencyKey as string ?? ''), 'Idempotency-Key', 8, 128);
    const direction = input.direction === 'debit' ? 'debit' : 'credit';
    const cents = amountCents(input.amount, direction === 'credit' ? Number.MAX_SAFE_INTEGER : 10000000);
    if (cents === null) fail(422, 'INVALID_AMOUNT', 'Enter a valid amount within the supported currency range.');
    const targetAccountId = string(input.accountId, 'Account', 1, 64);
    const memo = input.memo === undefined ? (direction === 'credit' ? 'Admin credit' : 'Admin debit') : string(input.memo, 'Memo', 0, 140);
    // For credit: system-funding → account. For debit: account → system-funding (using existing transfer infrastructure)
    const recipientNumber = direction === 'credit'
      ? (await env.DB.prepare('SELECT number FROM accounts WHERE id=?').bind(targetAccountId).first<{ number: string }>())?.number
      : 'SYSTEM-FUNDING';
    if (direction === 'credit' && !recipientNumber) fail(404, 'NOT_FOUND', 'Account not found.');
    if (direction === 'debit') {
      // Debit: use account number to target system-funding as recipient — reuse transfer route indirectly
      const acct = await env.DB.prepare('SELECT number,balance_cents FROM accounts WHERE id=? AND kind=\'customer\'').bind(targetAccountId).first<{ number: string; balance_cents: number }>();
      if (!acct) fail(404, 'NOT_FOUND', 'Account not found.');
      if (acct!.balance_cents < cents!) fail(422, 'INSUFFICIENT_FUNDS', 'Insufficient balance for this debit.');
      const id = crypto.randomUUID();
      const fp = digest(JSON.stringify(['admin-debit', targetAccountId, cents, memo]));
      const prev = await env.DB.prepare('SELECT id FROM transfers WHERE actor_id=? AND idempotency_key=?').bind(user.id, key).first<{ id: string }>();
      if (prev) return json({ transferId: prev.id, replayed: true });
      await env.DB.prepare('INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id, user.id, targetAccountId, 'system-funding', cents!, 'USD', memo, 'transfer', key, fp).run();
      return json({ transferId: id }, 201);
    } else {
      // Credit: use existing demo-funding path
      const acctRow = await env.DB.prepare('SELECT number FROM accounts WHERE id=?').bind(targetAccountId).first<{ number: string }>();
      if (!acctRow) fail(404, 'NOT_FOUND', 'Account not found.');
      return transfer(new Request(request.url, {
        method: 'POST',
        headers: new Headers({ ...Object.fromEntries(request.headers), 'Idempotency-Key': key, 'Content-Type': 'application/json' }),
        body: JSON.stringify({ recipientAccount: acctRow!.number, amount: input.amount, memo }),
      }), env, user, true);
    }
  }
  if (method === 'GET' && path === '/api/transactions') {
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(422, 'INVALID_INPUT', 'Invalid pagination.');
    const rows = await env.DB.prepare(
      "SELECT t.id,t.amount_cents,t.currency,t.memo,t.created_at,t.kind,s.number sender_account,r.number recipient_account,CASE WHEN s.user_id=? THEN 'debit' ELSE 'credit' END direction FROM transfers t JOIN accounts s ON s.id=t.sender_id JOIN accounts r ON r.id=t.recipient_id WHERE s.user_id=? OR r.user_id=? ORDER BY t.created_at DESC,t.id DESC LIMIT 51 OFFSET ?"
    ).bind(user.id, user.id, user.id, offset).all();
    return json({ transactions: rows.results.slice(0, 50), nextOffset: rows.results.length > 50 ? offset + 50 : null });
  }
  if (method === 'GET' && path === '/api/notifications') {
    const rows = await env.DB.prepare(
      'SELECT n.id,n.type,n.message,n.read_at,n.created_at,n.transfer_id,t.amount_cents,t.currency FROM notifications n LEFT JOIN transfers t ON t.id=n.transfer_id WHERE n.user_id=? ORDER BY n.created_at DESC,n.id DESC LIMIT 50'
    ).bind(user.id).all();
    const count = await env.DB.prepare('SELECT COUNT(*) count FROM notifications WHERE user_id=? AND read_at IS NULL').bind(user.id).first<{ count: number }>();
    return json({ notifications: rows.results, unreadCount: count?.count || 0 });
  }
  const notification = path.match(/^\/api\/notifications\/([^/]+)$/);
  if (method === 'PATCH' && notification) {
    const result = await env.DB.prepare("UPDATE notifications SET read_at=COALESCE(read_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=? AND user_id=?")
      .bind(notification[1], user.id).run();
    if (!result.meta.changes) fail(404, 'NOT_FOUND', 'Notification unavailable.');
    return json({ ok: true });
  }

  // ── Stock trade route (authenticated customer) ──────────────────────────
  const stockTrade = path.match(/^\/api\/stocks\/([^/]+)\/trade$/);
  if (method === 'POST' && stockTrade) {
    const stockId = stockTrade[1];
    const input = await body(request);
    const accountId = string(input.accountId, 'Account ID', 1, 64);
    const idempotencyKey = string(input.idempotencyKey, 'Idempotency key', 8, 128);
    const rawAmount = input.amount;
    const cents = amountCents(rawAmount, Number.MAX_SAFE_INTEGER);
    if (cents === null) fail(422, 'INVALID_AMOUNT', 'Enter a valid positive amount.');

    // Fetch stock
    const stock = await env.DB.prepare('SELECT id,symbol,min_amount_cents,max_amount_cents,status FROM stocks WHERE id=?').bind(stockId).first<{ id: string; symbol: string; min_amount_cents: number; max_amount_cents: number; status: number }>();
    if (!stock || stock.status !== 1) fail(404, 'NOT_FOUND', 'Stock not found or unavailable.');
    if (cents! < stock.min_amount_cents) fail(422, 'BELOW_MINIMUM', 'Amount is below the minimum investment for this stock.');
    if (cents! > stock.max_amount_cents) fail(422, 'ABOVE_MAXIMUM', 'Amount exceeds the maximum investment for this stock.');

    // Check account belongs to user
    const acct = await env.DB.prepare("SELECT id,balance_cents FROM accounts WHERE id=? AND user_id=? AND status='active'").bind(accountId, user.id).first<{ id: string; balance_cents: number }>();
    if (!acct) fail(422, 'ACCOUNT_UNAVAILABLE', 'Account unavailable.');

    // A retry must refer to the same investment, including after a lost response.
    const existing = await env.DB.prepare('SELECT id,status,stock_id,account_id,amount_cents FROM stock_trades WHERE user_id=? AND idempotency_key=?').bind(user.id, idempotencyKey).first<{ id: string; status: string; stock_id: string; account_id: string; amount_cents: number }>();
    if (existing) {
      if (existing.stock_id !== stockId || existing.account_id !== accountId || existing.amount_cents !== cents)
        fail(409, 'IDEMPOTENCY_CONFLICT', 'This request was already used for a different investment.');
      return json({ tradeId: existing.id, status: existing.status, replayed: true });
    }

    await rate(env, 'stock-trade:' + user.id, 10, 60);

    const tradeId = crypto.randomUUID();
    const transferId = crypto.randomUUID();
    const transferKey = 'stock-trade-deduct:' + tradeId;
    const fingerprint = digest(JSON.stringify([accountId, 'system-funding', cents, 'stock-trade:' + stockId]));

    try {
      await env.DB.batch([
        // The transfer trigger validates this trade before allowing internal settlement.
        env.DB.prepare('INSERT INTO stock_trades(id,user_id,stock_id,account_id,amount_cents,idempotency_key) VALUES(?,?,?,?,?,?)')
          .bind(tradeId, user.id, stockId, accountId, cents, idempotencyKey),
        env.DB.prepare('INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .bind(transferId, user.id, accountId, 'system-funding', cents, 'USD', 'Stock trade: ' + stock.symbol, 'transfer', transferKey, fingerprint),
      ]);
    } catch (error) {
      const msg = String(error);
      if (msg.includes('INSUFFICIENT_FUNDS')) fail(422, 'INSUFFICIENT_FUNDS', 'Insufficient funds.');
      if (msg.includes('UNIQUE') && msg.includes('stock_trades')) {
        const dup = await env.DB.prepare('SELECT id,status,stock_id,account_id,amount_cents FROM stock_trades WHERE user_id=? AND idempotency_key=?').bind(user.id, idempotencyKey).first<{ id: string; status: string; stock_id: string; account_id: string; amount_cents: number }>();
        if (dup) {
          if (dup.stock_id !== stockId || dup.account_id !== accountId || dup.amount_cents !== cents)
            fail(409, 'IDEMPOTENCY_CONFLICT', 'This request was already used for a different investment.');
          return json({ tradeId: dup.id, status: dup.status, replayed: true });
        }
      }
      throw error;
    }
    return json({ tradeId, status: 'open' }, 201);
  }

  // ── My stock trades ──────────────────────────────────────────────────────
  if (method === 'GET' && path === '/api/my/stock-trades') {
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(422, 'INVALID_INPUT', 'Invalid pagination.');
    const rows = await env.DB.prepare(
      'SELECT st.id,st.amount_cents,st.profit_cents,st.status,st.created_at,st.closed_at,s.symbol,s.name,s.sector,s.profit_pct,s.duration_hours FROM stock_trades st JOIN stocks s ON s.id=st.stock_id WHERE st.user_id=? ORDER BY st.created_at DESC LIMIT 51 OFFSET ?'
    ).bind(user.id, offset).all();
    return json({ trades: rows.results.slice(0, 50), nextOffset: rows.results.length > 50 ? offset + 50 : null });
  }

  // ── Admin stocks ─────────────────────────────────────────────────────────
  if (method === 'GET' && path === '/api/admin/stocks') {
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(422, 'INVALID_INPUT', 'Invalid pagination.');
    const rows = await env.DB.prepare('SELECT id,symbol,name,sector,current_price_cents,change_pct,profit_pct,duration_hours,min_amount_cents,max_amount_cents,featured,status,created_at FROM stocks ORDER BY symbol ASC LIMIT 51 OFFSET ?').bind(offset).all();
    return json({ stocks: rows.results.slice(0, 50), nextOffset: rows.results.length > 50 ? offset + 50 : null });
  }

  if (method === 'POST' && path === '/api/admin/stocks') {
    const input = await body(request);
    const symbol = string(input.symbol, 'Symbol', 1, 10).toUpperCase();
    const name = string(input.name, 'Name', 1, 100);
    const sector = input.sector !== undefined ? string(input.sector, 'Sector', 0, 60) : '';
    const priceCents = typeof input.current_price_cents === 'number' ? Math.floor(input.current_price_cents) : 0;
    const changePct = typeof input.change_pct === 'number' ? input.change_pct : 0;
    const profitPct = typeof input.profit_pct === 'number' ? input.profit_pct : 5.0;
    const durationHours = typeof input.duration_hours === 'number' ? Math.floor(input.duration_hours) : 24;
    const minCents = input.min_amount_cents ?? 1000;
    const maxCents = input.max_amount_cents ?? 10000000;
    validateStockLimits(minCents, maxCents);
    const featured = input.featured ? 1 : 0;
    const status = input.status !== undefined ? (input.status ? 1 : 0) : 1;
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare('INSERT INTO stocks(id,symbol,name,sector,current_price_cents,change_pct,profit_pct,duration_hours,min_amount_cents,max_amount_cents,featured,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, symbol, name, sector, priceCents, changePct, profitPct, durationHours, minCents, maxCents, featured, status).run();
    } catch (error) {
      if (String(error).includes('UNIQUE')) fail(409, 'SYMBOL_TAKEN', 'A stock with that symbol already exists.');
      throw error;
    }
    return json({ stockId: id }, 201);
  }

  const adminStockId = path.match(/^\/api\/admin\/stocks\/([^/]+)$/);
  if (adminStockId) {
    const sid = adminStockId[1];
    if (method === 'PUT') {
      const input = await body(request);
      const current = await env.DB.prepare('SELECT min_amount_cents,max_amount_cents FROM stocks WHERE id=?').bind(sid).first<{ min_amount_cents: number; max_amount_cents: number }>();
      if (!current) return fail(404, 'NOT_FOUND', 'Stock not found.');
      validateStockLimits(input.min_amount_cents ?? current.min_amount_cents, input.max_amount_cents ?? current.max_amount_cents);
      const fields: string[] = [];
      const values: unknown[] = [];
      if (input.symbol !== undefined) { fields.push('symbol=?'); values.push(string(input.symbol, 'Symbol', 1, 10).toUpperCase()); }
      if (input.name !== undefined) { fields.push('name=?'); values.push(string(input.name, 'Name', 1, 100)); }
      if (input.sector !== undefined) { fields.push('sector=?'); values.push(string(input.sector, 'Sector', 0, 60)); }
      if (typeof input.current_price_cents === 'number') { fields.push('current_price_cents=?'); values.push(Math.floor(input.current_price_cents)); }
      if (typeof input.change_pct === 'number') { fields.push('change_pct=?'); values.push(input.change_pct); }
      if (typeof input.profit_pct === 'number') { fields.push('profit_pct=?'); values.push(input.profit_pct); }
      if (typeof input.duration_hours === 'number') { fields.push('duration_hours=?'); values.push(Math.floor(input.duration_hours)); }
      if (typeof input.min_amount_cents === 'number') { fields.push('min_amount_cents=?'); values.push(Math.floor(input.min_amount_cents)); }
      if (typeof input.max_amount_cents === 'number') { fields.push('max_amount_cents=?'); values.push(Math.floor(input.max_amount_cents)); }
      if (input.featured !== undefined) { fields.push('featured=?'); values.push(input.featured ? 1 : 0); }
      if (input.status !== undefined) { fields.push('status=?'); values.push(input.status ? 1 : 0); }
      if (!fields.length) fail(422, 'INVALID_INPUT', 'No fields to update.');
      values.push(sid);
      const result = await env.DB.prepare('UPDATE stocks SET ' + fields.join(',') + ' WHERE id=?').bind(...values).run();
      if (!result.meta.changes) fail(404, 'NOT_FOUND', 'Stock not found.');
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      const openTrades = await env.DB.prepare("SELECT COUNT(*) cnt FROM stock_trades WHERE stock_id=? AND status='open'").bind(sid).first<{ cnt: number }>();
      if (openTrades && openTrades.cnt > 0) fail(409, 'HAS_OPEN_TRADES', 'Cannot delete a stock with open trades.');
      const result = await env.DB.prepare('DELETE FROM stocks WHERE id=?').bind(sid).run();
      if (!result.meta.changes) fail(404, 'NOT_FOUND', 'Stock not found.');
      return json({ ok: true });
    }
  }

  const adminStockTrades = path.match(/^\/api\/admin\/stocks\/([^/]+)\/trades$/);
  if (method === 'GET' && adminStockTrades) {
    const sid = adminStockTrades[1];
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(422, 'INVALID_INPUT', 'Invalid pagination.');
    const rows = await env.DB.prepare(
      'SELECT st.id,st.amount_cents,st.profit_cents,st.status,st.created_at,st.closed_at,u.name user_name,u.email user_email,a.number account_number FROM stock_trades st JOIN users u ON u.id=st.user_id JOIN accounts a ON a.id=st.account_id WHERE st.stock_id=? ORDER BY st.created_at DESC LIMIT 51 OFFSET ?'
    ).bind(sid, offset).all();
    return json({ trades: rows.results.slice(0, 50), nextOffset: rows.results.length > 50 ? offset + 50 : null });
  }

  const adminTradeAction = path.match(/^\/api\/admin\/stock-trades\/([^/]+)\/action$/);
  if (method === 'PUT' && adminTradeAction) {
    const tradeId = adminTradeAction[1];
    const input = await body(request);
    const action = string(input.action, 'Action', 1, 20);
    if (!['credit', 'cancel'].includes(action)) fail(422, 'INVALID_INPUT', 'Action must be credit or cancel.');

    const trade = await env.DB.prepare(
      "SELECT st.id,st.user_id,st.stock_id,st.account_id,st.amount_cents,st.status,s.symbol,s.profit_pct FROM stock_trades st JOIN stocks s ON s.id=st.stock_id WHERE st.id=?"
    ).bind(tradeId).first<{ id: string; user_id: string; stock_id: string; account_id: string; amount_cents: number; status: string; symbol: string; profit_pct: number }>();
    if (!trade) fail(404, 'NOT_FOUND', 'Trade not found.');
    if (trade.status !== 'open') fail(409, 'TRADE_NOT_OPEN', 'Trade is already ' + trade.status + '.');

    const transferId = crypto.randomUUID();
    const closeTime = new Date().toISOString();

    if (action === 'credit') {
      const profitCents = Math.floor(trade.amount_cents * trade.profit_pct / 100);
      const totalReturn = trade.amount_cents + profitCents;
      if (!Number.isSafeInteger(totalReturn) || totalReturn < 1) fail(422, 'INVALID_AMOUNT', 'The stock return exceeds the supported currency range.');
      const transferKey = 'stock-credit:' + tradeId;
      const fingerprint = digest(JSON.stringify(['credit', tradeId, totalReturn]));
      await env.DB.batch([
        env.DB.prepare('INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .bind(transferId, user.id, 'system-funding', trade.account_id, totalReturn, 'USD', 'Stock return: ' + trade.symbol + ' + profit', 'funding', transferKey, fingerprint),
        env.DB.prepare("UPDATE stock_trades SET status='credited',profit_cents=?,closed_at=? WHERE id=?")
          .bind(profitCents, closeTime, tradeId),
      ]);
      return json({ ok: true, profitCents, totalReturn });
    } else {
      // cancel: refund amount
      const transferKey = 'stock-cancel:' + tradeId;
      const fingerprint = digest(JSON.stringify(['cancel', tradeId, trade.amount_cents]));
      await env.DB.batch([
        env.DB.prepare('INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,memo,kind,idempotency_key,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .bind(transferId, user.id, 'system-funding', trade.account_id, trade.amount_cents, 'USD', 'Stock refund: ' + trade.symbol, 'funding', transferKey, fingerprint),
        env.DB.prepare("UPDATE stock_trades SET status='cancelled',closed_at=? WHERE id=?")
          .bind(closeTime, tradeId),
      ]);
      return json({ ok: true, refunded: trade.amount_cents });
    }
  }

  // ── Beneficiaries ─────────────────────────────────────────────────────────
  if (method === 'GET' && path === '/api/beneficiaries') {
    const rows = await env.DB.prepare('SELECT id,name,account_number,bank_name,routing_number,created_at FROM beneficiaries WHERE user_id=? ORDER BY name').bind(user.id).all();
    return json({ beneficiaries: rows.results });
  }
  if (method === 'POST' && path === '/api/beneficiaries') {
    const input = await body(request);
    const name = string(input.name, 'Name', 1, 80);
    const accountNumber = string(input.accountNumber, 'Account number', 3, 40).toUpperCase();
    const bankName = input.bankName ? string(input.bankName, 'Bank name', 1, 80) : 'First Horizon Bank';
    const routingNumber = input.routingNumber ? string(input.routingNumber, 'Routing number', 9, 9) : '041200100';
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare('INSERT INTO beneficiaries(id,user_id,name,account_number,bank_name,routing_number) VALUES(?,?,?,?,?,?)').bind(id, user.id, name, accountNumber, bankName, routingNumber).run();
    } catch (error) {
      if (String(error).includes('UNIQUE')) fail(409, 'BENEFICIARY_EXISTS', 'This account is already saved as a beneficiary.');
      throw error;
    }
    return json({ id }, 201);
  }
  const beneficiaryId = path.match(/^\/api\/beneficiaries\/([^/]+)$/);
  if (method === 'DELETE' && beneficiaryId) {
    const result = await env.DB.prepare('DELETE FROM beneficiaries WHERE id=? AND user_id=?').bind(beneficiaryId[1], user.id).run();
    if (!result.meta.changes) fail(404, 'NOT_FOUND', 'Beneficiary not found.');
    return json({ ok: true });
  }

  // ── Scheduled transfers ────────────────────────────────────────────────────
  if (method === 'GET' && path === '/api/scheduled-transfers') {
    const rows = await env.DB.prepare("SELECT st.*,a.number source_number FROM scheduled_transfers st JOIN accounts a ON a.id=st.source_account_id WHERE st.user_id=? AND st.status!='cancelled' ORDER BY st.next_run_date").bind(user.id).all();
    return json({ scheduled: rows.results });
  }
  if (method === 'POST' && path === '/api/scheduled-transfers') {
    const input = await body(request);
    const sourceAccountId = string(input.sourceAccountId, 'Source account', 1, 64);
    const recipientAccount = string(input.recipientAccount, 'Recipient account', 3, 40).toUpperCase();
    const cents = amountCents(input.amount as string);
    if (cents === null) fail(422, 'INVALID_AMOUNT', 'Enter a valid amount.');
    const memo = input.memo ? string(input.memo, 'Memo', 0, 140) : '';
    const freq = string(input.frequency, 'Frequency', 1, 20);
    if (!['once', 'weekly', 'biweekly', 'monthly'].includes(freq)) fail(422, 'INVALID_INPUT', 'Invalid frequency.');
    const nextRun = string(input.nextRunDate, 'Next run date', 10, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextRun)) fail(422, 'INVALID_INPUT', 'Date must be YYYY-MM-DD.');
    // Validate source account belongs to user
    const srcAcct = await env.DB.prepare("SELECT id FROM accounts WHERE id=? AND user_id=? AND kind='customer'").bind(sourceAccountId, user.id).first();
    if (!srcAcct) fail(403, 'FORBIDDEN', 'Source account not found.');
    // Validate recipient exists
    const recip = await env.DB.prepare("SELECT id FROM accounts WHERE number=? AND status='active' AND kind='customer'").bind(recipientAccount).first();
    if (!recip) fail(422, 'RECIPIENT_UNAVAILABLE', 'Recipient account unavailable.');
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO scheduled_transfers(id,user_id,source_account_id,recipient_account,amount_cents,memo,frequency,next_run_date) VALUES(?,?,?,?,?,?,?,?)').bind(id, user.id, sourceAccountId, recipientAccount, cents, memo, freq, nextRun).run();
    return json({ id }, 201);
  }
  const scheduledId = path.match(/^\/api\/scheduled-transfers\/([^/]+)$/);
  if (scheduledId) {
    const sid = scheduledId[1];
    const existing = await env.DB.prepare('SELECT id,user_id FROM scheduled_transfers WHERE id=?').bind(sid).first<{ id: string; user_id: string }>();
    if (!existing) fail(404, 'NOT_FOUND', 'Scheduled transfer not found.');
    if (existing.user_id !== user.id && user.role !== 'admin') fail(403, 'FORBIDDEN', 'Not your scheduled transfer.');
    if (method === 'PATCH') {
      const input = await body(request);
      const status = string(input.status, 'Status', 1, 20);
      if (!['active', 'paused', 'cancelled'].includes(status)) fail(422, 'INVALID_INPUT', 'Invalid status.');
      await env.DB.prepare('UPDATE scheduled_transfers SET status=? WHERE id=?').bind(status, sid).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await env.DB.prepare("UPDATE scheduled_transfers SET status='cancelled' WHERE id=?").bind(sid).run();
      return json({ ok: true });
    }
  }

  // ── Exchange rates (static realistic rates) ────────────────────────────────
  if (method === 'GET' && path === '/api/fx-rates') {
    const rates = {
      base: 'USD',
      updated: new Date().toISOString(),
      rates: {
        EUR: 0.9187, GBP: 0.7923, JPY: 149.42, CAD: 1.3621, AUD: 1.5234,
        CHF: 0.8912, CNY: 7.2341, INR: 83.47, MXN: 17.23, BRL: 4.9821,
        SGD: 1.3412, HKD: 7.8234, NOK: 10.5621, SEK: 10.7234, DKK: 6.8912,
        NZD: 1.6234, ZAR: 18.4521, AED: 3.6725, SAR: 3.7521, KWD: 0.3081
      }
    };
    return json(rates);
  }

  // ── Email notification log ─────────────────────────────────────────────────
  if (method === 'GET' && path === '/api/email-notifications') {
    const rows = await env.DB.prepare('SELECT id,subject,type,sent_at FROM email_notifications WHERE user_id=? ORDER BY sent_at DESC LIMIT 50').bind(user.id).all();
    return json({ emails: rows.results });
  }
  const emailId = path.match(/^\/api\/email-notifications\/([^/]+)$/);
  if (method === 'GET' && emailId) {
    const row = await env.DB.prepare('SELECT * FROM email_notifications WHERE id=? AND user_id=?').bind(emailId[1], user.id).first();
    if (!row) fail(404, 'NOT_FOUND', 'Email not found.');
    return json({ email: row });
  }

  // ── Account details (routing number, card expiry) ─────────────────────────
  if (method === 'GET' && path === '/api/accounts/details') {
    const result = await env.DB.prepare('SELECT id,number,routing_number,card_expiry,currency,status,balance_cents,daily_limit_cents FROM accounts WHERE user_id=?').bind(user.id).all();
    return json({ accounts: result.results });
  }

  // ── Password change ────────────────────────────────────────────────────────
  if (method === 'POST' && path === '/api/auth/change-password') {
    const input = await body(request);
    const currentPassword = string(input.currentPassword, 'Current password', 1, 128);
    const newPassword = string(input.newPassword, 'New password', 12, 128);
    const userRow = await env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(user.id).first<{ password_hash: string }>();
    if (!userRow) fail(404, 'NOT_FOUND', 'User not found.');
    const valid = await verifyPassword(currentPassword, userRow.password_hash);
    if (!valid) fail(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
    const newHash = await hashPassword(newPassword);
    await env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(newHash, user.id).run();
    // Expire all other sessions
    const currentToken = sessionToken(request)!;
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash!=?').bind(user.id, digest(currentToken)).run();
    await env.DB.prepare("INSERT INTO audit_events(actor_id,action,target_id) VALUES(?,'password_changed',?)").bind(user.id, user.id).run();
    return json({ ok: true });
  }

  return fail(404, 'NOT_FOUND', 'Endpoint not found.');
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const requestId = crypto.randomUUID();
    try {
      const response = await route(request, env);
      response.headers.set('X-Request-ID', requestId);
      return response;
    } catch (error) {
      const known = error instanceof ApiError;
      if (!known) console.error(JSON.stringify({ requestId, event: 'request_failed', errorType: error instanceof Error ? error.name : 'unknown' }));
      return json({ error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : 'Something went wrong.', requestId } },
        known ? error.status : 500, { 'X-Request-ID': requestId });
    }
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(now()),
      env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<=?').bind(now()),
    ]);
  }
} satisfies ExportedHandler<Env>;
