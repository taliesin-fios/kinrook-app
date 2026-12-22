/**
 * Keeping the family's data on this device (CODE_HEALTH_AUDIT.md C23).
 *
 * Browser storage is "best effort" until the site asks for more: Chrome and
 * Edge may evict it under disk pressure, and Safari deletes it after 7 days
 * without a visit to the site. `navigator.storage.persist()` asks the browser
 * to keep it. Chromium grants or refuses silently (by engagement or install),
 * Safari by its own heuristics (a Home Screen app counts), Firefox may ask.
 * It is called after onboarding, after each manual export and at boot - each
 * is cheap and a no-op once granted.
 *
 * Persistence is not a backup, so the other half is telling a parent how old
 * the last backup is, and nudging past BACKUP_NUDGE_DAYS.
 */
import { configGet, configSet } from '../db/indexedDB';
import { LAST_BACKUP_KEY as LAST_AUTO_BACKUP_KEY } from './backup';

const LAST_MANUAL_BACKUP_KEY = 'lastManualBackupAt';

export const BACKUP_NUDGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Ask the browser to keep this site's data. True when it is now persistent. Never throws. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage?.persist || !storage.persisted) return false;
    if (await storage.persisted()) return true;
    return await storage.persist();
  } catch (err) {
    console.warn('Could not request persistent storage:', err);
    return false;
  }
}

/** Whether the browser has agreed to keep this site's data; undefined where it cannot say. */
export async function isStoragePersisted(): Promise<boolean | undefined> {
  try {
    return await navigator.storage?.persisted?.();
  } catch {
    return undefined;
  }
}

/** A parent exported a backup file. */
export async function recordManualBackup(at = new Date()): Promise<void> {
  await configSet(LAST_MANUAL_BACKUP_KEY, at.toISOString());
}

/** The newer of the last manual export and the last automatic (Electron) backup. */
export async function getLastBackupAt(): Promise<string | undefined> {
  const [auto, manual] = await Promise.all([
    configGet(LAST_AUTO_BACKUP_KEY), configGet(LAST_MANUAL_BACKUP_KEY),
  ]);
  if (!auto) return manual;
  if (!manual) return auto;
  return new Date(auto).getTime() >= new Date(manual).getTime() ? auto : manual;
}

/**
 * Days since the last backup when a parent should be nudged, else null. With
 * no backup yet the clock starts when the family was set up, so a family is
 * not nagged on its first day.
 */
export function backupNudgeDays(
  lastBackupAt: string | undefined,
  familySince: string | undefined,
  now = Date.now(),
): number | null {
  const from = lastBackupAt ?? familySince;
  if (!from) return null;
  const days = Math.floor((now - new Date(from).getTime()) / DAY_MS);
  return days > BACKUP_NUDGE_DAYS ? days : null;
}

export function formatBackupAge(lastBackupAt: string | undefined, now = Date.now()): string {
  if (!lastBackupAt) return 'Last backup: never';
  const days = Math.floor((now - new Date(lastBackupAt).getTime()) / DAY_MS);
  if (days <= 0) return 'Last backup: today';
  if (days === 1) return 'Last backup: yesterday';
  return `Last backup: ${days} days ago`;
}
