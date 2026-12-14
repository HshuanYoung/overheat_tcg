// node --import tsx --test script/test-duel-cinema.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixture } from './p0-battle-scenario.mts';
import { initServerCardLibrary } from '../server/card_loader';
import { ServerGameService as rules } from '../server/ServerGameService';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { ClientBattle } from '../server/clientBattle';
import { gameViewForViewer } from '../server/gameView';
import { awaitingPlayRoute, scheduleCinema } from '../server/gameTime';
import { AtomicEffectExecutor as atomic } from '../src/services/AtomicEffectExecutor';
import { dealUnpreventableSelfDamage, destroyByEffect, moveCard } from '../src/scripts/BaseUtil';
import { projectCinema } from '../src/lib/duelCinema';
import type { GameState, Rarity } from '../src/types/game';

await initServerCardLibrary();
const host = 'player-one', guest = 'player-two';
const ref = (cardRef: string) => ({ cardRef });
function fixture(hand: string[] = ['103000080'], allies = ['101130233', '101130233']) {
  const sandbox = createFixture();
  const setup = sandbox.players.player;
  setup.hand = hand.map(ref);
  setup.unitZone = [null, allies[0] ? ref(allies[0]) : null, null, null, allies[1] ? ref(allies[1]) : null, null];
  const g = createSandboxGameState({ sandbox, gameId: 'cinema', playerUid: host, opponentUid: guest,
    playerName: '甲', opponentName: '乙' });
  Object.assign(g, { skipResolutionDelay: true });
  for (const uid of g.playerIds) g.players[uid].confrontationStrategy = 'ON';
  return g;
}
function restored(g: GameState) {
  const copy = JSON.parse(JSON.stringify(g));
  rules.hydrateGameState(copy);
  return copy as GameState;
}
const events = (g: GameState) => g.cinema!.events;

test('P8 1.1 OFF / no legal AUTO response: center to actual unit or item slot, no legacy stack delay', async t => {
  t.mock.method(rules, 'waitForVisualDelay', async () => assert.fail('unanswered play got a second visual pause'));
  for (const id of ['103000080', '301140059']) {
    for (const strategy of ['OFF', 'AUTO'] as const) {
      const g = fixture([id]), p = g.players[host];
      g.players[guest].confrontationStrategy = strategy;
      g.players[guest].hand = [];
      const card = p.hand[0];
      await rules.playCard(g, host, card.gamecardId, {});
      assert.equal(awaitingPlayRoute(g),true,'defer early PLAY_CARD acknowledgement');
      const updates: string[] = [];
      await rules.applyConfrontationStrategy(g, async state => {
        assert.equal(awaitingPlayRoute(state),false,'initial resolution frame must run');
        scheduleCinema(state, 1000);
        const w = gameViewForViewer(state, guest)!.cinema!.waiting;
        if (w) updates.push(w.zone);
      });
      assert.deepEqual(updates, ['center']);
      const clips = events(g).filter(e=>e.kind === 'play' || e.kind === 'enter');
      assert.equal(clips.length, 2);
      assert.deepEqual(clips.map(e => [e.kind,e.from.zone,e.to.zone]), [
        ['play','hand','center'], ['enter','center',id === '301140059' ? 'item' : 'unit']]);
      assert.equal(clips[1].startAt, clips[0].startAt! + clips[0].ms);
      const slot = id === '301140059' ? p.itemZone : p.unitZone;
      assert.equal(slot[clips[1].to.index]?.gamecardId, card.gamecardId);
      assert(!events(g).some(e => e.to.zone === 'play' || e.from.zone === 'play'));
      assert(!g.cinema!.waiting);
    }
  }
});

