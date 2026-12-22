/**
 * Shared reward-targeting helpers.
 *
 * A reward with an undefined or empty `memberIds` is available to every
 * child - the original, and still default, behaviour from before per-child
 * rewards existed. This is the single place that rule is encoded; screens
 * should call these helpers rather than filtering `rewards` directly.
 */
import type { Reward } from '../types';

/** True if `reward` is available to `childId` (untargeted rewards are for everyone). */
export function rewardAvailableTo(reward: Reward, childId: string): boolean {
  return !reward.memberIds || reward.memberIds.length === 0 || reward.memberIds.includes(childId);
}

/** Active rewards available to `childId`, cheapest first. */
export function rewardsForChild(rewards: Reward[], childId: string): Reward[] {
  return rewards
    .filter((r) => r.active && rewardAvailableTo(r, childId))
    .sort((a, b) => a.pointCost - b.pointCost);
}

/** The cheapest active reward available to `childId` that they cannot yet afford, or null. */
export function nextRewardFor(rewards: Reward[], childId: string, points: number): Reward | null {
  return rewardsForChild(rewards, childId).find((r) => r.pointCost > points) ?? null;
}
