import type { PlayerState } from '../types/game';

type ConfrontationStrategy = NonNullable<PlayerState['confrontationStrategy']>;

export interface PendingConfrontationStrategy {
  gameId: string;
  playerId: string;
  strategy: ConfrontationStrategy;
  expiresAt: number;
}

export function resolveConfrontationStrategy(
  player: Pick<PlayerState, 'confrontationStrategy'> | null | undefined,
  pending: PendingConfrontationStrategy | null,
  gameId: string | undefined,
  playerId: string | undefined,
  now: number
): ConfrontationStrategy | undefined {
  if (!player) return undefined;
  if (pending && pending.gameId === gameId && pending.playerId === playerId && now < pending.expiresAt) {
    return pending.strategy;
  }
  return player.confrontationStrategy ?? 'AUTO';
}

export function shouldAutoPassConfrontation(strategy: ConfrontationStrategy | undefined, canConfront: boolean) {
  return strategy === 'OFF' || (strategy === 'AUTO' && !canConfront);
}
