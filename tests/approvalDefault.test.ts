/**
 * Tests for the family-wide "require approval for every chore" default
 * (src/lib/approvalPrefs.ts + choreStore.setRequireApprovalDefault).
 *
 * The load-bearing guarantee, and the reason this is a generation-time default
 * rather than a retroactive read-time override: turning the switch on must
 * never un-award points a child has already earned and seen. A parent flipping
 * a settings switch on Tuesday cannot make Monday's balance drop.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { configGet, dbClear } from '../src/db/indexedDB';
import { APPROVAL_DEFAULT_CONFIG_KEY } from '../src/lib/approvalPrefs';
import type { Chore } from '../src/types';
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

/**
 * Memory AND disk. Clearing only memory left the previous test's rows on
 * disk - a state the app cannot reach - and generation now (rightly) keeps a
 * row it finds already stored rather than overwriting it (deep audit H5).
 */
async function reset(requireApprovalDefault = false) {
  useChoreStore.setState({
    chores: [], instances: [], rewards: [], redemptions: [], requireApprovalDefault,
  });
  await dbClear('choreInstances');
}

describe('generateInstances honours the family-wide default', () => {
  beforeEach(async () => { await reset(); });

  it('stamps approvalRequired on a chore whose own toggle is off', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false)], requireApprovalDefault: true });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));

    expect(useChoreStore.getState().instances[0].approvalRequired).toBe(true);
  });

  it('leaves approvalRequired off when neither the chore nor the default asks for it', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));

    expect(useChoreStore.getState().instances[0].approvalRequired).toBe(false);
  });

  it('keeps a chore\'s own approval flag when the default is off', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, true)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));

    expect(useChoreStore.getState().instances[0].approvalRequired).toBe(true);
  });
});

describe('setRequireApprovalDefault backfill', () => {
  beforeEach(async () => { await reset(); });

  it('persists the flag so it survives a reload', async () => {
    await useChoreStore.getState().setRequireApprovalDefault(true);
    expect(await configGet(APPROVAL_DEFAULT_CONFIG_KEY)).toBe('true');
    expect(useChoreStore.getState().requireApprovalDefault).toBe(true);

    await useChoreStore.getState().setRequireApprovalDefault(false);
    expect(await configGet(APPROVAL_DEFAULT_CONFIG_KEY)).toBe('false');
  });

  it('flips still-unfinished instances so today\'s chores obey the new rule', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    expect(useChoreStore.getState().instances[0].approvalRequired).toBe(false);

    await useChoreStore.getState().setRequireApprovalDefault(true);
    expect(useChoreStore.getState().instances[0].approvalRequired).toBe(true);
  });

  it('also flips overdue instances', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    // Roll the clock forward a day so yesterday's pending becomes overdue.
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 2));
    const overdue = useChoreStore.getState().instances.find((i) => i.status === 'overdue')!;
    expect(overdue).toBeDefined();

    await useChoreStore.getState().setRequireApprovalDefault(true);
    const after = useChoreStore.getState().instances.find((i) => i.id === overdue.id)!;
    expect(after.approvalRequired).toBe(true);
  });

  it('NEVER touches a completed instance - the child keeps the points they earned', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    const inst = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({
      ...inst, status: 'done', completedAt: '2026-06-01T10:00:00.000Z',
    });
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(5);

    await useChoreStore.getState().setRequireApprovalDefault(true);

    const after = useChoreStore.getState().instances.find((i) => i.id === inst.id)!;
    expect(after.approvalRequired).toBe(false);
    // The regression this whole design exists to prevent:
    expect(useChoreStore.getState().getLedger(CHILD).earned).toBe(5);
  });

  it('does not resurrect a dismissed instance into the approval queue', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));
    const inst = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({ ...inst, status: 'dismissed' });

    await useChoreStore.getState().setRequireApprovalDefault(true);

    const after = useChoreStore.getState().instances.find((i) => i.id === inst.id)!;
    expect(after.approvalRequired).toBe(false);
  });

  it('turning it back off restores each pending chore to its own setting', async () => {
    useChoreStore.setState({ chores: [chore('c1', 5, false), chore('c2', 3, true)] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 1));

    await useChoreStore.getState().setRequireApprovalDefault(true);
    expect(useChoreStore.getState().instances.every((i) => i.approvalRequired)).toBe(true);

    await useChoreStore.getState().setRequireApprovalDefault(false);
    const byChore = Object.fromEntries(
      useChoreStore.getState().instances.map((i) => [i.choreId, i.approvalRequired])
    );
    expect(byChore.c1).toBe(false); // its own toggle is off
    expect(byChore.c2).toBe(true);  // its own toggle is on - must survive
  });
});
