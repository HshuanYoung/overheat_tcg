// node script/build-client-auth.mjs && node script/test-client-deck-save.mjs
// Node 24, loopback HTTP + an isolated in-memory SQL database. No credentials
// or production DB driver are loaded. BEGIN IMMEDIATE models the row locks
// with a stricter single-writer lock; it does not benchmark MariaDB isolation.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';

const require = createRequire(import.meta.url);
const { createClientAuth } = require('../build/p4/auth.cjs');
assert.ok(!require.cache[require.resolve('mariadb')] && !require.cache[require.resolve('dotenv')]);
const sql = new DatabaseSync(':memory:');
sql.exec(`
  CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, email TEXT, display_name TEXT, password_hash TEXT, session_version INTEGER DEFAULT 0);
  CREATE TABLE decks (id TEXT PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, cards TEXT NOT NULL,
    created_at INTEGER, updated_at INTEGER, is_favorite INTEGER DEFAULT 0);
  CREATE TABLE user_cards (user_id TEXT, card_id TEXT, rarity TEXT, quantity INTEGER);`);
const random = () => randomBytes(16).toString('hex');
const password = random();
const hash = await bcrypt.hash(password, 4);
for (const user of ['testerA', 'testerB']) {
  sql.prepare('INSERT INTO users VALUES (?,?,?,?,?,0)').run(user, user, '', user, hash);
}
const device = random();
let time = Date.now();
const adjusted = '102050090:SR:adjusted';
const original = '102050090:SR';
const legacyCards = JSON.stringify(['102050085:U', { id: '102050085:PR', skinEnabled: true }, { uniqueId: adjusted }]);
sql.prepare('INSERT INTO decks VALUES (?,?,?,?,?,?,?)').run('web-1', 'testerA', '网页卡组', legacyCards, time, time, 1);
sql.prepare('INSERT INTO user_cards VALUES (?,?,?,?)').run('testerA', '102050090', 'SR', 1);
const owned = () => sql.prepare('SELECT * FROM user_cards').all();
const row = id => sql.prepare('SELECT * FROM decks WHERE id=?').get(id);
const originalInventory = owned();
let beforeInventory;
let queue = Promise.resolve();
let transactions = 0, releases = 0, mutations = 0;
const pool = {
  async query(statement, args) {
    assert.match(statement, /^SELECT /);
    return sql.prepare(statement).all(...args);
  },
  async getConnection() {
    const previous = queue;
    let unlock;
    queue = new Promise(resolve => { unlock = resolve; });
    await previous;
    return {
      async beginTransaction() { transactions++; sql.exec('BEGIN IMMEDIATE'); },
      async query(statement, args) {
        if (statement.includes('FROM users') || statement.includes('FROM decks')) {
          assert.match(statement, / FOR UPDATE$/);
          if (statement.includes('FROM decks')) assert.match(statement, /WHERE id = \? AND user_id = \? FOR UPDATE$/);
          return pool.query(statement.replace(/ FOR UPDATE$/, ''), args);
        }
        if (statement.includes('FROM user_cards')) {
          if (beforeInventory) await beforeInventory();
          return pool.query(statement, args);
        }
        assert.match(statement, /^(INSERT INTO decks |UPDATE decks SET )/);
        if (statement.startsWith('UPDATE')) assert.match(statement, /WHERE id = \? AND user_id = \?$/);
        mutations++;
        return { affectedRows: sql.prepare(statement).run(...args).changes };
      },
      async commit() { sql.exec('COMMIT'); },
      async rollback() { sql.exec('ROLLBACK'); },
      async release() { releases++; unlock(); }
    };
  }
};
const directory = mkdtempSync(join(tmpdir(), 'overheat-deck-save-'));
const server = createClientAuth(pool, { directory, now: () => time });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + '/api/client/';
async function post(route, data, session, expected = 200) {
  const response = await fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(session && { Authorization: 'Bearer ' + session }) },
    body: JSON.stringify(data), signal: AbortSignal.timeout(5000)
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  if (response.status !== 200) {
    assert.deepEqual(Object.keys(body), ['error']);
    assert.ok(body.error && !body.error.includes('tester') && !body.error.includes('sensitive'));
  }
  assert.ok([expected].flat().includes(response.status), route + ': HTTP ' + response.status + ' ' + (body.error || ''));
  return body;
}
const login = async username => (await post('login', { device, username, password })).session;
const library = async session => (await post('library', { device }, session)).decks;
const edit = (deck, name) => ({ device, requestId: random(), id: deck.id, revision: deck.revision, name });
const save = (data, session, status) => post('deck/save', data, session, status);
const starter = ['105110348:C', '105110224:C', '105110226:C', '105120264:U', '105120265:U',
  '205110041:U', '104020067:U', '104010219:C', '104020250:R', '104020251:R', '103090076:C',
  '103090253:U', '103000215:C'].flatMap((id, i) => Array(i === 12 ? 2 : 4).fill(id));
const entries = [adjusted, '102050085:PR', '102050090:OHR:adjusted', '102050085:U', ...starter.slice(4)]
  .map((id, i) => i === 1 ? { id, skinEnabled: true } : { id });
