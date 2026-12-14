/**
 * Chore instance classification for the child-facing filter tabs.
 *
 * Why this exists as its own pure module:
 *
 * 1. `ChoreInstanceStatus` is a *storage* vocabulary - `'pending'` there means
 *    "the kid hasn't done it yet". Families read the word "Pending" as "waiting
 *    on a grown-up", so every freshly generated chore appeared to be stuck in a
 *    queue that never drained. The buckets below are the *display* vocabulary:
 *    To Do / Waiting / Done. Nothing about the stored status changed.
 *
 * 2. The "waiting for approval" badge used to be derived inline in two separate
 *    card components from the LIVE `Chore.requiresApproval`, while the points
 *    ledger (`getLedger`) derived it from the per-instance SNAPSHOT via
 *    `resolveInstanceValue`. A parent editing a chore's approval toggle today
 *    therefore changed the badge on last week's completed instance but not its
 *    points. Both now go through this one function, so the pill, the badge and
 *    the ledger cannot disagree.
 */
import { resolveInstanceValue } from '../store/choreStore';
import { isLedgerAdjustment } from './systemChores';
import type { Chore, ChoreInstance } from '../types';

/**
 * Is this row a chore, or just points bookkeeping?
 *
 * Point deductions and parent-granted bonuses are stored as ordinary 'done'
 * instances so they flow through the ledger without any of its consumers
 * changing. The cost is that anything COUNTING or LISTING chores would
 * otherwise pick them up too - a deduction would appear as a completed chore
 * card titled with the reason for it, and inflate "3/5 done" to "4/6".
 *
 * So: point SUMS should include these (that is the whole design), and chore
 * counts and chore lists should not. This is the filter for the second kind.
 *
 * The membership test itself lives in systemChores.ts so that choreStore can
 * share it without closing an import cycle through this module.
 */
export function isChoreWork(inst: ChoreInstance): boolean {
  return !isLedgerAdjustment(inst);
}

/** Display buckets shown as filter pills. `dismissed` instances map to null. */
export type ChoreBucket = 'todo' | 'waiting' | 'done';

/**
 * Resolved presentation facts for one instance. `points` and `requiresApproval`
 * come from the instance snapshot where present (see `resolveInstanceValue`),
 * falling back to the live Chore for pre-snapshot records.
 */
export interface InstanceView {
  bucket: ChoreBucket | null;
  points: number;
  requiresApproval: boolean;
  /** Done, needs a grown-up, not yet approved - drives the "⏳ Waiting" badge. */
  awaitingApproval: boolean;
}

export function describeInstance(inst: ChoreInstance, chores: Chore[]): InstanceView {
  const resolved = resolveInstanceValue(inst, chores);
  const points           = resolved?.points ?? 0;
  const requiresApproval = resolved?.requiresApproval ?? false;

  const isDone = inst.status === 'done';
  const awaitingApproval = isDone && requiresApproval && !inst.approvedAt;

  let bucket: ChoreBucket | null;
  if (inst.status === 'pending' || inst.status === 'overdue') bucket = 'todo';
  else if (inst.status === 'dismissed')                       bucket = null;
  else                                                        bucket = awaitingApproval ? 'waiting' : 'done';

  return { bucket, points, requiresApproval, awaitingApproval };
}

/** Convenience wrapper for the filter predicate. */
export function bucketOf(inst: ChoreInstance, chores: Chore[]): ChoreBucket | null {
  return describeInstance(inst, chores).bucket;
}

/**
 * True when at least one of these instances can ever land in the "Waiting"
 * bucket. Used to hide the pill entirely for families who never use approval -
 * a permanently empty tab reads as a broken feature.
 */
export function anyNeedsApproval(instances: ChoreInstance[], chores: Chore[]): boolean {
  return instances.some((i) => describeInstance(i, chores).requiresApproval);
}
