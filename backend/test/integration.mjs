import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { fileURLToPath } from 'node:url';

test('banking API preserves balances, ownership, sessions and alerts', async (t) => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: fileURLToPath(new URL('../.test-build/index.js', import.meta.url)),
    compatibilityDate: '2026-12-15', compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'bank-test' }, bindings: { APP_ORIGIN: 'https://school.test' },
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  async function runMigration(url) {
    const sql = await readFile(url, 'utf8');
    let statement = '';
    for (const line of sql.replace(/^\uFEFF/,'').split(/\r?\n/)) {
      statement += line + '\n';
      const trigger = statement.trimStart().startsWith('CREATE TRIGGER');
      if (line.trimEnd().endsWith(';') && (!trigger || line.trim() === 'END;' || /^CREATE TRIGGER.*END;$/.test(line.trim()))) {
        await db.prepare(statement).run();
        statement = '';
      }
    }
  }
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    await runMigration(new URL(file, migrations));
  }
  async function request(path, {method='GET', body, cookie, key, origin='https://school.test'} = {}) {
    const headers = {Origin:origin, 'CF-Connecting-IP':'127.0.0.1'};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (key) headers['Idempotency-Key'] = key;
    const response = await mf.dispatchFetch('https://school.test/api' + path, {method,headers,
      body:body === undefined ? undefined : JSON.stringify(body)});
    return {status:response.status, body:await response.json(), cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function register(email, name) {
    const result = await request('/auth/register',{method:'POST',body:{email,name,password:'Classroom-password-123!',simulationAcknowledged:true}});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.ok(result.cookie?.startsWith('__Host-school_session='));
    const accounts = await request('/accounts',{cookie:result.cookie});
    assert.equal(accounts.body.accounts[0].balance_cents,0);
    return {...result,account:accounts.body.accounts[0]};
  }
  const alice = await register('alice@example.test','Alice');
  const bob = await register('bob@example.test','Bob');
  assert.equal((await request('/accounts')).status,401);
  assert.equal((await request('/auth/login',{method:'POST',body:{email:'alice@example.test',password:'wrong-password-123'}})).status,401);
  const login = await request('/auth/login',{method:'POST',body:{email:'alice@example.test',password:'Classroom-password-123!'}});
  assert.equal(login.status,200);
  assert.equal((await request('/auth/me',{cookie:login.cookie})).body.user.id,alice.body.user.id);
  assert.equal((await request('/auth/logout',{method:'POST',cookie:login.cookie,body:{}})).status,200);
  assert.equal((await request('/auth/me',{cookie:login.cookie})).status,401);
  for(const path of ['/admin/accounts','/admin/funding-history']) {
    assert.equal((await request(path)).status,401);
    assert.equal((await request(path,{cookie:bob.cookie})).status,403);
  }
  const funding = {recipientAccount:alice.account.number,amount:'1000.00'};
  assert.equal((await request('/admin/demo-funding',{method:'POST',cookie:alice.cookie,key:'funding-key-1',body:funding})).status,403);
  await db.prepare("UPDATE users SET role='admin' WHERE id=?").bind(alice.body.user.id).run();
  const funded = await request('/admin/demo-funding',{method:'POST',cookie:alice.cookie,key:'funding-key-1',body:funding});
  assert.equal(funded.status,201,JSON.stringify(funded.body));
  assert.equal((await request('/admin/demo-funding',{method:'POST',cookie:alice.cookie,key:'funding-key-1',body:funding})).body.replayed,true);
  const found = await request('/admin/accounts?q=bob',{cookie:alice.cookie});
  assert.equal(found.status,200);
  assert.equal(found.body.accounts.length,1);
  assert.equal(found.body.accounts[0].number,bob.account.number);
  assert.equal(found.body.accounts[0].password_hash,undefined);
  assert.equal((await request('/admin/accounts?q='+encodeURIComponent("' OR 1=1 --"),{cookie:alice.cookie})).body.accounts.length,0);
  assert.equal((await request('/admin/accounts?offset=-1',{cookie:alice.cookie})).status,422);
  const history = await request('/admin/funding-history',{cookie:alice.cookie});
  assert.equal(history.body.funding.length,1);
  assert.equal(history.body.funding[0].id,funded.body.transferId);
  assert.equal(history.body.funding[0].administrator,'Alice');
  assert.equal(history.body.funding[0].amount_cents,100000);
  const payload = {sourceAccountId:alice.account.id,recipientAccount:bob.account.number,amount:'125.50',memo:'School demo'};
  assert.equal((await request('/transfers',{method:'POST',cookie:alice.cookie,key:'transfer-key-1',body:payload,origin:'https://evil.test'})).status,403);
  const sent = await request('/transfers',{method:'POST',cookie:alice.cookie,key:'transfer-key-1',body:payload});
  assert.equal(sent.status,201,JSON.stringify(sent.body));
  const replay = await request('/transfers',{method:'POST',cookie:alice.cookie,key:'transfer-key-1',body:payload});
  assert.equal(replay.body.transferId,sent.body.transferId);
  assert.equal((await request('/transfers',{method:'POST',cookie:alice.cookie,key:'transfer-key-1',body:{...payload,amount:'1.00'}})).status,409);
  const balance = async user => (await request('/accounts',{cookie:user.cookie})).body.accounts[0].balance_cents;
  assert.equal(await balance(alice),87450);
  assert.equal(await balance(bob),12550);
  const alerts = await request('/notifications',{cookie:bob.cookie});
  assert.equal(alerts.body.unreadCount,1);
  assert.equal(alerts.body.notifications[0].type,'credit');
  assert.equal(alerts.body.notifications[0].amount_cents,12550);
  const alertId = alerts.body.notifications[0].id;
  assert.equal((await request('/notifications/' + alertId,{method:'PATCH',cookie:alice.cookie,body:{}})).status,404);
  assert.equal((await request('/notifications/' + alertId,{method:'PATCH',cookie:bob.cookie,body:{}})).status,200);
  assert.equal((await request('/notifications',{cookie:bob.cookie})).body.unreadCount,0);
  assert.equal((await request('/transactions',{cookie:bob.cookie})).body.transactions[0].id,sent.body.transferId);
  const stolen = await request('/transfers',{method:'POST',cookie:bob.cookie,key:'unauthorized-key',body:payload});
  assert.equal(stolen.status,403);
  for (const amount of ['0','-1','1.001','1e2',1.5,'100000.01']) {
    assert.equal((await request('/transfers',{method:'POST',cookie:alice.cookie,key:'invalid-'+String(amount),body:{...payload,amount}})).status,422);
  }
  await db.prepare("UPDATE accounts SET status='frozen' WHERE id=?").bind(bob.account.id).run();
  assert.equal((await request('/transfers',{method:'POST',cookie:alice.cookie,key:'frozen-key-1',body:payload})).status,422);
  await db.prepare("UPDATE accounts SET status='active' WHERE id=?").bind(bob.account.id).run();
  const concurrent = await Promise.all([1,2].map(n => request('/transfers',{
    method:'POST',cookie:alice.cookie,key:'concurrent-'+n,body:{...payload,amount:'600.00'}})));
  assert.deepEqual(concurrent.map(x=>x.status).sort(),[201,422]);
  assert.equal(await balance(alice),27450);
  assert.equal(await balance(bob),72550);
  const duplicates = await Promise.all([1,2].map(() => request('/transfers',{
    method:'POST',cookie:alice.cookie,key:'same-concurrent-key',body:{...payload,amount:'10.00'}})));
  assert.ok(duplicates.every(x=>[200,201].includes(x.status)));
  assert.equal(duplicates[0].body.transferId,duplicates[1].body.transferId);
  assert.equal(await balance(alice),26450);
  assert.equal(await balance(bob),73550);
  // Force a failure after posting starts; the full insert and its triggers must roll back.
  await db.prepare("CREATE TRIGGER fail_alert BEFORE INSERT ON notifications WHEN NEW.type='credit' BEGIN SELECT RAISE(ABORT,'TEST_ALERT_FAILURE'); END").run();
  const failed = await request('/transfers',{method:'POST',cookie:alice.cookie,key:'rollback-key-1',body:{...payload,amount:'1.00'}});
  assert.equal(failed.status,500);
  assert.equal(await balance(alice),26450);
  assert.equal(await balance(bob),73550);
  assert.equal((await db.prepare("SELECT COUNT(*) count FROM transfers WHERE idempotency_key='rollback-key-1'").first()).count,0);
  await db.prepare('DROP TRIGGER fail_alert').run();
  const journals = await db.prepare("SELECT transfer_id,SUM(CASE WHEN side='credit' THEN amount_cents ELSE -amount_cents END) total,COUNT(*) entries FROM ledger_entries GROUP BY transfer_id").all();
  assert.ok(journals.results.every(x=>x.total===0 && x.entries===2));
  const reconciled = await db.prepare("SELECT a.id,a.balance_cents,COALESCE(SUM(CASE WHEN e.side='credit' THEN e.amount_cents ELSE -e.amount_cents END),0) ledger_balance FROM accounts a LEFT JOIN ledger_entries e ON e.account_id=a.id GROUP BY a.id").all();
  assert.ok(reconciled.results.every(x=>x.balance_cents===x.ledger_balance));
  await assert.rejects(db.prepare("UPDATE ledger_entries SET amount_cents=1").run(),/IMMUTABLE_LEDGER/);
  // Optional KYC must never prevent account access or create duplicate accounts.
  assert.equal((await request('/kyc/status', {cookie:bob.cookie})).body.kyc_status, 'none');
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const docs = {idFront:image, idBack:image, selfie:image, idType:'government_id'};
  const uploadPath = '/admin/users/' + bob.body.user.id + '/kyc-upload';
  assert.equal((await request(uploadPath, {method:'POST', body:docs})).status, 401);
  assert.equal((await request(uploadPath, {method:'POST', cookie:bob.cookie, body:docs})).status, 403);
  assert.equal((await request('/admin/users/missing/kyc-upload', {method:'POST', cookie:alice.cookie, body:docs})).status, 404);
  assert.equal((await request(uploadPath, {method:'POST', cookie:alice.cookie, body:{...docs, idType:'invalid'}})).status, 422);
  const submitted = await request('/kyc/submit', {method:'POST', cookie:bob.cookie, body:docs});
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const uploaded = await request(uploadPath, {method:'POST', cookie:alice.cookie, body:docs});
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  assert.equal((await request('/kyc/status', {cookie:bob.cookie})).body.kyc_status, 'pending');
  assert.equal((await request('/accounts', {cookie:bob.cookie})).body.accounts[0].id, bob.account.id);
  assert.equal((await db.prepare('SELECT status FROM kyc_submissions WHERE id=?').bind(submitted.body.submissionId).first()).status, 'rejected');
  const audit = await db.prepare("SELECT actor_id FROM audit_events WHERE action='admin_kyc_uploaded' AND target_id=?").bind(uploaded.body.submissionId).first();
  assert.equal(audit.actor_id, alice.body.user.id);
  const rejected = await request('/admin/kyc/' + uploaded.body.submissionId + '/reject', {method:'POST', cookie:alice.cookie, body:{reason:'Please provide a clearer image.'}});
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal((await request('/accounts', {cookie:bob.cookie})).body.accounts[0].id, bob.account.id);
  const resubmitted = await request('/kyc/submit', {method:'POST', cookie:bob.cookie, body:docs});
  assert.equal(resubmitted.status, 200);
  const approved = await request('/admin/kyc/' + resubmitted.body.submissionId + '/approve', {method:'POST', cookie:alice.cookie, body:{}});
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const finalAccounts = (await request('/accounts', {cookie:bob.cookie})).body.accounts;
  assert.equal(finalAccounts.length, 1);
  assert.equal(finalAccounts[0].id, bob.account.id);
  assert.equal((await request('/kyc/status', {cookie:bob.cookie})).body.kyc_status, 'approved');
  await db.prepare('UPDATE sessions SET expires_at=0 WHERE user_id=?').bind(bob.body.user.id).run();
  assert.equal((await request('/auth/me',{cookie:bob.cookie})).status,401);
});


