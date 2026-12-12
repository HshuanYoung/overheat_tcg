// Run from the repository root: node --import tsx script/test-p3-resonance-web.mts
// Exercise Web actions and event processing without sockets, accounts or persistence.
import assert from 'node:assert/strict';
import { ServerGameService as web } from '../server/ServerGameService';
import { SERVER_CARD_LIBRARY as library } from '../server/card_loader';
import type { Card, GameState, PlayerState } from '../src/types/game';

assert.equal(process.argv.length, 2, 'This read-only test takes no arguments');
const { starterDeck } = await import('./p3-resonance.mts');
const singer = '103090422', organ = '103090327', hawk = '103000081', charity = '104000175';
const prophet = '102000092', cavalry = '102050144', pursuit = '102050085', mammoth = '103000493';
const escape = '205110041', green = '103090253', red = '102050240', blue = '104010219', miner = '103000215';
const cello = '303090069', chimera = '103000334';
// Only for Web trigger controls. Replace three ordinary units, retaining a legal 50-card deck.
const extended = [...starterDeck.slice(0, 47), library[cello], library[chimera], library[chimera]];
assert.ok(web.validateDeck(extended).valid);
const activators = Object.values(library).filter(c => c.effects?.some(e =>
  e.type === 'ACTIVATE' && e.id === c.id + '_resonance'));
assert.deepEqual([...new Set(activators.map(c => c.id))].sort(),
  ['103000333', '103090311', '103090327', '103090328', '103090422', '103090505']);

let passed = 0;
async function test(name: string, run: (g: GameState, a: PlayerState, b: PlayerState) => Promise<void>,
  deck = starterDeck) {
  const g = await web.createMatchGameState('a', deck, 'b', deck);
  Object.assign(g, { phase: 'MAIN', currentTurnPlayer: 0, turnCount: 3, skipResolutionDelay: true });
  for (const p of Object.values(g.players)) {
    p.isTurn = p.isFirst = p.uid === 'a';
    p.mulliganDone = true;
    p.confrontationStrategy = 'ON';
    p.deck.push(...p.hand.splice(0));
    // Card identities come from the engine. Fix only deck order for repeatable top-card checks.
    p.deck.sort((x, y) => x.uniqueId.localeCompare(y.uniqueId));
    for (const c of p.deck) { c.cardlocation = 'DECK'; c.displayState = 'FRONT_FACEDOWN'; }
  }
  try {
    await run(g, g.players.a, g.players.b);
    for (const p of Object.values(g.players)) {
      const cards = [...p.hand, ...p.deck, ...p.grave, ...p.exile, ...p.playZone, ...p.unitZone,
        ...p.itemZone, ...p.erosionFront, ...p.erosionBack].filter(Boolean);
      assert.deepEqual(cards.map(c => c.uniqueId).sort(), deck.map(c => c.uniqueId).sort());
      assert.equal(new Set(cards.map(c => c.gamecardId)).size, 50);
    }
    passed++;
  } catch (error) {
    throw new Error('Web resonance / ' + name, { cause: error });
  }
}

function take(p: PlayerState, id: string, zone: 'UNIT' | 'GRAVE' | 'HAND' = 'UNIT') {
  const index = p.deck.findIndex(c => c.id === id);
  assert.ok(index >= 0, id);
  const [card] = p.deck.splice(index, 1);
  card.cardlocation = zone;
  card.displayState = 'FRONT_UPRIGHT';
  if (zone === 'UNIT') {
    const slot = p.unitZone.indexOf(null);
    assert.ok(slot >= 0);
    p.unitZone[slot] = card;
  } else (zone === 'GRAVE' ? p.grave : p.hand).push(card);
  return card;
}

function back(p: PlayerState, n: number) {
  for (let i = 0; i < n; i++) {
    const card = p.deck.pop()!;
    card.cardlocation = 'EROSION_BACK';
    p.erosionBack[i] = card;
  }
}

function leave(p: PlayerState, count: number) {
  for (const card of p.deck.splice(0, p.deck.length - count)) {
    card.cardlocation = 'GRAVE';
    p.grave.push(card);
  }
}

function restore(g: GameState) {
  const copy: GameState = JSON.parse(JSON.stringify(g));
  web.hydrateGameState(copy);
  return copy;
}

