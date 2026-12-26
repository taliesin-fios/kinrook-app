/**
 * approvalPrefs - persisted "require approval for every chore" switch.
 *
 * Each Chore already carries its own `requiresApproval` flag, but a parent who
 * wants approval on everything had to toggle it chore by chore, and every newly
 * created chore started off. This is the family-wide default that sits above
 * those individual toggles.
 *
 * Deliberately a *generation-time default*, not a retroactive read-time
 * override: an override would instantly un-award points from chores the kids
 * already completed and had counted, so balances would drop for no reason a
 * child could see. Turning this on affects new instances plus a backfill of
 * still-unfinished ones (see choreStore.setRequireApprovalDefault) and never
 * touches completed history.
 *
 * Stored in IndexedDB appConfig alongside theme/notifications - no schema
 * migration needed.
 */
import { configGet, configSet } from '../db/indexedDB';

export const APPROVAL_DEFAULT_CONFIG_KEY = 'requireApprovalDefault';
export const DEFAULT_REQUIRE_APPROVAL = false;

export async function loadRequireApprovalDefault(): Promise<boolean> {
  const saved = await configGet(APPROVAL_DEFAULT_CONFIG_KEY);
  if (saved === null || saved === undefined) return DEFAULT_REQUIRE_APPROVAL;
  return saved === 'true';
}

export async function saveRequireApprovalDefault(enabled: boolean): Promise<void> {
  await configSet(APPROVAL_DEFAULT_CONFIG_KEY, enabled ? 'true' : 'false');
}
