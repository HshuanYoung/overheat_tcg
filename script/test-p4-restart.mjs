// Node 22+ | node script/test-p4-restart.mjs build/p4-cloud
// Real C++ room and rules processes, disposable identities, loopback port 0.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const build = resolve(process.argv[2] || 'build/p4-cloud');
const executable = name => join(build, 'overheat_' + name + (process.platform === 'win32' ? '.exe' : ''));
for (const name of ['online', 'full']) assert.ok(existsSync(executable(name)), 'Missing overheat_' + name);
assert.ok(globalThis.WebSocket, 'Node 22+ required');
const base = realpathSync(tmpdir());
const scratch = mkdtempSync(join(base, 'overheat-restart-'));
const tickets = join(scratch, 'tickets');
const state = join(scratch, 'state');
const finished = join(state, 'finished');
const code = 'GihIjIjYGTovnjmfgpP_JeoLo_uA';
const random = () => randomBytes(32).toString('hex');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const record = room => read(join(state, room + '.json'));
const children = new Set();
const sockets = new Set();
const devices = new Map();
let server, url, pack;
const timeout = 15_000;

function child(name, args) {
  const processRef = spawn(executable(name), args, { cwd: scratch, windowsHide: true,
    env: { ...process.env, OVERHEAT_TICKETS: '', OVERHEAT_STATE_DIR: state, OVERHEAT_TICKET_DIR: tickets } });
  processRef.stderr.pipe(process.stderr, { end: false });
  children.add(processRef);
  processRef.once('exit', () => children.delete(processRef));
  return processRef;
}
async function kill(proc) {
  assert.ok(children.has(proc), 'child exited before the crash boundary');
  const exited = once(proc, 'exit', { signal: AbortSignal.timeout(timeout) });
  assert.ok(proc.kill('SIGKILL'));
  await exited;
}
async function boot() {
  server = child('online', ['--bind', '127.0.0.1', '--port', '0']);
  const lines = createInterface({ input: server.stdout, crlfDelay: Infinity });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(timeout) });
  assert.match(line, /^LISTENING 127\.0\.0\.1:\d+$/);
  url = 'ws://' + line.slice(10);
}
function hostEngine() {
  const proc = child('full', []);
  const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  async function dispatch(request) {
    proc.stdin.write(JSON.stringify(request) + '\n');
    const line = await lines.next();
    assert.ok(!line.done, 'host CLI exited');
    const output = JSON.parse(line.value);
    assert.ok(!output.error && !output.luaError, 'host failure on ' + request.op);
    return output;
  }
  return { proc, dispatch };
}
function issue(user, device, expires = Date.now() + 60_000) {
  const token = random();
  const target = join(tickets, token + '.json');
  writeFileSync(target + '.tmp', JSON.stringify({ user, device, expires }), { mode: 0o600, flag: 'wx' });
  renameSync(target + '.tmp', target);
  return token;
}
async function login(user, { device = devices.get(user) || random(), token = issue(user, device), reject } = {}) {
  const ws = new WebSocket(url);
  sockets.add(ws);
  const messages = [];
  let wake;
  ws.onmessage = event => { messages.push(JSON.parse(event.data)); wake?.(); };
  ws.onclose = () => { sockets.delete(ws); wake?.(); };
  async function next(op, accept = () => true) {
    const end = Date.now() + timeout;
    for (;;) {
      const pos = messages.findIndex(m => m.op === op && accept(m));
      if (pos >= 0) return messages.splice(pos, 1)[0];
      const failed = messages.find(m => m.op === 'error' || m.op === 'end');
      if (failed) throw Error(user + ' expected ' + op + ', got ' + (failed.reason || failed.code));
      const left = end - Date.now();
      if (left <= 0 || ws.readyState === WebSocket.CLOSED) throw Error(user + ' missing ' + op);
      await new Promise(resolve => {
        const timer = setTimeout(resolve, left);
        wake = () => { clearTimeout(timer); resolve(); };
      });
    }
  }
  await once(ws, 'open', { signal: AbortSignal.timeout(timeout) });
  const send = command => ws.send(JSON.stringify(command));
  send({ op: 'login', token, device, pack });
  if (reject) {
    assert.equal((await next('error')).code, reject);
    ws.close();
    return;
  }
  const hello = await next('welcome');
  assert.equal(hello.user, user);
  assert.equal(hello.pack, pack);
  devices.set(user, device);
  assert.equal(readdirSync(tickets).length, 0, 'ticket was not consumed');
  return { next, send, close: () => ws.close(), user, token };
}
async function enter(user) {
  const client = await login(user);
  await client.next('lobby');
  return client;
}
async function replay(client) {
  await login(client.user, { token: client.token, reject: 'AUTH' });
}
async function views(game) {
  const result = await Promise.all(game.clients.map(async (c, seat) => {
    const { view } = await c.next('view', m => m.room === game.room);
    assert.equal(view.players[1].hand.length, seat === 2 ? view.players[1].hand_count : 0);
    assert.equal(view.players[0].hand.length, view.players[0].hand_count);
    if (view.rawActor !== seat) assert.equal(view.options.length + view.buttons.length + view.suggested.length, 0);
    return view;
  }));
  for (const v of result) assert.equal(v.revision, result[0].revision);
  return result;
}
async function publish(game, action) {
  const { engine, clients, room } = game;
  if (!action) {
    const msg = await clients[0].next('host_start');
    assert.equal(msg.room, room);
    assert.equal(msg.openHands, true);
    assert.equal(msg.start.auto, false);
    if (game.start) assert.deepEqual(msg.start, game.start);
    game.start = msg.start;
    assert.deepEqual(msg.history, game.history, 'only published inputs may replay');
    await engine.dispatch(msg.start);
    for (const command of msg.history) await engine.dispatch(command);
  } else {
    await engine.dispatch(action);
  }
  const projected = [];
  for (const seat of [0, 1, 2]) projected.push(await engine.dispatch({ op: 'project', seat, openHands: true }));
  clients[0].send({ op: 'publish', room, base: action?.revision ?? 0, views: projected });
  const actual = await views(game);
  assert.deepEqual(actual, projected);
  return actual;
}
async function play(game, ids, uncommitted = false) {
  const { rawActor, revision } = game.views[0];
  const command = { op: 'act', revision, ids };
  game.clients[rawActor].send({ ...command, room: game.room });
  if (game.engine) {
    const { action } = await game.clients[0].next('host_act');
    assert.deepEqual(action, command);
    if (uncommitted) return;
    game.views = await publish(game, action);
  } else game.views = await views(game);
  assert.ok(game.views[0].revision > revision);
  game.history.push(command);
  const saved = record(game.room);
  assert.deepEqual(saved.history, game.history);
  assert.equal(saved.revision, game.views[0].revision);
  assert.equal(saved.actor, game.views[0].rawActor);
  assert.equal(saved.pack, pack);
}
async function mulligans(game) {
  for (const seat of [0, 1]) {
    const v = game.views[seat];
    assert.equal(v.step, 'mulligan');
    await play(game, [v.options[seat].id]);
  }
  const actor = game.views[0].rawActor;
  assert.equal(game.views[actor].step, 'main');
  assert.ok(game.views[actor].buttons.some(b => b.id === 1005));
}
async function paused(c, deadline) {
  const m = await c.next('room', p => p.state === 'paused');
  assert.ok(m.remaining > 0 && m.remaining < 120, 'disconnect grace restarted');
  assert.ok(Math.abs(Date.now() + 1000 * m.remaining - deadline) < 1500, 'reported remaining time drifted');
  return m.remaining;
}
function sameDeadline(room, user, expected) {
  const due = record(room).missing[user];
  assert.ok(Number.isSafeInteger(due) && Math.abs(due - expected) < 500, 'persisted grace was extended');
}
async function end(game) {
  game.clients[1].send({ op: 'surrender', room: game.room });
  for (const [seat, c] of game.clients.entries()) {
    const m = await c.next('end');
    assert.deepEqual([m.room, m.reason, m.winner, m.rated, m.seat], [game.room, 'SURRENDER', 0, false, seat]);
  }
  assert.ok(!existsSync(join(state, game.room + '.json')));
  const files = readdirSync(finished).filter(name => name.endsWith('-' + game.room + '.json'));
  assert.equal(files.length, 1);
  const result = read(join(finished, files[0]));
  assert.equal(result.revision, game.views[0].revision);
  assert.equal(result.reason, 'SURRENDER');
  for (const key of ['history', 'seed', 'start', 'devices', 'missing', 'deck']) assert.ok(!(key in result));
}

