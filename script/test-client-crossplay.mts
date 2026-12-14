// Local integration check, with two dedicated test accounts and their first legal decks.
// Set CROSSPLAY_PORT, CROSSPLAY_USER_A, CROSSPLAY_USER_B, CROSSPLAY_PASSWORD.
// Optional CROSSPLAY_OHR_DECK is account A's three-OHR deck, owning one copy.
// node --import tsx script/test-client-crossplay.mts
import assert from 'node:assert/strict';
import { setTimeout as waitMs } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import { createFixture } from './p0-battle-scenario.mts';
import { getDeckCardIds } from '../src/lib/deckEntries';

const { CROSSPLAY_PORT: port, CROSSPLAY_USER_A: first = 'p5alice', CROSSPLAY_USER_B: second = 'p5bob', CROSSPLAY_PASSWORD: password } = process.env;
assert(port && /^\d{1,5}$/.test(port) && first && second && first !== second && password, 'Provide local crossplay fixtures');
const host = 'http://127.0.0.1:' + port;
const connections: Socket[] = [];
async function api(path: string, token?: string, data?: any, expected = 200) {
  const response = await fetch(host + '/api/' + path, {
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data), signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  });
  const result = await response.json();
  assert.equal(response.status, expected, path + ' ' + response.status + ' ' + (result.error || ''));
  return result;
}

async function login(username: string) {
  const { token, user } = await api('login', undefined, { username, password, client: 'godot-v1' });
  const socket = io(host, { transports: ['websocket'], autoConnect: false, reconnection: false,
    auth: { client: 'godot-v1' } });
  connections.push(socket);
  let last: any = null;
  function next(event: string, condition: (v: any) => boolean = () => true) {
    return new Promise<any>((resolve, reject) => {
      function clear() {
        socket.off(event, receive);
        for (const name of ['error', 'gameError', 'connect_error']) socket.off(name, fail);
        clearTimeout(timeout);
      }
      function receive(v: any) {
        if (condition(v)) { clear(); resolve(v); }
      }
      function fail(error: any) { clear(); reject(Error(error?.message || error)); }
      const timeout = setTimeout(() => fail('Timeout waiting for ' + event + ' at ' + (last?.step || last?.phase)), 12000);
      socket.on(event, receive);
      for (const name of ['error', 'gameError', 'connect_error']) socket.on(name, fail);
    });
  }
  const authenticated = next('authenticated');
  socket.on('connect', () => socket.emit('authenticate', token));
  socket.on('gameStateUpdate', state => {
    assert.equal(state.scenario, 'full');
    assert.equal(state.players[0].uid, user.uid);
    assert.deepEqual(state.players[1].hand, []);
    assert.doesNotMatch(JSON.stringify(state), /gamecardId|runtimeFingerprint|pendingQuery/);
    last = state;
  });
  async function ready() {
    // These integration tests use a loopback server with the same wall clock.
    while (last?.cinema?.until > Date.now()) await waitMs(last.cinema.until - Date.now() + 8);
  }
  socket.connect();
  await authenticated;
  const wait = (condition: (view: any) => boolean) =>
    last && condition(last) ? Promise.resolve(last) : next('gameStateUpdate', condition);
  return {
    emit: (event: string, body: object) => socket.emit(event, body), disconnect: () => socket.disconnect(), uid: user.uid, token, wait, next, get view() { return last; },
    api: (path: string, data?: any) => api('games/' + path, token, data),
    async deck() {
      return (await api('user/client-library', token)).decks.find((d: any) => d.usable).id;
    },
    async join(gameId: string) {
      last = null;
      const joined = wait(v => v.gameId === gameId);
      socket.emit('joinGame', { gameId, seat: 'player' });
      return joined;
    },
    async choose(...ids: number[]) {
      await ready();
      socket.emit('gameAction', { gameId: last.gameId, action: 'CLIENT_COMMAND', payload: { revision: last.revision, ids } });
    },
  };
}

