import type { GameState, StackItem } from '../src/types/game';

// The engine pops before executing effects. A link remains visible until
// all of the choices it opened have been answered, including after a reload.
export function unresolvedStack(game: GameState) {
  const result = [...(game.counterStack || [])];
  const current = game.pendingStackResolution?.item || game.currentProcessingItem;
  if (current?.linkNumber && !result.some(item => item.linkNumber === current.linkNumber &&
      item.confrontationChainId === current.confrontationChainId)) result.push(current);
  return result;
}

// A stack item can contain a stale snapshot. A current public zone or the
// original, still-present hand activation is the authority for showing art.
export function stackSource(game: GameState, item: StackItem) {
  const id = item.card?.gamecardId;
  if (!id) return;
  for (const uid of game.playerIds) {
    const p = game.players[uid];
    if (!p) continue;
    const handSlot = p.hand.findIndex(c => c.gamecardId === id);
    if (handSlot >= 0) {
      if (item.type !== 'EFFECT' || item.ownerUid !== uid || item.handSourceId !== id) return;
      return { card: p.hand[handSlot], uid, slot: handSlot, zone: 'hand' };
    }
    const areas = [p.playZone, p.unitZone, p.itemZone, p.erosionFront, p.grave, p.exile];
    const names = ['play', 'unit', 'item', 'erosion', 'grave', 'exile'];
    for (let i = 0; i < areas.length; i++) {
      const slot = areas[i].findIndex(c => c?.gamecardId === id);
      if (slot < 0) continue;
      const card = areas[i][slot]!;
      if (names[i] === 'exile' && card.displayState === 'FRONT_FACEDOWN') return;
      return { card, uid, slot, zone: names[i] };
    }
  }
}
