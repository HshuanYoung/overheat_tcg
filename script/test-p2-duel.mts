// node --import tsx script/test-p2-duel.mts [overheat_duel executable] [--full]
// Pair first(seed) with second(seed XOR salt). The same decision policy now
// exposes both players' actual actions without exposing either hidden hand in-game.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ServerGameService as web } from '../server/ServerGameService';
import { canUnitAttack } from '../server/ai/hardStrategy';
import type { Card, GameState } from '../src/types/game';
const plain = process.argv.includes('--plain');
const { starterDeck } = plain ? await import('./p3-plain.mts') : await import('./p2-starter-deck.mts');

type Face = {
  id: number; ref: string; name: string; color: string; type: string; cost: number;
  power: number; damage: number; feijing: boolean; owner: number; fresh: boolean; exhausted: boolean;
};
type Side = {
  hand_count: number; deck_count: number; grave_count: number; back_count: number; goddess: boolean;
  hand: Face[]; units: Face[]; grave: Face[]; front: Face[];
};
type View = {
  revision: number; turn: number; active: number; step: string; done: boolean; winner: number;
  players: Side[]; options: Face[]; buttons: { id: number }[]; chain: Face[]; pending: Face | null;
  attackers: number[]; defender: number; suggested: number[]; error: string;
};

const executable = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const binary = resolve(executable ?? 'build/p1-native/overheat_duel' + (process.platform === 'win32' ? '.exe' : ''));
const salt = 0x85ebca6b;
const stats = { games: 0, decisions: 0, plays: [0, 0], crystals: 0, taps: 0, erosion: 0,
  attacks: 0, alliances: 0, defended: 0, direct: 0, stories: 0, casualties: 0, discards: 0 };
const sort = (values: number[]) => [...values].sort((a, b) => a - b);
// The Web refreshes gamecardId on a move back to hand. Keep a separate, physical slot.
const slot = (card: Card) => (card as Card & { inputSlot: number }).inputSlot;
const live = (cards: (Card | null)[]) => cards.filter((c): c is Card => !!c);
const locate = (cards: (Card | null)[], id: number) => {
  const card = live(cards).find(c => slot(c) === id);
  assert.ok(card, 'Slot ' + id + ' missing');
  return card.gamecardId;
};
const flip = (id: number) => id > 0 && id <= 100 ? (id - 1 + 50) % 100 + 1 : id;

