// Run from the repository root: node --import tsx script/test-p3-support-web.mts
// Exercise Web actions and event processing without sockets, accounts or persistence.
import assert from 'node:assert/strict';
import { ServerGameService as web } from '../server/ServerGameService';
import { AtomicEffectExecutor } from '../src/services/AtomicEffectExecutor';
import type { Card, GameState, PlayerState } from '../src/types/game';

assert.equal(process.argv.length, 2, 'This read-only test takes no arguments');
const { starterDeck } = await import('./p3-support.mts');
const white = '101000280', red = '102000278', yellow = '105000324', spiker = '102000277';
const guard = '102050086', bull = '104020121', maid = '102000483', escape = '205110041';
const knight = '102050240', miner = '104020250', axe = '104020251', part = '105110348', recruit = '101130233';

let passed = 0;
async function test(name: string, run: (g: GameState, a: PlayerState, b: PlayerState) => Promise<void>) {
  const deck = starterDeck;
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
    throw new Error('Web support / ' + name, { cause: error });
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

function erosion(p: PlayerState, n: number, front = 0) {
  for (let i = 0; i < n; i++) {
    const card = p.deck.pop()!;
    card.cardlocation = i < front ? 'EROSION_FRONT' : 'EROSION_BACK';
    card.displayState = i < front ? 'FRONT_UPRIGHT' : 'FRONT_FACEDOWN';
    if (i < front) p.erosionFront[i] = card;
    else p.erosionBack[i - front] = card;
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

async function cheer(g: GameState, unit: Card, cost: Card) {
  await activate(g, unit);
  await answer(g, cost);
  await pass(g);
}
async function summon(g: GameState, card: Card) {
  await web.playCard(g, 'a', card.gamecardId, {});
  assert.equal(card.cardlocation, 'PLAY');
  await pass(g);
  assert.equal(card.cardlocation, 'UNIT');
}
async function attack(g: GameState, ...cards: Card[]) {
  await web.declareAttack(g, 'a', ids(cards), cards.length > 1);
  assert.ok(cards.every(c => c.isExhausted));
  await pass(g);
  assert.equal(g.phase, 'DEFENSE_DECLARATION');
}
async function damage(g: GameState) {
  await web.advancePhase(g, 'PROPOSE_DAMAGE_CALCULATION', 'a');
  await pass(g);
  assert.equal(g.phase, 'MAIN');
}
async function endTurn(g: GameState) {
  await web.advancePhase(g, 'DECLARE_END', 'a');
  await pass(g);
  assert.equal(g.turnCount, 4);
}

await test('cost options, rejection, save at cost and on stack', async (g, a, b) => {
  const c = take(a, white);
  await assert.rejects(activate(g, c), /条件/);
  const h = take(a, escape, 'HAND'), other = take(a, bull, 'HAND'), enemy = take(b, miner, 'HAND');
  await assert.rejects(activate(g, other), /位置/);
  await assert.rejects(activate(g, take(b, white)), /对手/);
  await activate(g, c);
  const q = query(g, 'ACTIVATE_COST_RESOLVE');
  assert.deepEqual([q.type, q.context.costType, q.minSelections, q.maxSelections],
    ['SELECT_CARD', 'DISCARD_HAND_COST', 1, 1]);
  assert.deepEqual(q.options.map(o => o.card.gamecardId), ids(a.hand));
  assert.ok(q.options.every(o => o.source === 'HAND'));
  await assert.rejects(web.handleQueryChoice(g, 'b', q.id, [h.gamecardId]), /不属于/);
  await assert.rejects(web.handleQueryChoice(g, 'a', 'stale', [h.gamecardId]), /无效/);
  for (const bad of [[], [h, other], [enemy], [c]]) {
    await assert.rejects(answer(g, ...bad), /支付费用/);
    assert.equal(g.pendingQuery?.id, q.id);
  }
  assert.equal(g.counterStack.length, 0);
  assert.deepEqual(g.effectUsage, {});
  const resumed = restore(g);
  for (const branch of [g, resumed]) {
    await answer(branch, h);
    const p = branch.players.a;
    assert.deepEqual(ids(p.hand), ids([other]));
    assert.deepEqual(ids(p.grave), ids([h]));
    assert.deepEqual(Object.values(branch.effectUsage), [1]);
    assert.deepEqual(branch.counterStack.map(item => item.type), ['EFFECT']);
    assert.equal(p.unitZone[0]!.power, 2500);
    assert.ok(!web.getColorRequirementResult(p, { BLUE: 1 }).valid);
  }
  for (const branch of [g, restore(resumed)]) {
    await pass(branch);
    const p = branch.players.a;
    assert.equal(p.unitZone[0]!.power, 3000);
    assert.ok(web.getColorRequirementResult(p, { BLUE: 1 }).valid);
    assert.deepEqual(ids(p.grave), ids([h]));
    await assert.rejects(activate(branch, c), /次数/);
  }
});

for (const [id, base, one, two] of [
  [white, 'WHITE', 'BLUE', 'GREEN'], [red, 'RED', 'WHITE', 'YELLOW'], [yellow, 'YELLOW', 'RED', 'BLUE'],
] as const) {
  await test(id + ' effective colors, per-instance use and cleanup', async (g, a) => {
    const unit = take(a, id);
    unit.isExhausted = true;
    unit.playedTurn = g.turnCount;
    const payment = take(a, knight, 'HAND'), other = take(a, escape, 'HAND');
    const req = { [base]: 1, [one]: 1, [two]: 1 };
    assert.ok(!web.getColorRequirementResult(a, req).valid);
    await cheer(g, unit, payment);
    assert.deepEqual([unit.power, unit.damage, unit.color, unit.isExhausted], [3000, 3, base, true]);
    assert.ok(web.getColorRequirementResult(a, req).valid);
    assert.ok(!web.getColorRequirementResult(a, { [one]: 2 }).valid);
    for (const color of ['WHITE', 'BLUE', 'GREEN', 'RED', 'YELLOW']) {
      assert.equal(AtomicEffectExecutor.matchesColor(unit, color), color in req);
    }
    await assert.rejects(activate(g, unit), /次数/);
    const copy = take(a, id);
    await cheer(g, copy, other);
    assert.deepEqual([copy.power, copy.damage, copy.isExhausted], [3000, 3, false]);
    assert.ok(web.getColorRequirementResult(a, { [one]: 2 }).valid);
    await endTurn(g);
    for (const c of [unit, copy]) {
      assert.deepEqual([c.power, c.damage, c.color], [2500, 2, base]);
      assert.ok(!AtomicEffectExecutor.matchesColor(c, one) && !AtomicEffectExecutor.matchesColor(c, two));
    }
    assert.ok(!web.getColorRequirementResult(a, req).valid);
  });
}

for (const [source, enabled] of [[white, bull], [yellow, maid]]) {
  await test(source + ' supplies color for ' + enabled, async (g, a) => {
    const c = take(a, source), unit = take(a, enabled, 'HAND');
    assert.match(web.canPlayCard(g, a, unit).reason!, /颜色/);
    await cheer(g, c, take(a, escape, 'HAND'));
    assert.ok(web.canPlayCard(g, a, unit).canPlay);
    await summon(g, unit);
  });
}
await test('red supplies yellow to escape while attacking', async (g, a, b) => {
  const c = take(a, red), story = take(a, escape, 'HAND');
  await cheer(g, c, take(a, escape, 'HAND'));
  await attack(g, c);
  await web.declareDefense(g, 'b');
  assert.ok(web.canPlayCard(g, a, story).canPlay);
  await web.playCard(g, 'a', story.gamecardId, {});
  await pass(g);
  assert.deepEqual([g.phase, story.cardlocation, ids(b.erosionFront).length], ['MAIN', 'GRAVE', 0]);
});

await test('buffed damage goes to erosion', async (g, a, b) => {
  const c = take(a, white);
  await cheer(g, c, take(a, escape, 'HAND'));
  await attack(g, c);
  await web.declareDefense(g, 'b');
  await damage(g);
  assert.equal(ids(b.erosionFront).length, 3);
});

await test('minotaur name count at resolution and shared quota', async (g, a, b) => {
  const source = take(a, bull), copy = take(a, bull);
  take(a, miner); take(a, axe); take(a, knight); take(b, miner);
  source.playedTurn = g.turnCount;
  source.isExhausted = true;
  await activate(g, source);
  assert.ok(!g.pendingQuery);
  assert.equal(source.power, 2000);
  await pass(g);
  assert.deepEqual([source.power, source.damage, copy.power], [4000, 2, 2000]);
  await assert.rejects(activate(g, copy), /次数/);
  await endTurn(g);
  assert.equal(source.power, 2000);
  // During the opponent's next turn, the previous owner's copy may respond again.
  await web.advancePhase(g, 'DECLARE_END', 'b');
  await activate(g, copy);
  await pass(g);
  assert.deepEqual([g.turnCount, g.phase, copy.power], [4, 'MAIN', 4000]);
});

for (const [provider, triggers] of [
  [recruit, true], [part, true], [knight, false], [miner, false],
] as const) {
  await test('spiker entry, provider ' + provider, async (g, a, b) => {
    take(a, provider);
    take(b, white);
    take(a, yellow, 'HAND');
    const top = ids(b.deck.slice(-2).reverse());
    await summon(g, take(a, spiker, 'HAND'));
    assert.deepEqual(ids(b.grave), triggers ? top : []);
    assert.deepEqual(Object.values(g.effectUsage), triggers ? [1] : []);
    assert.ok(!g.pendingQuery);
  });
}
await test('spiker checks temporary color at entry only, once by name', async (g, a, b) => {
  const r = take(a, red), cost = take(a, escape, 'HAND');
  const cards = [take(a, spiker, 'HAND'), take(a, spiker, 'HAND'), take(a, spiker, 'HAND')];
  await summon(g, cards[0]);
  assert.deepEqual(g.effectUsage, {});
  await cheer(g, r, cost);
  assert.equal(b.grave.length, 0);
  const top = ids(b.deck.slice(-2).reverse());
  for (const copy of cards.slice(1)) {
    await summon(g, copy);
    assert.deepEqual(ids(b.grave), top);
    assert.deepEqual(Object.values(g.effectUsage), [1, 1]);
  }
});
for (const n of [0, 1, 2]) {
  await test('spiker vs ' + n + ' cards left', async (g, a, b) => {
    take(a, white);
    leave(b, n);
    const before = ids(b.deck);
    await summon(g, take(a, spiker, 'HAND'));
    if (n < 2) {
      assert.deepEqual([g.gameStatus, g.winnerId, g.winReason], [2, 'a', 'DECK_OUT_DECK_MOVE']);
      assert.deepEqual(ids(b.deck), before);
    } else {
      assert.equal(g.gameStatus, 1);
      assert.equal(b.deck.length, 0);
      assert.deepEqual(ids(b.grave.slice(-2)), before.reverse());
    }
  });
}

for (const [line, powers] of [
  [[guard], [2000]], [[knight], [4000]], [[guard, knight], [2000, 3500]],
  [[knight, guard], [4000, 1500]], [[white, guard], [2500, 1500]],
] as const) {
  await test('guard, attack order ' + line.join('+'), async (g, a, b) => {
    const cards = line.map(id => take(a, id));
    if (!cards.some(c => c.id === guard)) take(a, guard);
    take(b, guard);
    await web.declareAttack(g, 'a', ids(cards), cards.length > 1);
    assert.deepEqual(cards.map(c => c.power), cards.map(c => c.basePower));
    assert.equal(g.triggeredEffectsQueue.length, 1);
    await pass(g);
    assert.deepEqual(cards.map(c => c.power), powers);
    await web.declareDefense(g, 'b');
    await damage(g);
    assert.deepEqual(cards.map(c => c.power), powers);
    await endTurn(g);
    assert.deepEqual(cards.map(c => c.power), cards.map(c => c.basePower));
  });
}
for (const index of [0, 1]) {
  await test('two guard triggers, order ' + index, async (g, a, b) => {
    const c = take(a, guard), copy = take(a, guard), defender = take(b, axe);
    await attack(g, c);
    const q = query(g, 'TRIGGER_ORDER_CHOICE');
    assert.equal(q.options.length, 2);
    assert.deepEqual([c.power, copy.power], [1500, 1500]);
    await assert.rejects(web.declareDefense(g, 'b', defender.gamecardId), /未结算/);
    await answer(g, q.options[index].id);
    assert.ok(!g.pendingQuery);
    assert.deepEqual([c.power, copy.power], [2500, 1500]);
    await web.declareDefense(g, 'b', defender.gamecardId);
  });
}

for (const [count, front, alliance, blocked] of [
  [4, 0, false, false], [5, 0, false, true], [6, 3, false, true], [7, 7, false, true],
  [8, 0, false, false], [5, 0, true, false],
] as const) {
  await test('maid ' + [count, front, alliance].join('/'), async (g, a, b) => {
    const cards = [take(a, maid)], defender = take(b, miner);
    if (alliance) cards.push(take(a, white));
    erosion(a, count, front);
    erosion(b, 6);
    await attack(g, ...cards);
    if (blocked) {
      await assert.rejects(web.declareDefense(g, 'b', defender.gamecardId), /侍女护卫.*不能宣言防御/);
      await web.declareDefense(g, 'b');
    } else await web.declareDefense(g, 'b', defender.gamecardId);
    assert.equal(g.phase, 'BATTLE_FREE');
  });
}
await test('maid marks existing units for later attacks but not new entrants', async (g, a, b) => {
  const c = take(a, maid), other = take(a, knight), def = take(b, miner), copy = take(b, miner);
  erosion(a, 5);
  await attack(g, c);
  for (const d of [def, copy]) {
    await assert.rejects(web.declareDefense(g, 'b', d.gamecardId), /侍女护卫/);
  }
  await web.declareDefense(g, 'b');
  await damage(g);
  const newcomer = take(b, axe);
  await attack(g, other);
  await assert.rejects(web.declareDefense(g, 'b', def.gamecardId), /侍女护卫/);
  await web.declareDefense(g, 'b', newcomer.gamecardId);
  await damage(g);
  await endTurn(g);
  assert.notEqual((def as Card & { data?: { cannotDefendTurn?: number } }).data?.cannotDefendTurn, g.turnCount);
});

for (const id of [white, bull]) {
  await test(id + ' declaring battle, own attack priority, defense window', async (g, a, b) => {
    const c = take(a, id), other = take(b, id), attacker = take(a, knight);
    const payment = take(a, escape, 'HAND');
    take(b, escape, 'HAND');
    await assert.rejects(web.activateEffect(g, 'b', other.gamecardId, 0), /阶段/);
    await web.advancePhase(g, 'DECLARE_BATTLE', 'a');
    await activate(g, c);
    if (id === white) await answer(g, payment);
    await pass(g);
    assert.equal(g.phase, 'BATTLE_DECLARATION');
    assert.equal(c.power, c.basePower! + 500);
    const unused = take(a, id === white ? bull : white);
    await web.declareAttack(g, 'a', [attacker.gamecardId], false);
    await assert.rejects(activate(g, unused), /阶段/);
    await pass(g);
    await assert.rejects(web.activateEffect(g, 'b', other.gamecardId, 0), /阶段/);
    await web.declareDefense(g, 'b', other.gamecardId);
    await activate(g, unused);
    if (id === bull) await answer(g, payment);
    await pass(g);
    assert.equal(g.phase, 'BATTLE_FREE');
    assert.equal(unused.power, unused.basePower! + 500);
    await web.activateEffect(g, 'b', other.gamecardId, 0);
    if (id === white) await web.handleQueryChoice(g, 'b', g.pendingQuery!.id, ids(b.hand));
    await web.passConfrontation(g, 'a');
    assert.equal(g.phase, 'BATTLE_FREE');
    assert.equal(other.power, other.basePower! + 500);
  });
  for (const action of ['PLAY', 'ATTACK', 'EFFECT', 'END', 'DAMAGE']) {
    await test(id + ' responds to ' + action, async (g, a, b) => {
      const defender = take(b, id), cost = take(b, escape, 'HAND');
      const attacker = take(a, guard), entering = take(a, spiker, 'HAND'), source = take(a, bull);
      if (action === 'PLAY') {
        await web.playCard(g, 'a', entering.gamecardId, {});
        assert.equal(entering.cardlocation, 'PLAY');
        assert.ok(!a.hand.includes(entering) && !a.unitZone.includes(entering));
      } else if (action === 'ATTACK') {
        await web.declareAttack(g, 'a', [attacker.gamecardId], false);
        assert.ok(attacker.isExhausted);
        assert.equal(attacker.power, 1500);
      } else if (action === 'EFFECT') {
        await activate(g, source);
        assert.equal(source.power, 2000);
      } else if (action === 'END') {
        await web.advancePhase(g, 'DECLARE_END', 'a');
      } else {
        await attack(g, attacker);
        await web.declareDefense(g, 'b', defender.gamecardId);
        await web.advancePhase(g, 'PROPOSE_DAMAGE_CALCULATION', 'a');
      }
      assert.equal(g.priorityPlayerId, 'b');
      await web.activateEffect(g, 'b', defender.gamecardId, 0);
      if (id === white) await web.handleQueryChoice(g, 'b', g.pendingQuery!.id, [cost.gamecardId]);
      assert.deepEqual(g.counterStack.map(item => item.type),
        [action === 'END' || action === 'DAMAGE' ? 'PHASE_END' : action, 'EFFECT']);
      assert.equal(g.priorityPlayerId, 'a');
      assert.equal(defender.power, defender.basePower);
      assert.equal(cost.cardlocation, id === white ? 'GRAVE' : 'HAND');
      await web.passConfrontation(g, 'a');
      assert.equal(defender.power, defender.basePower! + 500);
      assert.equal(g.counterStack.length, 0);
      assert.equal(g.turnCount, 3);
      assert.equal(g.phase, action === 'ATTACK' ? 'DEFENSE_DECLARATION' : action === 'DAMAGE' ? 'BATTLE_FREE' : 'MAIN');
      if (action === 'PLAY') assert.equal(entering.cardlocation, 'UNIT');
      if (action === 'ATTACK') assert.equal(attacker.power, 2000);
      if (action === 'EFFECT') assert.equal(source.power, 2500);
      if (action === 'END') {
        await endTurn(g);
        assert.equal(defender.power, defender.basePower);
      }
      if (action === 'DAMAGE') {
        assert.ok(g.battleState);
        await damage(g);
        assert.equal(attacker.cardlocation, 'GRAVE');
        assert.equal(defender.cardlocation, 'UNIT');
      }
    });
  }
}

// Trigger logs determine order here because both legal orders produce the same board.
for (const storyFirst of [true, false]) {
  await test('escape and unit effect, story first = ' + storyFirst, async (g, a, b) => {
    const attacker = take(a, white), defender = take(b, axe), source = take(b, bull);
    take(a, yellow); take(b, yellow);
    const own = take(a, escape, 'HAND'), other = take(b, escape, 'HAND');
    await attack(g, attacker);
    await web.declareDefense(g, 'b', defender.gamecardId);
    if (storyFirst) {
      await web.playCard(g, 'a', own.gamecardId, {});
      await web.activateEffect(g, 'b', source.gamecardId, 0);
    } else {
      await activate(g, attacker);
      await answer(g, own);
      await web.playCard(g, 'b', other.gamecardId, {});
    }
    assert.deepEqual(g.counterStack.map(item => item.type), storyFirst ? ['PLAY', 'EFFECT'] : ['EFFECT', 'PLAY']);
    const start = g.logs.length;
    await web.passConfrontation(g, 'a');
    const lines = g.logs.slice(start).map(line => typeof line === 'string' ? line : line.text);
    const interrupt = lines.findIndex(line => line.includes('interrupted the current battle'));
    const buff = lines.findIndex(line => line.startsWith('[' + (storyFirst ? source : attacker).fullName + ']'));
    assert.ok(interrupt >= 0 && buff >= 0);
    assert.equal(buff < interrupt, storyFirst);
    assert.equal(storyFirst ? source.power : attacker.power, 3000);
    assert.deepEqual([g.phase, attacker.cardlocation, defender.cardlocation, own.cardlocation,
      other.cardlocation], ['MAIN', 'UNIT', 'UNIT', 'GRAVE', storyFirst ? 'HAND' : 'GRAVE']);
    assert.ok(!g.battleState && attacker.isExhausted && defender.isExhausted);
  });
}
console.log('PASS Web support:', passed, 'cases');
