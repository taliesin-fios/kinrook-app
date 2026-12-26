/**
 * Grouping chores into routines.
 *
 * The whole design rests on grouping running AFTER filtering, so the two cases
 * marked THE BUG are the ones that matter: a group must never swallow chores
 * into a header nobody can see, and progress must describe the list it is
 * actually shown next to.
 */
import { describe, it, expect } from 'vitest';
import { groupByRoutine, sortByRoutineOrder } from '../src/lib/routineGrouping';
import { bucketOf } from '../src/lib/choreStatus';
import type { Chore, ChoreInstance, Routine } from '../src/types';

const KID = 'member-kid-1';
const DAY = '2026-09-11';

function routine(id: string, over: Partial<Routine> = {}): Routine {
  return {
    id, title: id, order: 0, active: true,
    createdBy: 'member-parent-1', updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function chore(id: string, over: Partial<Chore> = {}): Chore {
  return {
    id, title: id, assigneeIds: [KID], frequency: 'daily',
    points: 1, requiresApproval: false, active: true,
    createdBy: 'member-parent-1', updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function inst(choreId: string, over: Partial<ChoreInstance> = {}): ChoreInstance {
  return {
    id: `ci-${choreId}`, choreId, dueDate: DAY, assigneeId: KID,
    status: 'pending', pointValue: 1, approvalRequired: false, choreTitle: choreId,
    ...over,
  };
}

describe('groupByRoutine', () => {
  it('puts each chore under its routine, and the rest in ungrouped', () => {
    const routines = [routine('morning')];
    const chores = [chore('teeth', { routineId: 'morning' }), chore('dishes')];
    const { groups, ungrouped } = groupByRoutine(
      [inst('teeth'), inst('dishes')], chores, routines
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].routine.id).toBe('morning');
    expect(groups[0].instances.map((i) => i.choreId)).toEqual(['teeth']);
    expect(ungrouped.map((i) => i.choreId)).toEqual(['dishes']);
  });

  it('orders routines by order, then title for ties', () => {
    const routines = [
      routine('bedtime', { order: 2, title: 'Bedtime' }),
      routine('morning', { order: 1, title: 'Morning' }),
      routine('after',   { order: 1, title: 'After school' }),
    ];
    const chores = ['bedtime', 'morning', 'after'].map((r) =>
      chore(`c-${r}`, { routineId: r })
    );
    const { groups } = groupByRoutine(
      chores.map((c) => inst(c.id)), chores, routines
    );
    expect(groups.map((g) => g.routine.title)).toEqual(['After school', 'Morning', 'Bedtime']);
  });

  it('orders chores within a routine by routineOrder, then title', () => {
    const routines = [routine('morning')];
    const chores = [
      chore('teeth',   { routineId: 'morning', routineOrder: 2 }),
      chore('dressed', { routineId: 'morning', routineOrder: 1 }),
      chore('bag',     { routineId: 'morning' }),          // no order - sorts last
      chore('apple',   { routineId: 'morning' }),
    ];
    const { groups } = groupByRoutine(
      chores.map((c) => inst(c.id)), chores, routines
    );
    expect(groups[0].instances.map((i) => i.choreId)).toEqual(['dressed', 'teeth', 'apple', 'bag']);
  });

  it('preserves input order for ungrouped chores', () => {
    const chores = [chore('c'), chore('a'), chore('b')];
    const { ungrouped } = groupByRoutine(
      [inst('c'), inst('a'), inst('b')], chores, []
    );
    expect(ungrouped.map((i) => i.choreId)).toEqual(['c', 'a', 'b']);
  });

  it('THE BUG: a chore pointing at a deleted routine falls into ungrouped, not a phantom group. Keying the map on routineId alone emits one group per key, so a removed routine produced a headerless group whose chores nobody could see or reach.', () => {
    const chores = [chore('teeth', { routineId: 'routine-that-was-deleted' })];
    const { groups, ungrouped } = groupByRoutine([inst('teeth')], chores, []);
    expect(groups).toHaveLength(0);
    expect(ungrouped.map((i) => i.choreId)).toEqual(['teeth']);
  });

  it('a retired routine also releases its chores rather than hiding them', () => {
    const routines = [routine('morning', { active: false })];
    const chores = [chore('teeth', { routineId: 'morning' })];
    const { groups, ungrouped } = groupByRoutine([inst('teeth')], chores, routines);
    expect(groups).toHaveLength(0);
    expect(ungrouped).toHaveLength(1);
  });

  it('counts waiting-for-approval as done for progress - the child has finished it either way', () => {
    const routines = [routine('morning')];
    const chores = [
      chore('teeth',   { routineId: 'morning', requiresApproval: true }),
      chore('dressed', { routineId: 'morning' }),
    ];
    const { groups } = groupByRoutine([
      inst('teeth',   { status: 'done', approvalRequired: true, completedAt: 'x' }),
      inst('dressed', { status: 'pending' }),
    ], chores, routines);
    expect(groups[0].doneCount).toBe(1);
    expect(groups[0].totalCount).toBe(2);
  });

  it('excludes skipped chores from both halves of the progress fraction', () => {
    const routines = [routine('morning')];
    const chores = [
      chore('teeth',   { routineId: 'morning' }),
      chore('dressed', { routineId: 'morning' }),
    ];
    const { groups } = groupByRoutine([
      inst('teeth',   { status: 'done', completedAt: 'x' }),
      inst('dressed', { status: 'dismissed' }),
    ], chores, routines);
    expect(groups[0].doneCount).toBe(1);
    expect(groups[0].totalCount).toBe(1);
  });

  it('THE BUG: grouping runs on the already-filtered list, so filtering to Done must give a group reading 2/2. Grouping first and filtering inside each group looks equivalent and is not - it reported "2/5" on a tab that was only showing the 2.', () => {
    const routines = [routine('morning')];
    const chores = ['a', 'b', 'c', 'd', 'e'].map((id) => chore(id, { routineId: 'morning' }));
    const all = [
      inst('a', { status: 'done', completedAt: 'x' }),
      inst('b', { status: 'done', completedAt: 'x' }),
      inst('c'), inst('d'), inst('e'),
    ];

    // Exactly what the screen does: filter, then group.
    const doneOnly = all.filter((i) => bucketOf(i, chores) === 'done');
    const { groups } = groupByRoutine(doneOnly, chores, routines);

    expect(groups[0].doneCount).toBe(2);
    expect(groups[0].totalCount).toBe(2);
  });

  it('a routine with every chore filtered out produces no group at all', () => {
    const routines = [routine('morning')];
    const chores = [chore('teeth', { routineId: 'morning' })];
    const { groups } = groupByRoutine([], chores, routines);
    expect(groups).toHaveLength(0);
  });

  it('never loses an instance - every input lands in exactly one place', () => {
    const routines = [routine('morning'), routine('bedtime', { order: 1 })];
    const chores = [
      chore('teeth',   { routineId: 'morning' }),
      chore('pyjamas', { routineId: 'bedtime' }),
      chore('gone',    { routineId: 'no-such-routine' }),
      chore('dishes'),
    ];
    const all = chores.map((c) => inst(c.id));
    const { groups, ungrouped } = groupByRoutine(all, chores, routines);

    const seen = [...groups.flatMap((g) => g.instances), ...ungrouped].map((i) => i.id);
    expect(seen.sort()).toEqual(all.map((i) => i.id).sort());
  });
});

describe('sortByRoutineOrder (the Little view, which shows no groups)', () => {
  it('still runs the morning in order - get dressed before brush teeth, not alphabetically', () => {
    const routines = [routine('morning', { order: 0 }), routine('bedtime', { order: 1 })];
    const chores = [
      chore('teeth',   { routineId: 'morning', routineOrder: 2 }),
      chore('dressed', { routineId: 'morning', routineOrder: 1 }),
      chore('pyjamas', { routineId: 'bedtime', routineOrder: 1 }),
    ];
    const sorted = sortByRoutineOrder(
      [inst('pyjamas'), inst('teeth'), inst('dressed')], chores, routines
    );
    expect(sorted.map((i) => i.choreId)).toEqual(['dressed', 'teeth', 'pyjamas']);
  });

  it('puts chores in no routine last rather than dropping them', () => {
    const routines = [routine('morning', { order: 0 })];
    const chores = [chore('loose'), chore('teeth', { routineId: 'morning' })];
    const sorted = sortByRoutineOrder([inst('loose'), inst('teeth')], chores, routines);
    expect(sorted.map((i) => i.choreId)).toEqual(['teeth', 'loose']);
  });

  it('does not mutate the array it was given', () => {
    const chores = [chore('a'), chore('b')];
    const input = [inst('b'), inst('a')];
    sortByRoutineOrder(input, chores, []);
    expect(input.map((i) => i.choreId)).toEqual(['b', 'a']);
  });
});
