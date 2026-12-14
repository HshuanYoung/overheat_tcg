import type { Card, EffectQuery, GameState, PlayerState } from '../src/types/game';
import { ruleRevealsHandCard, stackSource, unresolvedStack } from './stackSource';
import { getPlayerStatus } from '../src/lib/playerOngoingEffects';
import { projectCinema } from '../src/lib/duelCinema';

function hasSeat(ids: string[] | undefined, uid: string) {
  return !!uid && !!ids?.some(id => id?.toString() === uid);
}

export function isRegisteredSpectator(state: GameState, uid: string) {
  return (state.mode === 'friend' || state.mode === 'bugCup' || state.mode === 'sandbox')
    && hasSeat(state.spectatorIds, uid) && !hasSeat(state.playerIds, uid);
}

// Room visibility controls discovery only. Older rooms have no opt-in.
export function spectatorHandsOpen(state: GameState) {
  return state.mode === 'friend' && state.openHands === true;
}

// Do not forward arbitrary rules text, chat, hand targets or historic logs to
// a late observer. Only these public actions have a spectator announcement.
const spectatorActions: Record<string, string> = {
  CARD_PLAYED: '打出卡牌', CONFRONTATION: '对抗', BATTLE: '战斗',
  DAMAGE: '造成伤害', DESTROYED: '卡牌被破坏'
};

export function spectatorEvents(state: GameState): string[] {
  const result: string[] = [];
  for (let i = (state.logs?.length ?? 0) - 1; i >= 0 && result.length < 50; i--) {
    const entry = state.logs[i];
    if (typeof entry !== 'object' || !entry) continue;
    const action = spectatorActions[entry.category];
    if (typeof action !== 'string') continue;
    const side = entry.actorUid === state.playerIds[0] ? '甲方 · ' : entry.actorUid === state.playerIds[1] ? '乙方 · ' : '';
    result.push('第 ' + Number(entry.turn) + ' 回合 · ' + side + action);
  }
  return result.reverse();
}

export function canReceiveGameState(state: GameState, uid: string) {
  return hasSeat(state.playerIds, uid) || isRegisteredSpectator(state, uid);
}

// Old matches used "<card definition>_<deck index>_<random>" as an instance ID.
function visibleInstanceId(id: string) {
  return id.replace(/^\d{9}_(\d+_[a-z0-9]+)$/, 'hidden_$1');
}

function hiddenChoice(option: EffectQuery['options'][number]) {
  const card = option.card;
  const zone = option.source || card?.cardlocation;
  return card && (zone === 'EROSION_BACK' || (zone === 'EXILE' && option.isMine === false && card.displayState === 'FRONT_FACEDOWN'));
}

// Only translate aliases issued for this player's current query. The engine still validates the selections.
export function restoreQuerySelections(query: EffectQuery | undefined, uid: string, queryId: string, selections: string[]) {
  if (!query || query.playerUid !== uid || query.id !== queryId || !Array.isArray(selections)) return selections;
  return selections.map(selection => {
    if (typeof selection !== 'string' || !selection.startsWith('hidden_')) return selection;
    const option = query.options.find(o => hiddenChoice(o) && visibleInstanceId(o.card!.gamecardId) === selection);
    return option?.card?.gamecardId ?? selection;
  });
}

function faceDown(card: Card): Card {
  // Keep the anchor for movement animations. Never copy scripts, art, or runtime data.
  return {
    gamecardId: visibleInstanceId(card.gamecardId), cardlocation: card.cardlocation,
    id: '', uniqueId: '', fullName: '未知卡牌', colorReq: {}, effects: [],
    displayState: card.cardlocation === 'EXILE' ? 'FRONT_FACEDOWN' : 'BACK_UPRIGHT'
  } as Card;
}

// The printing is public in back erosion. Do not copy arbitrary runtime data,
// engine callbacks or private attachments into the other seat's detail view.
function erosionFace(card: Card): Card {
  return {
    gamecardId: card.gamecardId, cardlocation: 'EROSION_BACK', displayState: 'BACK_UPRIGHT',
    id: card.id, uniqueId: card.uniqueId, fullName: card.fullName, specialName: card.specialName,
    type: card.type, rarity: card.rarity, faction: card.faction, color: card.color, colorReq: card.colorReq,
    acValue: card.acValue, power: card.power, damage: card.damage, godMark: card.godMark,
    feijingMark: card.feijingMark, isrush: card.isrush, isHeroic: card.isHeroic, isShenyi: card.isShenyi,
    isAnnihilation: card.isAnnihilation, cardPackage: card.cardPackage, adjustmentVersion: card.adjustmentVersion,
    adjustmentDescription: card.adjustmentDescription, adjustmentLabel: card.adjustmentLabel,
    imageUrl: card.imageUrl, fullImageUrl: card.fullImageUrl, skinEnabled: card.skinEnabled,
    effects: (card.effects || []).map(({ type, description }) => ({ type, description })),
    influencingEffects: card.influencingEffects
  };
}

// Local activation checks need the owner's deck composition, never its draw order.
// A search or an explicit reveal gets its ordered cards from the server separately.
function unorderedDeck(player: PlayerState) {
  return [...player.deck].sort((a, b) => a.gamecardId.localeCompare(b.gamecardId));
}

