/**
 * Skipping a chore that turned out not to be needed.
 *
 * Skip reuses the existing 'dismissed' status rather than introducing a new
 * one. That is the entire reason it is a small change: describeInstance
 * already maps dismissed to no bucket, getStreak already ignores it, and the
 * ledger never counted it. These tests pin each of those, because a new status
 * would have needed all three taught about it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { bucketOf } from '../src/lib/choreStatus';
import { unfinishedStatus } from '../src/lib/carryOver';
import { localDateStr } from '../src/lib/utils';
import type { Chore, ChoreInstance } from '../src/types';

const KID = 'member-kid-1';
const today = localDateStr();

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDateStr(d);
}

function chore(over: Partial<Chore> = {}): Chore {
  return {
    id: 'chore-dishes', title: 'Dishes', assigneeIds: [KID],
    frequency: 'daily', points: 5, requiresApproval: false, active: true,
    createdBy: 'member-parent-1', updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function instance(over: Partial<ChoreInstance> = {}): ChoreInstance {
  return {
    id: 'ci-1', choreId: 'chore-dishes', dueDate: today, assigneeId: KID,
    status: 'pending', pointValue: 5, approvalRequired: false, choreTitle: 'Dishes',
    ...over,
  };
}

function seed(chores: Chore[], instances: ChoreInstance[]) {
  useChoreStore.setState({ chores, instances, rewards: [], redemptions: [] });
}

/** What the screen does when a chore is skipped. */
async function skip(instId: string) {
  const inst = useChoreStore.getState().instances.find((i) => i.id === instId)!;
  await useChoreStore.getState().updateInstance({ ...inst, status: 'dismissed' });
}

describe('skipping a chore', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('drops out of every display bucket', async () => {
    seed([chore()], [instance({ status: 'overdue', dueDate: daysAgo(2) })]);
    await skip('ci-1');
    const { instances, chores } = useChoreStore.getState();
    expect(bucketOf(instances[0], chores)).toBeNull();
  });

  it('awards nothing', async () => {
    seed([chore()], [instance({ status: 'overdue', dueDate: daysAgo(2) })]);
    await skip('ci-1');
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(0);
  });

  it('THE BUG: skipping must not touch pointValue. Clearing it would mean a chore skipped by mistake, then un-skipped and finished, quietly paid nothing - the snapshot is what the ledger reads, and there is no other copy of what the chore was worth.', async () => {
    seed([chore()], [instance({ status: 'overdue', dueDate: daysAgo(2) })]);
    await skip('ci-1');
    expect(useChoreStore.getState().instances[0].pointValue).toBe(5);

    // Un-skip and complete: the original value is still there to award.
    const inst = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({
      ...inst, status: 'done', completedAt: new Date().toISOString(),
    });
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(5);
  });

  it('a day where everything else was done still counts for the streak', async () => {
    seed([chore()], [
      instance({ id: 'a', status: 'done', completedAt: new Date().toISOString() }),
      instance({ id: 'b', status: 'dismissed' }),
    ]);
    expect(useChoreStore.getState().getStreak(KID)).toBeGreaterThan(0);
  });

  it('a day whose only chore was skipped does not break a running streak', async () => {
    seed([chore()], [
      instance({ id: 'today', status: 'done', dueDate: today, completedAt: new Date().toISOString() }),
      instance({ id: 'yday',  status: 'dismissed', dueDate: daysAgo(1) }),
      instance({ id: 'prev',  status: 'done', dueDate: daysAgo(2), completedAt: new Date().toISOString() }),
    ]);
    // The skipped day is not a failure, so the streak reaches past it.
    expect(useChoreStore.getState().getStreak(KID)).toBeGreaterThanOrEqual(2);
  });

  it('an unfinished chore on the same day DOES break the streak - skipping is the only thing that excuses one', async () => {
    seed([chore()], [
      instance({ id: 'a', status: 'done', completedAt: new Date().toISOString() }),
      instance({ id: 'b', status: 'pending' }),
    ]);
    expect(useChoreStore.getState().getStreak(KID)).toBe(0);
  });

  it('does not count towards the waiting-approval total', async () => {
    seed(
      [chore({ requiresApproval: true })],
      [instance({ status: 'dismissed', approvalRequired: true })]
    );
    expect(useChoreStore.getState().getPendingPoints(KID)).toBe(0);
  });

  it('generateInstances does not resurrect a skipped chore as a fresh one', async () => {
    seed([chore()], [instance({ status: 'dismissed' })]);
    await useChoreStore.getState().generateInstances();
    const mine = useChoreStore.getState().instances.filter(
      (i) => i.choreId === 'chore-dishes' && i.dueDate === today
    );
    expect(mine).toHaveLength(1);
    expect(mine[0].status).toBe('dismissed');
  });
});

describe('restoring an unfinished chore (undo)', () => {
  it('THE BUG: a chore from an earlier day comes back as overdue, not pending. Restoring straight to pending would quietly stop it looking late, so a chore missed last week would reappear as if it were due today - and drop out of the overdue counts a grown-up relies on.', () => {
    expect(unfinishedStatus(daysAgo(3), today)).toBe('overdue');
    expect(unfinishedStatus(daysAgo(1), today)).toBe('overdue');
  });

  it("today's chore comes back as pending, not overdue", () => {
    expect(unfinishedStatus(today, today)).toBe('pending');
  });

  it('a chore due in the future is pending', () => {
    const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return localDateStr(d); })();
    expect(unfinishedStatus(tomorrow, today)).toBe('pending');
  });
});
