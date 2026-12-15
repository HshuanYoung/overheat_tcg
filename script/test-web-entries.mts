// Run after npm run build:client. Everything below uses local files and loopback.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import express from 'express';
import { registerWebRoutes } from '../server/webRoutes.ts';
import { webPages } from '../src/lib/webPages.ts';
import { webFetch } from '../src/auth.ts';
import { checkWebSession, managementDestination } from '../src/webSession.ts';
import { applyCardQuantity } from '../src/lib/webInventory.ts';

const oldCollection = { rare: 3, common: 4 };
assert.deepEqual(applyCardQuantity(oldCollection, 'rare', 0, -1), { common: 4 });
assert.deepEqual(applyCardQuantity(oldCollection, 'rare', 7, 1), { common: 4, rare: 7 });
assert.deepEqual(applyCardQuantity(oldCollection, 'rare', undefined, -1), { common: 4, rare: 2 });

const dist = process.argv[2] || 'dist';
const read = (file: string) => readFileSync(join(dist, file), 'utf8');
const home = read('index.html');
const management = read('web/index.html');
const oldLinks = ['/battle', '/battle/test', '/practice', '/sandbox', '/friend-match', '/history', '/bug-cup'];
assert.match(home, /id="hero-btn-download"/);
assert.equal(home.match(/href="\/web\/"/g)?.length, 3);
assert.equal(home.match(/href="\/issues\/"/g)?.length, 2);
assert.match(home, /id="nav-issues" href="\/issues\/"[^>]*\bhidden\b/);
assert.match(home, /id="mobile-nav-issues" href="\/issues\/"[^>]*\bhidden\b/);
assert.doesNotMatch(home, /hsyoung\.icu|id="root"/);
assert.match(home, /id="nav-rulebook"[^]*id="nav-login"[^]*id="nav-register"/);
assert.match(home, /data-mobile-action="rulebook"[^]*id="mobile-nav-login"[^]*id="mobile-nav-register"/);
assert.match(home, /<dialog id="account-dialog"/);
assert.match(home, /src="\/assets\/account-[^"]+\.js"/);
assert.doesNotMatch(home, /showcase\/account\.ts|vendor-react/);
assert.doesNotMatch(management, /<form|type="password"|登录网页管理|vendor-react/);
for (const path of ['/store', '/deck-builder?id=42', '/collection/index.html?tab=DECKS#card', '/ai-pair/',
  '/issues/', '/issues/?id=42', '/issues/index.html?id=42#reply']) {
  assert.equal(managementDestination(path), path);
}
for (const path of [null, '', '/battle', '/web/../api', '//example.invalid/store', 'https://example.invalid/store', '/store\\foo']) {
  assert.equal(managementDestination(path), '/web/');
}
assert.match(management, /id="root"/);
assert.match(management, /src="\/assets\/index-/);
const data = read('showcase/data.js');
assert.match(data, /\/api\/downloads\/overheat-Windows\.zip/);
assert.match(data, /\/api\/downloads\/overheat-Android\.apk/);
assert.doesNotMatch(data + read('showcase/app.js'), /hsyoung\.icu|即将开放/);
const fallback = home.match(/<script>([^]*?)<\/script>/)?.[1];
assert(fallback);
function redirect(pathname: string) {
  let target = '';
  runInNewContext(fallback!, { location: {
    pathname, search: '?id=42', hash: '#card',
    replace(url: string) { target = url; }
  } });
  return target;
}
for (const page of [...webPages, '/ai-pair']) {
  assert.equal(read(page.slice(1) + '/index.html'), management);
  for (const path of [page, page + '/']) assert.equal(redirect(path), page + '/index.html?id=42#card');
}
for (const path of ['/', '/web/index.html', '/api/user/profile', ...oldLinks]) assert.equal(redirect(path), '');
for (const asset of readdirSync(join(dist, 'assets')).filter(name => name.endsWith('.js'))) {
  assert.doesNotMatch(read('assets/' + asset), /socket\.io|\/api\/games|\/api\/bug-cup|\/api\/sandbox|\/battle\/|\/friend-match|\/practice|\/sandbox|hsyoung\.icu/, asset);
}

const app = express();
registerWebRoutes(app, dist);
app.use(express.static(dist));
app.get('/expired', (_req, res) => res.status(401).end());
app.get('/forbidden', (_req, res) => res.status(403).end());
app.get('/api/user/profile', (req, res) => {
  if (req.headers.authorization === 'Bearer current') return res.json({ uid: 'test' });
  if (req.headers.authorization === 'Bearer offline') return res.status(503).end();
  return res.status(401).end();
});
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const site = 'http://127.0.0.1:' + address.port;
  for (const page of ['/', '/index.html', ...webPages, '/web/', '/collection?tab=DECKS', '/deck-builder?id=42', '/ai-pair/', '/issues/?id=42']) {
    const response = await fetch(site + page);
    assert.equal(response.status, 200, page);
    assert.equal(await response.text(), page === '/' || page === '/index.html' ? home : management);
  }
  for (const path of [...oldLinks, '/showcase/missing.png', '/api/missing']) {
    assert.equal((await fetch(site + path)).status, 404, path);
  }
  for (const [, path] of (home + management).matchAll(/(?:src|href)="(\/(?:showcase|assets)\/[^"]+)"/g)) {
    assert.equal((await fetch(site + path, { method: 'HEAD' })).status, 200, path);
  }
  const storage = new Map([['token', 'current'], ['user', '{"uid":"test"}']]);
  const events = new EventTarget();
  let expired = 0;
  events.addEventListener('web-session-expired', () => expired++);
  Object.defineProperty(globalThis, 'window', { value: events, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: {
    getItem: (key: string) => storage.get(key),
    removeItem: (key: string) => storage.delete(key)
  }, configurable: true });
  const current = { headers: { Authorization: 'Bearer current' } };
  assert.equal((await checkWebSession(site)).state, 'active');
  storage.set('token', 'offline');
  assert.equal((await checkWebSession(site)).state, 'unavailable');
  assert.equal(storage.get('token'), 'offline');
  storage.set('token', 'previous');
  const pending = checkWebSession(site);
  storage.set('token', 'current');
  assert.equal((await pending).state, 'changed');
  assert.equal(storage.get('token'), 'current');
  await webFetch(site + '/expired', { headers: { Authorization: 'Bearer previous' } });
  await webFetch(site + '/forbidden', current);
  assert.equal(expired, 0);
  assert.equal(storage.size, 2);
  await webFetch(site + '/expired', current);
  assert.equal(expired, 1);
  assert.equal(storage.size, 0);
  assert.equal((await checkWebSession(site)).state, 'guest');
  for (const [token, user] of [['previous', '{"uid":"test"}'], ['current', '{"uid":"other"}'], ['current', 'invalid']]) {
    storage.set('token', token);
    storage.set('user', user);
    assert.equal((await checkWebSession(site)).state, 'expired');
    assert.equal(storage.size, 0);
  }
  console.log('PASS: public sign-in, management entry, return URLs, SPA fallback, battle exclusion and session checks');
} finally {
  server.close();
  server.closeAllConnections();
}
