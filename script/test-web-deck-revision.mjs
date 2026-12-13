// Node 24: node --import tsx script/test-web-deck-revision.mjs
// Exercise the actual four Express handlers on loopback, with an in-memory
// SQL database. BEGIN IMMEDIATE serializes writers more strictly than MariaDB.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { registerWebDeckRoutes } from '../server/deck_revision.ts';
import { clientDeck } from '../server/client_library.ts';

const sql = new DatabaseSync(':memory:');
sql.exec('CREATE TABLE decks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, ' +
  'cards TEXT NOT NULL, created_at INTEGER, updated_at INTEGER)');
const load = id => sql.prepare('SELECT * FROM decks WHERE id = ?').get(id);
let queue = Promise.resolve(), failReadback = false;
let starts = 0, releases = 0, writes = 0;
const pool = {
  async query(statement, args) {
    assert.match(statement, /FROM decks WHERE user_id = \?$/);
    return sql.prepare(statement).all(...args);
  },
  async getConnection() {
    const previous = queue;
    const { promise, resolve } = Promise.withResolvers();
    queue = promise;
    await previous;
    let locked, changed = false;
    return {
      async beginTransaction() { starts++; sql.exec('BEGIN IMMEDIATE'); },
      async query(statement, args) {
        if (statement.startsWith('SELECT')) {
          assert.match(statement, /WHERE id = \? AND user_id = \? FOR UPDATE$/);
          if (changed && failReadback) throw new Error('private DB failure');
          const rows = sql.prepare(statement.replace(/ FOR UPDATE$/, '')).all(...args);
          locked = rows.length ? args : undefined;
          return rows;
        }
        if (!statement.startsWith('INSERT INTO decks')) {
          assert.match(statement, /^(UPDATE decks|DELETE FROM decks).*WHERE id = \? AND user_id = \?$/);
          assert.deepEqual(args.slice(-2), locked);
        }
        changed = true;
        writes++;
        return sql.prepare(statement).run(...args);
      },
      async commit() { sql.exec('COMMIT'); },
      async rollback() { sql.exec('ROLLBACK'); },
      async release() { releases++; resolve(); }
    };
  }
};

