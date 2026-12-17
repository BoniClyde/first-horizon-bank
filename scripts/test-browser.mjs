import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../backend/package.json',import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright-core');
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:resolve('backend/.test-build/index.js'),compatibilityDate:'2026-12-15',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'browser-test'},bindings:{APP_ORIGIN:'http://localhost:8799'}}));
const db=await mf.getD1Database('DB');

// Apply all migrations
async function runMigration(file){
  let statement='';
  for(const line of (await readFile(file,'utf8')).replace(/^\uFEFF/,'').split(/\r?\n/)){
    statement+=line+'\n'; const trigger=statement.trimStart().startsWith('CREATE TRIGGER');
    if(line.trimEnd().endsWith(';') && (!trigger || line.trim()==='END;' || /^CREATE TRIGGER.*END;$/.test(line.trim()))){await db.prepare(statement).run();statement='';}
  }
}
await runMigration('backend/migrations/0001_initial.sql');
await runMigration('backend/migrations/0002_userid_stocks.sql');
await runMigration('backend/migrations/0003_realism.sql');

const base='http://localhost:8799';
const root=resolve('build/worker-client');
const server=createServer(async(req,res)=>{
 try{
  if(req.url.startsWith('/api/')){
   const chunks=[];for await(const chunk of req) chunks.push(chunk);
   const body=Buffer.concat(chunks);
   const response=await mf.dispatchFetch(base+req.url,{method:req.method,headers:req.headers,body:body.length?body:undefined});
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  const path=new URL(req.url,base).pathname;
  const file=resolve(root,'.'+(path==='/'?'/index.html':extname(path)?path:path+'.html'));
  if(!file.startsWith(root)) {res.writeHead(403).end();return;}
  const bytes=await readFile(file);
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'})[extname(file)] || 'application/octet-stream');res.end(bytes);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(8799,'localhost',r));
const browser=await chromium.launch({headless:true});
await mkdir('test-results',{recursive:true});
try{
 const contexts=await Promise.all([1,2,3].map(()=>browser.newContext()));
 const [admin,alice,bob]=await Promise.all(contexts.map(c=>c.newPage()));
 for(const page of [admin,alice,bob]) {
  page.setDefaultTimeout(15000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 }

 // Register via enroll page (no reg-ack checkbox anymore)
 async function register(page,name,email,userId){
  await page.goto(base+'/register');
  await page.locator('#reg-name').fill(name);
  await page.locator('#reg-email').fill(email);
  await page.locator('#reg-userid').fill(userId);
  await page.locator('#reg-password').fill('Classroom-test-password-123!');
  // confirm password field
  const confirmField=page.locator('#reg-confirm');
  if(await confirmField.count()) await confirmField.fill('Classroom-test-password-123!');
  await page.locator('#fhb-reg-btn').click();
  await page.waitForURL(base+'/dashboard');
  await page.locator('#dash-main').waitFor({state:'visible'});
  return await page.evaluate(async()=>({user:(await (await fetch('/api/auth/me')).json()).user,account:(await (await fetch('/api/accounts')).json()).accounts[0]}));
 }

 const a=await register(alice,'Alice Test','alice@example.test','alice.test');
 const b=await register(bob,'Bob Test','bob@example.test','bob.test');
 const ad=await register(admin,'Classroom Admin','admin@example.test','admin.test');
 await db.prepare("UPDATE users SET role='admin' WHERE id=?").bind(ad.user.id).run();

 // Verify user_id and created_at are returned by /api/auth/me
 const meData=await alice.evaluate(async()=>(await (await fetch('/api/auth/me')).json()).user);
 assert.equal(meData.user_id,'alice.test','user_id returned by /api/auth/me');
 assert.ok(meData.created_at,'created_at returned by /api/auth/me');

 // Non-admin cannot access admin pages
 await alice.goto(base+'/admin');await alice.getByText('Administrator access is required.',{exact:false}).waitFor();
 assert.equal(await alice.evaluate(async()=>(await fetch('/api/admin/accounts')).status),403);

 // Admin panel loads
 await admin.goto(base+'/admin');await admin.locator('#admin-main').waitFor({state:'visible'});
 await admin.locator('#query').fill('alice@example.test');await admin.locator('#search-form button').click();
 await admin.waitForFunction(()=>document.querySelectorAll('#accounts button').length===1);
 await admin.locator('#accounts button').click();await admin.locator('#amount').fill('1000.00');await admin.locator('#memo').fill('Browser test grant');
 await admin.locator('#fund-fields button').click();

 // Test lost-response retry on funding
 let lostFunding=false;const fundingKeys=[];
 await admin.route('**/api/admin/demo-funding',async route=>{
  fundingKeys.push(route.request().headers()['idempotency-key']);
  const response=await route.fetch();
  if(!lostFunding){lostFunding=true;await route.abort();}else await route.fulfill({response});
 });
 await admin.locator('#fund-confirm').click();await admin.getByText('Result not confirmed.',{exact:false}).waitFor();
 await admin.reload();await admin.locator('#fund-confirm').waitFor({state:'visible'});
 await admin.locator('#fund-confirm').click();await admin.getByText('Funding completed.',{exact:false}).waitFor();
 assert.equal(fundingKeys.length,2);assert.equal(fundingKeys[0],fundingKeys[1]);
 assert.equal((await db.prepare("SELECT count(*) n FROM transfers WHERE kind='funding'").first()).n,1);

 // Transfer with XSS memo + lost-response retry
 await alice.goto(base+'/dashboard/transfer');await alice.locator('#transfer-main').waitFor({state:'visible'});
 await alice.locator('#t-to').fill(b.account.number);await alice.locator('#t-amount').fill('125.50');
 const memo='<img src=x onerror="window.memoExecuted=true">';await alice.locator('#t-memo').fill(memo);
 await alice.locator('#t-submit-btn').click();await alice.locator('#t-confirm-btn').waitFor({state:'visible'});
 assert.equal(await alice.locator('#transfer-confirm-details img').count(),0);
 let lostTransfer=false;const transferKeys=[];
 await alice.route('**/api/transfers',async route=>{
  transferKeys.push(route.request().headers()['idempotency-key']);const response=await route.fetch();
  if(!lostTransfer){lostTransfer=true;await route.abort();}else await route.fulfill({response});
 });
 await alice.locator('#t-confirm-btn').click();await alice.getByText('The result is not confirmed.',{exact:false}).waitFor();
 await alice.reload();await alice.locator('#t-confirm-btn').waitFor({state:'visible'});
 await alice.locator('#t-confirm-btn').click();await alice.locator('#transfer-step-3').waitFor({state:'visible'});
 assert.equal(transferKeys.length,2);assert.equal(transferKeys[0],transferKeys[1]);
 const balances=await db.prepare("SELECT balance_cents FROM accounts WHERE id IN (?,?) ORDER BY balance_cents").bind(a.account.id,b.account.id).all();
 assert.deepEqual(balances.results.map(r=>r.balance_cents),[12550,87450]);

 // Transactions page — XSS escaped
 await bob.goto(base+'/dashboard/transactions');await bob.locator('#txns-main').waitFor({state:'visible'});
 assert.equal(await bob.locator('#txns-list img').count(),0);
 assert.ok((await bob.locator('#txns-list').textContent()).includes(memo));

 // Notifications — mark as read
 await bob.goto(base+'/dashboard/notifications');await bob.locator('.fhb-notif-row.unread').click();
 await bob.waitForFunction(async()=>(await (await fetch('/api/notifications')).json()).unreadCount===0);

 // Analytics page loads and shows KPIs
 await alice.goto(base+'/dashboard/analytics');
 await alice.locator('#main-content').waitFor({state:'visible'});
 assert.ok((await alice.locator('#kpi-income').textContent()).includes('$'),'analytics income shown');
 assert.ok((await alice.locator('#kpi-count').textContent()).length>0,'analytics count shown');

 // Cards page loads
 await alice.goto(base+'/dashboard/cards');
 await alice.locator('#main-content').waitFor({state:'visible'});
 assert.ok(await alice.locator('.pay-card').count()>0,'payment card shown');

 // Profile page — user_id shown
 await alice.goto(base+'/dashboard/profile');
 await alice.locator('#main-content').waitFor({state:'visible'});
 assert.equal(await alice.locator('#info-userid').inputValue(),'alice.test','User ID shown on profile');
 assert.ok((await alice.locator('#info-email').inputValue()).includes('alice@'),'email shown on profile');

 // Freeze own account via API
 const aliceAccountId=a.account.id;
 const freezeRes=await alice.evaluate(async(id)=>{
  const r=await fetch('/api/accounts/'+id+'/status',{method:'PATCH',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'frozen'})});
  return {status:r.status,body:await r.json()};
 },aliceAccountId);
 assert.equal(freezeRes.status,200,'freeze returns 200');
 assert.equal(freezeRes.body.status,'frozen','response has frozen status');
 const frozenAcct=await db.prepare('SELECT status FROM accounts WHERE id=?').bind(aliceAccountId).first();
 assert.equal(frozenAcct.status,'frozen','account is frozen in DB');
 // Unfreeze
 await alice.evaluate(async(id)=>fetch('/api/accounts/'+id+'/status',{method:'PATCH',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'active'})}),aliceAccountId);
 const unfrozenAcct=await db.prepare('SELECT status FROM accounts WHERE id=?').bind(aliceAccountId).first();
 assert.equal(unfrozenAcct.status,'active','account unfrozen in DB');
 // Another user cannot freeze Alice's account
 const forbiddenFreeze=await bob.evaluate(async(id)=>{
  const r=await fetch('/api/accounts/'+id+'/status',{method:'PATCH',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'frozen'})});
  return r.status;
 },aliceAccountId);
 assert.equal(forbiddenFreeze,403,'bob cannot freeze alice account');

 // Support page loads
 await alice.goto(base+'/dashboard/support');
 await alice.locator('.faq-q').first().click();
 assert.ok(await alice.locator('.faq-item.open .faq-a').isVisible(),'FAQ accordion opens');

 // Logout and login via userId
 await alice.locator('#dash-logout-btn').click();await alice.waitForURL(base+'/');
 assert.equal(await alice.evaluate(async()=>(await fetch('/api/accounts')).status),401);
 await alice.goto(base+'/login');
 await alice.locator('#uid').fill('alice.test');
 await alice.locator('#pw').fill('Classroom-test-password-123!');
 await alice.locator('#fhb-login-btn').click();
 await alice.waitForURL(base+'/dashboard');
 await alice.locator('#dash-main').waitFor({state:'visible'});
 // Verify userId login gives back user_id in session
 const afterLogin=await alice.evaluate(async()=>(await (await fetch('/api/auth/me')).json()).user);
 assert.equal(afterLogin.user_id,'alice.test','userId login returns correct user_id');

 // Screenshots
 await alice.goto(base+'/dashboard');await alice.locator('#dash-main').waitFor({state:'visible'});
 await alice.screenshot({path:'test-results/customer-desktop.png',fullPage:true});
 await admin.screenshot({path:'test-results/admin-desktop.png',fullPage:true});
 await admin.setViewportSize({width:390,height:844});await admin.screenshot({path:'test-results/admin-mobile.png',fullPage:true});
 assert.equal(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);

 console.log('PASS: enroll, userId login/logout, admin access/search/funding/history, transfer, balances, alerts, escaped memos, mobile layout, lost-response retry (funding+transfer), analytics, cards, profile (user_id+created_at), freeze/unfreeze (own+forbidden), support FAQ.');
}finally{await browser.close();await new Promise(r=>server.close(r));await mf.dispose();}
