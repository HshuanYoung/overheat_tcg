// node --import tsx --test script/test-client-battle.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initServerCardLibrary } from '../server/card_loader';
import { ClientBattle } from '../server/clientBattle';
import { ServerGameService as rules } from '../server/ServerGameService';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { gameViewForViewer, restoreQuerySelections } from '../server/gameView';
import { dispatch } from '../native/full/driver';
import { createFixture, createSteps } from './p0-battle-scenario.mts';
import type { GameState } from '../src/types/game';

await initServerCardLibrary();
const host = '731', guest = '954';
function fixture(sandbox = createFixture()) {
  return Object.assign(createSandboxGameState({
    sandbox, playerUid: host, playerName: '甲', opponentUid: guest, opponentName: '乙',
    gameId: 'sandbox_local',
  }), { skipResolutionDelay: true });
}
function restored(state: GameState): GameState {
  const copy = JSON.parse(JSON.stringify(state));
  rules.hydrateGameState(copy);
  return copy;
}
function play(battle: ClientBattle, state: GameState, uid: string, ids: number[]) {
  const { revision } = battle.view(state, uid)!;
  const result = battle.command(restored(state), uid, { revision, ids });
  assert('action' in result, 'expected a server action, got a private submenu');
  assert.throws(() => battle.command(state, uid, { revision, ids }), /过期/);
  return result;
}
function submenu(battle: ClientBattle, state: GameState, uid: string, ids: number[]) {
  const { revision } = battle.view(state, uid)!;
  const result = battle.command(restored(state), uid, { revision, ids });
  assert('view' in result, 'expected a private submenu');
  assert(result.view.revision > revision);
  return result.view;
}

test('friend spectators cannot act and only receive allowed hands, safe events and public details', () => {
  const state = fixture(), observer = 'viewer', battle = new ClientBattle();
  state.mode = 'friend';
  state.spectatorIds = [observer];
  const p = state.players[host], q = state.players[guest];
  q.exile.push({ ...q.deck.pop()!, cardlocation: 'EXILE', displayState: 'FRONT_FACEDOWN' });
  p.erosionBack[0] = { ...p.deck.pop()!, cardlocation: 'EROSION_BACK' };
  Object.assign(state, { isPublic: true, friendReadyDecks: { [host]: ['PRIVATE_SNAPSHOT'] },
    logs: ['PRIVATE_LOG', { text: 'PRIVATE_DETAIL', turn: 1, category: 'CARD_PLAYED', actorUid: host }] });
  const before = JSON.stringify(state);
  const view = battle.view(state, observer)!;
  assert.equal(JSON.stringify(state), before);
  assert.equal(view.watching, true);
  assert.equal(view.openHands, false);
  assert.deepEqual(view.players.map(p => p.uid), state.playerIds);
  assert.deepEqual(view.players.map(p => p.hand), [[], []]);
  assert.deepEqual(view.players.map(p => p.hand_count), [p.hand.length, q.hand.length]);
  assert.equal(view.players[0].back[0].ref, p.erosionBack[0].id);
  assert.equal(view.players[1].exile.at(-1).ref, '');
  assert.equal(view.events.length, 1);
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE_|gamecardId|pendingQuery|mulliganReveal/);
  assert.doesNotMatch(JSON.stringify(gameViewForViewer(state, observer)), /PRIVATE_|friendReadyDecks/);
  assert.equal(battle.view(restored(state), observer)!.revision, view.revision);
  for (const ids of [[9999], [1013], [1007], []]) {
    assert.throws(() => battle.command(state, observer, { ids, revision: view.revision }), /观战/);
  }
  state.openHands = true;
  const open = battle.view(state, observer)!;
  assert.deepEqual(open.players.map(p => p.hand.length), [p.hand.length, q.hand.length]);
  assert.equal(battle.view(restored(state), observer)!.revision, open.revision);
  assert.deepEqual(battle.view(state, host)!.players[1].hand, []);
  const next = { ...q.deck.pop()!, cardlocation: 'HAND' as const };
  q.hand.push(next);
  const changed = battle.view(state, observer)!;
  assert.equal(changed.players[1].hand.at(-1).ref, next.id);
  assert(changed.revision > open.revision);
  assert.equal(changed.step, 'waiting');
  assert.deepEqual(changed.options, []);
  assert.deepEqual(changed.buttons, []);
  state.phase = 'RPS';
  assert.deepEqual(battle.view(state, observer)!.players.map(p => p.hand), [[], []]);
  state.spectatorIds = [];
  assert.equal(battle.view(state, observer), null);
});

