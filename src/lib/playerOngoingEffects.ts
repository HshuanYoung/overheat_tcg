import type { Card, CardEffect, GameState, PlayerOngoingEffect, PlayerState, TriggerLocation } from '../types/game';
import { GameService } from '../services/gameService';
import { getPlayerWealthSources } from './wealth';

// Only public, presentation-safe fields. "own" is relative to the affected seat,
// not the viewer. A spectator and either client receive the same ordering.
export interface PlayerStatus {
  rules: {
    description: string;
    temporary: boolean;
    sources: { name: string; own: boolean; location: string }[];
  }[];
  wealth: number;
  contributions: { name: string; target: string; value: number; location: string }[];
}

type Scope = NonNullable<CardEffect['playerEffectScope']>;

// Rules change what a player may do or how an action resolves. A stat,
// keyword, protection or cost granted to cards belongs in their details.
const scopes: Record<string, Scope> = {
  '101060059_continuous_ignore_equip_color': 'SELF',
  '101130203_draw_replacement': 'SELF',
  '102050259_disable_opponent_activated': 'OPPONENT',
  '102050432_story_lock': 'OPPONENT',
  '104010308_deck_to_hand_discard': 'BOTH',
  '105000406_beast_attacks_cannot_be_defended_by_non_god': 'OPPONENT',
  '105000408_opponent_field_to_grave_exile_and_mill': 'OPPONENT',
  '105110160_disable_erosion_requirement_effects': 'BOTH',
  '301140059_uncounterable_shingi': 'OPPONENT',
  'continuous_defense_restriction': 'OPPONENT',
  '303000052_grave_protection': 'SELF',
  '305000018_replace_damage': 'BOTH'
};

export function activePlayerRule(game: GameState, owner: PlayerState, card: Card, effect: CardEffect): boolean {
  const loc = card.cardlocation as TriggerLocation;
  if (!owner || effect.type !== 'CONTINUOUS' || !loc) return false;
  if (!effect.triggerLocation?.length && loc !== card.type) return false;
  if (!GameService.checkEffectLimitsAndReqs(game, owner.uid, card, effect, loc).valid) return false;

  const battle = game.battleState;
  if (effect.id === 'continuous_defense_restriction') {
    return !!card.equipTargetId && !!battle && !battle.isAlliance &&
      battle.attackers.includes(card.equipTargetId);
  }
  if (effect.id === '105000406_beast_attacks_cannot_be_defended_by_non_god') {
    return !!battle && !battle.isAlliance && battle.attackers.length === 1 &&
      owner.unitZone.some(unit => !!unit && unit.gamecardId === battle.attackers[0] && unit.fullName.includes('炼金幻兽'));
  }
  return true;
}

/** Use the same active source for both card movement implementations and the HUD. */
export function deckToHandDiscardSource(game: GameState) {
  for (const uid of game.playerIds) {
    const owner = game.players[uid];
    if (!owner) continue;
    for (const card of [...owner.unitZone, ...owner.itemZone]) {
      if (card?.effects?.some(effect => effect.replaceDeckToHandWithDiscard &&
        activePlayerRule(game, owner, card, effect))) return card;
    }
  }
  return undefined;
}

// Rules remain active even if a one-shot source has since left the board.
// Record its public name and side when the effect resolves, not the card ID.
export function noteTurnRule(player: PlayerState, turn: number, key: string, source: Card, own: boolean) {
  if (player.turnRuleSources?.turn !== turn) player.turnRuleSources = { turn, entries: [] };
  player.turnRuleSources.entries.push({ key, name: source.fullName, own });
}

type Row = PlayerOngoingEffect & {
  ruleKey: string;
  own: boolean;
  location: string;
};

const continuousRules = (game: GameState, uid: string, result: Row[]) => {
  // Unit slot numbers and player order must agree on the JS and native paths.
  for (const ownerUid of [uid, ...game.playerIds.filter(id => id !== uid)]) {
    const owner = game.players[ownerUid];
    if (!owner) continue;
    const own = ownerUid === uid;
    const visit = (cards: (Card | null)[], zone: string) => {
      cards.forEach((card, slot) => {
        if (!card) return;
        for (const effect of card.effects || []) {
          const limit = effect.limitGodmarkCount;
          const scope = effect.playerEffectScope || (limit !== undefined ? 'SELF' : scopes[effect.id || '']);
          if (!scope || scope === 'NONE' || (scope === 'SELF' && !own) || (scope === 'OPPONENT' && own)) continue;
          if (!activePlayerRule(game, owner, card, effect)) continue;
          const description = effect.playerEffectDescription || effect.description;
          if (!description) continue;
          // Equivalent limits have distinct script IDs. Never merge unrelated
          // rules simply because they share a short label or source name.
          const ruleKey = limit !== undefined ? 'god-limit-' + limit :
            (effect.id || card.id) + ':' + description;
          result.push({
            id: card.gamecardId + ':' + ruleKey + ':' + uid,
            affectedPlayerUid: uid, sourceCardName: card.fullName, sourceCardId: card.gamecardId,
            description, category: 'CONTINUOUS', ruleKey, own, location: zone + ' ' + (slot + 1)
          });
        }
      });
    };
    visit(owner.unitZone, '单位区');
    visit(owner.itemZone, '道具区');
    visit(owner.erosionFront, '侵蚀区');
  }
};

