// Local integration check, with two dedicated test accounts and their first legal decks.
// Set CROSSPLAY_PORT, CROSSPLAY_USER_A, CROSSPLAY_USER_B, CROSSPLAY_PASSWORD.
// Optional CROSSPLAY_OHR_DECK is account A's three-OHR deck, owning one copy.
// node --import tsx script/test-client-crossplay.mts
import assert from 'node:assert/strict';
import { setTimeout as waitMs } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import { createFixture } from './p0-battle-scenario.mts';
import { getDeckCardIds } from '../src/lib/deckEntries';

const { CROSSPLAY_PORT: port, CROSSPLAY_USER_A: first, CROSSPLAY_USER_B: second, CROSSPLAY_PASSWORD: password } = process.env;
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

async function login(username: string, godot: boolean) {
  const { token, user } = await api('login', undefined, { username, password });
  const socket = io(host, { transports: ['websocket'], autoConnect: false, reconnection: false,
    auth: godot ? { client: 'godot-v1' } : {} });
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
    if (godot) {
      assert.equal(state.scenario, 'full');
      assert.equal(state.players[0].uid, user.uid);
      assert.deepEqual(state.players[1].hand, []);
      assert.doesNotMatch(JSON.stringify(state), /gamecardId|runtimeFingerprint|pendingQuery/);
    }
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
    async deck() { return (await api('user/decks', token)).decks[0].id; },
    async join(gameId: string) {
      last = null;
      const joined = wait(v => v.gameId === gameId && (godot || v.phase !== 'INIT'));
      socket.emit('joinGame', { gameId, seat: 'player' });
      return joined;
    },
    async action(action: string, payload: any) {
      await ready();
      assert(!godot);
      socket.emit('gameAction', { gameId: last.gameId, action, payload });
    },
    async choose(...ids: number[]) {
      await ready();
      assert(godot);
      socket.emit('gameAction', { gameId: last.gameId, action: 'CLIENT_COMMAND', payload: { revision: last.revision, ids } });
    },
  };
}