test('spectators follow temporary whole-hand, single-card and unresolved hand disclosures', () => {
  const state = fixture(), observer = 'viewer', client = new ClientBattle();
  state.mode = 'friend';
  state.spectatorIds = [observer];
  const p = state.players[host], card = p.hand[0];
  const visible = () => client.view(restored(state), observer)!.players[0].revealedHand;
  p.isHandPublic = 1;
  assert.equal(visible().length, p.hand.length);
  p.isHandPublic = 0;
  assert.deepEqual(visible(), []);
  p.revealedHandCardIds = [card.gamecardId];
  Object.assign(card, { data: { flameBombRevealedTurn: state.turnCount, flameBombRevealOwnerUid: host } });
  assert.deepEqual(visible().map((c: any) => c.ref), [card.id]);
  assert.equal(gameViewForViewer(state, observer)!.players[host].hand[0].id, card.id);
  state.turnCount++;
  assert.deepEqual(visible(), []);
  rules.enterCountering(state, host, { type: 'EFFECT', card, ownerUid: host, timestamp: 123 });
  const firstId = visible()[0].id;
  p.hand.reverse();
  assert.equal(visible()[0].slot, p.hand.length - 1);
  assert.equal(visible()[0].id, firstId);
  state.counterStack.pop();
  assert.deepEqual(visible(), []);
  rules.enterCountering(state, host, { type: 'EFFECT', card, ownerUid: host, timestamp: 124 });
  assert.notEqual(visible()[0].id, firstId);
  state.gameStatus = 2;
  state.winnerId = guest;
  assert.equal(client.view(restored(state), observer)!.winner, 1);
});

test('RPS, chooser, simultaneous mulligan, reconnect and winner are viewer-relative', () => {
  const state = fixture();
  const a = new ClientBattle(), b = new ClientBattle();
  const p = state.players[host], q = state.players[guest];
  p.mulliganDone = q.mulliganDone = false;
  state.phase = 'RPS';
  state.rps = { startedAt: Date.now(), round: 1, timeoutMs: 30000, choices: {} };
  assert.equal(a.view(state, 'outsider'), null);
  assert.equal(a.view({ ...state, phase: 'INIT' }, host), null);
  assert.equal(a.view({ ...state, status: 'WAITING' }, host), null);
  const before = JSON.stringify(state);
  const first = a.view(state, host)!, second = b.view(state, guest)!;
  for (const view of [first, second]) {
    assert.equal(view.step, 'rps');
    assert.equal(view.players[0].hand.length + view.players[1].hand.length, 0);
    assert.deepEqual(view.buttons.map((x: any) => x.id), [1010, 1011, 1012]);
  }
  assert.equal(JSON.stringify(state), before);
  assert.deepEqual(play(a, state, host, [1010]), { action: 'RPS_CHOICE', payload: { choice: 'ROCK' } });
  state.rps.choices[host] = 'ROCK';
  assert.equal(a.view(state, host)!.step, 'waiting');
  assert.doesNotMatch(JSON.stringify(b.view(state, guest)), /ROCK/);
  assert.deepEqual(b.command(state, guest, { revision: second.revision, ids: [1011] }),
    { action: 'RPS_CHOICE', payload: { choice: 'PAPER' } });
  state.rps.choices[guest] = 'PAPER';
  state.phase = 'FIRST_PLAYER_CHOICE';
  state.firstPlayerChoice = { chooserUid: guest, source: 'RPS', startedAt: Date.now(), timeoutMs: 30000 };
  assert.equal(a.view(state, host)!.step, 'waiting');
  assert.equal(b.view(state, guest)!.step, 'order');
  assert.deepEqual(play(b, state, guest, [1001]), { action: 'CHOOSE_FIRST_PLAYER', payload: { firstPlayerUid: guest } });
  state.currentTurnPlayer = 1;
  state.phase = 'MULLIGAN';
  const va = a.view(state, host)!, vb = b.view(state, guest)!;
  assert.equal(va.active, 1);
  assert.equal(vb.active, 0);
  assert.equal(vb.step, 'mulligan');
  assert.deepEqual(play(a, state, host, []), { action: 'MULLIGAN', payload: [] });
  p.mulliganDone = true;
  assert.equal(a.view(state, host)!.step, 'waiting');
  assert.deepEqual(b.command(state, guest, { revision: vb.revision, ids: [vb.options[0].id] }),
    { action: 'MULLIGAN', payload: [q.hand[0].gamecardId] });
  q.mulliganDone = true;
  assert.equal(b.view(state, guest)!.step, 'waiting');
  state.gameStatus = 2;
  state.winnerId = guest;
  assert.equal(a.view(state, host)!.winner, 1);
  const resumed = new ClientBattle().view(restored(state), guest)!;
  assert.equal(resumed.winner, 0);
  assert.equal(resumed.step, 'done');
  assert.deepEqual(resumed.players[1].hand, []);
});