test('P8 1.1 early payment callback waits for the command to decide automatic versus manual', async () => {
  for (const strategy of ['AUTO','ON'] as const) {
    const g=fixture(['201000059']), p=g.players[host];
    g.players[guest].hand=[];
    g.players[guest].confrontationStrategy=strategy;
    await rules.playCard(g,host,p.hand[0].gamecardId,{});
    await rules.handleQueryChoice(g,host,g.pendingQuery!.id,[p.unitZone[4]!.gamecardId]);
    let skipped=0;
    const publish=async (state:GameState)=>{
      if (awaitingPlayRoute(state)) { skipped++;return; }
      scheduleCinema(state,1000);
    };
    await rules.handleQueryChoice(g,host,g.pendingQuery!.id,['{}'],publish);
    assert.equal(skipped,1);
    assert(events(g).every(e=>e.startAt===undefined));
    await rules.applyConfrontationStrategy(g,publish);
    scheduleCinema(g,1000);
    assert.equal(awaitingPlayRoute(g),false);
    const route=strategy==='AUTO'?'center':'waiting';
    assert.equal(events(g)[2].to.zone,route);
    if(strategy==='ON')await rules.passConfrontation(g,guest,publish);
    assert.deepEqual(events(g).map(e=>e.kind),['pay','pay','play','move']);
    assert.equal(events(g)[3].from.zone,route);
    assert.equal(events(g)[3].to.zone,'grave');
  }
});

test('P8 1.2 / 1.3 / 1.6 expire the clip, resume either seat, then pass or commit second and third story', async () => {
  const original = fixture(['103000080','201000132']);
  const id = original.players[host].hand[0].gamecardId;
  await rules.playCard(original,host,id,{});
  scheduleCinema(original,1000);
  scheduleCinema(original,original.cinema!.until + 12000);
  original.spectatorIds = ['viewer'];
  const waiting = {owner:0,zone:'waiting',index:0};
  for (const uid of [host, guest, 'viewer']) {
    const web = gameViewForViewer(restored(original),uid)!.cinema!;
    assert.deepEqual(web.waiting,waiting);
    assert.deepEqual(web.events,[]);
    if (uid === 'viewer') continue;
    const native = new ClientBattle().view(restored(original),uid)!;
    assert.deepEqual(native.cinema.waiting,{...waiting,owner:uid === guest ? 1 : 0});
    assert.deepEqual(native.cinema.events,[]);
    assert.equal(native.chain[0].order,1);
    assert.equal(native.players[native.cinema.waiting.owner].play[0].cardId,native.chain[0].cardId);
  }
  const declined = restored(original);
  await rules.passConfrontation(declined,guest);
  assert.deepEqual(events(declined).map(e=>[e.kind,e.from.zone,e.to.zone]),[['enter','waiting','unit']]);
  const g = restored(original);
  for (const uid of [guest,host]) {
    const response = g.players[uid].hand.find(c=>c.id === '201000132')!;
    await rules.playCard(g,uid,response.gamecardId,{});
    assert.equal(g.pendingQuery?.callbackKey,'DECLARE_EFFECT_TARGET_MODE');
    const mode = g.pendingQuery!.options.find(o=>o.value === (uid===guest?'OPPONENT_GRAVE':'SELF_GRAVE'))!;
    await rules.handleQueryChoice(g,uid,g.pendingQuery!.id,[mode.id]);
    await rules.handleQueryChoice(g,uid,g.pendingQuery!.id,g.players[host].grave.map(c=>c.gamecardId));
    assert.equal(g.pendingQuery!.callbackKey,'PLAY_CARD_PAYMENT');
    if (uid === guest) {
      assert.deepEqual(events(g),[]);
      assert.deepEqual(projectCinema(g,0).waiting,waiting);
      assert.equal(g.counterStack.length,1);
    }
    await rules.handleQueryChoice(g,uid,g.pendingQuery!.id,['{}']);
    assert(!g.cinema!.waiting);
    assert.equal(events(g).filter(e=>e.from.zone==='waiting' && e.to.zone==='play').length,1);
  }
  assert.deepEqual(g.counterStack.map(s=>s.linkNumber),[1,2,3]);
  await rules.passConfrontation(g,guest);
  assert.deepEqual(g.stackResolutions!.map(s=>s.order),[3,2,1]);
  assert.deepEqual(events(g).filter(e=>e.kind==='enter').map(e=>e.from.zone),['play']);
  assert.equal(events(g).filter(e=>e.kind==='play').length,2);
  assert.equal(new Set(events(g).map(e=>e.seq)).size,events(g).length);
});

