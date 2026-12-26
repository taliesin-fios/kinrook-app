/**
 * "Erase all data on this device" (Admin → Data & Advanced).
 *
 * Distinct from "Replace family with sample data", which swaps the family for the
 * Ravenwood sample and keeps settings and the PIN. This leaves nothing:
 *
 * - the IndexedDB database is deleted outright, so every family-data store
 *   and every appConfig row (PIN, recovery code, settings, backup stamps, the
 *   retired proUnlocked flag) goes with it;
 * - every `kinrook:`-prefixed localStorage and sessionStorage key (child
 *   session, admin section state, boot theme color, Google sign-in state,
 *   notification and reload flags, the retired beta flag) is removed. Only
 *   KinRook's prefix is touched: the kiosk serves on localhost:5173, an origin
 *   another local app can share.
 *
 * Not touched, and said so in the UI: backup files already saved to disk
 * (exports, and the Windows app's automatic weekly backups), and anything
 * held by a calendar provider. The page then reloads, boot finds no family,
 * and onboarding runs - no sample family is created.
 */
import { deleteKinRookDatabase } from '../db/indexedDB';
import { STONE_FOG } from './theme';

export const ERASE_CONFIRM_WORD = 'ERASE';

/** True when what the parent typed matches the confirmation word. */
export function isEraseConfirmed(typed: string): boolean {
  return typed.trim().toUpperCase() === ERASE_CONFIRM_WORD;
}

const STORAGE_PREFIX = 'kinrook';

function clearPrefixed(storage: Storage | undefined): void {
  if (!storage) return;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
}

function safeStorage(get: () => Storage): Storage | undefined {
  try { return get(); } catch { return undefined; }
}

/**
 * Delete everything KinRook stores on this device. Resolves once the database
 * is gone; the caller reloads the page. `onBlocked` fires if another KinRook
 * window is holding the database open and has not let go.
 */
export async function eraseAllDeviceData(onBlocked?: () => void): Promise<void> {
  await deleteKinRookDatabase(onBlocked);
  clearPrefixed(safeStorage(() => localStorage));
  clearPrefixed(safeStorage(() => sessionStorage));
  // Electron remembers the theme color for its next window outside the
  // renderer; put it back to the default so the erased family's theme does
  // not paint the onboarding screen. No-op on web and Capacitor.
  try { await window.kinrookTheme?.save(STONE_FOG.bgPage); } catch { /* main process unreachable */ }
}
