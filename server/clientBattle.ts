import type { GameState } from '../src/types/game';
import { preparePayment, validateClientChoice, webClientTurn, webSpectatorView } from '../native/full/driver';
import { isRegisteredSpectator, spectatorEvents, spectatorHandsOpen } from './gameView';
import { ServerGameService as rules } from './ServerGameService';
import { webSession } from './ai/webPolicy';
import { cinemaLocked, getActiveTimerPlayerUid, getDefaultTurnTime, getRuntimeTimedState } from './gameTime';
import { duelPetId } from './duelPets';

type ClientInput = { revision: number; ids: number[] };
type ProjectedView = ReturnType<typeof webClientTurn>['view'];
type ClientReply = { view: ReturnType<typeof withClocks> } | { action: string; payload: any };
const stale = '操作已过期，请按当前局面重新选择。';

function waiting(state: GameState) {
  if (state.pendingQuery) return false;
  return !!(state.isResolvingStack || state.currentProcessingItem || state.drawAnimationResume ||
    (state.phase === 'COUNTERING' && !state.priorityPlayerId));
}

// A sandbox file can start between the usual automatic end-of-turn steps.
// The same condition gates the displayed command and its server execution.
export function sandboxEndStep(state: GameState, uid: string) {
  if (state.mode !== 'sandbox' || state.gameStatus === 2 || state.pendingQuery || waiting(state) ||
      state.counterStack.length || state.playerIds[state.currentTurnPlayer] !== uid || !state.players[uid]?.isTurn) return false;
  return state.phase === 'DECLARE_END' || state.phase === 'END' ||
    (state.phase === 'DISCARD' && state.players[uid].hand.length <= 6);
}

// Identify a decision independent of clock ticks, duplicate acknowledgements,
// and the other seat's simultaneous, private RPS and mulligan decisions.
function decision(state: GameState, uid: string) {
  return JSON.stringify([
    state.turnCount, state.phase, state.currentTurnPlayer, state.gameStatus, waiting(state),
    state.pendingQuery?.id, state.pendingQuery?.playerUid, state.priorityPlayerId,
    state.battleState?.battleId, state.battleState?.askConfront,
    state.rps?.round, state.rps?.choices[uid], state.firstPlayerChoice?.chooserUid,
    state.players[uid].mulliganDone, state.passCount, state.currentConfrontationChainId,
    state.counterStack.map(item => [item.type, item.timestamp, item.card?.gamecardId]),
    state.stackResolutions?.at(-1)?.id,
  ]);
}

function withClocks(state: GameState, uid: string, other: string, view: ProjectedView, watching = false) {
  const now = Date.now();
  const timers = getRuntimeTimedState(state, now);
  const seats = [uid, other];
  const names = state.mode === 'match' ? state.participantNames : undefined;
  const players = seats.map((id, side) => ({ ...view.players[side], uid: id,
    displayName: names?.[id] || state.players[id].displayName,
    petId: duelPetId(state.players[id].petId),
    timeRemaining: timers[id]?.timeRemaining ?? getDefaultTurnTime(state) }));
  const strategy = watching ? 'AUTO' : state.players[uid].confrontationStrategy || 'AUTO';
  let timerOwner = -1;
  const setup = state.phase === 'RPS' ? state.rps : state.phase === 'FIRST_PLAYER_CHOICE' ? state.firstPlayerChoice : null;
  if (!view.done) {
    if (watching && (setup || state.phase === 'MULLIGAN')) {
      // An observer has no setup deadline of their own.
      timerOwner = -1;
    } else if (setup && view.step !== 'waiting') {
      timerOwner = 0;
      players[0].timeRemaining = Math.max(0, setup.timeoutMs - (now - setup.startedAt));
    } else if (state.phase === 'MULLIGAN') {
      timerOwner = state.players[uid].mulliganDone ? -1 : 0;
    } else {
      timerOwner = seats.indexOf(getActiveTimerPlayerUid(state) || '');
    }
  }
  return { ...view, cinema: { ...view.cinema, now }, players, strategy, timerOwner, watching,
    openHands: spectatorHandsOpen(state) };
}

/**
 * One instance per authenticated socket. Only opaque menu numbers cross the
 * wire. Rebuild and validate against the locked server state for each input.
 * No socket, menu, private selections or extra timers enter the saved match.
 */
