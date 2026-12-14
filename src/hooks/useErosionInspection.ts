import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import type { Card } from '../types/game';

// Inspect a public back without selecting it. Keep the pending touch local to
// the slot / popup, and discard it if a new card replaces this slot in flight.
export function useErosionInspection(onPreview?: (card: Card) => void) {
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppress = useRef(false);
  function cancel() {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  }
  useEffect(() => cancel, []);
  return (card?: Card | null) => {
    if (!onPreview || !card?.id || card.cardlocation !== 'EROSION_BACK') return {};
    return {
      'data-erosion-inspect': card.gamecardId,
      onPointerDownCapture(e: PointerEvent<HTMLElement>) {
        cancel();
        suppress.current = false;
        if (e.pointerType === 'mouse' || !e.isPrimary || e.button !== 0) return;
        const node = e.currentTarget;
        hold.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => {
          hold.current = null;
          if (!node.isConnected || node.dataset.erosionInspect !== card.gamecardId) return;
          suppress.current = true;
          onPreview(card);
        }, 480) };
      },
      onPointerMoveCapture(e: PointerEvent<HTMLElement>) {
        const start = hold.current;
        if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 14) cancel();
      },
      onPointerUpCapture: cancel,
      onPointerCancelCapture: cancel,
      onContextMenuCapture(e: MouseEvent<HTMLElement>) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
        if (!suppress.current) onPreview(card);
        suppress.current = true;
      },
      onClickCapture(e: MouseEvent<HTMLElement>) {
        if (!suppress.current) return;
        e.preventDefault();
        e.stopPropagation();
        suppress.current = false;
      }
    };
  };
}
