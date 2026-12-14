// Isolated loopback integration for both the website and the Python dashboard.
// No database, JWT, production config, or existing models are loaded here.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { ModelStore, checkPublishedInference, currentRules } from '../server/ai/modelStore';
import { registerAiRoutes } from '../server/ai/publishRoutes';
import { LOCAL_POLICY_FEATURES, LOCAL_POLICY_FORMAT, LOCAL_POLICY_WIDTH, parseLocalPolicy } from '../server/ai/localPolicy';
import { decodeDeckShareCode } from '../src/lib/deckShareCode';
import { clientCards } from '../server/client_card_index';

const directory = mkdtempSync(join(tmpdir(), 'oh-ai-test-'));
const store = new ModelStore(directory);
const app = express();
const cards = decodeDeckShareCode('GihIjIjYAl8uKH2gEywlFmGYAA', clientCards.map(([ref]) => ref));
const admin = randomUUID(), player = randomUUID();
let session = 1, role = 'ADMIN';
registerAiRoutes(app, {
  store,
  authenticate: async (req, res) => {
    const userId = req.get('Authorization')?.slice(7);
    if (userId !== admin && userId !== player) {
      res.status(401).end();
      return null;
    }
    return { userId, role: userId === admin ? role : 'PLAYER', sessionVersion: session };
  },
  account: async id => ({ role: id === admin ? role : 'PLAYER', session_version: session }),
  cards: async () => [{ cards }, { cards: JSON.stringify(cards) }, { cards: [] }],
});
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert(address && typeof address !== 'string');
const url = 'http://127.0.0.1:' + address.port;
function request(path: string, token: string, data?: object) {
  return fetch(url + '/api/ai/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
  });
}
async function pair(id: string) { return (await (await request('pair', id, {})).json()).token; }
function close() {
  server.close();
  server.closeAllConnections();
  rmSync(directory, { recursive: true, force: true });
}
const token = await pair(admin);
if (process.argv.includes('--serve')) {
  console.log(JSON.stringify({ url, token }));
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
} else {
  try {
    const model = {
      format: LOCAL_POLICY_FORMAT, width: LOCAL_POLICY_WIDTH, features: LOCAL_POLICY_FEATURES, updates: 1,
      weights: new Array((LOCAL_POLICY_FEATURES.length + 2) * LOCAL_POLICY_WIDTH).fill(0),
    };
    const report = { overall: { wins: 440, games: 800 }, unseen: { wins: 220, games: 400 }, stable: true };
    const payload = { requestId: randomUUID(), expectedActive: null, model, rulesHash: currentRules, report };
    const preferred = parseLocalPolicy(model);
    preferred.weights[LOCAL_POLICY_FEATURES.indexOf('move_play')] = 1;
    preferred.weights[LOCAL_POLICY_FEATURES.length + 1] = 10;
    assert.equal(checkPublishedInference(parseLocalPolicy(model)), 1007);
    assert.equal(checkPublishedInference(preferred), 41);
    const invalid = parseLocalPolicy(model);
    invalid.weights[0] = NaN;
    assert.throws(() => checkPublishedInference(invalid), /推理失败/);
    // Interrupt publication between writing the model and opening it again.
    // No selected version or receipt may be committed for an unreadable blob.
    class InterruptedRead extends ModelStore {
      override model(id: string) {
        writeFileSync(join(this.directory, id + '.json'), 'unreadable');
        return super.model(id);
      }
    }
    const interrupted = new InterruptedRead(join(directory, 'interrupted'));
    assert.throws(() => interrupted.change('publish', payload, admin), /校验失败/);
    assert.equal(new ModelStore(interrupted.directory).active, null);
    assert.equal(interrupted.status(payload.requestId).published, undefined);
    assert.equal((await request('status', admin)).status, 401);
    assert.equal((await request('pair', token, {})).status, 401);
    assert.equal((await request('rollback', token, { expectedActive: null, requestId: randomUUID() })).status, 409);
    assert.equal((await request('publish', token, { junk: 'x'.repeat(300_000) })).status, 413);
    assert.deepEqual(await (await request('version', '')).json(), { active: null, fairFallback: false });
    const read = await pair(player);
    assert.equal((await request('publish', read, payload)).status, 403);
    const decks = await (await request('decks', read)).json();
    assert.equal(decks.invalid, 1);
    assert.equal(decks.duplicates, 1);
    assert.equal(decks.decks[0].length, 50);
    role = 'PLAYER';
    assert.equal((await request('publish', token, payload)).status, 403);
    role = 'ADMIN';
    assert.equal((await request('publish', token, { ...payload, rulesHash: 'wrong' })).status, 409);
    for (const invalid of [
      { model: { ...model, weights: [0] } }, { model: { ...model, script: 'forbidden' } },
      { report: { ...report, overall: { wins: 2, games: 2 }, unseen: { wins: 2, games: 2 } } },
      { report: { ...report, stable: false } }, { report: { ...report, unseen: { wins: 219, games: 400 } } },
      { report: { ...report, overall: { wins: 439, games: 800 } } },
    ]) assert.equal((await request('publish', token, { ...payload, ...invalid })).status, 422);
    assert.equal(store.active, null);
    const first = await (await request('publish', token, payload)).json();
    assert.match(first.active, /^[a-f0-9]{64}$/);
    assert.equal(first.previous, 'baseline');
    assert.equal((await request('publish', token, payload)).status, 200);
    assert.equal((await request('publish', token, { ...payload, expectedActive: first.active })).status, 409);
    assert.equal((await request('publish', token, { ...payload, requestId: randomUUID() })).status, 409);
    const initialRollback = await (await request('rollback', token, {
      expectedActive: first.active, requestId: randomUUID(),
    })).json();
    assert.equal(initialRollback.active, 'baseline');
    assert.equal(initialRollback.fairFallback, true);
    assert.equal((await (await request('rollback', token, {
      expectedActive: initialRollback.active, requestId: randomUUID(),
    })).json()).active, first.active);
    session++;
    assert.equal((await request('status', token)).status, 401);
    const expired = await pair(admin);
    const originalNow = Date.now;
    try {
      Date.now = () => originalNow() + 31 * 60_000;
      assert.equal((await request('publish', expired, payload)).status, 401);
    } finally { Date.now = originalNow; }
    const replaced = await pair(admin);
    const secondToken = await pair(admin);
    assert.equal((await request('status', replaced)).status, 401);
    assert.equal((await (await request('status?requestId=' + payload.requestId, secondToken)).json()).published, first.active);
    const second = await (await request('publish', secondToken, {
      ...payload, expectedActive: first.active, model: { ...preferred, updates: 2 }, requestId: randomUUID(),
    })).json();
    assert.equal(second.previous, first.active);
    assert.notEqual(second.active, first.active);
    const restarted = new ModelStore(directory);
    assert.equal(restarted.active, second.active);
    assert.equal(restarted.model(first.active)?.updates, 1);
    assert.equal(checkPublishedInference(restarted.model(second.active)!), 41);
    const undo = { expectedActive: second.active, requestId: randomUUID() };
    assert.equal((await (await request('rollback', secondToken, undo)).json()).active, first.active);
    assert.equal((await (await request('rollback', secondToken, undo)).json()).active, first.active);
    writeFileSync(join(directory, second.active + '.json'), 'corrupt');
    assert.equal((await request('rollback', secondToken, { expectedActive: first.active, requestId: randomUUID() })).status, 409);
    writeFileSync(join(directory, first.active + '.json'), 'corrupt');
    assert.equal(new ModelStore(directory).status().fairFallback, true);
    writeFileSync(join(directory, 'registry.json'), 'corrupt');
    const broken = new ModelStore(directory);
    assert.equal(broken.active, 'baseline');
    assert.throws(() => broken.change('publish', payload, admin), /发布记录不可读/);
    console.log('PASS: grant scope, decks, report thresholds, model checks, publication, receipts, restart and rollback');
  } finally { close(); }
}
