/**
 * useSwipe - lightweight horizontal swipe detection for touch / pointer input.
 *
 * Returns props to spread onto the swipeable element.  A horizontal drag that
 * exceeds `threshold` px and stays mostly horizontal fires onSwipeLeft /
 * onSwipeRight.  Designed for the wall-tablet kiosk where the primary input is
 * a finger, but it also works with a mouse via Pointer Events.
 */
import { useRef } from 'react';

interface SwipeHandlers {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  /** Minimum horizontal distance in px to count as a swipe (default 60) */
  threshold?: number;
}

export function useSwipe({ onSwipeLeft, onSwipeRight, threshold = 60 }: SwipeHandlers) {
  const start = useRef<{ x: number; y: number } | null>(null);

  function onPointerDown(e: React.PointerEvent) {
    start.current = { x: e.clientX, y: e.clientY };
  }

  function onPointerUp(e: React.PointerEvent) {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    const dy = e.clientY - start.current.y;
    start.current = null;
    // Must be mostly horizontal and clear the threshold
    if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) onSwipeLeft?.();
    else onSwipeRight?.();
  }

  function onPointerCancel() {
    start.current = null;
  }

  return { onPointerDown, onPointerUp, onPointerCancel, style: { touchAction: 'pan-y' as const } };
}
