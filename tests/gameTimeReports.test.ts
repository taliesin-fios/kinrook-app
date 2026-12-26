/**
 * Daily and weekly reporting.
 *
 * The thing these protect is the timezone boundary. Every date key in KinRook
 * is a LOCAL calendar day (localDateStr), never a UTC slice, because a
 * wall-mounted kiosk in a negative offset would otherwise roll over to
 * tomorrow during the evening - and "game time today" would disagree with
 * "chores today" for several hours every night.
 *
 * That is why a GameTimeEntry carries a `day` alongside its ISO instant, and
 * why these functions take and compare day strings rather than Dates.
 */
import { describe, it, expect } from 'vitest';
import {
  weekStartStr, monthStartStr, minutesPlayedBetween, gameTimeReport,
  pointsEarnedBetween, pointsSpentBetween,
} from '../src/lib/gameTimeReports';
import { localDateStr } from '../src/lib/utils';
import type { Chore, ChoreInstance, RewardRedemption } from '../src/types';
import type { GameTimeEntry } from '../src/lib/gameTime/types';

const KID = 'child-1';
const OTHER = 'child-2';

function played(day: string, minutes: number, id = `gt-${day}-${minutes}`): GameTimeEntry {
  return {
    id, memberId: KID, minutes: -minutes, kind: 'consumption',
    at: `${day}T18:00:00.000Z`, day, sessionId: `gs-${day}`,
  };
}

describe('week and month boundaries', () => {
  it('starts the week on Sunday, like the rest of the app', () => {
    // 2026-09-13 is a Sunday.
    expect(weekStartStr('2026-09-13')).toBe('2026-09-13');
    expect(weekStartStr('2026-09-14')).toBe('2026-09-13');   // Monday
    expect(weekStartStr('2026-09-19')).toBe('2026-09-13');   // Saturday
    expect(weekStartStr('2026-09-20')).toBe('2026-09-20');   // next Sunday
  });

  it('crosses a month boundary without losing the week', () => {
    expect(weekStartStr('2026-10-01')).toBe('2026-09-27');
  });

  it('crosses a year boundary', () => {
    expect(weekStartStr('2027-01-01')).toBe('2026-12-27');
  });

  it('finds the first of the month', () => {
    expect(monthStartStr('2026-09-13')).toBe('2026-09-01');
    expect(monthStartStr('2026-09-01')).toBe('2026-09-01');
  });

  it('defaults to today, in local terms', () => {
    expect(weekStartStr()).toBe(weekStartStr(localDateStr()));
  });
});

describe('minutes played', () => {
  const entries = [
    played('2026-09-12', 20),   // Saturday - previous week
    played('2026-09-13', 30),   // Sunday - week starts
    played('2026-09-15', 45),
    played('2026-09-16', 15),
  ];

  it('counts a single day', () => {
    expect(minutesPlayedBetween(KID, entries, '2026-09-15', '2026-09-15')).toBe(45);
  });

  it('counts an inclusive range at both ends', () => {
    expect(minutesPlayedBetween(KID, entries, '2026-09-13', '2026-09-16')).toBe(90);
  });

  it('rolls today, this week and this month together', () => {
    const r = gameTimeReport(KID, entries, '2026-09-16');
    expect(r).toEqual({ today: 15, thisWeek: 90, thisMonth: 110 });
  });

  it('THE POINT OF `day`: a late-evening session counts as today, not tomorrow', () => {
    // An instant that is already past midnight UTC but is still Tuesday
    // evening locally. Keying off `at` would file it under the 16th.
    const lateEvening: GameTimeEntry = {
      id: 'gt-late', memberId: KID, minutes: -25, kind: 'consumption',
      at: '2026-09-16T02:30:00.000Z', day: '2026-09-15',
    };
    expect(minutesPlayedBetween(KID, [lateEvening], '2026-09-15', '2026-09-15')).toBe(25);
    expect(minutesPlayedBetween(KID, [lateEvening], '2026-09-16', '2026-09-16')).toBe(0);
  });

  it('counts only time actually PLAYED, not minutes a grown-up took off', () => {
    const withCorrection: GameTimeEntry[] = [
      played('2026-09-15', 30),
      { id: 'gt-fix', memberId: KID, minutes: -10, kind: 'adjustment',
        at: '2026-09-15T19:00:00.000Z', day: '2026-09-15', reason: 'Counted twice' },
    ];
    // Reporting the correction as screen time would tell a parent their child
    // gamed for ten minutes that never happened.
    expect(minutesPlayedBetween(KID, withCorrection, '2026-09-15', '2026-09-15')).toBe(30);
  });

  it('ignores purchases - buying minutes is not playing them', () => {
    const bought: GameTimeEntry = {
      id: 'gt-buy', memberId: KID, minutes: 60, kind: 'purchase',
      at: '2026-09-15T10:00:00.000Z', day: '2026-09-15',
    };
    expect(minutesPlayedBetween(KID, [bought], '2026-09-15', '2026-09-15')).toBe(0);
  });

  it("never counts another child's time", () => {
    const theirs: GameTimeEntry = { ...played('2026-09-15', 99), id: 'gt-other', memberId: OTHER };
    expect(minutesPlayedBetween(KID, [theirs], '2026-09-01', '2026-09-30')).toBe(0);
  });
});

