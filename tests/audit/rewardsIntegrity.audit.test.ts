/**
 * Audit (Oct 2026): points, streaks and the leaderboard agreeing with each
 * other, and per-child separation. Findings H7, H18 and H20 in
 * CHORE_APP_DEEP_AUDIT.md.
 */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/Los_Angeles';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dbGetAll } from '../../src/db/indexedDB';
import { weeklyEarnedPoints } from '../../src/lib/leaderboard';
import { pointsOwed, recordPayout, loadPayouts } from '../../src/lib/allowance';
import { buildBackupPayload, assertValidBackup, restoreBackupPayload } from '../../src/lib/backup';
import {
  A, B, PARENT, S, at, boot, chore, completeToday, freshDb, instancesOf, reward, seed, todayOf,
} from './harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(2026, 10, 7, 9);              // Wednesday; the week began Sun 2026-10-04
  await freshDb();
});
afterEach(() => { vi.useRealTimers(); });

const WEEK_START = '2026-10-04';

describe('H7 - the weekly leaderboard agrees with the points ledger', () => {
  it('a chore still waiting for a grown-up does not count on the leaderboard yet (H7)', async () => {
    await seed([chore('dishes', { requiresApproval: true, points: 10 })]);
    await boot();
    await completeToday(A);
    expect(S().getLedger(A).earned).toBe(0);
    const { instances, chores } = S();
    expect(weeklyEarnedPoints(A, instances, chores, WEEK_START, '2026-10-07')).toBe(0);
  });

  it('catch-up work finished this week counts for this week (H7)', async () => {
    await seed([chore('dishes', { points: 10 })]);
    at(2026, 10, 3, 9); await boot();            // Saturday of last week, not done
    at(2026, 10, 7, 9); await boot();            // Wednesday: child catches up on it
    const sat = instancesOf(A, 'dishes').find((i) => i.dueDate === '2026-10-03')!;
    await S().updateInstance({ ...sat, status: 'done', completedAt: new Date().toISOString() });
    const { instances, chores } = S();
    expect(weeklyEarnedPoints(A, instances, chores, WEEK_START, '2026-10-07')).toBe(10);
  });
});

describe('H18 - streaks', () => {
  it('a day whose chores were all turned down does not count towards a streak (H18)', async () => {
    await seed([chore('dishes', { requiresApproval: true })]);
    for (const d of [5, 6, 7]) { at(2026, 10, d, 9); await boot(); await completeToday(A); }
    // A grown-up rejects Tuesday's "done" - AdminScreen.dismissChore.
    const tue = instancesOf(A, 'dishes').find((i) => i.dueDate === '2026-10-06')!;
    await S().updateInstance({ ...tue, status: 'dismissed', parentNote: 'Not done' });
    // Mon and Wed are done, Tuesday was rejected: the run is broken.
    expect(S().getStreak(A)).toBe(1);
  });

  it('control: a chore skipped as not needed still does not break a streak (by design)', async () => {
    await seed([chore('dishes'), chore('bins')]);
    for (const d of [5, 6, 7]) { at(2026, 10, d, 9); await boot(); await completeToday(A, 'dishes'); }
    // Tuesday's bins were never done; the child skipped them ("wasn't needed").
    const tue = instancesOf(A, 'bins').find((i) => i.dueDate === '2026-10-06')!;
    await S().updateInstance({ ...tue, status: 'dismissed' });
    for (const d of ['2026-10-05', '2026-10-07']) {
      const row = instancesOf(A, 'bins').find((i) => i.dueDate === d)!;
      await S().updateInstance({ ...row, status: 'done', completedAt: new Date().toISOString() });
    }
    expect(S().getStreak(A)).toBe(3);
  });
});

describe('per-child separation and deletion (expected to hold)', () => {
  it('removing a child leaves every other child\'s balance, history and rotation intact', async () => {
    await seed(
      [chore('teeth', { assigneeIds: [A, B], points: 2 }), chore('vacuum', { assigneeIds: [A, B], rotate: true, points: 3 })],
      [reward('treat', 2)],
    );
    await boot();
    await completeToday(A); await completeToday(B);
    const r = await S().requestReward('treat', B);
    await S().approveRedemption(r!.id, PARENT);
    const before = S().getLedger(B);

    await S().purgeMember(A);
    expect(S().getLedger(B)).toEqual(before);
    expect((await dbGetAll('choreInstances')).filter((i) => i.assigneeId === A)).toHaveLength(0);
    expect(S().chores.every((c) => !c.assigneeIds.includes(A))).toBe(true);

    at(2026, 10, 8, 9); await boot();
    expect(todayOf(B, 'vacuum')).toHaveLength(1);
  });

  it('one child\'s chores and rewards never move another child\'s balance', async () => {
    await seed([chore('dishes', { assigneeIds: [A, B], points: 5 })], [reward('treat', 5)]);
    await boot();
    await completeToday(A);
    const r = await S().requestReward('treat', A);
    await S().approveRedemption(r!.id, PARENT);
    expect(S().getLedger(B)).toMatchObject({ earned: 0, approvedSpend: 0, available: 0 });
    expect(S().getLedger(A)).toMatchObject({ earned: 5, approvedSpend: 5, available: 0 });
  });
});

describe('H20 - allowance owed vs points spent (design question, not a bug)', () => {
  it('points already spent on a reward are still shown as owed in allowance', async () => {
    await seed([chore('dishes', { points: 10 })], [reward('treat', 10)]);
    await boot();
    await completeToday(A);
    const r = await S().requestReward('treat', A);
    await S().approveRedemption(r!.id, PARENT);
    expect(S().getLedger(A).available).toBe(0);
    // AdminScreen passes ledger.earned; nothing reduces it by reward spend.
    expect(pointsOwed(S().getLedger(A).earned, [], A)).toBe(10);
  });
});

describe('H23 - allowance survives a backup and restore', () => {
  it('the record of what has already been paid out is restored with the family (H23)', async () => {
    await seed([chore('dishes', { points: 10 })]);
    await boot();
    await completeToday(A);
    await recordPayout(A, 10, 10);                       // "Mark as paid" - $1.00
    expect(pointsOwed(S().getLedger(A).earned, await loadPayouts(), A)).toBe(0);

    const backup = assertValidBackup(JSON.parse(JSON.stringify(await buildBackupPayload())));
    await freshDb();                                     // a new device, or a wiped one
    await restoreBackupPayload(backup);
    await boot();

    // Without the payout log the parent is told they owe the $1.00 again.
    expect(pointsOwed(S().getLedger(A).earned, await loadPayouts(), A)).toBe(0);
  });
});
