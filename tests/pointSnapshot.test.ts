/**
 * Tests for chore point snapshots (ChoreInstance.pointValue/approvalRequired).
 *
 * Before this, getLedger always re-derived earned points from the LIVE
 * Chore.points, so a parent editing a chore's point value retroactively
 * re-valued every past completion of it. generateInstances now stamps the
 * chore's current points/approval/title onto each new instance, and getLedger
 * prefers that snapshot - falling back to the live chore lookup only for
 * instances that predate this change, so no migration or backfill is needed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore, resolveInstanceValue } from '../src/store/choreStore';
import { dbClear } from '../src/db/indexedDB';
import type { Chore, ChoreInstance } from '../src/types';
import { keepFixturesStored } from './storedFixtures';

keepFixturesStored();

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

describe('generateInstances stamps a point-value snapshot', () => {
  beforeEach(async () => {
    // Disk too: generation keeps a row it finds already stored (deep audit H5).
    await dbClear('choreInstances');
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('new instances carry pointValue, approvalRequired and choreTitle', async () => {
    useChoreStore.setState({ chores: [chore('c1', 7, true)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));

    const inst = useChoreStore.getState().instances[0];
    expect(inst.pointValue).toBe(7);
    expect(inst.approvalRequired).toBe(true);
    expect(inst.choreTitle).toBe('Chore c1');
  });
});

describe('getLedger prefers the snapshot over the live chore', () => {
  beforeEach(async () => {
    // Disk too: generation keeps a row it finds already stored (deep audit H5).
    await dbClear('choreInstances');
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('a completed instance keeps its original point value after the chore is edited', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    const inst = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({ ...inst, status: 'done', completedAt: '2026-06-01T10:00:00.000Z' });

    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(5);

    // Parent bumps the chore's point value from 5 to 20.
    await useChoreStore.getState().updateChore({ ...useChoreStore.getState().chores[0], points: 20 });

    // Past completion must still read as 5, not retroactively become 20.
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(5);
  });

  it('a NEW instance generated after the edit uses the new point value', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    await useChoreStore.getState().updateChore({ ...useChoreStore.getState().chores[0], points: 20 });

    await useChoreStore.getState().generateInstances(new Date(2026, 5, 2));
    const newInst = useChoreStore.getState().instances.find((i) => i.dueDate === '2026-06-02')!;
    expect(newInst.pointValue).toBe(20);
  });

  it('falls back to the live chore for a legacy instance with no snapshot', () => {
    const legacyInstance: ChoreInstance = {
      id: 'legacy-1', choreId: 'c1', dueDate: '2026-01-01',
      assigneeId: CHILD, status: 'done', completedAt: '2026-01-01T10:00:00.000Z',
      // no pointValue / approvalRequired / choreTitle - predates snapshotting
    };
    useChoreStore.setState({ chores: [chore('c1', 12)], instances: [legacyInstance] });
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(12);
  });

  it('resolveInstanceValue returns null when neither a snapshot nor the chore exists', () => {
    const orphan: ChoreInstance = {
      id: 'orphan-1', choreId: 'deleted-chore', dueDate: '2026-01-01',
      assigneeId: CHILD, status: 'done', completedAt: '2026-01-01T10:00:00.000Z',
    };
    expect(resolveInstanceValue(orphan, [])).toBeNull();
  });

  it('approval-required snapshot still withholds credit until approved', async () => {
    useChoreStore.setState({ chores: [chore('c1', 10, true)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    const inst = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({ ...inst, status: 'done', completedAt: '2026-06-01T10:00:00.000Z' });

    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(0);
    expect(useChoreStore.getState().getPendingPoints(CHILD)).toBe(10);

    const done = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({ ...done, approvedAt: '2026-06-01T12:00:00.000Z' });
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(10);
  });
});