test('P8 1.3 / 1.4 洛·李斯 cost prompt keeps the rail, committed ability moves once, stolen play never enters', async () => {
  const sandbox = createFixture();
  sandbox.players.player.hand = [ref('103000080')];
  sandbox.players.opponent.hand = ['103000080','103000081','103000083'].map(ref);
  sandbox.players.opponent.unitZone = [ref('104020335'),ref('104020337'),ref('104020338'),null,null,null];
  const g = createSandboxGameState({sandbox,gameId:'ability',playerUid:host,opponentUid:guest,playerName:'甲',opponentName:'乙'});
  Object.assign(g,{skipResolutionDelay:true});
  const q = g.players[guest];
  const id = g.players[host].hand[0].gamecardId;
  await rules.playCard(g,host,id,{});
  await rules.activateEffect(g,guest,q.unitZone[1]!.gamecardId,1);
  assert.equal(g.pendingQuery!.callbackKey,'ACTIVATE_COST_RESOLVE');
  assert.equal(g.cinema!.waiting!.zone,'waiting');
  assert(!events(g).some(e=>e.to.zone==='play'));
  await rules.handleQueryChoice(g,guest,g.pendingQuery!.id,q.hand.map(c=>c.gamecardId));
  assert.deepEqual(g.counterStack.map(s=>s.type),['PLAY','EFFECT']);
  assert.equal(events(g).filter(e=>e.from.zone==='waiting' && e.to.zone==='play').length,1);
  await rules.passConfrontation(g,host);
  assert.deepEqual(g.stackResolutions!.map(s=>s.result),['resolved','negated']);
  assert.equal(q.hand[0].id,'103000080');
  assert.notEqual(q.hand[0].gamecardId,id); // A return to hand gets a fresh private ID.
  assert(!events(g).some(e=>e.kind==='enter'));
  const stolen = events(g).find(e=>e.from.zone==='play' && e.to.zone==='hand')!;
  assert.equal(stolen.to.owner,1);
  assert.equal(stolen.card,undefined);
});

test('P8 1.4 a pending OHR moved to hand before resolution renews its identity without leaving a stale marker', async () => {
  const g = fixture(['101100096:OHR']), p = g.players[host];
  const id = p.hand[0].gamecardId;
  await rules.playCard(g,host,id,{});
  assert(g.cinema!.waiting);
  atomic.moveCard(g,host,'PLAY',host,'HAND',id,true);
  assert.notEqual(p.hand[0].gamecardId,id);
  assert(!g.cinema!.waiting);
  assert.equal(events(g).at(-1)!.from.zone,'waiting');
  assert(!events(g).at(-1)!.card);
  await rules.passConfrontation(g,guest);
  assert(!events(g).some(e=>e.kind==='enter'));
  assert(!('entered' in g.cinema!));
});

test('1.2 / 1.3 append a long sequence, retain unscheduled and active items, whitelist both views', async () => {
  const g = fixture(), p = g.players[host];
  const battle = new ClientBattle();
  assert.deepEqual(battle.view(g, guest)!.cinema.events, []);
  assert.deepEqual(gameViewForViewer(g, guest)!.cinema!.events, []);
  await atomic.execute(g, host, { type: 'DRAW', value: 21 });
  const draws = events(g);
  assert.equal(draws.reduce((sum, e) => sum + e.ms, 0), 8400);
  assert(draws.every((e, i) => e.seq === i + 1 && e.kind === 'draw' && !e.card && e.from.index === 0 && e.to.index === i + 1));
  scheduleCinema(g, 1000);
  assert.equal(g.cinema!.until, 9400);
  rules.payCost(g, host, 2, {});
  assert.equal(events(g).length, 23);
  assert.equal(events(g)[21].startAt, undefined);
  scheduleCinema(g, 1200);
  assert.deepEqual(events(g).slice(-2).map(e => e.startAt), [9400, 9900]);
  assert.equal(g.cinema!.until, 10400);
  const original = JSON.stringify(g);
  for (const uid of g.playerIds) {
    const web = gameViewForViewer(g, uid)!.cinema!;
    const client = new ClientBattle().view(restored(g), uid)!.cinema;
    assert.deepEqual(Object.keys(client).sort(), ['events', 'now', 'until']);
    assert.deepEqual(Object.keys(web).sort(), ['events', 'now', 'until']);
    assert.deepEqual(web.events, events(g));
    assert.equal(web.events[0].from.owner, 0);
    assert.equal(client.events[0].from.owner, uid === host ? 0 : 1);
    assert.equal(client.events[0].to.owner, uid === host ? 0 : 1);
    for (const view of [web, client]) {
      assert.doesNotMatch(JSON.stringify(view), /gamecardId|uniqueId|runtimeFingerprint|entered|lastSeq/);
      for (const card of p.hand) assert(!JSON.stringify(view).includes(card.gamecardId));
    }
  }
  assert.equal(JSON.stringify(g), original);
  scheduleCinema(g, 10400);
  assert.deepEqual(events(g), []);
  rules.applyDamageToPlayer(g, guest, 1);
  assert.equal(events(g)[0].seq, 24);
});

