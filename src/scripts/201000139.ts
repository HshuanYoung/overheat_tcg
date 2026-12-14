import { Card, CardEffect } from '../types/game';
import { noteTurnRule } from '../lib/playerOngoingEffects';
import { story } from './BaseUtil';

const cardEffects: CardEffect[] = [story('201000139_snowstorm', '本回合中，所有玩家宣言攻击或防御时可以支付1费；若不支付，参与战斗单位伤害-1、力量-1000。', async (instance, gameState, playerState) => {
  Object.values(gameState.players).forEach(player => {
    (player as any).snowstormTurn = gameState.turnCount;
    noteTurnRule(player, gameState.turnCount, 'snowstorm', instance, player.uid === playerState.uid);
    (player as any).snowstormSourceName = instance.fullName;
  });
  gameState.logs.push(`[${instance.fullName}] 本回合宣言攻击或防御适用暴风雪。`);
})];

/**
 * Auto-generated from Card.xlsx + Card2.xlsx.
 * Source CardID: 201000139
 * Card2 Row: 240
 * Card Row: 596
 * Source CardNo: BT03-W15
 * Package: BT03(C)
 * ID Source: card-xlsx
 * Keywords: N/A
 * Card Detail:
 * 本回合中，所有玩家在选择单位宣言攻击或防御时，那名玩家可以支付〖1费〗。若不支付，那次战斗中，那名玩家的所有参与战斗的单位〖伤害-1〗〖力量-1000〗。
 * TODO: confirm ID / godMark / rarity variants and implement effects.
 */
const card: Card = {
  id: '201000139',
  fullName: '暴风雪',
  specialName: '',
  type: 'STORY',
  color: 'WHITE',
  gamecardId: null as any,
  colorReq: { WHITE: 1 },
  faction: '无',
  acValue: 1,
  godMark: false,
  displayState: 'FRONT_UPRIGHT',
  feijingMark: false,
  canResetCount: 0,
  effects: cardEffects,
  rarity: 'C',
  availableRarities: ['C'],
  cardPackage: 'BT03',
  uniqueId: null as any,
};

export default card;
