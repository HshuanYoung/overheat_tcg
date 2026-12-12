// node --import tsx script/p3-plain.mts [--write]
// Standalone P3 fixture. Does not expand the P2 starter or the released card pool.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { ServerGameService as web } from '../server/ServerGameService';
import { getBaseCardIds } from '../server/card_inventory';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { FIVE_COLORS } from '../src/lib/effectiveColors';
import type { Card, GameState, PlayerState } from '../src/types/game';

const output = 'native/src/plain.hpp';
const panda = '104000263';
const escape = '205110041';
await initServerCardLibrary();

// A uses the default printing of each base card with an empty effect array.
const units = getBaseCardIds().map(id => SERVER_CARD_LIBRARY[id]).filter(c => c.effects.length === 0);
assert.equal(units.length, 19);
assert.equal(units.filter(c => c.feijingMark).length, 16);
const catalog = [...units, SERVER_CARD_LIBRARY[escape]].sort((a, b) =>
  a.uniqueId < b.uniqueId ? -1 : a.uniqueId > b.uniqueId ? 1 : 0);
assert.equal(new Set(catalog.map(c => c.id)).size, 20);
const colors = ['WHITE', 'RED', 'GREEN', 'BLUE', 'YELLOW'];
assert.deepEqual([...FIVE_COLORS].sort(), [...colors].sort());
const deck: Card[] = [];
export { deck as starterDeck };
const lines = catalog.map((card, index) => {
  const story = card.id === escape;
  assert.equal(card.type, story ? 'STORY' : 'UNIT');
  assert.equal(card.uniqueId, card.id + ':' + card.rarity);
  assert.ok(!card.godMark && !card.specialName && !card.isrush && !card.isShenyi && !card.isHeroic && !card.isAnnihilation);
  assert.ok(colors.includes(card.color));
  if (story) {
    assert.deepEqual(card.effects.map(e => e.id), ['205110041_activate']);
    assert.equal(card.acValue, 0);
    assert.equal(card.color, 'YELLOW');
  } else {
    assert.equal(card.canAttack, true);
    assert.ok(card.acValue > 0 && Number.isInteger(card.power) && Number.isInteger(card.damage));
  }
  if (card.id === panda) {
    assert.deepEqual(card.colorReq, Object.fromEntries(colors.map(c => [c, 1])));
    assert.deepEqual([card.acValue, card.power, card.damage, card.feijingMark], [2, 0, 0, false]);
  } else {
    assert.deepEqual(card.colorReq, story ? { YELLOW: 1 } : {}, card.uniqueId);
  }
  const count = index < 10 ? 3 : 2;
  deck.push(...Array<Card>(count).fill(card));
  const fields = [card.id, card.fullName, card.color, card.faction, card.type, story ? 'ESCAPE' : 'NONE',
    card.acValue, card.id === panda ? -1 : card.colorReq[card.color] ?? 0,
    card.power ?? 0, card.damage ?? 0, count, card.feijingMark];
  assert.ok(fields.every(field => field != null));
  return '    {' + fields.map(x => JSON.stringify(x)).join(', ') + '}, // ' + card.uniqueId;
});
assert.equal(deck.length, 50);
const valid = web.validateDeck(deck);
assert.ok(valid.valid, valid.error);

async function fixture() {
  const game = await web.createMatchGameState('a', deck, 'b', deck);
  Object.assign(game, { phase: 'MAIN', turnCount: 3, currentTurnPlayer: 0, skipResolutionDelay: true });
  for (const player of Object.values(game.players)) {
    player.isTurn = player.isFirst = player.uid === 'a';
    player.mulliganDone = true;
    player.confrontationStrategy = 'ON';
    player.deck.push(...player.hand.splice(0));
    player.deck.forEach(c => { c.cardlocation = 'DECK'; });
  }
  return game;
}

function take(player: PlayerState, id: string, zone: 'UNIT' | 'HAND' | 'EROSION_FRONT') {
  const index = player.deck.findIndex(c => c.id === id);
  assert.ok(index >= 0, id);
  const [card] = player.deck.splice(index, 1);
  card.cardlocation = zone;
  card.displayState = 'FRONT_UPRIGHT';
  if (zone === 'HAND') player.hand.push(card);
  else {
    const field = zone === 'UNIT' ? player.unitZone : player.erosionFront;
    const empty = field.findIndex(c => !c);
    assert.ok(empty >= 0);
    field[empty] = card;
  }
  return card;
}

async function pass(game: GameState, uid: string) {
  assert.equal(game.phase, 'COUNTERING');
  assert.equal(game.priorityPlayerId, uid);
  await web.passConfrontation(game, uid);
  assert.equal(game.counterStack.length, 0);
}