try {
  const a = await login('testerA');
  const b = await login('testerB');
  const [web] = await library(a);
  assert.deepEqual(web.cards, [{ id: '102050085:U' }, { id: '102050085:PR', skinEnabled: true }, { id: adjusted }]);
  assert.equal(web.missingCount, 2);
  assert.deepEqual(await library(b), []);
  const rename = edit(web, '牌组改名');
  await save(rename, null, 401);
  await save({ ...rename, device: random() }, a, 401);
  await save(rename, b, 404);
  const renamed = (await save(rename, a)).deck;
  assert.notEqual(renamed.revision, web.revision);
  assert.deepEqual([row(web.id).cards, row(web.id).is_favorite], [legacyCards, 1]);
  const draft = { device, requestId: random(), name: '  牌组改名  ', cards: [] };
  const [first, retry] = await Promise.all([save(draft, a), save(draft, a)]);
  assert.deepEqual(first, retry);
  assert.equal(first.user, 'testerA');
  const id = first.deck.id;
  assert.equal(id, 'c_' + createHash('sha256').update(JSON.stringify([first.user, draft.requestId])).digest('hex').slice(0, 32));
  assert.equal(first.deck.name, '牌组改名');
  assert.ok(first.deck.editable && !first.deck.usable && !first.deck.code && first.deck.count === 0);
  assert.equal(mutations, 2);
  await save({ ...draft, cards: entries }, a, 409);
  const otherDeck = (await save(draft, b)).deck;
  assert.notEqual(id, otherDeck.id);
  const makeFull = { ...edit(first.deck, '完整牌组'), cards: entries };
  const full = (await save(makeFull, a)).deck;
  assert.deepEqual((await save(makeFull, a)).deck, full);
  assert.ok(full.usable && full.code && full.count === 50 && full.missingCount === 49);
  assert.equal(full.ohrReplacementCount, 1);
  assert.equal(full.index, -1);
  assert.deepEqual(full.cards, entries);
  assert.deepEqual(JSON.parse(row(id).cards), entries);
  assert.deepEqual((await library(a)).find(d => d.id === id).cards, entries);
  assert.equal(mutations, 4);
  // A Web save in the same millisecond changes only the skin flag.
  const changed = entries.map(e => ({ id: e.id }));
  sql.prepare('UPDATE decks SET cards = ? WHERE id = ?').run(JSON.stringify(changed), id);
  const stale = edit(full, '不应覆盖网页修改');
  await save(stale, a, 409);
  const current = (await library(a)).find(d => d.id === id);
  assert.equal(current.code, full.code);
  assert.notEqual(current.revision, full.revision);
  assert.deepEqual(current.cards, changed);
  const competing = await Promise.all(['并发一', '并发二'].map(name => save(edit(current, name), a, [200, 409])));
  assert.equal(competing.filter(r => r.error).length, 1);
  const winner = competing.find(r => r.deck).deck;
  assert.equal(row(id).name, winner.name);
  const reordered = changed.toReversed();
  const reorderedDeck = (await save({ ...edit(winner, winner.name), cards: reordered }, a)).deck;
  assert.equal(reorderedDeck.code, full.code);
  assert.notEqual(reorderedDeck.revision, winner.revision);
  assert.deepEqual(reorderedDeck.cards, reordered);
  const short = (await save({ ...edit(reorderedDeck, '草稿'), cards: entries.slice(0, 49) }, a)).deck;
  assert.ok(short.editable && !short.usable && !short.code && short.count === 49 && short.missingCount === 48);
  assert.deepEqual((await library(b)).map(d => d.id), [otherDeck.id]);
  console.log('PASS Web rename, cross-account isolation, drafts, exact versions, skins, retries, revision and concurrent saves');

  time += 60_000;
  const tooMany = [...Array(4).fill('102050085:U'), '102050085:PR'];
  const marked = ['101000063:U', '101000282:SR', '101000293:SR'].flatMap(ref => Array(4).fill(ref));
  const before = transactions;
  const invalid = [
    { name: '  ' }, { name: 'x'.repeat(256) }, { name: 'a\nb' }, { user: 'testerB' }, { requestId: 'x' },
    { id: web.id }, { revision: web.revision }, { id: '../bad', revision: web.revision },
    { cards: undefined }, { cards: null }, { cards: [...entries, entries[0]] },
    { cards: ['102050085'] }, { cards: ['unknown'] }, { cards: [{ id: adjusted, skinEnabled: 'true' }] },
    { cards: [{ id: adjusted, uniqueId: original }] }
  ];
  for (const cards of [tooMany, marked, [original, adjusted]]) {
    invalid.push({ cards }, { cards: [...cards, ...starter.slice(cards.length)] });
  }
  for (const bad of invalid) await save({ ...draft, ...bad }, a, 400);
  assert.equal(transactions, before);
  for (let i = invalid.length; i < 30; i++) await save({ ...draft, name: '' }, a, 400);
  await save(draft, a, 429);
  time += 60_000;
  console.log('PASS invalid parameters, draft and full deck limits, adjustment exclusion, save throttling');

  // Interrupt after UPDATE but before commit, so rollback must undo a write.
  const prior = row(id);
  const update = edit(short, '未提交');
  beforeInventory = () => { throw new Error('sensitive database details'); };
  await save(update, a, 503);
  assert.deepEqual(row(id), prior);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  beforeInventory = () => { entered.resolve(); return release.promise; };
  const pending = save(update, a, 401);
  await Promise.race([entered.promise, pending]);
  try { await post('logout', {}, a); } finally { release.resolve(); }
  await pending;
  assert.deepEqual(row(id), prior);
  beforeInventory = undefined;
  const replacement = await login('testerA');
  await save(update, a, 401);
  await save(draft, replacement, 409);
  await save({ ...edit(short, '卡组已删除'), id: 'missing' }, replacement, 404);
  const currentUser = await login('testerA');
  await save(update, replacement, 401);
  beforeInventory = () => { time += 86_400_000; };
  await save(update, currentUser, 401);
  assert.deepEqual(row(id), prior);
  assert.deepEqual(owned(), originalInventory);
  assert.equal(transactions, releases);
  console.log('PASS rollback on DB failure, logout and expiry, session replacement, deleted deck, immutable inventory');
} finally {
  await new Promise(resolve => server.close(resolve));
  sql.close();
  rmdirSync(directory);
}
