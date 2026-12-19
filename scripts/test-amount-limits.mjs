import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright-core');
const browser=await chromium.launch({headless:true});
const page=await browser.newPage();
const errors=[];page.on('pageerror',error=>errors.push(error.message));
let role='admin';
const posts=[];
const stock={id:'stock',symbol:'TEST',name:'Test Stock',sector:'Technology',current_price_cents:10000,change_pct:1,profit_pct:5,duration_hours:24,min_amount_cents:1000,max_amount_cents:50000000,status:1,featured:1};
const account={id:'account',number:'FHB0000001',status:'active',balance_cents:300000000,name:'Test User',email:'test@example.test'};
await page.route('**/*',async route=>{
 const url=new URL(route.request().url());
 if(url.pathname.startsWith('/api/')){
  if(['POST','PUT'].includes(route.request().method())) posts.push({path:url.pathname,body:route.request().postDataJSON()});
  return route.fulfill({json:{user:{id:'user',role,name:'Test User',kyc_status:'approved'},recipient:{name:'Test User'},accounts:[account],stocks:[stock],trades:[],funding:[],nextOffset:null,transferId:'credit-1',tradeId:'trade-1',stockId:'stock'}});
 }
 try{
  const file=url.pathname.slice(1)+(extname(url.pathname)?'':'.html');
  return route.fulfill({body:await readFile(resolve('build/worker-client',file)),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'})[extname(file)]||'application/octet-stream'});
 }catch{return route.fulfill({status:404,body:''});}
});
try{
 await page.goto('http://localhost/admin');
 await page.locator('aside a[data-panel="funding"]').click();
 await page.locator('#fund-recipient').fill(account.number);
 await page.locator('#fund-amount').fill('2000000.01');
 await page.locator('#fund-review-btn').click();
 assert.match(await page.locator('#fund-review-text').textContent(),/2,000,000\.01/);
 await page.locator('#fund-confirm-btn').click();
 await page.waitForFunction(()=>document.querySelector('#fund-alert').textContent.includes('Done!'));
 assert.equal(posts.find(p=>p.path==='/api/admin/demo-funding').body.amount,'2000000.01');
 assert.equal(await page.evaluate(()=>Bank.amount('90071992547409.91',Number.MAX_SAFE_INTEGER)),Number.MAX_SAFE_INTEGER);
 assert.equal(await page.evaluate(()=>{try{Bank.amount('90071992547409.92',Number.MAX_SAFE_INTEGER);return false;}catch{return true;}}),true);
 assert.equal(await page.evaluate(()=>{try{Bank.amount('100000.01');return false;}catch{return true;}}),true);
 role='customer';
 await page.goto('http://localhost/dashboard/stocks');
 await page.locator('.invest-btn').click();
 await page.locator('#modal-amount').fill('500000.01');
 await page.locator('#modal-confirm-btn').click();
 assert.match(await page.locator('#modal-msg').textContent(),/Maximum investment.*500,000/);
 assert.equal(posts.filter(p=>p.path.endsWith('/trade')).length,0);
 await page.locator('#modal-amount').fill('500000.00');
 await page.locator('#modal-confirm-btn').click();
 await page.waitForFunction(()=>document.querySelector('#modal-msg').textContent.includes('Investment placed'));
 assert.equal(posts.find(p=>p.path.endsWith('/trade')).body.amount,'500000.00');
 assert.deepEqual(errors,[]);
 console.log('PASS: admin credit above $100,000, exact-cent bounds, ordinary-transfer cap, and stock configured maximum in actual forms.');
}finally{await browser.close();}
