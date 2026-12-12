// Run from repository root in its own process: node --import tsx script/test-p0-randomness.mts
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { ServerGameService as service, getHardAiOpeningCardIds } from '../server/ServerGameService';
import { AI_DECK_PROFILES } from '../server/ai/deckProfiles';
import { initServerCardLibrary, SERVER_CARD_LIBRARY } from '../server/card_loader';
import { getCardAdjustmentGroupId, getCounterpartAdjustedCard, isAdjustedCard } from '../src/lib/cardAdjustments';
import { decodeDeckShareCode } from '../src/lib/deckShareCode';
import { AtomicEffectExecutor } from '../src/services/AtomicEffectExecutor';
import type { Card, GameState, PlayerState } from '../src/types/game';

const samples = process.argv.includes('--full') ? 32 : 8;
const modes = ['match', 'simple', 'hard'] as const;
type Mode = typeof modes[number];
type Fixture = { deck: Card[]; profileId: string; preferred: readonly string[] };
const ids = (cards: Card[]) => cards.map(c => c.id);
const instances = (cards: Card[]) => cards.map(c => c.gamecardId);
// Input positions distinguish physical copies across runs without fixing crypto.randomUUID().
const slots = (cards: Card[]) => cards.map(c => (c as Card & { inputSlot: number }).inputSlot);

function stream(seed: number) {
  let x = seed;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}

// A single serial test owns Math.random. UUID and clock are intentionally independent.
async function seeded<T>(seed: number, test: (reference: () => number) => Promise<T>) {
  const original = Math.random;
  const random = stream(seed);
  let calls = 0;
  try {
    Math.random = () => { calls++; return random(); };
    const value = await test(stream(seed));
    return { value, calls };
  } finally {
    Math.random = original;
  }
}

function permutation(input: Card[], next: () => number) {
  const remaining = [...input];
  const output: Card[] = [];
  while (remaining.length > 1) {
    const index = Math.floor(next() * remaining.length);
    output.unshift(remaining[index]);
    remaining[index] = remaining.at(-1)!;
    remaining.pop();
  }
  return remaining.concat(output);
}

function checkOpening(p: PlayerState, expectedDeck: Card[], preferred: readonly string[]) {
  const expectedHand: Card[] = [];
  for (const id of preferred) {
    const index = expectedDeck.findIndex(c => c.id === id);
    assert.notEqual(index, -1, 'Missing configured opening card ' + id);
    expectedHand.push(...expectedDeck.splice(index, 1));
  }
  if (preferred.length) {
    assert.equal(preferred.length, 5);
    expectedDeck.push(expectedHand.pop()!);
  } else {
    expectedHand.push(...expectedDeck.splice(-4).reverse());
  }
  assert.deepEqual(slots(p.hand), slots(expectedHand));
  assert.deepEqual(slots(p.deck), slots(expectedDeck));
  assert.deepEqual([...p.hand, ...p.deck].map(c => c.uniqueId), [...expectedHand, ...expectedDeck].map(c => c.uniqueId));
  assert.ok(p.hand.every(c => c.cardlocation === 'HAND') && p.deck.every(c => c.cardlocation === 'DECK'));
  return { hand: ids(p.hand), handSlots: slots(p.hand), deckSlots: slots(p.deck) };
}

function setTurn(state: GameState, turn: number) {
  state.turnCount = turn;
  state.phase = 'DRAW';
  state.currentTurnPlayer = turn % 2 ? 0 : 1;
  for (const [i, uid] of state.playerIds.entries()) {
    Object.assign(state.players[uid], { isTurn: i === state.currentTurnPlayer, isFirst: i === 0, mulliganDone: true });
  }
  return state.players[state.playerIds[state.currentTurnPlayer]];
}

