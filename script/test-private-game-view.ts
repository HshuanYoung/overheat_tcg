import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { ServerGameService } from '../server/ServerGameService';
import { gameViewForViewer, restoreQuerySelections } from '../server/gameView';
import { cardToBattleLogRef, createBattleLogEntry, normalizeBattleLogs } from '../src/lib/battleLog';
import { AtomicEffectExecutor } from '../src/services/AtomicEffectExecutor';
import { EventEngine } from '../src/services/EventEngine';
import type { Card } from '../src/types/game';

await initServerCardLibrary();
async function fixture() {
  const state = await ServerGameService.createMatchGameState('alice', [], 'bob', []);
  Object.assign(state, { phase: 'MAIN', turnCount: 4, logs: [] });
  const card: Card = { ...SERVER_CARD_LIBRARY['201000132'], gamecardId: 'hidden', cardlocation: 'HAND' };
  state.players.bob.hand = [card];
  return { state, card };
}

test('hidden alternate payment still applies without a public activation', async () => {
  const { state, card } = await fixture();
  let applied = 0;
  card.effects = card.effects.map(e => e.content === 'SELF_HAND_COST'
    ? { ...e, applyContinuous: () => { applied++; } } : e);
  EventEngine.recalculateContinuousEffects(state);
  assert.equal(applied, 1);
  assert.doesNotMatch(JSON.stringify(state.logs), /狮鹫之息|201000132/);
});

test('remove old hand passives from shared logs but keep public use, field effects and chat', async () => {
  const { state, card } = await fixture();
  const old = createBattleLogEntry(state, {
    category: 'CONTINUOUS_EFFECT', text: 'hidden', sourceCard: cardToBattleLogRef(state, card)
  });
  state.logs = [old, '[永续效果] [Bob|手牌] 狮鹫之息 的永续效果生效',
    { ...old, text: 'public', sourceCard: { ...old.sourceCard, zone: 'UNIT' } },
    { ...old, text: 'played', category: 'CARD_PLAYED' },
    { ...old, text: 'chat', category: 'CHAT' }];
  assert.deepEqual(normalizeBattleLogs(state).map(log => log.text), ['public', 'played', 'chat']);
});

test('unit selection numbers agree with the log for both seats and all six slots', async () => {
  const { state } = await fixture();
  for (let i = 0; i < 6; i++) {
    const card = { ...SERVER_CARD_LIBRARY['103090329'], gamecardId: 'unit' + i, cardlocation: 'UNIT' as const };
    state.players.bob.unitZone[i] = card;
    const ref = cardToBattleLogRef(state, card);
    assert.equal(ref?.slotNumber, i + 1);
    for (const viewer of state.playerIds) {
      const [option] = AtomicEffectExecutor.enrichQueryOptions(state, viewer, [{ card }]);
      assert.equal(option.slotNumber, ref.slotNumber);
      assert.equal(option.slotLabel, '单位区 ' + (i + 1));
    }
  }
});