try {
  for (const directory of [state, tickets]) mkdirSync(directory, { mode: 0o700 });
  const engine = hostEngine();
  pack = (await engine.dispatch({ op: 'inventory' })).version;
  assert.match(pack, /^[a-f0-9]{64}$/);
  await boot();
  const wrong = random();
  await login('expired', { device: wrong, token: issue('expired', wrong, Date.now() - 1), reject: 'AUTH' });
  const bound = issue('bound', wrong);
  await login('bound', { token: bound, reject: 'AUTH' });
  await login('bound', { token: bound, device: wrong, reject: 'AUTH' });
  const one = await enter('match-a');
  const two = await enter('match-b');
  await replay(one);
  one.send({ op: 'queue', code });
  await one.next('queued');
  two.send({ op: 'queue', code });
  const publicRoom = await one.next('room', m => m.state === 'playing');
  assert.deepEqual([publicRoom.mode, publicRoom.host], ['match', '']);
  const match = { room: publicRoom.room, clients: [one, two], history: [] };
  match.views = await views(match);
  await mulligans(match);

  const owner = await enter('owner');
  const a = await enter('friend-a');
  const b = await enter('friend-b');
  owner.send({ op: 'create', watch: true, openHands: true, listed: true });
  const { room } = await owner.next('room');
  for (const [seat, c] of [a, b].entries()) {
    c.send({ op: 'join', room });
    assert.equal((await c.next('room')).seat, seat);
    c.send({ op: 'ready', code });
  }
  const friend = { room, clients: [a, b, owner], history: [], engine };
  friend.views = await publish(friend);
  await mulligans(friend);
  await play(friend, [1005], true);
  assert.deepEqual(record(room).history, friend.history);
  two.close();
  assert.equal((await one.next('room', m => m.state === 'paused')).remaining, 120);
  const due = record(match.room).missing[two.user];
  assert.ok(Math.abs(due - Date.now() - 120_000) < 1500);
  await kill(server);
  await kill(engine.proc);
  const last = Math.max(record(room).saved, read(join(state, 'heartbeat')).time);
  await delay(2200);
  await boot();
  sameDeadline(match.room, two.user, due);
  const friendDue = last + 120_000;
  sameDeadline(room, a.user, friendDue);
  await replay(one);
  const switched = await login(one.user, { device: random() });
  const publicSeconds = await paused(switched, due);
  assert.deepEqual((await switched.next('view')).view, match.views[0]);
  switched.send({ op: 'act', room: match.room, revision: match.views[0].revision, ids: [1005] });
  assert.equal((await switched.next('error')).code, 'PAUSED');
  await login(a.user, { device: random(), reject: 'ORIGINAL_DEVICE' });
  const guest = await login(b.user);
  const friendSeconds = await paused(guest, friendDue);
  console.log('PASS hard restart, ticket replay rejection, public device change and friend device lock');

  // Stop the replacement while each game is still paused. The next process
  // must keep both original deadlines, including the one created at crash.
  await kill(server);
  await delay(1600);
  await boot();
  sameDeadline(match.room, two.user, due);
  sameDeadline(room, a.user, friendDue);
  await replay(switched);
  match.clients = [await login(one.user), await login(two.user)];
  assert.ok(await paused(match.clients[0], due) < publicSeconds);
  assert.deepEqual(await views(match), match.views);
  await match.clients[0].next('room', m => m.state === 'playing');
  const spectator = await login(owner.user);
  const status = await spectator.next('room', m => m.state === 'paused');
  assert.deepEqual([status.seat, status.host, status.openHands, status.listed], [2, a.user, true, true]);
  await login(b.user, { device: random(), reject: 'ORIGINAL_DEVICE' });
  const peer = await login(b.user);
  assert.ok(await paused(peer, friendDue) < friendSeconds);
  friend.clients = [await login(a.user), peer, spectator];
  friend.engine = hostEngine();
  assert.deepEqual(await publish(friend), friend.views);
  for (const game of [match, friend]) {
    const v = game.views[0];
    const actor = game.clients[v.rawActor];
    actor.send({ op: 'act', room: game.room, revision: v.revision - 1, ids: [1005] });
    assert.equal((await actor.next('error')).code, 'STALE');
    await play(game, [1005]);
    assert.equal(game.history.length, 3);
    await end(game);
  }
  console.log('PASS restored both players and spectator, uncommitted action discarded, deadlines preserved and play continued');
  await kill(server);
  await kill(friend.engine.proc);
  await boot();
  for (const former of [...match.clients, ...friend.clients]) {
    await replay(former);
    const fresh = await enter(former.user);
    fresh.send({ op: 'list' });
    assert.deepEqual((await fresh.next('list')).rooms, []);
  }
  assert.equal(readdirSync(finished).length, 2);
  assert.equal(readdirSync(state).filter(name => name.endsWith('.json')).length, 0);
  assert.equal(readdirSync(tickets).length, 0);
  console.log('PASS terminal records retained without reviving rooms after third SIGKILL', pack);
} finally {
  await Promise.all([...children].map(kill));
  for (const socket of sockets) socket.close();
  assert.equal(dirname(realpathSync(scratch)), base);
  assert.ok(basename(scratch).startsWith('overheat-restart-') && !lstatSync(scratch).isSymbolicLink());
  rmSync(scratch, { recursive: true, force: true });
}
