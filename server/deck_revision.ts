import { createHash } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { Pool } from 'mariadb';
import { normalizeDeckCardEntries } from '../src/lib/deckEntries';

type DeckRow = { id: string; name: string; cards: unknown };
export const deckDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Hash the stored contents before parsing/normalizing. A change to order,
// printing or skin can happen without a change to updated_at or share code.
export function deckRevision(row: DeckRow) {
    return deckDigest([row.id, row.name, row.cards]);
}

// Keep the client's projection for normal rows. MariaDB may decode a JSON
// column differently when selected directly versus inside an expression.
// The Web editor must also be able to repair oversized legacy records.
const selectDeck = 'SELECT id, name, CASE WHEN OCTET_LENGTH(cards) <= 262144 THEN cards ELSE NULL END AS cards, ' +
    'CASE WHEN OCTET_LENGTH(cards) > 262144 THEN cards END AS overflow_cards, created_at, updated_at FROM decks ';
function storedDeck(row: DeckRow & { overflow_cards?: unknown }) {
    return { id: row.id, name: row.name, cards: row.cards ?? row.overflow_cards };
}

class DeckError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}

async function writeDeck(pool: Pool, owner: string, req: Request) {
    const create = req.method === 'POST';
    const remove = req.method === 'DELETE';
    const id = create ? Math.random().toString(36).substring(2, 10) : req.params.id;
    const { revision, name, cards } = req.body ?? {};
    if (!create && revision !== undefined && (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision))) {
        throw new DeckError(400, '卡组修订号无效，请重新加载');
    }
    if (!remove && (typeof name !== 'string' || (cards != null && !Array.isArray(cards)))) {
        throw new DeckError(400, '卡组名称或卡牌列表无效');
    }
    const entries = !remove && (create || cards != null) ? JSON.stringify(normalizeDeckCardEntries(cards)) : undefined;
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        const lockedDeck = async () => {
            const [row] = await db.query(selectDeck + 'WHERE id = ? AND user_id = ? FOR UPDATE', [id, owner]);
            if (!row || row.id !== id) throw new DeckError(404, 'Not found');
            return storedDeck(row);
        };
        if (create) {
            const now = Date.now();
            await db.query('INSERT INTO decks (id, user_id, name, cards, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
                [id, owner, name, entries, now, now]);
        } else {
            const current = await lockedDeck();
            // Older Web clients send no revision. Always lock the owner's row,
            // but only perform the optimistic check for versioned requests.
            if (revision !== undefined && revision !== deckRevision(current)) {
                throw new DeckError(409, '卡组已在其他地方修改，请重新加载后重试');
            }
            if (remove) {
                await db.query('DELETE FROM decks WHERE id = ? AND user_id = ?', [id, owner]);
            } else if (entries !== undefined) {
                await db.query('UPDATE decks SET name = ?, cards = ?, updated_at = ? WHERE id = ? AND user_id = ?',
                    [name, entries, Date.now(), id, owner]);
            } else {
                await db.query('UPDATE decks SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
                    [name, Date.now(), id, owner]);
            }
        }
        const result = remove ? { success: true } :
            { ...(create ? { id } : { success: true }), revision: deckRevision(await lockedDeck()) };
        await db.commit();
        return result;
    } catch (err) {
        await db.rollback();
        throw err;
    } finally {
        await db.release();
    }
}

export function registerWebDeckRoutes<User extends { userId: string }>(
    app: Express, pool: Pool,
    authenticate: (req: Request, res: Response) => Promise<User | null>,
    repairAfterDelete: (user: User, id: string) => Promise<void>
) {
    app.get('/api/user/decks', async (req, res) => {
        const user = await authenticate(req, res);
        if (!user) return;
        try {
            const rows = await pool.query(selectDeck + 'WHERE user_id = ?', [user.userId]);
            const decks = rows.map((row: any) => {
                const deck = storedDeck(row);
                return {
                    ...deck, revision: deckRevision(deck),
                    cards: typeof deck.cards === 'string' ? JSON.parse(deck.cards) : deck.cards,
                    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at)
                };
            });
            res.json({ decks });
        } catch {
            res.status(500).json({ error: 'DB Error' });
        }
    });
    const change = async (req: Request, res: Response) => {
        const user = await authenticate(req, res);
        if (!user) return;
        try {
            const result = await writeDeck(pool, user.userId, req);
            if (req.method === 'DELETE') await repairAfterDelete(user, req.params.id);
            res.json(result);
        } catch (err) {
            if (err instanceof DeckError) res.status(err.status).json({ error: err.message });
            else res.status(500).json({ error: 'DB Error' });
        }
    };
    app.post('/api/user/decks', change);
    app.put('/api/user/decks/:id', change);
    app.delete('/api/user/decks/:id', change);
}
