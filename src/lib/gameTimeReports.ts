/**
 * The handful of numbers a grown-up actually wants: how much game time today,
 * this week, this month, and what the points did this week.
 *
 * Every function takes its date boundaries as `YYYY-MM-DD` strings and
 * compares them as strings, which is how the rest of the app does dates -
 * lexicographic order IS date order for that format, and it sidesteps the
 * local-midnight ambiguity that makes Date arithmetic wrong twice a year.
 * That is also why entries carry a `day` alongside their ISO instant: keying
 * off the instant would roll "today" over at UTC midnight and disagree with
 * "chores done today" for part of every evening.
 *
 * Deliberately small. This is a family kitchen display, not an analytics
 * product, and none of it is stored or precomputed.
 */
import { localDateStr } from './utils';
import { resolveInstanceValue } from '../store/choreStore';
import type { Chore, ChoreInstance, RewardRedemption } from '../types';
import type { GameTimeEntry } from './gameTime/types';

/** The Sunday that starts the week containing `dateStr`, matching the rest of the app. */
export function weekStartStr(dateStr: string = localDateStr()): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  // UTC arithmetic so the subtraction is DST-safe - local midnight is
  // ambiguous on the days the clocks change. Same trick as carryOver.ts.
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - date.getUTCDay());
  return date.toISOString().slice(0, 10);
}

/** The first of the month containing `dateStr`. */
export function monthStartStr(dateStr: string = localDateStr()): string {
  return `${dateStr.slice(0, 7)}-01`;
}

/**
 * Minutes played between two days, inclusive.
 *
 * Counts consumption entries only - minutes a grown-up took off in a
 * correction were never played, and reporting them as screen time would tell a
 * parent their child gamed for half an hour that never happened.
 */
export function minutesPlayedBetween(
  memberId: string,
  entries: GameTimeEntry[],
  fromDay: string,
  toDay: string = localDateStr()
): number {
  return entries
    .filter((e) =>
      e.memberId === memberId && e.kind === 'consumption' &&
      e.day >= fromDay && e.day <= toDay)
    .reduce((sum, e) => sum + Math.abs(e.minutes), 0);
}

export interface GameTimeReport {
  today: number;
  thisWeek: number;
  thisMonth: number;
}

export function gameTimeReport(
  memberId: string,
  entries: GameTimeEntry[],
  todayStr: string = localDateStr()
): GameTimeReport {
  return {
    today:     minutesPlayedBetween(memberId, entries, todayStr, todayStr),
    thisWeek:  minutesPlayedBetween(memberId, entries, weekStartStr(todayStr), todayStr),
    thisMonth: minutesPlayedBetween(memberId, entries, monthStartStr(todayStr), todayStr),
  };
}

/**
 * Points credited between two days, inclusive.
 *
 * Net, like the ledger: a deduction inside the window subtracts, because a
 * week's earnings that ignored the deductions in it would not be the week's
 * earnings. Approval-required chores count only once approved, matching
 * getLedger exactly.
 */
export function pointsEarnedBetween(
  memberId: string,
  instances: ChoreInstance[],
  chores: Chore[],
  fromDay: string,
  toDay: string = localDateStr()
): number {
  return instances
    .filter((i) =>
      i.assigneeId === memberId && i.status === 'done' &&
      i.dueDate >= fromDay && i.dueDate <= toDay)
    .reduce((sum, i) => {
      const value = resolveInstanceValue(i, chores);
      if (!value) return sum;
      if (value.requiresApproval && !i.approvedAt) return sum;
      return sum + value.points;
    }, 0);
}

/**
 * Points spent on rewards between two days, inclusive.
 *
 * Keyed on when the grown-up approved it, not when the child asked, because
 * that is the moment the points actually left the balance. A refunded reward
 * is excluded - the points came back, so counting it would show a week's
 * spending that never happened.
 */
export function pointsSpentBetween(
  memberId: string,
  redemptions: RewardRedemption[],
  fromDay: string,
  toDay: string = localDateStr()
): number {
  return redemptions
    .filter((r) => {
      if (r.memberId !== memberId || r.status !== 'approved' || !r.resolvedAt) return false;
      const day = localDateStr(new Date(r.resolvedAt));
      return day >= fromDay && day <= toDay;
    })
    .reduce((sum, r) => sum + r.pointsSpent, 0);
}