test('a passive seat receives same-phase board changes but keeps its revision through clock-only updates', () => {
  const state = fixture(), viewer = new ClientBattle();
  const player = state.players[host];
  const first = viewer.view(state, guest)!;
  assert.equal(first.step, 'waiting');
  state.phaseTimerStart = Date.now() - 2000;
  player.timeRemaining -= 4000;
  player.hand.reverse();
  const timed = viewer.view(restored(state), guest)!;
  assert.equal(timed.revision, first.revision);
  assert(timed.players[1].timeRemaining < first.players[1].timeRemaining);
  player.unitZone[0] = { ...player.hand.shift()!, cardlocation: 'UNIT' };
  const placed = viewer.view(state, guest)!;
  assert.equal(placed.phaseKey, first.phaseKey);
  assert.equal(placed.step, 'waiting');
  assert(placed.revision > first.revision);
  player.unitZone[0].isExhausted = true;
  const exhausted = viewer.view(state, guest)!;
  assert(exhausted.revision > placed.revision);
  assert.equal(viewer.view(restored(state), guest)!.revision, exhausted.revision);
});

for (const exileTarget of [false, true]) test('Godot menus resolve in LIFO order, exiling the ' +
  (exileTarget ? 'declared revival target' : 'discarded twin'), async () => {
  let state: GameState = fixture();
  const clients = [new ClientBattle(), new ClientBattle()];
  const steps = createSteps(gameViewForViewer(state, host)!, gameViewForViewer(state, guest)!, exileTarget);
  for (const step of steps) {
    const side = step.actor, uid = state.playerIds[side], other = state.playerIds[1 - side];
    const view = clients[side].view(state, uid)!;
    const waiting = clients[1 - side].view(state, other)!;
    const expected = step.payload(gameViewForViewer(state, uid)!) as any;
    assert.deepEqual(view.players[1].hand, []);
    if (state.pendingQuery) {
      assert.equal(view.callbackKey, state.pendingQuery.callbackKey);
      assert.equal(view.queryType, state.pendingQuery.type);
      assert.equal(waiting.step, 'waiting');
      assert.equal(waiting.prompt, '');
      assert.equal(waiting.query, '');
      assert.deepEqual(waiting.options, []);
    }
    const select = (fn: (card: any) => boolean) => {
      const card = view.options.find(fn);
      assert.ok(card, step.name + ': ' + view.options.map((x: any) => x.name).join(', '));
      return card.id;
    };
    let ids: number[] = [];
    switch (step.name) {
      case 'host-on': case 'guest-on': ids = [1013]; break;
      case 'play-ambush': ids = [select(c => c.ref === '203000096' && c.kind === 'play')]; break;
      case 'counter-breath': ids = [select(c => c.ref === '201000132' && c.kind === 'play')]; break;
      case 'select-revival': case 'discard-twin': ids = [select(c => c.ref === '103000334')]; break;
      case 'select-grave': ids = [select(c => c.name.includes('对手'))]; break;
      case 'exile-twin-and-eagle': {
        // The first chimera is the revival target. The discarded twin has the same printed ID.
        const grave = view.players[1].grave;
        ids = [grave[exileTarget ? 0 : 2].id, grave[1].id].map(id => select(c => c.cardId === id));
        break;
      }
      case 'pass-and-resolve': ids = [1007]; break;
      default: assert.equal(view.step, 'payment');
    }
    const { action, payload } = play(clients[side], state, uid, ids);
    assert.equal(action, step.action, step.name);
    if (step.name !== 'select-grave') assert.deepEqual(payload, expected, step.name);
    state = restored(state);
    switch (action) {
      case 'SET_CONFRONTATION_STRATEGY': state.players[uid].confrontationStrategy = payload.strategy; break;
      case 'PLAY_CARD': await rules.playCard(state, uid, payload.cardId, payload.paymentSelection); break;
      case 'SUBMIT_QUERY_CHOICE': {
        const answer = restoreQuerySelections(state.pendingQuery, uid, payload.queryId, payload.selections);
        await rules.handleQueryChoice(state, uid, payload.queryId, answer);
        break;
      }
      case 'PASS_CONFRONTATION': await rules.passConfrontation(state, uid); break;
      default: assert.fail(action);
    }
    assert(step.expect(state), step.name + ' produced ' + state.phase + ' / ' + state.pendingQuery?.callbackKey);
  }
  for (let seat = 0; seat < 2; seat++) {
    const view = clients[seat].view(state, state.playerIds[seat])!;
    assert.deepEqual(view.resolutions.map((r: any) => [r.id, r.owner, r.card.ref, r.result]),
      [[1, 1 - seat, '201000132', 'resolved'], [2, seat, '203000096', exileTarget ? 'fizzled' : 'resolved']]);
    assert.deepEqual(new ClientBattle().view(restored(state), state.playerIds[seat])!.resolutions, view.resolutions);
  }
});