function trace(seed: number, second: boolean) {
  const stdout = execFileSync(binary, [plain ? '--trace-plain' : '--trace', String(seed), second ? 'second' : 'first'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  return stdout.trim().split(/\r?\n/).map((line, i) => {
    const view: View = JSON.parse(line);
    assert.equal(view.revision, i + 1);
    assert.equal(view.error, '');
    assert.deepEqual(view.players[1].hand, []);
    if (second) {
      view.players.reverse();
      view.active = 1 - view.active;
      if (view.done) view.winner = 1 - view.winner;
      view.suggested = view.suggested.map(flip);
      view.attackers = view.attackers.map(flip);
      view.defender = flip(view.defender);
    }
    for (const c of [...view.players.flatMap(p => [...p.hand, ...p.units, ...p.grave, ...p.front]),
      ...view.options, ...view.chain, ...(view.pending ? [view.pending] : [])]) {
      assert.ok(c.id >= 1 && c.id <= 100);
      assert.equal(c.owner, Number(c.id > 50));
      if (second) c.id = flip(c.id);
      const source = starterDeck[(c.id - 1) % 50];
      assert.deepEqual([c.ref, c.name, c.color, c.type, c.cost, c.power, c.damage, c.feijing],
        [source.id, source.fullName, source.color, source.type, source.acValue, source.power ?? 0, source.damage ?? 0, source.feijingMark]);
    }
    return view;
  });
}

function rng(seed: number) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
}

async function replay(seed: number) {
  const base = seed || 0x9e3779b9;
  const opposite = (base ^ salt) >>> 0;
  assert.ok(opposite, 'A mirrored replay needs invertible starting seeds');
  const traces = [trace(seed, false), trace(opposite, true)];
  const streams = [rng(base), rng(opposite)];
  const input = (offset: number) => starterDeck.map((c, i) => ({ ...c, inputSlot: i + 1 + offset }));
  const original = Math.random;
  let calls = 0;
  let state: GameState;
  try {
    Math.random = () => streams[Number(calls++ >= 49)]();
    state = await web.createMatchGameState('A', input(0), 'B', input(50));
    assert.equal(calls, 98);
  } finally { Math.random = original; }

  const players = state.playerIds.map(uid => state.players[uid]);
  function decision(actor: number, step: string, legal?: Card[], pending?: number) {
    const v = traces[actor].shift();
    assert.ok(v, 'Trace ended before ' + step);
    stats.decisions++;
    const where = 'seed=' + seed + ' turn=' + state.turnCount + ' actor=' + actor + ' step=' + step + ' rev=' + v.revision;
    assert.equal(v.step, step, where);
    assert.equal(v.turn, state.turnCount, where);
    assert.equal(v.done, step === 'done', where);
    if (step !== 'order') assert.equal(v.active, state.currentTurnPlayer, where);
    if (pending) assert.equal(v.pending?.id, pending, where);
    if (legal) assert.deepEqual(sort(v.options.map(c => c.id)), sort(legal.map(slot)), where + ' options');
    if (step === 'main') assert.equal(v.buttons.some(b => b.id === 1003), state.turnCount > 1, where);
    if (step === 'done') assert.equal(v.winner, state.playerIds.indexOf(state.winnerId!), where);
    if (['defense', 'counter', 'target'].includes(step)) {
      const units = players.flatMap(p => live(p.unitZone));
      const onField = (id: string) => slot(units.find(c => c.gamecardId === id)!);
      assert.deepEqual(v.attackers, state.battleState!.attackers.map(onField), where + ' attackers');
      const defender = state.battleState!.defender;
      assert.equal(v.defender, defender ? onField(defender) : 0, where + ' defender');
    }
    assert.deepEqual(v.chain.map(c => c.id), state.counterStack.flatMap(item => item.card ? [slot(item.card)] : []), where + ' stack');
    for (const [side, actual] of v.players.entries()) {
      const p = players[side];
      assert.deepEqual([actual.deck_count, actual.hand_count, actual.grave_count, actual.back_count, actual.goddess],
        [p.deck.length, p.hand.length, p.grave.length, live(p.erosionBack).length, !!p.isGoddessMode], where + ' counts ' + side);
      const hand = actor === side && step !== 'order' ? p.hand.map(slot) : [];
      assert.deepEqual(actual.hand.map(c => c.id), hand, where + ' hand ' + side);
      assert.deepEqual(actual.front.map(c => c.id), live(p.erosionFront).map(slot), where + ' erosion ' + side);
      assert.deepEqual(actual.grave.map(c => c.id), p.grave.map(slot), where + ' grave ' + side);
      // Native units are packed, Web slots may have holes.
      assert.deepEqual(sort(actual.units.map(c => c.id)), sort(live(p.unitZone).map(slot)), where + ' units ' + side);
      for (const unit of actual.units) {
        const expected = live(p.unitZone).find(c => slot(c) === unit.id)!;
        assert.equal(unit.exhausted, !!expected.isExhausted, where + ' exhausted');
        assert.equal(unit.fresh, expected.playedTurn === state.turnCount, where + ' fresh');
      }
    }
    return v.suggested;
  }

  assert.deepEqual(decision(0, 'order'), [1001]);
  assert.deepEqual(decision(1, 'order'), [1002]);
  const swaps = players.map((p, side) => decision(side, 'mulligan', p.hand));
  for (const [side, p] of players.entries()) {
    assert.deepEqual(swaps[side], p.hand.filter(c => c.type === 'STORY' || c.acValue >= 5).map(slot));
    try {
      Math.random = streams[side];
      web.applyMulligan(p, swaps[side].map(id => locate(p.hand, id)));
    } finally { Math.random = original; }
    p.confrontationStrategy = 'ON';
    p.isTurn = p.isFirst = !side;
  }
  Object.assign(state, { phase: 'START', turnCount: 1, skipResolutionDelay: true });
  await web.executeStartPhase(state, players[0]);
  const pass = async () => {
    assert.equal(state.phase, 'COUNTERING');
    await web.passConfrontation(state, state.priorityPlayerId!);
  };

  async function play(side: number, id: number) {
    const p = players[side];
    const card = p.hand.find(c => slot(c) === id)!;
    const crystals = p.hand.filter(c => c !== card && c.color === card.color && c.feijingMark);
    const [crystal] = crystals.length ? decision(side, 'payment', crystals, id) : [];
    const taps = card.acValue > (crystal ? 3 : 0)
      ? decision(side, 'payment', live(p.unitZone).filter(c => !c.isExhausted), id) : [];
    await web.playCard(state, p.uid, card.gamecardId, {
      feijingCardId: crystal ? locate(p.hand, crystal) : undefined,
      exhaustUnitIds: taps.map(t => locate(p.unitZone, t)),
    });
    await pass();
    stats.plays[side]++;
    stats.crystals += Number(!!crystal);
    stats.taps += taps.length;
  }

  async function battle(side: number, selection: number[]) {
    const a = players[side], b = players[1 - side];
    const attackers = live(a.unitZone).filter(c => selection.includes(slot(c)));
    await web.declareAttack(state, a.uid, selection.map(id => locate(a.unitZone, id)), selection.length === 2);
    await pass();
    stats.attacks++;
    if (selection.length === 2) stats.alliances++;
    const defenders = live(b.unitZone).filter(c => web.canUnitDefendInCurrentBattle(state, c));
    const [defender] = defenders.length ? decision(1 - side, 'defense', defenders) : [];
    await web.declareDefense(state, b.uid, defender ? locate(b.unitZone, defender) : undefined);
    if (defender) stats.defended++;
    let actor = side;
    for (;;) {
      const p = players[actor];
      // Web's absent defender ID can match an empty unit slot. Require an actual
      // participant per Escape's printed condition before asking the Web service.
      const stories = actor === side || defender
        ? p.hand.filter(c => c.type === 'STORY' && web.canPlayCard(state, p, c).canPlay) : [];
      const [reply] = stories.length ? decision(actor, 'counter', stories) : [1007];
      if (reply !== 1007) {
        await web.playCard(state, p.uid, locate(p.hand, reply), {});
        stats.stories++;
      } else if (state.phase === 'BATTLE_FREE') {
        await web.advancePhase(state, 'PROPOSE_DAMAGE_CALCULATION', a.uid);
      } else {
        if (!defender && state.counterStack[0]?.type === 'PHASE_END' && state.counterStack.length === 1) stats.direct++;
        await pass();
        break;
      }
      actor = 1 - actor;
    }
    if (state.pendingQuery) {
      assert.equal(state.pendingQuery.callbackKey, 'ALLIANCE_DESTRUCTION_RESOLVE');
      assert.equal(state.pendingQuery.playerUid, b.uid);
      const [target] = decision(1 - side, 'target', attackers);
      await web.handleQueryChoice(state, b.uid, state.pendingQuery.id, [locate(a.unitZone, target)]);
      stats.casualties++;
    }
  }

  while (state.gameStatus !== 2) {
    const side = state.currentTurnPlayer;
    const p = players[side];
    switch (state.phase) {
      case 'EROSION': {
        const [chosen] = decision(side, 'erosion', live(p.erosionFront));
        await web.handleErosionChoice(state, p.uid, chosen ? 'C' : 'A', chosen ? locate(p.erosionFront, chosen) : undefined);
        stats.erosion++;
        break;
      }
      case 'MAIN': {
        const legal = p.hand.filter(c => c.type === 'UNIT' && web.canPlayCard(state, p, c).canPlay);
        const [id] = decision(side, 'main', legal);
        if (id === 1003) await web.advancePhase(state, 'DECLARE_BATTLE', p.uid);
        else if (id === 1005) { await web.advancePhase(state, 'DECLARE_END', p.uid); await pass(); }
        else await play(side, id);
        break;
      }
      case 'BATTLE_DECLARATION': {
        const picks = decision(side, 'attack', live(p.unitZone).filter(c => canUnitAttack(state, c)));
        if (picks[0] === 1005) { await web.advancePhase(state, 'DECLARE_END', p.uid); await pass(); }
        else if (picks[0] === 1004) await web.advancePhase(state, 'RETURN_MAIN', p.uid);
        else await battle(side, picks);
        break;
      }
      case 'DISCARD':
        for (const id of decision(side, 'discard', p.hand)) {
          await web.discardCard(state, p.uid, locate(p.hand, id));
          stats.discards++;
        }
        break;
      default: assert.fail('Unexpected Web phase ' + state.phase);
    }
  }
  for (const side of [0, 1]) {
    decision(side, 'done');
    assert.equal(traces[side].length, 0);
  }
  stats.games++;
}

const seeds = [0, 1, 42, 2026, 0x7fffffff, 0xffffffff];
if (process.argv.includes('--full')) seeds.push(...Array.from({ length: 100 }, (_, i) => i + 1000));
for (const seed of seeds) await replay(seed);
assert.ok(stats.plays.every(n => n > 0) && stats.crystals && stats.taps && stats.defended &&
  stats.direct && stats.alliances && stats.stories && stats.casualties);
console.log('PASS paired native traces replayed through the Web rules', stats);
