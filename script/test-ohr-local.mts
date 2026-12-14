// P5_DB_PASSWORD is the password for this disposable local fixture only.
// node --import tsx script/test-ohr-local.mts
// Fixed loopback endpoints, no dotenv, no production connection module or email.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { request } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import * as mariadb from 'mariadb';
import { initServerCardLibrary } from '../server/card_loader';
import { getLiveCardVariations } from '../server/card_inventory';
import { purchasePacks, storePools } from '../server/store';
import { grantOhrReleases } from '../server/ohr';
import { OHR_RELEASES } from '../src/lib/ohr';
import { getCardImageUrl } from '../src/lib/utils';
import { getDeckCardIds } from '../src/lib/deckEntries';
import { decodeDeckShareCode } from '../src/lib/deckShareCode';
import { unpackStoreReceipt, type StoreOrder } from '../src/lib/storePacks';

const host = '127.0.0.1';
const port = Number(process.env.CROSSPLAY_PORT || 33470);
assert(Number.isInteger(port) && port > 0 && port < 65536);
const origin = 'http://' + host + ':' + port;
const password = process.env.P5_DB_PASSWORD || process.env.P5_TEST_PASSWORD;
if (!password || process.argv.length !== 2) throw new Error('Requires the fixed P5 local fixture and P5_DB_PASSWORD');
const pool = mariadb.createPool({ host, port: 33469, user: 'root', database: 'p5_test', password,
  connectionLimit: 3, connectTimeout: 2500, acquireTimeout: 5000, initializationTimeout: 5000 });
const random = () => randomBytes(16).toString('hex');
const issued: Array<{ username: string; email: string }> = [];
const checks: Record<string, unknown> = {};
const keys = OHR_RELEASES.map(c => c.cardId + ':OHR');
const packPath = '/api/store/buy-pack';

async function verifyTarget() {
  const [row] = await pool.query('SELECT DATABASE() AS db, @@port AS port, VERSION() AS version');
  assert.equal(row.db, 'p5_test');
  assert.equal(Number(row.port), 33469);
  assert.match(row.version, /MariaDB/);
  checks.database = row.version;
}

async function api(path: string, token = '', body?: unknown, expected = 200) {
  assert.ok(path.startsWith('/api/'));
  const res = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  assert.equal(res.status, expected, path + ' returned HTTP ' + res.status + ' ' + (data.error || ''));
  return data;
}

async function register() {
  const username = 'p5ohr' + random().slice(0, 12);
  const email = username + '@example.invalid';
  const password = random();
  const verificationCode = String(randomInt(100000, 1000000));
  assert.equal((await pool.query('SELECT id FROM users WHERE username=? OR email=?', [username, email])).length, 0);
  await pool.query('INSERT INTO email_verification_codes (email,username,code,expires_at,created_at) VALUES (?,?,?,?,?)',
    [email, username, verificationCode, Date.now() + 60000, Date.now()]);
  issued.push({ username, email });
  const fields = { username, email, password, verificationCode };
  const registered = await api('/api/register', '', fields, 201);
  const [user] = await pool.query('SELECT id FROM users WHERE username=? AND email=?', [username, email]);
  assert.ok(user && registered.user.uid === user.id, 'HTTP and SQL must point at the same isolated fixture');
  assert.equal((await pool.query('SELECT 1 FROM email_verification_codes WHERE email=?', [email])).length, 0);
  await api('/api/register', '', fields, 400);
  const { token } = await api('/api/login', '', { username, password });
  await api('/api/user/profile', registered.token, undefined, 401);
  const { collection } = await api('/api/user/collection', token);
  assert.equal(Object.keys(collection).length, 649 + keys.length);
  for (const [key, count] of Object.entries(collection)) assert.equal(count, keys.includes(key) ? 1 : 4);
  const grants = await pool.query('SELECT card_id FROM ohr_grants WHERE user_id=?', [user.id]);
  assert.deepEqual(grants.map((r: any) => r.card_id + ':OHR').sort(), keys);
  return { token, uid: user.id as string, collection, login: () => api('/api/login', '', { username, password }) };
}