test('reject foreign seats, invalid or stale choices, and protect hidden cards, prompts and logs', () => {
  const state = fixture(), client = new ClientBattle();
  const hidden = state.players[guest].hand[0];
  state.players[host].erosionBack[0] = { ...state.players[host].deck.pop()!, cardlocation: 'EROSION_BACK' };
  const back = state.players[host].erosionBack[0]!;
  state.logs.push('PRIVATE_LOG');
  state.counterStack.push({ type: 'EFFECT', ownerUid: guest, card: hidden, timestamp: 123 });
  state.pendingQuery = { id: 'PRIVATE_QUERY', playerUid: host, type: 'SELECT_CARD', callbackKey: 'TEST',
    title: '选择', description: '选择两张', minSelections: 2, maxSelections: 2,
    options: [
      { card: hidden, label: 'PRIVATE_HAND', detail: 'PRIVATE_DETAIL', isMine: false, source: 'HAND' },
      { card: back, label: 'PRIVATE_BACK', source: 'EROSION_BACK' },
      { card: state.players[host].hand[0], disabled: true, label: 'PRIVATE_DISABLED' }
    ] };
  const v = client.view(state, host)!;
  assert.equal(v.chain.length, 0);
  assert.equal(v.options.length, 2);
  assert(!v.options[0].ref && !v.options[0].cardId);
  assert.equal(v.options[1].ref, back.id);
  assert(v.options[1].faceDown && v.options[1].cardId > 0);
  assert.equal(v.options[1].cardId, v.players[0].back[0].id);
  assert.doesNotMatch(JSON.stringify(v), /PRIVATE_|gamecardId|runtimeFingerprint|entries/);
  assert(!JSON.stringify(v).includes(hidden.gamecardId));
  const ids = v.options.map((o: any) => o.id);
  const submit = (selection: any) => client.command(state, host, { revision: v.revision, ids: selection });
  for (const invalid of [[ids[0]], [ids[0], ids[0]], ['1', '2'], [1.5, ids[1]], [1007], [9999, 1], [], null]) {
    assert.throws(() => submit(invalid));
  }
  state.pendingQuery.id = 'new';
  assert.throws(() => submit(ids), /过期/);
  assert.deepEqual(play(client, state, host, ids), { action: 'SUBMIT_QUERY_CHOICE',
    payload: { queryId: 'new', selections: [hidden.gamecardId, back.gamecardId] } });
  const waiting = new ClientBattle();
  const w = waiting.view(state, guest)!;
  assert.equal(w.players[1].back[0].ref, back.id);
  assert.equal(w.players[1].back[0].faceDown, true);
  assert.equal(w.step, 'waiting');
  assert.throws(() => waiting.command(state, guest, { revision: w.revision, ids: [1007] }));
  assert.throws(() => waiting.command(state, host, { revision: w.revision, ids }));
  assert.deepEqual(waiting.command(restored(state), guest, { revision: w.revision, ids: [9999] }), {
    action: 'SURRENDER',
    payload: {},
  });
});

function withUnits() {
  const state = fixture();
  const p = state.players[host];
  for (const [index, id] of ['103000081', '103000080'].entries()) {
    const card = p.deck.splice(p.deck.findIndex(c => c.id === id), 1)[0];
    p.unitZone[index] = { ...card, cardlocation: 'UNIT', displayState: 'FRONT_UPRIGHT' };
  }
  return state;
}

test('ability, crystal, cancellation and tap payments use the web engine without premature mutation', async () => {
  const state = withUnits(), client = new ClientBattle();
  const p = state.players[host];
  p.hand.push({ ...p.grave.pop()!, cardlocation: 'HAND' });
  const before = JSON.stringify(state);
  const view = client.view(state, host)!;
  const chimera = view.options.find((c: any) => c.ref === '103000334' && c.kind === 'play')!;
  const activate = view.options.find((c: any) => c.ref === '103000081' && c.kind === 'activate')!;
  const skill = play(client, state, host, [activate.id]);
  assert.deepEqual(skill, { action: 'ACTIVATE_EFFECT', payload: { cardId: p.unitZone[0]!.gamecardId, effectIndex: 0 } });
  const crystal = submenu(client, state, host, [chimera.id]);
  assert.equal(crystal.step, 'payment');
  assert.equal(crystal.timing, '支付费用');
  assert.deepEqual(crystal.payment, { kind: 'crystal', cost: 4, remaining: 4, capacity: 9 });
  assert.equal(crystal.pending.cardId, chimera.cardId);
  assert.equal(crystal.options[0].kind, 'crystal');
  assert.equal(crystal.options[0].sourceZone, 'hand');
  assert.equal(crystal.options[0].paymentMax, 3);
  assert.equal(submenu(client, state, host, [1006]).step, 'main');
  submenu(client, state, host, [chimera.id]);
  const tap = submenu(client, state, host, [crystal.options[0].id]);
  assert.equal(tap.options[0].kind, 'tap');
  assert.deepEqual(tap.payment, { kind: 'tap', cost: 4, remaining: 1, capacity: 9 });
  assert.equal(tap.options[0].sourceZone, 'unit');
  assert.equal(tap.options[0].slot, 0);
  assert.equal(tap.options[0].paymentMin, 1);
  assert.equal(tap.options[0].paymentMax, 1);
  assert.equal(tap.max, 1);
  const { action, payload } = play(client, state, host, [tap.options[0].id]);
  assert.equal(action, 'PLAY_CARD');
  assert.deepEqual(payload.paymentSelection, {
    feijingCardId: p.hand[2].gamecardId, exhaustUnitIds: [p.unitZone[0]!.gamecardId],
  });
  assert.equal(JSON.stringify(state), before);
  await rules.playCard(state, host, payload.cardId, payload.paymentSelection);
  assert.equal(p.playZone[0]!.id, chimera.ref);
  assert(p.unitZone[0]!.isExhausted);
});

