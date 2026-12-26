/**
 * useEscapeKey - calls the handler when the user presses Escape.
 *
 * For dismissible overlays (modals, bottom sheets). Deliberately NOT used on
 * PinGate/ParentGate: letting a keypress dismiss a security gate is the wrong
 * default.
 *
 * Pass `enabled: false` to temporarily ignore Escape, e.g. while an async
 * action is mid-flight and closing would strand it.
 */
import { useEffect } from 'react';

export function useEscapeKey(onEscape: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onEscape();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onEscape, enabled]);
}