async function verifyArtwork() {
  // Pinned to the separately verified local P3 archive, in SR/OHR order.
  const expected: Record<string, string[]> = {
    '101100096': ['09a444bdd7e85f9d4d7d96b50c2f32f458fd32219af3e5cc9f9858672b243ecd',
      '2b474a9176548ad553666f7b7980bf70e5efbec6b9262a4cef8f458e7f28f58d'],
    '101140098': ['178ee64a76b290e838d030679e346305bcca2c612ae6ceca20ac1fad4568a487',
      '48c1669acd20ec2ecb4323914db33c5a85af73cd030b16ebced008ea7fe5477a'],
    '102050090': ['f4da58c56eb6d9d0bcfb661e469dcb98607387c397b03f9f3d40c7e178f3a36c',
      'a5b69a06d1cc54e4eff0a95a100ef99b0f8ec581a14e559b8a9ea4f607318d92'],
    '103000082': ['97e34f9d0e7a2c960e28d4b85d37b34d71fe231c8af35a3a3bdca9c65a05588d',
      '7b1069447c3737adb9c3000e1830a6a15166e284fd02f33840b1fd5fcb69d532'],
    '104010124': ['d8f5ea1fb03940fb6f8200cde6c55d599e51273ae3cc470eebb8fb2662f5b535',
      '64127287a182491cae4e0ea4bdac4092d06cb75700d760dba3c8450ebe33144a'],
    '105110115': ['c84a530519cc9603f110aa8fb19f54f5f77503ff21ef0cde2704c1b9f6356249',
      'b7b2b37116e2824681de31a5067a5550dc98f75f66650eafb07961655ca6c9f5'],
  };
  const verified: string[] = [];
  for (const { cardId } of OHR_RELEASES) {
    for (const [index, rarity] of ['SR', 'OHR'].entries()) {
      const path = getCardImageUrl(cardId, rarity, false, ['SR', 'OHR']);
      assert.ok(path.startsWith('/pics/'));
      const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200);
      const hash = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
      assert.equal(hash, expected[cardId][index], path);
      verified.push(path);
    }
  }
  checks.artworkSha256Verified = verified;
}

// Discard the response at the first headers, after the server has committed
// but before a client can read the drawn cards or persist a result.
async function loseResponse(token: string, order: StoreOrder) {
  await new Promise<void>((resolve, reject) => {
    const req = request({ host, port, method: 'POST', path: packPath, agent: false,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } }, res => {
      res.destroy();
      if (res.statusCode !== 200) reject(new Error('Unexpected pre-disconnect status ' + res.statusCode));
      else resolve();
    });
    req.setTimeout(10000, () => req.destroy(new Error('Local purchase timed out')));
    req.on('error', reject);
    req.end(JSON.stringify(order));
  });
}

async function grantOnce(uid: string) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await grantOhrReleases(conn, uid);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally { conn.release(); }
}

