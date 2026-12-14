import type { Card } from '../types/game';
import { OHR_RELEASES } from '../lib/ohr';
import { getCardImageUrl } from '../lib/utils';

export interface CardSkin {
  key: string;
  name: string;
  url: string;
}

// Select by printing, never by character name or saved cosmetic preference.
const released = OHR_RELEASES.map(({ cardId, fileName }) => ({
  key: cardId,
  name: fileName.replace(/\.png$/, ''),
  url: getCardImageUrl(cardId, 'OHR'),
}));

export const getCardSkin = (card?: Card | null): CardSkin | null =>
  card?.rarity === 'OHR' && card.type === 'UNIT' ?
    released.find(r => r.key === card.id) ?? null : null;

export const getCardSkinUrl = (card?: Card | null) => getCardSkin(card)?.url;
export const getAvailableCardSkins = (): CardSkin[] => [...released];
export const getCardFace = (card: Card) => getCardSkinUrl(card) ||
  card.fullImageUrl || card.imageUrl || getCardImageUrl(card.id, card.rarity, false, card.availableRarities);
