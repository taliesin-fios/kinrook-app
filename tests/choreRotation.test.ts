/**
 * Tests for round-robin chore rotation in choreStore.generateInstances.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { localDateStr } from '../src/lib/utils';
import type { Chore } from '../src/types';
import { keepFixturesStored } from './storedFixtures';

keepFixturesStored();

function makeChore(over: Partial<Chore>): Chore {
  return {
    id: 'chore-rot',
    title: 'Dishes',
    assigneeIds: ['kidA', 'kidB', 'kidC'],
    frequency: 'daily',
    points: 1,
    requiresApproval: false,
    active: true,
    rotate: true,
    createdBy: 'dad',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}

describe('chore rotation (round-robin)', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('creates exactly one instance per day, cycling through assignees', async () => {
    useChoreStore.setState({ chores: [makeChore({})] });
    const store = useChoreStore.getState();

    // Three consecutive days
    const days = [new Date(2026, 5, 1), new Date(2026, 5, 2), new Date(2026, 5, 3)];
    for (const d of days) await store.generateInstances(d);

    const insts = useChoreStore.getState().instances;
    // One instance per day - not one per assignee per day
    expect(insts).toHaveLength(3);
    // Each day is owned by a single, distinct child (full rotation over 3 days)
    const assignees = new Set(insts.map((i) => i.assigneeId));
    expect(assignees).toEqual(new Set(['kidA', 'kidB', 'kidC']));
    // Each day has exactly one instance
    for (const d of days) {
      const ds = localDateStr(d);
      expect(insts.filter((i) => i.dueDate === ds)).toHaveLength(1);
    }
  });

  it('is deterministic - the same date always maps to the same child', async () => {
    useChoreStore.setState({ chores: [makeChore({})] });
    const store = useChoreStore.getState();
    const day = new Date(2026, 5, 1);
    await store.generateInstances(day);
    const first = useChoreStore.getState().instances.find((i) => i.dueDate === localDateStr(day))!;

    // Regenerating must not create a duplicate or reassign
    await store.generateInstances(day);
    const matching = useChoreStore.getState().instances.filter((i) => i.dueDate === localDateStr(day));
    expect(matching).toHaveLength(1);
    expect(matching[0].assigneeId).toBe(first.assigneeId);
  });

  it('non-rotating chores still assign every child each day', async () => {
    useChoreStore.setState({ chores: [makeChore({ rotate: false })] });
    const store = useChoreStore.getState();
    await store.generateInstances(new Date(2026, 5, 1));
    expect(useChoreStore.getState().instances).toHaveLength(3);
  });
});
