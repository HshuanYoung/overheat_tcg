import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerGameService as rules } from '../server/ServerGameService';
import { SERVER_CARD_LIBRARY, initServerCardLibrary } from '../server/card_loader';
import { clientCards } from '../server/client_card_index';
import { decodeDeckShareCode } from '../src/lib/deckShareCode';
import { AI_DECK_PROFILES } from '../server/ai/deckProfiles';
import { LOCAL_POLICY_FORMAT, LOCAL_POLICY_FEATURES, LOCAL_POLICY_WIDTH, parseLocalPolicy, localFeatures } from '../server/ai/localPolicy';
import { chooseBotMulligan, fairBotReady, fairBotView, playFairBot } from '../server/ai/webPolicy';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { onlineReader, runOnlineBot } from '../server/ai/onlineBot';
import type { GamePhase, GameState, SandboxPlayerSetup } from '../src/types/game';

await initServerCardLibrary();
const version = 'a'.repeat(64);
const bot = 'BOT_PLAYER', human = '307';
const refs = clientCards.map(([id]) => id);
const profiles = AI_DECK_PROFILES.map(profile => ({
  id: profile.id,
  deck: decodeDeckShareCode(profile.shareCode!, refs).map(ref => SERVER_CARD_LIBRARY[ref]),
}));
const fallback = { model: () => null };
function policy(feature: string) {
  const weights = Array((LOCAL_POLICY_FEATURES.length + 2) * LOCAL_POLICY_WIDTH).fill(0);
  weights[LOCAL_POLICY_FEATURES.indexOf(feature)] = 1;
  weights[LOCAL_POLICY_FEATURES.length + 1] = 10;
  const model = parseLocalPolicy({ weights, format: LOCAL_POLICY_FORMAT, features: LOCAL_POLICY_FEATURES,
    width: LOCAL_POLICY_WIDTH, updates: 100 });
  return { model: (id: string) => { assert.equal(id, version); return model; } };
}
const practice = (published: string | null, difficulty: 'hard' | 'simple' = 'hard', profile = profiles[0]) =>
  rules.createPracticeGameState(profiles[0].deck, human, '玩家', 300, difficulty, profile.id, profile.deck, published);
const deck = profiles[0].deck.map(card => ({ cardRef: card.uniqueId! }));
function side(): SandboxPlayerSetup {
  return { deck: deck.slice(8), hand: [], itemZone: [], unitZone: [], grave: [], exile: [], erosionFront: [], erosionBack: [] };
}
function sandbox(phase: GamePhase, difficulty: 'hard' | 'simple' = 'hard', published: string | null = version) {
  return createSandboxGameState({
    sandbox: { version: 1, phase, currentTurn: 'opponent', turnCount: 4, players: { player: side(), opponent: side() } },
    playerUid: human, playerName: '玩家', opponentUid: bot, opponentName: '人机',
    botDifficulty: difficulty, gameId: 'sandbox_test', publishedVersion: published,
  });
}
function restore(state: GameState): GameState {
  const clone = JSON.parse(JSON.stringify(state));
  rules.hydrateGameState(clone);
  return clone;
}

test('only new hard games bind the selected version, saved games do not rebind', async () => {
  for (const old of [await practice(null), await practice(version, 'simple'), sandbox('MAIN', 'hard', null), sandbox('MAIN', 'simple')]) {
    assert.equal(restore(old).aiModelId, undefined);
    assert.equal(old.players[bot].mulliganDone, true);
    assert.equal(fairBotReady(old), false);
  }
  for (const current of [await practice(version), sandbox('MAIN')]) {
    assert.equal(restore(current).aiModelId, version);
    await assert.rejects(rules.botMove(current), /公平决策/);
    for (const source of ['DRAW_PHASE', 'ATOMIC_DRAW'] as const) {
      assert.equal(rules.chooseHardAiDrawCard(current, bot, { source, drawCount: 1, drawIndex: 0 }), undefined);
    }
  }
});

