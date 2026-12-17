import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const output = resolve('build/worker-client');
await mkdir(output, { recursive: true });
await cp('public', output, {
  recursive: true,
  filter: (source) => !source.endsWith('_routes.json'),
});
const source = await readFile('app/pages.server.ts', 'utf8');
const routes = [...source.matchAll(/"([^"]+)": resolvePage\("([^"]+)"\)/g)];
if (!routes.length) throw new Error('No client routes found');
for (const [, route, file] of routes) {
  const target = resolve(output, route === '/' ? 'index.html' : `${route.slice(1)}.html`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await readFile(resolve('app', file)));
}
await writeFile(resolve(output, '404.html'), '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page not found</title><h1>Page not found</h1><a href="/">Return home</a></html>');
console.log(`Built ${routes.length} client pages for Cloudflare Workers.`);

