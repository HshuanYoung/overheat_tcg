import type { GameState } from '../../src/types/game';
import { projectCinema } from '../../src/lib/duelCinema';
import { webPolicyPayment, webPolicyTurn } from '../../native/full/driver';
import { ServerGameService as rules } from '../ServerGameService';
import { chooseLocalAction, localCandidates, type LocalPolicyModel } from './localPolicy';
import type { ModelStore } from './modelStore';

const bot = 'BOT_PLAYER';
type Update = (state: GameState) => Promise<void>;
type PolicyTurn = ReturnType<typeof webPolicyTurn>;

// The native driver builds a fresh menu on a detached state. Its two internal
// seat names are never applied to a real game. Physical IDs stay in m.entries
// on the server, and only the projected options in view reach the policy.
export function webSession(state: GameState, viewer = bot) {
  const opponent = state.playerIds.find(id => id !== viewer)!;
  const seat = (value: string) => value === viewer ? 'A' : value === opponent ? 'B' : value;
  const game = JSON.parse(JSON.stringify(state, (k, v) =>
    typeof v === 'string' && /uid$|playerId$|^winnerId$/i.test(k) ? seat(v) : v));
  game.players = { A: game.players[viewer], B: game.players[opponent] };
  if (game.rps) game.rps.choices = { A: game.rps.choices[viewer], B: game.rps.choices[opponent] };
  // Card limit keys contain the owner inline (game_UID_... or turn_N_UID_...).
  game.effectUsage = Object.fromEntries(Object.entries(state.effectUsage || {}).map(([key, count]) =>
    [key.replace(/^(game_|turn_\d+_)(.+?)_(name|instance)_/, (_, prefix, uid, kind) =>
      prefix + seat(uid) + '_' + kind + '_'), count]));
  game.currentTurnPlayer = state.playerIds[state.currentTurnPlayer] === viewer ? 0 : 1;
  game.cinema = projectCinema(state, state.playerIds.indexOf(viewer), true);
  game.playerIds = ['A', 'B'];
  rules.hydrateGameState(game);
  return { version: 1, game, auto: false, practice: '', ids: {}, nextId: 0, events: [], revision: 1,
    payment: null as null | { id: string }, crystal: undefined as string | undefined, menu: '', attempts: {}, turn: game.turnCount };
}

export function fairBotView(state: GameState) {
  const { view } = webPolicyTurn(webSession(state));
  if (view.actor !== 0 || view.players[1].hand.length) throw Error('非机器人行动窗口');
  return view;
}

function validActions({ m, view }: PolicyTurn, state: GameState) {
  if (view.actor !== 0 || view.done || view.players[1].hand.length) throw Error('非机器人行动窗口');
  const used = state.aiUsedSkills?.turn === state.turnCount ? state.aiUsedSkills.keys : [];
  const choices = localCandidates(view).filter(ids => {
    if (ids.includes(9999) || ids.includes(1006) || ids.includes(1009)) return false;
    const button = ids.length === 1 && m.buttons.some((b: { id: number }) => b.id === ids[0]);
    if (!button && (!m.action || ids.length < m.min || ids.length > m.max ||
        ids.some((id, i) => !m.entries[id] || ids.indexOf(id) !== i))) return false;
    const skill = m.entries[ids[0]];
    return skill?.command !== 'activate' || !used.includes(skill.value.id + '/' + skill.value.index);
  });
  for (const button of m.buttons) {
    if (['pass', 'end', 'battle'].includes(button.kind) && !choices.some(c => c[0] === button.id)) {
      choices.push([button.id]);
    }
  }
  return choices;
}