function query(g: GameState, callback: string) {
  const q = g.pendingQuery;
  assert.ok(q, 'expected ' + callback);
  assert.equal(q.playerUid, 'a');
  assert.equal(q.callbackKey, callback);
  return q;
}
const ids = (cards: (Card | null)[]) => cards.filter(Boolean).map(c => c.gamecardId);
const activate = (g: GameState, c: Card) => web.activateEffect(g, 'a', c.gamecardId, 0);
const answer = (g: GameState, ...cards: (Card | string)[]) => web.handleQueryChoice(g, 'a',
  g.pendingQuery!.id, cards.map(c => typeof c === 'string' ? c : c.gamecardId));

async function pass(g: GameState) {
  assert.equal(g.phase, 'COUNTERING');
  assert.equal(g.priorityPlayerId, 'b');
  await web.passConfrontation(g, 'b');
  assert.equal(g.counterStack.length, 0);
}

async function resonate(g: GameState, source: Card, target: Card) {
  await activate(g, source);
  await answer(g, target);
  assert.equal(target.cardlocation, 'GRAVE');
  await pass(g);
  assert.equal(target.cardlocation, 'EXILE');
}

async function summon(g: GameState, unit: Card, crystal?: Card) {
  await web.playCard(g, 'a', unit.gamecardId, { feijingCardId: crystal?.gamecardId });
  assert.equal(unit.cardlocation, 'PLAY');
  await pass(g);
  assert.equal(unit.cardlocation, 'UNIT');
  assert.equal(unit.playedTurn, g.turnCount);
}

await test('main only and own unit only', async (g, a, b) => {
  const s = take(a, singer);
  await assert.rejects(activate(g, s), /条件/);
  take(a, escape, 'GRAVE');
  await assert.rejects(activate(g, take(a, singer, 'HAND')), /位置/);
  await assert.rejects(activate(g, take(b, singer)), /对手/);
  a.isTurn = false;
  await assert.rejects(activate(g, s), /条件/);
  a.isTurn = true;
  g.phase = 'BATTLE_FREE';
  await assert.rejects(activate(g, s), /条件/);
  assert.deepEqual(g.effectUsage, {});
});

await test('preselection, rejection, save at both pauses and per-instance quota', async (g, a, b) => {
  const s = take(a, singer), s2 = take(a, singer), enemy = take(b, green, 'GRAVE');
  const first = take(a, green, 'GRAVE'), second = take(a, green, 'GRAVE'), story = take(a, escape, 'GRAVE');
  s.isExhausted = true;
  await activate(g, s);
  const q = query(g, 'DECLARE_EFFECT_TARGETS');
  assert.deepEqual([q.type, q.minSelections, q.maxSelections, q.context.step], ['SELECT_CARD', 1, 1, 'RESONANCE']);
  assert.deepEqual(q.options.map(o => o.card.gamecardId), ids(a.grave));
  assert.ok(q.options.every(o => o.source === 'GRAVE'));
  assert.equal(g.phase, 'MAIN');
  await assert.rejects(web.handleQueryChoice(g, 'b', q.id, [first.gamecardId]), /不属于/);
  await assert.rejects(web.handleQueryChoice(g, 'a', 'stale', [first.gamecardId]), /无效/);
  for (const invalid of [[], [first, second], [enemy], [s]]) {
    await assert.rejects(answer(g, ...invalid), /合法/);
    assert.equal(g.pendingQuery?.id, q.id);
  }
  assert.deepEqual(g.effectUsage, {});
  assert.equal(g.counterStack.length, 0);
  const resumed = restore(g);
  for (const branch of [g, resumed]) {
    await answer(branch, second);
    const item = branch.counterStack[0];
    assert.equal(item.type, 'EFFECT');
    assert.equal(item.declaredTargets?.[0].gamecardId, second.gamecardId);
    assert.equal(item.declaredTargets?.[0].zone, 'GRAVE');
    assert.deepEqual(Object.values(branch.effectUsage), [1]);
    assert.deepEqual(ids(branch.players.a.grave), ids([first, second, story]));
    await assert.rejects(web.passConfrontation(branch, 'a'), /尚未轮到/);
  }
  for (const branch of [g, restore(resumed)]) {
    await pass(branch);
    const p = branch.players.a;
    assert.deepEqual(ids(p.grave), ids([first, story]));
    assert.deepEqual(ids(p.exile), ids([second]));
    const data = (p.exile[0] as Card & { data: Record<string, unknown> }).data;
    assert.deepEqual([data.resonanceSourceCardId, data.resonanceSourceName, data.resonanceSourceEffectId,
      data.resonanceTurn], [s.gamecardId, s.fullName, singer + '_resonance', 3]);
    assert.ok(!branch.pendingQuery);
  }
  await assert.rejects(activate(g, s), /次数/);
  await resonate(g, s2, story);
  g.turnCount += 2;
  await resonate(g, s, first);
});