test('private draw, query and engine state stay with their owner across reconnect', async () => {
  const { state, card } = await fixture();
  const bob = state.players.bob;
  card.gamecardId = '201000132_7_abcde';
  bob.deck = [{ ...card, cardlocation: 'DECK', gamecardId: 'facedown' }];
  bob.erosionBack[2] = { ...SERVER_CARD_LIBRARY['104010308'], cardlocation: 'EROSION_BACK', gamecardId: 'back' };
  bob.exile = [{ ...card, cardlocation: 'EXILE', gamecardId: 'exiled', displayState: 'FRONT_FACEDOWN' }];
  bob.mulliganReveal = { id: 'new', replacedCount: 1, cards: [card], createdAt: 1, animationMs: 1, holdMs: 1 };
  state.phase = 'RPS';
  state.rps = { round: 1, startedAt: 1, timeoutMs: 1000, choices: { bob: 'ROCK' } };
  state.pendingQuery = {
    playerUid: 'bob', id: 'q', type: 'SELECT_CARD', options: [{ card }], context: { card },
    title: card.fullName, description: card.fullName, callbackKey: 'pick', minSelections: 1, maxSelections: 1
  };
  state.animationHint = { id: 'draw_' + card.gamecardId, type: 'DRAW_CARD', playerUid: 'bob',
    cardId: card.gamecardId, card, revealTo: 'owner', createdAt: 1 };
  state.drawAnimationResume = { card, playerUid: 'bob', resumeAt: 1 };
  Object.assign(state, { activeContinuousEffectLogKeys: { '201000132_payment': 1 },
    aiDecisionLogs: [{ reason: card.fullName }], triggeredEffectsQueue: [{ card }], pendingResolutions: [{ card }] });
  const original = JSON.stringify(state);
  for (const input of [state, JSON.parse(original)]) {
    const aliceView = gameViewForViewer(input, 'alice')!;
    assert.doesNotMatch(JSON.stringify(aliceView), /狮鹫之息|201000132|ROCK/);
    assert.equal(aliceView.players.bob.hand.length, 1);
    assert.equal(aliceView.players.bob.hand[0].gamecardId, aliceView.animationHint?.cardId);
    assert.equal(aliceView.players.bob.deck.length, 1);
    assert.equal(aliceView.players.bob.erosionBack[2]?.displayState, 'BACK_UPRIGHT');
    assert.equal(aliceView.players.bob.erosionBack[2]?.id, '104010308');
    assert.equal(aliceView.players.bob.exile[0].displayState, 'FRONT_FACEDOWN');
    assert.equal(aliceView.pendingQuery?.playerUid, 'bob');
    assert.deepEqual(aliceView.pendingQuery?.options, []);
    const bobView = gameViewForViewer(input, 'bob')!;
    assert.equal(bobView.players.bob.hand[0].fullName, card.fullName);
    assert.equal(bobView.pendingQuery?.options[0].card?.id, card.id);
    assert.equal(bobView.rps?.choices.bob, 'ROCK');
    assert.equal(JSON.stringify(input), original);
  }
});

test('back erosion is inspectable by both players and registered observers, without stale or private details', async () => {
  const { state, card } = await fixture();
  state.mode = 'friend';
  state.spectatorIds = ['observer'];
  const back: Card = { ...card, gamecardId: 'sleeved', cardlocation: 'EROSION_BACK', displayState: 'BACK_UPRIGHT' };
  const bob = state.players.bob;
  bob.erosionBack[4] = Object.assign({}, back, { data: { secret: 'PRIVATE_ATTACHMENT' } });
  state.players.alice.erosionBack[1] = { ...back, gamecardId: 'other' };
  state.pendingQuery = { playerUid: 'alice', id: 'select', type: 'SELECT_CARD', title: '', description: '',
    callbackKey: 'pick', minSelections: 1, maxSelections: 1,
    options: [{ selectionId: 'choice', card: back, source: 'EROSION_BACK', isMine: false }] };
  const original = JSON.stringify(state);
  for (const input of [state, JSON.parse(original)]) {
    for (const uid of ['alice', 'bob', 'observer']) {
      const view = gameViewForViewer(input, uid)!;
      assert.equal(view.players.alice.erosionBack[1]?.uniqueId, card.uniqueId);
      assert.equal(view.players.bob.erosionBack[4]?.id, card.id);
      assert.equal(view.players.bob.erosionBack[4]?.displayState, 'BACK_UPRIGHT');
      if (uid !== 'bob') assert.doesNotMatch(JSON.stringify(view), /PRIVATE_ATTACHMENT/);
      if (uid !== 'alice') assert.deepEqual(view.pendingQuery?.options, []);
      else {
        assert.equal(view.pendingQuery?.options[0].card?.gamecardId, back.gamecardId);
        assert.equal(view.pendingQuery?.options[0].selectionId, 'choice');
      }
    }
  }
  assert.equal(JSON.stringify(state), original);
  bob.erosionBack[4] = { ...SERVER_CARD_LIBRARY['104010308'], cardlocation: 'EROSION_BACK', gamecardId: 'next' };
  bob.hand.push({ ...back, cardlocation: 'HAND' });
  const later = gameViewForViewer(state, 'alice')!;
  assert.equal(later.players.bob.erosionBack[4]?.id, '104010308');
  assert.equal(later.pendingQuery?.options[0].card?.id, '');
  assert(later.players.bob.hand.every(c => !c.id));
});

