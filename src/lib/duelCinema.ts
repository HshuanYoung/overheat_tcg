import type { Card, GameState, StackItem, TriggerLocation } from '../types/game';

export type CinemaZone = 'deck' | 'hand' | 'play' | 'unit' | 'item' | 'erosion' | 'grave' | 'exile' | 'player' | 'waiting' | 'center';
export type CinemaPoint = { owner: number; zone: CinemaZone; index: number };
export type CinemaEvent = {
  seq: number;
  kind: 'play' | 'pay' | 'damage' | 'draw' | 'enter' | 'move' | 'attack' | 'defend' | 'destroy';
  ms: number;
  startAt?: number;
  from: CinemaPoint;
  to: CinemaPoint;
  card?: { ref: string; rarity: string; name: string };
  first?: boolean;
  cause?: 'battle' | 'effect';
  // Only the first flip of a hit carries its settled total and attribution.
  amount?: number;
  selfDamage?: boolean;
  holdMs?: number;
  parallel?: boolean;
};

export type CinemaState = {
  events: CinemaEvent[];
  until: number;
  now?: number;
  // A public PLAY slot displayed by the chain. Persist its identity separately
  // from the short-lived playback queue. Only the point goes over the wire.
  waiting?: CinemaPoint & { id?: string; chain?: string; seq?: number };
  // Persistence only. Pruning playback never resets the event sequence.
  lastSeq?: number;
};

const holds: Record<string, number> = {
  C: 1200, U: 1400, R: 1600, SR: 1800, UR: 2000, PR: 2000, SER: 2200, OHR: 2400
};
const zones: Record<TriggerLocation, CinemaZone> = {
  DECK: 'deck', HAND: 'hand', PLAY: 'play', UNIT: 'unit', ITEM: 'item',
  EROSION_FRONT: 'erosion', EROSION_BACK: 'erosion', GRAVE: 'grave', EXILE: 'exile'
};

export function emptyCinema(): CinemaState {
  return { events: [], until: 0, lastSeq: 0 };
}

function point(owner: number, location: TriggerLocation, index: number): CinemaPoint {
  // The deck has only one visible anchor. Never encode a search or draw position.
  return { owner, zone: zones[location], index: location === 'DECK' ? 0 :
    location === 'EROSION_BACK' ? 10 + index : index };
}

function arrival(game: GameState, uid: string, card: Card): CinemaPoint | undefined {
  const p = game.players[uid];
  const location = card.cardlocation;
  if (!p || !location) return;
  const cards = location === 'UNIT' ? p.unitZone : location === 'ITEM' ? p.itemZone :
    location === 'EROSION_FRONT' ? p.erosionFront : location === 'EROSION_BACK' ? p.erosionBack :
    location === 'PLAY' ? p.playZone : location === 'HAND' ? p.hand : location === 'GRAVE' ? p.grave :
    location === 'EXILE' ? p.exile : p.deck;
  const index = cards.findIndex(c => c && c.gamecardId === card.gamecardId);
  if (index >= 0) return point(game.playerIds.indexOf(uid), location, index);
}

function emit(game: GameState, event: CinemaEvent, face?: Card) {
  if (event.from.owner < 0 || event.to.owner < 0 || event.from.index < 0 || event.to.index < 0 ||
      game.phase === 'INIT' || game.phase === 'RPS' || game.phase === 'FIRST_PLAYER_CHOICE' || game.phase === 'MULLIGAN') return;
  if (!game.cinema) game.cinema = emptyCinema();
  const cinema = game.cinema;
  const last = cinema.events[cinema.events.length - 1];
  event.seq = Math.max(cinema.lastSeq || 0, last?.seq || 0) + 1;
  cinema.lastSeq = event.seq;
  if (face) {
    // The physical printing and adjusted suffix live on uniqueId only.
    const ref = face.id;
    event.card = { ref, rarity: face.rarity || 'C', name: face.fullName || ref };
    // Only the play carries a named showcase. Landing is a single move
    // for every rarity, including cards placed by an effect without a play.
    if (event.kind === 'play') {
      event.holdMs = holds[event.card.rarity] || holds.C;
      event.ms = event.holdMs + 600;
    }
  }
  cinema.events.push(event);
}

// Only committed links enter here. A prompt, a provisional payment or a
// triggered-effect preview must never promote the waiting card.
export function presentLink(game: GameState, link: StackItem) {
  const track = game.cinema;
  if (!track || !link.card || (link.type !== 'PLAY' && link.type !== 'EFFECT')) return;
  const waiting = track.waiting;
  if (waiting && waiting.chain === link.confrontationChainId) {
    const root = game.counterStack[0];
    if (root === link || root?.card?.gamecardId !== waiting.id) return;
    const cards = game.players[game.playerIds[waiting.owner]].playZone;
    const index = cards.findIndex(c => c?.gamecardId === waiting.id);
    delete track.waiting;
    if (index < 0) return;
    const from: CinemaPoint = { owner: waiting.owner, index, zone: 'waiting' };
    emit(game, { seq: 0, kind: 'move', ms: 400, from, to: { ...from, zone: 'play' } }, cards[index]);
    return;
  }
  if (link.type !== 'PLAY' || game.counterStack.length !== 1) return;
  const target = arrival(game, link.ownerUid, link.card);
  if (target?.zone !== 'play') return;
  const play = [...track.events].reverse().find(e => e.kind === 'play' && e.startAt === undefined &&
    e.to.zone === 'play' && e.to.owner === target.owner && e.to.index === target.index);
  if (!play) return;
  play.to.zone = 'waiting';
  track.waiting = { ...play.to, id: link.card.gamecardId, chain: link.confrontationChainId, seq: play.seq };
}