await test('just entered and same-color crystal', async (g, a) => {
  const s = take(a, singer, 'HAND'), payment = take(a, green, 'HAND');
  await summon(g, s, payment);
  await resonate(g, s, payment);
  assert.ok(!s.isExhausted && !ids(a.erosionFront).length);
});

await test('target left its zone', async (g, a) => {
  const s = take(a, singer), first = take(a, green, 'GRAVE'), other = take(a, green, 'GRAVE');
  await activate(g, s);
  await answer(g, first);
  web.moveCard(g, 'a', 'GRAVE', 'a', 'HAND', first.gamecardId);
  await pass(g);
  assert.deepEqual(ids(a.grave), ids([other]));
  assert.equal(a.exile.length, 0);
  await assert.rejects(activate(g, s), /次数/);
});

for (const acceptFirst of [true, false]) await test('organ first choice ' + acceptFirst, async (g, a) => {
  const o1 = take(a, organ), o2 = take(a, organ), held = take(a, escape, 'HAND');
  const t1 = take(a, red, 'GRAVE'), t2 = take(a, green, 'GRAVE'), top = a.deck.at(-1)!;
  await resonate(g, o1, t1);
  const ask = query(g, 'TRIGGER_CHOICE');
  assert.equal(ask.context.sourceCardId, o1.gamecardId);
  assert.equal(ask.context.effectId, organ + '_draw_discard');
  assert.deepEqual(ids(a.hand), ids([held]));
  if (!acceptFirst) {
    await answer(g, 'NO');
    assert.deepEqual(ids(a.hand), ids([held]));
    await resonate(g, o2, t2);
    assert.equal(query(g, 'TRIGGER_CHOICE').context.sourceCardId, o2.gamecardId);
  }
  await answer(g, 'YES');
  const q = query(g, 'EFFECT_RESOLVE');
  assert.deepEqual([q.context.step, q.minSelections, q.maxSelections], ['DISCARD', 1, 1]);
  assert.deepEqual(q.options.map(o => o.card.gamecardId), ids([held, top]));
  await answer(g, acceptFirst ? held : top);
  assert.deepEqual(ids(a.hand), ids([acceptFirst ? top : held]));
  assert.deepEqual(ids(a.grave).at(-1), (acceptFirst ? held : top).gamecardId);
  if (acceptFirst) await resonate(g, o2, t2);
  assert.equal(a.exile.length, 2);
  assert.ok(!g.pendingQuery);
});

for (const mode of ['different-source', 'no-crystal', 'empty']) await test('organ ' + mode, async (g, a) => {
  const o = take(a, organ), s = take(a, singer);
  const target = take(a, mode === 'no-crystal' ? hawk : blue, 'GRAVE');
  if (mode === 'empty') leave(a, 0);
  await resonate(g, mode === 'different-source' ? s : o, target);
  assert.ok(!g.pendingQuery && !a.hand.length);
  assert.equal(g.gameStatus, 1);
});

for (const id of [hawk, prophet]) await test('color requirement and per-instance activation ' + id,
  async (g, a, b) => {
    const unit = take(a, id);
    take(a, blue);
    await assert.rejects(activate(g, unit), /费用/);
    assert.deepEqual(g.effectUsage, {});
    const second = take(a, id);
    second.playedTurn = g.turnCount;
    second.isExhausted = true;
    for (const actor of [unit, second]) {
      const ownTop = a.deck.at(-1)!, enemyTop = b.deck.at(-1)!;
      await activate(g, actor);
      assert.equal(g.counterStack[0].type, 'EFFECT');
      assert.equal(ownTop.cardlocation, 'DECK');
      await pass(g);
      assert.equal(ownTop.cardlocation, id === hawk ? 'GRAVE' : 'EROSION_FRONT');
      assert.equal(enemyTop.cardlocation, ownTop.cardlocation);
      await assert.rejects(activate(g, actor), /次数/);
    }
    assert.ok(!unit.isExhausted && second.isExhausted);
  });