async function draw(state: GameState, player: PlayerState, source: 'DRAW_PHASE' | 'ATOMIC_DRAW', hard: boolean) {
  const count = source === 'DRAW_PHASE' ? 1 : 2;
  const remaining = [...player.deck];
  const oldHand = instances(player.hand);
  const logs = () => (state.aiDecisionLogs ?? []).filter(l => l.action === 'CHEAT_DRAW');
  const offset = logs().length;
  if (source === 'DRAW_PHASE') await service.executeDrawPhase(state, player);
  else await AtomicEffectExecutor.execute(state, player.uid, { type: 'DRAW', value: count });

  assert.equal(state.gameStatus, 1);
  assert.equal(player.hand.length, oldHand.length + count);
  assert.deepEqual(instances(player.hand.slice(0, oldHand.length)), oldHand);
  const choices = logs().slice(offset);
  assert.equal(choices.length, hard ? count : 0);
  const results = player.hand.slice(oldHand.length).map((card, i) => {
    const top = remaining.at(-1)!;
    const index = remaining.findIndex(c => c.gamecardId === card.gamecardId);
    assert.ok(index >= 0 && card.cardlocation === 'HAND');
    const depth = remaining.length - 1 - index;
    if (!hard) assert.equal(depth, 0, player.uid + ' did not draw from top');
    else {
      const { playerUid, details } = choices[i];
      assert.equal(playerUid, player.uid);
      assert.equal(details?.source, source);
      assert.equal(details?.drawIndex, i + 1);
      assert.equal(details?.drawCount, count);
      assert.equal(details?.ownDeck, remaining.length);
      const opponent = state.players[state.playerIds.find(uid => uid !== player.uid)!];
      assert.equal(details?.opponentHand, opponent.hand.length);
      assert.equal(details?.opponentDeck, opponent.deck.length);
    }
    remaining.splice(index, 1);
    return { top: top.id, drawn: card.id, depth, cheatDraw: !!choices[i] };
  });
  assert.deepEqual(instances(player.deck), instances(remaining));
  return results;
}

async function scenario(fixture: Fixture, mode: Mode, seed: number) {
  const { deck, profileId, preferred } = fixture;
  const hard = mode === 'hard';
  const { value, calls } = await seeded(seed, async next => {
    const state = mode === 'match'
      ? await service.createMatchGameState('P1', deck, 'P2', deck)
      : await service.createPracticeGameState(deck, 'P1', 'P1', undefined, mode,
        hard ? profileId : undefined, hard ? deck : undefined);
    assert.equal(state.phase, mode === 'match' ? 'RPS' : 'FIRST_PLAYER_CHOICE');
    const players = state.playerIds.map(uid => state.players[uid]);
    const all = instances(players.flatMap(p => [...p.hand, ...p.deck]));
    assert.ok(all.every(Boolean));
    assert.equal(new Set(all).size, 100);
    const openings = players.map((p, i) => checkOpening(p, permutation(deck, next), i === 1 && hard ? preferred : []));
    return { state, openings };
  });
  assert.equal(calls, 98);
  const { state, openings } = value;
  const first = setTurn(state, 1);
  const before = [instances(first.hand), instances(first.deck)];
  await service.executeDrawPhase(state, first);
  assert.deepEqual([instances(first.hand), instances(first.deck)], before);
  const draws = [];
  for (const turn of [2, 3]) {
    const current = setTurn(state, turn);
    const special = hard && turn === 2;
    const phase = await draw(state, current, 'DRAW_PHASE', special);
    const effect = await draw(state, current, 'ATOMIC_DRAW', special);
    draws.push({ phase, effect });
  }
  return { openings, draws };
}

async function batch(fixture: Fixture, mode: Mode) {
  const runs = [];
  for (let i = 1; i <= samples; i++) {
    const seed = Math.imul(i, 0x9e3779b9) >>> 0;
    try {
      const run = await scenario(fixture, mode, seed);
      assert.deepEqual(await scenario(fixture, mode, seed), run, 'Normalized replay changed');
      runs.push({ seed, ...run });
    } catch (error) {
      throw new Error([fixture.profileId, mode, 'seed=' + seed].join(' '), { cause: error });
    }
  }
  return [0, 1].map(side => {
    const hands = new Set(runs.map(run => run.openings[side].hand.join(',')));
    const hard = mode === 'hard' && side === 1;
    if (hard) assert.equal(hands.size, 1);
    else assert.ok(hands.size > 1);
    const summarize = (key: 'phase' | 'effect') => {
      const cards = runs.flatMap(run => run.draws[1 - side][key]);
      return {
        draws: cards.length, cheatDrawLogs: cards.filter(c => c.cheatDraw).length,
        nonTopInstance: cards.filter(c => c.depth > 0).length,
        differentBaseId: cards.filter(c => c.top !== c.drawn).length,
      };
    };
    return {
      side: side === 0 ? 'human1' : mode === 'match' ? 'human2' : mode + 'Bot',
      distinctOrderedHandsByBaseId: hands.size,
      phase: summarize('phase'), effect: summarize('effect'),
      example: { seed: runs[0].seed, hand: runs[0].openings[side].hand, ...runs[0].draws[1 - side] },
    };
  });
}