export class ClientBattle {
  private scope = '';
  private window = '';
  private signature = '';
  private revision = 0;
  private ids: Record<string, number> = {};
  private nextId = 0;
  private payment: { id: string } | null = null;
  private crystal: string | undefined;

  private resetMenu() {
    this.payment = null;
    this.crystal = undefined;
  }

  private project(state: GameState, uid: string) {
    const other = state.playerIds?.find(id => id && id !== uid);
    if (!uid || !other || !state.playerIds.includes(uid) || !state.players?.[uid] || !state.players[other] ||
        !state.phase || state.phase === 'INIT' || state.status === 'WAITING') return null;
    const scope = JSON.stringify([state.gameId, uid, other]);
    if (scope !== this.scope) {
      this.scope = scope;
      this.ids = {};
      this.nextId = 0;
      this.window = '';
    }
    const current = decision(state, uid);
    if (current !== this.window) {
      this.window = current;
      this.resetMenu();
    }

    const session = Object.assign(webSession(state, uid), {
      ids: { ...this.ids }, nextId: this.nextId, payment: this.payment,
      crystal: this.crystal, waiting: waiting(state),
    });
    const { m, view } = webClientTurn(session);
    if (m && sandboxEndStep(state, uid)) {
      const next = { step: 'continue', prompt: '继续处理回合结束。', action: '', min: 0, max: 0,
        options: [], buttons: [{ id: 1007, label: '继续', kind: 'pass' }] };
      Object.assign(m, next, { entries: {} });
      Object.assign(view, next);
    }
    if (state.phase === 'DECLARE_END') view.phase = '结束宣言';
    this.ids = session.ids;
    this.nextId = session.nextId;
    // A card can enter play and resolve in one frame without changing the
    // waiting seat's phase or menu. Include the public board before injecting
    // clocks so a clock-only refresh does not discard a multi-target draft.
    view.suggested = [];
    const signature = JSON.stringify([scope, current, view.players, view.chain, view.attackers, view.defender,
      view.pending, view.buttons, view.options, view.step, view.min, view.max, view.prompt, view.action,
      view.winner, view.reason, state.players[uid].confrontationStrategy, m?.entries,
      view.payment, view.mulliganHand, view.timing, this.payment, this.crystal, state.cinema?.lastSeq]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.revision++;
    }
    view.revision = this.revision;
    return { session, m, view: withClocks(state, uid, other, view), other };
  }

  view(state: GameState, uid: string) {
    if (state.mode === 'friend' && isRegisteredSpectator(state, uid)) {
      const [a, b] = state.playerIds;
      if (!a || !b || !state.players?.[a] || !state.players[b] || !state.phase ||
          state.phase === 'INIT' || state.status === 'WAITING') return null;
      const scope = JSON.stringify(['observer', state.gameId, uid, a, b]);
      if (this.scope !== scope) {
        this.scope = scope;
        this.ids = {};
        this.nextId = 0;
        this.window = '';
        this.resetMenu();
      }
      // A/B are the actual participants. The observer has no player state,
      // menu, control session or private query, even when both hands are open.
      const session = Object.assign(webSession(state, a), { ids: { ...this.ids }, nextId: this.nextId });
      const view = webSpectatorView(session, spectatorHandsOpen(state));
      this.ids = session.ids;
      this.nextId = session.nextId;
      view.events = spectatorEvents(state);
      const signature = JSON.stringify([scope, state.openHands, view, state.cinema?.lastSeq]);
      if (this.signature !== signature) {
        this.signature = signature;
        this.revision++;
      }
      view.revision = this.revision;
      return withClocks(state, a, b, view, true);
    }
    return this.project(state, uid)?.view ?? null;
  }

