/**
 * A grown-up's "reject" in the approval queue decides from the stored chore.
 *
 * AdminScreen.dismissChore wrote the queue's in-memory copy back. With no
 * cross-tab sync, that copy can be stale: another tab may have approved the
 * chore, or the child may have undone it. Rejecting then overwrote the
 * approval (keeping approvedAt on a dismissed row) or dismissed a chore the
 * child had taken back to redo.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { A, PARENT, S, boot, chore, freshDb, seed, todayOf, complete } from './audit/harness';
import { dbGet } from '../src/db/indexedDB';

beforeEach(async () => {
  await freshDb();
  await seed([chore('c1', { assigneeIds: [A], requiresApproval: true, points: 10 })]);
  await boot();
});

describe('reject decides from the stored chore', () => {
  it('rejects a finished chore nobody has approved, with the note', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    const rejected = await S().rejectInstance(inst.id, { note: '  Not done properly  ' });
    expect(rejected?.status).toBe('dismissed');
    const stored = await dbGet('choreInstances', inst.id);
    expect(stored?.status).toBe('dismissed');
    expect(stored?.parentNote).toBe('Not done properly');
  });

  it('does not overturn an approval made in another tab', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().approveInstance(inst.id, { approvedBy: PARENT });

    expect(await S().rejectInstance(inst.id, { note: 'No' })).toBeNull();
    const stored = await dbGet('choreInstances', inst.id);
    expect(stored?.status).toBe('done');
    expect(stored?.approvedAt).toBeDefined();
    expect(S().getLedger(A).earned).toBe(10);
  });

  it('does not dismiss a chore the child has undone to redo', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().undoInstance(inst.id, 'done');

    expect(await S().rejectInstance(inst.id, {})).toBeNull();
    expect((await dbGet('choreInstances', inst.id))?.status).toBe('pending');
  });
});
