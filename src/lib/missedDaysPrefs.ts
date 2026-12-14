/**
 * Days the screen was off.
 *
 * Generation only ever covered today and the current week, so a display that
 * was off from Tuesday to Thursday left no record of those days: parents could
 * not see them, and a child's streak ran straight across the gap (deep audit
 * H13). With this on - the default - each missed day is recorded as missed
 * when KinRook next runs, so the streak breaks. A family who would rather
 * powered-off days not count turns it off.
 */
import { configGet, configSet } from '../db/indexedDB';

export const MISSED_DAYS_KEY = 'countMissedDays';
export const DEFAULT_COUNT_MISSED_DAYS = true;

/**
 * The last local date this device generated chores for. Device-only (it says
 * when THIS screen last ran), so it is not in backups. The first run after it
 * was introduced only sets it: nothing is back-filled for days before anyone
 * could have known they were missed.
 */
export const LAST_GENERATED_KEY = 'lastGeneratedOn';

/** At most this many days back are recorded, however long the screen was off. */
export const MISSED_DAYS_MAX = 7;

export async function loadCountMissedDays(): Promise<boolean> {
  const raw = await configGet(MISSED_DAYS_KEY);
  if (raw === undefined || raw.trim() === '') return DEFAULT_COUNT_MISSED_DAYS;
  return raw === 'true';
}

export async function saveCountMissedDays(enabled: boolean): Promise<void> {
  await configSet(MISSED_DAYS_KEY, enabled ? 'true' : 'false');
}
