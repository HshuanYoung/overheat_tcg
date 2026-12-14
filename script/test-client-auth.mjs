// node script/build-client-auth.mjs && node script/test-client-auth.mjs
// The compiled factory is imported without running its production entry point.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';

const require = createRequire(import.meta.url);
const { createClientAuth } = require('../build/p4/auth.cjs');
assert.ok(!require.cache[require.resolve('mariadb')] && !require.cache[require.resolve('dotenv')]);
const root = mkdtempSync(join(tmpdir(), 'overheat-auth-'));
const directory = join(root, 'tickets');
const random = n => randomBytes(n).toString('hex');
const device = random(16);
const other = random(64);
const password = random(16);
const user = 'fake-test-user';
const account = { id: user, password_hash: await bcrypt.hash(password, 4) };
const email = 'guest@example.invalid';
const starter = ['105110348:C', '105110224:C', '105110226:C', '105120264:U', '105120265:U',
  '205110041:U', '104020067:U', '104010219:C', '104020250:R', '104020251:R', '103090076:C',
  '103090253:U', '103000215:C'];
const deck = starter.flatMap((id, i) => Array(i === 12 ? 2 : 4).fill(id));
const replace = (...ids) => [...ids, ...deck.slice(ids.length)];
const adjusted = '102050090:SR:adjusted';
const webCards = deck.map((ref, i) => i === 0 ? ref.split(':')[0] : i % 3 === 0 ? ref
  : i % 3 === 1 ? { id: ref, skinEnabled: true } : { uniqueId: ref, id: 'ignored' });
const webDecks = [
  { name: '测试牌组', cards: JSON.stringify(webCards) },
  { name: '空牌组', cards: [] },
  { name: '损坏', cards: '{' },
  { name: '未知', cards: replace('private_unknown_id') },
  { name: '同名第五张', cards: replace(...Array(4).fill('102050085:U'), '102050085:PR') },
  { name: '版本混用', cards: replace('102050090:SR', adjusted) },
  { name: '神蚀超限', cards: replace(...['101000063:U', '101000282:SR', '101000293:SR'].flatMap(id => Array(4).fill(id))) },
  { name: '仅调整版', cards: replace(adjusted, adjusted) },
  { name: '不同稀有度', cards: replace('102050085:U', '102050085:U', '102050085:PR', '102050085:PR') },
  { name: '多出损坏条目', cards: [...deck, {}] }
].map((row, i) => ({ ...row, id: 'web-' + i }));
const owned = Object.fromEntries(starter.map(ref => [ref, deck.filter(id => id === ref).length]));
Object.assign(owned, { '102050090:SR': 1, '102050085:U': 1, '102050085:PR': 1 });
const inventory = Object.entries(owned).map(([id, quantity]) => ({
  card_id: id.split(':')[0], rarity: id.split(':')[1], quantity: String(quantity)
}));
inventory.push({ card_id: '102050090', rarity: 'SR:adjusted', quantity: 99 },
  { card_id: '101000063', rarity: 'U', quantity: 0 }, { card_id: 'unknown', rarity: 'U', quantity: 42 });
