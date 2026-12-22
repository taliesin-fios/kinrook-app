/**
 * Turning an approved reward into game minutes.
 *
 * The link between the two balances lives here, in one small pure module, so
 * that the rule "a reward purchase credits minutes exactly once" is written
 * down in a single place rather than spread across a store action and a
 * screen.
 */
import type { Reward, RewardKind, RewardRedemption } from '../../types';

/** Rewards created before game time existed are ordinary rewards. */
export function rewardKindOf(reward: Pick<Reward, 'kind'> | undefined): RewardKind {
  return reward?.kind ?? 'standard';
}

/**
 * Minutes this request is worth.
 *
 * Reads the snapshot taken when the child asked, falling back to the live
 * reward only for requests made before snapshotting existed. Same discipline
 * as pointsSpent and ChoreInstance.pointValue: re-pricing a reward from 30
 * minutes to 15 must not retroactively change what an earlier purchase was
 * worth.
 */
export function minutesFor(
  redemption: Pick<RewardRedemption, 'minutesGranted'>,
  reward: Pick<Reward, 'kind' | 'gameMinutes'> | undefined
): number {
  if (redemption.minutesGranted !== undefined) return Math.max(0, Math.round(redemption.minutesGranted));
  if (rewardKindOf(reward) !== 'game-time') return 0;
  return Math.max(0, Math.round(reward?.gameMinutes ?? 0));
}

/**
 * The credit entry for a purchase is named after the redemption.
 *
 * Two grown-ups approving the same request therefore write the same key, and
 * the second overwrites rather than granting the minutes twice. (It does not
 * help against two DIFFERENT requests - that is what requestReward's duplicate
 * guard is for.)
 */
export function purchaseEntryId(redemptionId: string): string {
  return `gt-redeem-${redemptionId}`;
}

/** Likewise for the reversal, so a double-tapped refund claws back once. */
export function refundEntryId(redemptionId: string): string {
  return `gt-refund-${redemptionId}`;
}