test('alliance order, current battle defense, damage, erosion and discard route to web actions', async () => {
  const state = withUnits(), a = new ClientBattle(), b = new ClientBattle();
  const p = state.players[host], q = state.players[guest];
  assert.deepEqual(play(a, state, host, [1003]), { action: 'END_PHASE', payload: 'DECLARE_BATTLE' });
  state.phase = 'BATTLE_DECLARATION';
  const attack = a.view(state, host)!;
  const attackers = attack.options.filter((c: any) => c.kind === 'attack').map((c: any) => c.id).reverse();
  const ability = attack.options.find((c: any) => c.kind === 'activate');
  assert(ability);
  assert(!attack.buttons.some((b: any) => b.id === 1009));
  assert.throws(() => a.command(state, host, { revision: attack.revision, ids: [ability.id, attackers[0]] }));
  const skill = play(a, state, host, [ability.id]);
  assert.deepEqual(skill, { action: 'ACTIVATE_EFFECT',
    payload: { cardId: p.unitZone[ability.slot]!.gamecardId, effectIndex: 0 } });
  const branch = restored(state);
  await rules.activateEffect(branch, host, skill.payload.cardId, skill.payload.effectIndex);
  assert.equal(branch.counterStack[0].type, 'EFFECT');
  assert.equal(new ClientBattle().view(branch, guest)!.chain[0].sourceZone, 'exile');
  const physical = [p.unitZone[1]!.gamecardId, p.unitZone[0]!.gamecardId];
  assert.deepEqual(play(a, state, host, attackers), { action: 'ATTACK', payload: { attackerIds: physical, isAlliance: true } });
  state.phase = 'DEFENSE_DECLARATION';
  state.battleState = { battleId: 'battle-1', attackers: physical, isAlliance: true };
  const defense = b.view(state, guest)!;
  assert.equal(defense.step, 'defense');
  assert.equal(a.view(state, host)!.step, 'waiting');
  state.battleState.battleId = 'battle-2';
  assert.throws(() => b.command(state, guest, { revision: defense.revision, ids: [] }), /过期/);
  assert.deepEqual(play(b, state, guest, [defense.options[0].id]), {
    action: 'DEFEND', payload: { defenderId: q.unitZone[0]!.gamecardId, battleId: 'battle-2' } });
  state.phase = 'BATTLE_FREE';
  state.battleState.askConfront = 'ASKING_OPPONENT';
  assert.deepEqual(play(b, state, guest, [1007]), { action: 'END_PHASE', payload: 'DECLINE_CONFRONTATION' });
  state.phase = 'DAMAGE_CALCULATION';
  assert.equal(play(a, state, host, [1007]).action, 'RESOLVE_DAMAGE');
  state.phase = 'EROSION';
  p.erosionFront[0] = { ...p.deck.pop()!, cardlocation: 'EROSION_FRONT' };
  const recover = a.view(state, host)!.options[0];
  assert.deepEqual(play(a, state, host, [recover.id]), {
    action: 'EROSION_CHOICE', payload: { choice: 'C', selectedCardId: p.erosionFront[0].gamecardId } });
  state.phase = 'DISCARD';
  while (p.hand.length < 7) p.hand.push({ ...p.deck.pop()!, cardlocation: 'HAND' });
  assert.deepEqual(play(a, state, host, [a.view(state, host)!.options[0].id]),
    { action: 'DISCARD', payload: { cardId: p.hand[0].gamecardId } });
});

test('a real hand ability only discloses its source after the grave cost, then enters the field', async () => {
  const sandbox = createFixture();
  sandbox.players.player.hand.push({ cardRef: '103000334' }, { cardRef: '101000292' });
  sandbox.players.player.grave = [{ cardRef: '103000081' }, { cardRef: '104000175' }];
  const state = fixture(sandbox);
  const a = new ClientBattle(), b = new ClientBattle();
  const skill = a.view(state, host)!.options.find((o: any) => o.kind === 'activate' && o.ref === '101000292');
  assert(skill);
  const { payload } = play(a, state, host, [skill.id]);
  await rules.activateEffect(state, host, payload.cardId, payload.effectIndex);
  assert.deepEqual(b.view(state, guest)!.players[1].revealedHand, []);
  const cost = a.view(state, host)!;
  assert.equal(cost.callbackKey, 'ACTIVATE_COST_RESOLVE');
  assert.deepEqual(cost.options.map((c: any) => [c.sourceZone, c.owner, c.slot]), [['grave', 0, 0], ['grave', 0, 1]]);
  const answer = play(a, state, host, cost.options.map((c: any) => c.id));
  await rules.handleQueryChoice(state, host, answer.payload.queryId, answer.payload.selections);
  const declared = b.view(restored(state), guest)!;
  assert.deepEqual(declared.players[1].revealedHand.map((c: any) => [c.slot, c.ref]), [[3, '101000292']]);
  assert.equal(declared.chain[0].cardId, declared.players[1].revealedHand[0].cardId);
  await rules.resolveCounterStack(state);
  const resolved = b.view(restored(state), guest)!;
  assert.equal(resolved.players[1].hand_count, 3);
  assert.deepEqual(resolved.players[1].revealedHand, []);
  assert.equal(resolved.players[1].units[0].ref, '101000292');
  assert.deepEqual(resolved.players[1].units[0].chainOrders, []);
});