for (const n of [7, 8]) await test('prophet after cost ' + n, async (g, a, b) => {
  const card = take(a, prophet, 'HAND');
  back(a, n);
  await summon(g, card);
  assert.equal(ids(a.erosionFront).length, n === 8 ? 2 : 1);
  assert.equal(!!a.isGoddessMode, n === 8);
  assert.equal(ids(b.erosionFront).length, 0);
});

for (const n of [1, 2, 4, 5]) await test('cavalry after cost ' + n, async (g, a, b) => {
  const c = take(a, cavalry, 'HAND');
  assert.equal(web.canPlayCard(g, a, c).canPlay, false);
  take(a, red).isExhausted = true;
  back(a, n);
  await summon(g, c);
  assert.equal(ids(a.erosionFront).length, 3);
  assert.equal(ids(b.erosionFront).length, n === 2 || n === 4 ? 1 : 0);
  await web.declareAttack(g, 'a', [c.gamecardId], false);
  await pass(g);
  assert.ok(c.isExhausted);
});

for (const secondBlue of [false, true]) await test('charity enters ' + secondBlue, async (g, a, b) => {
  const c = take(a, charity, 'HAND');
  take(a, secondBlue ? blue : red).isExhausted = true;
  const ownTop = a.deck.at(-2)!, enemyTop = b.deck.at(-1)!;
  await summon(g, c);
  assert.deepEqual(ids(a.hand), secondBlue ? ids([ownTop]) : []);
  assert.deepEqual(ids(b.hand), secondBlue ? ids([enemyTop]) : []);
});

for (const [id, reason] of [[hawk, 'DECK_OUT_DECK_MOVE'], [prophet, 'DECK_OUT_EFFECT_DAMAGE'],
  [charity, 'DECK_OUT_DRAW_EFFECT']]) await test('empty library ' + id, async (g, a, b) => {
  const unit = take(a, id, id === charity ? 'HAND' : 'UNIT');
  take(a, id === hawk ? green : id === prophet ? red : blue);
  leave(b, 0);
  if (id === charity) await summon(g, unit);
  else { await activate(g, unit); await pass(g); }
  assert.deepEqual([g.gameStatus, g.winnerId, g.winReason], [2, 'a', reason]);
});

// B moved first. Seat order is still A then B for draw/damage, caster first for mill.
for (const id of [hawk, prophet, charity]) for (const actor of ['a', 'b']) await test(
  'both empty ' + id + ' caster ' + actor, async (g, a, b) => {
    const p = g.players[actor];
    a.isFirst = false;
    b.isFirst = true;
    a.isTurn = actor === 'a';
    b.isTurn = actor === 'b';
    g.turnCount = a.isTurn ? 4 : 3;
    g.currentTurnPlayer = a.isTurn ? 0 : 1;
    const unit = take(p, id, id === charity ? 'HAND' : 'UNIT');
    take(p, id === charity ? blue : id === hawk ? green : red);
    for (const side of [a, b]) leave(side, side === p && id === charity ? 1 : 0);
    if (id === charity) await web.playCard(g, actor, unit.gamecardId, {});
    else await web.activateEffect(g, actor, unit.gamecardId, 0);
    const responder = actor === 'a' ? 'b' : 'a';
    await web.passConfrontation(g, responder);
    assert.deepEqual([g.gameStatus, g.winnerId], [2, id === hawk ? responder : 'b']);
  });

