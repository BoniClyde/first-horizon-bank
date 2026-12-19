import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

test('investment settlement, atomic rollback, safe retries and funding messages', async t => {
  const mf = new Miniflare(convertV4MiniflareOptions({modules:true,
    scriptPath:fileURLToPath(new URL('../.test-build/index.js',import.meta.url)),
    compatibilityDate:'2026-12-15',compatibilityFlags:['nodejs_compat'],
    d1Databases:{DB:'investment-test'},bindings:{APP_ORIGIN:'https://school.test'}}));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  const migrations=new URL('../migrations/',import.meta.url);
  async function migrate(file){
    const sql=(await readFile(new URL(file,migrations),'utf8')).replace(/^\uFEFF/,'').replace(/^\s*--.*$/gm,'');
    let statement='';
    const statements=[];
    for(const line of sql.split(/\r?\n/)){
      statement+=line+'\n';
      if(line.trimEnd().endsWith(';') && (!statement.trimStart().startsWith('CREATE TRIGGER') || line.trim()==='END;' || /^CREATE TRIGGER.*END;$/.test(line.trim()))){
        statements.push(db.prepare(statement));statement='';
      }
    }
    await db.batch(statements);
  }
  for(const file of (await readdir(migrations)).filter(f=>f.endsWith('.sql') && f < '0006').sort()) await migrate(file);
  for(const [id,role] of [['customer','customer'],['other','customer'],['admin','admin']]){
    await db.prepare('INSERT INTO users(id,email,name,password_hash,role,kyc_status) VALUES(?,?,?,?,?,?)').bind(id,id+'@example.test',id,'unused',role,'approved').run();
  }
  await db.prepare("INSERT INTO accounts(id,user_id,number,kind,balance_cents) VALUES('account','customer','FHB0000001','customer',100000),('other-account','other','FHB0000002','customer',0)").run();
  await db.prepare("INSERT INTO stocks(id,symbol,name,min_amount_cents,max_amount_cents) VALUES('stock','TEST','Test stock',1000,10000000)").run();
  await db.prepare("INSERT INTO notifications(id,user_id,type,message) VALUES('old-credit','customer','credit','Simulated funds received')").run();
  await migrate('0006_investment_settlement.sql');
  assert.equal((await db.prepare("SELECT message FROM notifications WHERE id='old-credit'").first()).message,'Funds received');
  const token='a'.repeat(64);
  await db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(createHash('sha256').update(token).digest('hex'),'customer',Math.floor(Date.now()/1000)+3600).run();
  async function invest(key,amount='100.00',accountId='account'){
    const response=await mf.dispatchFetch('https://school.test/api/stocks/stock/trade',{method:'POST',headers:{Origin:'https://school.test','Content-Type':'application/json',Cookie:'__Host-school_session='+token},body:JSON.stringify({accountId,amount,idempotencyKey:key})});
    return {status:response.status,body:await response.json()};
  }
  const balance=async()=> (await db.prepare("SELECT balance_cents FROM accounts WHERE id='account'").first()).balance_cents;
  const placed=await invest('investment-1');
  assert.equal(placed.status,201,JSON.stringify(placed.body));
  assert.equal(await balance(),90000);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM ledger_entries').first()).n,2);
  assert.equal((await invest('investment-1')).body.replayed,true);
  assert.equal(await balance(),90000);
  assert.equal((await invest('investment-1','200.00')).status,409);
  const insufficient=await invest('insufficient-1','2000.00');
  assert.equal(insufficient.status,422,JSON.stringify(insufficient.body));
  assert.equal(insufficient.body.error.code,'INSUFFICIENT_FUNDS');
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM stock_trades').first()).n,1);
  assert.equal(await balance(),90000);
  assert.equal((await invest('wrong-owner-1','100.00','other-account')).status,422);
  await db.prepare("UPDATE accounts SET status='frozen' WHERE id='account'").run();
  assert.equal((await invest('frozen-account-1')).status,422);
  await db.prepare("UPDATE accounts SET status='active' WHERE id='account'").run();
  await assert.rejects(db.prepare("INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,kind,idempotency_key,fingerprint) VALUES('unrelated','customer','account','system-funding',100,'USD','transfer','unrelated-key','test')").run(),/ACCOUNT_UNAVAILABLE/);
  await db.prepare("INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,kind,idempotency_key,fingerprint) VALUES('fund','admin','system-funding','account',5000,'USD','funding','fund-key','test')").run();
  assert.equal((await db.prepare("SELECT message FROM notifications WHERE id='fund-credit'").first()).message,'Funds received');
  await db.prepare("INSERT INTO transfers(id,actor_id,sender_id,recipient_id,amount_cents,currency,kind,idempotency_key,fingerprint) VALUES('ordinary','customer','account','other-account',1000,'USD','transfer','ordinary-key','test')").run();
  assert.equal(await balance(),94000);
  // Migrate a populated ledger, verifying no replayed postings or lost references.
  await db.prepare("INSERT INTO email_notifications(id,user_id,subject,body,type,transfer_id) VALUES('mail','customer','Credit','Body','credit','fund')").run();
  const tables=['transfers','ledger_entries','notifications','email_notifications','audit_events','accounts'];
  const snapshot=async()=>Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY id').all()).results));
  const before=await snapshot();
  await migrate('0007_configurable_amount_limits.sql');
  assert.deepEqual(await snapshot(),before,'migration must preserve balances, history and references');
  assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  await assert.rejects(db.prepare("UPDATE transfers SET memo='changed' WHERE id='fund'").run(),/IMMUTABLE_TRANSFER/);
  await assert.rejects(db.prepare("DELETE FROM transfers WHERE id='fund'").run(),/IMMUTABLE_TRANSFER/);
  const adminToken='b'.repeat(64);
  await db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(createHash('sha256').update(adminToken).digest('hex'),'admin',Math.floor(Date.now()/1000)+3600).run();
  async function api(path,body,key='amount-test-key',cookie=adminToken,method='POST'){
    const response=await mf.dispatchFetch('https://school.test/api'+path,{method,headers:{Origin:'https://school.test','Content-Type':'application/json','Idempotency-Key':key,Cookie:'__Host-school_session='+cookie},body:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
  }
  const credit={recipientAccount:'FHB0000001',amount:'2000000.01'};
  const credited=await api('/admin/demo-funding',credit,'large-credit-1');
  assert.equal(credited.status,201,JSON.stringify(credited.body));
  assert.equal(await balance(),200094001);
  assert.equal((await api('/admin/demo-funding',credit,'large-credit-1')).body.replayed,true);
  assert.equal(await balance(),200094001,'retry must not credit twice');
  assert.equal((await api('/admin/demo-funding',credit,'unauthorized-1',token)).status,403);
  const adjustment=await api('/admin/account-adjustment',{accountId:'account',amount:'250000.25',direction:'credit'},'large-adjust-1');
  assert.equal(adjustment.status,201,JSON.stringify(adjustment.body));
  assert.equal(await balance(),225094026);
  for(const amount of ['0','-1','1.001','1e6','90071992547409.92']) {
    assert.equal((await api('/admin/demo-funding',{...credit,amount},'invalid-'+amount)).status,422,amount);
  }
  const updated=await api('/admin/stocks/stock',{max_amount_cents:50000000},'stock-update-1',adminToken,'PUT');
  assert.equal(updated.status,200,JSON.stringify(updated.body));
  assert.equal((await api('/admin/stocks/stock',{max_amount_cents:1},'stock-update-2',adminToken,'PUT')).status,422);
  assert.equal((await api('/admin/stocks',{symbol:'LARGE',name:'Large maximum',min_amount_cents:100,max_amount_cents:100000000})).status,201);
  const atMax=await invest('stock-at-max','500000.00');
  assert.equal(atMax.status,201,JSON.stringify(atMax.body));
  assert.equal(await balance(),175094026);
  const overMax=await invest('stock-over-max','500000.01');
  assert.equal(overMax.status,422);
  assert.equal(overMax.body.error.code,'ABOVE_MAXIMUM');
  assert.equal((await invest('stock-at-max','500000.00')).body.replayed,true);
  assert.equal(await balance(),175094026);
  const payout=await api('/admin/stock-trades/'+atMax.body.tradeId+'/action',{action:'credit'},'stock-payout-1',adminToken,'PUT');
  assert.equal(payout.status,200,JSON.stringify(payout.body));
  assert.equal(await balance(),227594026);
  // Ordinary transfers retain their existing cap.
  assert.equal((await api('/transfers',{sourceAccountId:'account',recipientAccount:'FHB0000002',amount:'100000.01'},'ordinary-limit-1',token)).status,422);
  const overflow=await api('/admin/demo-funding',{recipientAccount:'FHB0000001',amount:'90071992547409.91'},'balance-overflow-1');
  assert.equal(overflow.status,422,JSON.stringify(overflow.body));
  assert.equal(overflow.body.error.code,'BALANCE_RANGE_EXCEEDED');
  assert.equal(await balance(),227594026);
  assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results,[]);

});
