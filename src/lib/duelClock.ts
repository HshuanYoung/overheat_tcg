import type { GameState } from '../types/game';

// Shared by the server and the browser display. The two simultaneous
// mulligan clocks are handled separately, before this single-seat lookup.
export function getActiveTimerPlayerUid(gameState: GameState): string | undefined {
    if (gameState.gameStatus === 2 || gameState.phase === 'INIT' || gameState.phase === 'RPS' || gameState.phase === 'FIRST_PLAYER_CHOICE' || gameState.phase === 'MULLIGAN') {
        return undefined;
    }
    if (gameState.pendingQuery) return gameState.pendingQuery.playerUid;
    // The stack clears priority before its first visual callback. Nobody can
    // act until a query interrupts resolution or the stack has finished.
    if (gameState.isResolvingStack || gameState.currentProcessingItem || gameState.drawAnimationResume) return undefined;
    if (gameState.priorityPlayerId) return gameState.priorityPlayerId;
    if (gameState.phase === 'COUNTERING') return undefined;
    if (gameState.phase === 'SHENYI_CHOICE' && gameState.pendingShenyi) return gameState.pendingShenyi.playerUid;
    if (gameState.phase === 'BATTLE_FREE' && gameState.battleState?.askConfront === 'ASKING_OPPONENT') {
        return gameState.playerIds.find((uid: string) => uid !== gameState.playerIds[gameState.currentTurnPlayer]);
    }
    if (gameState.phase === 'DEFENSE_DECLARATION') {
        return gameState.playerIds.find((uid: string) => uid !== gameState.playerIds[gameState.currentTurnPlayer]);
    }
    if (gameState.phase === 'DISCARD') return gameState.playerIds[gameState.currentTurnPlayer];
    return gameState.playerIds[gameState.currentTurnPlayer];
}