async function run(alice: string, bob: string) {
  let a = await login(alice);
  let b = await login(bob);
  const { token: web } = await api('login', undefined, { username: alice, password });
  await api('games/current', web, undefined, 403);
  const ohrDeck = process.env.CROSSPLAY_OHR_DECK;
  async function ownCards() {
    // The native menu deliberately omits deck faces. Check the authenticated
    // player's unordered inventory through the companion game listing.
    const game = (await api('games', a.token)).games.find((g: any) => g.id === a.view.gameId);
    const me = game.players[a.uid];
    return [...me.deck, ...me.hand].filter(c => c.id === '102050090').map(c => c.rarity).sort();
  }
  const deckA = ohrDeck || await a.deck(), deckB = await b.deck();
  const checkOhr = async () => {
    if (!ohrDeck) return;
    const cards = (await api('user/decks', a.token)).decks.find((d: any) => d.id === ohrDeck)?.cards;
    assert.equal(getDeckCardIds(cards).filter(ref => ref === '102050090:OHR').length, 3);
    assert.equal((await api('user/collection', a.token)).collection['102050090:OHR'], 1);
    const versions = await ownCards();
    assert.deepEqual(versions, ['OHR', 'SR', 'SR']);
    console.log('PASS three OHR copies in saved deck become one OHR plus two SR in ' + a.view.gameId.split('_')[0]);
  };
  const queued = await a.api('matchmaking', { deckId: deckA });
  assert.equal(queued.matched, false);
  const found = a.next('matchFound');
  const match = await b.api('matchmaking', { deckId: deckB });
  assert.equal((await found).gameId, match.gameId);
  await Promise.all([a.join(match.gameId), b.join(match.gameId)]);
  assert.equal(a.view.step, 'rps');
  await a.choose(1010);
  await a.wait(v => v.step === 'waiting');
  assert.equal(b.view.step, 'rps');
  assert.doesNotMatch(JSON.stringify(b.view), /ROCK/);
  await b.choose(1012);
  await a.wait(v => v.step === 'order');
  await a.choose(1001);
  await Promise.all([a.wait(v => v.step === 'mulligan'), b.wait(v => v.step === 'mulligan')]);
  await b.choose();
  await a.choose(a.view.options[0].id);
  await a.wait(v => v.step === 'main' || v.step === 'erosion');
  if (a.view.step === 'erosion') { await a.choose(); await a.wait(v => v.step === 'main'); }
  const oldToken = a.token, kicked = a.next('forceLogout');
  const held = a.view.players[0].hand.map((c: any) => c.uniqueId);
  a = await login(alice);
  await kicked;
  await api('games/current', oldToken, undefined, 401);
  assert.equal((await a.api('current')).gameId, match.gameId);
  await a.join(match.gameId);
  assert.deepEqual(a.view.players[0].hand.map((c: any) => c.uniqueId), held);
  assert((await api('user/decks', web)).decks.some((d: any) => d.id === deckA));
  await checkOhr();
  const swap = b.next('forceLogout');
  b = await login(bob);
  await swap;
  assert.equal((await b.api('current')).gameId, match.gameId);
  await b.join(match.gameId);
  assert.equal(b.view.step, 'waiting');
  await b.choose(9999);
  await Promise.all([a.wait(v => v.done && v.winner === 0), b.wait(v => v.done && v.winner === 1)]);
  assert.notEqual((await b.api('current')).gameId, match.gameId);
  try {
    const terminal = await b.join(match.gameId);
    assert.equal(terminal.done, true);
    assert.equal(terminal.winner, 1);
    assert.equal(terminal.options.length, 0);
  } catch (error) {
    // A finished match can already have been moved into history.
    assert.match(String(error), /未找到游戏战场/);
  }
  console.log('PASS native matchmaking, RPS, order, mulligan, both device takeovers, web coexistence and winner');

  const friend = await a.api('friend', {});
  await b.api('friend/join', { roomCode: friend.roomCode });
  const path = 'friend/' + friend.gameId;
  await a.api(path + '/deck', { deckId: deckA });
  await b.api(path + '/deck', { deckId: deckB });
  await a.api(path + '/ready', { ready: true });
  await b.api(path + '/ready', { ready: true });
  await Promise.all([b.join(friend.gameId), a.join(friend.gameId)]);
  assert.equal(b.view.step, 'rps');
  await checkOhr();
  const replaced = b.next('forceLogout');
  b = await login(bob);
  await replaced;
  assert.equal((await b.api('current')).gameId, friend.gameId);
  await b.join(friend.gameId);
  await b.choose(9999);
  await a.wait(v => v.done && v.winner === 0);
  console.log('PASS native friend room, ready, reconnect and surrender');

  if (ohrDeck) {
    const refs = getDeckCardIds((await api('user/decks', a.token)).decks.find((d: any) => d.id === deckA).cards);
    const setup = createFixture();
    setup.players.player.deck = refs.map(cardRef => ({cardRef}));
    setup.players.player.hand = [];
    setup.players.player.grave = [];
    for (const profile of ['adventurer-guild', 'pure-yellow-steel', null]) {
      const result = profile
        ? await a.api('practice', { deckId: deckA, botDifficulty: 'hard', botDeckProfileId: profile })
        : await a.api('sandbox/bot', { sandbox: setup });
      if (profile) assert.equal(result.botDeckProfileId, profile);
      await a.join(result.gameId);
      assert.deepEqual(await ownCards(), ['OHR', 'OHR', 'OHR']);
      await a.choose(9999);
      await a.wait(v => v.done);
      console.log('PASS all three practice OHR copies in ' + (profile || 'sandbox'));
    }
  }

  // The deterministic two-player payment/target scenario now runs as a
  // private friend fixture in test-client-targets.mts.
  for (const route of ['sandbox/room', 'sandbox/join']) {
    const blocked = await fetch(host + '/api/games/' + route, { method: 'POST',
      headers: { Authorization: 'Bearer ' + a.token }, signal: AbortSignal.timeout(8000) });
    assert.equal(blocked.status, 404);
  }
}

