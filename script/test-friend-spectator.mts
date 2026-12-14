// Isolated local server only. A and B need a legal saved deck, C may be empty.
// CROSSPLAY_PORT, CROSSPLAY_PASSWORD, optional CROSSPLAY_USER_A/B/C.
// node --import tsx script/test-friend-spectator.mts
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';

const { CROSSPLAY_PORT: port, CROSSPLAY_PASSWORD: password,
  CROSSPLAY_USER_A: alice = 'p5alice', CROSSPLAY_USER_B: bob = 'p5bob', CROSSPLAY_USER_C: guest = 'p5guest' } = process.env;
assert(port && /^\d{1,5}$/.test(port) && password && new Set([alice, bob, guest]).size === 3, 'Provide local fixtures');
const host = 'http://127.0.0.1:' + port;
const sockets: Socket[] = [];

async function api(path: string, token: string, body?: object, status = 200, method = body ? 'POST' : 'GET') {
  const response = await fetch(host + '/api/' + path, {
    method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  });
  const result = await response.json();
  assert.equal(response.status, status, path + ' ' + response.status + ' ' + (result.error || ''));
  if (path.startsWith('games/friend')) assert.doesNotMatch(JSON.stringify(result), /friendReadyDecks|"cards":/);
  return result;
}

async function connect({ token, user }: { token: string; user: { uid: string } }) {
  const socket = io(host, { transports: ['websocket'], autoConnect: false, reconnection: false, auth: { client: 'godot-v1' } });
  sockets.push(socket);
  let authenticated = false, last: any, error: string | undefined;
  socket.on('connect', () => socket.emit('authenticate', token));
  socket.on('authenticated', () => { authenticated = true; });
  socket.on('gameStateUpdate', view => { last = view; });
  for (const event of ['error', 'gameError', 'connect_error', 'forceLogout']) {
    socket.on(event, e => { error = e?.message || event; });
  }
  async function until(condition: () => boolean, what: string) {
    const start = Date.now();
    while (!condition()) {
      if (error) throw Error(error);
      if (Date.now() - start > 12000) throw Error('Timeout waiting for ' + what + ' at ' + last?.phaseKey + '/' + last?.step);
      await pause(30);
    }
    return last;
  }
  socket.connect();
  await until(() => authenticated, 'authentication');
  return {
    token, uid: String(user.uid), socket, get view() { return last; },
    phase: (key: string) => until(() => last?.phaseKey === key, key),
    step: (key: string) => until(() => last?.step === key, key),
    done: () => until(() => last?.done, 'game over'),
    join(gameId: string, seat = 'player') {
      last = null;
      socket.emit('joinGame', { gameId, seat });
    },
    async choose(id: number) {
      while (last.cinema?.until > Date.now()) await pause(last.cinema.until - Date.now() + 10);
      socket.emit('gameAction', { gameId: last.gameId, action: 'CLIENT_COMMAND', payload: { revision: last.revision, ids: [id] } });
    },
    async deck() {
      const deck = (await api('user/client-library', token)).decks.find((d: any) => d.usable);
      assert(deck, 'Need a legal registered deck');
      return deck;
    },
  };
}

async function login(username: string) {
  return api('login', '', { username, password, client: 'godot-v1' });
}

