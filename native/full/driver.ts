// Offline entry point shared by Node and the native Lua rules host.
// State and gamecardIds stay private. An action can only reference the current menu.
import { ServerGameService } from '../../server/ServerGameService';
import { SERVER_CARD_LIBRARY } from '../../server/card_loader';
import { cardHasEffectiveColor } from '../../src/lib/effectiveColors';

const web: any = ServerGameService;
const seats = ['A', 'B'];
const zones = ['unitZone', 'itemZone', 'hand', 'grave', 'exile', 'erosionFront', 'erosionBack'];
const locations = ['UNIT', 'ITEM', 'HAND', 'GRAVE', 'EXILE', 'EROSION_FRONT', 'EROSION_BACK'];
const names = ['unit', 'item', 'hand', 'grave', 'exile', 'erosion', 'back'];
const phases: any = {
  FIRST_PLAYER_CHOICE: '决定先后手', MULLIGAN: '换牌', START: '开始阶段', DRAW: '抽牌阶段',
  EROSION: '侵蚀阶段', MAIN: '主要阶段', BATTLE_DECLARATION: '攻击宣言', DEFENSE_DECLARATION: '防御宣言',
  BATTLE_FREE: '战斗自由阶段', COUNTERING: '对抗', DISCARD: '手牌调整', END: '回合结束',
  DAMAGE_CALCULATION: '伤害计算', BATTLE_END: '战斗结束', SHENYI_CHOICE: '神依'
};
let session: any = null;