const provider = (color: string) => units.find(c => c.feijingMark && c.color === color)!.id;
async function playUnit(game: GameState, card: Card, payment?: Card) {
  const player = game.players.a;
  assert.ok(web.canPlayCard(game, player, card).canPlay);
  const expectedCost = Math.max(0, card.acValue - (payment ? 3 : 0));
  const top = [...player.deck].reverse().slice(0, expectedCost);
  await web.playCard(game, 'a', card.gamecardId, { feijingCardId: payment?.gamecardId });
  assert.equal(player.playZone[0].gamecardId, card.gamecardId);
  await pass(game, 'b');
  assert.equal(game.phase, 'MAIN');
  const unit = player.unitZone.find(c => c?.gamecardId === card.gamecardId)!;
  const source = SERVER_CARD_LIBRARY[card.uniqueId];
  assert.deepEqual([unit.power, unit.damage, unit.playedTurn], [source.power, source.damage, game.turnCount]);
  assert.deepEqual(player.erosionFront.filter(Boolean).map(c => c!.gamecardId), top.map(c => c.gamecardId));
  assert.deepEqual(player.grave.map(c => c.gamecardId), payment ? [payment.gamecardId] : []);
}

for (const source of units.filter(c => c.id !== panda)) {
  for (const useCrystal of [false, true]) {
    const game = await fixture();
    const player = game.players.a;
    const card = take(player, source.id, 'HAND');
    // For each Feijing unit, exercise a second copy as payment for the first.
    const payment = useCrystal ? take(player, source.feijingMark ? card.id : provider(card.color), 'HAND') : undefined;
    await playUnit(game, card, payment);
  }
}

{
  const game = await fixture();
  const p = game.players.a;
  const card = take(p, panda, 'HAND');
  assert.equal(web.canPlayCard(game, p, card).canPlay, false);
  await assert.rejects(web.playCard(game, 'a', card.gamecardId, {}), /缺少颜色需求/);
}
// Every subset of the five colors. Put missing colors in front erosion to
// distinguish the Web unit-zone check from a check on both unit and erosion zones.
for (let mask = 0; mask < 32; mask++) {
  const game = await fixture();
  const p = game.players.a;
  const card = take(p, panda, 'HAND');
  const missing = colors.filter((_, i) => !(mask & (1 << i)));
  colors.forEach((color, i) => take(p, provider(color), mask & (1 << i) ? 'UNIT' : 'EROSION_FRONT'));
  const colorCheck = web.getColorRequirementResult(p, card.colorReq);
  assert.equal(colorCheck.totalDeficit, missing.length);
  assert.equal(colorCheck.valid, !missing.length);
  if (missing.length) {
    assert.equal(web.canPlayCard(game, p, card).canPlay, false);
    await assert.rejects(web.playCard(game, 'a', card.gamecardId, {}), /缺少颜色需求/);
    assert.equal(p.hand[0].gamecardId, card.gamecardId);
    assert.equal(game.counterStack.length, 0);
  } else {
    await playUnit(game, card);
    assert.equal(p.unitZone.filter(Boolean).length, 6);
  }
}
{
  const game = await fixture();
  const p = game.players.a;
  const card = take(p, panda, 'HAND');
  for (const color of colors) web.exhaustCard(take(p, provider(color), 'UNIT'), game);
  await playUnit(game, card, take(p, provider('BLUE'), 'HAND'));
  assert.equal(p.unitZone.filter(c => c?.isExhausted).length, 5);
  const extra = take(p, panda, 'HAND');
  assert.equal(web.getColorRequirementResult(p, extra.colorReq).valid, true);
  await assert.rejects(web.playCard(game, 'a', extra.gamecardId, {}), /单位区已满/);
}
{
  const game = await fixture();
  const a = game.players.a, b = game.players.b;
  const attacker = take(a, provider('WHITE'), 'UNIT');
  const defender = take(b, provider('YELLOW'), 'UNIT');
  const story = take(b, escape, 'HAND');
  assert.equal(web.canPlayCard(game, b, story).canPlay, false);
  await web.declareAttack(game, 'a', [attacker.gamecardId], false);
  await pass(game, 'b');
  await web.declareDefense(game, 'b', defender.gamecardId);
  await web.advancePhase(game, 'PROPOSE_DAMAGE_CALCULATION', 'a');
  await web.playCard(game, 'b', story.gamecardId, {});
  await pass(game, 'a');
  assert.equal(game.phase, 'MAIN');
  assert.equal(b.grave[0].gamecardId, story.gamecardId);
  assert.ok(!game.battleState && attacker.isExhausted && defender.isExhausted);
}

const header = [
  '// Generated by node --import tsx script/p3-plain.mts --write',
  '// Test fixture only. color_req = -1 requires one unit of every color.',
  '#pragma once',
  '#include "starter.hpp"',
  '',
  'namespace overheat::core {',
  'inline constexpr StarterCard plain[] = {',
  ...lines,
  '};',
  '} // namespace overheat::core',
  '',
].join('\n');
if (process.argv.includes('--write')) writeFileSync(output, header, 'utf8');
assert.equal(readFileSync(output, 'utf8').replace(/\r\n/g, '\n'), header);
console.log('PASS 19 A units + Escape, 50 cards. Web: 36 unit plays, empty/full field and 31 incomplete color sets rejected, five colors ready/exhausted accepted, Escape resolved.');
