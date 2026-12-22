/**
 * Tests for the child-facing chore filter buckets (src/lib/choreStatus.ts).
 *
 * Two regressions are pinned here:
 *
 * 1. Every generated chore has status 'pending', which the UI labelled
 *    "Pending" - so families read "waiting on a grown-up" and thought the tab
 *    was broken. 'pending'/'overdue' must bucket as To Do, and the genuinely
 *    stuck state (done + needs approval + not approved) must have its own
 *    Waiting bucket.
 *
 * 2. The "waiting" badge used to read the LIVE Chore.requiresApproval while
 *    the points ledger read the per-instance snapshot, so the two could
 *    disagree after a parent edited the chore. describeInstance must follow
 *    the snapshot, exactly like resolveInstanceValue/getLedger do.
 */
import { describe, it, expect } from 'vitest';
import { describeInstance, bucketOf, anyNeedsApproval } from '../src/lib/choreStatus';
import type { Chore, ChoreInstance, ChoreInstanceStatus } from '../src/types';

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

function inst(
  id: string,
  choreId: string,
  status: ChoreInstanceStatus,
  extra: Partial<ChoreInstance> = {}
): ChoreInstance {
  return {
    id,
    choreId,
    assigneeId: CHILD,
    dueDate: '2026-01-01',
    status,
    ...extra,
  };
}

describe('describeInstance - buckets', () => {
  const chores = [chore('c1', 5), chore('c2', 3, true)];

  it('buckets not-yet-done chores as To Do, never as Waiting', () => {
    expect(bucketOf(inst('i1', 'c1', 'pending'), chores)).toBe('todo');
    expect(bucketOf(inst('i2', 'c1', 'overdue'), chores)).toBe('todo');
  });

  it('buckets a done chore that needs no approval as Done', () => {
    expect(bucketOf(inst('i3', 'c1', 'done'), chores)).toBe('done');
  });

  it('buckets a done chore awaiting a grown-up as Waiting', () => {
    expect(bucketOf(inst('i4', 'c2', 'done'), chores)).toBe('waiting');
  });

  it('moves an approved chore out of Waiting and into Done', () => {
    const approved = inst('i5', 'c2', 'done', { approvedAt: '2026-01-01T10:00:00.000Z' });
    expect(bucketOf(approved, chores)).toBe('done');
  });

  it('gives dismissed chores no bucket, so they show only under All', () => {
    expect(bucketOf(inst('i6', 'c1', 'dismissed'), chores)).toBeNull();
  });

  it('returns no bucket crash for an instance whose chore was deleted', () => {
    const orphan = inst('i7', 'gone', 'done');
    const view = describeInstance(orphan, chores);
    expect(view.bucket).toBe('done');
    expect(view.points).toBe(0);
    expect(view.requiresApproval).toBe(false);
  });
});

describe('describeInstance - snapshot beats the live chore', () => {
  it('keeps a completed instance in Waiting after the parent turns approval OFF', () => {
    // Snapshot said approval was required when the chore was completed.
    const live = [chore('c1', 5, false)];
    const snapshotted = inst('i1', 'c1', 'done', {
      pointValue: 5,
      approvalRequired: true,
      choreTitle: 'Chore c1',
    });
    expect(describeInstance(snapshotted, live).awaitingApproval).toBe(true);
    expect(bucketOf(snapshotted, live)).toBe('waiting');
  });

  it('does not drag a completed instance into Waiting when approval is turned ON later', () => {
    const live = [chore('c1', 5, true)];
    const snapshotted = inst('i1', 'c1', 'done', {
      pointValue: 5,
      approvalRequired: false,
      choreTitle: 'Chore c1',
    });
    expect(bucketOf(snapshotted, live)).toBe('done');
  });

  it('reports the snapshotted point value, not the parent-edited one', () => {
    const live = [chore('c1', 99)];
    const snapshotted = inst('i1', 'c1', 'pending', {
      pointValue: 5,
      approvalRequired: false,
      choreTitle: 'Chore c1',
    });
    expect(describeInstance(snapshotted, live).points).toBe(5);
  });

  it('falls back to the live chore for pre-snapshot instances', () => {
    const live = [chore('c1', 7, true)];
    const legacy = inst('i1', 'c1', 'done'); // no pointValue/approvalRequired
    const view = describeInstance(legacy, live);
    expect(view.points).toBe(7);
    expect(view.awaitingApproval).toBe(true);
  });
});

describe('anyNeedsApproval', () => {
  const chores = [chore('c1', 5), chore('c2', 3, true)];

  it('is false when no chore in view uses approval, so the pill stays hidden', () => {
    expect(anyNeedsApproval([inst('i1', 'c1', 'pending')], chores)).toBe(false);
  });

  it('is true as soon as one instance requires approval', () => {
    expect(
      anyNeedsApproval([inst('i1', 'c1', 'pending'), inst('i2', 'c2', 'pending')], chores)
    ).toBe(true);
  });

  it('is true for an already-approved instance, so the tab does not vanish mid-session', () => {
    const approved = inst('i1', 'c2', 'done', { approvedAt: '2026-01-01T10:00:00.000Z' });
    expect(anyNeedsApproval([approved], chores)).toBe(true);
  });
});
