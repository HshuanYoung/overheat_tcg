// Extra preconditions for the shared Web/Lua callback probe. Lists contain
// actual catalog references. Only "@" owns the live callback under test.
import assert from 'node:assert/strict';
import { SERVER_CARD_LIBRARY as library } from '../server/card_loader';
import { ServerGameService as web } from '../server/ServerGameService';

const W = '101130233', R = '102050240', G = '103090253', B = '104020250', Y = '105110348';
const item = '303090011';
const colors = [W, R, G, B, Y];
const copies = (id: string, n: number) => Array<string>(n).fill(id);
const fresh = () => [[W, R, G, B, Y], [item], [R, B, Y], [W, G], [], [G, '105120264'], ['104020251', '105120265'], [], []] as string[][];
const plain = () => Object.values(library).filter(c => c.uniqueId && !c.effects.length).map(c => c.id);

// Complete each player's layout to a legal deck. Put surplus cards in the
// grave for the late-game deck exhaustion case instead of deleting them.
function complete(zones: string[][], c: any, late = false) {
  const source = (id: string) => id === '@' ? c : library[id];
  const cards = zones.flat().map(source);
  assert.ok(cards.every(Boolean), c.uniqueId);
  const slots = new Set<string>();
  for (const id of [...zones[0], ...zones[1]]) {
    const name = source(id).specialName;
    if (name) {
      assert.ok(!slots.has(name), c.id + ' duplicate special unit ' + name);
      slots.add(name);
    }
  }
  assert.ok(zones[0].length <= 6 && zones[1].length <= 6 && zones[5].length + zones[6].length <= 10);
  for (const id of new Set(plain())) {
    if (id === c.id) continue;
    for (let n = cards.filter(x => x.id === id).length; n < 4 && cards.length < 50; n++) {
      zones[late && zones[8].length >= 10 ? 3 : 8].push(id);
      cards.push(source(id));
    }
  }
  const valid = web.validateDeck(cards);
  assert.ok(valid.valid, c.uniqueId + ' ' + valid.error);
}

