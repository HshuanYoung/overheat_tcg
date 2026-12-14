// Disposable loopback fixtures only. No external mail, account, or production database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import * as mariadb from 'mariadb';

const { P5_DB_PASSWORD: password, CROSSPLAY_PORT: port } = process.env;
assert(password && port && /^\d{1,5}$/.test(port));
const host = 'http://127.0.0.1:' + port;
const db = await mariadb.createConnection({ host: '127.0.0.1', port: 33469, database: 'p5_test', user: 'root', password });
const username = 'qa' + randomBytes(6).toString('hex');
const email = username + '@example.invalid';
const credentials = { username, password: randomBytes(12).toString('hex') };
const sockets: Socket[] = [];
const signal = () => ({ signal: AbortSignal.timeout(10000) });
function expectEvent(socket: Socket, name: string) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Timed out waiting for ' + name)), 10000);
    socket.once(name, () => { clearTimeout(timer); resolve(); });
  });
}
async function api(path: string, token = '', data?: unknown, expected = 200, method = data ? 'POST' : 'GET') {
  const response = await fetch(host + '/api/' + path, {
    ...signal(), method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(data), redirect: 'error'
  });
  const body = await response.json();
  assert.equal(response.status, expected, path + ' HTTP ' + response.status + ' ' + (body.error ?? ''));
  return body;
}
async function connect(token: string, result: 'authenticated' | 'unauthorized') {
  const s = io(host, { auth: { client: 'godot-v1' }, transports: ['websocket'], autoConnect: false, reconnection: false });
  sockets.push(s);
  const done = expectEvent(s, result);
  s.on('connect', () => s.emit('authenticate', token));
  s.connect();
  await done;
  return s;
}
try {
  const [check] = await db.query('SELECT DATABASE() AS name, @@port AS port');
  assert(check.name === 'p5_test' && Number(check.port) === 33469);
  await db.query('INSERT INTO email_verification_codes (email,username,code,expires_at,created_at) VALUES (?,?,?,?,?)',
    [email, username, '234567', Date.now() + 60000, Date.now()]);
  const { token: game } = await api('register', '', { ...credentials, email, verificationCode: '234567', client: 'godot-v1' }, 201);
  const client = await connect(game, 'authenticated');
  const { token: web } = await api('login', '', credentials);
  await connect(web, 'unauthorized');
  await api('games/current', web, undefined, 403);
  await api('games/friend', web, {}, 403);
  await api('games/matchmaking', web, {}, 403);
  await api('games/current', game);
  assert(client.connected);
  const { token: refreshed } = await api('user/profile', web, { username: username + 'q' }, 200, 'PUT');
  await api('games/current', refreshed, undefined, 403);
  assert(client.connected);
  const kicked = expectEvent(client, 'forceLogout');
  const { token: android } = await api('login', '', { ...credentials, username: email, client: 'godot-v1' });
  await kicked;
  await api('games/current', game, undefined, 401);
  const androidSocket = await connect(android, 'authenticated');
  const [source] = await db.query("SELECT cards FROM decks WHERE id='p5testdeck' AND user_id='p5test'");
  const deck = await api('user/decks', refreshed, { name: 'QA', cards: JSON.parse(source.cards) });
  const publish = (token: string) => api('deck-square/publish', token, { deckId: deck.id, revision: deck.revision });
  const posts = await Promise.all([publish(refreshed), publish(android)]);
  assert.equal(posts[0].id, posts[1].id);
  const [posted] = await db.query('SELECT COUNT(*) AS n FROM deck_square_posts WHERE source_deck_id=?', [deck.id]);
  assert.equal(Number(posted.n), 1);
  const library = await api('user/client-library', android);
  assert.equal(library.decks.find((d: any) => d.id === deck.id).revision, deck.revision);
  await api('user/decks/' + deck.id, refreshed, { name: 'QA2', revision: deck.revision }, 200, 'PUT');
  await api('deck-square/publish', android, { deckId: deck.id, revision: deck.revision }, 409);
  const [account] = await db.query('SELECT id FROM users WHERE email=?', [email]);
  await db.query('INSERT INTO password_reset_codes (email,user_id,code,expires_at,created_at) VALUES (?,?,?,?,?)',
    [email, account.id, '234568', Date.now() + 60000, Date.now()]);
  const expired = expectEvent(androidSocket, 'forceLogout');
  await api('password-reset', '', { email, password: randomBytes(12).toString('hex'), verificationCode: '234568' });
  await expired;
  for (const token of [refreshed, android]) await api('user/profile', token, undefined, 401);
  console.log('PASS independent management and game logins, Web battle denial, device switch, concurrent publish, revision check, password reset');
} finally {
  for (const s of sockets) s.disconnect();
  const [user] = await db.query('SELECT id FROM users WHERE email=?', [email]);
  if (user) {
    for (const table of ['deck_square_posts', 'decks', 'store_receipts', 'pack_history', 'ohr_grants', 'user_cards', 'password_reset_codes']) {
      await db.query('DELETE FROM ' + table + ' WHERE user_id=?', [user.id]);
    }
    await db.query('DELETE FROM users WHERE id=? AND email=?', [user.id, email]);
  }
  await db.query('DELETE FROM email_verification_codes WHERE email=?', [email]);
  await db.end();
}