  command(state: GameState, uid: string, input: ClientInput): ClientReply {
    if (!state.playerIds.includes(uid)) throw Error('观战席不能操作对局。');
    const isSurrender = Array.isArray(input?.ids) && input.ids.length === 1 && input.ids[0] === 9999;
    if (!isSurrender && cinemaLocked(state)) throw Error('对局演出尚未结束');
    if (!isSurrender && (!this.signature || input?.revision !== this.revision)) throw Error(stale);
    const turn = this.project(state, uid);
    if (!turn || turn.view.done || (!isSurrender && turn.view.revision !== input.revision)) throw Error(stale);
    const { m, session, other } = turn;
    const ids = input.ids;
    if (!Array.isArray(ids) || (!isSurrender && ids.length > Math.max(1, m?.options.length || 0)) ||
        !ids.every(Number.isSafeInteger)) throw Error('选择无效');
    const first = ids[0];
    const submit = (action: string, payload: any = {}): ClientReply => {
      this.signature = ''; // Consume once, including on a delayed or duplicate packet.
      if (action !== 'SET_CONFRONTATION_STRATEGY') this.resetMenu();
      return { action, payload };
    };
    const local = (): ClientReply => ({ view: this.view(state, uid)! });
    if (isSurrender) return submit('SURRENDER');
    if (ids.length === 1 && first >= 1013 && first <= 1015) {
      return submit('SET_CONFRONTATION_STRATEGY', { strategy: ['ON', 'AUTO', 'OFF'][first - 1013] });
    }
    if (!m) throw Error('请等待对手操作或结算完成。');
    validateClientChoice(m, ids);
    const values = ids.map(id => m.entries[id]?.value);
    if (first === 1006) {
      this.resetMenu();
      return local();
    }
    if (m.step === 'rps') return submit('RPS_CHOICE', { choice: ['ROCK', 'PAPER', 'SCISSORS'][first - 1010] });
    if (m.step === 'order') return submit('CHOOSE_FIRST_PLAYER', { firstPlayerUid: first === 1001 ? uid : other });
    if (m.step === 'mulligan') return submit('MULLIGAN', values);
    if (m.step === 'payment') {
      const paymentSelection = preparePayment(session, m, values);
      if (!paymentSelection) {
        this.crystal = session.crystal;
        return local();
      }
      if (this.payment) return submit('PLAY_CARD', { cardId: this.payment.id, paymentSelection });
      return submit('SUBMIT_QUERY_CHOICE', { queryId: state.pendingQuery!.id, selections: [JSON.stringify(paymentSelection)] });
    }
    if (state.pendingQuery) return submit('SUBMIT_QUERY_CHOICE', { queryId: state.pendingQuery.id, selections: values });
    if (m.step === 'erosion') return submit('EROSION_CHOICE', { choice: values.length ? 'C' : 'A', selectedCardId: values[0] });
    if (m.step === 'discard') return submit('DISCARD', { cardId: values[0] });
    if (m.step === 'attack' && m.entries[first]?.command === 'attack') {
      return submit('ATTACK', { attackerIds: values, isAlliance: values.length === 2 });
    }
    if (m.step === 'defense') return submit('DEFEND', { defenderId: values[0], battleId: state.battleState?.battleId });
    if (state.phase === 'SHENYI_CHOICE') return submit(first === 1008 ? 'CONFIRM_SHENYI' : 'DECLINE_SHENYI');
    if (first === 1003) return submit('END_PHASE', 'DECLARE_BATTLE');
    if (first === 1004) return submit('END_PHASE', 'RETURN_MAIN');
    if (first === 1005) return submit('END_PHASE', 'DECLARE_END');
    if (first === 1007) {
      if (state.phase === 'COUNTERING') return submit('PASS_CONFRONTATION');
      if (state.phase === 'DAMAGE_CALCULATION') return submit('RESOLVE_DAMAGE');
      if (state.phase === 'BATTLE_FREE') return submit('END_PHASE',
        state.battleState?.askConfront ? 'DECLINE_CONFRONTATION' : 'PROPOSE_DAMAGE_CALCULATION');
      return submit('END_PHASE', null);
    }
    const entry = m.entries[first];
    if (entry?.command === 'activate') {
      return submit('ACTIVATE_EFFECT', { cardId: entry.value.id, effectIndex: entry.value.index });
    }
    if (entry?.command === 'play') {
      const card = rules.findCardById(session.game, entry.value)!;
      const targetsFirst = card.type === 'STORY' && card.effects.some(e => rules.hasPreselectTargetSpec(e));
      if (!targetsFirst && rules.getEffectivePlayCost(session.game.players.A, card, session.game) !== 0) {
        this.payment = { id: entry.value };
        return local();
      }
      return submit('PLAY_CARD', { cardId: entry.value, paymentSelection: {} });
    }
    throw Error('当前不能执行此操作。');
  }
}
