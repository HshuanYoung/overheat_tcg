// Portable inference for the local trainer. This module must never receive a
// GameState, a menu's private entries, deck order or an opponent's hand.
export const LOCAL_POLICY_FORMAT = 'overheat-policy-v2';
export const LOCAL_POLICY_WIDTH = 16;
const MAX_CANDIDATES = 64;
const SUGGESTED_BIAS = 0.18;

type Face = {
  id: number; cardId?: number; kind?: string; owner?: number; zone?: string;
  type?: string; power?: number; damage?: number; cost?: number; color?: string;
  colors?: string[]; colorReq?: Record<string, number>; faction?: string; desc?: string;
  fresh?: boolean; exhausted?: boolean; noAlliance?: boolean; blocked?: boolean;
  rush?: boolean; feijing?: boolean; godMark?: boolean; source?: string; answer?: string;
  tapMin?: number; tapValue?: number;
};
type Board = {
  deck_count: number; hand_count: number; grave_count: number; back_count: number;
  goddess: boolean; hand: Face[]; front: Face[]; items: Face[]; units: Face[];
};
export type LocalPolicyView = {
  done: boolean; actor: number; active: number; turn: number; players: Board[];
  step: string; min: number; max: number; suggested: number[]; options: Face[];
  buttons: { id: number; kind: string }[]; chain: Face[]; attackers: number[];
  defender: number; pending?: Face | null; tapCount?: number; tapLimit?: number;
};
export type LocalPolicyModel = {
  format: typeof LOCAL_POLICY_FORMAT; width: number; features: string[];
  updates: number; weights: number[];
};

const boardKeys = ['deck', 'hand', 'grave', 'front', 'back', 'goddess', 'items',
  'units', 'ready', 'total_power', 'blocker_power', 'ready_damage'];
const moves = ['swap', 'recover', 'play', 'activate', 'attack', 'defend', 'discard', 'battle', 'end', 'pass'];
const types = ['UNIT', 'ITEM', 'STORY'];
const colors = ['RED', 'GREEN', 'BLUE', 'WHITE', 'YELLOW'];
const flags = ['rush', 'feijing', 'godMark', 'fresh', 'exhausted'] as const;
const cues = {
  draw: ['抽', '加入手牌'], removal: ['破坏', '放逐', '返回', '卡组底'],
  buff: ['力量+', '伤害+', '/+', '获得【速攻】', '重置'], disable: ['不能', '无效', '力量-', '伤害-'],
  summon: ['放置到战场', '放置在战场', '放置在单位区', '置入单位区'],
  protect: ['防止', '不会', '免疫'], damage: ['点伤害', '造成伤害', '受到伤害'], exhaust: ['横置'],
};
const sources = ['DECK', 'HAND', 'UNIT', 'ITEM', 'GRAVE', 'EROSION_FRONT', 'EXILE'];
export const LOCAL_POLICY_FEATURES = Object.freeze([
  ...['self', 'opp'].flatMap(side => boardKeys.map(key => side + '_' + key)),
  'turn', 'own_turn', 'hand_units', 'hand_crystals', 'stack_size',
  'attack_power', 'attack_damage', 'defense_power', ...moves.map(m => 'move_' + m),
  'empty', 'selected_count', 'alliance', 'from_hand', 'from_erosion',
  ...types.map(t => 'type_' + t), ...colors.map(c => 'color_' + c), ...flags,
  'mean_cost', 'color_required', 'mean_power', 'mean_damage',
  'lead_power', 'lead_damage', 'allied_color', 'allied_faction',
  'cost_over_capacity', 'combat_margin', 'stronger', 'equal_power',
  ...Object.keys(cues).map(cue => 'effect_' + cue),
  'query', 'optional_query', 'accept', 'decline', 'choice_order',
  'own_target', 'opponent_target', 'target_count', 'choice',
  ...sources.map(source => 'source_' + source),
  'payment', 'crystal', 'tap', 'erosion_cost', 'tap_value', 'payment_remaining',
  'pending_cost', 'pending_power', 'pending_damage', 'pending_ally',
  'pending_draw', 'pending_removal', 'pending_buff', 'pending_disable',
  'color_in_hand', 'faction_in_hand', 'same_as_pending', 'same_faction_as_pending',
]);

export function parseLocalPolicy(raw: unknown): LocalPolicyModel {
  const model = raw as LocalPolicyModel;
  const size = (LOCAL_POLICY_FEATURES.length + 2) * LOCAL_POLICY_WIDTH;
  if (!model || model.format !== LOCAL_POLICY_FORMAT || model.width !== LOCAL_POLICY_WIDTH ||
      !Number.isSafeInteger(model.updates) || model.updates < 0 ||
      !Array.isArray(model.features) || model.features.length !== LOCAL_POLICY_FEATURES.length ||
      !LOCAL_POLICY_FEATURES.every((key, i) => model.features[i] === key) ||
      !Array.isArray(model.weights) || model.weights.length !== size ||
      Array.from(model.weights).some(w => !Number.isFinite(w) || Math.abs(w) > 1e100)) {
    throw new Error('AI 模型格式、特征或参数无效');
  }
  return { format: LOCAL_POLICY_FORMAT, width: LOCAL_POLICY_WIDTH, updates: model.updates,
    features: [...LOCAL_POLICY_FEATURES], weights: [...model.weights] };
}

