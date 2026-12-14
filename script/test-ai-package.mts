// Run after a production build. An optional directory argument accepts an
// isolated tree with dist/ and server/index.js. Do not execute the DB bootstrap.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import express from 'express';
import { registerAiRoutes } from '../server/ai/publishRoutes.ts';
import { ModelStore, currentRules } from '../server/ai/modelStore.ts';
import { expressStaticCompressed } from '../src/lib/staticCompression.ts';

const root = process.argv[2];
const dist = resolve(root || '.', 'dist');
const entry = resolve(root || 'build', 'server/index.js');
const requireFromServer = createRequire(entry);
const serverCode = readFileSync(entry, 'utf8');
assert(serverCode.includes(currentRules), 'Rebuild the backend with the current policy and card rules');
assert(serverCode.includes('"/api/ai"') && serverCode.includes('"/ai-pair"'));
const dependencies = JSON.parse(readFileSync('package.json', 'utf8')).dependencies;
for (const [, module] of serverCode.matchAll(/^import .*? from "([^"]+)"/gm)) {
  if (isBuiltin(module)) continue;
  assert(dependencies[module], 'Missing production dependency ' + module);
  requireFromServer.resolve(module);
}
const html = readFileSync(join(dist, 'web/index.html'), 'utf8');
assert.notEqual(readFileSync(join(dist, 'index.html'), 'utf8'), html);
assert.equal(readFileSync(join(dist, 'ai-pair/index.html'), 'utf8'), html);
const assets = readdirSync(join(dist, 'assets'));
const pair = assets.find(file => /^AiPair-.*\.js$/.test(file));
const management = assets.find(file => /^App-.*\.js$/.test(file));
const main = /src="\/assets\/(index-[^"]+\.js)"/.exec(html)?.[1];
assert(pair && main && management);
const gate = readFileSync(join(dist, 'assets', main), 'utf8');
assert(gate.includes(management) && !gate.includes(pair), 'Pairing should load through the authenticated app');
const js = readFileSync(join(dist, 'assets', management), 'utf8');
assert(js.includes('/ai-pair') && js.includes(pair), 'Management app does not load the pairing page');
const pairCode = readFileSync(join(dist, 'assets', pair));
assert(pairCode.includes('/api/ai/pair'));
for (const file of ['ai-pair/index.html', 'assets/' + main, 'assets/' + management, 'assets/' + pair]) {
  const path = join(dist, file), bytes = readFileSync(path);
  assert.deepEqual(brotliDecompressSync(readFileSync(path + '.br')), bytes);
  assert.deepEqual(gunzipSync(readFileSync(path + '.gz')), bytes);
}
const app = express();
const directory = mkdtempSync(join(tmpdir(), 'oh-ai-site-test-'));
registerAiRoutes(app, {
  store: new ModelStore(directory), publicDir: dist,
  authenticate: async (_req, res) => { res.status(401).end(); return null; },
  account: async () => undefined, cards: async () => [],
});
app.use(expressStaticCompressed(dist));
app.use(express.static(dist));
app.use('/standalone', express.static(dist));
app.use(express.json());
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const site = 'http://127.0.0.1:' + address.port;
  for (const path of ['/ai-pair', '/ai-pair/', '/standalone/ai-pair']) {
    const response = await fetch(site + path);
    assert.equal(response.status, 200);
    if (path === '/ai-pair') assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), html);
  }
  assert.deepEqual(Buffer.from(await (await fetch(site + '/assets/' + pair)).arrayBuffer()), pairCode);
  assert.equal((await fetch(site + '/api/ai/pair', { method: 'POST' })).status, 401);
  assert.equal((await fetch(site + '/api/ai/version')).status, 200);
  console.log('PASS: production dependencies, rule fingerprint, SPA + directory index, compressed assets and pairing routes');
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(directory, { recursive: true, force: true });
}
