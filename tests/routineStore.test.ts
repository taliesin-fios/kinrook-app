/**
 * Routine records in the store.
 *
 * The one behaviour worth pinning hard: removing a routine removes the
 * grouping, not the chores.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import { useChoreStore } from '../src/store/choreStore';
import { __resetDbSingleton, dbGetAll } from '../src/db/indexedDB';
import type { Chore, ChoreInstance, Routine } from '../src/types';

const PARENT = 'member-parent-1';

function routine(id: string, over: Partial<Routine> = {}): Routine {
  return {
    id, title: id, order: 0, active: true,
    createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z', ...over,
  };
}

function chore(id: string, over: Partial<Chore> = {}): Chore {
  return {
    id, title: id, assigneeIds: ['member-kid-1'], frequency: 'daily',
    points: 1, requiresApproval: false, active: true,
    createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z', ...over,
  };
}

function instance(id: string, choreId: string): ChoreInstance {
  return {
    id, choreId, dueDate: '2026-09-11', assigneeId: 'member-kid-1',
    status: 'pending', pointValue: 1, approvalRequired: false,
  };
}

describe('routine records', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
    __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
    useChoreStore.setState({
      chores: [], instances: [], rewards: [], redemptions: [], routines: [],
    });
  });

  it('round-trips through the database', async () => {
    await useChoreStore.getState().addRoutine(routine('morning', { title: 'Morning routine' }));
    expect(await dbGetAll('routines')).toHaveLength(1);

    await useChoreStore.getState().loadAll();
    expect(useChoreStore.getState().routines.map((r) => r.title)).toEqual(['Morning routine']);
  });

  it('updates in place rather than appending a duplicate', async () => {
    await useChoreStore.getState().addRoutine(routine('morning', { title: 'Morning' }));
    await useChoreStore.getState().updateRoutine(routine('morning', { title: 'Before school' }));
    expect(useChoreStore.getState().routines).toHaveLength(1);
    expect(useChoreStore.getState().routines[0].title).toBe('Before school');
  });

  it('THE BUG: removing a routine must NOT delete the chores in it. Cascading the way removeChore cascades its instances would mean a grown-up tidying up their groups silently destroyed the chores inside them - and "remove this grouping" can never mean that.', async () => {
    useChoreStore.setState({
      routines: [routine('morning')],
      chores: [
        chore('teeth', { routineId: 'morning', routineOrder: 1 }),
        chore('dishes'),
      ],
      instances: [instance('ci-1', 'teeth')],
      rewards: [], redemptions: [],
    });

    await useChoreStore.getState().removeRoutine('morning');

    const { chores, instances, routines } = useChoreStore.getState();
    expect(routines).toHaveLength(0);
    expect(chores).toHaveLength(2);
    expect(instances).toHaveLength(1);

    // The chore survives, simply ungrouped.
    const teeth = chores.find((c) => c.id === 'teeth')!;
    expect(teeth.routineId).toBeUndefined();
    expect(teeth.routineOrder).toBeUndefined();
  });

  it('the ungrouping is persisted, not only applied in memory', async () => {
    await useChoreStore.getState().addRoutine(routine('morning'));
    await useChoreStore.getState().addChore(chore('teeth', { routineId: 'morning' }));

    await useChoreStore.getState().removeRoutine('morning');

    const saved = await dbGetAll('chores');
    expect(saved[0].routineId).toBeUndefined();
  });

  it('leaves chores in other routines alone', async () => {
    useChoreStore.setState({
      routines: [routine('morning'), routine('bedtime')],
      chores: [
        chore('teeth',   { routineId: 'morning' }),
        chore('pyjamas', { routineId: 'bedtime' }),
      ],
      instances: [], rewards: [], redemptions: [],
    });

    await useChoreStore.getState().removeRoutine('morning');
    expect(useChoreStore.getState().chores.find((c) => c.id === 'pyjamas')!.routineId).toBe('bedtime');
  });
});
