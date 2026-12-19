import assert from 'node:assert/strict';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright-core');
const routes = (await readdir('app/pages/dashboard')).filter(name => name.endsWith('.html') && name !== 'kyc.html').map(name => name === 'index.html' ? '/dashboard' : '/dashboard/' + name.replace('.html', '')).sort();
const browser = await chromium.launch({headless:true});
const context = await browser.newContext();
const page = await context.newPage();
const errors = [];
let logoutCalls = 0;
page.on('pageerror', error => errors.push(error.message));
const fixtures = {
  user:{id:'test-user',name:'Navigation Test',email:'navigation@example.test',role:'customer',kyc_status:'approved',created_at:'2026-01-01'},
  accounts:[{id:'test-account',number:'FHB0000001',kind:'customer',status:'active',balance_cents:100000,currency:'USD',card_expiry:'12/28',routing_number:'041200100',daily_limit_cents:1000000}],
  notifications:[],unreadCount:0,transactions:[],nextOffset:null,stocks:[],trades:[],beneficiaries:[],scheduledTransfers:[],scheduled:[],emails:[],rates:[],base:'USD',updatedAt:'2026-12-19'
};
await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.pathname.startsWith('/api/')) {
    if(url.pathname === '/api/auth/logout') logoutCalls++;
    return route.fulfill({json:fixtures});
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1) + (extname(url.pathname) ? '' : '.html');
  try {
    const body = await readFile(resolve('build/worker-client', name));
    return route.fulfill({body,contentType:({'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml'})[extname(name)] || 'application/octet-stream'});
  } catch { return route.fulfill({status:404,body:'Not found'}); }
});
try {
  await mkdir('test-results',{recursive:true});
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:900});
    let expectedStyle;
    for (const path of routes) {
      await page.goto('http://dashboard.test'+path);
      await page.waitForFunction(() => document.querySelector('.dashboard-sidebar a[aria-current="page"]'));
      assert.equal(await page.locator('.dashboard-sidebar').count(),1,path);
      const links = await page.locator('.dashboard-sidebar a').evaluateAll(items=>items.map(a=>a.getAttribute('href')).filter(h=>h.startsWith('/dashboard')).sort());
      assert.deepEqual(links,routes,path);
      assert.equal(await page.locator('.dashboard-sidebar a[aria-current="page"]').getAttribute('href'),path);
      assert.equal(await page.locator('#sidebar-logout').count(),1,path);
      assert.equal(await page.locator('.dashboard-tabs').count(),1,path);
      const css = await page.locator('.dashboard-sidebar').evaluate(el=>{const s=getComputedStyle(el);return [s.width,s.padding,s.fontFamily,s.fontSize,s.gap];});
      if (!expectedStyle) expectedStyle=css;
      assert.deepEqual(css,expectedStyle,path);
      if (width >= 760) {
        const sidebarBox = await page.locator('.dashboard-sidebar').boundingBox();
        const mainBox = await page.locator('main').boundingBox();
        assert.ok(mainBox.x >= sidebarBox.x + sidebarBox.width, path + ': content must not sit behind the menu');
      }
      if (width < 760) {
        assert.equal(await page.locator('.dashboard-sidebar').evaluate(el=>el.inert),true);
        await page.locator('#mobile-menu-btn').click();
        assert.equal(await page.locator('#mobile-menu-btn').getAttribute('aria-expanded'),'true');
        await page.locator('#sidebar-logout').scrollIntoViewIfNeeded();
        assert.ok(await page.locator('#sidebar-logout').isVisible());
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#mobile-menu-btn').getAttribute('aria-expanded'),'false');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'mobile-menu-btn');
        await page.locator('#mobile-menu-btn').click();
        await page.locator('.dashboard-nav-close').click();
        assert.equal(await page.locator('#mobile-menu-btn').getAttribute('aria-expanded'),'false');
      }
    }
    await page.goto('http://dashboard.test/dashboard/emails');
    if(width < 760) {
      await page.locator('#mobile-menu-btn').click();
      await page.waitForFunction(() => Math.abs(document.querySelector('.dashboard-sidebar').getBoundingClientRect().x) < 1);
    }
    await page.screenshot({path:`test-results/dashboard-menu-${width}.png`});
  }
  await page.locator('.dashboard-sidebar a[href="/dashboard/statement"]').click();
  await page.waitForURL('**/dashboard/statement');
  await page.locator('#mobile-menu-btn').click();
  await page.locator('#sidebar-logout').click();
  await page.waitForURL('**/login');
  assert.equal(logoutCalls,1);
  assert.deepEqual(errors,[]);
  console.log(`PASS: ${routes.length} pages at desktop/mobile sizes; shared links/styles, active states, drawer, Escape/focus, cross-page navigation and sign-out.`);
} finally { await browser.close(); }
