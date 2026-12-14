// node --import tsx script/test-full-regressions.mts
// Only the starting layout is synthetic. The real service handles declarations,
// payment, priority, card movement, continuous effects, expiry and all choices.
import assert from 'node:assert/strict';
import { initServerCardLibrary, SERVER_CARD_LIBRARY as cards } from '../server/card_loader';
import { ServerGameService as web } from '../server/ServerGameService';
import { GameService as client } from '../src/services/gameService';
import { EventEngine } from '../src/services/EventEngine';
import type { Card, GameState, PlayerState } from '../src/types/game';

await initServerCardLibrary();
const steel = '105110366', disguise = '204000046', plan = '205110063';
const yellow = '105110348', blue = '104020250', red = '102050240', white = '101130233';
const zero = '105110114', valkyrie = '105110351', breakItem = '201000086';
const line = [steel, disguise, plan, breakItem, '303090011', '303090012', yellow, blue, red, white, '103090253', '105110224'];
const deck = [...line.flatMap(id => Array<Card>(4).fill(cards[id])), cards[zero], cards[valkyrie]];
assert.ok(web.validateDeck(deck).valid);

async function setup(initial = deck) {
  // In particular, exercise the raw matchmaking constructor, not just practice:
  // the latter already fills in any base values omitted in a master printing.
  const g = await web.createMatchGameState('A', initial, 'B', initial);
  Object.assign(g, { turnCount: 3, phase: 'MAIN', skipResolutionDelay: true });
  const a = g.players.A, b = g.players.B;
  for (const p of [a, b]) {
    p.isTurn = p.isFirst = p === a;
    p.mulliganDone = true;
    p.confrontationStrategy = 'ON';
    p.deck.push(...p.hand.splice(0));
    for (const c of p.deck) c.cardlocation = 'DECK';
  }
  return { g, a, b };
}

function take(p: PlayerState, ref: string, loc: 'UNIT' | 'ITEM' | 'HAND' = 'UNIT') {
  const pos = p.deck.findIndex(c => c.id === ref);
  assert.ok(pos >= 0, ref);
  const c = p.deck.splice(pos, 1)[0];
  c.cardlocation = loc;
  c.displayState = 'FRONT_UPRIGHT';
  if (loc === 'HAND') p.hand.push(c);
  else {
    const row = loc === 'ITEM' ? p.itemZone : p.unitZone;
    const i = row.indexOf(null);
    assert.ok(i >= 0);
    row[i] = c;
  }
  return c;
}
const ids = (list: (Card | null)[]) => list.filter((x): x is Card => !!x).map(c => c.gamecardId);
const count = (p: PlayerState) => ids(p.erosionFront).length;
const recalc = (g: GameState) => EventEngine.recalculateContinuousEffects(g);
function query(g: GameState, key: string) {
  const q = g.pendingQuery!;
  assert.equal(q?.callbackKey, key);
  assert.equal(q.playerUid, 'A');
  return q;
}
async function target(g: GameState, c: Card, allowed?: Card[]) {
  const q = query(g, 'DECLARE_EFFECT_TARGETS');
  const options = q.options.map(o => o.card?.gamecardId || o.id);
  if (allowed) assert.deepEqual(options.sort(), ids(allowed).sort());
  assert.ok(options.includes(c.gamecardId));
  await web.handleQueryChoice(g, 'A', q.id, [c.gamecardId]);
}
async function pass(g: GameState) {
  assert.equal(g.phase, 'COUNTERING');
  assert.equal(g.priorityPlayerId, 'B');
  await web.passConfrontation(g, 'B');
  assert.ok(!g.pendingQuery, 'Unexpected query ' + g.pendingQuery?.callbackKey);
  assert.equal(g.counterStack.length, 0);
}
async function pay(g: GameState, amount: number, taps: Card[] = []) {
  const q = query(g, 'PLAY_CARD_PAYMENT');
  assert.equal(q.paymentCost, amount);
  await web.handleQueryChoice(g, 'A', q.id, [JSON.stringify({ exhaustUnitIds: ids(taps) })]);
}
async function shield(g: GameState, a: PlayerState, c: Card, allowed: Card[]) {
  const spell = take(a, disguise, 'HAND');
  const before = count(a);
  assert.ok(web.canPlayCard(g, a, spell).canPlay);
  await web.playCard(g, 'A', spell.gamecardId, {});
  await target(g, c, allowed);
  await pay(g, 2);
  assert.equal(count(a), before + 2);
  assert.ok(!c.nextEffectProtection);
  await pass(g);
  assert.ok(c.nextEffectProtection);
  assert.ok(a.grave.includes(spell));
  assert.equal(g.phase, 'MAIN');
}

