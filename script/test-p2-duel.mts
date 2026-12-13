// node --import tsx script/test-p2-duel.mts [overheat_duel executable] [--full] [--plain | --resonance | --support]
// Pair first(seed) with second(seed XOR salt). The same decision policy now
// exposes both players' actual actions without exposing either hidden hand in-game.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ServerGameService as web } from '../server/ServerGameService';
import { canUnitAttack } from '../server/ai/hardStrategy';
import type { Card, GameState } from '../src/types/game';
const plain = process.argv.includes('--plain');
const resonance = process.argv.includes('--resonance');
const support = process.argv.includes('--support');
const hasAbilities = resonance || support;
assert.ok([plain, resonance, support].filter(Boolean).length <= 1, 'Select only one fixture');
const { starterDeck } = support ? await import('./p3-support.mts')
  : resonance ? await import('./p3-resonance.mts')
  : plain ? await import('./p3-plain.mts') : await import('./p2-starter-deck.mts');

type Face = {
  id: number; ref: string; name: string; color: string; type: string; cost: number;
  power: number; damage: number; feijing: boolean; owner: number; fresh: boolean; exhausted: boolean;
  rush?: boolean; usable?: boolean; exiled_by?: number; colors?: string[]; blocked?: boolean;
};
type Side = {
  hand_count: number; deck_count: number; grave_count: number; back_count: number; goddess: boolean;
  hand: Face[]; units: Face[]; grave: Face[]; front: Face[]; exile?: Face[];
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
const abilities: Record<string, number> = support
  ? { '101000280': 0, '102000278': 0, '105000324': 0, '104020121': 0 }
  : { '103090422': 0, '103090327': 0, '103000081': 0, '102000092': 0 };
const reactions = { PLAY: 0, EFFECT: 0, ATTACK: 0, PHASE_END: 0 };
const supportStats = { battleWindows: 0, guardBuffs: 0, mandatoryOrders: 0, maidLocks: 0, spikerMilled: 0 };
const echo = { accepted: 0, declined: 0 };
const mammoth = { phaseEventsAdded: 0, battlesWithPowerChange: 0, simultaneousTriggers: 0 };
const sort = (values: number[]) => [...values].sort((a, b) => a - b);
// The Web refreshes gamecardId on a move back to hand. Keep a separate, physical slot.
const slot = (card: Card) => (card as Card & { inputSlot: number }).inputSlot;
const blocked = (card: Card, turn: number) =>
  (card as Card & { data?: { cannotDefendTurn?: number } }).data?.cannotDefendTurn === turn;
const live = (cards: (Card | null)[]) => cards.filter((c): c is Card => !!c);
const locate = (cards: (Card | null)[], id: number) => {
  const card = live(cards).find(c => slot(c) === id);
  assert.ok(card, 'Slot ' + id + ' missing');
  return card.gamecardId;
};
const flip = (id: number) => id > 0 && id <= 100 ? (id - 1 + 50) % 100 + 1 : id;
const faces = (v: View) => [...v.players.flatMap(p => [...p.hand, ...p.units, ...p.grave, ...p.front, ...(p.exile ?? [])]),
  ...v.options, ...v.chain, ...(v.pending ? [v.pending] : [])];

function trace(seed: number, second: boolean) {
  const mode = support ? '--trace-support' : resonance ? '--trace-resonance' : plain ? '--trace-plain' : '--trace';
  const stdout = execFileSync(binary, [mode, String(seed), second ? 'second' : 'first'],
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
    for (const c of faces(view)) {
      assert.ok(c.id >= 1 && c.id <= 100);
      assert.equal(c.owner, Number(c.id > 50));
      if (second) {
        c.id = flip(c.id);
        if (c.exiled_by) c.exiled_by = flip(c.exiled_by);
      }
      const source = starterDeck[(c.id - 1) % 50];
      if (hasAbilities) assert.equal(c.rush, !!source.isrush, source.id + ' rush');
      if (!hasAbilities) assert.equal(c.power, source.power ?? 0);
      if (!support) assert.equal(c.damage, source.damage ?? 0);
      assert.deepEqual([c.ref, c.name, c.color, c.type, c.cost, c.feijing],
        [source.id, source.fullName, source.color, source.type, source.acValue, source.feijingMark]);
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
  // The Web practice/sandbox constructors use this fallback. Charity's master
  // card omits basePower; a raw createMatchGameState would lose it at turn end.
  const input = (offset: number) => starterDeck.map((c, i) => ({
    ...c, inputSlot: i + 1 + offset,
    ...(resonance && c.id === '104000175' ? { basePower: c.basePower ?? c.power } : {}),
  }));
  const original = Math.random;
  let calls = 0;
  let state: GameState;
  try {
    Math.random = () => streams[Number(calls++ >= 49)]();
    state = await web.createMatchGameState('A', input(0), 'B', input(50));
    assert.equal(calls, 98);
  } finally { Math.random = original; }

  const players = state.playerIds.map(uid => state.players[uid]);
  const exiledBy = new Map<number, number>();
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
    if (step === 'echo') assert.deepEqual(sort(v.buttons.map(b => b.id)), [1007, 1008], where + ' echo choices');
    if (step === 'done') assert.equal(v.winner, state.playerIds.indexOf(state.winnerId!), where);
    if (hasAbilities) {
      const units = players.flatMap(p => live(p.unitZone));
      for (const c of faces(v)) {
        const expected = units.find(unit => slot(unit) === c.id) ?? starterDeck[(c.id - 1) % 50];
        assert.equal(c.power, expected.power ?? 0, where + ' power ' + c.id);
        if (support) {
          assert.equal(c.damage, expected.damage ?? 0, where + ' damage ' + c.id);
          assert.deepEqual(c.colors, [expected.color, ...(expected.temporaryExtraColors ?? [])], where + ' colors ' + c.id);
        }
      }
    }
    if (['defense', 'counter', 'target'].includes(step) || (step === 'reaction' && state.battleState)) {
      const units = players.flatMap(p => live(p.unitZone));
      const onField = (id: string) => slot(units.find(c => c.gamecardId === id)!);
      assert.deepEqual(v.attackers, state.battleState!.attackers.map(onField), where + ' attackers');
      const defender = state.battleState!.defender;
      assert.equal(v.defender, defender ? onField(defender) : 0, where + ' defender');
    }
    // A Web EFFECT keeps a reference to the unit on the field. Only actual
    // cards in play (including stories) move to the native chain.
    const chain = state.counterStack.flatMap(item => item.card && !(support && item.type === 'EFFECT') ? [slot(item.card)] : []);
    assert.deepEqual(v.chain.map(c => c.id), chain, where + ' stack');
    for (const [side, actual] of v.players.entries()) {
      const p = players[side];
      assert.deepEqual([actual.deck_count, actual.hand_count, actual.grave_count, actual.back_count, actual.goddess],
        [p.deck.length, p.hand.length, p.grave.length, live(p.erosionBack).length, !!p.isGoddessMode], where + ' counts ' + side);
      const hand = actor === side && step !== 'order' ? p.hand.map(slot) : [];
      assert.deepEqual(actual.hand.map(c => c.id), hand, where + ' hand ' + side);
      assert.deepEqual(actual.front.map(c => c.id), live(p.erosionFront).map(slot), where + ' erosion ' + side);
      assert.deepEqual(actual.grave.map(c => c.id), p.grave.map(slot), where + ' grave ' + side);
      if (hasAbilities) {
        assert.deepEqual(actual.exile?.map(c => [c.id, c.exiled_by]), p.exile.map(c => [slot(c), exiledBy.get(slot(c))]),
          where + ' exile and source ' + side);
      }
      // Native units are packed, Web slots may have holes.
      assert.deepEqual(sort(actual.units.map(c => c.id)), sort(live(p.unitZone).map(slot)), where + ' units ' + side);
      for (const unit of actual.units) {
        const expected = live(p.unitZone).find(c => slot(c) === unit.id)!;
        assert.equal(unit.exhausted, !!expected.isExhausted, where + ' exhausted');
        assert.equal(unit.fresh, expected.playedTurn === state.turnCount, where + ' fresh');
        if (support) {
          const canUse = actor === side && ['main', 'reaction', 'counter'].includes(step) && legal!.includes(expected);
          assert.equal(unit.usable, canUse, where + ' usable ' + unit.id);
          assert.equal(unit.blocked, blocked(expected, state.turnCount), where + ' defense lock ' + unit.id);
        } else if (resonance && step === 'main' && side === actor)
          assert.equal(unit.usable, legal!.includes(expected), where + ' usable ' + unit.id);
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
  const pass = async (battleWindow = false) => {
    assert.equal(state.phase, 'COUNTERING');
    if (support && !battleWindow) {
      const actor = state.playerIds.indexOf(state.priorityPlayerId!);
      assert.ok(actor >= 0);
      const sources = await readyEffects(actor);
      if (sources.length) {
        const kind = state.counterStack[0].type as keyof typeof reactions;
        assert.ok(kind in reactions);
        // The trace policy reserves unit activations for its own main phase.
        // The opponent's full list of legal reactions is still compared.
        assert.deepEqual(decision(actor, 'reaction', sources), [1007]);
        reactions[kind]++;
      }
    }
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
    const before = players[1 - side].deck.length;
    await pass();
    if (support && card.id === '102000277') supportStats.spikerMilled += before - players[1 - side].deck.length;
    stats.plays[side]++;
    stats.crystals += Number(!!crystal);
    stats.taps += taps.length;
  }

  async function readyEffects(side: number) {
    const p = players[side], sources: Card[] = [];
    for (const c of live(p.unitZone)) {
      const effect = c.effects[0];
      if (effect?.type !== 'ACTIVATE') continue;
      assert.ok(c.id in abilities, 'Unrecognized activated effect ' + c.id);
      if (!web.checkEffectLimitsAndReqs(state, p.uid, c, effect, 'UNIT').valid) continue;
      // Hawk and Prophet only count colors. Support costs create real discard
      // prompts and must run exactly once, after choosing a source.
      if (effect.cost && resonance) {
        assert.ok(c.id === '103000081' || c.id === '102000092');
        if (!await effect.cost(state, p, c)) continue;
      }
      sources.push(c);
    }
    return sources;
  }

  async function activate(side: number, source: Card) {
    const p = players[side];
    const discardCost = support && !!source.effects[0].cost;
    const targets = discardCost ? p.hand : source.effects[0].targetSpec ? p.grave : [];
    const choice = decision(side, 'effect', targets, slot(source));
    await web.activateEffect(state, p.uid, source.gamecardId, 0);
    if (targets.length) {
      const q = state.pendingQuery!;
      if (discardCost) {
        assert.equal(q.callbackKey, 'ACTIVATE_COST_RESOLVE');
        assert.equal(q.context?.costType, 'DISCARD_HAND_COST');
        assert.equal(q.context?.sourceCardId, source.gamecardId);
        assert.equal(q.context?.discardCostAmount, 1);
      } else {
        assert.equal(q.callbackKey, 'DECLARE_EFFECT_TARGETS');
        assert.equal(q.context?.step, 'RESONANCE');
      }
      assert.deepEqual(q.options.map(o => o.id), targets.map(c => c.gamecardId));
      assert.equal(choice.length, 1);
      await web.handleQueryChoice(state, p.uid, q.id, [locate(targets, choice[0])]);
      if (discardCost) assert.equal(slot(p.grave.at(-1)!), choice[0], 'Discard before response');
    } else assert.deepEqual(choice, []);
    await pass();
    abilities[source.id]++;
    if (support) {
      assert.ok(!state.pendingQuery);
      return;
    }
    if (choice.length) {
      const exiled = p.exile.find(c => slot(c) === choice[0]) as (Card & { data?: { resonanceSourceCardId?: string } }) | undefined;
      assert.equal(exiled?.data?.resonanceSourceCardId, source.gamecardId, 'Web exile source');
      exiledBy.set(choice[0], slot(source));
    }
    const trigger = state.pendingQuery;
    if (!trigger) return;
    assert.equal(source.id, '103090327');
    assert.equal(trigger.callbackKey, 'TRIGGER_CHOICE');
    assert.equal(trigger.playerUid, p.uid);
    const [reply] = decision(side, 'echo', [], slot(source));
    assert.ok(reply === 1007 || reply === 1008);
    await web.handleQueryChoice(state, p.uid, trigger.id, [reply === 1008 ? 'YES' : 'NO']);
    if (reply === 1008) {
      const q = state.pendingQuery!;
      assert.equal(q.callbackKey, 'EFFECT_RESOLVE');
      assert.equal(q.context?.step, 'DISCARD');
      assert.deepEqual(q.options.map(o => o.id), p.hand.map(c => c.gamecardId));
      const [discard] = decision(side, 'echo-discard', p.hand, slot(source));
      await web.handleQueryChoice(state, p.uid, q.id, [locate(p.hand, discard)]);
      echo.accepted++;
    } else echo.declined++;
    assert.ok(!state.pendingQuery);
  }

  async function battle(side: number, selection: number[]) {
    const a = players[side], b = players[1 - side];
    const attackers = live(a.unitZone).filter(c => selection.includes(slot(c)));
    const lead = attackers.find(c => slot(c) === selection[0])!;
    const before = lead.power!;
    await web.declareAttack(state, a.uid, selection.map(id => locate(a.unitZone, id)), selection.length === 2);
    await pass();
    if (support) {
      // Each Guard contributes independently to the lead unit. Maid only marks
      // defenders. These mandatory effects commute, so take the first each time.
      while (state.pendingQuery) {
        const q = state.pendingQuery;
        assert.equal(q.callbackKey, 'TRIGGER_ORDER_CHOICE');
        assert.equal(q.playerUid, a.uid);
        assert.equal(q.context?.mandatory, true);
        assert.ok(q.options.length >= 2 && q.options.every(o => ['102050086', '102000483'].includes(o.card!.id)));
        await web.handleQueryChoice(state, a.uid, q.id, [q.options[0].id]);
        supportStats.mandatoryOrders++;
      }
      if (lead.power! > before) supportStats.guardBuffs++;
      if (lead.id === '102000483' && selection.length === 1 && live(b.unitZone).some(c => blocked(c, state.turnCount)))
        supportStats.maidLocks++;
    }
    stats.attacks++;
    if (selection.length === 2) stats.alliances++;
    if (resonance && state.gameStatus === 2) return; // Pursuit can end the game before defense.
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
      const units = support ? await readyEffects(actor) : [];
      if (units.length) supportStats.battleWindows++;
      const legal = [...stories, ...units];
      const [reply] = legal.length ? decision(actor, 'counter', legal) : [1007];
      if (reply !== 1007) {
        assert.ok(stories.some(c => slot(c) === reply), 'Battle policy plays Escape or passes');
        await web.playCard(state, p.uid, locate(p.hand, reply), {});
        stats.stories++;
      } else if (state.phase === 'BATTLE_FREE') {
        await web.advancePhase(state, 'PROPOSE_DAMAGE_CALCULATION', a.uid);
      } else {
        if (!defender && state.counterStack[0]?.type === 'PHASE_END' && state.counterStack.length === 1) stats.direct++;
        await pass(true);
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
        const sources = hasAbilities ? await readyEffects(side) : [];
        legal.push(...sources);
        const [id] = decision(side, 'main', legal);
        const activeUnit = sources.find(c => slot(c) === id);
        if (id === 1003) await web.advancePhase(state, 'DECLARE_BATTLE', p.uid);
        else if (id === 1005) { await web.advancePhase(state, 'DECLARE_END', p.uid); await pass(); }
        else if (activeUnit) await activate(side, activeUnit);
        else await play(side, id);
        break;
      }
      case 'BATTLE_DECLARATION': {
        if (support) {
          const sources = await readyEffects(side);
          assert.equal(traces[side][0].buttons.some(b => b.id === 1009), sources.length > 0, 'Attack ability menu');
        }
        // The hard bot skips zero damage, but the Web allows such units to attack.
        const picks = decision(side, 'attack', live(p.unitZone).filter(c => hasAbilities
          ? web.canExhaustForDeclaration(c, state) && c.canAttack !== false && (c.isrush || c.playedTurn !== state.turnCount)
          : canUnitAttack(state, c)));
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
// The six common seeds never play Escape with this preset. Include its first
// occurrence in the extended suite in the short test too.
else if (support) seeds.push(1000);
// Only in this test process: Web enters DAMAGE_CALCULATION without notifying
// 103000493. Replay the missing event once, leaving all changes to the real script.
const originalDamage = web.resolveDamage;
if (resonance) {
  const seen = new WeakSet();
  web.resolveDamage = async state => {
    const battle = state.battleState!;
    const ids = [...battle.attackers, battle.defender];
    const units = Object.values(state.players).flatMap(p => live(p.unitZone))
      .filter(c => c.id === '103000493' && ids.includes(c.gamecardId));
    if (units.length && !seen.has(battle)) {
      seen.add(battle);
      const before = units.map(c => c.power);
      await web.dispatchEventAndDrainTriggers(state, { type: 'PHASE_CHANGED', data: { phase: 'DAMAGE_CALCULATION' } });
      // Two allied Mammoths may both trigger. Each mandatory effect only buffs
      // its own source, so the Web order choice cannot change the outcome.
      const order = state.pendingQuery;
      if (order) {
        assert.equal(order.callbackKey, 'TRIGGER_ORDER_CHOICE');
        assert.equal(order.context?.mandatory, true);
        assert.equal(order.options.length, 2);
        assert.ok(order.options.every(o => o.card?.id === '103000493'));
        await web.handleQueryChoice(state, order.playerUid, order.id, [order.options[0].id]);
        assert.ok(!state.pendingQuery);
        mammoth.simultaneousTriggers++;
      }
      mammoth.phaseEventsAdded++;
      if (units.some((c, i) => c.power !== before[i])) mammoth.battlesWithPowerChange++;
    }
    return originalDamage(state);
  };
}
try {
  for (const seed of seeds) await replay(seed);
} finally {
  if (resonance) web.resolveDamage = originalDamage;
}
assert.ok(stats.plays.every(n => n > 0) && stats.crystals && stats.taps && stats.defended &&
  stats.direct && stats.alliances && stats.stories && stats.casualties);
if (resonance) {
  assert.ok(Object.values(abilities).every(n => n > 0) && echo.accepted && echo.declined && mammoth.battlesWithPowerChange,
    'Expected all four activated abilities, both optional choices and the Mammoth buff');
}
if (support) {
  assert.ok([...Object.values(abilities), ...Object.values(reactions), ...Object.values(supportStats)].every(n => n > 0),
    'Expected every support skill, reaction type and mandatory attack ordering');
}
console.log('PASS paired native traces replayed through the Web rules', stats);
if (resonance) {
  console.log('Web input: Charity (104000175) uses practice basePower = basePower ?? power (1000)');
  console.log('Resonance activations and optional draw/discard', abilities, echo);
  console.log('Test-only Web Mammoth correction', mammoth);
}
if (support) console.log('Support activations, reaction windows and battle effects', abilities, reactions, supportStats);
