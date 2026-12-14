import { GameState, PlayerState, Card } from '../src/types/game';
import assert from 'node:assert/strict';
import { deckToHandDiscardSource, getPlayerOngoingEffects, getPlayerStatus, getPlayerOngoingEffectSummary } from '../src/lib/playerOngoingEffects';
import { EventEngine } from '../src/services/EventEngine';
import { AtomicEffectExecutor } from '../src/services/AtomicEffectExecutor';
import { ServerGameService } from '../server/ServerGameService';
import { gameViewForViewer } from '../server/gameView';
import { addTempPower } from '../src/scripts/BaseUtil';
import elena from '../src/scripts/104010308';
import sanctuary from '../src/scripts/303000052';
import fox from '../src/scripts/104020310';
import merchant from '../src/scripts/104020339';
import snow from '../src/scripts/201000139';
import flame from '../src/scripts/102050259';
import normal from '../src/scripts/102060321';
import salala from '../src/scripts/103000426';
import dikai from '../src/scripts/102050432';
import rafa from '../src/scripts/102060244';
import yadila from '../src/scripts/102000199';
import celia from '../src/scripts/102050427';
import mart from '../src/scripts/105110160';
import wealthUnit from '../src/scripts/104020410';
import whiteTailHouse from '../src/scripts/304020050';

const cloneCard = (card: Card, gamecardId: string, location: Card['cardlocation'] = 'UNIT'): Card => ({
  ...card,
  gamecardId,
  uniqueId: `${card.id}_${gamecardId}`,
  cardlocation: location,
  effects: card.effects,
  data: { ...((card as any).data || {}) } as any
} as Card);

const emptyPlayer = (uid: string, displayName: string): PlayerState => ({
  uid,
  displayName,
  deck: [],
  hand: [],
  grave: [],
  exile: [],
  itemZone: [],
  erosionFront: [],
  erosionBack: [],
  unitZone: [null, null, null, null, null, null],
  playZone: [],
  isTurn: false,
  isFirst: false,
  mulliganDone: true,
  hasExhaustedThisTurn: [],
  timeRemaining: 300
});

const makeGame = () => {
  const p1 = emptyPlayer('p1', 'P1');
  const p2 = emptyPlayer('p2', 'P2');
  return {
    gameId: 'test',
    phase: 'MAIN',
    currentTurnPlayer: 0,
    turnCount: 1,
    isCountering: 0,
    counterStack: [],
    triggeredEffectsQueue: [],
    pendingResolutions: [],
    passCount: 0,
    playerIds: ['p1', 'p2'],
    gameStatus: 1,
    logs: [],
    players: { p1, p2 }
  } as GameState;
};

const descriptions = (game: GameState, uid: string) =>
  getPlayerOngoingEffects(game, uid).map(effect => `${effect.sourceCardName}:${effect.description}`);

const assertIncludes = (name: string, list: string[], text: string) => {
  if (!list.some(item => item.includes(text))) {
    throw new Error(`${name} missing ${text}. Got: ${list.join(' | ')}`);
  }
};

const assertExcludes = (name: string, list: string[], text: string) => {
  if (list.some(item => item.includes(text))) {
    throw new Error(`${name} should exclude ${text}. Got: ${list.join(' | ')}`);
  }
};

const run = () => {
  const game = makeGame();
  const p1 = game.players.p1;
  const p2 = game.players.p2;

  p1.unitZone[0] = cloneCard(salala, 'salala');
  p1.unitZone[1] = cloneCard(dikai, 'dikai');
  p1.unitZone[2] = cloneCard(rafa, 'rafa');
  p1.unitZone[3] = cloneCard(yadila, 'yadila');
  p1.unitZone[4] = cloneCard(celia, 'celia');
  p1.unitZone[5] = cloneCard(mart, 'mart');

  p2.unitZone[0] = cloneCard(wealthUnit, 'wealth');
  p2.erosionFront = [cloneCard(whiteTailHouse, 'erosion-a', 'EROSION_FRONT'), cloneCard(whiteTailHouse, 'erosion-b', 'EROSION_FRONT'), cloneCard(whiteTailHouse, 'erosion-c', 'EROSION_FRONT')];
  (p2.unitZone[0] as any).data = {
    grantedWealthValue: 1,
    grantedWealthSourceName: whiteTailHouse.fullName,
    grantedWealthSourceCardId: 'white-tail-house'
  };

  p1.snowstormTurn = game.turnCount;
  p1.snowstormSourceName = '暴风雪';
  p2.snowstormTurn = game.turnCount;
  p2.snowstormSourceName = '暴风雪';

  const p1Effects = descriptions(game, 'p1');
  const p2Effects = descriptions(game, 'p2');

  assertIncludes('p1', p1Effects, '你的战场上只能有1个神蚀单位');
  assertIncludes('p2', p2Effects, '所有对手只能在他自己的回合中使用故事卡');
  assertExcludes('p1', p1Effects, '处理将你的单位力量值上升的卡效果时');
  assertIncludes('p1', p1Effects, '所有卡失去');
  assertIncludes('p2', p2Effects, '所有卡失去');
  assertIncludes('p1', p1Effects, '暴风雪');
  assertIncludes('p2', p2Effects, '暴风雪');
  assertIncludes('p2', p2Effects, '白尾之家');

  assertExcludes('p1', p1Effects, '你的所有参与攻击的单位力量上升');
  assertExcludes('p1', p1Effects, '那个单位ACCESS+5以上');
};

