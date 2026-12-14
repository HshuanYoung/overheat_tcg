import type { Pool } from 'mariadb';
import { ClientFailure as Failure, clientDeck, clientDeckInput, clientInventory } from './client_library';
export const deckFields = 'SELECT id, name, CASE WHEN OCTET_LENGTH(cards) <= 262144 THEN cards ELSE NULL END AS cards ';
export const inventoryQuery = 'SELECT card_id, rarity, quantity FROM user_cards WHERE user_id = ?';

export async function readLibrary(pool: Pool, user: string) {
  const [rows, owned] = await Promise.all([
    pool.query(deckFields + 'FROM decks WHERE user_id = ? ORDER BY updated_at DESC, id ASC', [user]),
    pool.query(inventoryQuery, [user])
  ]);
  const inventory = clientInventory(owned);
  return { user, decks: rows.map((row: any, index: number) => clientDeck(row, index, inventory)), inventory };
}

export async function writeLibraryDeck(pool: Pool, user: string, data: Record<string, unknown>,
  check: () => unknown, now = Date.now, sessionVersion?: number, kind: 'web' | 'godot-v1' = 'web') {
  const input = clientDeckInput(data, user);
  const conflict = () => new Failure(409, '卡组已在其他地方修改，请刷新后重试或另存为新卡组');
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    // Serialize creations per account, including simultaneous retries. The
    // deck lock also excludes Web writes during the revision check and save.
    const [account] = await db.query(kind === 'godot-v1'
      ? 'SELECT id, client_session_version AS session_version FROM users WHERE id = ? FOR UPDATE'
      : 'SELECT id, session_version FROM users WHERE id = ? FOR UPDATE', [user]);
    if (!account || String(account.id) !== user ||
        (sessionVersion !== undefined && Number(account.session_version ?? 0) !== sessionVersion)) {

      throw new Failure(401, '请重新登录');
    }
    const fetchDeck = async () => {
      const [row] = await db.query(deckFields + 'FROM decks WHERE id = ? AND user_id = ? FOR UPDATE', [input.id, user]);
      return row?.id === input.id ? row : undefined;
    };
    const previous = await fetchDeck();
    await check();
    const serialized = JSON.stringify(input.entries);
    const timestamp = now();
    if (!previous) {
      if (!input.create) throw new Failure(404, '未找到卡组，请刷新卡组列表');
      await db.query('INSERT INTO decks (id, user_id, name, cards, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [input.id, user, input.name, serialized, timestamp, timestamp]);
    } else {
      const currentDeck = clientDeck(previous, -1, {});
      if (!currentDeck.editable) throw new Failure(400, currentDeck.reason || '卡组无法编辑');
      // A response can be lost after commit. Repeating the same contents
      // succeeds without writing, even when the submitted revision is old.
      const sameCards = input.entries === undefined || serialized === JSON.stringify(currentDeck.cards);
      if (input.name !== previous.name || !sameCards) {
        if (input.create || currentDeck.revision !== input.revision) throw conflict();
        const update = sameCards
          ? await db.query('UPDATE decks SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
            [input.name, timestamp, input.id, user])
          : await db.query('UPDATE decks SET name = ?, cards = ?, updated_at = ? WHERE id = ? AND user_id = ?',
            [input.name, serialized, timestamp, input.id, user]);
        if (update.affectedRows !== 1) throw conflict();
      }
    }
    const saved = await fetchDeck();
    if (!saved) throw conflict();
    if (saved.name !== input.name) throw new Failure(400, '卡组名称过长或包含不支持的字符');
    const inventory = clientInventory(await db.query(inventoryQuery, [user]));
    const deck = clientDeck(saved, -1, inventory);
    if (!deck.editable || (input.entries !== undefined && serialized !== JSON.stringify(deck.cards))) {
      throw new Failure(503, '保存校验失败，请稍后重试');
    }
    // A concurrent device switch, logout or timeout aborts uncommitted work.
    await check();
    await db.commit();
    return { user, deck };
  } catch (err) {
    await db.rollback();
    const code = (err as { code?: string }).code;
    if (code === 'ER_DUP_ENTRY') throw conflict();
    if (code === 'ER_DATA_TOO_LONG') throw new Failure(400, '卡组名称过长，请缩短后重试');
    throw err;
  } finally {
    await db.release();
  }
}
