/**
 * Saving a chore in Admin reconciles the copies already handed out (deep
 * audit H1, H3, H4). The audit tests pin the headline cases; these pin the
 * edges: what must NOT change.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dbGetAll } from '../src/db/indexedDB';
import { A, B, S, at, boot, chore, completeToday, freshDb, instancesOf, seed, todayOf } from './audit/harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(2026, 10, 7, 9); // Wednesday
  await freshDb();
});
afterEach(() => { vi.useRealTimers(); });

describe('reconciling a saved chore', () => {
  it('renaming a chore renames today\'s copy and leaves its schedule start alone', async () => {
    await seed([chore('dishes')]);
    await boot();
    const before = S().chores[0].scheduledFrom;
    await S().updateChore({ ...S().chores[0], title: 'Dishes after dinner' });
    expect(todayOf(A, 'dishes')[0].choreTitle).toBe('Dishes after dinner');
    expect(S().chores[0].scheduledFrom).toBe(before);
  });

  it('moving a chore into a routine is not a schedule change', async () => {
    await seed([chore('teeth', { frequency: 'weekly', weekDays: [1, 3, 5], weekDay: 1 })]);
    at(2026, 10, 5, 9); await boot();                 // Monday: Mon/Wed/Fri this week
    at(2026, 10, 7, 9);
    await S().updateChore({ ...S().chores[0], routineId: 'morning', routineOrder: 0 });
    expect(S().chores[0].scheduledFrom).toBeUndefined(); // a pre-existing chore stays unstamped
    expect(instancesOf(A, 'teeth').map((i) => i.dueDate).sort()).toEqual(['2026-10-05', '2026-10-07', '2026-10-09']);
  });

  it('a day the child already missed stays on record when only the points change', async () => {
    await seed([chore('dishes', { points: 5 })]);
    at(2026, 10, 6, 9); await boot();                 // Tuesday, not done
    at(2026, 10, 7, 9); await boot();                 // Wednesday: Tuesday is overdue
    await S().updateChore({ ...S().chores[0], points: 9 });
    const tue = instancesOf(A, 'dishes').find((i) => i.dueDate === '2026-10-06')!;
    expect(tue.status).toBe('overdue');
    expect(tue.pointValue).toBe(5);                  // what it was worth when missed
    expect(todayOf(A, 'dishes')[0].pointValue).toBe(9);
  });

  it('turning a chore off keeps the work already done, on disk and in the balance', async () => {
    await seed([chore('dishes', { points: 5 })]);
    await boot();
    await completeToday(A);
    await S().updateChore({ ...S().chores[0], active: false });
    expect(S().getLedger(A).earned).toBe(5);
    expect((await dbGetAll('choreInstances')).filter((i) => i.status === 'done')).toHaveLength(1);
  });

  it('re-assigning moves today\'s chore to the new child at once, without a reload', async () => {
    await seed([chore('dishes', { assigneeIds: [A] })]);
    await boot();
    await S().updateChore({ ...S().chores[0], assigneeIds: [B] });
    expect(todayOf(A, 'dishes')).toHaveLength(0);
    expect(todayOf(B, 'dishes')).toHaveLength(1);
    expect((await dbGetAll('choreInstances')).filter((i) => i.assigneeId === A)).toHaveLength(0);
  });

  it('chores saved before scheduledFrom existed generate exactly as before', async () => {
    await seed([chore('bins', { frequency: 'weekly', weekDays: [1, 3, 5], weekDay: 1 })]);
    await boot();                                     // Wednesday boot, no stamp on the seeded chore
    expect(instancesOf(A, 'bins').map((i) => i.dueDate).sort()).toEqual(['2026-10-05', '2026-10-07', '2026-10-09']);
  });
});

describe('retiring a chore (deep audit H2)', () => {
  it('a chore with no finished work is simply removed - nothing to keep', async () => {
    await seed([chore('dishes')]);
    await boot();
    await S().retireChore('dishes');
    expect(S().chores.find((c) => c.id === 'dishes')).toBeUndefined();
    expect(await dbGetAll('choreInstances')).toHaveLength(0);
  });

  it('a retired chore stops being handed out but keeps what was earned', async () => {
    await seed([chore('dishes', { points: 5 })]);
    at(2026, 10, 6, 9); await boot(); await completeToday(A);   // Tue: done
    at(2026, 10, 7, 9); await boot();                           // Wed: pending
    await S().retireChore('dishes');
    const c = S().chores.find((x) => x.id === 'dishes')!;
    expect(c.active).toBe(false);
    expect(c.retiredAt).toBeTruthy();
    expect(todayOf(A, 'dishes')).toHaveLength(0);              // today's copy withdrawn
    expect(S().getLedger(A).earned).toBe(5);
    at(2026, 10, 8, 9); await boot();
    expect(todayOf(A, 'dishes')).toHaveLength(0);              // and nothing new tomorrow
  });

  it('restoring brings it back from today, without back-filling the days it was retired', async () => {
    await seed([chore('dishes', { points: 5 })]);
    at(2026, 10, 6, 9); await boot(); await completeToday(A);
    await S().retireChore('dishes');
    at(2026, 10, 9, 9); await boot();
    await S().restoreChore('dishes');
    const c = S().chores.find((x) => x.id === 'dishes')!;
    expect(c.active).toBe(true);
    expect(c.retiredAt).toBeUndefined();
    expect(todayOf(A, 'dishes')).toHaveLength(1);
    expect(instancesOf(A, 'dishes').map((i) => i.dueDate).sort()).toEqual(['2026-10-06', '2026-10-09']);
  });
});