{
  const { g, a, b } = await setup();
  const source = take(a, steel), ally = take(a, yellow), control = take(a, red);
  const enemy = take(b, yellow);
  await web.activateEffect(g, 'A', source.gamecardId, 0);
  assert.ok(!source.isExhausted);
  await target(g, ally, [source, ally]);
  assert.ok(source.isExhausted);
  assert.equal(ally.damage, 1);
  await pass(g);
  assert.deepEqual([ally.damage, source.damage, control.damage, enemy.damage], [3, 2, 1, 1]);
  recalc(g);
  assert.equal(ally.damage, 3);
  await assert.rejects(web.activateEffect(g, 'A', source.gamecardId, 0));
  await web.advancePhase(g, 'DECLARE_END', 'A');
  await pass(g);
  assert.equal(g.turnCount, 4);
  assert.equal(ally.damage, 1);
  console.log('PASS Steel targets, exhaustion, +2 damage and turn expiry');
}

{
  const { g, a, b } = await setup();
  const source = take(a, steel), second = take(a, steel), ally = take(a, yellow);
  const caster = take(a, blue), tool = take(a, '303090011', 'ITEM');
  take(b, steel);
  await shield(g, a, ally, [source, second, ally, caster, tool]);
  for (const officer of [source, second]) {
    await web.activateEffect(g, 'A', officer.gamecardId, 0);
    await target(g, ally);
    await pass(g);
    assert.ok(officer.isExhausted);
    assert.ok(!ally.nextEffectProtection);
    assert.equal(ally.damage, officer === source ? 1 : 3);
  }
  console.log('PASS Disguise on unit consumes only the next targeted effect');
}
{
  const { g, a, b } = await setup();
  const caster = take(a, blue), color = take(a, white), tool = take(a, '303090011', 'ITEM');
  take(b, '303090012', 'ITEM');
  await shield(g, a, tool, [caster, color, tool]);
  for (const first of [true, false]) {
    const spell = take(a, breakItem, 'HAND');
    await web.playCard(g, 'A', spell.gamecardId, {});
    await target(g, tool);
    await pay(g, 1);
    const before = a.deck.length;
    await pass(g);
    assert.ok(!tool.nextEffectProtection);
    assert.equal(a.itemZone.includes(tool), first);
    // 粉碎 recovers two random cards after destruction. The destroyed
    // instrument itself may already be one of those cards on the deck bottom.
    assert.equal(a.deck.length, before + (first ? 0 : 2));
    assert.equal(a.grave.includes(tool) || a.deck.includes(tool), !first);
  }
  console.log('PASS Disguise on item, protected first destruction and normal second destruction');
}
{
  const { g, a } = await setup();
  const c = take(a, blue);
  await shield(g, a, c, [c]);
  await web.advancePhase(g, 'DECLARE_END', 'A');
  await pass(g);
  assert.ok(!c.nextEffectProtection);
  console.log('PASS Unused Disguise expires at turn boundary');
}

function addItems(a: PlayerState, n: number) {
  for (let i = 0; i < n; i++) take(a, i < 4 ? '303090011' : '303090012', 'ITEM');
}
function discounted(g: GameState, p: PlayerState, card: Card, n: number) {
  const expected = Math.max(0, 5 - n);
  const details = client.getEffectivePlayCostDetails(g, p, card);
  assert.deepEqual([card.baseAcValue, card.acValue, details.baseCost, details.cost,
    client.getEffectivePlayCost(g, p, card), web.getEffectivePlayCost(p, card, g)],
    [5, expected, 5, expected, expected, expected], n + ' items: printed value and both consumers');
  const records = (card.influencingEffects || []).filter(e => e.sourceCardName === card.fullName);
  assert.deepEqual(records.map(e => e.description), n ? [details.description] : [], 'One discount entry');
}

