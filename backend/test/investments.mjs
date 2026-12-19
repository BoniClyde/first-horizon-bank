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
    for(const line of sql.split(/\r?\n/)){
      statement+=line+'\n';
      if(line.trimEnd().endsWith(';') && (!statement.trimStart().startsWith('CREATE TRIGGER') || line.trim()==='END;' || /^CREATE TRIGGER.*END;$/.test(line.trim()))){
        await db.prepare(statement).run();statement='';
      }
    }
  }
  for(const file of (await readdir(migrations)).filter(f=>f.endsWith('.sql') && !f.startsWith('0006')).sort()) await migrate(file);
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
});
