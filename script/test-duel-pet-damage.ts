// node --import tsx --test script/test-duel-pet-damage.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatch } from '../native/full/driver';
import { createSandboxGameState } from '../server/ai/sandboxGame';
import { initServerCardLibrary } from '../server/card_loader';
import { ClientBattle } from '../server/clientBattle';
import { scheduleCinema } from '../server/gameTime';
import { ServerGameService as rules } from '../server/ServerGameService';
import { projectCinema, type CinemaEvent } from '../src/lib/duelCinema';
import { dealUnpreventableSelfDamage } from '../src/scripts/BaseUtil';
import { AtomicEffectExecutor as atomic } from '../src/services/AtomicEffectExecutor';
import { createFixture } from './p0-battle-scenario.mts';

await initServerCardLibrary();

function fixture() {
  const sandbox = createFixture();
  sandbox.players.player.unitZone[0] = { cardRef: '102000486' };
  return createSandboxGameState({ sandbox, gameId: 'pet-reactions', playerUid: 'A', opponentUid: 'B',
    playerName: '甲', opponentName: '乙' });
}

function hits(events: CinemaEvent[]) {
  for (const e of events) {
    if (e.kind !== 'damage' || !e.first) {
      assert(!('amount' in e) && !('selfDamage' in e));
    }
  }
  return events.filter(e => e.kind === 'damage' && e.first)
    .map(e => [e.to.owner, e.amount, e.selfDamage]);
}

test('each hit uses its settled total, including mixed destinations and later goddess doubling', () => {
  const g = fixture(), p = g.players.B;
  for (let i = 0; i < 9; i++) p.erosionFront[i] = { ...p.deck.pop()!, cardlocation: 'EROSION_FRONT' };
  rules.applyDamageToPlayer(g, 'B', 2);
  assert.equal(p.isGoddessMode, true);
  rules.applyDamageToPlayer(g, 'B', 2);
  assert.deepEqual(g.cinema!.events.map(e => e.to.zone), ['erosion', 'grave', 'grave', 'grave', 'grave', 'grave']);
  assert.deepEqual(hits(g.cinema!.events), [[1, 2, false], [1, 4, false]]);
  scheduleCinema(g, 1000);
  assert.equal(g.cinema!.until, 4000);
  scheduleCinema(g, 1500);
  assert.equal(g.cinema!.events[0].first, false);
  assert.deepEqual(hits(new ClientBattle().view(g, 'B')!.cinema.events), [[0, 4, false]]);
});

test('payment, prevention, zero damage and defeat without a flip do not trigger a hit', async () => {
  const g = fixture();
  assert(rules.payCost(g, 'A', 2, {}).success);
  Object.assign(g.players.B, { preventAllDamageTurn: g.turnCount });
  rules.applyDamageToPlayer(g, 'B', 4);
  await atomic.execute(g, 'A', { type: 'DEAL_EFFECT_DAMAGE', value: 3 });
  rules.applyDamageToPlayer(g, 'A', 0);
  rules.applyDamageToPlayer(g, 'A', g.players.A.deck.length + 1);
  assert.equal(g.gameStatus, 2);
  assert.deepEqual(g.cinema!.events.map(e => e.kind), ['pay', 'pay']);
  assert.deepEqual(hits(g.cinema!.events), []);
});

test('both online seats see reduced and self damage without exposing a redirected private card', async () => {
  const g = fixture();
  g.players.A.effectDamageModifier = -1;
  await atomic.execute(g, 'A', { type: 'DEAL_EFFECT_DAMAGE', value: 4, destinationZone: 'HAND' });
  await atomic.execute(g, 'A', { type: 'DEAL_EFFECT_DAMAGE_SELF', value: 1 });
  for (const [index, uid] of g.playerIds.entries()) {
    const view = new ClientBattle().view(g, uid)!;
    assert.deepEqual(hits(view.cinema.events), [[1 - index, 3, false], [index, 1, true]]);
    assert.equal(view.cinema.events.length, 4);
    for (const event of view.cinema.events.slice(0, 3)) {
      assert.equal(event.to.zone, 'hand');
      assert(!('card' in event));
    }
  }
});

test('unpreventable damage distinguishes a chosen opponent from the acting player', async () => {
  const g = fixture(), p = g.players.A, source = p.unitZone[0]!;
  const choose = source.effects![0].onQueryResolve!;
  await choose(source, g, p, ['PLAYER_OPPONENT']);
  await choose(source, g, p, ['PLAYER_SELF']);
  dealUnpreventableSelfDamage(g, 'A', 5, source);
  assert.deepEqual(hits(g.cinema!.events), [[1, 1, false], [0, 1, true], [0, 5, true]]);
});

test('replacement effects retain their controller, old hits do not invent a dealer', () => {
  const g = fixture(), p = g.players.A;
  Object.assign(p, { replaceOwnGraveToDeckWithExileTurn: g.turnCount, replaceOwnGraveToDeckWithExileControllerUid: 'B' });
  rules.moveCard(g, 'A', 'GRAVE', 'A', 'DECK', p.grave[0].gamecardId, { isEffect: true, effectSourcePlayerUid: 'A' });
  rules.applyDamageToPlayer(g, 'A', 1, 'EFFECT');
  assert.deepEqual(hits(projectCinema(g, 1, true).events), [[1, 1, false], [1, 1, undefined]]);
  const old = g.cinema!.events.at(-1)!;
  delete old.amount;
  const legacy = projectCinema(g, 0).events.at(-1)!;
  assert(!('amount' in legacy) && !('selfDamage' in legacy));
});

test('local driver preserves hit boundaries and changes only seat orientation on projection', async () => {
  const game = fixture();
  rules.applyDamageToPlayer(game, 'B', 3);
  dealUnpreventableSelfDamage(game, 'A', 1, game.players.A.unitZone[0]!);
  game.phase = 'BATTLE_FREE';
  game.battleState = { attackers: [game.players.A.unitZone[0]!.gamecardId], isAlliance: false,
    askConfront: 'ASKING_TURN_PLAYER' };
  const save = { game, auto: true, version: 1, practice: '', ids: {}, nextId: 0, events: [],
    revision: 1, payment: null, menu: '', attempts: {}, turn: game.turnCount };
  const local = await dispatch({ op: 'resume', save });
  assert.equal(local.error, '');
  assert.deepEqual(hits(local.cinema.events), [[1, 3, false], [0, 1, true]]);
  const other = await dispatch({ op: 'project', seat: 1 });
  assert.equal(other.error, '');
  assert.deepEqual(hits(other.cinema.events), [[0, 3, false], [1, 1, true]]);
  const resolved = await dispatch({ op: 'act', revision: local.revision, ids: [1007] });
  assert.equal(resolved.error, '');
  assert.deepEqual(hits(resolved.cinema.events), [[1, 2, false]]);
});
