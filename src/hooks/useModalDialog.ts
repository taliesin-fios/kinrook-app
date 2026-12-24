import { useEffect, useId, useRef } from 'react';

/**
 * Props for a full-screen panel that sits on top of the app (an editor, the
 * parent area). Marks it as a modal dialog named by its title, so a screen
 * reader announces it and stops reading the screen underneath, and moves
 * keyboard focus into it on open and back to where it was on close.
 *
 * Focus is only moved when nothing inside the panel already has it, so an
 * input with autoFocus keeps it.
 */
export function useModalDialog() {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = ref.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return {
    titleId,
    dialogProps: {
      ref,
      role: 'dialog',
      'aria-modal': true,
      'aria-labelledby': titleId,
      tabIndex: -1,
    } as const,
  };
}
