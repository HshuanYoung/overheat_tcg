// node --import tsx script/test-p0-mulligan.mts
import assert from 'node:assert/strict';
import { ServerGameService as service } from '../server/ServerGameService';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import type { Card } from '../src/types/game';

await initServerCardLibrary();
const distinct = [...new Map(Object.values(SERVER_CARD_LIBRARY).filter(c => !c.godMark).map(c => [c.id, c])).values()];
const deck = [...distinct.slice(1, 47), ...Array<Card>(4).fill(distinct[0])];
assert.ok(service.validateDeck(deck).valid);
const ids = (cards: Card[]) => cards.map(c => c.gamecardId);

async function fresh() {
  const random = Math.random;
  try {
    Math.random = () => 0.999999; // identity shuffle, four copies of one card in hand
    const state = await service.createMatchGameState('P1', deck, 'BOT_PLAYER', deck);
    state.phase = 'MULLIGAN';
    state.players.P1.isFirst = true;
    return state;
  } finally {
    Math.random = random;
  }
}

for (const reveal of [false, true]) {
  for (let mask = 0; mask < 16; mask++) {
    const state = await fresh();
    const p = state.players.P1;
    const hand = ids(p.hand);
    const before = ids(p.deck);
    const returned = hand.filter((_, i) => mask & (1 << i));
    const selected = [...returned].reverse(); // selection order must not reorder returned cards
    const expectedHand = hand.filter(id => !selected.includes(id)).concat(before.slice(0, selected.length));
    const expectedDeck = before.slice(selected.length).concat(returned);
    // Every shuffle swap targets index 0, which rotates the whole deck one step left.
    if (selected.length) expectedDeck.push(expectedDeck.shift()!);
    const random = Math.random;
    let calls = 0;
    try {
      Math.random = () => (++calls === 1 && reveal) ? 0.75 : 0;
      if (reveal) assert.equal(service.applyMulligan(p, selected, { reveal }), true);
      else await service.performMulligan(state, selected, p.uid);
      assert.equal(calls, Number(reveal) + (selected.length ? 45 : 0));
      assert.equal(p.mulliganDone, true);
      assert.deepEqual(ids(p.hand), expectedHand);
      assert.deepEqual(ids(p.deck), expectedDeck);
      assert.ok(p.hand.every(c => c.cardlocation === 'HAND' && !selected.includes(c.gamecardId)));
      assert.ok(p.deck.every(c => c.cardlocation === 'DECK'));
      assert.equal(new Set(ids([...p.deck, ...p.hand])).size, 50);
      assert.equal(state.phase, 'MULLIGAN');
      if (reveal) {
        const snapshot = p.mulliganReveal!;
        assert.equal(snapshot.replacedCount, selected.length);
        assert.equal(snapshot.animationMs, 1600);
        assert.equal(snapshot.holdMs, 2000);
        assert.deepEqual(snapshot.cards, p.hand);
        assert.ok(snapshot.cards.every((card, index) => card !== p.hand[index]));
      } else assert.equal(p.mulliganReveal, undefined);
      const done = JSON.stringify(state);
      if (reveal) assert.equal(service.applyMulligan(p, [], { reveal }), false);
      else await service.performMulligan(state, [], p.uid);
      assert.equal(JSON.stringify(state), done);
      assert.equal(calls, Number(reveal) + (selected.length ? 45 : 0));
    } finally {
      Math.random = random;
    }
  }
}

const invalid = await fresh();
const p = invalid.players.P1;
const [a, b] = ids(p.hand);
const wrong = [[a, a], [a, 'missing'], [a, p.deck[0].gamecardId], [invalid.players.BOT_PLAYER.hand[0].gamecardId],
  [a, ''], [a, 1], [a, null], a, { id: a }, [...ids(p.hand), 'extra']];
for (const input of wrong) {
  const before = JSON.stringify(invalid);
  assert.throws(() => service.applyMulligan(p, input, { reveal: true }), /换牌/);
  await assert.rejects(service.performMulligan(invalid, input as string[], p.uid), /换牌/);
  assert.equal(JSON.stringify(invalid), before);
}
p.deck.length = 1;
const shortDeck = JSON.stringify(invalid);
assert.throws(() => service.applyMulligan(p, [a, b], { reveal: true }), /换牌/);
assert.equal(JSON.stringify(invalid), shortDeck);

const game = await fresh();
const bot = game.players.BOT_PLAYER;
const kept = ids(bot.hand);
await service.performMulligan(game, [game.players.P1.hand[0].gamecardId], 'P1');
await service.botMove(game);
assert.equal(bot.mulliganDone, true);
assert.deepEqual(ids(bot.hand), kept);
assert.equal(game.turnCount, 1);
assert.equal(game.currentTurnPlayer, 0);
assert.equal(game.aiDecisionLogs?.filter(log => log.action === 'MULLIGAN').length, 1);
assert.equal(game.logs.filter(log => typeof log !== 'string' && log.text.includes('对战开始')).length, 1);
console.log('PASS: 16 hand subsets × 2 paths, retries, invalid selections, short deck, bot and start log');
