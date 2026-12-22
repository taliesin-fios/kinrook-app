/**
 * Adjusting the award while approving a chore.
 *
 * The whole design rests on one existing rule: resolveInstanceValue prefers the
 * per-instance snapshot over the live Chore. Writing the adjusted number into
 * `pointValue` at the moment of approval therefore reaches every consumer of
 * points - the ledger, the waiting total, the weekly leaderboard, the history
 * list and the allowance figure - without any of them being changed. These
 * tests pin that, and pin the one way it can silently fail.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { dbClear, dbPutMany } from '../src/db/indexedDB';
import { describeInstance } from '../src/lib/choreStatus';
import { weeklyEarnedPoints } from '../src/lib/leaderboard';
import { localDateStr } from '../src/lib/utils';
import type { Chore, ChoreInstance } from '../src/types';

const KID = 'member-kid-1';
const today = localDateStr();

function chore(over: Partial<Chore> = {}): Chore {
  return {
    id: 'chore-dishes', title: 'Dishes', assigneeIds: [KID],
    frequency: 'daily', points: 5, requiresApproval: true, active: true,
    createdBy: 'member-parent-1', updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function instance(over: Partial<ChoreInstance> = {}): ChoreInstance {
  return {
    id: 'ci-1', choreId: 'chore-dishes', dueDate: today, assigneeId: KID,
    status: 'done', completedAt: new Date().toISOString(),
    pointValue: 5, approvalRequired: true, choreTitle: 'Dishes',
    ...over,
  };
}

/**
 * Memory AND disk: approval decides from the stored row inside a transaction
 * (deep audit H9), so a row that exists only in memory is one the app could
 * never have - like the game-time and calendar tests since September.
 */
async function seed(chores: Chore[], instances: ChoreInstance[]) {
  useChoreStore.setState({ chores, instances, rewards: [], redemptions: [] });
  await dbClear('choreInstances');
  await dbClear('chores');
  if (chores.length) await dbPutMany('chores', chores);
  if (instances.length) await dbPutMany('choreInstances', instances);
}

describe('approveInstance', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('awards the chore value when no adjustment is given', async () => {
    await seed([chore()], [instance()]);
    await useChoreStore.getState().approveInstance('ci-1');
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(5);
  });

  it('awards the adjusted value when one is given', async () => {
    await seed([chore()], [instance()]);
    await useChoreStore.getState().approveInstance('ci-1', { points: 3 });
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(3);
  });

  it('records what the chore was worth before the adjustment, but only when it changed', async () => {
    await seed([chore()], [instance()]);
    await useChoreStore.getState().approveInstance('ci-1', { points: 3 });
    expect(useChoreStore.getState().instances[0].awardedBasePoints).toBe(5);

    await seed([chore()], [instance({ id: 'ci-2' })]);
    await useChoreStore.getState().approveInstance('ci-2');
    expect(useChoreStore.getState().instances[0].awardedBasePoints).toBeUndefined();
  });

  it('does not claim an award was "adjusted from 0" - a free-form extra arrives worth nothing by design, so there was never a prior value to show', async () => {
    await seed([chore({ points: 0 })], [instance({ pointValue: 0 })]);
    await useChoreStore.getState().approveInstance('ci-1', { points: 5 });
    expect(useChoreStore.getState().instances[0].pointValue).toBe(5);
    expect(useChoreStore.getState().instances[0].awardedBasePoints).toBeUndefined();
  });

  it('the weekly leaderboard agrees with the ledger on the adjusted value', async () => {
    await seed([chore()], [instance()]);
    await useChoreStore.getState().approveInstance('ci-1', { points: 3 });
    const { instances, chores } = useChoreStore.getState();
    // Window wide enough to contain today, so the date filter is not the thing
    // under test here - the point value is.
    const weekStart = '2000-01-01';
    expect(weeklyEarnedPoints(KID, instances, chores, weekStart, today))
      .toBe(useChoreStore.getState().getLedger(KID).earned);
  });

  it('stays immutable afterwards - editing the chore cannot re-value approved history', async () => {
    await seed([chore()], [instance()]);
    await useChoreStore.getState().approveInstance('ci-1', { points: 3 });
    await useChoreStore.getState().updateChore(chore({ points: 20 }));
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(3);
  });

  it('THE BUG: adjusting an instance created before point snapshots existed must write all three snapshot fields. resolveInstanceValue only trusts the snapshot when pointValue AND approvalRequired are both defined, so writing pointValue alone left it falling through to the live Chore - the grown-up moved the stepper, saw it move, and the adjustment did nothing at all.', async () => {
    const preSnapshot = instance({
      pointValue: undefined, approvalRequired: undefined, choreTitle: undefined,
    });
    await seed([chore()], [preSnapshot]);

    await useChoreStore.getState().approveInstance('ci-1', { points: 2 });

    const saved = useChoreStore.getState().instances[0];
    expect(saved.pointValue).toBe(2);
    expect(saved.approvalRequired).toBe(true);
    expect(saved.choreTitle).toBe('Dishes');
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(2);
  });

  it('clamps the award to a whole number in 0..999 - never negative, since this is not the penalty mechanism', async () => {
    for (const [given, expected] of [[-5, 0], [2.7, 3], [1e6, 999]] as const) {
      await seed([chore()], [instance()]);
      await useChoreStore.getState().approveInstance('ci-1', { points: given });
      expect(useChoreStore.getState().getLedger(KID).earned).toBe(expected);
    }
  });

  it('moves the instance out of the waiting bucket', async () => {
    await seed([chore()], [instance()]);
    expect(describeInstance(useChoreStore.getState().instances[0], [chore()]).bucket).toBe('waiting');

    await useChoreStore.getState().approveInstance('ci-1', { points: 4 });

    const view = describeInstance(useChoreStore.getState().instances[0], [chore()]);
    expect(view.bucket).toBe('done');
    expect(view.awaitingApproval).toBe(false);
    expect(view.points).toBe(4);
  });

  it('an award of 0 is honoured rather than falling back to the chore value', async () => {
    await seed([chore()], [instance()]);
    await useChoreStore.getState().approveInstance('ci-1', { points: 0 });
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(0);
    expect(useChoreStore.getState().instances[0].pointValue).toBe(0);
  });

  it('keeps an existing parent note when approving without a new one', async () => {
    await seed([chore()], [instance({ parentNote: 'nice job' })]);
    await useChoreStore.getState().approveInstance('ci-1');
    expect(useChoreStore.getState().instances[0].parentNote).toBe('nice job');
  });

  it('ignores an unknown instance id rather than throwing', async () => {
    await seed([chore()], [instance()]);
    await expect(useChoreStore.getState().approveInstance('nope')).resolves.toBeUndefined();
  });
});
