/**
 * Audit H24: changing a child to a grown-up kept their chore assignments, so
 * chores kept being generated for someone no screen shows a chore list to.
 * Now they come off every chore and reward, while their history stays.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { A, B, S, boot, chore, completeToday, freshDb, reward, seed, todayOf, midnightTick } from './audit/harness';
import { dbGetAll } from '../src/db/indexedDB';

beforeEach(async () => {
  await freshDb();
});

describe('a child who becomes a grown-up', () => {
  it('comes off their chores and rewards, and gets no new chores', async () => {
    await seed(
      [chore('c1', { assigneeIds: [A, B] }), chore('c2', { assigneeIds: [A] })],
      [reward('r1', 10, { memberIds: [A] }), reward('r2', 10, { memberIds: [A, B] })],
    );
    await boot();
    expect(todayOf(A).length).toBe(2);

    await S().unassignMember(A);

    expect(todayOf(A)).toEqual([]);
    expect(S().chores.find((c) => c.id === 'c1')?.assigneeIds).toEqual([B]);
    expect(S().chores.find((c) => c.id === 'c2')?.assigneeIds).toEqual([]);
    expect(S().rewards.find((r) => r.id === 'r1')?.memberIds).toBeUndefined();
    expect(S().rewards.find((r) => r.id === 'r2')?.memberIds).toEqual([B]);

    // Stored, not just in memory: a cold start and a new day bring nothing back.
    await boot();
    await midnightTick();
    expect(todayOf(A)).toEqual([]);
    expect((await dbGetAll('chores')).find((c) => c.id === 'c1')?.assigneeIds).toEqual([B]);
    // The other child is untouched.
    expect(todayOf(B).length).toBe(1);
  });

  it('keeps what they already finished, so their points stay', async () => {
    await seed([chore('c1', { assigneeIds: [A], points: 7 })]);
    await boot();
    await completeToday(A, 'c1');
    const before = S().getTotalPoints(A);
    expect(before).toBe(7);

    await S().unassignMember(A);

    expect(todayOf(A).map((i) => i.status)).toEqual(['done']);
    expect(S().getTotalPoints(A)).toBe(before);
  });
});
