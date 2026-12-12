import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { ServerGameService as engine } from '../server/ServerGameService';
import type { Card, GameState } from '../src/types/game';

await initServerCardLibrary();

function card(id: string, gamecardId: string, cardlocation: Card['cardlocation']): Card {
  const source = SERVER_CARD_LIBRARY[id];
  assert.ok(source, id);
  return { ...source, gamecardId, cardlocation, effects: source.effects.map(effect => ({ ...effect })) };
}

const ids = (cards: (Card | null)[]) => cards.filter(Boolean).map(c => c!.gamecardId);

async function scenario(uid: string, eagleFirst: boolean) {
  const state = await engine.createMatchGameState(uid, [], 'other', []);
  Object.assign(state, { mode: 'sandbox', phase: 'MAIN', turnCount: 4, botDifficulty: 'simple', skipResolutionDelay: true });
  const player = state.players[uid];
  player.isTurn = true;
  player.hand = [card('203000096', 'ambush', 'HAND'), card('103000334', 'cost', 'HAND')];
  player.grave = [card('103000334', 'target', 'GRAVE'), card('103090329', 'eagle', 'GRAVE')];
  if (eagleFirst) player.grave.reverse();
  state.players.other.unitZone[0] = card('103090329', 'victim', 'UNIT');
  for (const p of Object.values(state.players)) {
    p.mulliganDone = true;
    p.deck = Array.from({ length: 8 }, (_, i) => card('103090076', p.uid + i, 'DECK'));
  }
  return state;
}

function restore(state: GameState): GameState {
  const saved = JSON.parse(JSON.stringify(state));
  engine.hydrateGameState(saved);
  return saved;
}

function answer(state: GameState, key: string, ...selections: string[]) {
  const query = state.pendingQuery!;
  assert.equal(query?.callbackKey, key);
  return engine.handleQueryChoice(state, query.playerUid, query.id, selections);
}

function assertRevived(state: GameState, uid: string) {
  const player = state.players[uid];
  assert.deepEqual(ids(player.unitZone), ['target']);
  assert.deepEqual(ids(player.grave), ['eagle', 'cost', 'ambush']);
  assert.deepEqual(ids(player.erosionFront), [7, 6, 5, 4].map(i => uid + i));
  assert.equal(player.deck.length, 4);
  assert.equal(state.phase, 'MAIN');
}

for (const persisted of [false, true]) {
  const reload = persisted ? restore : (state: GameState) => state;
  const path = persisted ? 'JSON round trip' : 'live state';

  test(`${path}: no legal revival target leaves the card, cost and usage intact`, async () => {
    const state = reload(await scenario('player', true));
    const player = state.players.player;
    player.grave = player.grave.filter(c => c.gamecardId !== 'target');
    const usage = { ...state.effectUsage };
    await assert.rejects(engine.playCard(state, 'player', 'ambush', {}));
    assert.deepEqual(ids(player.hand), ['ambush', 'cost']);
    assert.deepEqual(ids(player.grave), ['eagle']);
    assert.equal(player.deck.length, 8);
    assert.deepEqual(ids(player.erosionFront), []);
    assert.deepEqual(state.effectUsage, usage);
    assert.equal(state.counterStack.length, 0);
    assert.ok(!state.pendingQuery);
  });

  for (const eagleFirst of [true, false]) {
    test(`${path}: simple bot revives the original Chimera with eagle ${eagleFirst ? 'first' : 'last'}`, async () => {
      let state = reload(await scenario('BOT_PLAYER', eagleFirst));
      await engine.botMove(state);
      assert.equal(state.pendingQuery?.callbackKey, 'ACTIVATE_COST_RESOLVE');
      assert.equal(state.pendingQuery.context.declaredTargets[0].gamecardId, 'target');
      state = reload(state);
      await engine.botMove(state);
      await engine.applyConfrontationStrategy(state);
      assertRevived(state, 'BOT_PLAYER');
    });
  }

  test(`${path}: validate targets before costs and preserve a valid retry`, async () => {
    let state = reload(await scenario('player', true));
    await engine.playCard(state, 'player', 'ambush', {});
    state = reload(state);
    const choices = state.pendingQuery!.options.map(o => o.card?.gamecardId);
    await assert.rejects(answer(state, 'DECLARE_EFFECT_TARGETS', 'eagle'), /选择的对象不合法/);
    assert.deepEqual(choices, ['target']);
    assert.deepEqual(ids(state.players.player.hand), ['ambush', 'cost']);
    assert.equal(state.players.player.deck.length, 8);
    assert.deepEqual(ids(state.players.player.erosionFront), []);
    await answer(state, 'DECLARE_EFFECT_TARGETS', 'target');
    state = reload(state);
    await answer(state, 'ACTIVATE_COST_RESOLVE', 'cost');
    state = reload(state);
    await answer(state, 'PLAY_CARD_PAYMENT', '{}');
    state = reload(state);
    await engine.passConfrontation(state, 'other');
    assertRevived(state, 'player');

    state = reload(state);
    await engine.activateEffect(state, 'player', 'target', 1);
    state = reload(state);
    assert.deepEqual(state.pendingQuery!.options.map(o => o.card?.gamecardId), ['victim']);
    await assert.rejects(answer(state, 'DECLARE_EFFECT_TARGETS', 'target'), /选择的对象不合法/);
    await answer(state, 'DECLARE_EFFECT_TARGETS', 'victim');
    state = reload(state);
    await engine.passConfrontation(state, 'other');
    assert.deepEqual(ids(state.players.other.grave), ['victim']);
    assertRevived(state, 'player');
  });
}

for (const exiled of ['target', 'cost']) {
  test(`restored chain: exiling the ${exiled} Chimera never retargets the story`, async () => {
    let state = await scenario('player', false);
    state.players.other.hand = [card('201000132', 'response', 'HAND')];
    await engine.playCard(state, 'player', 'ambush', {});
    await answer(state, 'DECLARE_EFFECT_TARGETS', 'target');
    await answer(state, 'ACTIVATE_COST_RESOLVE', 'cost');
    await answer(state, 'PLAY_CARD_PAYMENT', '{}');
    state = restore(state);
    await engine.playCard(state, 'other', 'response', {});
    assert.deepEqual(state.pendingQuery!.options.map(o => o.value), ['OPPONENT_GRAVE']);
    await answer(state, 'DECLARE_EFFECT_TARGET_MODE', state.pendingQuery!.options[0].id!);
    state = restore(state);
    await answer(state, 'DECLARE_EFFECT_TARGETS', exiled, 'eagle');
    await answer(state, 'PLAY_CARD_PAYMENT', '{}');
    state = restore(state);
    await engine.passConfrontation(state, 'player');
    const player = state.players.player;
    assert.deepEqual(ids(player.exile).sort(), [exiled, 'eagle'].sort());
    assert.deepEqual(ids(player.unitZone), exiled === 'target' ? [] : ['target']);
    assert.deepEqual(ids(player.grave), exiled === 'target' ? ['cost', 'ambush'] : ['ambush']);
  });
}
