/**
 * The audit trail.
 *
 * The questions this has to be able to answer, in a family's own words:
 *
 *   "Why does she have 120 points?"
 *   "Didn't he already buy game time?"
 *   "Where did these 30 minutes come from?"
 *   "Did I already approve this?"
 *
 * The rule that keeps it trustworthy is that history is DERIVED from the same
 * records the balances are derived from. There is no second copy to fall out
 * of step, and nothing is ever rewritten - a reversal is a new row, never the
 * quiet deletion of an old one.
 */
import { describe, it, expect } from 'vitest';
import { buildHistory, isCredit, isMinutes, historyIcon } from '../src/lib/history';
import { BONUS_CHORE_ID } from '../src/lib/systemChores';
import { PENALTY_CHORE_ID } from '../src/lib/penaltyPrefs';
import type { Chore, ChoreInstance, Reward, RewardRedemption } from '../src/types';
import type { GameTimeEntry, GameSession } from '../src/lib/gameTime/types';

const KID = 'child-1';
const OTHER = 'child-2';

const chores: Chore[] = [{
  id: 'c1', title: 'Dishes', assigneeIds: [KID], frequency: 'daily',
  points: 10, requiresApproval: false, active: true,
  createdBy: 'p1', updatedAt: '2026-01-01T00:00:00.000Z',
}];

const rewards: Reward[] = [
  { id: 'rw-game', title: '30 Minutes Game Time', pointCost: 40, icon: '🎮', active: true, kind: 'game-time', gameMinutes: 30 },
  { id: 'rw-treat', title: 'Ice cream', pointCost: 10, icon: '🍦', active: true },
];

function inst(over: Partial<ChoreInstance> = {}): ChoreInstance {
  return {
    id: 'ci-1', choreId: 'c1', dueDate: '2026-09-13', assigneeId: KID,
    status: 'done', completedAt: '2026-09-13T09:00:00.000Z',
    pointValue: 10, approvalRequired: false, choreTitle: 'Dishes',
    ...over,
  };
}

function build(over: Partial<Parameters<typeof buildHistory>[0]> = {}) {
  return buildHistory({
    memberId: KID, chores, instances: [], redemptions: [], rewards,
    entries: [], sessions: [], ...over,
  });
}

describe('points rows', () => {
  it('shows a finished chore as earned', () => {
    const [row] = build({ instances: [inst()] });
    expect(row).toMatchObject({ kind: 'earned', title: 'Dishes', points: 10 });
  });

  it('shows an unapproved chore as waiting, matching the balance', () => {
    const [row] = build({ instances: [inst({ approvalRequired: true })] });
    expect(row.kind).toBe('waiting');
  });

  it('distinguishes a grown-up bonus from a chore', () => {
    const [row] = build({ instances: [inst({
      choreId: BONUS_CHORE_ID, choreTitle: 'Tidied the whole shed', pointValue: 25,
    })] });
    expect(row).toMatchObject({ kind: 'bonus', title: 'Tidied the whole shed', points: 25 });
  });

  it('shows a deduction as points taken off, never as "+-5"', () => {
    const [row] = build({ instances: [inst({
      choreId: PENALTY_CHORE_ID, choreTitle: 'Left the bathroom flooded', pointValue: -5,
    })] });
    expect(row).toMatchObject({ kind: 'penalty', points: 5, detail: 'Points taken off' });
    expect(isCredit(row.kind)).toBe(false);
  });

  it('says when a grown-up changed what a chore was worth', () => {
    const [row] = build({ instances: [inst({ pointValue: 3, awardedBasePoints: 5 })] });
    expect(row.wasPoints).toBe(5);
  });

  it('uses the snapshot, so re-pricing a chore cannot rewrite the past', () => {
    const [row] = build({
      instances: [inst({ pointValue: 10 })],
      chores: [{ ...chores[0], points: 999 }],
    });
    expect(row.points).toBe(10);
  });
});

describe('reward rows', () => {
  function redemption(over: Partial<RewardRedemption> = {}): RewardRedemption {
    return {
      id: 'r1', rewardId: 'rw-game', memberId: KID, pointsSpent: 40,
      minutesGranted: 30, status: 'approved',
      requestedAt: '2026-09-13T10:00:00.000Z',
      resolvedAt: '2026-09-13T10:05:00.000Z',
      ...over,
    };
  }

  it('"did I already approve this?" - an approved reward is in the list', () => {
    const rows = build({ redemptions: [redemption()] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'spent', points: 40 });
    expect(rows[0].title).toContain('30 Minutes Game Time');
  });

  it('a request nobody has answered yet is NOT shown as spent', () => {
    expect(build({ redemptions: [redemption({ status: 'pending', resolvedAt: undefined })] })).toHaveLength(0);
  });

  it('a rejected request leaves no trace of spending', () => {
    expect(build({ redemptions: [redemption({ status: 'rejected' })] })).toHaveLength(0);
  });

  it('THE REFUND: keeps both rows, so the balance never moves unexplained', () => {
    const rows = build({ redemptions: [redemption({
      status: 'refunded', refundedAt: '2026-09-13T11:00:00.000Z', refundedBy: 'p1',
    })] });
    expect(rows.map((r) => r.kind)).toEqual(['refunded', 'spent']);   // newest first
    expect(rows[0].detail).toBe('Given back by a grown-up');
    expect(isCredit('refunded')).toBe(true);
  });
});