test('2.1 / 2.2 / 2.8 骑士的誓言 does not reveal before both target and payment, then resolves to grave once', async () => {
  const g = fixture(['201000059']), p = g.players[host];
  await rules.playCard(g, host, p.hand[0].gamecardId, {});
  assert.equal(g.pendingQuery?.callbackKey, 'DECLARE_EFFECT_TARGETS');
  assert.deepEqual(events(g), []);
  await rules.handleQueryChoice(g, host, g.pendingQuery!.id, [p.unitZone[4]!.gamecardId]);
  assert.equal(g.pendingQuery?.callbackKey, 'PLAY_CARD_PAYMENT');
  assert.deepEqual(new ClientBattle().view(g, guest)!.cinema.events, []);
  await rules.handleQueryChoice(g, host, g.pendingQuery!.id, ['{}']);
  assert.deepEqual(events(g).map(e => [e.kind, e.ms]), [['pay', 500], ['pay', 500], ['play', 2200]]);
  assert.deepEqual(events(g)[2].from, { owner: 0, zone: 'hand', index: 0 });
  assert.deepEqual(events(g)[2].to, { owner: 0, zone: 'waiting', index: 0 });
  assert.equal(events(g)[2].card?.ref, '201000059');
  assert.equal(g.phase, 'COUNTERING');
  assert.equal(g.priorityPlayerId, guest);
  await rules.passConfrontation(g, guest);
  assert.deepEqual(events(g).slice(3).map(e => [e.kind, e.from.zone, e.to.zone, e.to.index]),
    [['move', 'waiting', 'grave', 2]]);
});

test('2.3 every play duration follows the actual printing and excludes the 600 ms flight', async () => {
  const expected: Record<Rarity, number> = { C: 1200, U: 1400, R: 1600, SR: 1800, UR: 2000, PR: 2000, SER: 2200, OHR: 2400 };
  for (const [rarity, holdMs] of Object.entries(expected)) {
    const g = fixture(), p = g.players[host];
    p.hand[0].rarity = rarity as Rarity;
    await rules.playCard(g, host, p.hand[0].gamecardId, {});
    const e = events(g).find(e => e.kind === 'play')!;
    assert.equal(e.card!.rarity, rarity);
    assert.equal(e.holdMs, holdMs);
    assert.equal(e.ms, holdMs + 600);
    assert(!events(g).some(e => e.kind === 'enter'));
  }
});