const temporaryRules = (game: GameState, player: PlayerState, result: Row[]) => {
  const data = player as any;
  const active = player.turnRuleSources;
  const add = (key: string, description: string, name?: string, own = true) => {
    if (data[key + 'Turn'] !== game.turnCount) return;
    const records = active?.turn === game.turnCount ? active.entries.filter(entry => entry.key === key) : [];
    // Old saved games only recorded the last public source name.
    if (!records.length) records.push({ key, own, name: name || data[key + 'SourceName'] || '卡牌效果' });
    records.forEach((record, i) => result.push({
      id: key + ':' + player.uid + ':' + game.turnCount + ':' + i,
      affectedPlayerUid: player.uid, sourceCardName: record.name,
      description, category: 'TEMPORARY', ruleKey: key, own: record.own, location: '本回合'
    }));
  };
  add('snowstorm', '本回合宣言攻击或防御时可以支付1费。若不支付，参与战斗单位伤害-1、力量-1000。', data.snowstormSourceName || '暴风雪');
  add('preventAllDamage', '本回合防止受到的所有伤害。');
  add('preventOpponentEffectDamage', '本回合防止受到的对手效果伤害。');
  add('preventBattleDamageUpTo', '本回合防止下一次不超过' + data.preventBattleDamageUpToAmount + '点的战斗伤害。');
  add('cannotDeclareAttack', '本回合不能宣言攻击。');
  add('uncounterableActions', '本回合使用卡牌与发动效果时不可被对抗、反击或无效。', data.quickMysterySourceName);
  add('replaceOwnGraveToDeckWithExile', '本回合墓地的卡因效果返回卡组时改为放逐。', undefined, false);
  add('ownEffectPlacedUnitsEnterExhaustedSilenced', '本回合由自己的效果放置到战场的单位横置入场且效果失效。', undefined, false);
  add('windProduction', '本回合下一次支付 ACCESS 时，可以使侵蚀区中的卡刚好达到10张。');
  add('loseAtEndOf', '本回合结束时败北。', data.loseAtEndOfTurnSourceName);
};

const collect = (game: GameState, uid: string) => {
  const player = game.players[uid];
  const rows: Row[] = [];
  const status: PlayerStatus = { rules: [], wealth: 0, contributions: [] };
  if (!player) return { rows, status };
  continuousRules(game, uid, rows);
  temporaryRules(game, player, rows);
  const ruleKeys: string[] = [];
  for (const row of rows) {
    const temporary = row.category === 'TEMPORARY';
    const key = row.category + ':' + row.ruleKey;
    let index = ruleKeys.indexOf(key);
    if (index < 0) {
      index = ruleKeys.length;
      ruleKeys.push(key);
      status.rules.push({ description: row.description, temporary, sources: [] });
    }
    status.rules[index].sources.push({ name: row.sourceCardName, own: row.own, location: row.location });
  }

  for (const source of getPlayerWealthSources(player, { turnCount: game.turnCount })) {
    const slot = player.unitZone.findIndex(card => !!card && card.gamecardId === source.targetCardId);
    const location = slot < 0 ? '' : '单位区 ' + (slot + 1);
    const target = source.sourceCardId === source.targetCardId ? '' : source.targetCardName || '';
    status.contributions.push({ name: source.sourceCardName, target, value: source.value, location });
    status.wealth += source.value;
    rows.push({
      id: 'wealth:' + source.id + ':' + uid, affectedPlayerUid: uid, category: 'WEALTH',
      sourceCardName: source.sourceCardName, sourceCardId: source.sourceCardId,
      description: target ? target + '：' + source.description : source.description,
      ruleKey: source.id, location, own: true
    });
  }
  return { rows, status };
};

export const getPlayerStatus = (game: GameState, uid: string): PlayerStatus => collect(game, uid).status;

// Preserve the previous per-source API for callers that need individual effects.
export const getPlayerOngoingEffects = (game: GameState, uid: string): PlayerOngoingEffect[] => collect(game, uid).rows;

export const getPlayerOngoingEffectSummary = (game: GameState, uid: string) => {
  const { rows, status } = collect(game, uid);
  return { effects: rows, continuousCount: status.rules.length, wealthCount: status.wealth };
};
