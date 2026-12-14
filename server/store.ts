import { randomInt } from 'node:crypto';
import type { Pool } from 'mariadb';
import type { Card } from '../src/types/game';
import { isAdjustedCard } from '../src/lib/cardAdjustments';
import { isCardVisibleInCatalog } from '../src/lib/cardCatalogFilters';
import { OHR_BONUS_RATE, OHR_RELEASES } from '../src/lib/ohr';
import { readOhrStock } from './ohr';

export class StoreError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}

export const STORE_BUCKETS = {
    C: 'common', U: 'common', R: 'rare', SR: 'super', UR: 'ultra', SER: 'ultra', PR: 'prize', OHR: 'bonus',
} as const;

type Printing = Required<Pick<Card, 'id' | 'uniqueId' | 'rarity'>>;
type Pools = Record<typeof STORE_BUCKETS[keyof typeof STORE_BUCKETS], Printing[]>;
type Purchase = { packType: 'basic' | 'prize'; count: number; requestId: string };
type Pity = { totalPacks: number; packsSinceSR: number; packsSinceUR: number };

export function storePools(cards: Card[]) {
    const pools: Pools = { common: [], rare: [], super: [], ultra: [], prize: [], bonus: [] };
    for (const card of cards) {
        if (isAdjustedCard(card) || !isCardVisibleInCatalog(card)) continue;
        const { id, uniqueId, rarity } = card;
        if (!rarity) continue;
        const bucket = STORE_BUCKETS[rarity];
        if (bucket) pools[bucket].push({ id, uniqueId, rarity });
    }
    if (pools.bonus.length !== OHR_RELEASES.length ||
        OHR_RELEASES.some(r => !pools.bonus.some(c => c.id === r.cardId))) {
        throw new Error('OHR 卡库与发行清单不一致');
    }
    return pools;
}

export function validatePurchase(input: unknown): Purchase {
    const { packType, count = 1, requestId } = (input || {}) as Partial<Purchase>;
    if ((packType !== 'basic' && packType !== 'prize') || ![1, 10, 50].includes(count)) {
        throw new StoreError(400, '无效的卡包类型或数量');
    }
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(requestId)) {
        throw new StoreError(400, '无效的购买请求编号，请刷新客户端');
    }
    return { packType, count, requestId };
}

// Keep the bonus roll independent from the five ordinary slots and both pity
// counters. A batch sees the OHR earned in every preceding pack in the batch.
export function drawPacks(pools: Pools, { packType, count }: Purchase, pity: Pity,
    owned: Record<string, number>, random: (limit: number) => number = randomInt, drops = process.env.OHR_DROPS_ENABLED !== '0') {
    const stock = { ...owned };
    const packs: Printing[][] = [];
    const pick = (pool: Printing[]) => {
        if (!pool.length) throw new StoreError(503, '卡包暂无可抽卡牌');
        return pool[random(pool.length)];
    };
    let { totalPacks, packsSinceSR, packsSinceUR } = pity;
    for (let p = 0; p < count; p++) {
        if (packType === 'prize') {
            packs.push([pick(pools.prize)]);
            continue;
        }
        totalPacks++;
        packsSinceSR++;
        packsSinceUR++;
        const pack = Array.from({ length: 4 }, () => pick(pools.common));
        const roll = packsSinceUR >= 50 ? 0 : packsSinceSR >= 10 ? 2 : random(100);
        if (roll < 2) {
            pack.push(pick(pools.ultra));
            packsSinceUR = 0;
            packsSinceSR = 0;
        } else if (roll < 15) {
            pack.push(pick(pools.super));
            packsSinceSR = 0;
        } else {
            pack.push(pick(pools.rare));
        }
        if (drops && random(1000) < OHR_BONUS_RATE * 1000) {
            const missing = pools.bonus.filter(c => (stock[c.uniqueId] || 0) < 4);
            const bonus = pick(missing.length ? missing : pools.bonus);
            stock[bonus.uniqueId] = (stock[bonus.uniqueId] || 0) + 1;
            pack.push(bonus);
        }
        packs.push(pack);
    }
    return { packs, totalPacks, packsSinceSR, packsSinceUR };
}

export async function purchasePacks(pool: Pool, userId: string, input: unknown, pools: Pools,
    random: (limit: number) => number = randomInt) {
    const order = validatePurchase(input);
    const { requestId, count, packType } = order;
    const cost = count * (packType === 'basic' ? 10 : 20);
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [user] = await conn.query('SELECT coins, card_crystals FROM users WHERE id = ? FOR UPDATE', [userId]);
        if (!user) throw new StoreError(404, '账号不存在');
        const [receipt] = await conn.query(
            'SELECT pack_type, pack_count, response FROM store_receipts WHERE user_id = ? AND request_id = ? FOR UPDATE',
            [userId, requestId]);
        if (receipt && (receipt.pack_type !== packType || Number(receipt.pack_count) !== count)) {
            throw new StoreError(409, '购买请求编号已被使用');
        }
        const coins = Number(user.coins);
        if (!receipt && coins < cost) throw new StoreError(400, '金币不足');
        const [history] = await conn.query('SELECT * FROM pack_history WHERE user_id = ? FOR UPDATE', [userId]);
        const pity = {
            totalPacks: Number(history?.total_packs ?? 0),
            packsSinceSR: Number(history?.packs_since_sr ?? 0),
            packsSinceUR: Number(history?.packs_since_ur ?? 0),
        };
        // Replay the same cards, but report the current balance if other
        // transactions have occurred since the original response was lost.
        const result = receipt ? { ...pity, packs: JSON.parse(receipt.response) as Printing[][] }
            : drawPacks(pools, order, pity, packType === 'basic' ? await readOhrStock(conn, userId) : {}, random);
        const cards = result.packs.flat();
        if (!receipt) {
            await conn.query('UPDATE users SET coins = coins - ? WHERE id = ?', [cost, userId]);
            if (packType === 'basic') {
                await conn.query(
                    `INSERT INTO pack_history (user_id, total_packs, packs_since_sr, packs_since_ur)
                     VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE total_packs = VALUES(total_packs),
                     packs_since_sr = VALUES(packs_since_sr), packs_since_ur = VALUES(packs_since_ur)`,
                    [userId, result.totalPacks, result.packsSinceSR, result.packsSinceUR]);
            }
            const quantities = new Map<string, { card: Printing; count: number }>();
            for (const card of cards) {
                const item = quantities.get(card.uniqueId);
                if (item) item.count++;
                else quantities.set(card.uniqueId, { card, count: 1 });
            }
            for (const { card, count } of quantities.values()) {
                await conn.query(
                    `INSERT INTO user_cards (user_id, card_id, rarity, quantity) VALUES (?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)`, [userId, card.id, card.rarity, count]);
            }
            await conn.query(
                `INSERT INTO store_receipts (user_id, request_id, pack_type, pack_count, response)
                 VALUES (?, ?, ?, ?, ?)`, [userId, requestId, packType, count, JSON.stringify(result.packs)]);
        }
        await conn.commit();
        return { ...result, cards, newCoins: receipt ? coins : coins - cost, newCardCrystals: Number(user.card_crystals) };
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
}
