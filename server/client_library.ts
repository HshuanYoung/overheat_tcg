import type { Card } from '../src/types/game';
import { ADJUSTED_SUFFIX, getCardOwnershipKey } from '../src/lib/cardAdjustments';
import { getDeckCardIds } from '../src/lib/deckEntries';
import { validateDeckForBattle } from '../src/lib/deckValidation';
import { encodeDeckShareCode } from '../src/lib/deckShareCode';
import { clientCards } from './client_card_index';

type Inventory = Record<string, number>;
type DeckRow = { name: string; cards: unknown };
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

export function clientDeck(row: DeckRow, index: number, inventory: Inventory) {
  const name = row.name || '未命名卡组';
  const result = { index, name, count: 0, code: '', usable: false, reason: '', missingCount: 0 };
  let entries = row.cards;
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries); } catch { entries = null; }
  }
  if (!Array.isArray(entries)) return { ...result, reason: '卡组数据损坏，请在网页版重新保存' };
  result.count = entries.length;
  const ids = getDeckCardIds(entries);
  if (ids.length !== result.count) return { ...result, reason: '卡组包含无效条目，请在网页版重新保存' };
  const validated = validateDeckForBattle({ id: '', name, cards: ids, isFavorite: false, createdAt: 0 },
    id => id ? cards.get(id) : undefined);
  if (!validated.valid) return { ...result, reason: validated.error || '卡组不符合构筑规则' };

  // As in the Web battle endpoint, missing stock is separate from legality.
  // Alternate rules share ownership, while different rarities stay distinct.
  const used = new Map<string, number>();
  const printings = ids.map(id => {
    const card = cards.get(id)!;
    const key = getCardOwnershipKey(card);
    const count = (used.get(key) || 0) + 1;
    used.set(key, count);
    if (count > (inventory[key] || 0)) result.missingCount++;
    return card.uniqueId;
  });
  try {
    result.code = encodeDeckShareCode(printings, refs);
    result.usable = true;
  } catch {
    result.reason = '无法生成当前版本的分享码';
  }
  return result;
}
