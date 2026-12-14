/**
 * The points ledger, as a pure function.
 *
 * This is the same arithmetic `choreStore.getLedger` has always done; it has
 * simply been lifted out of the store so it can run in two places instead of
 * one. The store selector still exists and delegates here, so every screen is
 * unchanged.
 *
 * The reason it had to move: an affordability decision must be made against
 * what is PERSISTED, inside the same IndexedDB transaction that writes the
 * result. A store selector reads the in-memory snapshot, which two callers in
 * the same tick both see in its pre-state - that is how a stale tab could
 * approve 80 points of rewards against 40 points earned. A transaction cannot
 * await anything outside itself, so the maths it depends on has to be
 * synchronous and free of store access. That is what this module is.
 *
 * `walletFor` in gameTime/wallet.ts is the same idea for minutes, and was
 * written this way from the start.
 *
 * `resolveInstanceValue` lives here rather than in the store for the same
 * reason `isLedgerAdjustment` lives in systemChores.ts: putting it anywhere
 * that imports the store would close an import cycle. choreStore re-exports
 * it, so its five existing importers need no change.
 */
import type { Chore, ChoreInstance, LedgerSummary, RewardRedemption } from '../types';
import { isLedgerAdjustment } from './systemChores';

/**
 * What an instance is worth, preferring the snapshot taken when it was
 * created over the live Chore.
 *
 * The snapshot is only trusted when BOTH `pointValue` and `approvalRequired`
 * are present - a half-written snapshot falls through to the chore, which is
 * what keeps instances created before snapshotting existed working.
 */
export function resolveInstanceValue(
  inst: ChoreInstance,
  chores: Chore[]
): { points: number; requiresApproval: boolean } | null {
  if (inst.pointValue !== undefined && inst.approvalRequired !== undefined) {
    return { points: inst.pointValue, requiresApproval: inst.approvalRequired };
  }
  const chore = chores.find((c) => c.id === inst.choreId);
  if (!chore) return null;
  return { points: chore.points, requiresApproval: chore.requiresApproval };
}

/** Everything the points arithmetic depends on. */
export interface LedgerContext {
  instances: ChoreInstance[];
  chores: Chore[];
  redemptions: RewardRedemption[];
}

/**
 * A child's point balance, derived from scratch every time.
 *
 * Nothing stores a total. See LedgerSummary for what each figure means and
 * why a pending request reserves its points the moment it is made.
 */
export function computeLedger(memberId: string, ctx: LedgerContext): LedgerSummary {
  const { instances, redemptions, chores } = ctx;

  const earned = instances
    .filter((i) => i.assigneeId === memberId && i.status === 'done')
    .reduce((sum, i) => {
      const value = resolveInstanceValue(i, chores);
      if (!value) return sum;
      // Approval-required chores only credit once a parent approves
      if (value.requiresApproval && !i.approvedAt) return sum;
      return sum + value.points;
    }, 0);

  const approvedSpend = redemptions
    .filter((r) => r.memberId === memberId && r.status === 'approved')
    .reduce((sum, r) => sum + r.pointsSpent, 0);

  // Fund pending requests oldest-first out of whatever is left after approved
  // spending. Anything that doesn't fit is left unfunded rather than being
  // allowed to silently overdraw the balance.
  const pending = redemptions
    .filter((r) => r.memberId === memberId && r.status === 'pending')
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

  // Floored at 0 before the funding loop. Deductions can drive
  // earned - approvedSpend negative, and the funding test below is
  // `pointsSpent <= unreserved`. Against a negative number that is false for
  // every request INCLUDING a zero-cost one (0 <= -5 is false), so a free
  // reward would become permanently unapprovable - RewardEditor clamps its
  // cost at 1, but a backup import or seed data can carry one. Flooring also
  // stops a large deduction silently swallowing future earnings in a way
  // nobody could explain to a child.
  let unreserved = Math.max(0, earned - approvedSpend);
  let reservedSpend = 0;
  const unfundedPendingIds: string[] = [];

  for (const r of pending) {
    if (r.pointsSpent <= unreserved) {
      unreserved    -= r.pointsSpent;
      reservedSpend += r.pointsSpent;
    } else {
      unfundedPendingIds.push(r.id);
    }
  }

  return {
    earned,
    approvedSpend,
    reservedSpend,
    available: Math.max(0, earned - approvedSpend - reservedSpend),
    unfundedPendingIds,
  };
}

/**
 * Points from this member's finished chores still waiting on a grown-up's
 * approval. Pure, like computeLedger, so a screen can memoise it on exactly
 * the data it reads.
 */
export function pendingPointsFor(memberId: string, instances: ChoreInstance[], chores: Chore[]): number {
  return instances
    .filter((i) => i.assigneeId === memberId && i.status === 'done' && !i.approvedAt)
    .reduce((sum, i) => {
      const value = resolveInstanceValue(i, chores);
      return sum + (value?.requiresApproval ? value.points : 0);
    }, 0);
}

/** Consecutive fully-done days up to `todayStr`; today not yet done does not break it. */
export function streakFor(memberId: string, instances: ChoreInstance[], todayStr: string): number {
  // Collect only this member's non-dismissed instances on or before today
  // Balance adjustments are excluded. They are stored as 'done'
  // instances, so without this a deduction on an otherwise-empty day
  // would make that day look completed and EXTEND the streak - rewarding
  // the child for the thing they were just docked for. A bonus is the
  // same shape and would hand out a streak day for no chores at all.
  //
  // A dismissed chore is ignored when it was skipped as not needed, but NOT
  // when it was turned down: a grown-up rejecting work the child submitted
  // (it has a completedAt) leaves that day not done, so it breaks the run
  // like any unfinished chore (deep audit H18).
  const relevant = instances.filter(
    (i) => i.assigneeId === memberId &&
           (i.status !== 'dismissed' || !!i.completedAt) &&
           i.dueDate <= todayStr && !isLedgerAdjustment(i)
  );

  // Group by dueDate
  const byDate = new Map<string, ChoreInstance[]>();
  for (const inst of relevant) {
    if (!byDate.has(inst.dueDate)) byDate.set(inst.dueDate, []);
    byDate.get(inst.dueDate)!.push(inst);
  }

  // Walk dates newest-first, count consecutive fully-done days
  const dates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
  let streak = 0;
  for (const date of dates) {
    const dayInsts = byDate.get(date)!;
    const allDone  = dayInsts.every((i) => i.status === 'done');
    if (allDone) {
      streak++;
    } else if (date === todayStr) {
      // Today not yet complete - don't break the streak, just skip
      continue;
    } else {
      break; // gap found
    }
  }
  return streak;
}