test('resolution outcomes come from the rules and concealed sources never transmit art', async () => {
  const state = fixture();
  const p = state.players[host];
  const story = p.hand.shift()!;
  story.cardlocation = 'PLAY';
  p.playZone.push(story);
  const hidden = state.players[guest].hand[0];
  state.phase = 'COUNTERING';
  state.previousPhase = 'MAIN';
  state.counterStack = [
    { type: 'PLAY', ownerUid: host, timestamp: 1, card: story, declaredTargets: [] },
    { type: 'EFFECT', ownerUid: guest, timestamp: 2, card: hidden, isNegated: true },
  ];
  await rules.resolveCounterStack(state);
  const outcomes = new ClientBattle().view(state, host)!.resolutions;
  assert.equal(outcomes.length, 2);
  assert.deepEqual(outcomes[0], { id: 1, order: 2, owner: 1, card: {}, result: 'negated' });
  assert.equal(outcomes[1].order, 1);
  assert.equal(outcomes[1].result, 'fizzled');
  assert.equal(outcomes[1].card.ref, story.id);
});

test('hand links 2 and 5 stay public through 5, then close before 1, including after a seat takeover', () => {
  const state = fixture();
  const p = state.players[host], source = p.hand[1], visible = p.grave[0];
  for (const [idx, card] of [visible, source, visible, visible, source].entries()) {
    rules.enterCountering(state, host, { type: 'EFFECT', card, ownerUid: host, timestamp: idx + 1 });
  }
  const current = new ClientBattle();
  for (let remaining = 5; remaining > 0; remaining--) {
    const orders = [2, 5].filter(n => n <= remaining);
    for (const viewer of [current, new ClientBattle()]) {
      const view = viewer.view(restored(state), guest)!;
      assert.deepEqual(view.chain.map(entry => entry.order), Array.from({ length: remaining }, (_, i) => i + 1));
      assert.deepEqual(view.players[1].revealedHand.map(card => card.chainOrders), orders.length ? [orders] : []);
      assert.deepEqual(view.players[1].hand, []);
    }
    const web = gameViewForViewer(restored(state), guest)!;
    assert.equal(web.players[host].hand[1].id, orders.length ? source.id : '');
    const owner = new ClientBattle().view(restored(state), host)!;
    assert.equal(owner.players[0].hand[1].ref, source.id);
    assert.deepEqual(owner.players[0].hand[1].chainOrders, orders);
    state.counterStack.pop();
  }
});

test('only the activated physical hand instance is exposed until its last unresolved link', () => {
  const state = fixture(), client = new ClientBattle();
  const p = state.players[host], source = p.hand[1];
  p.hand.push({ ...p.grave.shift()!, cardlocation: 'HAND' }); // Identical printing, different physical card.
  const link = () => rules.enterCountering(state, host,
    { type: 'EFFECT', card: source, ownerUid: host, timestamp: 123 });
  link();
  link();
  const a = client.view(state, guest)!;
  assert.equal(a.phase, '主要阶段');
  assert.equal(a.phaseKey, 'COUNTERING');
  assert.equal(a.timing, '对抗');
  assert.deepEqual(a.chain.map(c => [c.order, c.owner, c.sourceZone, c.slot, c.kind]),
    [[1, 1, 'hand', 1, 'EFFECT'], [2, 1, 'hand', 1, 'EFFECT']]);
  const exposed = a.players[1].revealedHand;
  assert.equal(exposed.length, 1);
  assert.deepEqual(exposed[0].chainOrders, [1, 2]);
  assert.equal(exposed[0].cardId, a.chain[0].cardId);
  assert.equal(exposed[0].cardId, a.chain[1].cardId);
  assert.deepEqual(a.players[1].hand, []);
  assert(!JSON.stringify(a).includes(source.gamecardId));
  const web = gameViewForViewer(state, guest)!;
  assert.deepEqual(web.players[host].hand.map(c => c.id), ['', source.id, '']);
  assert(!JSON.stringify(web).includes('handSourceId'));
  const own = new ClientBattle().view(restored(state), host)!;
  assert.deepEqual(own.players[0].hand.map((c: any) => c.chainOrders), [[], [1, 2], []]);
  state.counterStack.pop();
  assert.deepEqual(client.view(state, guest)!.players[1].revealedHand[0].chainOrders, [1]);
  state.counterStack.pop();
  for (const viewer of [client, new ClientBattle()]) {
    const after = viewer.view(restored(state), guest)!;
    assert.deepEqual(after.players[1].revealedHand, []);
    assert.deepEqual(after.chain, []);
    assert.equal(after.pending, null);
  }
  assert.equal(gameViewForViewer(state, guest)!.players[host].hand[1].id, '');
  link();
  assert.notEqual(client.view(state, guest)!.chain[0].cardId, exposed[0].cardId);
  rules.moveCard(state, host, 'HAND', host, 'PLAY', source.gamecardId);
  const inPlay = client.view(restored(state), guest)!;
  assert.equal(inPlay.players[1].hand_count, 2);
  assert.deepEqual(inPlay.players[1].revealedHand, []);
  assert.equal(inPlay.chain[0].sourceZone, 'play');
  assert.equal(inPlay.chain[0].cardId, inPlay.players[1].play[0].cardId);
  rules.moveCard(state, host, 'PLAY', host, 'HAND', p.playZone[0].gamecardId);
  const returned = new ClientBattle().view(restored(state), guest)!;
  assert.deepEqual(returned.players[1].revealedHand, []);
  assert.deepEqual(returned.chain, []);
});