for (const lineup of [[charity], [prophet], [charity, prophet]]) await test(
  'zero damage attack ' + lineup.join('+'), async (g, a, b) => {
    const attackers = lineup.map(id => take(a, id));
    const before = ids(b.deck);
    await web.declareAttack(g, 'a', ids(attackers), attackers.length === 2);
    await pass(g);
    await web.declareDefense(g, 'b');
    await web.advancePhase(g, 'PROPOSE_DAMAGE_CALCULATION', 'a');
    await pass(g);
    assert.equal(g.phase, 'MAIN');
    assert.ok(attackers.every(c => c.isExhausted));
    assert.deepEqual(ids(b.deck), before);
    assert.equal(ids(b.erosionFront).length, 0);
  });

for (const allied of [false, true]) await test('pursuit on declaration ' + allied, async (g, a, b) => {
  const units = [take(a, pursuit)];
  if (allied) units.push(take(a, pursuit));
  units.forEach(c => { c.playedTurn = g.turnCount; });
  await web.declareAttack(g, 'a', ids(units), allied);
  assert.equal(ids(b.erosionFront).length, 0);
  await pass(g);
  assert.equal(g.phase, 'DEFENSE_DECLARATION');
  assert.equal(ids(b.erosionFront).length, allied ? 2 : 0);
});

// Keep an observed Web discrepancy separate from the card's intended behavior.
for (const role of ['attack', 'defense', 'ally', 'low']) await test('mammoth ' + role, async (g, a, b) => {
  const m = take(role === 'defense' ? b : a, mammoth);
  const attackers = role === 'defense' ? [take(a, miner)] : [m];
  if (role === 'ally') attackers.push(take(a, miner));
  const guard = role === 'defense' ? m : take(b, role === 'attack' ? miner : blue);
  await web.declareAttack(g, 'a', ids(attackers), attackers.length === 2);
  await pass(g);
  await web.declareDefense(g, 'b', guard.gamecardId);
  const eventPath = restore(g);
  eventPath.phase = 'DAMAGE_CALCULATION';
  await web.dispatchEventAndDrainTriggers(eventPath, { type: 'PHASE_CHANGED', data: { phase: 'DAMAGE_CALCULATION' } });
  const boosted = web.findCardById(eventPath, m.gamecardId);
  assert.equal(boosted.power, role === 'low' ? 2000 : 4000);
  if (role !== 'ally') {
    await web.advancePhase(g, 'PROPOSE_DAMAGE_CALCULATION', 'a');
    await pass(g);
    assert.equal(m.cardlocation, 'GRAVE', 'If Web now dispatches the event, recheck both paths');
  }
});

// The following triggers are Web-only controls outside the compact native preset.
await test('exiled cello costs one discard then recovers one', async (g, a) => {
  const s = take(a, singer), target = take(a, cello, 'GRAVE');
  const recover = take(a, green, 'GRAVE'), cost = take(a, red, 'HAND');
  await resonate(g, s, target);
  assert.equal(query(g, 'ACTIVATE_COST_RESOLVE').context.sourceCardId, target.gamecardId);
  await answer(g, cost);
  assert.equal(query(g, 'EFFECT_RESOLVE').context.effectId, cello + '_resonance_recover_sernobu');
  await answer(g, recover);
  assert.deepEqual(ids(a.hand), ids([recover]));
  assert.deepEqual(ids(a.grave), ids([cost]));
}, extended);

for (const viaResonance of [false, true]) await test('chimera exile ' + viaResonance, async (g, a) => {
  const s = take(a, singer), target = take(a, chimera, 'GRAVE'), revive = take(a, chimera, 'GRAVE');
  if (viaResonance) {
    await resonate(g, s, target);
    const q = query(g, 'DECLARE_EFFECT_TARGETS');
    assert.equal(q.context.effectId, chimera + '_resonance_revive_chimera');
    assert.deepEqual(q.options.map(o => o.card.gamecardId), ids([revive]));
    await answer(g, revive);
    assert.equal(revive.cardlocation, 'UNIT');
  } else {
    web.moveCard(g, 'a', 'GRAVE', 'a', 'EXILE', target.gamecardId);
    await web.checkTriggeredEffects(g);
    assert.equal(target.cardlocation, 'EXILE');
    assert.equal(revive.cardlocation, 'GRAVE');
    assert.ok(!g.pendingQuery);
  }
}, extended);

console.log('PASS', passed, 'Web scenarios including resonance, triggers, recovery and deck loss');
console.log('Web divergence: mammoth gains +2000 on explicit phase event only. Normal damage path skips event.');
