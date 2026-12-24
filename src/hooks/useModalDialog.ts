import { useEffect, useId, useRef, type RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Open panels, oldest first. Only the newest, innermost one keeps Tab inside it. */
const openPanels: HTMLElement[] = [];

function focusableIn(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('inert') && !el.closest('[inert]') && el.getAttribute('aria-hidden') !== 'true',
  );
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  // The newest panel, skipping any that holds another open panel inside it
  // (a child's effect runs before its parent's, so order alone can mislead).
  const panel = openPanels.filter((p) => !openPanels.some((q) => q !== p && p.contains(q))).pop();
  if (!panel || !panel.isConnected) return;
  const items = focusableIn(panel);
  const active = document.activeElement;
  if (items.length === 0) {
    e.preventDefault();
    panel.focus({ preventScroll: true });
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const inside = active instanceof Node && panel.contains(active);
  if (e.shiftKey) {
    if (!inside || active === first || active === panel) {
      e.preventDefault();
      last.focus();
    }
  } else if (!inside || active === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Keeps keyboard focus inside `ref`'s element while `active` is true: moves
 * focus into it when it opens (unless something inside already has it, such
 * as an autoFocus input), wraps Tab and Shift+Tab at its ends, and hands
 * focus back to where it was when it closes. When panels are stacked, only
 * the newest one holds focus. Give the element tabIndex={-1} so it can take
 * focus itself when it has nothing focusable inside.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const panel = ref.current;
    if (!active || !panel) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (openPanels.length === 0) document.addEventListener('keydown', onKeyDown);
    openPanels.push(panel);
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      const i = openPanels.lastIndexOf(panel);
      if (i !== -1) openPanels.splice(i, 1);
      if (openPanels.length === 0) document.removeEventListener('keydown', onKeyDown);
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [ref, active]);
}

/**
 * Props for a full-screen panel that sits on top of the app (an editor, the
 * parent area, a confirmation sheet). Marks it as a modal dialog named by its
 * title, so a screen reader announces it and stops reading the screen
 * underneath, and keeps keyboard focus inside it while it is open (see
 * useFocusTrap).
 */
export function useModalDialog() {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);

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