test('2.5 / 2.6 charge only successful real deck flips in order, distinguish taps, negative cost and crystals', () => {
  for (const [tap, count] of [[0, 3], [1, 2]]) {
    const g = fixture(), p = g.players[host];
    p.erosionFront[1] = { ...p.deck.pop()!, cardlocation: 'EROSION_FRONT', displayState: 'FRONT_UPRIGHT' };
    const expected = p.deck.slice(-count).reverse().map(c => c.id);
    const id = p.unitZone[1]!.gamecardId;
    assert(!rules.payCost(g, host, 3, { exhaustUnitIds: [id, id] }).success);
    assert.deepEqual(events(g), []);
    assert(rules.payCost(g, host, 3, { exhaustUnitIds: tap ? [id] : [] }).success);
    assert.deepEqual(events(g).map(e => e.card?.ref), expected);
    assert.deepEqual(events(g).map(e => e.to.index), [0, 2, 3].slice(0, count));
    assert(events(g).every(e => e.kind === 'pay' && e.ms === 500));
    assert.equal(p.unitZone[1]!.isExhausted, !!tap);
    assert(rules.payCost(g, host, -1, { erosionFrontIds: [p.erosionFront[1]!.gamecardId] }).success);
    assert.deepEqual(events(g).slice(count).map(e => [e.kind, e.from.index, e.to.zone]), [['move', 1, 'grave']]);
  }
  const g = fixture(['103090329']), p = g.players[host];
  assert(p.hand[0].feijingMark);
  assert(rules.payCost(g, host, 3, { feijingCardId: p.hand[0].gamecardId }, 'GREEN').success);
  assert.deepEqual(events(g).map(e => [e.kind, e.from.zone, e.to.zone]), [['move', 'hand', 'grave']]);
  const other = fixture(['201000132', '201000059']), q = other.players[host];
  assert(rules.payCost(other, host, 2, { feijingCardId: q.hand[0].gamecardId }, 'WHITE', q.hand[1].gamecardId).success);
  assert.deepEqual(events(other).map(e => [e.kind, e.to.zone]), [['move', 'exile']]);
});

test('2.7 damage follows prevention, partial reduction, redirection, 9 + 2 overflow, and each fresh batch', async () => {
  const g = fixture(), p = g.players[host], q = g.players[guest];
  Object.assign(q, { preventAllDamageTurn: g.turnCount });
  assert.equal(rules.applyDamageToPlayer(g, guest, 2), 0);
  assert.deepEqual(events(g), []);
  Object.assign(q, { preventAllDamageTurn: 0 });
  p.effectDamageModifier = -1;
  await atomic.execute(g, host, { type: 'DEAL_EFFECT_DAMAGE', value: 3, destinationZone: 'EXILE' });
  assert.deepEqual(events(g).map(e => [e.kind, e.cause, e.to.zone, e.first, e.ms]),
    [['damage', 'effect', 'exile', true, 500], ['damage', 'effect', 'exile', false, 500]]);
  for (let i = 0; i < 9; i++) q.erosionFront[i] = { ...q.deck.pop()!, cardlocation: 'EROSION_FRONT', displayState: 'FRONT_UPRIGHT' };
  rules.applyDamageToPlayer(g, guest, 2);
  assert.deepEqual(events(g).slice(2).map(e => [e.cause, e.to.zone, e.to.index, e.first]),
    [['battle', 'erosion', 9, true], ['battle', 'grave', 0, false]]);
  assert.equal(events(g)[2].card!.ref, q.erosionFront[9]!.id);
  assert.equal(events(g)[3].card!.ref, q.grave[0].id);
  dealUnpreventableSelfDamage(g, host, 2, p.unitZone[1]!);
  assert.deepEqual(events(g).slice(4).map(e => [e.cause, e.to.owner, e.first]),
    [['effect', 0, true], ['effect', 0, false]]);
});

test('3.1 – 3.3 alliance and defense use actual occupied slots, no shield when undefended', async () => {
  const g = fixture(), p = g.players[host], q = g.players[guest];
  const ids = [p.unitZone[4]!.gamecardId, p.unitZone[1]!.gamecardId];
  await rules.declareAttack(g, host, ids, true);
  assert.deepEqual(events(g).map(e => [e.kind, e.from.index, e.to.owner, e.to.zone, e.ms]),
    [['attack', 4, 1, 'player', 600], ['attack', 1, 1, 'player', 600]]);
  await rules.resolveCounterStack(g);
  const decline = restored(g);
  await rules.declareDefense(decline, guest);
  assert(!events(decline).some(e => e.kind === 'defend'));
  await rules.declareDefense(g, guest, q.unitZone[0]!.gamecardId);
  assert.deepEqual(events(g).slice(2).map(e => [e.kind, e.from.owner, e.from.index, e.to.owner, e.to.index]),
    [['defend', 1, 0, 0, 4]]);
  const targeted = fixture(), attacker = targeted.players[host].unitZone[4]!;
  Object.assign(attacker, { data: { canAttackAnyUnit: true } });
  await rules.declareAttack(targeted, host, [attacker.gamecardId], false, targeted.players[guest].unitZone[0]!.gamecardId, true);
  assert.deepEqual(events(targeted)[0].to, { owner: 1, zone: 'unit', index: 0 });
  const v = new ClientBattle().view(targeted, guest)!;
  assert.equal(v.attackTarget, v.players[0].units[0].cardId);
});

