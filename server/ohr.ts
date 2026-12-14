import type { Pool, PoolConnection } from 'mariadb';
import type { Card } from '../src/types/game';
import { OHR_RELEASES, substituteUnownedOhr } from '../src/lib/ohr';
import { SERVER_CARD_LIBRARY } from './card_loader';

// Both registration and backfill call this inside a transaction. Lock the same
// user as the store, so two application instances cannot both grant a release.
export async function grantOhrReleases(conn: PoolConnection, userId: string) {
    if (process.env.OHR_GIFTS_ENABLED === '0') return;
    const users = await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
    if (!users.length) return;
    const grants = await conn.query('SELECT card_id FROM ohr_grants WHERE user_id = ? FOR UPDATE', [userId]);
    const received = new Set(grants.map((r: { card_id: string }) => r.card_id));
    for (const { cardId } of OHR_RELEASES) {
        if (received.has(cardId)) continue;
        await conn.query('INSERT INTO ohr_grants (user_id, card_id) VALUES (?, ?)', [userId, cardId]);
        await conn.query(
            `INSERT INTO user_cards (user_id, card_id, rarity, quantity) VALUES (?, ?, 'OHR', 1)
             ON DUPLICATE KEY UPDATE quantity = quantity + 1`, [userId, cardId]);
    }
}

export async function backfillOhrReleases(pool: Pool) {
    if (process.env.OHR_GIFTS_ENABLED === '0') return;
    const ids = OHR_RELEASES.map(r => r.cardId);
    const conn = await pool.getConnection();
    try {
        let after = '';
        for (;;) {
            const rows: { id: string }[] = await conn.query(
                `SELECT u.id FROM users u LEFT JOIN ohr_grants g
                 ON g.user_id = u.id AND g.card_id IN (${ids.map(() => '?').join(',')})
                 WHERE u.id > ? GROUP BY u.id HAVING COUNT(g.card_id) < ?
                 ORDER BY u.id LIMIT 100`, [...ids, after, ids.length]);
            if (!rows.length) break;
            for (const { id } of rows) {
                await conn.beginTransaction();
                try {
                    await grantOhrReleases(conn, id);
                    await conn.commit();
                } catch (error) {
                    await conn.rollback();
                    throw error;
                }
                after = id;
            }
        }
    } finally {
        conn.release();
    }
}

export async function readOhrStock(db: Pool | PoolConnection, userId: string) {
    const rows: { card_id: string; quantity: number }[] = await db.query(
        "SELECT card_id, quantity FROM user_cards WHERE user_id = ? AND rarity = 'OHR'", [userId]);
    return Object.fromEntries(rows.map(r => [r.card_id + ':OHR', Number(r.quantity)]));
}

// Never modify saved decks or running games. Only enforce stock on a fresh
// online game, leaving practice modes and the usual free-play rule unchanged.
export async function onlineDeck(pool: Pool, userId: string, cards: Card[]): Promise<Card[]> {
    if (!cards.some(c => c.rarity === 'OHR')) return cards;
    const refs = substituteUnownedOhr(cards.map(c => c.uniqueId), await readOhrStock(pool, userId));
    return refs.map((ref, i) => {
        if (ref === cards[i].uniqueId) return cards[i];
        const base = SERVER_CARD_LIBRARY[ref];
        if (!base) throw new Error('缺少 OHR 对应的普通版卡牌');
        return { ...base, skinEnabled: false };
    });
}
