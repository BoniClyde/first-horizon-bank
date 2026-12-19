import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

const output = resolve('build/worker-client');
await mkdir(output, { recursive: true });

// Copy all public assets
await cp('public', output, {
  recursive: true,
  filter: (source) => !source.endsWith('_routes.json'),
});

// Register ts-node/esm or use a simple TS-to-JS compilation approach
// Since pages.server.ts is simple, we transpile it inline using the
// already-built server bundle if available, otherwise fall back to
// reading the TypeScript source directly and running it via tsx/ts-node.

// Strategy: use the compiled server build if it exists, otherwise
// parse pages.server.ts with a regex that handles both resolvePage and resolveMarketingPage,
// then do the assembly ourselves.

const pagesSource = await readFile('app/pages.server.ts', 'utf8');

// Extract all route registrations: both resolvePage and resolveMarketingPage
const routePattern = /"([^"]+)":\s*resolve(?:Marketing)?Page\("([^"]+)"(?:,\s*"[^"]*")?\)/g;
const routes = [...pagesSource.matchAll(routePattern)];

if (!routes.length) throw new Error('No client routes found in pages.server.ts');

// Load shared templates for assembly
const headerTemplate = await readFile('app/template-header.html', 'utf8').catch(() => '');
const footerTemplate = await readFile('app/template-footer.html', 'utf8').catch(() => '');

const dashboardPartials = Object.fromEntries(await Promise.all([
  ['DASHBOARD_SIDEBAR', 'dashboard-sidebar.html'],
  ['DASHBOARD_MOBILE_HEADER', 'dashboard-mobile-header.html'],
  ['DASHBOARD_TABS', 'dashboard-tabs.html'],
].map(async ([key, file]) => [key, await readFile(resolve('app/partials', file), 'utf8')])));

const TITLE_CLOSE = '</title>';
const headerBeforeTitle = headerTemplate.substring(0, headerTemplate.indexOf(TITLE_CLOSE));
const headerAfterTitle  = headerTemplate.substring(headerTemplate.indexOf(TITLE_CLOSE) + TITLE_CLOSE.length);

// Determine which routes use marketing assembly vs raw copy
// Marketing pages are those using resolveMarketingPage
const marketingPattern = /"([^"]+)":\s*resolveMarketingPage\("([^"]+)"(?:,\s*"([^"]*)")?\)/g;
const marketingRoutes = new Map(
  [...pagesSource.matchAll(marketingPattern)].map(([, route, file, title]) => [route, { file, title: title || '' }])
);

let count = 0;
for (const [, route, file] of routes) {
  const target = resolve(output, route === '/' ? 'index.html' : `${route.slice(1)}.html`);
  await mkdir(dirname(target), { recursive: true });

  const isMarketing = marketingRoutes.has(route);

  if (isMarketing && headerTemplate && footerTemplate) {
    // Assemble from templates + unique content
    const full = await readFile(resolve('app', file), 'utf8');

    // Extract page title
    const titleStart = full.indexOf('<title>');
    const titleEnd   = full.indexOf('</title>');
    const pageTitle  = (titleStart >= 0 && titleEnd > titleStart)
      ? full.substring(titleStart + 7, titleEnd).trim()
      : (marketingRoutes.get(route)?.title || route);

    // Find where unique content starts (after the shared nav/header ends)
    const CONTENT_MARKER = 'id="main"';
    const contentStart = full.indexOf(CONTENT_MARKER);

    // Find where footer begins
    const FOOTER_MARKER = '<footer class="footer';
    const footerIdx = full.indexOf(FOOTER_MARKER);

    if (contentStart >= 0 && footerIdx > contentStart) {
      // Build from marker back to find the opening tag
      const markerPos = full.lastIndexOf('<', contentStart);
      const uniqueContent = full.substring(markerPos, footerIdx);
      const assembled = headerBeforeTitle + pageTitle + TITLE_CLOSE + headerAfterTitle
        + uniqueContent
        + footerTemplate;
      await writeFile(target, assembled);
    } else {
      // Fallback: write the full file as-is
      await writeFile(target, full);
    }
  } else {
    // Dashboard, login, admin — copy as-is
    const html = await readFile(resolve('app', file), 'utf8');
    await writeFile(target, html.replace(/<!-- (DASHBOARD_[A-Z_]+) -->/g,
      (marker, key) => dashboardPartials[key] ?? marker));
  }
  count++;
}

await writeFile(
  resolve(output, '404.html'),
  '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page not found</title><h1>Page not found</h1><a href="/">Return home</a></html>'
);
console.log(`Built ${count} client pages for Cloudflare Workers (${marketingRoutes.size} assembled from shared templates).`);
