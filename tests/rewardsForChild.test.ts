/**
 * Tests for per-child reward targeting (rewardsForChild / nextRewardFor).
 *
 * A reward with undefined or empty memberIds is available to every child -
 * the original behaviour from before per-child rewards existed. These tests
 * pin that default so a future change can't silently narrow it.
 */
import { describe, it, expect } from 'vitest';
import { rewardsForChild, nextRewardFor, rewardAvailableTo } from '../src/lib/rewards';
import type { Reward } from '../src/types';

function reward(id: string, pointCost: number, opts: Partial<Reward> = {}): Reward {
  return { id, title: `Reward ${id}`, pointCost, icon: '🎁', active: true, ...opts };
}

describe('rewardAvailableTo', () => {
  it('an untargeted reward (memberIds undefined) is available to any child', () => {
    expect(rewardAvailableTo(reward('r1', 10), 'child-1')).toBe(true);
    expect(rewardAvailableTo(reward('r1', 10), 'child-2')).toBe(true);
  });

  it('an empty memberIds array behaves the same as undefined (available to all)', () => {
    expect(rewardAvailableTo(reward('r1', 10, { memberIds: [] }), 'child-1')).toBe(true);
  });

  it('a targeted reward is available only to the listed children', () => {
    const r = reward('r1', 10, { memberIds: ['child-1'] });
    expect(rewardAvailableTo(r, 'child-1')).toBe(true);
    expect(rewardAvailableTo(r, 'child-2')).toBe(false);
  });
});

describe('rewardsForChild', () => {
  it('includes untargeted rewards for every child', () => {
    const rewards = [reward('r1', 10), reward('r2', 20)];
    expect(rewardsForChild(rewards, 'child-1').map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(rewardsForChild(rewards, 'child-2').map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('excludes a reward targeted at a different child', () => {
    const rewards = [reward('r1', 10, { memberIds: ['child-1'] }), reward('r2', 20)];
    expect(rewardsForChild(rewards, 'child-2').map((r) => r.id)).toEqual(['r2']);
  });

  it('excludes inactive rewards regardless of targeting', () => {
    const rewards = [reward('r1', 10, { active: false })];
    expect(rewardsForChild(rewards, 'child-1')).toEqual([]);
  });

  it('sorts by point cost ascending', () => {
    const rewards = [reward('expensive', 50), reward('cheap', 5)];
    expect(rewardsForChild(rewards, 'child-1').map((r) => r.id)).toEqual(['cheap', 'expensive']);
  });
});

describe('nextRewardFor', () => {
  it('returns the cheapest not-yet-affordable reward', () => {
    const rewards = [reward('affordable', 5), reward('next', 20), reward('later', 50)];
    expect(nextRewardFor(rewards, 'child-1', 10)?.id).toBe('next');
  });

  it('ignores rewards targeted at a different child', () => {
    const rewards = [
      reward('for-sibling', 20, { memberIds: ['child-2'] }),
      reward('for-me', 30),
    ];
    expect(nextRewardFor(rewards, 'child-1', 10)?.id).toBe('for-me');
  });

  it('returns null when everything is already affordable', () => {
    const rewards = [reward('r1', 5)];
    expect(nextRewardFor(rewards, 'child-1', 100)).toBeNull();
  });
});
