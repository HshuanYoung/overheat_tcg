import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import type { GameState } from '../types/game';
import type { CinemaEvent, CinemaState } from '../lib/duelCinema';

export type CinemaPacket = CinemaState;
const arrivals = new WeakMap<CinemaPacket, number>();

// Mark arrival before card-library loading, so cold starts and tab resumes
// don't restart a three-second reveal when only its last second remains.
export function markCinemaArrival(packet?: CinemaPacket) {
  if (packet && !arrivals.has(packet)) arrivals.set(packet, performance.now());
}

/** Pin the epoch for as long as any local playback is pending. Subsequent
 * snapshots may travel much faster. Re-estimating on each one would skip
 * whole half-second flips. A seat recovery explicitly requests a new epoch. */
export class CinemaClock {
  private offset = -Infinity;
  private serverOffset = -Infinity;
  private watermark = -Infinity;
  private completed = 0;
  until = 0;
  queue: CinemaEvent[] = [];
  now = () => Number.isFinite(this.offset) ? performance.now() + this.offset : Date.now();

  read(packet: CinemaPacket, received = performance.now(), recovering = false) {
    // Zero is the unscheduled projection default, never a server epoch.
    const epoch = Number.isFinite(packet.now) && packet.now > 0 ? packet.now : null;
    if (epoch && epoch < this.watermark) return;
    this.advance();
    if (epoch) this.serverOffset = epoch - received;
    if (epoch && (recovering || (!this.queue.length && epoch > this.watermark))) {
      // An empty lobby/timer sample must not anchor a future batch.
      this.offset = this.serverOffset;
    }
    if (epoch) this.watermark = epoch;
    this.until = Math.max(this.until, packet.until || 0);
    const bySeq = new Map(this.queue.map(e => [e.seq, e]));
    for (const event of packet.events || []) {
      if (event.seq > this.completed && Number.isFinite(event.startAt) && event.ms > 0) {
        bySeq.set(event.seq, event);
      }
    }
    this.queue = Array.from(bySeq.values()).sort((a,b) => a.seq-b.seq);
    this.advance();
  }

  advance() {
    const local = performance.now();
    const time = this.now();
    while (this.queue.length && this.queue[0].startAt! + this.queue[0].ms <= time) {
      this.completed = this.queue.shift()!.seq;
    }
    // Another player can already have made their next move while our last
    // clip is still playing. Skip only the elapsed gap between those batches.
    // Never seek into the next clip, even if that newer snapshot is far ahead.
    const start = this.queue[0]?.startAt;
    if (start > time && start <= local + this.serverOffset) {
      this.offset = start - local;
    }
  }
}

// The projection contains the *final* state. Hide future arrivals as well as
// the card in flight. Never infer a hidden card's face from another zone.
export function arrivingCards(game: GameState, events: CinemaEvent[]) {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.kind === 'attack' || event.kind === 'defend') continue;
    const { owner, zone, index } = event.to;
    const p = game.players[game.playerIds[owner]];
    if (!p) continue;
    const card = zone === 'unit' ? p.unitZone[index] : zone === 'item' ? p.itemZone[index] :
      (zone === 'play' || zone === 'waiting' || zone === 'center') ? p.playZone[index] : zone === 'hand' ? p.hand[index] :
      zone === 'grave' ? p.grave[index] : zone === 'exile' ? p.exile[index] :
      zone === 'erosion' ? (index >= 10 ? p.erosionBack[index-10] : p.erosionFront[index]) : null;
    if (card?.gamecardId && (!event.card || !card.id || card.id === event.card.ref)) ids.add(card.gamecardId);
  }
  return ids;
}

export function useDuelCinema(game: GameState | null) {
  const clock = useMemo(() => new CinemaClock(), [game?.gameId]);
  const packet = game?.cinema;
  const [, refresh] = useReducer(x => x+1, 0);
  const latest = useRef<CinemaPacket>(undefined);
  const recovery = useRef(false);
  const requestSync = useCallback(() => { recovery.current = true; }, []);
  useLayoutEffect(() => {
    if (!packet || latest.current === packet) return;
    latest.current = packet;
    clock.read(packet, arrivals.get(packet), recovery.current);
    if (packet.now > 0) recovery.current = false;
    refresh();
  }, [clock, packet]);

  const now = clock.now();
  const locked = !!packet && (clock.until > now || (latest.current !== packet && packet.until > packet.now));
  const first = clock.queue[0];
  const active = locked && first && first.startAt! <= now && first.startAt! + first.ms > now ? first : undefined;
  const next = first ? active ? first.startAt! + first.ms : first.startAt! : clock.until;
  useLayoutEffect(() => {
    if (!locked) return;
    const advance = () => { clock.advance(); refresh(); };
    const timer = window.setTimeout(advance, Math.max(1, Math.ceil(next-clock.now())));
    document.addEventListener('visibilitychange', advance);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', advance);
    };
  }, [locked, clock, next, active, packet]);

  useEffect(() => {
    if (!locked) return;
    // Includes keyboard shortcuts registered by modal portals. WebSocket
    // traffic, resign-on-disconnect logic and heartbeat timers stay live.
    const block = (e: Event) => {
      if (clock.now() >= clock.until) return;
      e.stopImmediatePropagation();
      if (e.cancelable) e.preventDefault();
    };
    const types = ['keydown','keyup','contextmenu','click','dblclick','wheel','touchend'];
    for (const type of types) window.addEventListener(type, block, { capture:true, passive:false });
    return () => { for (const type of types) window.removeEventListener(type, block, true); };
  }, [clock, locked]);
  const masked = useMemo(() => game && locked ? arrivingCards(game, clock.queue) : new Set<string>(),
    [game, locked, clock, first]);
  return { clock, active, locked, masked, requestSync };
}