describe('game-time rows', () => {
  function entry(over: Partial<GameTimeEntry> = {}): GameTimeEntry {
    return {
      id: 'gt-1', memberId: KID, minutes: 30, kind: 'purchase',
      at: '2026-09-13T10:05:00.000Z', day: '2026-09-13',
      reason: '30 Minutes Game Time', redemptionId: 'r1',
      ...over,
    };
  }

  it('"where did these 30 minutes come from?" - bought with points', () => {
    const [row] = build({ entries: [entry()] });
    expect(row).toMatchObject({
      kind: 'minutes-bought', minutes: 30, detail: 'Bought with points',
      title: '30 Minutes Game Time',
    });
    expect(isMinutes(row.kind)).toBe(true);
  });

  it('separates minutes a grown-up gave from minutes a child bought', () => {
    const [row] = build({ entries: [entry({
      kind: 'adjustment', minutes: 15, reason: 'Helped with the shopping', redemptionId: undefined,
    })] });
    expect(row).toMatchObject({ kind: 'minutes-given', minutes: 15, detail: 'Given by a grown-up' });
  });

  it('shows a correction as minutes taken off', () => {
    const [row] = build({ entries: [entry({
      kind: 'adjustment', minutes: -10, reason: 'Counted twice by mistake', redemptionId: undefined,
    })] });
    expect(row).toMatchObject({ kind: 'minutes-removed', minutes: 10 });
    expect(isCredit(row.kind)).toBe(false);
  });

  it('says WHY a session ended, not just that it did', () => {
    const session: GameSession = {
      id: 'gs-1', memberId: KID, startedAt: '2026-09-13T18:00:00.000Z', day: '2026-09-13',
      allottedMin: 30, consumedSec: 1320, tickedAt: '2026-09-13T18:22:00.000Z',
      status: 'completed', endedReason: 'ended-early', providerId: 'manual',
    };
    const [row] = build({
      entries: [entry({ kind: 'consumption', minutes: -22, sessionId: 'gs-1', reason: undefined })],
      sessions: [session],
    });
    expect(row).toMatchObject({ kind: 'minutes-played', minutes: 22, detail: 'Stopped early' });
  });

  it('skips a zero-minute row - a session nobody played is not an event', () => {
    expect(build({ entries: [entry({ kind: 'consumption', minutes: 0 })] })).toHaveLength(0);
  });
});

describe('the whole story', () => {
  it('interleaves points and minutes, newest first', () => {
    const rows = build({
      instances: [inst({ completedAt: '2026-09-13T09:00:00.000Z' })],
      redemptions: [{
        id: 'r1', rewardId: 'rw-game', memberId: KID, pointsSpent: 40, minutesGranted: 30,
        status: 'approved', requestedAt: '2026-09-13T10:00:00.000Z', resolvedAt: '2026-09-13T10:05:00.000Z',
      }],
      entries: [
        { id: 'gt-1', memberId: KID, minutes: 30, kind: 'purchase', at: '2026-09-13T10:05:30.000Z', day: '2026-09-13', reason: '30 Minutes Game Time' },
        { id: 'gt-2', memberId: KID, minutes: -22, kind: 'consumption', at: '2026-09-13T18:22:00.000Z', day: '2026-09-13', sessionId: 'gs-1' },
      ],
    });
    expect(rows.map((r) => r.kind)).toEqual(['minutes-played', 'minutes-bought', 'spent', 'earned']);
  });

  it("never shows another child's activity", () => {
    const rows = build({
      instances: [inst({ assigneeId: OTHER })],
      entries: [{ id: 'gt-x', memberId: OTHER, minutes: 999, kind: 'purchase', at: '2026-09-13T10:00:00.000Z', day: '2026-09-13' }],
    });
    expect(rows).toHaveLength(0);
  });

  it('works with no game-time records at all, for a family not using it', () => {
    const rows = buildHistory({ memberId: KID, chores, instances: [inst()], redemptions: [], rewards });
    expect(rows).toHaveLength(1);
  });

  it('gives every kind an icon, so no row renders blank', () => {
    const kinds = ['earned', 'waiting', 'bonus', 'penalty', 'spent', 'refunded',
                   'minutes-bought', 'minutes-given', 'minutes-removed', 'minutes-played'] as const;
    for (const k of kinds) expect(historyIcon(k)).toBeTruthy();
  });
});
