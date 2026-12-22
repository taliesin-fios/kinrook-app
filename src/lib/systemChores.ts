/**
 * The hidden chores KinRook owns rather than the family.
 *
 * A point deduction and a point bonus are not chores - nobody did any work -
 * but they still have to move the balance. Both are therefore stored as
 * ordinary `done` chore instances carrying a signed `pointValue`, hanging off
 * a hidden system chore, so every existing points consumer sums them for free
 * (see applyPenalty in choreStore for the full rationale).
 *
 * The price of that trick is that anything COUNTING or LISTING chores would
 * otherwise pick these rows up too - a deduction would appear as a completed
 * chore card titled with the reason for it, and inflate "3/5 done" to "4/6".
 * `isLedgerAdjustment` is the one filter that keeps them out.
 *
 * This lives in its own leaf module, not in choreStatus.ts, because
 * choreStatus imports from choreStore and choreStore needs this predicate -
 * putting it there would close an import cycle.
 */
import { PENALTY_CHORE_ID } from './penaltyPrefs';
import type { ChoreInstance } from '../types';

/** The hidden chore every parent-granted bonus hangs off. */
export const BONUS_CHORE_ID = 'chore-bonus';

/** Longest reason kept, matching the cap on deductions and extra-credit titles. */
export const BONUS_REASON_MAX = 80;

/**
 * Rows that are points bookkeeping rather than work a child did.
 *
 * `chore-freeform` is deliberately NOT in here: a free-form extra is something
 * the child actually went and did, so it belongs in chore counts and lists
 * exactly like any other chore.
 */
export const SYSTEM_ADJUSTMENT_CHORE_IDS: readonly string[] = [
  PENALTY_CHORE_ID,
  BONUS_CHORE_ID,
];

/**
 * Is this row a parent's balance adjustment rather than a chore?
 *
 * Point SUMS should include these - that is the whole design. Chore counts,
 * chore lists and streaks should not.
 */
export function isLedgerAdjustment(inst: Pick<ChoreInstance, 'choreId'>): boolean {
  return SYSTEM_ADJUSTMENT_CHORE_IDS.includes(inst.choreId);
}