test('3.4 – 3.7 destruction is explicit, not inferred from movement, prevention, return, discard or exile', async () => {
  const g = fixture(), p = g.players[host], q = g.players[guest];
  const first = p.unitZone[4]!, second = p.unitZone[1]!, enemy = q.unitZone[0]!;
  Object.assign(first, { data: { preventNextBattleDestroy: true } });
  assert.equal(await rules.destroyUnit(g, host, first.gamecardId), false);
  assert.deepEqual(events(g), []);
  assert.equal(await rules.destroyUnit(g, host, first.gamecardId), true);
  assert(destroyByEffect(g, second, enemy));
  assert.deepEqual(events(g).map(e => [e.kind, e.from.index, e.cause, e.ms, e.to.zone]),
    [['destroy', 4, 'battle', 800, 'grave'], ['destroy', 1, 'effect', 900, 'grave']]);
  Object.assign(enemy, { data: { returnToHandOnDestroyTurn: g.turnCount } });
  assert.equal(await rules.destroyUnit(g, guest, enemy.gamecardId, true, host), false);
  rules.moveCard(g, host, 'GRAVE', host, 'EXILE', first.gamecardId);
  rules.moveCard(g, host, 'HAND', host, 'GRAVE', p.hand[0].gamecardId);
  assert.deepEqual(events(g).slice(2).map(e => [e.kind, e.to.zone]),
    [['move', 'hand'], ['move', 'exile'], ['move', 'grave']]);
  assert(!events(g)[2].card);
  const substitute = fixture([], ['103000080', '102070357']);
  const a = substitute.players[host];
  Object.assign(a.unitZone[1]!, { data: { betisCanDestroyBatInstead: true } });
  assert.equal(await rules.destroyUnit(substitute, host, a.unitZone[1]!.gamecardId), false);
  assert.deepEqual(events(substitute).map(e => [e.kind, e.card?.ref]), [['destroy', '102070357']]);
});

test('OHR always lands in 800 ms without a cut-in, including repeats, both seats and effect summons', () => {
  const g = fixture(['102050090:OHR', '102050090:OHR:adjusted', '105110115:OHR', '101100096:OHR'], []);
  const p = g.players[host];
  assert.equal(p.hand[1].rarity, 'OHR');
  for (const c of [...p.hand]) atomic.moveCard(g, host, 'HAND', host, 'UNIT', c.gamecardId, true);
  assert.deepEqual(events(g).map(e => [e.kind, e.card?.ref, e.to.index, e.first, e.ms]),
    [['enter', '102050090', 0, undefined, 800], ['enter', '102050090', 1, undefined, 800],
      ['enter', '105110115', 2, undefined, 800], ['enter', '101100096', 3, undefined, 800]]);
  const id = p.unitZone[0]!.gamecardId;
  atomic.moveCard(g, host, 'UNIT', guest, 'UNIT', id, true);
  assert.equal(events(g)[4].kind, 'move');
  assert.equal(events(g)[4].first, undefined);
  const copy = restored(g);
  rules.moveCard(copy, guest, 'UNIT', guest, 'GRAVE', id);
  rules.moveCard(copy, guest, 'GRAVE', guest, 'UNIT', id);
  assert.deepEqual(events(copy).slice(-1).map(e => [e.first, e.ms, e.to.owner]), [[undefined, 800, 1]]);
  rules.moveCard(copy, guest, 'UNIT', guest, 'GRAVE', id);
  rules.moveCard(copy, guest, 'GRAVE', host, 'UNIT', id);
  assert.deepEqual(events(copy).slice(-1).map(e => [e.first, e.ms, e.to.owner]), [[undefined, 800, 0]]);
  assert(!JSON.stringify(projectCinema(copy, 1, true)).includes('entered'));
});