run();

// A friend match reserves both player IDs before both clients join.
for (const first of ['p1', 'p2']) {
  const game = makeGame();
  const waiting = first === 'p1' ? 'p2' : 'p1';
  delete game.players[waiting];
  assert.equal(getPlayerStatus(game, first).rules.length, 0);
  assert.equal(getPlayerStatus(game, waiting).rules.length, 0);
  assert.equal(deckToHandDiscardSource(game), undefined);
  assert.equal(gameViewForViewer(game, first)!.players[first].playerStatus!.rules.length, 0);
  const source = cloneCard(elena, 'live');
  game.players[first].unitZone[0] = source;
  assert.equal(getPlayerStatus(game, first).rules.length, 1);
  assert.equal(deckToHandDiscardSource(game), source);
}
console.log('PASS: one occupied seat, both join orders');

for (const move of ['service', 'atomic']) {
  const game = makeGame(), { p1, p2 } = game.players;
  const a = p1.unitZone[0] = cloneCard(elena, 'private-elena-one');
  const b = p2.unitZone[3] = cloneCard(elena, 'private-elena-two');
  const check = (sources: number) => {
    for (const uid of game.playerIds) {
      const status = getPlayerStatus(game, uid);
      assert.equal(status.rules.length, sources ? 1 : 0);
      assert.equal(status.rules[0]?.sources.length || 0, sources);
      assert.doesNotMatch(JSON.stringify(status), /private-elena/);
      if (sources === 2) assert.deepEqual(status.rules[0].sources.map(s => s.own), [true, false]);
      assert.deepEqual(gameViewForViewer(game, uid)!.players[uid].playerStatus, status);
    }
    const card = cloneCard(normal, 'deck-' + p1.grave.length + '-' + p1.hand.length, 'DECK');
    p1.deck.push(card);
    const before = p1.grave.length;
    if (move === 'service') ServerGameService.moveCard(game, 'p1', 'DECK', 'p1', 'HAND', card.gamecardId, { isEffect: true });
    else AtomicEffectExecutor.moveCard(game, 'p1', 'DECK', 'p1', 'HAND', card.gamecardId, true);
    assert.equal(p1.grave.length - before, sources ? 1 : 0);
    assert.equal(card.cardlocation, sources ? 'GRAVE' : 'HAND');
  };
  check(2);
  p1.unitZone[0] = null;
  check(1);
  b.silencedEffectIds = [b.effects![0].id!];
  check(0);
  b.silencedEffectIds = [];
  check(1);
  p2.unitZone[3] = null;
  check(0);
  assert.equal(a.fullName, elena.fullName);
}
console.log('4.1 both movement paths, two sources, silence, recovery, removal passed');

{
  const game = makeGame(), { p1, p2 } = game.players;
  p1.itemZone = [cloneCard(sanctuary, 's1', 'ITEM'), cloneCard(sanctuary, 's2', 'ITEM')];
  assert.deepEqual(getPlayerStatus(game, 'p1').rules[0].sources.map(s => s.location), ['道具区 1','道具区 2']);
  assert.equal(getPlayerStatus(game, 'p1').rules.length, 1);
  p1.unitZone[2] = cloneCard(dikai, 'dikai');
  p1.unitZone[4] = cloneCard(salala, 'salala');
  assert.equal(getPlayerStatus(game, 'p1').rules.length, 2);
  assert.equal(getPlayerStatus(game, 'p1').rules[0].sources.length, 2);
  assert.equal(getPlayerStatus(game, 'p2').rules.length, 1);
  assert.match(getPlayerStatus(game, 'p2').rules[0].description, /故事卡/);
  p2.unitZone[0] = cloneCard(flame, 'flame');
  const sent = JSON.parse(JSON.stringify(gameViewForViewer(game, 'p2')));
  assert.equal(sent.players.p1.playerStatus.rules.length, 2, 'inactive condition excluded before socket serialization');
}
console.log('4.2 own and opposing rules, same-slot labels, inactive condition passed');

