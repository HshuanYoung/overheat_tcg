export type StoreOrder = { packType: 'basic' | 'prize'; count: number; requestId: string };
type PrintedCard = { id: string; uniqueId: string; rarity: string };

export function recoverStoreOrder(saved: string | null): StoreOrder | null {
  if (!saved) return null;
  try {
    const value = JSON.parse(saved);
    if ((value.packType === 'basic' || value.packType === 'prize') &&
        [1, 10, 50].includes(value.count) && typeof value.requestId === 'string' &&
        /^[a-zA-Z0-9_-]{8,64}$/.test(value.requestId)) return value;
  } catch { /* Ignore damaged storage. */ }
  return null;
}

export function unpackStoreReceipt(data: { packs?: PrintedCard[][]; cards?: PrintedCard[] }, order: StoreOrder) {
  const basic = order.packType === 'basic';
  const expected = basic ? 5 : 1;
  const packs: PrintedCard[][] = data.packs ?? [];
  if (!data.packs && data.cards) {
    let offset = 0;
    while (offset < data.cards.length) {
      const end = offset + expected;
      const bonus = basic && data.cards[end]?.rarity === 'OHR';
      packs.push(data.cards.slice(offset, end + Number(bonus)));
      offset = end + Number(bonus);
    }
  }
  if (!Array.isArray(packs) || packs.length !== order.count || packs.some(pack =>
    !Array.isArray(pack) || (pack.length !== expected && !(basic && pack.length === 6)) ||
    pack.some((c, i) => !c.id || !c.rarity || (c.rarity === 'OHR') !== (i === 5)))) {
    throw new Error('开包回执格式错误');
  }
  return packs.map(pack => pack.map(c => ({
    id: c.id, uniqueId: c.uniqueId || c.id + ':' + c.rarity, rarity: c.rarity, revealed: false,
  })));
}