test('a popped hand effect waiting on a selection remains visible across reconnect and closes once', async () => {
  const state = fixture(), client = new ClientBattle();
  const source = state.players[host].hand[1];
  source.effects = [{ id: 'test-paused-link', type: 'ACTIVATE', description: '选择',
    execute: async (_card, g) => {
      g.pendingQuery = { id: 'test', title: '选择', playerUid: host, description: '选择',
        type: 'SELECT_CHOICE', callbackKey: 'TEST', options: [{ id: 'ok', label: '确认' }],
        minSelections: 1, maxSelections: 1 };
    } }];
  rules.enterCountering(state, host, { type: 'EFFECT', card: source, ownerUid: host, timestamp: 1 });
  await rules.resolveCounterStack(state);
  assert.equal(state.counterStack.length, 0);
  assert.equal(state.pendingQuery?.id, 'test');
  const resumed = restored(state);
  const waiting = client.view(resumed, guest)!;
  assert.deepEqual(waiting.resolutions, []);
  assert.deepEqual(waiting.players[1].revealedHand[0].chainOrders, [1]);
  assert.equal(waiting.chain[0].cardId, waiting.players[1].revealedHand[0].cardId);
  assert.equal(gameViewForViewer(resumed, guest)!.players[host].hand[1].id, source.id);
  assert(!JSON.stringify(gameViewForViewer(resumed, guest)).includes('pendingStackResolution'));
  await rules.handleQueryChoice(resumed, host, 'test', ['ok']);
  const result = client.view(resumed, guest)!;
  assert.deepEqual(result.players[1].revealedHand, []);
  assert.deepEqual(result.chain, []);
  assert.deepEqual(result.resolutions, [{ id: 1, order: 1, result: 'resolved', owner: 1, card: {} }]);
  assert.equal(gameViewForViewer(resumed, guest)!.players[host].hand[1].id, '');
});

test('arrival order, physical slots, private faces, changing fees and damage survive projection', () => {
  const sandbox = createFixture(), setup = sandbox.players.player;
  setup.hand = [{ cardRef: '101140062' }];
  setup.unitZone[4] = { cardRef: '103000081' };
  setup.itemZone = [{ cardRef: '303090053' }, { cardRef: '304000019' }];
  setup.erosionBack[7] = { cardRef: '104000175' };
  setup.erosionFront[3] = { cardRef: '103000081' };
  setup.exile = [{ cardRef: '103000334' }, { cardRef: '104000175', displayState: 'FRONT_FACEDOWN' },
    { cardRef: '103090329' }];
  const state = fixture(sandbox);
  const unit = state.players[host].unitZone[4]!;
  unit.temporaryDamageBuff = 2;
  unit.temporaryBuffSources = { damage: '测试效果' };
  const own = new ClientBattle().view(state, host)!.players[0];
  const other = new ClientBattle().view(state, guest)!.players[1];
  for (const p of [own, other]) {
    assert.deepEqual(p.units.map((c: any) => [c.slot, c.damage, c.baseDamage]), [[4, 3, 1]]);
    assert(p.units[0].influences.some((e: any) => e.source === '测试效果' && e.description.includes('+2')));
    assert.deepEqual(p.items.map((c: any) => [c.slot, c.ref]), [[0, '303090053'], [1, '304000019']]);
    assert.equal(p.front[0].slot, 3);
    assert.equal(p.back[0].slot, 7);
    assert(p.back[0].faceDown && p.back[0].cardId > 0 && p.back[0].ref === '104000175');
    assert.deepEqual(p.grave.map((c: any) => c.ref), ['103000334', '103090329']);
  }
  assert.deepEqual(own.exile.map((c: any) => c.ref), ['103000334', '104000175', '103090329']);
  assert(own.exile[1].concealed && !own.exile[1].faceDown);
  assert.deepEqual(other.exile.map((c: any) => c.ref || ''), ['103000334', '', '103090329']);
  assert(other.exile[1].faceDown && !other.exile[1].cardId);
  assert.equal(own.hand[0].baseCost, 3);
  assert.equal(own.hand[0].cost, 2);
  assert(own.hand[0].influences.some((e: any) => e.source === own.hand[0].name && e.description));
});