function validation(cards: Card[]) {
  const distinct = [...new Map(cards.map(c => [getCardAdjustmentGroupId(c), c])).values()];
  const normal = distinct.filter(c => !c.godMark);
  const marked = distinct.filter(c => c.godMark);
  const adjusted = cards.find(isAdjustedCard)!;
  const original = getCounterpartAdjustedCard(adjusted, cards)!;
  assert.ok(original && adjusted);
  const cases: [string, Card[], RegExp?][] = [
    ['49', normal.slice(0, 49), /50/],
    ['51', normal.slice(0, 51), /50/],
    ['fourCopies', [...normal.slice(0, 47), ...Array(3).fill(normal[0])]],
    ['fiveCopies', [...normal.slice(0, 46), ...Array(4).fill(normal[0])], /4/],
    ['tenMarks', [...normal.slice(0, 40), ...marked.slice(0, 10)]],
    ['elevenMarks', [...normal.slice(0, 39), ...marked.slice(0, 11)], /10/],
    ['mixedVersions', [adjusted, original, ...normal.slice(0, 48)], /调整前/],
  ];
  return Object.fromEntries(cases.map(([name, deck, error]) => {
    const result = service.validateDeck(deck);
    assert.equal(result.valid, !error, name);
    if (error) assert.match(result.error ?? '', error);
    return [name, result.valid ? 'accepted' : 'rejected'];
  }));
}

async function specialCases(cards: Card[]) {
  const replacement = SERVER_CARD_LIBRARY['101130203'];
  const base = cards.filter(c => c.id !== replacement.id && !c.godMark && !isAdjustedCard(c));
  const deck = [replacement, ...[...new Map(base.map(c => [c.id, c])).values()].slice(0, 49)];
  assert.ok(service.validateDeck(deck).valid);
  const fresh = async () => (await seeded(7, () => service.createMatchGameState('P1', deck, 'P2', deck))).value;
  const state = await fresh();
  state.phase = 'MULLIGAN';
  const p = state.players.P1;
  const original = instances([...p.hand, ...p.deck]).sort();
  const returned = p.hand.slice(0, 2);
  const kept = p.hand.slice(2);
  const { calls } = await seeded(1234, async next => {
    const drawn = p.deck.slice(0, returned.length);
    const order = permutation([...p.deck.slice(returned.length), ...returned], next);
    await service.performMulligan(state, instances(returned), p.uid);
    assert.deepEqual(instances(p.hand), instances([...kept, ...drawn]));
    assert.deepEqual(instances(p.deck), instances(order));
  });
  assert.equal(calls, 45);
  const shuffle = await seeded(1234, async next => {
    const order = permutation(p.deck, next);
    await AtomicEffectExecutor.execute(state, p.uid, { type: 'SHUFFLE_DECK' });
    assert.deepEqual(instances(p.deck), instances(order));
  });
  assert.equal(shuffle.calls, 45);
  assert.deepEqual(instances([...p.hand, ...p.deck]).sort(), original);

  setTurn(state, 3);
  const before = instances(p.deck);
  p.skipDrawPhase = true;
  await service.executeDrawPhase(state, p);
  assert.equal(p.skipDrawPhase, false);
  assert.deepEqual(instances(p.deck), before);
  assert.equal(p.hand.length, 4);
  setTurn(state, 5);
  await draw(state, p, 'DRAW_PHASE', false);

  for (const source of ['phase', 'effect']) {
    const game = await fresh();
    const current = setTurn(game, 3);
    const last = current.deck.at(-1)!;
    current.grave = current.deck.splice(0, current.deck.length - 1);
    current.grave.forEach(c => { c.cardlocation = 'GRAVE'; });
    if (source === 'phase') {
      await draw(game, current, 'DRAW_PHASE', false);
      setTurn(game, 5);
      await service.executeDrawPhase(game, current);
    } else {
      await AtomicEffectExecutor.execute(game, current.uid, { type: 'DRAW', value: 2 });
    }
    assert.equal(current.hand.length, 5);
    assert.equal(current.hand.at(-1)!.gamecardId, last.gamecardId);
    assert.equal(current.deck.length, 0);
    assert.equal(game.gameStatus, 2);
    assert.equal(game.winnerId, 'P2');
    assert.equal(game.winReason, source === 'phase' ? 'DECK_OUT_DRAW' : 'DECK_OUT_DRAW_EFFECT');
  }

  for (const choice of ['YES', 'NO']) {
    const game = await fresh();
    const current = setTurn(game, 3);
    const all = [...current.hand, ...current.deck];
    const unit = all.find(c => c.id === replacement.id)!;
    const rest = all.filter(c => c !== unit);
    current.unitZone[0] = { ...unit, cardlocation: 'UNIT', displayState: 'FRONT_UPRIGHT' };
    current.grave = rest.splice(0, 2).map(c => ({ ...c, cardlocation: 'GRAVE' }));
    current.hand = rest.splice(0, 4).map(c => ({ ...c, cardlocation: 'HAND' }));
    current.deck = rest.map(c => ({ ...c, cardlocation: 'DECK' }));
    const grave = instances(current.grave);
    const graveRefs = current.grave.map(c => c.uniqueId);
    const hand = instances(current.hand);
    const order = instances(current.deck);
    await service.executeDrawPhase(game, current);
    assert.equal(game.pendingQuery?.callbackKey, 'DRAW_REPLACEMENT_CHOICE');
    await service.handleQueryChoice(game, current.uid, game.pendingQuery!.id, [choice]);
    if (choice === 'YES') {
      assert.equal(game.pendingQuery?.callbackKey, 'DRAW_REPLACEMENT_SELECT');
      await service.handleQueryChoice(game, current.uid, game.pendingQuery!.id, grave);
      assert.equal(current.grave.length, 0);
      // GRAVE -> DECK creates new instances. Compare catalog references and check new IDs.
      const bottom = current.deck.slice(0, 2);
      assert.deepEqual(bottom.map(c => c.uniqueId).sort(), graveRefs.sort());
      assert.ok(bottom.every(c => c.cardlocation === 'DECK' && !grave.includes(c.gamecardId)));
      assert.equal(new Set(instances([...current.deck, ...current.hand, unit])).size, 50);
      assert.deepEqual(instances(current.deck.slice(2)), order);
      assert.deepEqual(instances(current.hand), hand);
    } else {
      assert.deepEqual(instances(current.grave), grave);
      assert.deepEqual(instances(current.hand), [...hand, order.pop()!]);
      assert.deepEqual(instances(current.deck), order);
    }
    assert.ok(!game.pendingQuery);
  }
  return ['performMulligan(2)', 'SHUFFLE_DECK', 'skipDrawPhase once', 'DECK_OUT_DRAW',
    'DECK_OUT_DRAW_EFFECT', 'BT03-W04 YES', 'BT03-W04 NO'];
}