export function abilityFixture(r: any, c: any, e: any, index: number, attempt: number) {
  if (!['ACTIVATE', 'ACTIVATED', 'CONTINUOUS'].includes(e.type)) return;
  const a = fresh(), b = fresh();
  const setup: Record<string, any> = {};
  const own = c.type === 'STORY' || e.triggerLocation?.[0] === 'HAND' ? 2 : c.type === 'ITEM' ? 1 : 0;
  let phase = 'MAIN', otherTurn = false, battle = false, respond = '', keywords = false;
  a[own].unshift('@');
  const erosion = (front: number, back: number) => {
    a[5] = Array.from({ length: front }, (_, i) => ['101130231', '101130233', '102000245', '102050356', '103000215'][i % 5]);
    a[6] = Array.from({ length: back }, (_, i) => ['104020251', '105110224', '105110226', '105120264', '105120265'][i % 5]);
  };
  const enter = (path: string, origin: string) => {
    setup[path + '.playedTurn'] = 5;
    setup[path + '.data.lastMovedByEffectTurn'] = 5;
    setup[path + '.data.lastMovedFromZone'] = origin;
    setup[path + '.data.lastMovedToZone'] = 'UNIT';
  };
  const shingi = (path: string) => {
    enter(path, 'DECK');
    a[3].unshift('201140101');
    a[4] = ['101130231', '101130233', '101130231'];
    setup[path + '.data.placedByShingiEffectTurn'] = 5;
    setup[path + '.data.placedByShingiEffectSourceCardId'] = '@a.grave.0.gamecardId';
  };
  // A legal opposing play under counter priority. The item targeted by
  // "粉碎" is on our board, and the story has already paid its access.
  const storyWindow = () => {
    phase = 'COUNTERING';
    otherTurn = true;
    keywords = true;
    b[7] = ['201000086'];
    setup['g.previousPhase'] = 'MAIN';
    setup['g.priorityPlayerId'] = 'a';
    setup['g.isCountering'] = 1;
    setup['g.counterStack'] = [{ ownerUid: 'b', type: 'PLAY', card: '@b.playZone.0', effectIndex: 0,
      declaredTargets: [{ gamecardId: '@a.itemZone.0.gamecardId', ownerUid: 'a', zone: 'ITEM' }] }];
  };
  switch (c.id) {
    case '101130441':
      erosion(6, 4); a[0][1] = '101130267';
      setup['a.hallAttackCountTurn'] = 5; setup['a.hallAttackCount'] = 10; break;
    case '101140152':
      erosion(6, 4); phase = 'BATTLE_FREE'; otherTurn = battle = true; b[0][0] = '102000150'; break;
    case '101150236':
      erosion(2, 1); phase = 'BATTLE_FREE'; battle = true;
      a[4] = [...copies('101130231', 3), ...copies('102000245', 3), ...copies('103000215', 3),
        ...copies('104020251', 3), ...copies('105110224', 3)]; break;
    case '101150401':
      setup['b.unitZone.0.data.freezeUntilTurn'] = 6;
      setup['b.unitZone.0.isExhausted'] = true; break;
    case '102000197':
      // The source itself leaves as a cost. Declare a distinct target first.
      a[0] = [W, '@', R, G]; break;
    case '102000367':
    case '102060290':
      a[0] = [W, R, B, '@', G]; enter('source', 'HAND');
      a[4] = c.id === '102000367' ? [...colors] : [W, Y];
      setup['source.data.enteredByIrodori'] = true; setup['source.data.enteredByIrodoriTurn'] = 5; break;
    case '102050363':
      erosion(6, 4); a[0] = ['@', '101000063', '102000061', R];
      a[4] = [...copies('202000104', 4), ...copies('202000105', 4)]; break;
    case '102060373':
      a[3] = [...colors, '105110224'];
      setup['g.unitsSentFromFieldToGraveTurn_5_global'] = 6;
      for (let i = 0; i < 6; ++i) setup['a.grave.' + i + '.data.lastMovedFromZone'] = 'UNIT';
      break;
    case '102070358': shingi('source'); break;
    case '102070359':
      a[0] = ['102070358', R, R]; shingi('a.unitZone.0'); a[8].push('102070357'); break;
    case '102070371': keywords = true; a[8].push('102060321'); break;
    case '103000273':
      a[0] = ['@', W, '103000275', B]; break;
    case '103000418':
    case '204000026': storyWindow(); break;
    case '103000425': erosion(6, 4); a[3].unshift('203000084'); break;
    case '103080183': setup['source.data.spiritTargetedTurn'] = 5; break;
    case '103080317':
      keywords = true; a[0] = [G, G, W]; a[8].unshift('103080314'); break;
    case '104000073':
      a[0] = [B, B, G]; otherTurn = true; respond = 'unit'; break;
    case '104020504':
      a[0] = [W, '@', B, G];
      setup['g.turnCount'] = 9; setup['source.data.grantedWealthValue'] = 4;
      setup['source.data.grantedWealthSourceCardId'] = '@source.gamecardId'; break;
    case '104030455': phase = 'EROSION'; break;
    case '105000325':
      // One open slot and all five payment units vertical.
      setup['a.unitZone.2.isExhausted'] = false;
      setup['a.unitZone.2.displayState'] = 'FRONT_UPRIGHT'; break;
    case '105000354':
    case '105000406':
    case '105000407':
    case '105000408':
      enter('source', 'DECK'); a[3] = [R, W, G]; a[4] = ['205000103'];
      setup['source.data.enteredFromDeckByAlchemyTurn'] = 5;
      setup['source.data.highAlchemyMaterialColors'] = ['RED', 'WHITE', 'GREEN'];
      setup['source.data.lastMoveEffectSourceCardId'] = '@a.exile.0.gamecardId'; break;
    case '105000385':
      enter('source', 'DECK'); setup['source.data.placedByOwnRevealEffect'] = true; break;
    case '105110113': a[5] = ['303090012', G]; break;
    case '105110366': a[0] = ['@', attempt % 2 ? '105000385' : Y, '105110224']; break;
    case '105110445':
      a[3] = [c.id]; a[2].unshift(c.id); a[8] = [Y]; break;
    case '201000088':
      otherTurn = battle = true; phase = 'COUNTERING';
      setup['g.previousPhase'] = 'BATTLE_FREE'; setup['g.priorityPlayerId'] = 'a'; setup['g.isCountering'] = 1;
      setup['g.counterStack'] = [{ type: 'PHASE_END', ownerUid: 'b', nextPhase: 'DAMAGE_CALCULATION' }]; break;
    case '201000148': b[0] = [B, B, R]; break;
    case '201140100': a[0] = [W, W, '101130231']; a[8] = ['101000283']; break;
    // The first white unit alone can pay the 5 ACCESS exile cost.
    case '201140119': a[0] = ['101000283', W, W]; a[8] = ['101000283']; break;
    case '202000077':
      setup['a.unitZone.1.temporaryPowerBuff'] = 1000; setup['a.unitZone.1.power'] = 4500; break;
    case '202000153': a[0] = []; a[8] = ['102000092', '102000093']; break;
    case '203000074': a[3] = ['101100096']; break;
    case '203000126':
      a[0] = ['103080182', '103080183', '103080185']; a[8] = ['103000139']; break;
    case '203000128':
    case '205000135':
      a[0] = ['101000063', G, Y]; a[c.id === '203000128' ? 3 : 8] = ['101100096']; break;
    case '203000129': a[0] = ['103000139', G, W]; break;
    case '204000070': setup['b.unitZone.0.playedTurn'] = 5; break;
    case '205110063':
      a[0] = [Y, Y, R]; a[8] = ['105110114']; break;
    case '302050056':
      // Opponent-owned item with explicit canBeActivatedByOpponent permission.
      a[1].shift(); b[1].unshift('@'); break;
    case '302050064':
      // The royal guard (ACCESS 2) was sent to the grave by 202050118,
      // promoting the ACCESS 3 iron soldier now in slot 1.
      a[3] = ['202050118', '102050086'];
      enter('a.unitZone.1', 'DECK');
      setup['a.unitZone.1.data.placedByPromotionTurn'] = 5;
      setup['a.unitZone.1.data.placedByPromotionSourceCardId'] = '@a.grave.0.gamecardId'; break;
    case '303090077':
      a[3] = [W, R];
      a[0] = [...copies(G, 3), ...copies('103090422', 3)];
      a[1] = ['@', '303090011', '303090012', '303090020', '303090043']; break;
    case '304000057':
    case '305000049':
      keywords = true; a[0] = ['101000293', R, B, Y];
      if (c.id === '304000057') erosion(4, 2);
      if (c.id === '304000057' && index === 1) { otherTurn = true; respond = 'unit'; }
      break;
    case '305000073':
      a[8] = ['105000354'];
      for (let i = 0; i < 3; ++i) enter('a.unitZone.' + i, 'DECK');
      break;
    default: return;
  }
  if (otherTurn) setup['g.turnCount'] = 6;
  complete(a, c); complete(b, c, c.id === '102050363');
  Object.assign(r, { a, b, setup, phase, otherTurn, battle, respond, keywords,
    history: '', origin: 'self', alliance: false, rotated: false, allyAttack: false, resonance: false });
}