function pick(model: LocalPolicyModel | null, view: any, options: number[][]) {
  if (!options.length) throw Error('没有合法的模型动作');
  // Extra buttons for failed actions are used only for recovery, never to
  // enlarge the model's action set relative to training.
  const candidates = localCandidates(view);
  const scored = options.filter(ids => candidates.some(other =>
    ids.length === other.length && ids.every((n, i) => n === other[i])));
  if (model && scored.length > 1) {
    try {
      const chosen = chooseLocalAction(model, view, scored);
      const action = scored.find(ids => ids.length === chosen.length && ids.every((n, i) => n === chosen[i]));
      if (action) return action;
    } catch { /* engine suggestion on the identical visible menu */ }
  }
  return options[0];
}

export function chooseBotMulligan(state: GameState, store: Pick<ModelStore, 'model'>) {
  const player = state.players[bot];
  if (!state.aiModelId || state.phase !== 'MULLIGAN' || !player || player.mulliganDone) return;
  let cards: string[] = [];
  try {
    const turn = webPolicyTurn(webSession(state));
    const chosen = pick(store.model(state.aiModelId), turn.view, validActions(turn, state));
    cards = chosen.map(id => turn.m.entries[id].value);
  } catch { /* keeping the randomly dealt hand is always legal */ }
  rules.applyMulligan(player, cards);
}

function payment(state: GameState, model: LocalPolicyModel | null, target?: string, initialChoice?: number[]) {
  const session = webSession(state);
  if (target) session.payment = { id: target };
  let turn = webPolicyTurn(session);
  const result: { feijingCardId?: string; exhaustUnitIds?: string[]; erosionFrontIds?: string[] } = {};
  if (turn.m.crystalStep) {
    const [choice] = initialChoice ?? pick(model, turn.view, validActions(turn, state));
    initialChoice = undefined;
    session.crystal = choice ? turn.m.entries[choice].value : '';
    if (session.crystal) result.feijingCardId = session.crystal;
    if (webPolicyPayment(session).left <= 0) return result;
    turn = webPolicyTurn(session);
  }
  const chosen = initialChoice ?? pick(model, turn.view, validActions(turn, state));
  if (chosen.length < turn.m.min || chosen.length > turn.m.max) throw Error('费用无法支付');
  const values = chosen.map(n => turn.m.entries[n].value);
  if (values.length) {
    if (webPolicyPayment(session).cost < 0) result.erosionFrontIds = values;
    else result.exhaustUnitIds = values;
  }
  return result;
}

async function perform(state: GameState, model: LocalPolicyModel | null, menu: any, ids: number[], update?: Update) {
  const [first] = ids;
  const args = ids.map(id => menu.entries[id]?.value);
  if (state.pendingQuery) {
    const query = state.pendingQuery;
    const answer = menu.step === 'payment' ? [JSON.stringify(payment(state, model, undefined, ids))] : args;
    return rules.handleQueryChoice(state, bot, query.id, answer, update);
  }
  if (menu.step === 'erosion') return rules.handleErosionChoice(state, bot, args.length ? 'C' : 'A', args[0]);
  if (menu.step === 'discard') return rules.discardCard(state, bot, args[0]);
  if (state.phase === 'SHENYI_CHOICE') return rules.advancePhase(state, first === 1008 ? 'CONFIRM_SHENYI' : 'DECLINE_SHENYI', bot, update);
  if (first === 1003) return rules.advancePhase(state, 'DECLARE_BATTLE', bot, update);
  if (first === 1004) return rules.advancePhase(state, 'RETURN_MAIN', bot, update);
  if (first === 1005) return rules.advancePhase(state, 'DECLARE_END', bot, update);
  if (first === 1007) {
    if (state.phase === 'COUNTERING') return rules.passConfrontation(state, bot, update);
    if (state.phase === 'BATTLE_FREE') {
      return rules.advancePhase(state, state.battleState?.askConfront ? 'DECLINE_CONFRONTATION' : 'PROPOSE_DAMAGE_CALCULATION', bot, update);
    }
    return rules.advancePhase(state, undefined, bot, update);
  }
  if (menu.step === 'attack' && menu.entries[first]?.command === 'attack') {
    return rules.declareAttack(state, bot, args, args.length === 2, undefined, false, update);
  }
  if (menu.step === 'defense') return rules.declareDefense(state, bot, args[0]);
  const entry = menu.entries[first];
  if (entry?.command === 'play') {
    const card = rules.findCardById(state, args[0])!;
    const preselect = card.type === 'STORY' && card.effects.some(e => rules.hasPreselectTargetSpec(e));
    const required = !preselect && rules.getEffectivePlayCost(state.players[bot], card, state) !== 0;
    const pay = required ? payment(state, model, args[0]) : {};
    return rules.playCard(state, bot, args[0], pay, undefined, required ? { paymentSelectionResolved: true } : undefined);
  }
  if (entry?.command === 'activate') {
    const { id, index } = entry.value;
    if (state.aiUsedSkills?.turn !== state.turnCount) state.aiUsedSkills = { turn: state.turnCount, keys: [] };
    state.aiUsedSkills.keys.push(id + '/' + index);
    return rules.activateEffect(state, bot, id, index);
  }
  throw Error('未支持的行动');
}