function check(valid: any, message: string) {
  if (!valid) throw new Error(message);
}
function live(cards: any[]) { return cards.filter(c => !!c); }
function owner(uid: string) { return uid === 'B' ? 1 : 0; }
function rng() {
  return (globalThis as any).__getRng ? (globalThis as any).__getRng() : 0;
}
function restoreRng(value: number) {
  if ((globalThis as any).__setRng) (globalThis as any).__setRng(value);
}
function event(s: any, message: string, side?: number, announcement?: string) {
  s.events.push(message);
  if (s.events.length > 50) s.events.shift();
  // Only explicit public announcements travel to a room. Never forward the
  // offline history, query text, card names or the engine's diagnostic logs.
  if (!s.auto && side !== undefined && announcement) {
    if (!s.announcements) s.announcements = [];
    s.announcements.push({ side, announcement });
    if (s.announcements.length > 50) s.announcements.shift();
  }
}
function numberFor(s: any, uuid: string) {
  if (!uuid) return 0;
  if (!s.ids[uuid]) {
    s.nextId++;
    // Keep command and query IDs disjoint from all physical cards.
    if (s.nextId === 1000) s.nextId = 100000;
    s.ids[uuid] = s.nextId;
  }
  return s.ids[uuid];
}
function face(s: any, card: any, side: number, zone: string): any {
  const id = card.gamecardId ? numberFor(s, card.gamecardId) : 0;
  const descriptions: string[] = [];
  for (const effect of card.effects || []) {
    if (effect.description && !descriptions.includes(effect.description)) descriptions.push(effect.description);
  }
  const colors = [card.color || 'NONE'];
  for (const color of [...(card.temporaryExtraColors || []), ...(card.persistentExtraColors || [])]) {
    if (!colors.includes(color)) colors.push(color);
  }
  return {
    id, cardId: id, ref: card.id, uniqueId: card.uniqueId || card.id + ':' + card.rarity,
    name: card.fullName || card.id, desc: descriptions.join('\n'), type: card.type, zone, owner: side,
    power: card.power || 0, damage: card.damage || 0, cost: card.acValue || 0,
    color: card.color || 'NONE', colors, colorReq: { ...(card.colorReq || {}) }, faction: card.faction || '',
    rarity: card.rarity || '', pack: card.cardPackage || '', godMark: !!card.godMark, rush: !!card.isrush,
    feijing: !!card.feijingMark, exhausted: !!card.isExhausted, fresh: !!s && card.playedTurn === s.game.turnCount,
    blocked: !!s && card.data?.cannotDefendTurn === s.game.turnCount, usable: false
  };
}
function catalog() {
  const cards: any[] = [];
  for (const key of Object.keys(SERVER_CARD_LIBRARY).sort()) {
    const card = SERVER_CARD_LIBRARY[key];
    if (card.uniqueId === key) {
      const entry = face(null, card, 0, 'catalog');
      entry.id = cards.length + 1;
      cards.push(entry);
    }
  }
  return { cards, error: '' };
}
function defaultDeck() {
  const cards: string[] = [];
  const printings = ['103090422:C','103090327:SR','103000081:C','104000175:U','102000092:U',
    '102050144:R','102050085:U','103000493:PR','205110041:U','102050240:C','103000215:C',
    '103090253:U','104010219:C','105110224:C','105110348:C'];
  for (let i = 0; i < printings.length; i++) {
    const count = i < 8 ? 3 : i === 8 ? 2 : 4;
    for (let j = 0; j < count; j++) cards.push(printings[i]);
  }
  return cards;
}
function deck(refs: string[]) {
  check(Array.isArray(refs) && refs.length === 50, '卡组必须恰好包含 50 张卡');
  const cards: any[] = [];
  for (const ref of refs) {
    const c: any = SERVER_CARD_LIBRARY[ref];
    check(c && (c.uniqueId === ref || c.id === ref), '卡库内没有这张卡 ' + ref);
    // Match the practice and sandbox constructors, including old cards whose
    // scripts have power but do not provide a separate basePower field.
    cards.push({ ...c, colorReq: { ...c.colorReq }, baseColorReq: { ...c.colorReq },
      basePower: c.basePower ?? c.power, baseDamage: c.baseDamage ?? c.damage,
      baseAcValue: c.baseAcValue ?? c.acValue, baseIsrush: c.baseIsrush ?? c.isrush,
      baseAnnihilation: c.baseAnnihilation ?? c.isAnnihilation, baseShenyi: c.baseShenyi ?? c.isShenyi,
      baseHeroic: c.baseHeroic ?? c.isHeroic, baseGodMark: c.baseGodMark ?? c.godMark,
      baseCanAttack: c.baseCanAttack ?? c.canAttack ?? true,
      baseCanActivateEffect: c.baseCanActivateEffect ?? c.canActivateEffect ?? true });
  }
  const result = web.validateDeck(cards);
  check(result.valid, result.error || '非法卡组');
  return cards;
}
function chooseOrder(s: any, first: boolean) {
  const g = s.game;
  g.phase = 'MULLIGAN';
  g.currentTurnPlayer = first ? 0 : 1;
  g.players.A.isFirst = first;
  g.players.B.isFirst = !first;
  event(s, first ? '我方先手。' : '对手先手。', g.currentTurnPlayer, '先手。');
}
async function start(request: any) {
  const refs = request.deck || defaultDeck();
  const g = await web.createMatchGameState('A', deck(refs), 'B', deck(request.opponent || refs));
  const s: any = { version: 1, game: g, auto: request.auto !== false, practice: request.practice || '',
    ids: {}, nextId: 0, events: [], revision: 1, payment: null, menu: '', attempts: {}, turn: 0 };
  g.skipResolutionDelay = true;
  g.phase = 'FIRST_PLAYER_CHOICE';
  for (const uid of seats) {
    const p = g.players[uid];
    p.displayName = uid === 'A' ? '我方' : '对手';
    p.confrontationStrategy = 'ON';
    p.mulliganDone = false;
  }
  // An explicit one-card exercise swaps two positions after dealing. Ordinary
  // matches and the AI never request or receive a preferred starting hand.
  if (s.practice) {
    const p = g.players.A;
    const handAt = p.hand.findIndex((c: any) => c.uniqueId === s.practice);
    const deckAt = p.deck.findIndex((c: any) => c.uniqueId === s.practice);
    check(handAt >= 0 || deckAt >= 0, '练习卡不在这副卡组中');
    const pile = handAt >= 0 ? p.hand : p.deck;
    const index = handAt >= 0 ? handAt : deckAt;
    const chosen = pile[index];
    pile[index] = p.hand[0];
    pile[index].cardlocation = handAt >= 0 ? 'HAND' : 'DECK';
    p.hand[0] = chosen;
    chosen.cardlocation = 'HAND';
    event(s, '单卡演练，起手包含「' + chosen.fullName + '」。');
  }
  if (request.order === 'first' || request.order === 'second' || typeof request.first === 'boolean') {
    chooseOrder(s, request.order ? request.order === 'first' : request.first);
  }
  return s;
}
function acting(g: any) {
  if (g.pendingQuery) return owner(g.pendingQuery.playerUid);
  if (g.phase === 'FIRST_PLAYER_CHOICE') return 0;
  if (g.phase === 'MULLIGAN') return g.players.A.mulliganDone ? 1 : 0;
  if (g.phase === 'COUNTERING') return owner(g.priorityPlayerId);
  if (g.phase === 'DEFENSE_DECLARATION') return 1 - g.currentTurnPlayer;
  if (g.phase === 'SHENYI_CHOICE' && g.pendingShenyi?.playerUid) return owner(g.pendingShenyi.playerUid);
  return g.currentTurnPlayer;
}
function availableAttackers(g: any, p: any) {
  if (g.turnCount === 1 || web.isPlayerAttackLockedThisTurn(g, p.uid)) return [];
  const forced = web.getForcedAttackUnits(g, p.uid);
  if (forced.length) return forced;
  return live(p.unitZone).filter((c: any) =>
    web.canExhaustForDeclaration(c, g) && c.canAttack !== false && !c.battleForbiddenByEffect &&
    c.data?.cannotAttackThisTurn !== g.turnCount && !(c.data?.cannotAttackOrDefendUntilTurn >= g.turnCount) &&
    (c.isrush || c.playedTurn !== g.turnCount));
}
function actionId(m: any, physical: number) {
  if (physical && !m.entries[physical]) return physical;
  return 10000 + m.options.length;
}
function option(m: any, card: any, command: string, value: any) {
  const id = actionId(m, card.id);
  card.id = id;
  card.kind = command;
  m.options.push(card);
  m.entries[id] = { command, value };
}
function button(m: any, id: number, label: string, kind: string) {
  m.buttons.push({ id, label, kind });
}
function stage(m: any, step: string, prompt: string, action: string, min: number, max: number) {
  m.step = step;
  m.prompt = prompt;
  m.action = action;
  m.min = min;
  m.max = max;
}
function addCards(m: any, s: any, cards: any[], zone: string, command: string) {
  for (const c of cards) option(m, face(s, c, m.actor, zone), command, c.gamecardId);
}
function choice(label: string, desc: string, side: number) {
  return { id: 0, cardId: 0, name: label, desc, zone: 'choice', owner: side, type: 'CHOICE', ref: '', uniqueId: '',
    power: 0, damage: 0, cost: 0, color: 'NONE', colors: [], exhausted: false, fresh: false, usable: true, feijing: false };
}
function queryMenu(m: any, s: any, q: any) {
  stage(m, 'query', q.description || q.title || '选择效果的处理方式', q.title || '确认选择', q.minSelections ?? 1, q.maxSelections ?? 1);
  m.query = q.callbackKey;
  if (q.type === 'ASK_TRIGGER' && !q.options?.length) {
    option(m, choice('发动效果', q.description || q.title, m.actor), 'query', 'YES');
    option(m, choice('放弃发动', q.description || q.title, m.actor), 'query', 'NO');
  }
  const choices = q.options || [];
  // An authorised search offers cards, not their draw positions. Sort before
  // assigning command numbers, so even those numbers cannot encode deck order.
  const fromDeck = (o: any) => o.source === 'DECK' || o.card?.cardlocation === 'DECK';
  const search = !s.auto && choices.some(fromDeck);
  const options = search ? [...choices].sort((a: any, b: any) => {
    const left = fromDeck(a) ? a.card?.uniqueId || a.card?.id || '' : '';
    const right = fromDeck(b) ? b.card?.uniqueId || b.card?.id || '' : '';
    return left.localeCompare(right);
  }) : choices;
  for (const o of options) {
    if (o.disabled) continue;
    const key = o.selectionId ?? o.id ?? o.value ?? o.card?.gamecardId;
    if (key === undefined) continue;
    const side = o.isMine === false ? 1 - m.actor : m.actor;
    const hidden = !s.auto && (o.source === 'EROSION_BACK' || o.card?.cardlocation === 'EROSION_BACK' ||
      (side !== m.actor && (o.source === 'HAND' || o.card?.cardlocation === 'HAND' || o.card?.displayState === 'FRONT_FACEDOWN')));
    const deckChoice = search && fromDeck(o);
    const card = deckChoice && o.card ? { ...o.card, gamecardId: '' } : o.card;
    const entry = hidden ? choice('背面卡牌 ' + (m.options.length + 1), '', side) :
      card ? face(s, card, side, 'query') : choice(o.label || String(key), o.detail || '', side);
    if (!hidden && !deckChoice) {
      if (o.label) entry.name = o.label;
      if (o.detail) entry.desc = o.detail;
    }
    entry.label = entry.name;
    entry.source = o.source || '';
    option(m, entry, 'query', String(key));
  }
  m.max = Math.min(m.max, m.options.length);
}
function addSkills(m: any, s: any, p: any) {
  const g = s.game;
  for (let z = 0; z < zones.length; z++) {
    const location = locations[z];
    for (const c of live(p[zones[z]])) {
      if (location === 'HAND' && c.type === 'STORY') continue;
      for (let i = 0; i < (c.effects || []).length; i++) {
        const e = c.effects[i];
        if (e.type !== 'ACTIVATE' && e.type !== 'ACTIVATED') continue;
        if (!e.triggerLocation && location !== 'UNIT' && location !== 'ITEM') continue;
        if (!web.checkEffectLimitsAndReqs(g, p.uid, c, e, location).valid) continue;
        // These two zero-cost callbacks only count allies. Do not execute
        // arbitrary cost callbacks during a view: many also spend resources.
        if (c.id === '103000081' || c.id === '102000092') {
          const color = c.id === '103000081' ? 'GREEN' : 'RED';
          if (live(p.unitZone).filter(u => cardHasEffectiveColor(u, color, { player: p, gameState: g })).length < 2) continue;
        }
        const f = face(s, c, m.actor, names[z]);
        f.usable = true;
        f.name += ' · 能力' + (i + 1);
        f.desc = e.description || f.desc;
        option(m, f, 'activate', { id: c.gamecardId, index: i });
      }
    }
  }
  // A card such as 禁足 grants its controller's opponent an explicit action.
  // Never enumerate the other player's hidden zones or ordinary abilities.
  const other = 1 - m.actor;
  const opponent = g.players[seats[other]];
  for (const zone of ['unitZone', 'itemZone']) {
    const location = zone === 'itemZone' ? 'ITEM' : 'UNIT';
    for (const c of live(opponent[zone])) {
      for (let i = 0; i < (c.effects || []).length; i++) {
        const effect = c.effects[i];
        if (!effect.canBeActivatedByOpponent || !web.checkEffectLimitsAndReqs(g, p.uid, c, effect, location).valid) continue;
        const f = face(s, c, other, location === 'ITEM' ? 'item' : 'unit');
        f.usable = true;
        f.name += ' · 对手授予的能力';
        f.desc = effect.description;
        option(m, f, 'activate', { id: c.gamecardId, index: i });
      }
    }
  }
}
function addPlays(m: any, s: any, p: any) {
  const g = s.game;
  const candidates = [...p.hand, ...live(p.erosionFront).filter(c => c.allowPlayFromErosionFront)];
  for (const c of candidates) {
    if (g.phase !== 'MAIN' && c.type !== 'STORY') continue;
    if (!web.canPlayCard(g, p, c).canPlay) continue;
    if (c.id === '205110041' && g.battleState && p.uid !== seats[g.currentTurnPlayer] && !g.battleState.defender) continue;
    const f = face(s, c, m.actor, c.cardlocation === 'HAND' ? 'hand' : 'erosion');
    f.cost = web.getEffectivePlayCost(p, c, g);
    option(m, f, 'play', c.gamecardId);
  }
}
function paymentInfo(s: any, p: any) {
  const g = s.game;
  const q = g.pendingQuery;
  const context = q?.context || {};
  const id = s.payment?.id || context.paymentTargetId || context.targetCardId || context.targetId || context.sourceCardId;
  const c = id ? web.findCardById(g, id) : null;
  const cost = s.payment || (c && context.useEffectiveCardCost)
    ? web.getEffectivePlayCost(p, c, g) : q.paymentCost || 0;
  const color = c?.color || q?.paymentColor;
  const excluded = context.paymentOptions?.excludeExhaustUnitIds || [];
  const ready = live(p.unitZone).filter(u => !excluded.includes(u.gamecardId) &&
    !u.data?.cannotExhaustByEffect && web.canExhaustForDeclaration(u, g));
  const crystals: any[] = [];
  const substitutes: string[] = [];
  if (cost > 0) {
    for (const card of p.hand) {
      if (card.gamecardId === id) continue;
      const replacement = web.canUse204000145AsPaymentSubstitute(card, color, cost, id) ||
        web.canUse205000136AsPaymentSubstitute(card, color, cost, id) ||
        web.canUseStoryPaymentSubstitute(card, c, cost, id);
      if (replacement) substitutes.push(card.gamecardId);
      if (replacement || (card.feijingMark && cardHasEffectiveColor(card, color, { player: p, gameState: g }))) crystals.push(card);
    }
  }
  const capacity = Math.min(p.deck.length, Math.max(0, (p.windProductionTurn === g.turnCount ? 10 : 9)
    - live(p.erosionFront).length - live(p.erosionBack).length));
  const only = c && c.effects?.some((e: any) => e.content === 'ONLY_FEIJING_PAYMENT');
  const crystal = s.crystal;
  const left = crystal ? (substitutes.includes(crystal) ? 0 : Math.max(0, cost - 3)) : cost;
  return { id, c, cost, color, ready, crystals, only, capacity, crystal, left };
}
function paymentMenu(m: any, s: any, p: any) {
  const pay = paymentInfo(s, p);
  if (pay.c) m.pending = face(s, pay.c, m.actor, 'payment');
  if (s.payment || s.crystal !== undefined) button(m, 1006, '重新选择', 'cancel');
  if (pay.cost < 0) {
    const n = -pay.cost;
    stage(m, 'payment', '选择 ' + n + ' 张正面侵蚀支付费用。', '支付侵蚀', n, n);
    addCards(m, s, live(p.erosionFront), 'erosion', 'erosion-cost');
  } else if (s.crystal === undefined && pay.crystals.length) {
    let available = pay.capacity;
    for (const c of pay.ready) available += c.data?.accessTapValue || 1;
    const required = pay.only || available < pay.cost;
    stage(m, 'payment', '费用 ' + pay.cost + '。选择一张菲晶抵 3 费，或使用可替代支付的牌。' +
      (required ? '必须选择。' : '可不选。'), '确认菲晶', required ? 1 : 0, 1);
    addCards(m, s, pay.crystals, 'hand', 'crystal');
    m.crystalStep = true;
  } else {
    const min = Math.max(0, pay.left - pay.capacity);
    const cards = pay.ready.filter((u: any) => (u.data?.accessTapMinValue || 1) <= pay.left);
    const multi = cards.some((u: any) => (u.data?.accessTapValue || 1) > 1);
    stage(m, 'payment', '剩余 ' + pay.left + ' 费。选择要横置的单位，其余费用用正面侵蚀支付。', '确认支付',
      multi && min ? 1 : min, Math.min(cards.length, pay.left));
    addCards(m, s, cards, 'unit', 'tap');
    m.tapCount = min;
  }
}
function menu(s: any) {
  const g = s.game;
  const actor = acting(g);
  const p = g.players[seats[actor]];
  const m: any = { actor, phase: phases[g.phase] || g.phase, step: '', prompt: '', action: '', min: 0, max: 0,
    buttons: [], options: [], entries: {}, pending: null, query: '' };
  if (g.gameStatus === 2) {
    stage(m, 'done', '对局结束', '', 0, 0);
    return m;
  }
  if (s.payment || g.pendingQuery?.type === 'SELECT_PAYMENT') {
    paymentMenu(m, s, p);
    return m;
  }
  if (g.pendingQuery) {
    queryMenu(m, s, g.pendingQuery);
    return m;
  }
  if (s.menu === 'skills') {
    stage(m, 'effect', '选择要发动的能力。', '发动能力', 1, 1);
    addSkills(m, s, p);
    button(m, 1006, '返回', 'cancel');
    return m;
  }
  if (g.phase === 'FIRST_PLAYER_CHOICE') {
    stage(m, 'order', '请选择先手或后手。', '', 0, 0);
    button(m, 1001, '先手', 'first');
    button(m, 1002, '后手', 'second');
  } else if (g.phase === 'MULLIGAN') {
    stage(m, 'mulligan', '选择要换掉的手牌，也可全部保留。', '确认换牌', 0, p.hand.length);
    addCards(m, s, p.hand, 'hand', 'swap');
  } else if (g.phase === 'EROSION') {
    stage(m, 'erosion', '取回一张正面侵蚀，其余送墓并增加一张背面侵蚀。也可不选，全部送墓。', '处理侵蚀', 0, 1);
    addCards(m, s, live(p.erosionFront), 'erosion', 'recover');
  } else if (g.phase === 'MAIN' || g.phase === 'COUNTERING' || g.phase === 'BATTLE_FREE') {
    const main = g.phase === 'MAIN';
    const forced = main && web.getForcedAttackUnits(g, p.uid).length > 0;
    if (!forced) {
      addPlays(m, s, p);
      addSkills(m, s, p);
    }
    stage(m, main ? 'main' : 'counter', forced ? '必须先攻击。' :
      main ? '选择要打出的牌或要发动的能力。' : '可以打出故事或发动能力，也可以放行。',
      m.options.length ? '确认操作' : '', m.options.length ? 1 : 0, m.options.length ? 1 : 0);
    if (main) {
      if (g.turnCount > 1 && !web.isPlayerAttackLockedThisTurn(g, p.uid)) button(m, 1003, '进入战斗', 'battle');
      if (!forced) button(m, 1005, '结束回合', 'end');
    } else button(m, 1007, g.phase === 'BATTLE_FREE' ? '继续战斗' : '放行结算', 'pass');
  } else if (g.phase === 'BATTLE_DECLARATION') {
    const cards = availableAttackers(g, p);
    const forced = web.getForcedAttackUnits(g, p.uid).length > 0;
    stage(m, 'attack', '选择一名攻击者或两名联军，选择顺序决定主攻单位。', cards.length ? '宣言攻击' : '',
      cards.length ? 1 : 0, forced ? 1 : Math.min(2, cards.length));
    addCards(m, s, cards, 'unit', 'attack');
    for (let i = 0; i < cards.length; i++) m.options[i].noAlliance = !!cards[i].data?.cannotAllianceByEffect;
    if (!forced) {
      const probe: any = { actor, options: [], entries: {} };
      addSkills(probe, s, p);
      if (probe.options.length) button(m, 1009, '单位能力', 'skills');
      button(m, 1004, '返回主要阶段', 'main');
      button(m, 1005, '结束回合', 'end');
    }
  } else if (g.phase === 'DEFENSE_DECLARATION') {
    const cards = live(p.unitZone).filter(c => web.canUnitDefendInCurrentBattle(g, c));
    stage(m, 'defense', '选择一个单位防御，也可以不防御。', '确认防御', 0, Math.min(cards.length, 1));
    addCards(m, s, cards, 'unit', 'defend');
  } else if (g.phase === 'DISCARD') {
    stage(m, 'discard', '手牌超过六张，选择一张舍弃。', '舍弃手牌', 1, 1);
    addCards(m, s, p.hand, 'hand', 'discard');
  } else if (g.phase === 'SHENYI_CHOICE') {
    stage(m, 'query', '是否发动神依？', '', 0, 0);
    button(m, 1008, '发动神依', 'accept');
    button(m, 1007, '放弃', 'pass');
  } else {
    stage(m, 'continue', '继续处理当前阶段。', '', 0, 0);
    button(m, 1007, '继续', 'pass');
  }
  return m;
}
function zoneCards(s: any, cards: any[], side: number, zone: string, m: any) {
  return live(cards).map(c => {
    const f = face(s, c, side, zone);
    f.usable = m.options.some((o: any) => o.kind === 'activate' && o.cardId === f.id);
    return f;
  });
}
function board(s: any, m: any, side: number, viewer: number) {
  const p = s.game.players[seats[side]];
  return {
    hand_count: p.hand.length, grave_count: p.grave.length, deck_count: p.deck.length,
    back_count: live(p.erosionBack).length, goddess: !!p.isGoddessMode,
    hand: side === viewer && m.step !== 'order' ? zoneCards(s, p.hand, side, 'hand', m) : [],
    units: zoneCards(s, p.unitZone, side, 'unit', m), items: zoneCards(s, p.itemZone, side, 'item', m),
    front: zoneCards(s, p.erosionFront, side, 'erosion', m), grave: zoneCards(s, p.grave, side, 'grave', m),
    exile: zoneCards(s, p.exile, side, 'exile', m)
  };
}
function publicView(s: any, m: any, seat?: number) {
  const g = s.game;
  const chain: any[] = [];
  for (const item of g.counterStack) {
    if (item.card) chain.push(face(s, item.card, owner(item.ownerUid), 'stack'));
  }
  const viewer = seat ?? (s.auto ? 0 : m.actor);
  const players = [board(s, m, 0, viewer), board(s, m, 1, viewer)];
  const battle = g.battleState;
  return { scenario: 'full', revision: s.revision, step: m.step, phase: m.phase, phaseKey: g.phase, query: m.query,
    actor: m.actor, active: g.currentTurnPlayer, turn: g.turnCount || 1, prompt: m.prompt, action: m.action,
    min: m.min, max: m.max, options: m.options, buttons: m.buttons, players, events: [...s.events], chain,
    attackers: (battle?.attackers || []).map((id: string) => numberFor(s, id)),
    defender: numberFor(s, battle?.defender), pending: m.pending || (chain.length ? chain[chain.length - 1] : null),
    done: g.gameStatus === 2, winner: g.winnerId ? owner(g.winnerId) : -1, reason: g.winReason || '',
    practice: s.practice, error: '', suggested: [] as number[] };
}
// This policy only sees the same public table, hand and offered choices as its seat.
function suggest(v: any, m: any, tried: any) {
  const cards = v.options;
  const active = v.players[v.actor];
  const other = v.players[1 - v.actor];
  if (v.done) return [];
  if (v.step === 'order') return [1001];
  if (v.step === 'mulligan') return cards.filter((c: any) =>
    c.uniqueId !== v.practice && (c.type === 'STORY' || c.cost >= 5)).map((c: any) => c.id);
  if (v.step === 'erosion') return cards.length && active.back_count < 9 && active.hand_count < 6 && active.deck_count > 2 ? [cards[0].id] : [];
  if (v.step === 'main') {
    let pick = 0;
    let score = -1;
    for (const c of cards) {
      if (c.kind !== 'play' || c.type === 'STORY' || tried[c.id]) continue;
      const value = c.power + c.damage * 250 + (c.rush ? 1500 : 0) - c.cost * 120;
      if (value > score) { score = value; pick = c.id; }
    }
    if (pick) return [pick];
    for (const c of cards) {
      if (c.kind === 'activate' && !tried[c.id] && c.zone === 'unit') return [c.id];
    }
    const canAttack = active.units.some((c: any) => !c.exhausted && (!c.fresh || c.rush));
    if (v.buttons.some((b: any) => b.id === 1003) && (canAttack || v.buttons.length === 1)) return [1003];
    return [1005];
  }
  if (v.step === 'attack') {
    if (!cards.length) return [1005];
    if (cards.length > 1 && v.max > 1 && !cards[0].noAlliance && !cards[1].noAlliance &&
        other.units.some((c: any) => !c.exhausted && c.power >= cards[0].power)) return [cards[0].id, cards[1].id];
    return [cards[0].id];
  }
  if (v.step === 'defense') {
    let guard = 0;
    let power = -1;
    for (const c of cards) if (c.power > power) { guard = c.id; power = c.power; }
    return guard ? [guard] : [];
  }
  if (v.step === 'payment') {
    if (m.crystalStep) return cards.length && (v.min || (v.pending?.cost || 0) >= 3) ? [cards[0].id] : [];
    if (m.tapCount !== undefined) {
      const taps: number[] = [];
      for (const c of cards) if (c.fresh && taps.length < v.max) taps.push(c.id);
      for (const c of cards) if (!taps.includes(c.id) && taps.length < Math.min(m.tapCount, v.max)) taps.push(c.id);
      return taps;
    }
  }
  if (v.step === 'counter') {
    if (v.actor !== v.active && v.attackers.length && !v.chain.length) {
      const escape = cards.find((c: any) => c.kind === 'play' && c.ref === '205110041');
      if (escape) return [escape.id];
    }
    return [1007];
  }
  if (v.buttons.some((b: any) => b.id === 1008)) return [1008];
  if (v.step === 'continue') return [1007];
  if (v.step === 'effect' && !cards.length) return [1006];
  return cards.slice(0, v.min).map((c: any) => c.id);
}
function validate(m: any, ids: number[]) {
  check(Array.isArray(ids), '操作需要选择列表');
  check(m.step !== 'done', '对局已结束');
  if (ids.length === 1 && (ids[0] === 9999 || m.buttons.some((b: any) => b.id === ids[0]))) return;
  check(!!m.action && ids.length >= m.min && ids.length <= m.max, '选择的数量不符合要求');
  for (let i = 0; i < ids.length; i++) {
    check(typeof ids[i] === 'number' && !!m.entries[ids[i]] && ids.indexOf(ids[i]) === i, '选择无效或重复');
  }
}
async function pay(s: any, m: any, p: any, values: string[]) {
  const g = s.game;
  if (m.crystalStep) {
    s.crystal = values[0] || '';
    if (paymentInfo(s, p).left > 0) return;
  }
  const payload: any = {};
  if (s.crystal) payload.feijingCardId = s.crystal;
  if (!m.crystalStep && values.length) {
    if (paymentInfo(s, p).cost < 0) payload.erosionFrontIds = values;
    else payload.exhaustUnitIds = values;
  }
  const play = s.payment;
  s.crystal = undefined;
  s.payment = null;
  if (play) {
    const c = web.findCardById(g, play.id);
    await web.playCard(g, p.uid, play.id, payload, undefined, { paymentSelectionResolved: true });
    event(s, p.displayName + '打出「' + c.fullName + '」。', m.actor, '打出了卡牌。');
  } else await web.handleQueryChoice(g, p.uid, g.pendingQuery.id, [JSON.stringify(payload)]);
}
async function apply(s: any, m: any, ids: number[]) {
  validate(m, ids);
  const g = s.game;
  const p = g.players[seats[m.actor]];
  const n = ids[0];
  const values = ids.map(id => m.entries[id]?.value);
  const uid = p.uid;
  const who = p.displayName;
  if (n === 9999) {
    await web.surrender(g, uid);
    event(s, who + '认输。', m.actor, '认输。');
  } else if (n === 1006) {
    s.payment = null;
    s.crystal = undefined;
    s.menu = '';
  } else if (n === 1009) s.menu = 'skills';
  else if (m.step === 'order') chooseOrder(s, n === 1001);
  else if (m.step === 'mulligan') {
    check(web.applyMulligan(p, values), '换牌失败');
    event(s, who + '更换了 ' + values.length + ' 张手牌。', m.actor, '完成换牌。');
    if (g.players.A.mulliganDone && g.players.B.mulliganDone) {
      const first = g.players[seats[g.currentTurnPlayer]];
      first.isTurn = true;
      g.phase = 'START';
      g.turnCount = 1;
      await web.executeStartPhase(g, first);
    }
  } else if (m.step === 'payment') await pay(s, m, p, values);
  else if (g.pendingQuery) await web.handleQueryChoice(g, uid, g.pendingQuery.id, values);
  else if (m.step === 'erosion') await web.handleErosionChoice(g, uid, values.length ? 'C' : 'A', values[0]);
  else if (m.step === 'discard') await web.discardCard(g, uid, values[0]);
  else if (g.phase === 'SHENYI_CHOICE') await web.advancePhase(g, n === 1008 ? 'CONFIRM_SHENYI' : 'DECLINE_SHENYI', uid);
  else if (n === 1003) await web.advancePhase(g, 'DECLARE_BATTLE', uid);
  else if (n === 1004) await web.advancePhase(g, 'RETURN_MAIN', uid);
  else if (n === 1005) await web.advancePhase(g, 'DECLARE_END', uid);
  else if (n === 1007) {
    if (g.phase === 'COUNTERING') await web.passConfrontation(g, uid);
    else if (g.phase === 'BATTLE_FREE') await web.advancePhase(g, 'PROPOSE_DAMAGE_CALCULATION', uid);
    else await web.advancePhase(g, undefined, uid);
  } else if (m.step === 'attack') {
    const attackers = values.map(id => web.findCardById(g, id).fullName);
    await web.declareAttack(g, uid, values, values.length === 2);
    event(s, who + '用' + attackers.join('和') + '攻击。', m.actor, '宣言攻击。');
  } else if (m.step === 'defense') {
    const name = values.length ? web.findCardById(g, values[0]).fullName : '';
    await web.declareDefense(g, uid, values[0]);
    event(s, who + (name ? '用' + name + '防御。' : '不防御。'), m.actor, name ? '宣言防御。' : '不防御。');
  } else if (m.entries[n].command === 'play') {
    const c = web.findCardById(g, values[0]);
    const preselect = c.type === 'STORY' && c.effects.some((e: any) => web.hasPreselectTargetSpec(e));
    if (!preselect && web.getEffectivePlayCost(p, c, g) !== 0) s.payment = { id: c.gamecardId };
    else {
      await web.playCard(g, uid, values[0], {});
      event(s, who + '使用「' + c.fullName + '」。', m.actor, preselect ? '' : '使用了卡牌。');
    }
  } else {
    s.menu = '';
    const e = values[0];
    const c = web.findCardById(g, e.id);
    await web.activateEffect(g, uid, e.id, e.index);
    event(s, who + '发动「' + c.fullName + '」的能力。');
  }
  s.revision++;
  if (g.turnCount !== s.turn) {
    s.turn = g.turnCount;
    s.attempts = {};
    if (s.turn) event(s, '第 ' + s.turn + ' 回合，' + g.players[seats[g.currentTurnPlayer]].displayName + '行动。',
      g.currentTurnPlayer, '开始第 ' + s.turn + ' 回合。');
  } else if (m.step === 'main' && n && m.entries[n]) s.attempts[n] = true;
  if (g.logs.length > 150) g.logs = g.logs.slice(-150);
}
function load(data: any) {
  check(data && data.version === 1 && data.game?.players?.A && data.game?.players?.B, '不兼容的离线存档');
  const s = JSON.parse(JSON.stringify(data));
  s.game.skipResolutionDelay = true;
  web.hydrateGameState(s.game);
  restoreRng(s.rng);
  return s;
}
function snapshot(s: any) {
  return JSON.stringify({ ...s, rng: rng() });
}
function checkpoint(s: any) {
  if ((globalThis as any).__clone) {
    const copy = (globalThis as any).__clone(s);
    copy.rng = rng();
    return copy;
  }
  return snapshot(s);
}
function recover(data: any) {
  const s = typeof data === 'string' ? JSON.parse(data) : data;
  if (typeof data === 'string') web.hydrateGameState(s.game);
  restoreRng(s.rng);
  return s;
}
function view(s: any, m: any) {
  const v = publicView(s, m);
  v.suggested = suggest(v, m, s.attempts);
  return v;
}
// A room calls this once per recipient. Construct a view from the recipient's
// seat, never from the other player's action response. Menu checks may touch
// card data, and numberFor() lazily allocates IDs, so neither uses live state.
function project(state: any, seat: number, openHands: boolean) {
  check(seat === 0 || seat === 1 || seat === 2, '无效座位');
  const actor = acting(state.game);
  const done = state.game.gameStatus === 2;
  const controls = actor === seat && !done;
  const both = seat === 2 && openHands === true;
  const s = controls ? recover(checkpoint(state)) : { ...state, ids: { ...state.ids } };
  const g = s.game;
  const m = controls ? menu(s) : {
    actor, step: done ? 'done' : 'waiting', phase: phases[g.phase] || g.phase, prompt: '', action: '',
    min: 0, max: 0, options: [], buttons: [], pending: null, query: ''
  };
  // A stack item may be an ability whose source is still in a hidden zone.
  // Use the current zone membership as well as the stack's copy of the card.
  const hidden: any = {};
  for (let side = 0; side < 2; side++) {
    const p = g.players[seats[side]];
    for (const c of [...p.deck, ...live(p.erosionBack)]) hidden[c.gamecardId] = true;
    if (side !== seat) {
      for (const c of p.hand) hidden[c.gamecardId] = true;
      for (const c of p.exile) if (c.displayState === 'FRONT_FACEDOWN') hidden[c.gamecardId] = true;
    }
  }
  const stack = g.counterStack.filter((item: any) => {
    const c = item.card;
    return c && !hidden[c.gamecardId] && c.cardlocation !== 'DECK' && c.cardlocation !== 'EROSION_BACK' &&
      c.cardlocation !== 'HAND' && c.displayState !== 'FRONT_FACEDOWN';
  });
  s.game = { ...g, counterStack: stack };
  const v = publicView(s, m, seat);
  const restricted: any = {};
  for (const id of Object.keys(hidden)) if (s.ids[id]) restricted[s.ids[id]] = true;
  if (both && g.phase !== 'FIRST_PLAYER_CHOICE') {
    for (let side = 0; side < 2; side++) {
      v.players[side].hand = zoneCards(s, g.players[seats[side]].hand, side, 'hand', m);
    }
  }
  const local = (side: number) => seat === 1 && side >= 0 ? 1 - side : side;
  const localCard = (c: any) => ({ ...c, owner: local(c.owner) });
  for (let side = 0; side < 2; side++) {
    const p = v.players[side];
    if (g.phase === 'FIRST_PLAYER_CHOICE') p.hand = [];
    p.exile = p.exile.map((c: any) => restricted[c.id]
      ? { ...choice('背面放逐卡', '', side), zone: 'exile', usable: false } : c);
    if (seat === 1) {
      for (const zone of ['hand', 'units', 'items', 'front', 'grave', 'exile']) p[zone] = p[zone].map(localCard);
    }
  }
  if (!controls || (v.pending && restricted[v.pending.cardId])) v.pending = null;
  const query = g.pendingQuery;
  if (controls && query?.type === 'ASK_TRIGGER' && (hidden[query.context?.sourceCardId] ||
      query.context?.sourceCardSnapshot?.cardlocation === 'EROSION_BACK')) {
    // The engine repeats the source name in the question and both answers.
    v.prompt = '是否发动诱发效果？';
    v.action = '确认选择';
    for (const option of v.options) option.desc = v.prompt;
  }
  // Keep the valid menu command, not a raw instance, name, label or detail.
  v.options = v.options.map((c: any, i: number) => restricted[c.cardId] || c.zone === 'back' || hidden[c.name] || s.ids[c.name]
    ? { ...choice('背面卡牌 ' + (i + 1), '', c.owner), id: c.id, kind: c.kind } : c);
  v.practice = '';
  if (controls) v.suggested = suggest(v, m, s.attempts);
  v.events = (s.announcements || []).map((e: any) =>
    (seat === 2 ? (e.side === 0 ? '甲方' : '乙方') : (e.side === seat ? '我方' : '对手')) + e.announcement);
  if (seat === 1) {
    v.players = [v.players[1], v.players[0]];
    v.options = v.options.map(localCard);
    v.chain = v.chain.map(localCard);
    if (v.pending) v.pending = localCard(v.pending);
  }
  return { ...v, rawActor: actor, rawWinner: v.winner,
    actor: local(actor), active: local(v.active), winner: local(v.winner) };
}
async function advance(s: any) {
  for (let i = 0; i < 180; i++) {
    const m = menu(s);
    if (m.step === 'done') return view(s, m);
    const skip = m.options.length === 0 && (m.step === 'defense' || m.step === 'counter');
    const robot = s.auto && m.actor === 1;
    if (!robot && !skip) return view(s, m);
    // Only the acting player's hand is visible to its policy.
    const v = publicView(s, m, m.actor);
    const ids = suggest(v, m, s.attempts);
    const backup = m.step === 'main' || m.step === 'attack' ? checkpoint(s) : null;
    try {
      await apply(s, m, ids);
    } catch (error) {
      if (!backup || !robot || !m.entries[ids[0]]) throw error;
      const saved = recover(backup);
      Object.assign(s, saved);
      if (m.step === 'main') s.attempts[ids[0]] = true;
      else if (ids.length === 2) await apply(s, m, [ids[0]]);
      else await apply(s, m, [1005]);
    }
  }
  throw new Error('离线对局自动处理超过步数限制');
}