test('a stopped OHR has no landing, later OHR and SR placements have identical timing', async () => {
  const g = fixture(['101100096:OHR', '101100096:SR']), p = g.players[host];
  const id = p.hand[0].gamecardId;
  await rules.playCard(g, host, id, {});
  assert.deepEqual(events(g).slice(-1).map(e => [e.kind, e.ms, e.card?.rarity]), [['play', 3000, 'OHR']]);
  g.counterStack[0].isNegated = true;
  await rules.resolveCounterStack(g);
  assert(!events(g).some(e => e.kind === 'enter'));
  assert(!('entered' in g.cinema!));
  rules.moveCard(g, host, 'HAND', host, 'UNIT', p.hand[0].gamecardId);
  rules.moveCard(g, host, 'GRAVE', host, 'UNIT', id);
  assert.deepEqual(events(g).slice(-2).map(e => [e.kind, e.card?.rarity, e.first, e.ms]),
    [['enter', 'SR', undefined, 800], ['enter', 'OHR', undefined, 800]]);
});

test('private destinations and draw faces never expose a printing, even to a spectator via cinema', async () => {
  const g = fixture(['101100096:OHR']), p = g.players[host];
  const id = p.hand[0].gamecardId;
  rules.moveCard(g, host, 'HAND', host, 'EXILE', id, { faceDown: true });
  rules.moveCard(g, host, 'EXILE', host, 'DECK', id);
  await atomic.execute(g, host, { type: 'DRAW', value: 1 });
  rules.moveCard(g, host, 'HAND', host, 'EROSION_BACK', p.hand[0].gamecardId, { targetIndex: 6 });
  assert.deepEqual(events(g).map(e => e.to.zone), ['exile', 'deck', 'hand', 'erosion']);
  assert.equal(events(g)[3].to.index, 16);
  for (const event of events(g)) assert(!event.card);
  g.spectatorIds = ['spectator'];
  for (const uid of [...g.playerIds, 'spectator']) {
    assert.doesNotMatch(JSON.stringify(gameViewForViewer(restored(g), uid)!.cinema),
      /OHR|101100096|柯莉尔|gamecardId|runtimeFingerprint|entered|lastSeq/);
  }
  const atomicMove = fixture([], ['103000080']);
  moveCard(atomicMove, host, atomicMove.players[host].unitZone[1]!, 'HAND');
  assert(!events(atomicMove)[0].card);
});

test('erosion choice C sends chosen card face-up to hand first, then sends remaining cards together to grave before back erosion', () => {
  const g = fixture([], []);
  const p = g.players[host];
  p.erosionFront = [];
  const refs = ['101100096', '102050090', '103000082'];
  for (let i = 0; i < 3; i++) {
    const c = p.deck.find(d => d.id === refs[i]) || p.deck[p.deck.length - 1 - i];
    p.deck = p.deck.filter(d => d.gamecardId !== c.gamecardId);
    Object.assign(c, { cardlocation: 'EROSION_FRONT', displayState: 'FRONT_UPRIGHT' });
    p.erosionFront[i] = c;
  }
  const chosen = p.erosionFront[1]!;
  rules.executeErosionMovements(g, host, 'C', chosen.gamecardId);
  const evs = events(g);
  assert.equal(evs.length, 4);
  assert.deepEqual(
    evs.map(e => [e.from.zone, e.to.zone, !!e.parallel]),
    [
      ['erosion', 'hand', false],
      ['erosion', 'grave', false],
      ['erosion', 'grave', true],
      ['deck', 'erosion', false],
    ]
  );
  assert.equal(evs[0].card?.ref, chosen.id);
  assert.equal(evs[3].card, undefined);
  assert.equal(evs[3].to.index, 10);

  scheduleCinema(g, 1000);
  assert.deepEqual(evs.map(e => e.startAt), [1000, 1400, 1400, 1800]);
  assert.equal(g.cinema!.until, 2200);

  for (const uid of g.playerIds) {
    const projected = projectCinema(g, g.playerIds.indexOf(uid), false, 1000);
    assert.equal(projected.events[0].card?.ref, chosen.id);
    assert.equal(projected.events[2].parallel, true);
    assert.equal(projected.events[3].card, undefined);
  }
});
