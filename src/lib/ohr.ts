import type { Rarity } from '../types/game';

// The card number, not the character's name, identifies each released printing.
// A rules adjustment shares its art and stock with the corresponding OHR.
export const OHR_RELEASES = [
  { cardId: '101100096', fileName: '柯莉尔.png', baseRarity: 'SR' },
  { cardId: '101140098', fileName: '丝梅特.png', baseRarity: 'SR' },
  { cardId: '102050090', fileName: '赛利亚.png', baseRarity: 'SR' },
  { cardId: '103000082', fileName: '萨拉拉.png', baseRarity: 'SR' },
  { cardId: '104010124', fileName: '风花.png', baseRarity: 'SR' },
  { cardId: '105110115', fileName: '真理.png', baseRarity: 'SR' },
] as const satisfies readonly { cardId: string; fileName: string; baseRarity: Exclude<Rarity, 'OHR'> }[];

export const OHR_BONUS_RATE = 0.001;
export const isOhrRef = (ref: string) => /^[0-9]{9}:OHR(?::adjusted)?$/.test(ref);

export function substituteUnownedOhr(
  refs: readonly string[],
  owned: Readonly<Record<string, number>>,
): string[] {
  const used = new Map<string, number>();
  return refs.map(ref => {
    if (!isOhrRef(ref)) return ref;
    const id = ref.slice(0, 9);
    const printing = OHR_RELEASES.find(item => item.cardId === id);
    if (!printing) throw new Error('未找到对应的 OHR 卡牌');
    const key = id + ':OHR';
    const count = (used.get(key) || 0) + 1;
    used.set(key, count);
    return count <= (owned[key] ?? 0) ? ref : ref.replace(':OHR', ':' + printing.baseRarity);
  });
}
