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
let time = Date.now();
let calls = 0;
const pool = {
  async query(sql, args) {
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
  await request('logout', 401, {}, first.session);
  assert.deepEqual(await request('logout', 200, undefined, second.session), { ok: true });
  assert.ok(!existsSync(file(second.token)));
  await request('ticket', 401, { device: other }, second.session);
  const timed = await request('login', 200, creds);
  time += 86_400_000 - 1;
  const last = await request('ticket', 200, { device }, timed.session);
  checkTicket(last, device);
  time += 1;
  await request('ticket', 401, { device }, timed.session);
  assert.ok(!existsSync(file(last.token)));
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
