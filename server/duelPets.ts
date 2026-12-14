import type { DuelPetId, GameState } from '../src/types/game';

export function isDuelPetId(value: unknown): value is DuelPetId {
  return value === 'truth' || value === 'sarara' || value === 'kelier';
}

export function duelPetId(value: unknown): DuelPetId {
  return isDuelPetId(value) ? value : 'truth';
}

type AccountReader = {
  query(sql: string, ids: string[]): Promise<{ id: string; display_name: string; favorite_pet_id: unknown }[]>;
};

// Rooms may start empty or with a placeholder guest. Take one public snapshot
// when both seats are real, so reconnects never need live profile queries.
export async function snapshotDuelPets(db: AccountReader, state: Pick<GameState, 'playerIds' | 'players' | 'mode' | 'participantNames'>) {
  const { playerIds, players } = state;
  if (playerIds.length !== 2 || playerIds.some(uid => !uid || uid === 'SANDBOX_GUEST' || !players[uid])) return;
  const ids = playerIds.filter(uid => uid !== 'BOT_PLAYER' && players[uid].petId === undefined);
  if (!ids.length) return;
  const rows = await db.query(
    `SELECT id, display_name, favorite_pet_id FROM users WHERE id IN (${ids.map(() => '?').join(', ')})`,
    ids
  );
  for (const uid of ids) {
    const account = rows.find(row => String(row.id) === String(uid));
    players[uid].petId = duelPetId(account?.favorite_pet_id);
    // Keep matchmaking's "Player 1"/"Player 2" labels in web views and logs.
    if (state.mode === 'match' && account?.display_name) {
      state.participantNames ??= {};
      state.participantNames[uid] = account.display_name;
    }
  }
}