const blockers = (p: Board) => p.units.filter(c => !c.exhausted && !c.blocked);
const blockerPower = (p: Board) => {
  const list = blockers(p);
  return list.length ? Math.max(...list.map(c => c.power ?? 0)) : 0;
};

function* selections(options: Face[], low: number, high: number) {
  high = Math.min(high, options.length);
  if (low < 0 || low > high) return;
  const sizes = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  if (sizes.length > 2) sizes.splice(1, 0, sizes.pop()!);
  for (const count of sizes) {
    const positions = Array.from({ length: count }, (_, i) => i);
    for (let j = 0; j < MAX_CANDIDATES; j++) {
      yield positions.map(index => options[index].id);
      let i = count - 1;
      while (i >= 0 && positions[i] === options.length - count + i) i--;
      if (i < 0) break;
      positions[i]++;
      for (let k = i + 1; k < count; k++) positions[k] = positions[k - 1] + 1;
    }
  }
}

function* alternatives(v: LocalPolicyView) {
  const { step, options, actor, min, max } = v;
  const me = v.players[actor];
  const buttons = new Map(v.buttons.map(b => [b.kind, b.id]));
  if (step === 'mulligan' || step === 'payment') {
    yield* selections(options, min, max);
  } else if (step === 'query') {
    for (const key of ['accept', 'pass']) if (buttons.has(key)) yield [buttons.get(key)!];
    if (!buttons.size || options.length) yield* selections(options, min, max);
  } else if (['main', 'counter', 'effect'].includes(step)) {
    if (step === 'main' && buttons.has('battle') &&
        me.units.some(c => !c.exhausted && (!c.fresh || c.rush))) yield [buttons.get('battle')!];
    if (step === 'counter' && buttons.has('pass')) yield [buttons.get('pass')!];
    for (const c of options) {
      if ((c.kind === 'play' || c.kind === 'activate') && c.zone !== 'back') yield [c.id];
    }
  } else if (step === 'attack') {
    for (const c of options) yield [c.id];
    if (max >= 2 && blockers(v.players[1 - actor]).length) {
      const allies = options.filter(c => !c.noAlliance);
      for (let gap = 1; gap < allies.length; gap++) {
        for (let i = 0; i < allies.length; i++) yield [allies[i].id, allies[(i + gap) % allies.length].id];
      }
    }
  } else if (['erosion', 'defense', 'discard'].includes(step)) {
    if (!min) yield [];
    if (step === 'erosion' && (me.back_count >= 9 || me.deck_count <= 1)) return;
    if (max >= 1) for (const c of options) yield [c.id];
  }
}

export function localCandidates(v: LocalPolicyView): number[][] {
  if (v.done) return [];
  const unique = new Map<string, number[]>();
  function add(ids: number[]) {
    if (v.step === 'payment' && v.tapCount !== undefined) {
      const cards = v.options.filter(c => ids.includes(c.id));
      if (cards.reduce((n, c) => n + (c.tapMin ?? 1), 0) > v.tapLimit! ||
          cards.reduce((n, c) => n + (c.tapValue ?? 1), 0) < v.tapCount) return;
    }
    unique.set(ids.join(','), [...ids]);
  }
  add(v.suggested);
  for (const move of alternatives(v)) {
    add(move);
    if (unique.size === MAX_CANDIDATES) break;
  }
  return unique.size ? [...unique.values()] : [[...v.suggested]];
}

