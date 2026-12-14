import { getActiveTimerPlayerUid } from '../src/lib/duelClock';
import type { GameState } from '../src/types/game';

export function getDefaultTurnTime(gameState: any) {
    return gameState.turnTimerLimit ? gameState.turnTimerLimit * 1000 : 300000;
}

export { getActiveTimerPlayerUid };

function elapsedSinceStart(gameState: GameState, now: number) {
    return Math.max(0, now - Math.max(gameState.phaseTimerStart || now, gameState.cinema?.until || 0));
}

export function getRuntimeTimedState(gameState: any, now = Date.now()) {
    // During a scheduled presentation the clock starts in the future. Never
    // credit that time to the bank, including when another phase resets it.
    const elapsed = elapsedSinceStart(gameState, now);
    const players = Object.fromEntries(
        Object.entries(gameState.players || {}).map(([uid, player]: [string, any]) => [
            uid,
            { timeRemaining: player?.timeRemaining }
        ])
    ) as Record<string, { timeRemaining: number | undefined }>;

    if (gameState.phase === 'MULLIGAN') {
        for (const [uid, player] of Object.entries(gameState.players || {}) as [string, any][]) {
            if (!player?.mulliganDone) {
                players[uid] = {
                    timeRemaining: Math.max(0, (player.timeRemaining ?? getDefaultTurnTime(gameState)) - elapsed)
                };
            }
        }
        return players;
    }

    const activePlayerUid = getActiveTimerPlayerUid(gameState);
    if (activePlayerUid && gameState.players?.[activePlayerUid]) {
        const player = gameState.players[activePlayerUid];
        players[activePlayerUid] = {
            timeRemaining: Math.max(0, (player.timeRemaining ?? getDefaultTurnTime(gameState)) - elapsed)
        };
    }

    return players;
}

export function cinemaLocked(state: GameState, now = Date.now()) {
    return (state.cinema?.until ?? 0) > now;
}

// Both the direct PLAY_CARD acknowledgement and a payment callback can run
// before the same command's applyConfrontationStrategy. A premature broadcast
// would permanently timestamp the rail path even for an automatic pass.
// The first resolution frame still runs, to hand off the clock correctly.
export function awaitingPlayRoute(state: GameState) {
    const waiting = state.cinema?.waiting;
    return waiting?.zone === 'waiting' && state.phase === 'COUNTERING' &&
        !state.isResolvingStack && !state.pendingQuery && state.gameStatus !== 2 &&
        state.cinema.events.some(e => e.seq === waiting.seq && e.startAt === undefined);
}

// A callback runs after rules have changed priority. Remember which seat
// owned the clock in the last published snapshot, including across a DB
// round trip. projectCinema omits this server-only accounting information.
type ScheduledTrack = NonNullable<GameState['cinema']> & {
    clock?: { seat: number; start: number; stackPrompt: boolean };
};

/** Called under the per-game lock just before broadcasting a rule update.
 *  Only the server assigns wall-clock times. An overlapping callback appends
 *  to the tail, without re-timing earlier events or charging a new priority. */
export function scheduleCinema(state: GameState, now = Date.now()) {
    const track: ScheduledTrack | undefined = state.cinema;
    if (!track) return;
    const oldEnd = track.until;
    let end = Math.max(now, oldEnd);
    let lastStart = end;
    track.events = track.events.filter(event => {
        if (event.startAt === undefined) {
            event.startAt = event.parallel ? lastStart : end;
        }
        lastStart = event.startAt;
        end = Math.max(end, event.startAt + event.ms);
        return event.startAt + event.ms > now;
    });
    const active = getActiveTimerPlayerUid(state);
    const seat = active ? state.playerIds.indexOf(active) : -1;
    const previous = track.clock;
    // The engine charges shared phases when it resets their timer. Priority
    // changes within a phase and finishCounteringStack's reset after the
    // final prompted effect leave that time for the scheduler to settle.
    const handoff = previous && previous.seat !== seat && previous.start === state.phaseTimerStart;
    const answered = previous?.stackPrompt && previous.start && state.phaseTimerStart !== previous.start;
    if (handoff || answered || end > now) {
        const uid = handoff || answered ? state.playerIds[previous.seat] : active;
        const player = uid && state.players[uid];
        const elapsed = answered
            ? Math.min(now, state.phaseTimerStart || now) - Math.max(previous.start, oldEnd)
            : elapsedSinceStart(state, now);
        if (player && elapsed > 0) {
            player.timeRemaining = Math.max(0, (player.timeRemaining ?? getDefaultTurnTime(state)) - elapsed);
        }
        state.phaseTimerStart = end;
    }
    if (end > now) track.until = end;
    track.clock = { seat, start: state.phaseTimerStart || 0, stackPrompt: !!(state.isResolvingStack && state.pendingQuery) };
}