const app = express();
app.use(express.json());
const repaired = [];
registerWebDeckRoutes(app, pool, async (req, res) => {
  const userId = req.headers.authorization;
  if (userId === 'A' || userId === 'B') return { userId };
  res.status(401).json({ error: 'Unauthorized' });
  return null;
}, async (user, id) => {
  assert.equal(load(id), undefined);
  assert.equal(starts, releases);
  repaired.push([user.userId, id]);
});
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port + '/api/user/decks';
async function request(method, who, expected, id = '', data) {
  const res = await fetch(url + (id ? '/' + id : ''), {
    method, headers: { 'Content-Type': 'application/json', Authorization: who },
    body: JSON.stringify(data), signal: AbortSignal.timeout(5000)
  });
  const result = await res.json();
  assert.ok([expected].flat().includes(res.status), method + ' HTTP ' + res.status);
  if (!res.ok) assert.ok(result.error && !result.error.includes('private'));
  return result;
}
const revisionOf = row => createHash('sha256').update(JSON.stringify([row.id, row.name, row.cards])).digest('hex');
const revisionMatches = (id, revision) => {
  const row = load(id);
  assert.match(revision, /^[0-9a-f]{64}$/);
  assert.equal(revision, revisionOf(row));
  assert.equal(revision, clientDeck(row, 0, {}).revision);
};
const now = Date.now;
const millis = now();
Date.now = () => millis;
try {
  const cards = [{ id: '102050085:U' }, { id: '102050090:SR:adjusted', skinEnabled: true }, { id: '102050085:PR' }];
  const data = { name: '同毫秒', cards, userId: 'B' };
  await request('POST', 'invalid', 401, '', data);
  const created = await request('POST', 'A', 200, '', data);
  const { id } = created;
  assert.equal(load(id).user_id, 'A');
  revisionMatches(id, created.revision);
  const [deck] = (await request('GET', 'A', 200)).decks;
  assert.deepEqual(deck, { id, name: data.name, cards, createdAt: millis, updatedAt: millis, revision: created.revision });
  assert.deepEqual((await request('GET', 'B', 200)).decks, []);
  for (const method of ['PUT', 'DELETE']) {
    await request(method, 'B', 404, id, { ...data, userId: 'A', revision: created.revision });
    await request(method, 'A', 404, 'missing', data);
    await request(method, 'A', 400, id, { ...data, revision: null });
    await request(method, 'A', 400, id, { ...data, revision: '' });
  }
  assert.equal(writes, 1);

  // A client save changes only the skin. The Web editor still holds the old list.
  const skinOnly = cards.map(({ id }) => ({ id }));
  sql.prepare('UPDATE decks SET cards = ? WHERE id = ? AND user_id = ?').run(JSON.stringify(skinOnly), id, 'A');
  const client = clientDeck(load(id), 0, {});
  assert.notEqual(client.revision, created.revision);
  for (const method of ['PUT', 'DELETE']) {
    await request(method, 'A', 409, id, { ...data, revision: created.revision });
  }
  assert.equal(writes, 1);
  assert.deepEqual(repaired, []);
  const reversed = await request('PUT', 'A', 200, id, { ...data, cards: skinOnly.toReversed(), revision: client.revision });
  assert.ok(reversed.success);
  assert.notEqual(reversed.revision, client.revision);
  revisionMatches(id, reversed.revision);
  await request('DELETE', 'A', 409, id, { revision: client.revision });
  const beforeRename = load(id);
  const names = await Promise.all(['并发一', '并发二'].map(name =>
    request('PUT', 'A', [200, 409], id, { name, revision: reversed.revision })));
  assert.equal(names.filter(r => r.success).length, 1);
  assert.equal(names.filter(r => r.error).length, 1);
  const winner = names.find(r => r.success);
  assert.notEqual(winner.revision, reversed.revision);
  revisionMatches(id, winner.revision);
  assert.equal(load(id).cards, beforeRename.cards);
  assert.equal(load(id).updated_at, millis);
  assert.equal(load(id).user_id, 'A');
  assert.equal(writes, 3);
  failReadback = true;
  await request('PUT', 'A', 500, id, { name: '未提交', revision: winner.revision });
  failReadback = false;
  revisionMatches(id, winner.revision);
  await request('DELETE', 'A', 200, id, { revision: winner.revision });
  await request('DELETE', 'A', 404, id, { revision: winner.revision });
  assert.deepEqual(repaired, [['A', id]]);
  console.log('PASS Web/client revisions, ownership, same-ms skins/order/name, concurrent writes, rollback and guarded deletion');

  // Legacy requests carry no revision, and DELETE often has no body.
  const legacy = await request('POST', 'B', 200, '', { name: '空卡组' });
  revisionMatches(legacy.id, legacy.revision);
  assert.equal(load(legacy.id).cards, '[]');
  const old = await request('PUT', 'B', 200, legacy.id, data);
  revisionMatches(legacy.id, old.revision);
  assert.deepEqual(JSON.parse(load(legacy.id).cards), cards);
  const oversized = JSON.stringify([{ id: cards[0].id, oldData: 'x'.repeat(262144) }]);
  sql.prepare('UPDATE decks SET cards = ? WHERE id = ?').run(oversized, legacy.id);
  const [repairable] = (await request('GET', 'B', 200)).decks;
  assert.equal(repairable.revision, revisionOf(load(legacy.id)));
  assert.deepEqual(repairable.cards, JSON.parse(oversized));
  await request('PUT', 'B', 200, legacy.id, { ...data, revision: repairable.revision });
  await request('DELETE', 'B', 200, legacy.id);
  assert.deepEqual(repaired, [['A', id], ['B', legacy.id]]);
  assert.equal(starts, releases);
  console.log('PASS old requests without revision, oversized Web recovery, post-commit tournament repair');
} finally {
  Date.now = now;
  await new Promise(resolve => server.close(resolve));
  sql.close();
}