function opponentView(state: GameState, player: PlayerState, showHand: boolean, activeHand: Set<string>): PlayerState {
  return {
    ...player,
    hand: player.hand.map(c => state.phase !== 'RPS' && state.phase !== 'FIRST_PLAYER_CHOICE'
      && (showHand || ruleRevealsHandCard(state, player, c) || activeHand.has(c.gamecardId)) ? c : faceDown(c)),
    revealedHandCardIds: undefined,
    deck: unorderedDeck(player).map(faceDown),
    exile: player.exile.map(card => card.displayState === 'FRONT_FACEDOWN' ? faceDown(card) : card),
    erosionBack: player.erosionBack.map(card => card && erosionFace(card)),
    mulliganReveal: undefined
  };
}

/** Project a detached snapshot. Keep private choices and engine continuations off other sockets. */
export function gameViewForViewer(state: GameState, uid: string): GameState | undefined {
  if (!canReceiveGameState(state, uid)) return;
  const spectator = isRegisteredSpectator(state, uid);
  const controlsDebug = !spectator && state.debugMode?.enabled && state.debugMode.controllerUid === uid;
  const view: GameState = { ...state, players: { ...state.players },
    cinema: projectCinema(state, state.playerIds.indexOf(uid), false, Date.now()) };
  delete view.pendingStackResolution;
  delete (view as GameState & { friendReadyDecks?: unknown }).friendReadyDecks;
  if (spectator) {
    view.logs = spectatorEvents(state);
    delete view.friendDeckSelections;
  }
  // Match nicknames and pets are for the separate Godot projection.
  if (state.mode === 'match') delete view.participantNames;
  const activeHand = new Set<string>();
  if (!controlsDebug) {
    for (const item of unresolvedStack(state)) {
      const source = stackSource(state, item);
      if (source?.zone === 'hand') activeHand.add(source.card.gamecardId);
    }
    view.counterStack = (state.counterStack || []).map(item => {
      const { handSourceId, ...publicItem } = item;
      if (item.ownerUid !== uid) publicItem.card = stackSource(state, item)?.card;
      return publicItem;
    });
    if (state.currentProcessingItem) {
      const { handSourceId, ...current } = state.currentProcessingItem;
      const source = stackSource(state, current);
      if (current.ownerUid !== uid) current.card = source?.zone === 'hand' &&
        !activeHand.has(source.card.gamecardId) ? undefined : source?.card;
      view.currentProcessingItem = current;
    }
  }
  for (const [owner, player] of Object.entries(view.players)) {
    const projected = controlsDebug ? { ...player } : owner === uid
      ? { ...player, deck: unorderedDeck(player) }
      : opponentView(state, player, spectator && spectatorHandsOpen(state), activeHand);
    // Conditions are functions and will not survive socket serialization.
    projected.playerStatus = getPlayerStatus(state, owner);
    delete projected.petId;
    view.players[owner] = projected;
  }

  const query = state.pendingQuery;
  if (query && query.playerUid !== uid) {
    view.pendingQuery = {
      playerUid: query.playerUid, id: 'waiting', type: 'SELECT_CHOICE', options: [],
      title: '', description: '', callbackKey: '', minSelections: 0, maxSelections: 0
    };
  } else if (query && !controlsDebug) {
    view.pendingQuery = { ...query, options: query.options.map(option => {
      const card = option.card;
      if (card && hiddenChoice(option)) {
        if ((option.source || card.cardlocation) === 'EROSION_BACK') {
          for (const player of Object.values(state.players)) {
            const live = player.erosionBack.find(c => c && c.gamecardId === card.gamecardId);
            if (live) return { ...option, card: erosionFace(live), label: option.slotLabel, detail: undefined };
          }
        }
        const masked = faceDown(card);
        const alias = (value?: string) => value === card.gamecardId ? masked.gamecardId : value;
        return {
          ...option, card: masked, id: alias(option.id), selectionId: alias(option.selectionId),
          value: alias(option.value), sourceCardNo: undefined, label: option.slotLabel, detail: undefined
        };
      }
      return option;
    }) };
  }
  const hint = state.animationHint;
  if (hint?.type === 'DRAW_CARD' && hint.playerUid !== uid && hint.revealTo !== 'all') {
    const cardId = hint.cardId && visibleInstanceId(hint.cardId);
    view.animationHint = {
      ...hint, card: undefined, cardId,
      id: hint.cardId && cardId ? hint.id.replace(hint.cardId, cardId) : hint.id
    };
  }
  if (state.rps && state.phase === 'RPS') {
    const choice = state.rps.choices[uid];
    view.rps = { ...state.rps, choices: choice ? { [uid]: choice } : {} };
  }
  delete view.drawAnimationResume;
  delete view.aiDecisionLogs;
  delete view.aiUsedSkills;
  delete (view as GameState & { activeContinuousEffectLogKeys?: unknown }).activeContinuousEffectLogKeys;
  view.pendingResolutions = [];
  view.triggeredEffectsQueue = [];
  return view;
}