// Exercise both invite directions between active game clients.
async function invites(hostName: string, guestName: string) {
  const h = await login(hostName);
  const g = await login(guestName);
  const room = await h.api('friend', {});
  const path = 'friend/' + room.gameId;
  assert.match(room.roomCode, /^\d{8}$/);
  for (const answer of ['declined','accepted']) {
    const message = g.next('friendInvite:received');
    h.emit('friendInvite:send', {gameId:room.gameId, targetUid:g.uid});
    const invitation = await message;
    assert.equal(invitation.roomCode,room.roomCode);
    const result = h.next('friendInvite:' + answer);
    g.emit('friendInvite:' + answer,{inviteId:invitation.inviteId});
    assert.equal((await result).inviteId, invitation.inviteId);
    assert.deepEqual((await h.api(path+'/status')).participantIds, [h.uid]);
  }
  const join = () => g.api('friend/join', {roomCode:room.roomCode});
  await join();
  await g.api(path+'/leave',{});
  const empty = await h.api(path+'/status');
  assert.ok(!empty.playerIds.includes(g.uid) && !empty.participantIds.includes(g.uid));
  await join();
  const occupied = await join();
  assert.deepEqual(occupied.playerIds.sort(), [h.uid,g.uid].sort());
  assert.equal(occupied.participantIds.length, 2);
  for (const seat of [h,g]) {
    await seat.api(path+'/deck', {deckId:await seat.deck()});
    await seat.api(path+'/ready', {ready:true});
  }
  // The first player waits until the second has initialized. A native
  // projection never contains an incomplete second board.
  const initial = h.join(room.gameId);
  await waitMs(100);
  assert.equal(h.view, null);
  await Promise.all([initial, g.join(room.gameId)]);
  await h.choose(1010);
  await h.wait(v => v.step === 'waiting');
  await g.choose(1012);
  await h.wait(v => v.step === 'order');
  await h.choose(1001);
  await Promise.all([h.wait(v => v.step === 'mulligan'), g.wait(v => v.step === 'mulligan')]);
  await g.choose();
  await h.choose(h.view.options[0].id);
  await h.wait(v => ['main','erosion'].includes(v.step));
  await h.choose(9999);
  await Promise.all([h.wait(v => v.done && v.winner === 1), g.wait(v => v.done && v.winner === 0)]);
  h.disconnect();
  g.disconnect();
  console.log('PASS invite, decline, accept, leave/rejoin, seat uniqueness, ready, RPS, order, mulligan', hostName);
}

try {
  await run(first, second);
  await invites(first, second);
  await invites(second, first);
} finally { connections.forEach(c => c.disconnect()); }