test('both practice decks use the learned mulligan, and complete a bot turn after reconnect', async () => {
  for (const profile of profiles) {
    let state = await practice(version, 'hard', profile);
    (state as any).skipResolutionDelay = true;
    const p = state.players[bot];
    assert.equal(p.mulliganDone, false);
    const hand = p.hand.map(c => c.gamecardId);
    // Hold all cards even though the fair heuristic would replace stories.
    p.hand[0].type = 'STORY';
    state.phase = 'MULLIGAN';
    state.currentTurnPlayer = 1;
    p.isFirst = true;
    state.players[human].isFirst = false;
    assert(fairBotView(state).suggested.length >= 1);
    chooseBotMulligan(state, policy('empty'));
    assert.deepEqual(p.hand.map(c => c.gamecardId), hand);
    assert(p.mulliganDone);
    chooseBotMulligan(state, fallback);
    assert.deepEqual(p.hand.map(c => c.gamecardId), hand);
    rules.applyMulligan(state.players[human], []);
    p.isTurn = true;
    await rules.advancePhase(state);
    let count = 0;
    while (fairBotReady(state) && count < 45) {
      count++;
      state = restore(state);
      state.animationUntil = 0;
      await playFairBot(state, policy('move_play'));
      await rules.applyConfrontationStrategy(state);
    }
    assert(count > 0 && count < 45, JSON.stringify({ phase: state.phase, query: state.pendingQuery?.type, count }));
    assert.notEqual(state.winReason, 'SURRENDER');
  }
});

test('policy sees both back erosion printings, but not opponent hand, draw order or hidden selections', async () => {
  const state = await practice(version);
  state.currentTurnPlayer = 1;
  state.phase = 'MAIN';
  state.players[bot].isTurn = true;
  const opponent = state.players[human];
  opponent.erosionBack[0] = { ...opponent.deck.pop()!, cardlocation: 'EROSION_BACK' };
  const mine = state.players[bot];
  mine.erosionBack[3] = { ...mine.deck.pop()!, cardlocation: 'EROSION_BACK' };
  const hidden = opponent.hand[0];
  const before = fairBotView(state);
  assert.equal(before.players[1].back[0].ref, opponent.erosionBack[0]!.id);
  assert.equal(before.players[0].back[0].ref, mine.erosionBack[3]!.id);
  opponent.hand.reverse();
  for (const p of Object.values(state.players)) p.deck.reverse();
  hidden.fullName = 'HIDDEN HAND';
  assert.deepEqual(fairBotView(state), before);
  state.pendingQuery = { id: 'public', type: 'SELECT_CARD', playerUid: bot, minSelections: 1, maxSelections: 1,
    title: '选择', options: [{ card: opponent.erosionBack[0], source: 'EROSION_BACK', isMine: false }] } as any;
  const projected = fairBotView(state);
  const option = projected.options[0];
  assert.equal(option.ref, opponent.erosionBack[0]!.id);
  const features = localFeatures(projected, [option.id]);
  option.power = option.power ? 0 : 5000;
  assert.notDeepEqual(localFeatures(projected, [option.id]), features);
  state.pendingQuery = { id: 'blind', type: 'SELECT_CARD', playerUid: bot, minSelections: 1, maxSelections: 1,
    title: '选择', options: [{ card: hidden, source: 'HAND', isMine: false, label: hidden.fullName }] } as any;
  assert(!JSON.stringify(fairBotView(state)).includes('HIDDEN'));
  state.pendingQuery!.playerUid = human;
  assert.equal(fairBotReady(state), false);
  assert.throws(() => fairBotView(state));
});

test('sandbox preserves the board and advances every selectable phase, even with a missing model', async () => {
  for (const phase of ['START', 'DRAW', 'EROSION', 'MAIN', 'DECLARE_END', 'DISCARD', 'END'] as const) {
    const state = sandbox(phase);
    const p = state.players[bot];
    assert.equal(p.deck[0].uniqueId, deck[8].cardRef);
    assert.equal(p.hand.length, 0);
    assert(fairBotReady(state));
    await playFairBot(state, fallback);
    assert(phase !== state.phase || !p.isTurn || state.pendingQuery || state.gameStatus === 2, 'stalled in ' + phase);
  }
});