async function run() {
  const a = await connect(await login(alice)), b = await connect(await login(bob));
  const guestLogin = await login(guest);
  let c = await connect(guestLogin);
  const { token: web } = await api('login', '', { username: alice, password });
  const deckA = await a.deck(), deckB = await b.deck();
  for (const openHands of [false, true]) {
    const room = await api('games/friend', a.token, {});
    const { roomCode, gameId } = room;
    const path = 'games/friend/' + gameId;
    const observe = () => api('games/friend/join', c.token, { roomCode, seat: 'spectator' });
    let copy: { id: string; revision: string } | undefined;
    async function deleteCopy() {
      if (!copy) return;
      await api('user/decks/' + copy.id, web, { revision: copy.revision }, 200, 'DELETE');
      copy = undefined;
    }
    try {
      assert.equal(room.openHands, false);
      assert.equal(room.isPublic, false);
      await api('games/friend/join', web, { roomCode, seat: 'spectator' }, 403);
      const lobby = await observe();
      assert.equal(lobby.mySeat, 'spectator');
      assert.deepEqual(lobby.playerIds, [a.uid, null]);
      assert.deepEqual(lobby.spectatorIds, [c.uid]);
      await api(path + '/visibility', c.token, { openHands: true }, 403);
      await api(path + '/ready', c.token, { ready: true }, 400);
      const other = await api('games/friend/join', b.token, { roomCode });
      assert.equal(other.mySeat, 'player2');
      await api(path + '/visibility', b.token, { openHands: true }, 403);
      copy = await api('user/decks', web, { name: 'Spectator fixture', cards: deckA.cards });
      assert(copy?.id && copy.revision);
      await api(path + '/deck', a.token, { deckId: copy.id });
      await api(path + '/deck', b.token, { deckId: deckB.id });
      const prepare = () => api(path + '/ready', a.token, { ready: true });
      assert((await prepare()).friendReady[a.uid]);
      if (openHands) {
        const changed = await api(path + '/visibility', a.token, { openHands });
        assert.equal(changed.friendReady[a.uid], false);
        await prepare();
      }
      const status = await api(path + '/status', c.token);
      assert.equal(status.openHands, openHands);
      assert.deepEqual(status.friendDeckSelections, {});
      // Another session deletes the deck between confirmation and initialization.
      await deleteCopy();
      assert((await prepare()).friendReady[a.uid]);
      assert((await api(path + '/ready', b.token, { ready: true })).started);
      await api(path + '/visibility', a.token, { openHands: !openHands }, 400);
      await api(path + '/seat', c.token, { seat: 'player1' }, 409);
      await api('games/friend/join', a.token, { roomCode, seat: 'spectator' }, 409);
      c.join(gameId, 'spectator');
      a.join(gameId);
      b.join(gameId);
      await Promise.all([a.step('rps'), b.step('rps'), c.phase('RPS')]);
      assert.equal(c.view.watching, true);
      assert.deepEqual(c.view.players.map((p: any) => p.uid), [a.uid, b.uid]);
      assert.deepEqual(c.view.players.map((p: any) => p.hand), [[], []]);
      assert.deepEqual(c.view.buttons, []);
      assert(c.view.revision && Array.isArray(c.view.events));
      await c.choose(9999);
      await a.choose(1010);
      await a.step('waiting');
      await b.choose(1012);
      await a.step('order');
      await a.choose(1001);
      await Promise.all([a.step('mulligan'), b.step('mulligan'), c.phase('MULLIGAN')]);
      function checkHands() {
        assert.equal(c.view.openHands, openHands);
        assert.equal(c.view.watching, true);
        for (const p of c.view.players) {
          assert(p.displayName && p.hand_count > 0);
          assert.equal(p.hand.length, openHands ? p.hand_count : 0);
        }
        assert.doesNotMatch(JSON.stringify(c.view), /gamecardId|friendReadyDecks|pendingQuery/);
        assert.deepEqual(a.view.players[1].hand, []);
        assert.deepEqual(b.view.players[1].hand, []);
      }
      checkHands();
      assert.notEqual((await api('games/current', c.token)).gameId, gameId);
      c.socket.disconnect();
      c = await connect(guestLogin);
      const rejoin = await observe();
      assert(rejoin.started && rejoin.mySeat === 'spectator' && rejoin.openHands === openHands);
      c.join(gameId, 'spectator');
      await c.phase('MULLIGAN');
      checkHands();
      c.socket.emit('leaveGame', gameId);
      for (let i = 0; i < 80; i++) {
        const current = await api(path + '/status', a.token);
        assert.deepEqual(current.playerIds, [a.uid, b.uid]);
        if (!current.spectatorIds.includes(c.uid)) break;
        assert(i < 79, 'Observer should be removed');
        await pause(30);
      }
      await api(path + '/status', c.token, undefined, 403);
      await observe();
      c.join(gameId, 'spectator');
      await c.phase('MULLIGAN');
      await b.choose(9999);
      await Promise.all([a.done(), b.done(), c.done()]);
      assert.equal(c.view.winner, 0);
      await api('games/friend/join', c.token, { roomCode, seat: 'spectator' }, 404);
      console.log('PASS private friend room, ' + (openHands ? 'public' : 'hidden') + ' hands, frozen deck, rejoin/leave, read-only spectator');
    } finally {
      if (b.view?.gameId === gameId && !b.view.done) await b.choose(9999).catch(() => {});
      await deleteCopy();
      for (const client of [c, b, a]) await api(path + '/leave', client.token, {});
    }
  }
}

try { await run(); } finally { for (const socket of sockets) socket.disconnect(); }