for (const n of [0, 1, 2, 3, 4, 5, 6]) {
  const { g, a, b } = await setup();
  const spell = take(a, plan, 'HAND');
  const opponent = take(b, plan, 'HAND');
  const control = take(a, disguise, 'HAND');
  const provider = take(a, yellow);
  addItems(a, n);
  addItems(b, 1);
  recalc(g);
  // Even an entirely discounted story still needs both yellow units.
  assert.equal(web.canPlayCard(g, a, spell).canPlay, false);
  take(a, yellow);
  for (let i = 0; i < 3; i++) {
    recalc(g);
    discounted(g, a, spell, n);
    discounted(g, b, opponent, 1);
    assert.equal(web.getEffectivePlayCost(a, control, g), 2);
    assert.ok(web.canPlayCard(g, a, spell).canPlay);
    assert.equal(cards[plan].acValue, 5);
  }
  const before = a.deck.length;
  const targetCard = a.deck.find(c => c.id === zero)!;
  const allowed = a.deck.filter(c => c.id === zero || c.id === valkyrie);
  assert.equal(allowed.length, 2);
  // This case exercises a successful entry. Keep both candidates away from
  // the top five cards that may move into erosion before the story resolves.
  a.deck = [...allowed, ...a.deck.filter(c => !allowed.includes(c))];
  await web.playCard(g, 'A', spell.gamecardId, {});
  await target(g, targetCard, allowed);
  const cost = Math.max(0, 5 - n);
  const taps = n === 2 ? [provider] : [];
  if (cost) await pay(g, cost, taps);
  assert.equal(!!provider.isExhausted, !!taps.length);
  assert.equal(count(a), cost - taps.length);
  assert.equal(a.deck.length, before - cost + taps.length);
  assert.ok(a.playZone.includes(spell));
  await pass(g);
  assert.equal(g.phase, 'MAIN');
  assert.ok(a.grave.includes(spell));
  assert.equal(a.playZone.length, 0);
  assert.ok(a.unitZone.includes(targetCard));
  assert.equal(a.deck.length, before - cost + taps.length - 1);
  assert.ok(a.deck.some(c => c.id === valkyrie));
  recalc(g);
  assert.equal(spell.acValue, 5, 'Printed cost restored outside hand');
}
console.log('PASS Valkyrie 0–6 items, repeated recalculation, color gate, actual payment and entry');