{
  const game = makeGame(), { p1 } = game.players;
  const beneficiary = p1.unitZone[1] = cloneCard(normal, 'normal');
  const source = p1.unitZone[3] = cloneCard(fox, 'fox');
  const leader = p1.unitZone[4] = cloneCard(merchant, 'merchant');
  const check = (count: number, active: boolean, wealth = 3) => {
    p1.erosionFront = Array.from({ length: count }, (_, i) => cloneCard(normal, 'e' + i, 'EROSION_FRONT'));
    EventEngine.recalculateContinuousEffects(game);
    const status = getPlayerStatus(game, 'p1');
    assert.equal(status.rules.length, 0);
    assert.equal(status.wealth, wealth);
    assert.equal(status.contributions.reduce((n, s) => n + s.value, 0), wealth);
    assert.equal(getPlayerOngoingEffectSummary(game, 'p1').wealthCount, wealth);
    assert.equal(beneficiary.power, normal.power! + (active ? 1000 : 0));
    assert.equal(Boolean(beneficiary.isHeroic), active);
    assert.equal(beneficiary.influencingEffects?.filter(e => e.sourceCardName === source.fullName).length, active ? 2 : 0);
    assert(!leader.influencingEffects?.some(e => e.sourceCardName === source.fullName));
  };
  check(2, false);
  check(3, true);
  check(4, true);
  check(6, true);
  check(7, false);
  source.silencedEffectIds = ['104020310_wealth_1'];
  check(4, false, 2);
  source.silencedEffectIds = [];
  check(4, true);
  addTempPower(beneficiary, leader, 500);
  EventEngine.recalculateContinuousEffects(game);
  assert(beneficiary.influencingEffects?.some(e => e.sourceCardName === leader.fullName && e.description.includes('500')));
  assert.equal(getPlayerStatus(game, 'p1').rules.length, 0);
}
console.log('4.3/4.4 beneficiary only, erosion and wealth thresholds, temporary power passed');

{
  const game = makeGame(), { p1, p2 } = game.players;
  const cast = snow.effects![0].execute!;
  await cast(cloneCard(snow, 'snow-a', 'PLAY'), game, p1);
  await cast(cloneCard(snow, 'snow-b', 'PLAY'), game, p2);
  for (const uid of game.playerIds) {
    const rules = getPlayerStatus(game, uid).rules;
    assert.equal(rules.length, 1);
    assert.equal(rules[0].sources.length, 2);
    assert.equal(rules[0].sources.filter(s => s.own).length, 1);
  }
  game.turnCount++;
  assert.equal(getPlayerStatus(game, 'p1').rules.length, 0);
  assert.equal(getPlayerStatus(game, 'p2').rules.length, 0);
}
console.log('4.4 duplicate temporary effects expire on both sides passed');

{
  const game = makeGame(), { p1 } = game.players;
  const unit = p1.unitZone[1] = cloneCard(merchant, 'target');
  const house = p1.itemZone[0] = cloneCard(whiteTailHouse, 'source', 'ITEM');
  const grant = house.effects!.find(e => e.id === '304020050_grant_wealth_to_blue_unit')!.onQueryResolve!;
  await grant(house, game, p1, [unit.gamecardId], {});
  const status = getPlayerStatus(game, 'p1');
  assert.equal(status.wealth, 3);
  assert.deepEqual(status.contributions.find(s => s.value === 1), {
    name: house.fullName, target: unit.fullName, location: '单位区 2', value: 1
  });
  assert.deepEqual(getPlayerStatus(game, 'p1'), status);
  p1.itemZone = [];
  assert.equal(getPlayerStatus(game, 'p1').wealth, 3);
  p1.unitZone[1] = null;
  assert.equal(getPlayerStatus(game, 'p1').wealth, 0);
  const conditional = p1.unitZone[0] = cloneCard(wealthUnit, 'conditional');
  for (const count of [2, 3, 6, 7]) {
    p1.erosionBack = Array.from({ length: count }, (_, i) => cloneCard(normal, 'back' + i, 'EROSION_BACK'));
    EventEngine.recalculateContinuousEffects(game);
    assert.equal(getPlayerStatus(game, 'p1').wealth, count === 3 || count === 6 ? 1 : 0, conditional.fullName);
  }
}
console.log('4.5 granted wealth retained on recipient, numeric sum and conditional wealth passed');
console.log('player ongoing effects scenarios passed');
