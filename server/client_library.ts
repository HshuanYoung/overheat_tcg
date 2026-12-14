import { deckDigest, deckRevision } from './deck_revision';
import type { Card, DeckCardEntry } from '../src/types/game';
import { ADJUSTED_SUFFIX, getCardAdjustmentGroupId, getCardAdjustmentVersionKey, getCardOwnershipKey } from '../src/lib/cardAdjustments';
import { normalizeDeckCardEntries } from '../src/lib/deckEntries';
import { validateDeckForBattle } from '../src/lib/deckValidation';
import { encodeDeckShareCode } from '../src/lib/deckShareCode';
import { clientCards } from './client_card_index';
import { isOhrRef } from '../src/lib/ohr';

type Inventory = Record<string, number>;
type DeckRow = { id: string; name: string; cards: unknown };
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,255}$/.test(id);

export class ClientFailure extends Error {
  constructor(readonly status: number, message: string, readonly retry = 0) { super(message); }
}

const cards = new Map<string, Card>();
const refs: string[] = [];
const inventoryKeys = new Set<string>();
for (const [uniqueId, fullName, godMark] of clientCards) {
  const id = uniqueId.split(':')[0];
  const adjusted = uniqueId.endsWith(ADJUSTED_SUFFIX);
  const ownershipUniqueId = adjusted ? uniqueId.slice(0, -ADJUSTED_SUFFIX.length) : uniqueId;
  // The shared Web validator reads just the identity, version, name and mark.
  const card = { id, uniqueId, fullName, godMark, ownershipUniqueId,
    adjustmentVersion: adjusted ? 'adjusted' : 'original' } as Card;
  refs.push(uniqueId);
  inventoryKeys.add(ownershipUniqueId);
  cards.set(uniqueId, card);
  if (!cards.has(id)) cards.set(id, card);
}

export function clientInventory(rows: { card_id: string; rarity: string; quantity: unknown }[]) {
  const result: Inventory = {};
  for (const row of rows) {
    const ref = row.card_id + ':' + row.rarity;
    const quantity = Number(row.quantity);
    if (inventoryKeys.has(ref) && Number.isSafeInteger(quantity) && quantity > 0) result[ref] = quantity;
  }
  return result;
}

// The Web validator requires exactly 50 cards. For drafts, enforce the same
// limits used while adding a card in DeckBuilder, without any inventory gate.
function validateEntries(entries: DeckCardEntry[]) {
  if (entries.length === 50) {
    return validateDeckForBattle({ id: '', name: '', cards: entries, isFavorite: false, createdAt: 0 },
      id => id ? cards.get(id) : undefined);
  }
  const groups = new Map<string, { count: number; version: string }>();
  let marks = 0;
  for (const entry of entries) {
    const card = cards.get(entry.id)!;
    if (card.godMark && ++marks > 10) return { valid: false, error: '卡组中带有神蚀标记的卡牌不能超过 10 张' };
    const id = getCardAdjustmentGroupId(card);
    const version = getCardAdjustmentVersionKey(card);
    const group = groups.get(id) || { count: 0, version };
    if (group.version !== version) return { valid: false, error: '同一张卡的调整前/后版本不能同时加入卡组' };
    if (++group.count > 4) return { valid: false, error: '同名卡牌在卡组中不能超过 4 张' };
    groups.set(id, group);
  }
  return { valid: true };
}

export function clientDeckInput(data: Record<string, unknown>, user: string) {
  const { id, revision, name, requestId } = data;
  if (Object.keys(data).some(key => !['device', 'id', 'revision', 'name', 'cards', 'requestId'].includes(key))) {
    throw new ClientFailure(400, '卡组参数无效');
  }
  if (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId)) throw new ClientFailure(400, '请求标识无效');
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 255 || /[\p{Cc}\p{Cs}]/u.test(name)) {
    throw new ClientFailure(400, '卡组名称须为 1 至 255 个字符，不能包含控制字符');
  }
  const create = id === undefined;
  if (create ? revision !== undefined : !validId(id) || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) {
    throw new ClientFailure(400, '卡组标识或修订号无效，请刷新卡组');
  }
  let entries: DeckCardEntry[] | undefined;
  if (create || data.cards !== undefined) {
    if (!Array.isArray(data.cards) || data.cards.length > 50) throw new ClientFailure(400, '请提供最多 50 张卡牌的列表');
    entries = data.cards.map(entry => {
      if (typeof entry === 'string') entry = { id: entry };
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          Object.keys(entry).some(key => key !== 'id' && key !== 'skinEnabled') ||
          typeof entry.id !== 'string' || cards.get(entry.id)?.uniqueId !== entry.id ||
          (entry.skinEnabled !== undefined && typeof entry.skinEnabled !== 'boolean')) {
        throw new ClientFailure(400, '卡牌版本或皮肤设置无效，请刷新卡组');
      }
      return entry.skinEnabled ? { id: entry.id, skinEnabled: true } : { id: entry.id };
    });
    const validated = validateEntries(entries);
    if (!validated.valid) throw new ClientFailure(400, validated.error || '卡组不符合构筑规则');
  }
  // Bind a retry to one account and one primary key, across auth restarts.
  return { create, id: create ? 'c_' + deckDigest([user, requestId]).slice(0, 32) : id as string,
    revision, name: name.trim(), entries };
}

export function clientDeck(row: DeckRow, index: number, inventory: Inventory) {
  const name = row.name || '未命名卡组';
  const revision = deckRevision(row);
  const result = { index, id: row.id, name, revision, cards: [] as DeckCardEntry[], editable: false,
    count: 0, code: '', usable: false, reason: '', missingCount: 0, ohrReplacementCount: 0 };
  let entries = row.cards;
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries); } catch { entries = null; }
  }
  if (!Array.isArray(entries)) return { ...result, reason: '卡组数据损坏，请在网页版重新保存' };
  result.count = entries.length;
  if (result.count > 50) return { ...result, reason: '卡组超过 50 张，请在网页版重新保存' };
  const normalized = normalizeDeckCardEntries(entries);
  if (normalized.length !== result.count || normalized.some(entry => !cards.has(entry.id))) {
    return { ...result, reason: '卡组包含无效条目，请在网页版重新保存' };
  }
  result.editable = validId(row.id);

  // As in the Web battle endpoint, missing stock is separate from legality.
  // Alternate rules share ownership, while different rarities stay distinct.
  const used = new Map<string, number>();
  result.cards = normalized.map(entry => {
    const card = cards.get(entry.id)!;
    const key = getCardOwnershipKey(card);
    const count = (used.get(key) || 0) + 1;
    used.set(key, count);
    if (count > (inventory[key] || 0)) {
      result.missingCount++;
      if (isOhrRef(key)) result.ohrReplacementCount++;
    }
    return { ...entry, id: card.uniqueId };
  });
  const validated = validateEntries(result.cards);
  if (!validated.valid) return { ...result, reason: validated.error || '卡组不符合构筑规则' };
  if (result.count < 50) return { ...result, reason: '卡组必须正好 50 张卡牌（当前: ' + result.count + '）' };
  try {
    result.code = encodeDeckShareCode(result.cards.map(entry => entry.id), refs);
    result.usable = true;
  } catch {
    result.reason = '无法生成当前版本的分享码';
  }
  return result;
}