test('mulligan snapshot contains the real opening hand before later draws, and only for its owner', async () => {
  const local = await dispatch({ op: 'start', order: 'first', auto: true });
  assert.equal(local.step, 'mulligan');
  assert.equal(local.options.length, 4);
  const after = await dispatch({ op: 'act', ids: [local.options[0].id], revision: local.revision });
  assert.equal(after.error, '');
  assert.equal(after.mulliganHand.length, 4);
  assert.deepEqual(after.mulliganHand.slice(0, 3).map((c: any) => c.cardId),
    local.options.slice(1).map((c: any) => c.cardId));
  assert(!after.mulliganHand.some((c: any) => c.cardId === local.options[0].cardId));
  assert.deepEqual((await dispatch({ op: 'project', seat: 1 })).mulliganHand, []);
  const state = fixture(), p = state.players[host];
  state.phase = 'MULLIGAN';
  p.mulliganDone = state.players[guest].mulliganDone = false;
  rules.applyMulligan(p, [p.hand[0].gamecardId], { reveal: true });
  const expected = p.hand.map(c => c.id);
  p.hand.push({ ...p.deck.shift()!, cardlocation: 'HAND' });
  const a = new ClientBattle().view(restored(state), host)!;
  assert.deepEqual(a.mulliganHand.map((c: any) => c.ref), expected);
  assert.deepEqual(new ClientBattle().view(restored(state), guest)!.mulliganHand, []);
  state.phase = 'MAIN';
  assert.deepEqual(new ClientBattle().view(restored(state), host)!.mulliganHand, []);
});

test('青衣断魂 from front erosion and non-top 苍穹的飞狮「奇美拉」 use their physical command', async () => {
  for (const ref of ['104010220', '103000084']) {
    const setup = createFixture();
    const side = setup.players.player;
    side.erosionFront[2] = { cardRef: '104010220' };
    side.grave.unshift({ cardRef: '103000084' });
    for (const [i, cardRef] of ['103000080', '103000081', '103000083'].entries()) {
      side.unitZone[i * 2] = { cardRef };
    }
    const state = fixture(setup);
    const battle = new ClientBattle();
    const view = battle.view(state, host)!;
    const source = ref === '104010220' ? view.players[0].front[0] : view.players[0].grave[0];
    assert.equal(source.ref, ref);
    const entry = view.options.find((o: any) => o.cardId === source.id && o.kind === 'activate');
    assert(entry);
    const { action, payload } = play(battle, state, host, [entry.id]);
    assert.equal(action, 'ACTIVATE_EFFECT');
    await rules.activateEffect(state, host, payload.cardId, payload.effectIndex);
    if (ref === '103000084') {
      const cost = battle.view(state, host)!;
      assert.equal(cost.min, 3);
      const answer = play(battle, state, host, cost.options.map((o: any) => o.id));
      await rules.handleQueryChoice(state, host, answer.payload.queryId, answer.payload.selections);
    }
    await rules.resolveCounterStack(state);
    const resolved = battle.view(state, host)!;
    assert(resolved.players[0].units.some((unit: any) => unit.ref === ref));
    assert(!resolved.players[0].grave.some((card: any) => card.ref === ref));
    assert(!resolved.players[0].front.some((card: any) => card.ref === ref));
    if (ref === '103000084') assert.equal(resolved.players[0].units.length, 1);
  }
});

test('surrender [9999] bypasses stale revision and cinema lock while invalid arrays still fail, and keywords project', () => {
  const state = withUnits();
  const unit = state.players[host].unitZone[0]!;
  unit.isrush = unit.baseIsrush = true;
  unit.isHeroic = unit.baseHeroic = true;
  unit.isAnnihilation = unit.baseAnnihilation = true;
  unit.isShenyi = unit.baseShenyi = true;
  const client = new ClientBattle();
  const v = client.view(state, host)!;
  const projected = v.players[0].units[0];
  assert.equal(projected.rush, true);
  assert.equal(projected.heroic, true);
  assert.equal(projected.annihilation, true);
  assert.equal(projected.shenyi, true);

  state.cinema = { seq: 5, until: Date.now() + 5000, events: [] } as any;
  assert.throws(() => client.command(state, host, { revision: v.revision, ids: [1003] }));
  assert.deepEqual(client.command(state, host, { revision: Math.max(0, v.revision - 1), ids: [9999] }), {
    action: 'SURRENDER',
    payload: {},
  });
  assert.throws(() => client.command(state, host, { revision: v.revision, ids: [9999, 1] }));
});
