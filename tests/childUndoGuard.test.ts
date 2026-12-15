/**
 * A child's Undo must not reverse a grown-up's decision.
 *
 * Found in the parent/child permission review that followed the QA review.
 * Approve and Send back both decide from the stored row (deep audit H9); the
 * child's Undo wrote the screen's in-memory copy back instead. If a grown-up
 * approved the chore inside the undo window - from another tab or device -
 * Undo turned it back to pending while it kept approvedAt, and the child's
 * next tap counted as approved with no new approval.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { A, PARENT, S, boot, chore, freshDb, seed, todayOf, complete } from './audit/harness';
import { dbGet } from '../src/db/indexedDB';

beforeEach(async () => {
  await freshDb();
  await seed([chore('c1', { assigneeIds: [A], requiresApproval: true, points: 10 })]);
  await boot();
});

describe('undo decides from the stored chore', () => {
  it('undoes a finished chore nobody has approved yet', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    const undone = await S().undoInstance(inst.id, 'done');
    expect(undone?.status).toBe('pending');
    expect((await dbGet('choreInstances', inst.id))?.completedAt).toBeUndefined();
  });

  it('THE BUG: refuses to undo a chore a grown-up approved in the meantime', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().approveInstance(inst.id, { approvedBy: PARENT });

    expect(await S().undoInstance(inst.id, 'done')).toBeNull();
    const stored = await dbGet('choreInstances', inst.id);
    expect(stored?.status).toBe('done');
    expect(stored?.approvedAt).toBeDefined();
    expect(S().getLedger(A).earned).toBe(10);
  });

  it('undoes a skip only while the chore is still skipped', async () => {
    const [inst] = todayOf(A, 'c1');
    await S().updateInstance({ ...inst, status: 'dismissed' });
    expect((await S().undoInstance(inst.id, 'skip'))?.status).toBe('pending');
    // Already back to pending: a second undo changes nothing.
    expect(await S().undoInstance(inst.id, 'skip')).toBeNull();
  });
});

describe('a child\'s note never rewrites the rest of the chore', () => {
  it('keeps an approval made after the screen last read the chore', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().approveInstance(inst.id, { approvedBy: PARENT });
    await S().setCompletionNote(inst.id, '  Did the corners too  ');
    const stored = await dbGet('choreInstances', inst.id);
    expect(stored?.completionNote).toBe('Did the corners too');
    expect(stored?.approvedAt).toBeDefined();
  });
});

describe('a child\'s photo never rewrites the rest of the chore', () => {
  it('keeps an approval made while the photo was being saved', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().approveInstance(inst.id, { approvedBy: PARENT });
    expect(await S().setCompletionPhoto(inst.id, '2026-01-01T00:00:00.000Z')).toBe(true);
    const stored = await dbGet('choreInstances', inst.id);
    expect(stored?.hasPhoto).toBe(true);
    expect(stored?.approvedAt).toBeDefined();
  });

  it('does not attach a photo to a chore that was undone in the meantime', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().undoInstance(inst.id, 'done');
    expect(await S().setCompletionPhoto(inst.id, '2026-01-01T00:00:00.000Z')).toBe(false);
    expect((await dbGet('choreInstances', inst.id))?.hasPhoto).toBeFalsy();
  });
});
