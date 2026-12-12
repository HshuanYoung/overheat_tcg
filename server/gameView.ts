import type { Card, EffectQuery, GameState, PlayerState } from '../src/types/game';

function hasSeat(ids: string[] | undefined, uid: string) {
  return !!uid && !!ids?.some(id => id?.toString() === uid);
}

function isRegisteredSpectator(state: GameState, uid: string) {
  return (state.mode === 'friend' || state.mode === 'bugCup' || state.mode === 'sandbox')
    && hasSeat(state.spectatorIds, uid) && !hasSeat(state.playerIds, uid);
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

// Local activation checks need the owner's deck composition, never its draw order.
// A search or an explicit reveal gets its ordered cards from the server separately.
function unorderedDeck(player: PlayerState) {
  return [...player.deck].sort((a, b) => a.gamecardId.localeCompare(b.gamecardId));
}

function opponentView(player: PlayerState, showHand: boolean): PlayerState {
  return {
    ...player,
    hand: showHand || player.isHandPublic ? player.hand : player.hand.map(faceDown),
    deck: unorderedDeck(player).map(faceDown),
    exile: player.exile.map(card => card.displayState === 'FRONT_FACEDOWN' ? faceDown(card) : card),
    erosionBack: player.erosionBack.map(card => card && faceDown(card)),
    mulliganReveal: undefined
  };
}

/** Project a detached snapshot. Keep private choices and engine continuations off other sockets. */
export function gameViewForViewer(state: GameState, uid: string): GameState | undefined {
  if (!canReceiveGameState(state, uid)) return;
  const spectator = isRegisteredSpectator(state, uid);
  const controlsDebug = state.debugMode?.enabled && state.debugMode.controllerUid === uid;
  const view = { ...state, players: { ...state.players } };
  for (const [owner, player] of Object.entries(view.players)) {
    if (controlsDebug) continue;
    view.players[owner] = owner === uid
      ? { ...player, deck: unorderedDeck(player) }
      : opponentView(player, spectator);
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
  delete (view as GameState & { activeContinuousEffectLogKeys?: unknown }).activeContinuousEffectLogKeys;
  view.pendingResolutions = [];
  view.triggeredEffectsQueue = [];
  return view;
}
