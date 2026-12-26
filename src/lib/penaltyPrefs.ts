/**
 * Point deductions.
 *
 * Off by default, and deliberately so. This is the emotional mirror of extra
 * credit, and plenty of families want the carrot without the stick - a chore
 * app that can dock points is a different thing to live with than one that can
 * only award them. A family who wants it turns it on; nobody gets it by
 * accident.
 */
import { configGet, configSet } from '../db/indexedDB';

export const PENALTIES_ENABLED_KEY = 'penaltiesEnabled';
export const DEFAULT_PENALTIES_ENABLED = false;

/** The hidden chore every deduction hangs off - see ensureSystemChore. */
export const PENALTY_CHORE_ID = 'chore-penalty';

/** Longest reason kept, matching the cap on extra-credit titles. */
export const PENALTY_REASON_MAX = 80;

export async function loadPenaltiesEnabled(): Promise<boolean> {
  const raw = await configGet(PENALTIES_ENABLED_KEY);
  if (raw === undefined || raw.trim() === '') return DEFAULT_PENALTIES_ENABLED;
  return raw === 'true';
}

export async function savePenaltiesEnabled(enabled: boolean): Promise<void> {
  await configSet(PENALTIES_ENABLED_KEY, enabled ? 'true' : 'false');
}
