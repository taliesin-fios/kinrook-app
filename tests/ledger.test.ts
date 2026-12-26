/**
 * Regression tests for the P0 "reward requests can overspend points" bug.
 *
 * The old getTotalPoints subtracted only APPROVED redemptions, so a child with
 * 10 points could request two different 10-point rewards - each request passed
 * its own `points >= cost` check independently - and the resulting negative
 * balance was then silently hidden by a Math.max(0, ...) clamp. Pending
 * requests now reserve their points immediately (funded oldest-first), so the
 * second request is correctly unaffordable.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import type { Chore, ChoreInstance, RewardRedemption } from '../src/types';

const CHILD = 'child-1';

function chore(id: string, points: number, requiresApproval = false): Chore {
  return {
    id,
    title: `Chore ${id}`,
    assigneeIds: [CHILD],
    frequency: 'daily',
    points,
    requiresApproval,
    active: true,
    createdBy: 'parent-1',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function doneInstance(id: string, choreId: string, approvedAt?: string): ChoreInstance {
  return {
    id,
    choreId,
    dueDate: '2026-01-01',
    assigneeId: CHILD,
    status: 'done',
    ...(approvedAt ? { approvedAt } : {}),
  };
}

function redemption(
  id: string,
  pointsSpent: number,
  status: RewardRedemption['status'],
  requestedAt: string
): RewardRedemption {
  return { id, rewardId: `rw-${id}`, memberId: CHILD, pointsSpent, status, requestedAt };
}

/** Seed store state directly - these are pure derived-value tests, no IO. */
function seed(opts: {
  chores?: Chore[];
  instances?: ChoreInstance[];
  redemptions?: RewardRedemption[];
}) {
  useChoreStore.setState({
    chores: opts.chores ?? [],
    instances: opts.instances ?? [],
    rewards: [],
    redemptions: opts.redemptions ?? [],
  });
}

describe('getLedger', () => {
  beforeEach(() => {
    seed({});
  });

  it('counts earned points from completed chores', () => {
    seed({
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')],
    });
    const l = useChoreStore.getState().getLedger(CHILD);
    expect(l.earned).toBe(10);
    expect(l.available).toBe(10);
  });

  it('does not credit an approval-required chore until it is approved', () => {
    seed({
      chores: [chore('c1', 10, true)],
      instances: [doneInstance('i1', 'c1')], // no approvedAt
    });
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(0);

    seed({
      chores: [chore('c1', 10, true)],
      instances: [doneInstance('i1', 'c1', '2026-01-02T00:00:00.000Z')],
    });
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(10);
  });

  it('THE BUG: a pending request reserves points, so a second unaffordable request is not covered', () => {
    seed({
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')],           // 10 earned
      redemptions: [redemption('r1', 10, 'pending', '2026-01-01T10:00:00.000Z')],
    });

    const l = useChoreStore.getState().getLedger(CHILD);
    expect(l.earned).toBe(10);
    expect(l.reservedSpend).toBe(10);
    // Balance is fully reserved - a second 10-point reward must be unaffordable.
    expect(l.available).toBe(0);
  });

  it('funds pending requests oldest-first and marks the rest unfunded', () => {
    seed({
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')],           // 10 earned
      redemptions: [
        redemption('newer', 10, 'pending', '2026-01-01T12:00:00.000Z'),
        redemption('older', 10, 'pending', '2026-01-01T09:00:00.000Z'),
      ],
    });

    const l = useChoreStore.getState().getLedger(CHILD);
    expect(l.reservedSpend).toBe(10);
    // The OLDER request gets funded regardless of array order.
    expect(l.unfundedPendingIds).toEqual(['newer']);
  });

  it('approving a funded pending request does not change the visible balance', () => {
    const base = {
      chores: [chore('c1', 30)],
      instances: [doneInstance('i1', 'c1')], // 30 earned
    };

    seed({ ...base, redemptions: [redemption('r1', 10, 'pending', '2026-01-01T09:00:00.000Z')] });
    const before = useChoreStore.getState().getLedger(CHILD).available;

    seed({ ...base, redemptions: [redemption('r1', 10, 'approved', '2026-01-01T09:00:00.000Z')] });
    const after = useChoreStore.getState().getLedger(CHILD).available;

    expect(before).toBe(20);
    expect(after).toBe(before); // reserved -> approved, no visible change
  });

  it('rejecting a pending request releases its reservation', () => {
    const base = {
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')],
    };

    seed({ ...base, redemptions: [redemption('r1', 10, 'pending', '2026-01-01T09:00:00.000Z')] });
    expect(useChoreStore.getState().getLedger(CHILD).available).toBe(0);

    seed({ ...base, redemptions: [redemption('r1', 10, 'rejected', '2026-01-01T09:00:00.000Z')] });
    expect(useChoreStore.getState().getLedger(CHILD).available).toBe(10);
  });

  it('legacy over-reserved pending requests are reported as unfunded, not as a negative balance', () => {
    // Data that could exist from before reservations were enforced.
    seed({
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')], // only 10 earned
      redemptions: [
        redemption('r1', 10, 'pending', '2026-01-01T09:00:00.000Z'),
        redemption('r2', 10, 'pending', '2026-01-01T10:00:00.000Z'),
        redemption('r3', 10, 'pending', '2026-01-01T11:00:00.000Z'),
      ],
    });

    const l = useChoreStore.getState().getLedger(CHILD);
    expect(l.available).toBe(0);
    expect(l.available).toBeGreaterThanOrEqual(0); // never negative
    expect(l.unfundedPendingIds).toEqual(['r2', 'r3']);
  });

  it('getTotalPoints matches the ledger available balance', () => {
    seed({
      chores: [chore('c1', 25)],
      instances: [doneInstance('i1', 'c1')],
      redemptions: [redemption('r1', 5, 'pending', '2026-01-01T09:00:00.000Z')],
    });
    const s = useChoreStore.getState();
    expect(s.getTotalPoints(CHILD)).toBe(s.getLedger(CHILD).available);
    expect(s.getTotalPoints(CHILD)).toBe(20);
  });

  it("one child's requests do not affect another child's balance", () => {
    const other: RewardRedemption = {
      id: 'r-other', rewardId: 'rw', memberId: 'child-2',
      pointsSpent: 999, status: 'pending', requestedAt: '2026-01-01T09:00:00.000Z',
    };
    seed({
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')],
      redemptions: [other],
    });
    expect(useChoreStore.getState().getLedger(CHILD).available).toBe(10);
  });
});

describe('statuses that release a reservation', () => {
  beforeEach(() => { seed({}); });

  it('a refunded reward is not counted as spent - the points came back', () => {
    const base = { chores: [chore('c1', 30)], instances: [doneInstance('i1', 'c1')] };

    seed({ ...base, redemptions: [redemption('r1', 10, 'approved', '2026-01-01T09:00:00.000Z')] });
    expect(useChoreStore.getState().getLedger(CHILD).available).toBe(20);

    seed({ ...base, redemptions: [redemption('r1', 10, 'refunded', '2026-01-01T09:00:00.000Z')] });
    const l = useChoreStore.getState().getLedger(CHILD);
    expect(l.approvedSpend).toBe(0);
    expect(l.available).toBe(30);
  });

  it('a refunded reward does not hold a reservation either', () => {
    seed({
      chores: [chore('c1', 10)],
      instances: [doneInstance('i1', 'c1')],
      redemptions: [redemption('r1', 10, 'refunded', '2026-01-01T09:00:00.000Z')],
    });
    expect(useChoreStore.getState().getLedger(CHILD).reservedSpend).toBe(0);
  });
});