export async function dispatch(request: any): Promise<any> {
  const before = session;
  const initialRng = rng();
  if (request.op === 'project') {
    try {
      if (!session) return { error: '请先开始对局' };
      return project(session, request.seat, request.openHands);
    } catch {
      // The general error response contains the acting player's private menu.
      return { error: '无法生成对局视图' };
    } finally {
      restoreRng(initialRng);
    }
  }
  let backup: any = null;
  try {
    if (request.op === 'catalog') return catalog();
    if (request.op === 'start') {
      const next = await start(request);
      const v = await advance(next);
      session = next;
      return v;
    }
    if (request.op === 'restore' || request.op === 'resume') {
      const next = load(request.save);
      const v = await advance(next);
      session = next;
      return v;
    }
    check(session, '请先开始一局离线对战');
    if (request.op === 'save') return { save: JSON.parse(snapshot(session)), error: '' };
    if (request.op === 'view' || request.op === 'suggest') return view(session, menu(session));
    check(request.op === 'act', '未知操作');
    check(request.revision === session.revision, '操作已过期，请刷新对局');
    const m = menu(session);
    validate(m, request.ids);
    backup = checkpoint(session);
    await apply(session, m, request.ids);
    return await advance(session);
  } catch (error: any) {
    session = backup ? recover(backup) : before;
    restoreRng(initialRng);
    const message = error?.message || String(error);
    if (!session) return { error: message };
    const v = view(session, menu(session));
    v.error = message;
    return v;
  }
}