async function run() {
  await verifyTarget();
  const catalog = await api('/api/cards/meta?includeEffects=0');
  const refs = catalog.cards.map((c: any) => c.uniqueId) as string[];
  assert.equal(refs.length, 657);
  await verifyArtwork();
  const a = await register(), b = await register();
  checks.registration = { users: 2, normalPrintings: 649, normalCopies: 4, ohrPrintings: keys.length, ohrCopies: 1,
    codeConsumed: true, previousTokenRevoked: true };
  const last = OHR_RELEASES.at(-1)!.cardId;
  // This account is owned exclusively by this run. Model an old collector who
  // already opened a copy before the release gift, then race two grant workers.
  await pool.query('DELETE FROM ohr_grants WHERE user_id=? AND card_id=?', [b.uid, last]);
  const grantIds = async () => (await pool.query('SELECT card_id FROM ohr_grants WHERE user_id=? ORDER BY card_id', [b.uid])).map((r:any) => r.card_id);
  const active = await grantIds();
  assert.equal(active.length, keys.length - 1);
  await initServerCardLibrary();
  const pools = storePools(getLiveCardVariations());
  const purchase = () => purchasePacks(pool, b.uid, {packType:'basic', count:1, requestId:random()}, pools, () => 0);
  const ohrStock = async () => (await pool.query("SELECT card_id, quantity FROM user_cards WHERE user_id=? AND rarity='OHR' ORDER BY card_id", [b.uid])).map((r:any) => [r.card_id, r.quantity]);
  const original = await ohrStock();
  process.env.OHR_GIFTS_ENABLED = process.env.OHR_DROPS_ENABLED = '0';
  try {
    await grantOnce(b.uid);
    const stopped = await purchase();
    assert.equal(stopped.cards.length, 5);
    assert.deepEqual(await grantIds(), active);
    assert.deepEqual(await ohrStock(), original);
    assert.equal(decodeDeckShareCode('GihIjIjYAl8uKH2gEywlFmGYAA', refs).length, 50);
  } finally {
    delete process.env.OHR_GIFTS_ENABLED;
    delete process.env.OHR_DROPS_ENABLED;
  }
  const unchanged = (await api('/api/user/collection', b.token)).collection;
  await Promise.all([grantOnce(b.uid), grantOnce(b.uid)]);
  assert.equal((await grantIds()).length, keys.length);
  checks.pause = { previousGrants: active.length, protectedOhr: original.length, pausedPackSize: 5, legacyDeckSize: 50, afterResumeGrants: keys.length };
  const updated = await api('/api/user/collection', b.token);
  assert.deepEqual(updated.collection, { ...unchanged, [last + ':OHR']: 2 });
  checks.grants = { competingWorkers: 2, addedCopies: 1, unchangedOtherPrintings: Object.keys(unchanged).length - 1 };

  const order: StoreOrder = { packType: 'basic', count: 10, requestId: random() };
  const profile = async () => api('/api/user/profile', a.token);
  const balance = async () => {
    const [r] = await pool.query(`SELECT coins, total_packs, packs_since_sr, packs_since_ur
      FROM users u JOIN pack_history p ON p.user_id=u.id WHERE u.id=?`, [a.uid]);
    const status = { coins: Number(r.coins), totalPacks: Number(r.total_packs),
      packsSinceSR: Number(r.packs_since_sr), packsSinceUR: Number(r.packs_since_ur) };
    const client = await profile();
    for (const key of Object.keys(status)) assert.equal(client[key], status[key], key);
    return status;
  };
  const initial = await balance();
  assert.equal(initial.coins, 100000);
  await api(packPath, '', order, 401);
  await api(packPath, a.token, { ...order, count: -1 }, 400);
  await api('/api/user/craft', a.token, { cardId: keys[0] }, 400);
  await api('/api/user/decompose', a.token, { cardId: keys[0] }, 400);
  // Fixture-only funds changes are SQL setup, never a payment or an admin API.
  await pool.query('UPDATE users SET coins=0 WHERE id=?', [a.uid]);
  await pool.query('UPDATE pack_history SET total_packs=49, packs_since_sr=9, packs_since_ur=49 WHERE user_id=?', [a.uid]);
  const before = await balance();
  await api(packPath, a.token, order, 400);
  assert.deepEqual(await balance(), before);
  await pool.query('UPDATE users SET coins=coins+100 WHERE id=?', [a.uid]);
  const credited = await balance();
  assert.deepEqual(credited, { ...before, coins: 100 });
  await loseResponse(a.token, order);
  const charged = await balance();
  assert.equal(charged.coins, 0);
  assert.equal(charged.totalPacks, 59);
  const [receipt] = await pool.query('SELECT response FROM store_receipts WHERE user_id=? AND request_id=?', [a.uid, order.requestId]);
  const expected = JSON.parse(receipt.response);
  assert.ok(['UR', 'SER'].includes(expected[0][4].rarity));
  const [retry, replay] = await Promise.all([api(packPath, a.token, order), api(packPath, a.token, order)]);
  assert.deepEqual(retry, replay);
  assert.deepEqual(retry.packs, expected);
  assert.deepEqual(retry.cards, expected.flat());
  assert.equal(unpackStoreReceipt(retry, order).length, 10);
  assert.deepEqual(await balance(), charged);
  await api(packPath, a.token, { ...order, count: 1 }, 409);
  const stock = { ...a.collection };
  for (const card of retry.cards) stock[card.uniqueId]++;
  assert.deepEqual((await api('/api/user/collection', a.token)).collection, stock);
  await pool.query('UPDATE users SET coins=coins+20 WHERE id=?', [a.uid]);
  const prize: StoreOrder = { packType: 'prize', count: 1, requestId: random() };
  const [p1, p2] = await Promise.all([api(packPath, a.token, prize), api(packPath, a.token, prize)]);
  assert.deepEqual(p1, p2);
  assert.equal(p1.cards.length, 1);
  assert.equal(p1.cards[0].rarity, 'PR');
  assert.deepEqual(await balance(), charged);
  stock[p1.cards[0].uniqueId]++;
  assert.deepEqual((await api('/api/user/collection', a.token)).collection, stock);
  assert.equal((await pool.query('SELECT 1 FROM store_receipts WHERE user_id=?', [a.uid])).length, 2);
  checks.store = { initial, before, credited, charged, afterRetries: await balance(), firstGuaranteed: expected[0][4].rarity,
    basicPacks: 10, basicCards: retry.cards.length, lostResponse: true, retries: 2, simultaneousPrizeOrders: 2, receipts: 2 };

  const starter = decodeDeckShareCode('GihIjIjYAl8uKH2gEywlFmGYAA', refs);
  const adjusted = '102050090:OHR:adjusted';
  const deck = [adjusted, adjusted, '102050090:SR:adjusted', keys[0], ...starter.slice(4)];
  const saved = await api('/api/user/decks', a.token, { name: 'P5 OHR', cards: deck.map(id => ({ id })) });
  const post = await api('/api/deck-square/publish', a.token, { deckId: saved.id });
  const square = await api('/api/deck-square', b.token);
  assert.deepEqual(square.posts.find((p: any) => p.id === post.id)?.cards, deck);
  const copy = await api('/api/deck-square/' + post.id + '/copy', b.token, {});
  const web = await api('/api/user/decks', b.token);
  assert.deepEqual(getDeckCardIds(web.decks.find((d: any) => d.id === copy.id).cards), deck);
  const client = await api('/api/user/client-library', b.token);
  const copied = client.decks.find((d: any) => d.id === copy.id);
  assert.equal(copied.usable, true);
  assert.equal(copied.ohrReplacementCount, 1);
  assert.deepEqual(getDeckCardIds(copied.cards), deck);
  assert.deepEqual(decodeDeckShareCode(copied.code, refs), [...deck].sort());
  assert.deepEqual(client.inventory, updated.collection);
  const edited = [...deck];
  edited[0] = '102050090:SR:adjusted';
  await api('/api/user/client-library', b.token, {id:copied.id, revision:copied.revision,
    requestId:random(), name:'P5 Edited', cards:edited.map(id=>({id}))});
  const next = await b.login();
  await api('/api/user/profile', b.token, undefined, 401);
  const again = (await api('/api/user/decks', next.token)).decks.find((d:any)=> d.id===copied.id);
  assert.equal(again.name, 'P5 Edited');
  assert.deepEqual(getDeckCardIds(again.cards), edited);
  assert.deepEqual((await api('/api/user/collection', next.token)).collection, updated.collection);
  const resumed = await purchase();
  assert.equal(resumed.cards.length,6);
  assert.equal(resumed.cards[5].rarity, 'OHR');
  checks.square = { editedAndRelogged:true, resumedPackSize:6, deckSize: deck.length, exactOrder: true, adjustedPrintings: 3, replacementCount: 1,
    shareCodeRoundTrip: true, unchangedInventory: true };
}