async function run(alice: string, bob: string) {
  let a = await login(alice, true);
  let b = await login(bob, false);
  const ohrDeck = process.env.CROSSPLAY_OHR_DECK;
  const deckA = ohrDeck || await a.deck(), deckB = await b.deck();
  const checkOhr = async () => {
    if (!ohrDeck) return;
    const cards = (await api('user/decks', a.token)).decks.find((d: any) => d.id === ohrDeck)?.cards;
    assert.equal(getDeckCardIds(cards).filter(ref => ref === '102050090:OHR').length, 3);
    assert.equal((await api('user/collection', a.token)).collection['102050090:OHR'], 1);
    const me = a.view.players[a.uid];
    const versions = [...me.deck, ...me.hand].filter(c => c.id === '102050090').map(c => c.rarity).sort();
    assert.deepEqual(versions, ['OHR', 'SR', 'SR']);
    console.log('PASS three OHR copies in saved deck become one OHR plus two SR in ' + a.view.mode);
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
  assert.equal(b.view.rps.choices[a.uid], undefined);
  await b.action('RPS_CHOICE', { choice: 'SCISSORS' });
  await a.wait(v => v.step === 'order');
  await a.choose(1001);
  await Promise.all([a.wait(v => v.step === 'mulligan'), b.wait(v => v.phase === 'MULLIGAN')]);
  await b.action('MULLIGAN', []);
  await a.choose(a.view.options[0].id);
  await a.wait(v => v.step === 'main' || v.step === 'erosion');
  if (a.view.step === 'erosion') { await a.choose(); await a.wait(v => v.step === 'main'); }
  const oldToken = a.token, kicked = a.next('forceLogout');
  const held = a.view.players[0].hand.map((c: any) => c.uniqueId);
  a = await login(alice, false);
  await kicked;
  await api('games/current', oldToken, undefined, 401);
  assert.equal((await a.api('current')).gameId, match.gameId);
  await a.join(match.gameId);
  assert.deepEqual(a.view.players[a.uid].hand.map((c: any) => c.uniqueId), held);
  await checkOhr();
  const swap = b.next('forceLogout');
  b = await login(bob, true);
  await swap;
  assert.equal((await b.api('current')).gameId, match.gameId);
  await b.join(match.gameId);
  assert.equal(b.view.step, 'waiting');
  await b.choose(9999);
  await Promise.all([a.wait(v => v.gameStatus === 2 && v.winnerId === a.uid), b.wait(v => v.done && v.winner === 1)]);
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
  console.log('PASS mixed matchmaking, RPS, order, mulligan, both takeover directions, token retirement and winner');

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
  b = await login(bob, true);
  await replaced;
  assert.equal((await b.api('current')).gameId, friend.gameId);
  await b.join(friend.gameId);
  await b.choose(9999);
  await a.wait(v => v.gameStatus === 2 && v.winnerId === a.uid);
  console.log('PASS mixed friend room, ready, reconnect and surrender');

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
      const view = await a.join(result.gameId);
      const me = view.players[a.uid];
      assert.deepEqual([...me.deck, ...me.hand].filter(c => c.id === '102050090').map(c => c.rarity),
        ['OHR','OHR','OHR']);
      await a.action('SURRENDER', {});
      await a.wait(v => v.gameStatus === 2);
      console.log('PASS all three practice OHR copies in ' + (profile || 'sandbox'));
    }
  }

  const sandbox = await a.api('sandbox/room', { sandbox: createFixture() });
  await b.api('sandbox/join', { roomCode: sandbox.roomCode });
  await Promise.all([a.join(sandbox.gameId), b.join(sandbox.gameId)]);
  await a.action('SET_CONFRONTATION_STRATEGY', { strategy: 'ON' });
  await a.wait(v => v.players[a.uid].confrontationStrategy === 'ON');
  await b.choose(1013);
  await b.wait(v => v.strategy === 'ON');
  const hand = a.view.players[a.uid].hand;
  const target = a.view.players[a.uid].grave[0];
  await a.action('PLAY_CARD', { cardId: hand[0].gamecardId, paymentSelection: {} });
  for (const [key, answer] of [['DECLARE_EFFECT_TARGETS', target.gamecardId],
    ['ACTIVATE_COST_RESOLVE', hand[1].gamecardId]]) {
    const web = await a.wait(v => v.pendingQuery?.callbackKey === key);
    await a.action('SUBMIT_QUERY_CHOICE', { queryId: web.pendingQuery.id, selections: [answer] });
  }
  const swapSeat = async (previous: typeof a, name: string, godot: boolean) => {
    const retired = previous.next('forceLogout');
    const current = await login(name, godot);
    await retired;
    assert.equal((await current.api('current')).gameId, sandbox.gameId);
    await current.join(sandbox.gameId);
    return current;
  };
  await a.wait(v => v.pendingQuery?.callbackKey === 'PLAY_CARD_PAYMENT');
  a = await swapSeat(a, alice, true);
  assert.equal(a.view.step, 'payment');
  assert.equal(a.view.pending.ref, '203000096');
  assert.equal(a.view.players[0].deck_count, 46);
  assert.equal(a.view.strategy, 'ON');
  assert.equal(a.view.timerOwner, 0);
  await a.choose();
  // Drop the payer's connection without waiting for its confirmation.
  a.disconnect();
  a = await login(alice, false);
  assert.equal((await a.api('current')).gameId, sandbox.gameId);
  await a.join(sandbox.gameId);
  // The socket may close before the server accepts the command. Only a
  // freshly presented payment prompt permits an explicit new confirmation.
  if (a.view.pendingQuery) {
    assert.equal(a.view.pendingQuery.callbackKey, 'PLAY_CARD_PAYMENT');
    assert.equal(a.view.players[a.uid].deck.length, 46);
    console.log('PASS unacknowledged action restored an unpaid prompt, awaiting user confirmation');
    await a.action('SUBMIT_QUERY_CHOICE', { queryId: a.view.pendingQuery.id, selections: ['{}'] });
    await a.wait(v => v.priorityPlayerId === b.uid);
  }
  await b.wait(v => v.step === 'counter' && v.chain.length === 1);
  assert.equal(b.view.timerOwner, 0);
  const clock = b.view.players[0].timeRemaining;
  assert.equal(a.view.players[a.uid].deck.length, 42);
  assert.equal(a.view.players[a.uid].confrontationStrategy, 'ON');
  assert.equal(a.view.priorityPlayerId, b.uid);
  assert.equal(a.view.counterStack.length, 1);
  assert.equal(a.view.pendingQuery ?? null, null);
  b = await swapSeat(b, bob, true);
  assert.equal(b.view.step, 'counter');
  assert.equal(b.view.strategy, 'ON');
  assert.equal(b.view.timerOwner, 0);
  assert.ok(b.view.players[0].timeRemaining > 0 && b.view.players[0].timeRemaining <= clock);
  console.log('PASS disconnect on payment, no replay, restored priority, timer, strategy and terminal lock');
  await b.choose(b.view.options.find((c: any) => c.ref === '201000132').id);
  await b.wait(v => v.callbackKey === 'DECLARE_EFFECT_TARGET_MODE');
  await b.choose(b.view.options.find((c: any) => c.name.includes('对手')).id);
  await b.wait(v => v.callbackKey === 'DECLARE_EFFECT_TARGETS');
  assert.equal(b.view.min, 2);
  const grave = b.view.players[1].grave;
  // A partial two-card draft stays on the old client. Even a partial packet
  // cannot commit the selection or spend the card before switching devices.
  const rejected = b.next('error');
  await b.choose(grave[2].id);
  await rejected;
  b = await swapSeat(b, bob, false);
  const query = b.view.pendingQuery;
  assert.equal(query.callbackKey, 'DECLARE_EFFECT_TARGETS');
  assert.equal(query.minSelections, 2);
  assert.equal(b.view.players[a.uid].exile.length, 0);
  const source = b.view.players[a.uid].grave;
  await b.action('SUBMIT_QUERY_CHOICE', { queryId: query.id, selections: [source[2].gamecardId, source[1].gamecardId] });
  await b.wait(v => v.pendingQuery?.callbackKey === 'PLAY_CARD_PAYMENT');
  b = await swapSeat(b, bob, true);
  assert.equal(b.view.step, 'payment');
  assert.equal(b.view.players[0].deck_count, 48);
  await b.choose();
  await a.wait(v => v.priorityPlayerId === a.uid && v.counterStack.length === 2);
  await a.action('PASS_CONFRONTATION', {});
  await Promise.all([a.wait(v => v.phase === 'MAIN' && v.players[a.uid].unitZone[0]?.gamecardId === target.gamecardId),
    b.wait(v => v.phaseKey === 'MAIN' && v.resolutions.length === 2)]);
  assert.deepEqual(b.view.resolutions.map((r: any) => [r.card.ref, r.owner, r.result]),
    [['201000132', 0, 'resolved'], ['203000096', 1, 'resolved']]);
  await b.choose(9999);
  await b.wait(v => v.done);
  await a.wait(v => v.gameStatus === 2 && v.winnerId === a.uid);
  // A delayed second surrender must not change the winner of an archived sandbox.
  await a.action('SURRENDER', {});
  await waitMs(250);
  assert.equal(a.view.winnerId, a.uid);
  assert.equal(b.view.winner, 1);
  console.log('PASS mixed sandbox, interrupted multi-target draft, payment takeover and both LIFO resolutions');
}

