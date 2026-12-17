import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
const require=createRequire(new URL('../backend/package.json',import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const base='http://localhost:8799';
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:resolve('backend/.test-build/index.js'),compatibilityDate:'2026-12-15',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'school-local-demo'},d1Persist:resolve('.wrangler/local-demo'),bindings:{APP_ORIGIN:base}}));
const db=await mf.getD1Database('DB');
if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").first()){
 let statement='';
 for(const line of (await readFile('backend/migrations/0001_initial.sql','utf8')).replace(/^\uFEFF/,'').split(/\r?\n/)){
  statement+=line+'\n'; const trigger=statement.trimStart().startsWith('CREATE TRIGGER');
  if(line.trimEnd().endsWith(';') && (!trigger || line.trim()==='END;' || /^CREATE TRIGGER.*END;$/.test(line.trim()))){await db.prepare(statement).run();statement='';}
 }
}
// Run migration 0002 if stocks table doesn't exist yet
if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='stocks'").first()){
 let statement='';
 for(const line of (await readFile('backend/migrations/0002_userid_stocks.sql','utf8')).replace(/^\uFEFF/,'').split(/\r?\n/)){
  if(line.trimStart().startsWith('--')) continue;
  statement+=line+'\n';
  if(line.trimEnd().endsWith(';')){await db.prepare(statement.trim()).run();statement='';}
 }
}
if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='beneficiaries'").first()){
 let statement='';
 for(const line of (await readFile('backend/migrations/0003_realism.sql','utf8')).replace(/^\uFEFF/,'').split(/\r?\n/)){
  if(line.trimStart().startsWith('--')) continue;
  statement+=line+'\n';
  if(line.trimEnd().endsWith(';')){try{await db.prepare(statement.trim()).run();}catch(e){if(!String(e).includes('duplicate column'))throw e;}statement='';}
 }
}
async function api(path,body,cookie,key){
 const response=await mf.dispatchFetch(base+'/api'+path,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(key?{'Idempotency-Key':key}:{})},body:body?JSON.stringify(body):undefined});
 const data=await response.json();if(!response.ok) throw Error(data.error?.message || 'Setup failed');
 return {data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
let credentials;
try{credentials=JSON.parse(await readFile('.accounts.json','utf8'));}
catch(error){if(error.code!=='ENOENT')throw error;credentials={url:base,adminUrl:base+'/admin',accounts:[]};}
const DEMO_USERS=[
  {role:'admin', name:'Classroom Administrator', email:'admin@classroom.example.test', userId:'admin.fhb'},
  {role:'customer', name:'Alice Demo',           email:'alice@classroom.example.test', userId:'alice.fhb'},
  {role:'customer', name:'Bob Demo',             email:'bob@classroom.example.test',   userId:'bob.fhb'},
];
for(const {role,name,email,userId} of DEMO_USERS){
 let entry=credentials.accounts.find(a=>a.email===email);
 let session;
 if(!entry){
  entry={role,name,email,userId,password:randomBytes(20).toString('base64url')};
  credentials.accounts.push(entry);
  await writeFile('.accounts.json',JSON.stringify(credentials,null,2));
 }
 // Backfill userId on the entry if missing
 if(!entry.userId){ entry.userId=userId; }
 const exists=await db.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
 session=await api(exists?'/auth/login':'/auth/register',{name,email,userId:entry.userId,password:entry.password,simulationAcknowledged:true});
 entry.id=session.data.user.id;
 // Ensure user_id column is set for existing accounts (in case they registered before migration 2)
 await db.prepare("UPDATE users SET user_id=? WHERE id=? AND user_id IS NULL").bind(entry.userId,entry.id).run();
 if(role==='admin'){
  await db.batch([db.prepare("UPDATE users SET role='admin' WHERE id=? AND email=?").bind(entry.id,email),db.prepare("INSERT INTO audit_events(actor_id,action,target_id) SELECT ?,'local_demo_admin_provisioned',? WHERE NOT EXISTS(SELECT 1 FROM audit_events WHERE action='local_demo_admin_provisioned' AND target_id=?)").bind(entry.id,entry.id,entry.id)]);
 }
 entry.account=(await api('/accounts',undefined,session.cookie)).data.accounts[0].number;
 await writeFile('.accounts.json',JSON.stringify(credentials,null,2));
}
const admin=credentials.accounts.find(a=>a.role==='admin');
const session=await api('/auth/login',{email:admin.email,password:admin.password});
await api('/admin/demo-funding',{recipientAccount:credentials.accounts[1].account,amount:'1000.00',memo:'Welcome bonus - Initial deposit'},session.cookie,'local-demo-initial-funding-v1');
// Seed demo stocks — 205 entries
// columns: symbol, name, sector, price_cents, change_pct, profit_pct, duration_h, min_$, max_$, featured
const stockSeeds=[
// Technology
['AAPL','Apple Inc.','Technology',21567,2.34,8.5,24,500,500000,1],
['MSFT','Microsoft Corp.','Technology',37845,0.87,6.0,24,500,500000,1],
['GOOGL','Alphabet Inc.','Technology',16732,1.45,7.5,36,1000,750000,1],
['NVDA','NVIDIA Corp.','Technology',87432,3.21,14.0,24,500,1000000,1],
['META','Meta Platforms','Technology',48921,1.78,9.0,24,500,500000,1],
['AVGO','Broadcom Inc.','Technology',16423,0.95,7.0,24,500,500000,0],
['ORCL','Oracle Corp.','Technology',11234,0.44,5.5,24,500,500000,0],
['AMD','Advanced Micro Devices','Technology',15321,-0.67,10.5,24,500,750000,0],
['INTC','Intel Corp.','Technology',3421,-1.23,6.5,24,200,300000,0],
['QCOM','Qualcomm Inc.','Technology',15632,0.56,7.0,24,500,500000,0],
['TXN','Texas Instruments','Technology',17845,0.33,6.0,36,500,500000,0],
['MU','Micron Technology','Technology',9823,1.12,9.5,24,300,400000,0],
['AMAT','Applied Materials','Technology',18234,0.78,8.0,24,500,500000,0],
['LRCX','Lam Research','Technology',7823,0.91,8.5,24,500,500000,0],
['ADI','Analog Devices','Technology',19234,0.45,6.5,36,500,500000,0],
['KLAC','KLA Corp.','Technology',67834,0.62,7.5,24,500,500000,0],
['MRVL','Marvell Technology','Technology',5634,1.34,10.0,24,300,400000,0],
['CDNS','Cadence Design Systems','Technology',26745,0.88,7.0,36,500,500000,0],
['SNPS','Synopsys Inc.','Technology',46723,0.71,6.5,36,500,500000,0],
['HPQ','HP Inc.','Technology',3456,-0.34,5.0,24,200,300000,0],
['DELL','Dell Technologies','Technology',11234,0.56,6.5,24,500,500000,0],
['STX','Seagate Technology','Technology',8923,0.23,7.0,24,300,400000,0],
['WDC','Western Digital','Technology',5634,-0.45,8.0,24,300,400000,0],
['JNPR','Juniper Networks','Technology',2834,0.12,5.5,24,200,300000,0],
['FFIV','F5 Inc.','Technology',19234,-0.23,5.5,36,500,500000,0],
// Consumer
['AMZN','Amazon.com Inc.','Consumer',18923,0.33,9.0,24,500,500000,1],
['TSLA','Tesla Inc.','Consumer',24523,-1.12,12.0,48,1000,1000000,1],
['HD','Home Depot','Consumer',34521,0.45,5.5,24,500,500000,0],
['MCD','McDonald\'s Corp.','Consumer',29345,0.23,5.0,24,500,500000,0],
['NKE','Nike Inc.','Consumer',7834,-0.67,6.5,24,300,400000,0],
['SBUX','Starbucks Corp.','Consumer',8923,-0.89,6.0,24,300,400000,0],
['LOW','Lowe\'s Companies','Consumer',23456,0.34,5.5,24,500,500000,0],
['TGT','Target Corp.','Consumer',14523,-0.56,6.0,24,500,500000,0],
['COST','Costco Wholesale','Consumer',78923,0.78,5.5,24,500,500000,0],
['WMT','Walmart Inc.','Consumer',16723,0.45,5.0,24,500,500000,0],
['DG','Dollar General','Consumer',13456,-0.34,5.5,24,500,500000,0],
['DLTR','Dollar Tree','Consumer',7823,-0.56,5.5,24,300,400000,0],
['BBY','Best Buy','Consumer',8234,-0.78,6.5,24,300,400000,0],
['ETSY','Etsy Inc.','Consumer',5634,-1.23,9.0,24,300,400000,0],
['EBAY','eBay Inc.','Consumer',4923,0.34,6.0,24,200,300000,0],
['PTON','Peloton Interactive','Consumer',312,-2.34,15.0,24,100,200000,0],
['RH','RH (Restoration Hardware)','Consumer',28934,0.56,7.0,36,500,500000,0],
['W','Wayfair Inc.','Consumer',1234,-1.45,12.0,24,100,200000,0],
['SNAP','Snap Inc.','Consumer',1023,-0.89,11.0,24,100,200000,0],
['PINS','Pinterest Inc.','Consumer',2834,0.67,9.5,24,200,300000,0],
// Financial
['JPM','JPMorgan Chase','Financial',19834,0.56,5.5,24,500,500000,1],
['BAC','Bank of America','Financial',3823,0.34,5.0,24,200,300000,1],
['WFC','Wells Fargo','Financial',5623,0.23,5.0,24,200,300000,0],
['GS','Goldman Sachs','Financial',48923,0.67,6.0,24,500,500000,0],
['MS','Morgan Stanley','Financial',9834,0.45,5.5,24,300,400000,0],
['C','Citigroup','Financial',5934,0.34,5.5,24,200,300000,0],
['AXP','American Express','Financial',23456,0.78,5.5,24,500,500000,0],
['BLK','BlackRock Inc.','Financial',81234,0.56,5.5,36,500,500000,0],
['SCHW','Charles Schwab','Financial',7823,0.23,5.0,24,300,400000,0],
['USB','U.S. Bancorp','Financial',4423,0.12,5.0,24,200,300000,0],
['PNC','PNC Financial','Financial',16834,0.34,5.5,24,500,500000,0],
['TFC','Truist Financial','Financial',3923,0.23,5.0,24,200,300000,0],
['COF','Capital One Financial','Financial',16234,0.45,6.0,24,500,500000,0],
['DFS','Discover Financial','Financial',13456,0.56,6.0,24,500,500000,0],
['SYF','Synchrony Financial','Financial',4523,0.34,6.5,24,200,300000,0],
['ALLY','Ally Financial','Financial',3634,-0.23,6.5,24,200,300000,0],
['FITB','Fifth Third Bancorp','Financial',3523,0.12,5.0,24,200,300000,0],
['KEY','KeyCorp','Financial',1623,0.08,5.0,24,100,200000,0],
['RF','Regions Financial','Financial',2423,0.15,5.0,24,200,300000,0],
['HBAN','Huntington Bancshares','Financial',1534,0.09,5.0,24,100,200000,0],
// Healthcare
['JNJ','Johnson & Johnson','Healthcare',16234,0.23,5.0,24,500,500000,1],
['UNH','UnitedHealth Group','Healthcare',48923,0.45,5.5,36,500,500000,1],
['PFE','Pfizer Inc.','Healthcare',2834,-0.67,6.0,24,200,300000,0],
['ABBV','AbbVie Inc.','Healthcare',16734,0.34,5.5,24,500,500000,0],
['MRK','Merck & Co.','Healthcare',12834,0.23,5.0,24,500,500000,0],
['TMO','Thermo Fisher Scientific','Healthcare',53234,0.56,6.0,36,500,500000,0],
['ABT','Abbott Laboratories','Healthcare',10934,0.34,5.5,24,500,500000,0],
['DHR','Danaher Corp.','Healthcare',24234,0.45,5.5,36,500,500000,0],
['BMY','Bristol-Myers Squibb','Healthcare',5234,-0.34,5.5,24,200,300000,0],
['AMGN','Amgen Inc.','Healthcare',29234,0.23,5.5,36,500,500000,0],
['GILD','Gilead Sciences','Healthcare',8534,0.12,5.0,24,300,400000,0],
['CVS','CVS Health','Healthcare',5934,-0.56,5.5,24,200,300000,0],
['CI','Cigna Group','Healthcare',34234,0.34,5.5,36,500,500000,0],
['HUM','Humana Inc.','Healthcare',32234,0.45,5.5,36,500,500000,0],
['ELV','Elevance Health','Healthcare',46234,0.56,5.5,36,500,500000,0],
['ISRG','Intuitive Surgical','Healthcare',37234,0.78,7.0,36,500,500000,0],
['BSX','Boston Scientific','Healthcare',7634,0.56,6.5,24,300,400000,0],
['MDT','Medtronic','Healthcare',8534,-0.23,5.5,24,300,400000,0],
['SYK','Stryker Corp.','Healthcare',33234,0.45,6.0,36,500,500000,0],
['ZBH','Zimmer Biomet','Healthcare',11234,0.23,5.5,24,500,500000,0],
// Energy
['XOM','Exxon Mobil','Energy',11234,0.78,5.5,24,500,500000,1],
['CVX','Chevron Corp.','Energy',15234,0.56,5.5,24,500,500000,1],
['COP','ConocoPhillips','Energy',11234,0.45,6.0,24,500,500000,0],
['EOG','EOG Resources','Energy',12234,0.34,6.0,24,500,500000,0],
['SLB','SLB (Schlumberger)','Energy',4934,0.23,6.5,24,200,300000,0],
['MPC','Marathon Petroleum','Energy',17234,0.67,6.5,24,500,500000,0],
['PSX','Phillips 66','Energy',14234,0.56,6.0,24,500,500000,0],
['VLO','Valero Energy','Energy',16234,0.78,6.5,24,500,500000,0],
['HAL','Halliburton','Energy',3634,0.34,7.0,24,200,300000,0],
['BKR','Baker Hughes','Energy',3534,0.23,6.5,24,200,300000,0],
['DVN','Devon Energy','Energy',4234,0.45,7.5,24,200,300000,0],
['FANG','Diamondback Energy','Energy',19234,0.56,7.0,24,500,500000,0],
['OXY','Occidental Petroleum','Energy',5634,0.34,7.0,24,200,300000,0],
['HES','Hess Corp.','Energy',14234,0.45,6.5,24,500,500000,0],
['APA','APA Corp.','Energy',2834,-0.34,8.0,24,200,300000,0],
// Industrials
['CAT','Caterpillar Inc.','Industrials',34234,0.67,5.5,24,500,500000,1],
['HON','Honeywell International','Industrials',19234,0.34,5.0,24,500,500000,0],
['UPS','United Parcel Service','Industrials',12234,-0.56,5.5,24,500,500000,0],
['BA','Boeing Co.','Industrials',16234,-0.89,6.5,24,500,500000,0],
['GE','GE Aerospace','Industrials',16234,1.23,6.0,24,500,500000,0],
['RTX','RTX Corp.','Industrials',11634,0.45,5.5,24,500,500000,0],
['LMT','Lockheed Martin','Industrials',46234,0.34,5.0,36,500,500000,0],
['NOC','Northrop Grumman','Industrials',48234,0.23,5.0,36,500,500000,0],
['GD','General Dynamics','Industrials',28234,0.34,5.0,36,500,500000,0],
['MMM','3M Company','Industrials',13234,-0.23,5.5,24,500,500000,0],
['EMR','Emerson Electric','Industrials',11234,0.45,5.5,24,500,500000,0],
['ITW','Illinois Tool Works','Industrials',24234,0.34,5.0,36,500,500000,0],
['PH','Parker-Hannifin','Industrials',55234,0.56,5.5,36,500,500000,0],
['ROK','Rockwell Automation','Industrials',28234,-0.34,6.0,36,500,500000,0],
['FDX','FedEx Corp.','Industrials',27234,0.67,5.5,24,500,500000,0],
['DAL','Delta Air Lines','Industrials',4834,0.78,8.0,24,200,300000,0],
['UAL','United Airlines','Industrials',7234,0.89,8.5,24,300,400000,0],
['AAL','American Airlines','Industrials',1234,-0.56,10.0,24,100,200000,0],
['CSX','CSX Corp.','Industrials',3634,0.23,5.0,24,200,300000,0],
['NSC','Norfolk Southern','Industrials',24234,0.34,5.0,36,500,500000,0],
// Communications
['T','AT&T Inc.','Communications',1923,0.12,5.5,24,100,200000,1],
['VZ','Verizon Communications','Communications',4123,-0.23,5.5,24,200,300000,0],
['TMUS','T-Mobile US','Communications',19234,0.56,6.0,24,500,500000,0],
['NFLX','Netflix Inc.','Communications',63234,1.23,8.0,24,500,500000,1],
['DIS','Walt Disney Co.','Communications',9634,-0.45,6.5,24,300,400000,0],
['CMCSA','Comcast Corp.','Communications',4234,-0.34,5.5,24,200,300000,0],
['CHTR','Charter Communications','Communications',34234,-0.56,6.0,36,500,500000,0],
['WBD','Warner Bros. Discovery','Communications',1134,-0.89,10.0,24,100,200000,0],
['PARA','Paramount Global','Communications',1023,-1.12,12.0,24,100,200000,0],
['FOX','Fox Corp.','Communications',3234,0.23,6.0,24,200,300000,0],
['LUMN','Lumen Technologies','Communications',123,-2.34,18.0,24,50,100000,0],
['DISH','EchoStar Corp.','Communications',234,-1.56,15.0,24,50,100000,0],
// Real Estate
['AMT','American Tower','Real Estate',19234,-0.34,5.5,36,500,500000,0],
['PLD','Prologis Inc.','Real Estate',12234,0.23,5.5,36,500,500000,0],
['EQIX','Equinix Inc.','Real Estate',79234,0.45,5.5,36,500,500000,0],
['CCI','Crown Castle','Real Estate',10234,-0.56,6.0,36,500,500000,0],
['O','Realty Income','Real Estate',5434,-0.23,5.5,24,200,300000,0],
['WELL','Welltower Inc.','Real Estate',9634,0.34,5.5,36,300,400000,0],
['AVB','AvalonBay Communities','Real Estate',19234,0.23,5.5,36,500,500000,0],
['EQR','Equity Residential','Real Estate',6534,-0.12,5.5,36,300,400000,0],
['SPG','Simon Property Group','Real Estate',15234,0.45,6.0,36,500,500000,0],
['PSA','Public Storage','Real Estate',28234,0.34,5.5,36,500,500000,0],
// Utilities
['NEE','NextEra Energy','Utilities',7034,0.23,5.0,36,300,400000,0],
['DUK','Duke Energy','Utilities',9834,-0.12,5.0,36,300,400000,0],
['SO','Southern Company','Utilities',8034,0.08,5.0,36,300,400000,0],
['D','Dominion Energy','Utilities',4234,-0.23,5.0,36,200,300000,0],
['AEP','American Electric Power','Utilities',9134,0.12,5.0,36,300,400000,0],
['EXC','Exelon Corp.','Utilities',3934,-0.08,5.0,36,200,300000,0],
['XEL','Xcel Energy','Utilities',6134,0.15,5.0,36,200,300000,0],
['ED','Consolidated Edison','Utilities',9534,0.09,5.0,36,300,400000,0],
['WEC','WEC Energy Group','Utilities',9034,0.11,5.0,36,300,400000,0],
['ES','Eversource Energy','Utilities',5234,-0.34,5.0,36,200,300000,0],
// Materials
['LIN','Linde plc','Materials',44234,0.34,5.5,36,500,500000,0],
['APD','Air Products','Materials',28234,0.23,5.5,36,500,500000,0],
['SHW','Sherwin-Williams','Materials',34234,0.56,5.5,36,500,500000,0],
['ECL','Ecolab Inc.','Materials',22234,0.34,5.5,36,500,500000,0],
['NEM','Newmont Corp.','Materials',4834,0.78,7.0,24,200,300000,0],
['FCX','Freeport-McMoRan','Materials',4634,1.12,8.0,24,200,300000,0],
['NUE','Nucor Corp.','Materials',16234,0.34,6.0,24,500,500000,0],
['STLD','Steel Dynamics','Materials',13234,0.45,6.5,24,500,500000,0],
['ALB','Albemarle Corp.','Materials',8234,-0.78,8.5,24,300,400000,0],
['CF','CF Industries','Materials',8934,0.56,6.5,24,300,400000,0],
// ETFs & Indices
['SPY','SPDR S&P 500 ETF','ETF',55234,0.45,4.5,24,500,1000000,1],
['QQQ','Invesco QQQ Trust','ETF',47234,0.67,5.0,24,500,1000000,1],
['IWM','iShares Russell 2000','ETF',21234,0.34,5.0,24,500,500000,0],
['GLD','SPDR Gold Shares','ETF',19234,0.23,4.0,24,500,500000,0],
['SLV','iShares Silver Trust','ETF',2234,0.45,5.0,24,200,300000,0],
['USO','United States Oil Fund','ETF',7634,0.56,6.0,24,300,400000,0],
['TLT','iShares 20+ Year Treasury','ETF',9034,-0.34,4.0,36,300,400000,0],
['HYG','iShares iBoxx High Yield','ETF',7634,-0.12,4.5,36,300,400000,0],
['VNQ','Vanguard Real Estate ETF','ETF',8734,-0.23,4.5,36,300,400000,0],
['XLE','Energy Select Sector SPDR','ETF',9134,0.56,5.0,24,300,400000,0],
// Crypto-adjacent / Fintech
['COIN','Coinbase Global','Fintech',21234,2.34,14.0,24,500,500000,1],
['SQ','Block Inc.','Fintech',6834,1.12,11.0,24,300,400000,0],
['PYPL','PayPal Holdings','Fintech',7034,0.45,7.5,24,300,400000,0],
['V','Visa Inc.','Fintech',27234,0.34,5.5,24,500,500000,1],
['MA','Mastercard Inc.','Fintech',46234,0.45,5.5,24,500,500000,0],
['FIS','Fidelity National Info','Fintech',6334,-0.34,6.0,24,300,400000,0],
['FISV','Fiserv Inc.','Fintech',16234,0.56,6.0,24,500,500000,0],
['GPN','Global Payments','Fintech',9834,-0.23,6.5,24,300,400000,0],
['AFRM','Affirm Holdings','Fintech',5234,1.78,13.0,24,200,300000,0],
['SOFI','SoFi Technologies','Fintech',1023,0.89,12.0,24,100,200000,0],
// Automotive
['GM','General Motors','Automotive',4834,0.45,7.0,24,200,300000,0],
['F','Ford Motor Co.','Automotive',1223,-0.56,8.0,24,100,200000,0],
['RIVN','Rivian Automotive','Automotive',1234,-1.23,15.0,24,100,200000,0],
['LCID','Lucid Group','Automotive',323,-2.12,18.0,24,50,100000,0],
['NIO','NIO Inc.','Automotive',423,-1.45,16.0,24,50,100000,0],
['LI','Li Auto','Automotive',2234,0.78,12.0,24,100,200000,0],
['XPEV','XPeng Inc.','Automotive',834,-0.89,14.0,24,50,100000,0],
// Retail
['LULU','lululemon athletica','Retail',30234,-0.56,7.0,24,500,500000,0],
['TJX','TJX Companies','Retail',10834,0.34,5.5,24,500,500000,0],
['ROST','Ross Stores','Retail',14834,0.23,5.5,24,500,500000,0],
['ULTA','Ulta Beauty','Retail',38234,0.45,6.0,36,500,500000,0],
['GPS','Gap Inc.','Retail',2434,0.67,8.0,24,200,300000,0],
['ANF','Abercrombie & Fitch','Retail',16234,1.23,9.0,24,500,500000,0],
['PVH','PVH Corp.','Retail',9234,-0.34,7.0,24,300,400000,0],
['HBI','Hanesbrands','Retail',534,-0.78,12.0,24,50,100000,0],
// Food & Beverage
['KO','Coca-Cola Co.','Food & Bev',6334,0.12,5.0,24,200,300000,0],
['PEP','PepsiCo Inc.','Food & Bev',17234,-0.23,5.0,24,500,500000,0],
['MO','Altria Group','Food & Bev',4634,0.08,5.5,24,200,300000,0],
['PM','Philip Morris International','Food & Bev',9834,0.23,5.5,24,300,400000,0],
['STZ','Constellation Brands','Food & Bev',24234,0.34,5.5,36,500,500000,0],
['BUD','Anheuser-Busch InBev','Food & Bev',5934,-0.12,5.0,24,200,300000,0],
['TAP','Molson Coors','Food & Bev',5634,-0.23,5.5,24,200,300000,0],
['MNST','Monster Beverage','Food & Bev',5434,0.45,6.0,24,200,300000,0],
['GIS','General Mills','Food & Bev',6534,-0.34,5.0,24,200,300000,0],
['K','Kellanova','Food & Bev',8034,0.56,5.0,24,300,400000,0],
['HRL','Hormel Foods','Food & Bev',3134,-0.23,5.0,24,200,300000,0],
['CAG','Conagra Brands','Food & Bev',2634,-0.34,5.5,24,200,300000,0],
['CPB','Campbell Soup','Food & Bev',4534,-0.12,5.0,24,200,300000,0],
// Cloud / SaaS
['CRM','Salesforce Inc.','Cloud/SaaS',29234,0.89,7.5,24,500,500000,1],
['NOW','ServiceNow Inc.','Cloud/SaaS',87234,1.12,8.0,36,500,500000,1],
['SNOW','Snowflake Inc.','Cloud/SaaS',16234,0.78,10.0,24,500,500000,0],
['DDOG','Datadog Inc.','Cloud/SaaS',11234,0.89,10.5,24,500,500000,0],
['ZS','Zscaler Inc.','Cloud/SaaS',18234,0.67,10.0,24,500,500000,0],
['CRWD','CrowdStrike Holdings','Cloud/SaaS',34234,1.23,11.0,24,500,500000,0],
['PANW','Palo Alto Networks','Cloud/SaaS',32234,0.78,9.0,24,500,500000,0],
['FTNT','Fortinet Inc.','Cloud/SaaS',7034,0.56,8.5,24,300,400000,0],
['NET','Cloudflare Inc.','Cloud/SaaS',9834,1.12,11.0,24,300,400000,0],
['MDB','MongoDB Inc.','Cloud/SaaS',26234,0.89,10.5,24,500,500000,0],
['ESTC','Elastic N.V.','Cloud/SaaS',9834,0.67,9.5,24,300,400000,0],
['ZM','Zoom Video','Cloud/SaaS',6134,-0.34,8.0,24,200,300000,0],
['DOCU','DocuSign Inc.','Cloud/SaaS',8234,0.45,8.0,24,300,400000,0],
['HUBS','HubSpot Inc.','Cloud/SaaS',58234,0.78,8.5,36,500,500000,0],
['WDAY','Workday Inc.','Cloud/SaaS',26234,0.56,7.5,36,500,500000,0],
['VEEV','Veeva Systems','Cloud/SaaS',21234,0.45,7.0,36,500,500000,0],
['COUP','Coupa Software','Cloud/SaaS',3034,0.23,9.0,24,200,300000,0],
['TTD','The Trade Desk','Cloud/SaaS',8734,1.34,11.0,24,300,400000,0],
['RBLX','Roblox Corp.','Cloud/SaaS',3534,0.89,12.0,24,200,300000,0],
['U','Unity Software','Cloud/SaaS',1734,-0.67,11.0,24,100,200000,0],
];
for(const [symbol,name,sector,price,change,profit,duration,min,max,featured] of stockSeeds){
  const existing=await db.prepare('SELECT id FROM stocks WHERE symbol=?').bind(symbol).first();
  if(!existing){
    await db.prepare('INSERT INTO stocks(id,symbol,name,sector,current_price_cents,change_pct,profit_pct,duration_hours,min_amount_cents,max_amount_cents,featured) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),symbol,name,sector,price,change,profit,duration,min*100,max*100,featured).run();
  }
}
const root=resolve('build/worker-client');
const server=createServer(async(req,res)=>{
 try{
  if(req.url.startsWith('/api/')){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
   const response=await mf.dispatchFetch(base+req.url,{method:req.method,headers:req.headers,body:body.length?body:undefined});
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  const path=new URL(req.url,base).pathname;
  const file=resolve(root,'.'+(path==='/'?'/index.html':extname(path)?path:path+'.html'));
  if(!file.startsWith(root+require('node:path').sep)){res.writeHead(403).end();return;}
  const bytes=await readFile(file);
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'})[extname(file)] || 'application/octet-stream');res.end(bytes);
 }catch{res.writeHead(404).end('Page not found');}
});
await new Promise((r,j)=>{server.once('error',j);server.listen(8799,'localhost',r);});
console.log('Local demo ready: '+base+'/login');
console.log('Admin dashboard: '+base+'/admin');
console.log('');
console.log('User ID logins:');
console.log('  Admin   → User ID: admin.fhb     (password in .accounts.json)');
console.log('  Alice   → User ID: alice.fhb     (password in .accounts.json)');
console.log('  Bob     → User ID: bob.fhb       (password in .accounts.json)');
console.log('');
console.log('Alice starts with $1,000 fictional funds; Bob starts at $0.');
console.log('Full credentials in .accounts.json (gitignored).');
const close=async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await mf.dispose();process.exit(0);};
process.on('SIGINT',close);process.on('SIGTERM',close);