async function cleanup() {
  if (!issued.length) return;
  await verifyTarget();
  for (const { username, email } of issued.reverse()) {
    assert.match(username, /^p5ohr[0-9a-f]{12}$/);
    assert.equal(email, username + '@example.invalid');
    await pool.query('DELETE FROM email_verification_codes WHERE email=? AND username=?', [email, username]);
    const [user] = await pool.query('SELECT id FROM users WHERE username=? AND email=?', [username, email]);
    if (!user) continue;
    for (const table of ['deck_square_posts', 'decks', 'store_receipts', 'pack_history', 'ohr_grants', 'user_cards']) {
      await pool.query('DELETE FROM ' + table + ' WHERE user_id=?', [user.id]);
    }
    await pool.query('DELETE FROM users WHERE id=? AND username=? AND email=?', [user.id, username, email]);
    assert.equal((await pool.query('SELECT id FROM users WHERE id=?', [user.id])).length, 0);
  }
  checks.fixtureUsersRemoved = issued.length;
}

try { await run(); }
finally {
  try { await cleanup(); }
  finally { await pool.end(); }
}
await mkdir('reports/P5', { recursive: true });
await writeFile('reports/P5/ohr-local.json', JSON.stringify(checks, null, 2) + '\n');
console.log('PASS local P5 registration, concurrent grants, lost-response purchases, prize retries and deck-square copy');
console.log(JSON.stringify(checks));