{
  const { g, a } = await setup();
  const spell = take(a, plan, 'HAND');
  take(a, yellow);
  take(a, yellow);
  addItems(a, 3);
  recalc(g);
  discounted(g, a, spell, 3);
  const item = a.itemZone[1]!;
  web.moveCard(g, 'A', 'ITEM', 'A', 'GRAVE', item.gamecardId);
  recalc(g);
  discounted(g, a, spell, 2);
  const resumed = JSON.parse(JSON.stringify(g)) as GameState;
  web.hydrateGameState(resumed);
  recalc(resumed);
  const player = resumed.players.A;
  discounted(resumed, player, player.hand.find(x => x.id === plan)!, 2);
  take(a, zero);
  await web.playCard(g, 'A', spell.gamecardId, {}).then(
    () => assert.fail('A second Valkyrie with the same special name cannot enter'),
    (e: Error) => assert.match(e.message, /合法|对象|条件/));
  assert.equal(count(a), 0);
  assert.ok(a.hand.includes(spell));
  console.log('PASS Valkyrie item removal, restore and same-special-name exclusion');
}
{
  // Declaration precedes cost. A top-deck target can leave its declared zone
  // during payment. It must neither enter from erosion nor silently retarget.
  const { g, a } = await setup();
  const spell = take(a, plan, 'HAND');
  take(a, yellow);
  take(a, yellow);
  addItems(a, 4);
  recalc(g);
  const targetCard = a.deck.splice(a.deck.findIndex(c => c.id === zero), 1)[0];
  a.deck.push(targetCard);
  const before = a.deck.length;
  await web.playCard(g, 'A', spell.gamecardId, {});
  await target(g, targetCard);
  await pay(g, 1);
  assert.ok(a.erosionFront.includes(targetCard));
  await pass(g);
  assert.equal(a.deck.length, before - 1);
  assert.ok(a.erosionFront.includes(targetCard));
  assert.ok(a.grave.includes(spell));
  assert.ok(a.deck.some(c => c.id === valkyrie));
  assert.equal(ids(a.unitZone).length, 2);
  console.log('PASS Valkyrie target leaving the deck during payment');
}
{
  // A BATTLE_ENDED trigger that asks for payment must resume after the
  // second answer, without resolving combat or applying damage twice.
  const initial = [cards['101100096'], ...deck.slice(1)];
  assert.ok(web.validateDeck(initial).valid);
  const { g, a, b } = await setup(initial);
  const attacker = take(a, '101100096'), partner = take(a, white), payer = take(a, blue);
  g.phase = 'DAMAGE_CALCULATION';
  g.battleState = { attackers: ids([attacker, partner]), isAlliance: true };
  recalc(g);
  await web.resolveDamage(g);
  const trigger = query(g, 'TRIGGER_CHOICE');
  const damage = count(b);
  assert.ok(damage > 0);
  await web.handleQueryChoice(g, 'A', trigger.id, ['YES']);
  const cost = query(g, 'ACTIVATE_COST_RESOLVE');
  assert.equal(cost.paymentCost, 1);
  await web.handleQueryChoice(g, 'A', cost.id, [JSON.stringify({ exhaustUnitIds: ids([payer]) })]);
  assert.equal(g.phase, 'MAIN');
  assert.ok(!g.pendingQuery && !g.battleState && !(g as any).pendingBattleEndAfterQuery);
  assert.equal(count(b), damage);
  assert.ok(!attacker.isExhausted && !partner.isExhausted && payer.isExhausted);
  console.log('PASS paid alliance trigger resumes battle exactly once');
}
{
  // 纠纷 preselects both units *before* payment. The stack must resolve
  // its forced damage even though it has no remaining EFFECT_RESOLVE prompt.
  const initial = [cards['203090028'], ...deck.slice(1)];
  assert.ok(web.validateDeck(initial).valid);
  const { g, a, b } = await setup(initial);
  const spell = take(a, '203090028', 'HAND');
  const attacker = take(a, blue), defender = take(b, yellow);
  take(a, '103090253');
  recalc(g);
  await web.playCard(g, 'A', spell.gamecardId, {});
  await target(g, attacker);
  await target(g, defender);
  await pay(g, 2);
  assert.equal(count(a), 2);
  await pass(g);
  assert.equal(g.phase, 'MAIN');
  assert.ok(!g.battleState && !g.isResolvingStack);
  assert.ok(a.unitZone.includes(attacker) && !attacker.isExhausted);
  assert.ok(!b.unitZone.includes(defender) && b.grave.includes(defender));
  assert.equal(b.grave.length, 1);
  assert.equal(count(b), 0);
  console.log('PASS 纠纷 preselected forced battle resolves once and returns to main');
}
{
  const initial = [cards['103090078'], ...deck.slice(1)];
  const { g, a, b } = await setup(initial);
  const cannon = take(a, '103090078');
  const targetCard = take(b, blue);
  targetCard.godMark = false;
  targetCard.power = 500;
  // At nine erosion the cannon cannot also pay the activation fee.
  a.erosionFront = a.deck.splice(0, 9);
  const activate = cannon.effects.find(e => e.type === 'ACTIVATE')!;
  assert.equal(activate.condition!(g, a, cannon), false);
  assert.equal(await activate.cost!(g, a, cannon), false);
  assert.ok(!cannon.isExhausted && !g.pendingQuery);
  const payer = a.deck.shift()!;
  payer.cardlocation = 'UNIT';
  payer.isExhausted = false;
  a.unitZone[1] = payer;
  assert.equal(activate.condition!(g, a, cannon), true);
  assert.equal(await activate.cost!(g, a, cannon), true);
  assert.ok(cannon.isExhausted && !payer.isExhausted);
  assert.equal(query(g, 'ACTIVATE_COST_RESOLVE').paymentCost, 1);
  console.log('PASS 移动风车炮 reserves its own tap before checking the activation fee');
}