// Exercise both invite directions on the Web/native and native/native transports.
async function invites(hostName: string, guestName: string, hostNative: boolean, guestNative: boolean) {
  const h = await login(hostName, hostNative);
  const g = await login(guestName, guestNative);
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
  if (!hostNative) {
    // The guest has a seat, but its PlayerState does not exist until it joins.
    // Hold that join back so the first Web projection is exercised every run.
    const initial = h.next('gameStateUpdate',v=>v.gameId===room.gameId);
    h.emit('joinGame',{gameId:room.gameId,seat:'player'});
    const view = await initial;
    assert.equal(view.phase,'INIT');
    assert.equal(view.players[g.uid],undefined);
    assert.deepEqual(view.players[h.uid].playerStatus,{rules:[],wealth:0,contributions:[]});
    await Promise.all([h.wait(v=>v.phase==='RPS'),g.join(room.gameId)]);
    console.log('PASS Web host receives one initialized seat, then RPS after native guest joins');
  } else {
    await Promise.all([h.join(room.gameId),g.join(room.gameId)]);
  }
  if (hostNative) await h.choose(1010); else await h.action('RPS_CHOICE',{choice:'ROCK'});
  if (guestNative) await g.choose(1012); else await g.action('RPS_CHOICE',{choice:'SCISSORS'});
  await h.wait(v=>hostNative ? v.step==='order' : v.phase==='FIRST_PLAYER_CHOICE');
  if (hostNative) await h.choose(1001); else await h.action('CHOOSE_FIRST_PLAYER',{firstPlayerUid:h.uid});
  await Promise.all([h.wait(v=>hostNative ? v.step==='mulligan' : v.phase==='MULLIGAN'),
    g.wait(v=>guestNative ? v.step==='mulligan' : v.phase==='MULLIGAN')]);
  if (guestNative) await g.choose(); else await g.action('MULLIGAN',[]);
  if (hostNative) await h.choose(h.view.options[0].id); else await h.action('MULLIGAN',[]);
  await h.wait(v=>hostNative ? ['main','erosion'].includes(v.step) : ['MAIN','EROSION'].includes(v.phase));
  if (hostNative) await h.choose(9999); else await h.action('SURRENDER',{});
  await Promise.all([h.wait(v=>hostNative ? v.done : v.gameStatus===2),g.wait(v=>guestNative ? v.done : v.gameStatus===2)]);
  h.disconnect();
  g.disconnect();
  console.log('PASS invite, decline, accept, leave/rejoin, seat uniqueness, ready, RPS, order, mulligan',
    hostNative ? 'native' : 'web', '->', guestNative ? 'native' : 'web', hostName);
}

try {
  await run(first, second);
  await invites(first, second, true, false);
  await invites(second, first, false, true);
  await invites(first, second, true, true);
  await invites(second, first, true, true);
} finally { connections.forEach(c => c.disconnect()); }