let libraryCalls = 0;
let pauseRead;
let missing = false;
let time = Date.now();
let calls = 0;
const pool = {
  async query(sql, args) {
    if (!sql.includes('password_hash')) {
      libraryCalls++;
      assert.deepEqual(args, [user]);
      if (sql === 'SELECT id, username, display_name FROM users WHERE id = ? LIMIT 1') {
        return missing ? [] : [{ ...account, username: 'guest', display_name: '测试昵称', email, role: 'private_role' }];
      }
      if (sql === 'SELECT card_id, rarity, quantity FROM user_cards WHERE user_id = ?') return inventory;
      assert.match(sql, /^SELECT id, name, .* AS cards FROM decks WHERE user_id = \? ORDER BY updated_at DESC, id ASC$/);
      if (pauseRead) await pauseRead();
      return webDecks;
    }
    assert.ok(/^SELECT id, password_hash FROM users WHERE username = \? OR email = \? LIMIT 1$/.test(sql));
    assert.equal(args.length, 2);
    calls++;
    if (args[0] === 'db-error') throw new Error('private connection details');
    return args[0] === 'guest' || args[1] === email ? [account] : [];
  },
};
const server = createClientAuth(pool, { directory, now: () => time });
const file = token => join(directory, token + '.json');
const checkToken = token => assert.ok(typeof token === 'string' && /^[0-9a-f]{64}$/.test(token));
function checkTicket(result, boundDevice) {
  const { token } = result;
  checkToken(token);
  assert.equal(result.user, user);
  if (process.platform !== 'win32') {
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(statSync(file(token)).mode & 0o777, 0o600);
  }
  const contents = JSON.parse(readFileSync(file(token), 'utf8'));
  assert.deepEqual(contents, { user, device: boundDevice, expires: time + 60_000 });
  assert.ok(!readdirSync(directory).some(name => name.endsWith('.tmp')));
}
const creds = { username: 'guest', password, device };
const address = '192.0.2.1';
let endpoint;
async function request(route, status, data, bearer, ip = address) {
  const response = await fetch(endpoint + route, {
    method: route === 'health' ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip,
      ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: typeof data === 'string' ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status, route + ' unexpected HTTP status ' + response.status);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  if (status === 429) assert.ok(Number(response.headers.get('retry-after')) > 0);
  const result = await response.json();
  if (status !== 200) {
    assert.deepEqual(Object.keys(result), ['error']);
    assert.ok(!result.error.includes(password) && !result.error.includes('private') && !result.error.includes(user));
  }
  return result;
}
async function start(s) {
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  endpoint = 'http://127.0.0.1:' + s.address().port + '/api/client/';
}
async function close(s) {
  if (!s?.listening) return;
  await new Promise((resolve, reject) => s.close(err => err ? reject(err) : resolve()));
}
let limited;
let batch;
try {
  assert.throws(() => createClientAuth(pool, { directory: 'relative' }));
  assert.throws(() => createClientAuth(pool, { directory, loginLimit: 0 }));
  await start(server);
  assert.deepEqual(await request('health', 200), { ok: true });
  for (const value of ['', 'f'.repeat(31), 'a'.repeat(129), 'F'.repeat(64), {}, 1]) {
    await request('login', 400, { ...creds, device: value });
  }
  await request('login', 400, '{');
  await request('login', 413, ' '.repeat(8193));
  await request('login', 400, { ...creds, password: [password] });
  assert.equal(calls, 0);
  await request('login', 401, { ...creds, username: 'unknown' });
  await request('login', 401, { ...creds, password: 'not the test password' });
  await request('login', 503, { ...creds, username: 'db-error' });
  assert.equal(readdirSync(directory).length, 0);
  const first = await request('login', 200, creds);
  assert.deepEqual(Object.keys(first).sort(), ['session', 'token', 'user']);
  checkToken(first.session);
  assert.ok(first.token !== first.session);
  checkTicket(first, device);
  await request('library', 401, { device });
  await request('library', 401, { device }, first.token);
  await request('library', 401, { device: other }, first.session);
  await request('library', 400, { device, user: 'another' }, first.session);
  await request('library', 400, { device, user_id: 'another' }, first.session);
  assert.equal(libraryCalls, 0);
  const library = await request('library', 200, { device }, first.session);
  assert.equal(libraryCalls, 3);
  assert.deepEqual(Object.keys(library).sort(), ['decks', 'displayName', 'inventory', 'user', 'username']);
  assert.deepEqual([library.user, library.username, library.displayName], [user, 'guest', '测试昵称']);
  assert.deepEqual(library.inventory, owned);
  assert.equal(library.decks.length, webDecks.length);
  checkToken(library.decks[0].revision);
  assert.deepEqual(library.decks[0], { index: 0, id: 'web-0', editable: true, revision: library.decks[0].revision,
    cards: deck.map((id, i) => i % 3 === 1 ? { id, skinEnabled: true } : { id }),
    name: '测试牌组', count: 50, code: 'GkUtELWcAskDw5pmwNws-OwQAA',
    usable: true, reason: '', missingCount: 0, ohrReplacementCount: 0 });
  for (const index of [1, 2, 3, 4, 5, 6, 9]) {
    const d = library.decks[index];
    assert.ok(!d.usable && d.reason && !d.code);
  }
  assert.equal(library.decks[1].count, 0);
  for (const index of [2, 3, 9]) {
    assert.equal(library.decks[index].editable, false);
    assert.deepEqual(library.decks[index].cards, []);
  }
  assert.match(library.decks[4].reason, /4 张/);
  assert.match(library.decks[5].reason, /调整/);
  assert.match(library.decks[6].reason, /神蚀/);
  assert.ok(library.decks[7].usable && library.decks[7].missingCount === 1);
  assert.ok(library.decks[8].usable && library.decks[8].missingCount === 2);
  assert.ok(!JSON.stringify(library).includes('private') && !JSON.stringify(library).includes(first.session));
  const original = webDecks[0].cards;
  webDecks[0].cards = [];
  assert.equal((await request('library', 200, { device }, first.session)).decks[0].usable, false);
  assert.equal(library.decks[0].code, 'GkUtELWcAskDw5pmwNws-OwQAA');
  webDecks[0].cards = original;
  checkTicket(first, device);
  await request('ticket', 401, { device }, first.token);
  await request('ticket', 401, { device: other }, first.session);
  await request('ticket', 401, { device });
  await request('ticket', 400, { device: 'invalid' }, first.session);
  checkTicket(first, device);
  // The other process has consumed the first ticket by deleting its file.
  rmSync(file(first.token));
  const replacement = await request('ticket', 200, { device, user: 'ignored' }, first.session);
  assert.deepEqual(Object.keys(replacement).sort(), ['token', 'user']);
  assert.ok(replacement.token !== first.token);
  checkTicket(replacement, device);
  const next = await request('ticket', 200, { device }, first.session);
  assert.ok(!existsSync(file(replacement.token)));
  checkTicket(next, device);
  const second = await request('login', 200, { ...creds, username: ' GUEST@EXAMPLE.INVALID ', device: other });
  assert.ok(second.session !== first.session && !existsSync(file(next.token)));
  checkTicket(second, other);
  await request('ticket', 401, { device }, first.session);
  await request('library', 401, { device }, first.session);
  await request('logout', 401, {}, first.session);
  let begin, release;
  const started = new Promise(resolve => { begin = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  pauseRead = () => { begin(); return blocked; };
  const pending = request('library', 401, { device: other }, second.session);
  await Promise.race([started, pending]);
  assert.deepEqual(await request('logout', 200, undefined, second.session), { ok: true });
  release();
  await pending;
  pauseRead = undefined;
  assert.ok(!existsSync(file(second.token)));
  await request('library', 401, { device: other }, second.session);
  await request('ticket', 401, { device: other }, second.session);
  const timed = await request('login', 200, creds);
  time += 86_400_000 - 1;
  const last = await request('ticket', 200, { device }, timed.session);
  checkTicket(last, device);
  time += 1;
  await request('library', 401, { device }, timed.session);
  await request('ticket', 401, { device }, timed.session);
  assert.ok(!existsSync(file(last.token)));
  const removed = await request('login', 200, creds);
  missing = true;
  await request('library', 401, { device }, removed.session);
  await request('ticket', 401, { device }, removed.session);
  assert.ok(!existsSync(file(removed.token)));
  missing = false;
  console.log('PASS private library, Web deck validation and codes, inventory, read-only access and revocation during reads');
  const attempts = await Promise.all([request('login', 200, creds), request('login', 200, creds)]);
  assert.equal(attempts.filter(a => existsSync(file(a.token))).length, 1);
  await close(server);
  assert.equal(readdirSync(directory).length, 0);

  // Simulate stale files left by an earlier process. Never touch unrelated names.
  const stale = file(random(32));
  const unrelated = join(directory, 'unrelated.json');
  for (const path of [stale, unrelated]) {
    writeFileSync(path, '{}');
    utimesSync(path, new Date(0), new Date(0));
  }
  time = Date.now();
  limited = createClientAuth(pool, { directory, now: () => time, loginLimit: 2 });
  assert.ok(!existsSync(stale) && existsSync(unrelated));
  await start(limited);
  for (let i = 0; i < 2; i++) await request('login', 401, { ...creds, password: 'bad' });
  const checked = calls;
  await request('login', 429, creds);
  assert.equal(calls, checked);
  for (let i = 0; i < 6; i++) await request('login', 401, { ...creds, password: 'bad' }, undefined, '192.0.2.' + (i + 2));
  await request('login', 429, creds, undefined, '192.0.2.20');
  time += 60_000;
  checkTicket(await request('login', 200, creds), device);
  await close(limited);
  rmSync(unrelated);

  // Exercise the explicit, temporary load-test limit against synthetic users.
  // Reuse a low-cost test hash to verify protocol behaviour, not throughput.
  const users = Array.from({ length: 100 }, (_, i) => 'local-test-' + i);
  const simulation = { async query(_sql, [username]) {
    return users.includes(username) ? [{ ...account, id: username }] : [];
  } };
  batch = createClientAuth(simulation, { directory, loginLimit: 150 });
  await start(batch);
  const tickets = new Set();
  for (let i = 0; i < users.length; i += 5) {
    await Promise.all(users.slice(i, i + 5).map(async username => {
      const client = random(16);
      const result = await request('login', 200, { username, password, device: client });
      assert.equal(result.user, username);
      checkToken(result.token);
      checkToken(result.session);
      const ticket = JSON.parse(readFileSync(file(result.token), 'utf8'));
      assert.equal(ticket.user, username);
      assert.equal(ticket.device, client);
      tickets.add(result.token);
    }));
  }
  assert.equal(tickets.size, 100);
  assert.equal(readdirSync(directory).length, 100);
  await close(batch);
  assert.equal(readdirSync(directory).length, 0);
  console.log('PASS isolated client auth, private tickets, expiry, revocation, throttling, cleanup and 100 synthetic identities');
} finally {
  await close(server);
  await close(limited);
  await close(batch);
  for (const name of readdirSync(directory)) rmSync(join(directory, name));
  rmdirSync(directory);
  rmdirSync(root);
}
