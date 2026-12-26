/**
 * leaderboard - toggleable sibling ranking, off by default.
 *
 * Reviews of competing chore apps warn that a lifetime-points leaderboard is
 * unfair across age gaps (an older child naturally earns more) and can
 * demotivate a non-competitive kid. Ranking by points earned THIS WEEK keeps
 * it winnable for everyone and resets the slate every Sunday. Families who
 * do not want any competition simply leave this off - it never appears
 * unless a parent turns it on.
 */
import { configGet, configSet } from '../db/indexedDB';
import { resolveInstanceValue } from '../store/choreStore';
import { localDateStr } from './utils';
import type { Chore, ChoreInstance } from '../types';

export const LEADERBOARD_ENABLED_KEY = 'leaderboardEnabled';
export const DEFAULT_LEADERBOARD_ENABLED = false;

export async function loadLeaderboardEnabled(): Promise<boolean> {
  const saved = await configGet(LEADERBOARD_ENABLED_KEY);
  if (saved === null || saved === undefined) return DEFAULT_LEADERBOARD_ENABLED;
  return saved === 'true';
}

export async function saveLeaderboardEnabled(enabled: boolean): Promise<void> {
  await configSet(LEADERBOARD_ENABLED_KEY, enabled ? 'true' : 'false');
}

/**
 * Points `memberId` earned between `weekStartStr` and `todayStr` (inclusive),
 * by the same rule as the points ledger (computeLedger), so the leaderboard
 * and a child's balance never disagree (deep audit H7):
 *
 * - work that needs a grown-up's approval counts only once approved;
 * - work counts in the week it was DONE (its completedAt, on the local
 *   calendar), not the week it was due - Saturday's chore caught up on
 *   Wednesday is this week's effort. Rows without a completedAt fall back to
 *   their due date.
 *
 * Values come from each instance's snapshot (resolveInstanceValue), so an
 * edited chore cannot retroactively change this week's standings.
 */
export function weeklyEarnedPoints(
  memberId: string,
  instances: ChoreInstance[],
  chores: Chore[],
  weekStartStr: string,
  todayStr: string
): number {
  const total = instances
    .filter((i) => i.assigneeId === memberId && i.status === 'done')
    .reduce((sum, i) => {
      const day = i.completedAt ? localDateStr(new Date(i.completedAt)) : i.dueDate;
      if (day < weekStartStr || day > todayStr) return sum;
      const value = resolveInstanceValue(i, chores);
      if (!value) return sum;
      if (value.requiresApproval && !i.approvedAt) return sum;
      return sum + value.points;
    }, 0);
  // Floored at zero. A deduction this week can outweigh what was earned this
  // week (it is capped against the lifetime balance, not the week's), and a
  // child should never see themselves ranked with a minus sign.
  return Math.max(0, total);
}