async function main() {
  await initServerCardLibrary();
  const refs = [...new Set(Object.values(SERVER_CARD_LIBRARY).map(c => c.uniqueId).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const cards = refs.map(ref => SERVER_CARD_LIBRARY[ref]);
  const deckValidation = validation(cards);
  const special = await specialCases(cards);
  const profiles = [];
  for (const profile of AI_DECK_PROFILES) {
    const deck = decodeDeckShareCode(profile.shareCode!, refs).map((ref, inputSlot) => {
      assert.ok(SERVER_CARD_LIBRARY[ref], 'Unknown profile card ' + ref);
      return { ...SERVER_CARD_LIBRARY[ref], inputSlot };
    });
    assert.ok(service.validateDeck(deck).valid, profile.id);
    const preferred = getHardAiOpeningCardIds(profile.id)!;
    const scenarios = [];
    for (const mode of modes) {
      scenarios.push({ mode, players: await batch({ deck, profileId: profile.id, preferred }, mode) });
      console.log('PASS', profile.id, mode, samples, 'paired deals');
    }
    profiles.push({ profileId: profile.id, configuredOpeningAndTop: preferred, scenarios });
  }
  assert.ok(profiles.length > 0);
  return {
    status: 'pass',
    scope: 'Local service APIs and atomic effects, no HTTP, sockets or AI turns. Same profile deck on each side. Counts exclude replays.',
    rng: 'xorshift32(13,17,5), seed = (i * 0x9e3779b9) >>> 0 for i=1..' + samples + '. Only Math.random at deal/shuffle is overridden.',
    samplesPerModeProfile: samples,
    pairedRuns: profiles.length * modes.length * samples,
    replay: 'Compare input slots for hands/decks and draw depths with new UUIDs. 100 unique gamecardIds checked per game.',
    drawSetup: 'P1 skips turn 1. P2 turn 2 and P1 turn 3 each draw one normally then two by effect. Empty battlefield. depth 0 = deck tail.',
    limits: 'Hard AI policy is measured separately. Matching the baseline does not establish fairness, entropy or production probabilities. Mulligan uses the shared web rule without the reveal animation.',
    deckValidation, specialCases: special, profiles,
  };
}

const output = 'build/p0-randomness/report.json';
await mkdir('build/p0-randomness', { recursive: true });
try {
  const report = await main();
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log('PASS', report.pairedRuns, 'paired runs + special cases:', output);
} catch (error) {
  await writeFile(output, JSON.stringify({ status: 'fail', error: String(error) }, null, 2) + '\n');
  throw error;
}
