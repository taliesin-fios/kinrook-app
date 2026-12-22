/**
 * Screen-reader announcements.
 *
 * A live region only speaks when its text changes while it is already in the
 * page, so toasts that mount with their message are often silent. Instead one
 * persistent polite region (<LiveAnnouncer/>) is always mounted, and code
 * calls announce() to put a message in it.
 *
 * The same message twice in a row ("Dishes done", undo, "Dishes done") is
 * still spoken: the region is emptied first and the text set on the next tick.
 */
type Listener = (message: string) => void;

const listeners = new Set<Listener>();
let pending: ReturnType<typeof setTimeout> | null = null;

export const ANNOUNCE_DELAY_MS = 50;

export function announce(message: string): void {
  const text = message.trim();
  if (!text) return;
  if (pending) clearTimeout(pending);
  listeners.forEach((l) => l(''));
  pending = setTimeout(() => {
    pending = null;
    listeners.forEach((l) => l(text));
  }, ANNOUNCE_DELAY_MS);
}

export function subscribeAnnouncements(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The words spoken after a chore action on the kids' screen. */
export function choreAnnouncement(kind: 'done' | 'skip' | 'undo-done' | 'undo-skip', choreName: string): string {
  switch (kind) {
    case 'done':      return `${choreName} done. Undo is available for a few seconds.`;
    case 'skip':      return `${choreName} skipped. Undo is available for a few seconds.`;
    case 'undo-done': return `${choreName} marked not done.`;
    case 'undo-skip': return `${choreName} is back on the list.`;
  }
}
