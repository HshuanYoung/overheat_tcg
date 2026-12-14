import { Card } from '../src/types/game';
import { SERVER_CARD_LIBRARY } from './card_loader';
import { isAdjustedCard } from '../src/lib/cardAdjustments';

export type CardInventoryVariation = {
    cardId: string;
    rarity: string;
    uniqueId: string;
};

function isLiveCard(card: Card | undefined): card is Card {
    return !!card?.uniqueId && !card.uniqueId.includes(':legacy');
}

export function getLiveCardVariations(): Card[] {
    const seen = new Set<string>();
    const cards: Card[] = [];

    for (const card of Object.values(SERVER_CARD_LIBRARY)) {
        if (!isLiveCard(card) || seen.has(card.uniqueId)) {
            continue;
        }

        seen.add(card.uniqueId);
        cards.push(card);
    }

    return cards;
}

export function getLiveCardInventoryVariations(): CardInventoryVariation[] {
    return getLiveCardVariations().filter(card => !isAdjustedCard(card)).map(card => ({
        cardId: card.id,
        rarity: card.rarity,
        uniqueId: card.uniqueId
    }));
}

// Legacy four-copy starter and maintenance jobs never mint OHR.
export function getStarterCardInventoryVariations(): CardInventoryVariation[] {
    return getLiveCardInventoryVariations().filter(card => card.rarity !== 'OHR');
}

// Inventory records without a rarity predate OHR. Leave genuinely ambiguous
// cases (for example, a card with both PR and R) for manual migration.
export function legacyRarity(cards: Card[], cardId: string) {
    const rarities = new Set(cards.filter(c => c.id === cardId && c.rarity !== 'OHR').map(c => c.rarity));
    return rarities.size === 1 ? [...rarities][0] : undefined;
}

export function getBaseCardIds(): string[] {
    const seen = new Set<string>();
    const cardIds: string[] = [];

    for (const card of getLiveCardVariations()) {
        if (isAdjustedCard(card) || seen.has(card.id)) {
            continue;
        }

        seen.add(card.id);
        cardIds.push(card.id);
    }

    return cardIds;
}