// A single command can play and settle without ever publishing a decision.
// Do not rewrite a scheduled clip, even if its viewer has not finished it yet.
export function beginUnopposedPlay(game: GameState, automatic: boolean) {
  const waiting = game.cinema?.waiting;
  const root = game.counterStack[0];
  if (!waiting || game.counterStack.length !== 1 || root.type !== 'PLAY' || root.isInterrupted ||
      root.card?.gamecardId !== waiting.id || root.confrontationChainId !== waiting.chain) return false;
  if (automatic) {
    const play = game.cinema.events.find(e => e.seq === waiting.seq && e.kind === 'play' && e.startAt === undefined);
    if (play) play.to.zone = waiting.zone = 'center';
  }
  return true;
}

// Call only after the card has reached its final destination, after prevention,
// substitutions and capacity checks, before the next triggered effect runs.
export function recordMovement(game: GameState, card: Card, uid: string, source: TriggerLocation,
    index: number, targetUid: string, kind: 'move' | 'pay' | 'damage' | 'draw' | 'play' | 'destroy' = 'move',
    cause?: 'battle' | 'effect', first?: boolean, damage?: { amount: number; selfDamage?: boolean }, parallel?: boolean) {
  const to = arrival(game, targetUid, card);
  if (!to || index < 0) return;
  const from = point(game.playerIds.indexOf(uid), source, index);
  const publicErosionToHand = source === 'EROSION_FRONT' && to.zone === 'hand';
  const hidden = to.zone === 'deck' || (to.zone === 'hand' && !publicErosionToHand) || card.cardlocation === 'EROSION_BACK' ||
    (to.zone === 'exile' && card.displayState === 'FRONT_FACEDOWN');
  const face = hidden ? undefined : card;
  if (kind === 'move' && source === card.cardlocation && uid === targetUid && from.index === to.index) return;
  const waiting = game.cinema?.waiting;
  if (source === 'PLAY' && waiting && waiting.owner === from.owner) {
    // Moving into a private zone can already have renewed the instance ID.
    // In that case only the pre-move physical PLAY slot identifies it.
    if (waiting.id === card.gamecardId || (hidden && waiting.index === index)) {
      from.zone = waiting.zone;
      delete game.cinema.waiting;
    } else if (index < waiting.index) {
      waiting.index--;
    }
  }
  const entering = (to.zone === 'unit' || to.zone === 'item') && from.zone !== 'unit' && from.zone !== 'item';
  if (!entering || kind === 'damage') {
    const ms = kind === 'damage' || kind === 'pay' ? 500 :
      kind === 'destroy' ? (cause === 'battle' ? 800 : 900) : 400;
    const event: CinemaEvent = { seq: 0, kind, from, to, ms };
    if (parallel) event.parallel = true;
    if (cause) event.cause = cause;
    if (first !== undefined) event.first = first;
    if (kind === 'damage' && first && damage) {
      event.amount = damage.amount;
      if (damage.selfDamage !== undefined) event.selfDamage = damage.selfDamage;
    }
    emit(game, event, face);
  }
  if (entering) emit(game, { seq: 0, kind: 'enter', from, to, ms: 800 }, face);
}

export function recordDeclaration(game: GameState, uid: string, card: Card, kind: 'attack' | 'defend', targetId?: string) {
  const from = arrival(game, uid, card);
  if (!from || from.zone !== 'unit') return;
  const owner = 1 - from.owner;
  const index = targetId ? game.players[game.playerIds[owner]].unitZone.findIndex(c => c?.gamecardId === targetId) : -1;
  const to: CinemaPoint = index < 0 ? { owner, zone: 'player', index: 0 } : { owner, zone: 'unit', index };
  emit(game, { seq: 0, kind, from, to, ms: 600 }, card);
}

export function projectCinema(game: GameState, viewerSeat: number, relative = false, now = 0) {
  const map = (p: CinemaPoint) => ({
    owner: relative && viewerSeat === 1 ? 1 - p.owner : p.owner, zone: p.zone, index: p.index
  });
  const events = (game.cinema?.events || []).map(e => {
    // A closed allowlist prevents a future private scheduler field, gameplay
    // instance ID or complete card snapshot from becoming part of the wire format.
    const out: CinemaEvent = { seq: e.seq, kind: e.kind, ms: e.ms, from: map(e.from), to: map(e.to) };
    if (e.startAt !== undefined) out.startAt = e.startAt;
    if (e.holdMs !== undefined) out.holdMs = e.holdMs;
    if (e.first !== undefined) out.first = e.first;
    if (e.cause) out.cause = e.cause;
    if (e.kind === 'damage' && e.first) {
      if (Number.isInteger(e.amount) && e.amount > 0) out.amount = e.amount;
      if (typeof e.selfDamage === 'boolean') out.selfDamage = e.selfDamage;
    }
    const publicErosionToHand = e.from.zone === 'erosion' && e.from.index < 10 && e.to.zone === 'hand';
    if (e.card && e.to.zone !== 'deck' && (e.to.zone !== 'hand' || publicErosionToHand) && !(e.to.zone === 'erosion' && e.to.index >= 10)) {
      out.card = { ref: e.card.ref, name: e.card.name, rarity: e.card.rarity };
    }
    if (e.parallel) out.parallel = true;
    return out;
  });
  const waiting = game.cinema?.waiting;
  return { events, until: game.cinema?.until || 0, now, ...(waiting ? { waiting: map(waiting) } : {}) };
}
