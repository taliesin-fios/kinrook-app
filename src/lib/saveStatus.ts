/**
 * Failed saves the family actually hears about (CODE_HEALTH_AUDIT.md C24).
 *
 * The stores write IndexedDB before they update memory, so a write that fails
 * leaves the screen showing the old, still-true state - nothing is half-saved.
 * What was missing is the telling: a tapped chore quietly stayed undone, an
 * editor closed or sat there without a word, and a full disk looked exactly
 * like a bug. Two paths now reach SaveFailureToast:
 *
 * - Call sites that know how to redo the work report it with a retry, so the
 *   toast can offer "Try again" (ChoresScreen's tap is the main one).
 * - Everything else is caught by the global `unhandledrejection` listener.
 *   That one only speaks up for storage errors, so a failed calendar fetch in
 *   some floating promise does not claim a save was lost.
 */
import { create } from 'zustand';

export interface SaveFailure {
  message: string;
  /** Redo the failed work. Present only where the caller can redo it safely. */
  retry?: () => Promise<void>;
}

interface SaveStatusState {
  failure: SaveFailure | null;
}

export const useSaveStatusStore = create<SaveStatusState>(() => ({ failure: null }));

/**
 * The DOMException names IndexedDB rejects with. Matched by name rather than
 * `instanceof DOMException` because fake-indexeddb, older WebViews and idb's
 * re-thrown transaction errors do not always keep the class.
 */
const STORAGE_ERROR_NAMES = new Set([
  'QuotaExceededError', 'AbortError', 'InvalidStateError', 'TransactionInactiveError',
  'UnknownError', 'DataError', 'ConstraintError', 'ReadOnlyError', 'VersionError',
  'NotFoundError', 'DataCloneError',
]);

export function isStorageError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return typeof name === 'string' && STORAGE_ERROR_NAMES.has(name);
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown };
  // Old WebKit reports a full disk as code 22 with no useful name.
  return e.name === 'QuotaExceededError' || e.code === 22;
}

/** A sentence a parent or child can act on - never a DOMException name. */
export function describeSaveError(err: unknown): string {
  if (isQuotaError(err)) {
    return "That didn't save because this device is out of storage space. "
      + 'Free up some space, then try again. Export a backup in Settings to be safe.';
  }
  return "That didn't save. Please try again.";
}

export function reportSaveFailure(err: unknown, retry?: () => Promise<void>): void {
  console.error('Save failed:', err);
  useSaveStatusStore.setState({ failure: { message: describeSaveError(err), retry } });
}

export function clearSaveFailure(): void {
  useSaveStatusStore.setState({ failure: null });
}

/**
 * Report storage failures nobody caught. Returns the uninstaller (tests use
 * it; the app installs this once in main.tsx and keeps it).
 */
export function installSaveFailureListener(target: Window = window): () => void {
  const onRejection = (evt: PromiseRejectionEvent) => {
    if (!isStorageError(evt.reason)) return;
    reportSaveFailure(evt.reason);
  };
  target.addEventListener('unhandledrejection', onRejection);
  return () => target.removeEventListener('unhandledrejection', onRejection);
}