// The timer, socket callback and reconnect can all ask the bot to act. Only
// proceed if this snapshot still belongs to its decision window.
export function fairBotReady(state: GameState) {
  if (state.gameStatus === 2 || !state.players[bot] || !state.aiModelId) return false;
  if (state.pendingQuery) return state.pendingQuery.playerUid === bot;
  if (state.isResolvingStack || state.currentProcessingItem || state.drawAnimationResume) return false;
  const active = state.playerIds[state.currentTurnPlayer] === bot;
  switch (state.phase) {
    case 'INIT': case 'FIRST_PLAYER_CHOICE': case 'RPS': case 'MULLIGAN': return false;
    case 'COUNTERING': return state.priorityPlayerId === bot;
    case 'SHENYI_CHOICE': return (state.pendingShenyi?.playerUid || state.priorityPlayerId) === bot;
    case 'DEFENSE_DECLARATION': return !active;
    case 'DAMAGE_CALCULATION': return !!state.battleState;
    case 'BATTLE_FREE': return state.battleState?.askConfront === 'ASKING_OPPONENT' ? !active : active;
    default: return active;
  }
}

export async function playFairBot(state: GameState, store: Pick<ModelStore, 'model'>, update?: Update) {
  if (!fairBotReady(state) || rules.isVisualAnimationPending(state)) return;
  if (!state.pendingQuery) {
    if (state.phase === 'DAMAGE_CALCULATION') { await rules.resolveDamage(state); return; }
    if (state.phase === 'DECLARE_END' || state.phase === 'END' ||
      (state.phase === 'DISCARD' && state.players[bot].hand.length <= 6)) {
      // Sandbox positions can start at either side of the end-of-turn
      // trigger, including a discard window with no excess cards.
      await rules.executeEndPhase(state, state.players[bot], state.phase !== 'DECLARE_END', update);
      return;
    }
  }
  const model = store.model(state.aiModelId!);
  const turn = webPolicyTurn(webSession(state));
  const available = validActions(turn, state);
  // A cost or script can reject a suggested action. Commit only moves accepted
  // by the Web rules, and never retry after a visual state was sent to users.
  const original = JSON.stringify(state);
  while (available.length) {
    const ids = pick(model, turn.view, available);
    available.splice(available.indexOf(ids), 1);
    let emitted = false;
    try {
      await perform(state, model, turn.m, ids, update && (async next => { emitted = true; await update(next); }));
      return;
    } catch (err) {
      if (emitted) throw err;
      for (const key of Object.keys(state)) delete (state as any)[key];
      Object.assign(state, JSON.parse(original));
      rules.hydrateGameState(state);
    }
  }
  // Skipping a mandatory resolution can waive a cost. If even passing and
  // declining are unavailable, take the same legal exit offered to a human.
  state.logs.push('[人机] 无法完成当前选择，已尝试所有可用的公平动作。');
  await rules.surrender(state, bot);
}