describe('points this week', () => {
  const chores: Chore[] = [{
    id: 'c1', title: 'Dishes', assigneeIds: [KID], frequency: 'daily',
    points: 10, requiresApproval: false, active: true,
    createdBy: 'p1', updatedAt: '2026-01-01T00:00:00.000Z',
  }];

  function done(dueDate: string, pointValue: number, over: Partial<ChoreInstance> = {}): ChoreInstance {
    return {
      id: `ci-${dueDate}-${pointValue}`, choreId: 'c1', dueDate, assigneeId: KID,
      status: 'done', completedAt: `${dueDate}T09:00:00.000Z`,
      pointValue, approvalRequired: false, choreTitle: 'Dishes', ...over,
    };
  }

  it('adds up the week and stops at the boundary', () => {
    const instances = [done('2026-09-12', 10), done('2026-09-13', 10), done('2026-09-15', 5)];
    expect(pointsEarnedBetween(KID, instances, chores, '2026-09-13', '2026-09-16')).toBe(15);
  });

  it('is NET - a deduction inside the week subtracts from it', () => {
    const instances = [done('2026-09-13', 10), done('2026-09-14', -4)];
    expect(pointsEarnedBetween(KID, instances, chores, '2026-09-13', '2026-09-16')).toBe(6);
  });

  it('does not count a chore still waiting on a grown-up, matching the balance', () => {
    const waiting = [done('2026-09-13', 10, { approvalRequired: true })];
    expect(pointsEarnedBetween(KID, waiting, chores, '2026-09-13', '2026-09-16')).toBe(0);

    const approved = [done('2026-09-13', 10, { approvalRequired: true, approvedAt: '2026-09-13T10:00:00.000Z' })];
    expect(pointsEarnedBetween(KID, approved, chores, '2026-09-13', '2026-09-16')).toBe(10);
  });

  it('counts spending on the day it was approved, not the day it was asked for', () => {
    const redemptions: RewardRedemption[] = [{
      id: 'r1', rewardId: 'rw', memberId: KID, pointsSpent: 40, status: 'approved',
      requestedAt: '2026-09-12T20:00:00.000Z',
      resolvedAt: new Date('2026-09-14T09:00:00').toISOString(),
    }];
    // Asked for on Saturday, approved on Monday - the points left on Monday.
    expect(pointsSpentBetween(KID, redemptions, '2026-09-13', '2026-09-16')).toBe(40);
    expect(pointsSpentBetween(KID, redemptions, '2026-09-06', '2026-09-12')).toBe(0);
  });

  it('excludes a refunded reward - those points came back', () => {
    const redemptions: RewardRedemption[] = [{
      id: 'r1', rewardId: 'rw', memberId: KID, pointsSpent: 40, status: 'refunded',
      requestedAt: '2026-09-14T08:00:00.000Z',
      resolvedAt: new Date('2026-09-14T09:00:00').toISOString(),
      refundedAt: new Date('2026-09-14T10:00:00').toISOString(),
    }];
    expect(pointsSpentBetween(KID, redemptions, '2026-09-13', '2026-09-16')).toBe(0);
  });

  it('ignores a request nobody has answered yet', () => {
    const redemptions: RewardRedemption[] = [{
      id: 'r1', rewardId: 'rw', memberId: KID, pointsSpent: 40, status: 'pending',
      requestedAt: '2026-09-14T08:00:00.000Z',
    }];
    expect(pointsSpentBetween(KID, redemptions, '2026-09-13', '2026-09-16')).toBe(0);
  });
});