test('sandbox defense and counter decisions respect priority and human action windows', async () => {
  const state = sandbox('MAIN');
  (state as any).skipResolutionDelay = true;
  const defender = state.players[human];
  state.currentTurnPlayer = 1;
  state.players[bot].isTurn = false;
  defender.isTurn = true;
  state.phase = 'BATTLE_DECLARATION';
  const unit = profiles[0].deck.find(card => card.type === 'UNIT')!;
  defender.unitZone[0] = { ...unit, gamecardId: 'atk', cardlocation: 'UNIT', canAttack: true, isExhausted: false };
  state.players[bot].unitZone[0] = { ...unit, gamecardId: 'def', cardlocation: 'UNIT', isExhausted: false };
  assert.equal(fairBotReady(state), false);
  await rules.declareAttack(state, human, ['atk'], false);
  for (let i = 0; fairBotReady(state) && i < 10; i++) {
    state.animationUntil = 0;
    assert.equal(fairBotView(state).actor, 0);
    await playFairBot(state, policy('move_defend'));
  }
  assert.equal(fairBotReady(state), false);
  assert(state.battleState?.defender === 'def' || state.priorityPlayerId === human || state.pendingQuery?.playerUid === human);
});

test('an impossible mandatory payment is never silently waived', async () => {
  const state = sandbox('MAIN');
  state.pendingQuery = { id: 'invalid', type: 'SELECT_PAYMENT', playerUid: bot,
    title: '支付费用', options: [], paymentCost: -2, minSelections: 2, maxSelections: 2 } as any;
  await playFairBot(state, fallback);
  assert.equal(state.winReason, 'SURRENDER');
  assert.equal(state.winnerId, human);
});

test('slow or failed cold loads use the fair baseline, and pre-frame exceptions retry once', async () => {
  let elapsed = 0;
  const reader = onlineReader({
    model(id) { elapsed += 101; return policy('move_play').model(id); },
  }, () => elapsed);
  assert.equal(reader.model(version), null);
  const failed = { model() { throw new Error('offline'); } };
  assert.equal(onlineReader(failed).model(version), null);
  for (const source of [reader, failed]) {
    const state = sandbox('MAIN');
    (state as any).skipResolutionDelay = true;
    await runOnlineBot(state, source, async () => {});
    assert.equal(state.phase, 'COUNTERING');
    assert.notEqual(state.winReason, 'SURRENDER');
  }
});

// Feed the other side through the same Web adapter. Flip the seat labels in
// the persisted snapshot only, without changing the turn or the board.
function swapSeats(state: GameState): GameState {
  const swapped = JSON.parse(JSON.stringify(state, (key, value) => {
    if (typeof value !== 'string' || !/uid$|playerId$/i.test(key)) return value;
    return value === bot ? human : value === human ? bot : value;
  }));
  swapped.playerIds = state.playerIds.map(uid => uid === bot ? human : bot);
  swapped.players = { [human]: swapped.players[bot], [bot]: swapped.players[human] };
  swapped.effectUsage = Object.fromEntries(Object.entries(state.effectUsage || {}).map(([key, count]) =>
    [key.replace(/^(game_|turn_\d+_)(.+?)_(name|instance)_/, (_, prefix, uid, kind) =>
      prefix + (uid === bot ? human : bot) + '_' + kind + '_'), count]));
  rules.hydrateGameState(swapped);
  return swapped;
}

test('complete two-sided Web game survives reconnects, choices, payments and battle resolution', async () => {
  const original = Math.random;
  let seed = 257;
  Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  try {
    let state = await practice(version, 'hard', profiles[1]);
    (state as any).skipResolutionDelay = true;
    state.players[human].confrontationStrategy = 'ON';
    state.phase = 'MULLIGAN';
    chooseBotMulligan(state, fallback);
    rules.applyMulligan(state.players[human], []);
    state.players[human].isTurn = true;
    await rules.advancePhase(state);
    const model = policy('move_play');
    const seen = new Set<string>();
    for (let i = 0; state.gameStatus !== 2 && i < 800; i++) {
      state = restore(state);
      if (!fairBotReady(state)) state = swapSeats(state);
      assert(fairBotReady(state), 'No actor for ' + state.phase);
      seen.add(state.pendingQuery?.type || state.phase);
      await playFairBot(state, model);
      await rules.applyConfrontationStrategy(state);
    }
    const last = [state.phase, state.pendingQuery?.callbackKey, state.turnCount, ...state.logs.slice(-5)].join(' ');
    assert.equal(state.gameStatus, 2, last);
    assert.notEqual(state.winReason, 'SURRENDER', last);
    assert(seen.has('COUNTERING') && seen.has('MAIN') && seen.has('BATTLE_DECLARATION'));
  } finally { Math.random = original; }
});