const sum = (cards: Face[], key: keyof Face) => cards.reduce((n, c) => n + Number(c[key] ?? 0), 0);
function board(p: Board) {
  const ready = p.units.filter(c => !c.exhausted);
  return [p.deck_count / 50, p.hand_count / 6, p.grave_count / 50, p.front.length / 10,
    p.back_count / 10, p.goddess, p.items.length / 6, p.units.length / 6, ready.length / 6,
    sum(p.units, 'power') / 24000, blockerPower(p) / 5000, sum(ready, 'damage') / 16];
}
function visible(c: Face, seat: number) {
  if (c.source === 'DECK') return c.kind === 'query' && c.zone === 'query' && c.cardId === 0;
  if (c.source === 'EROSION_BACK' || c.zone === 'back') return !!c.cardId;
  return (c.zone !== 'hand' && c.source !== 'HAND') || c.owner === seat;
}
export function localFeatures(v: LocalPolicyView, ids: number[]): number[] {
  const seat = v.actor, me = v.players[seat], opp = v.players[1 - seat];
  const options = new Map(v.options.map(c => [c.id, c]));
  const cards = ids.map(id => options.get(id)).filter((c): c is Face => !!c && visible(c, seat));
  const lead = cards[0], color = lead?.color, faction = lead?.faction;
  let move = lead?.kind;
  if (!move && ids.length === 1) move = v.buttons.find(b => b.id === ids[0])?.kind;
  if (!ids.length) move = ({ mulligan: 'swap', erosion: 'recover', defense: 'defend' } as Record<string, string>)[v.step];
  const field = [...me.units, ...opp.units], allies = [...me.units, ...me.items];
  const attackers = field.filter(c => v.attackers.includes(c.id));
  const defender = field.find(c => c.id === v.defender);
  const power = sum(cards, 'power');
  const combat = (move === 'attack' || move === 'defend') && !!cards.length;
  const margin = move === 'attack' ? power - blockerPower(opp)
    : move === 'defend' && cards.length ? power - sum(attackers, 'power') : 0;
  const capacity = Math.max(0, 9 - me.back_count - me.front.length);
  const costGap = move === 'play' ? Math.max(0, (lead?.cost ?? 0) - capacity) : 0;
  const n = cards.length || 1;
  const desc = cards.map(c => c.desc || '').join('\n');
  const query = v.step === 'query', choice = lead?.type === 'CHOICE';
  const pending = v.pending && visible(v.pending, seat) ? v.pending : null;
  const alliedColor = (c: Face) => !!c.colors?.includes(color!);
  const alliedFaction = (c: Face) => !!faction && faction !== '无' && c.faction === faction;
  const values = [
    ...board(me), ...board(opp), v.turn / 20, v.active === seat,
    me.hand.filter(c => c.type === 'UNIT').length / 6, sum(me.hand, 'feijing') / 6,
    v.chain.length / 5, sum(attackers, 'power') / 10000,
    sum(attackers, 'damage') / 8, (defender?.power ?? 0) / 5000,
    ...moves.map(kind => move === kind), !ids.length, cards.length / 4,
    move === 'attack' && cards.length === 2, lead?.zone === 'hand', lead?.zone === 'erosion',
    ...types.map(type => cards.filter(c => c.type === type).length / n),
    ...colors.map(name => cards.filter(c => c.colors?.includes(name)).length / n),
    ...flags.map(flag => sum(cards, flag) / n), sum(cards, 'cost') / n / 6,
    cards.reduce((total, c) => total + Object.values(c.colorReq ?? {}).reduce((a, b) => a + b, 0), 0) / n / 5,
    power / n / 5000, sum(cards, 'damage') / n / 4,
    (lead?.power ?? 0) / 5000, (lead?.damage ?? 0) / 4,
    allies.filter(alliedColor).length / 6, allies.filter(alliedFaction).length / 6,
    costGap / 6, margin / 5000, combat && margin > 0, combat && margin === 0,
    ...Object.values(cues).map(words => words.some(w => desc.includes(w))),
    query, query && v.min === 0, move === 'accept' || lead?.answer === 'accept',
    move === 'pass' || lead?.answer === 'decline',
    query && choice ? v.options.indexOf(lead) / Math.max(1, options.size - 1) : 0,
    cards.filter(c => c.owner === seat).length / n, cards.filter(c => c.owner === 1 - seat).length / n,
    cards.length / Math.max(1, v.max), choice,
    ...sources.map(source => cards.filter(c => c.source === source).length / n),
    v.step === 'payment', move === 'crystal', move === 'tap', move === 'erosion-cost',
    sum(cards, 'tapValue') / 6, (v.tapLimit ?? 0) / 6, (pending?.cost ?? 0) / 6,
    (pending?.power ?? 0) / 5000, (pending?.damage ?? 0) / 4, pending?.owner === seat,
    ...[cues.draw, cues.removal, cues.buff, cues.disable].map(words => words.some(w => pending?.desc?.includes(w))),
    me.hand.filter(alliedColor).length / 6, me.hand.filter(alliedFaction).length / 6,
    !!pending && alliedColor(pending), !!pending && alliedFaction(pending),
  ];
  return values.map(x => Number.isFinite(Number(x)) ? Math.min(1, Math.max(-1, Number(x))) : 0);
}

export function localScores(model: LocalPolicyModel, view: LocalPolicyView, actions = localCandidates(view)) {
  const w = model.weights, inputs = LOCAL_POLICY_FEATURES.length;
  return actions.map((ids, i) => {
    const features = localFeatures(view, ids);
    let score = 0;
    for (let j = 0; j < w.length; j += inputs + 2) {
      let z = 0;
      for (let k = 0; k < inputs; k++) z += w[j + k] * features[k];
      score += Math.tanh(w[j + inputs] + z) * w[j + inputs + 1];
    }
    if (!i && ids.join(',') === view.suggested.join(',')) score += SUGGESTED_BIAS;
    return score;
  });
}

export function chooseLocalAction(model: LocalPolicyModel, view: LocalPolicyView, actions = localCandidates(view)): number[] {
  if (!actions.length) throw new Error('当前没有可执行的 AI 行动');
  if (actions.length === 1) return [...actions[0]];
  const scores = localScores(model, view, actions);
  let best = 0;
  for (let i = 1; i < actions.length; i++) if (scores[i] > scores[best]) best = i;
  return [...actions[best]];
}
