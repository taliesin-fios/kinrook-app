/**
 * Tests for purgeMember's reward cleanup: a departing child must be stripped
 * from Reward.memberIds, and a reward that becomes empty-but-defined as a
 * result must be normalised back to undefined ("everyone") rather than left
 * as an accidental "nobody can redeem this" reward.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { dbClear, dbGet, configDelete } from '../src/db/indexedDB';
import { useChoreStore } from '../src/store/choreStore';
import { loadPayouts, recordPayout, ALLOWANCE_PAYOUTS_KEY } from '../src/lib/allowance';
import type { Reward } from '../src/types';

function reward(id: string, memberIds?: string[]): Reward {
  return { id, title: `Reward ${id}`, pointCost: 10, icon: '🎁', active: true, memberIds };
}

describe('purgeMember reward cleanup', () => {
  beforeEach(async () => {
    await Promise.all([
      dbClear('rewards'),
      dbClear('chores'),
      dbClear('choreInstances'),
      dbClear('rewardRedemptions'),
    ]);
  });

  it('strips the departing member from a multi-child reward, keeping the others', async () => {
    const r = reward('r1', ['child-1', 'child-2']);
    useChoreStore.setState({ chores: [], instances: [], rewards: [r], redemptions: [] });
    await useChoreStore.getState().addReward(r); // seed IndexedDB to match state

    await useChoreStore.getState().purgeMember('child-1');

    const inState = useChoreStore.getState().rewards.find((x) => x.id === 'r1');
    expect(inState?.memberIds).toEqual(['child-2']);

    const inDb = await dbGet('rewards', 'r1');
    expect(inDb?.memberIds).toEqual(['child-2']);
  });

  it('normalises an emptied memberIds back to undefined, not an empty array', async () => {
    const r = reward('r1', ['child-1']);
    useChoreStore.setState({ chores: [], instances: [], rewards: [r], redemptions: [] });
    await useChoreStore.getState().addReward(r);

    await useChoreStore.getState().purgeMember('child-1');

    const inState = useChoreStore.getState().rewards.find((x) => x.id === 'r1');
    expect(inState?.memberIds).toBeUndefined();
  });

  it('leaves an untargeted reward untouched', async () => {
    const r = reward('r1'); // memberIds undefined = everyone
    useChoreStore.setState({ chores: [], instances: [], rewards: [r], redemptions: [] });
    await useChoreStore.getState().addReward(r);

    await useChoreStore.getState().purgeMember('child-1');

    expect(useChoreStore.getState().rewards.find((x) => x.id === 'r1')?.memberIds).toBeUndefined();
  });
});

describe('purgeMember allowance payout cleanup', () => {
  beforeEach(async () => {
    await Promise.all([
      dbClear('rewards'),
      dbClear('chores'),
      dbClear('choreInstances'),
      dbClear('rewardRedemptions'),
      configDelete(ALLOWANCE_PAYOUTS_KEY),
    ]);
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('drops payout history for the removed member', async () => {
    await recordPayout('child-1', 20, 10);
    await recordPayout('child-1', 10, 10);

    await useChoreStore.getState().purgeMember('child-1');

    const remaining = await loadPayouts();
    expect(remaining.filter((p) => p.memberId === 'child-1')).toHaveLength(0);
  });

  it('leaves other children\'s payout history untouched', async () => {
    await recordPayout('child-1', 20, 10);
    await recordPayout('child-2', 30, 10);

    await useChoreStore.getState().purgeMember('child-1');

    const remaining = await loadPayouts();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].memberId).toBe('child-2');
  });

  it('is a no-op when the member has no payout history', async () => {
    await recordPayout('child-2', 30, 10);

    await useChoreStore.getState().purgeMember('child-1'); // never had a payout

    const remaining = await loadPayouts();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].memberId).toBe('child-2');
  });
});
