import type { SyntheticEvent } from 'react';
import type { Card } from '../types/game';
import { getCardFace, getCardSkinUrl } from '../data/cardSkins';

export const portraitUrl = (ref: string) => '/sfx/' + ref + '.webp';

export function previewFaceProps(card: Card) {
  const fallback = getCardFace(card);
  return {
    src: getCardSkinUrl(card) ? portraitUrl(card.id) : fallback,
    onError: (event: SyntheticEvent<HTMLImageElement>) => {
      const img = event.currentTarget;
      if (img.getAttribute('src') !== fallback) img.src = fallback;
    }
  };
}
