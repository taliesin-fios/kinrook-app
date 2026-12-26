/**
 * Tests for weeklyEarnedPoints, the leaderboard's ranking metric. Ranks by
 * points earned THIS WEEK, not lifetime, so age gaps between siblings don't
 * make it a foregone conclusion - see the design note in src/lib/leaderboard.ts.
 */
import { describe, it, expect } from 'vitest';
import { weeklyEarnedPoints } from '../src/lib/leaderboard';
import type { Chore, ChoreInstance } from '../src/types';

const CHILD = 'child-1';
const WEEK_START = '2026-06-01'; // a Sunday
const TODAY = '2026-06-03';

function chore(id: string, points: number): Chore {
  return {
    id, title: `Chore ${id}`, assigneeIds: [CHILD], frequency: 'daily',
    points, requiresApproval: false, active: true,
    createdBy: 'parent-1', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function doneInstance(id: string, choreId: string, dueDate: string, over: Partial<ChoreInstance> = {}): ChoreInstance {
  return { id, choreId, dueDate, assigneeId: CHILD, status: 'done', ...over };
}

describe('weeklyEarnedPoints', () => {
  it('sums points from done instances within the week window', () => {
    const instances = [
      doneInstance('i1', 'c1', '2026-06-01'),
      doneInstance('i2', 'c1', '2026-06-02'),
    ];
    expect(weeklyEarnedPoints(CHILD, instances, [chore('c1', 5)], WEEK_START, TODAY)).toBe(10);
  });

  it('excludes instances due before the week starts', () => {
    const instances = [doneInstance('i1', 'c1', '2026-05-31')]; // Saturday, prior week
    expect(weeklyEarnedPoints(CHILD, instances, [chore('c1', 5)], WEEK_START, TODAY)).toBe(0);
  });

  it('excludes instances due after today', () => {
    const instances = [doneInstance('i1', 'c1', '2026-06-10')];
    expect(weeklyEarnedPoints(CHILD, instances, [chore('c1', 5)], WEEK_START, TODAY)).toBe(0);
  });

  it('excludes instances that are not done', () => {
    const instances: ChoreInstance[] = [{ ...doneInstance('i1', 'c1', '2026-06-01'), status: 'pending' }];
    expect(weeklyEarnedPoints(CHILD, instances, [chore('c1', 5)], WEEK_START, TODAY)).toBe(0);
  });

  it('excludes a different child\'s instances', () => {
    const instances = [{ ...doneInstance('i1', 'c1', '2026-06-01'), assigneeId: 'child-2' }];
    expect(weeklyEarnedPoints(CHILD, instances, [chore('c1', 5)], WEEK_START, TODAY)).toBe(0);
  });

  it('uses the point-value snapshot, not the live chore, when both exist', () => {
    // Chore now worth 99, but the instance snapshot says it was worth 5 when completed.
    const instances = [doneInstance('i1', 'c1', '2026-06-01', { pointValue: 5, approvalRequired: false })];
    expect(weeklyEarnedPoints(CHILD, instances, [chore('c1', 99)], WEEK_START, TODAY)).toBe(5);
  });
});