test('explicit public hand, reveal, authorized selection and spectator seats retain visibility', async () => {
  const { state, card } = await fixture();
  state.mode = 'friend';
  state.spectatorIds = ['observer', 'alice'];
  assert.equal(gameViewForViewer(state, 'stranger'), undefined);
  assert.equal(gameViewForViewer(state, 'observer')!.players.bob.hand[0].id, '');
  state.openHands = true;
  assert.equal(gameViewForViewer(state, 'observer')!.players.bob.hand[0].id, card.id);
  assert.equal(gameViewForViewer(state, 'alice')!.players.bob.hand[0].id, '');
  state.mode = 'match';
  assert.equal(gameViewForViewer(state, 'observer'), undefined);
  state.players.bob.isHandPublic = 1;
  assert.equal(gameViewForViewer(state, 'alice')!.players.bob.hand[0].id, card.id);
  state.players.bob.isHandPublic = 0;
  state.animationHint = { id: 'public', type: 'DRAW_CARD', playerUid: 'bob', card, revealTo: 'all', createdAt: 1 };
  state.publicReveal = { id: 'show', playerUid: 'bob', playerName: 'Bob', cards: [card], createdAt: 1 };
  state.pendingQuery = {
    playerUid: 'alice', id: 'q', type: 'SELECT_CARD', options: [{ card }],
    title: '', description: '', callbackKey: 'pick', minSelections: 1, maxSelections: 1
  };
  const alice = gameViewForViewer(state, 'alice')!;
  assert.equal(alice.animationHint?.card?.id, card.id);
  assert.equal(alice.publicReveal?.cards[0].id, card.id);
  assert.equal(alice.pendingQuery?.options[0].card?.id, card.id);
});

test('newly dealt instance ids do not encode the card number or its deck position', async () => {
  const { card } = await fixture();
  const [first, second] = ServerGameService.assignGameCardIds([card, card]);
  assert.notEqual(first.gamecardId, second.gamecardId);
  assert.ok(!first.gamecardId.startsWith(card.id + '_'));
});

test('draw order stays server-side, including after a reorder of the same cards', async () => {
  const { state, card } = await fixture();
  const deck = ['z', 'a', 'b'].map(gamecardId => ({ ...card, gamecardId, cardlocation: 'DECK' as const }));
  state.players.bob.deck = deck;
  const first = state.playerIds.map(uid => gameViewForViewer(state, uid)!.players.bob.deck);
  assert.equal(deck[0].gamecardId, 'z');
  deck.reverse();
  assert.deepEqual(state.playerIds.map(uid => gameViewForViewer(state, uid)!.players.bob.deck), first);
  assert.equal(first[1][0].id, card.id);
  state.debugMode = { enabled: true, controllerUid: 'alice', enabledAt: 1 };
  assert.deepEqual(gameViewForViewer(state, 'alice')!.players.bob.deck, deck);
});

test('legacy face-down selections use only a live, authorized alias', async () => {
  const { state, card } = await fixture();
  const id = '201000132_1_abcde';
  const target: Card = { ...card, gamecardId: id, cardlocation: 'EXILE', displayState: 'FRONT_FACEDOWN' };
  state.players.bob.exile = [target];
  state.pendingQuery = { playerUid: 'alice', id: 'select', type: 'SELECT_CARD', title: '', description: '',
    callbackKey: 'pick', minSelections: 1, maxSelections: 1,
    options: [{ id, selectionId: id, card: target, label: card.fullName, isMine: false }] };
  const view = gameViewForViewer(state, 'alice')!;
  const [option] = view.pendingQuery!.options;
  const alias = option.card!.gamecardId;
  assert.doesNotMatch(JSON.stringify(view), /201000132|狮鹫之息/);
  assert.equal(alias, option.selectionId);
  assert.equal(alias, option.id);
  assert.deepEqual(restoreQuerySelections(state.pendingQuery, 'alice', 'select', [alias]), [id]);
  assert.deepEqual(restoreQuerySelections(state.pendingQuery, 'bob', 'select', [alias]), [alias]);
  assert.deepEqual(restoreQuerySelections(state.pendingQuery, 'alice', 'stale', [alias]), [alias]);
});
