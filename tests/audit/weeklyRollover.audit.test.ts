/**
 * Audit (Oct 2026): week boundaries, missed days and clock oddities.
 * Findings H4 and H13 plus the rollover checks in CHORE_APP_DEEP_AUDIT.md.
 *
 * Weeks start on Sunday (weekDayDate in choreStore). October 2026:
 * Sun 4, Mon 5, Tue 6, Wed 7, Thu 8, Fri 9, Sat 10, Sun 11, Mon 12.
 */
const env = (globalThis as unknown as { process: { env: Record<string, string> } }).process.env;
env.TZ = 'America/Los_Angeles';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { localDateStr } from '../../src/lib/utils';
import {
  A, B, S, at, boot, chore, completeToday, freshDb, instancesOf, midnightTick, seed,
} from './harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(2026, 10, 4, 8);
  await freshDb();
});
afterEach(() => {
  vi.useRealTimers();
  env.TZ = 'America/Los_Angeles';
});

/** No chore twice for one child on one day, and no repeated ids. */
function expectNoDuplicates() {
  const { instances } = S();
  const ids = instances.map((i) => i.id);
  expect(new Set(ids).size).toBe(ids.length);
  const keys = instances.filter((i) => i.id.startsWith('ci-')).map((i) => `${i.choreId}|${i.assigneeId}|${i.dueDate}`);
  expect(new Set(keys).size).toBe(keys.length);
}

function doneCount(memberId: string) {
  return instancesOf(memberId).filter((i) => i.status === 'done').length;
}

describe('H4 - a weekly chore added mid-week', () => {
  async function threeGoodDaysThenAddMWF() {
    await seed([chore('teeth', { points: 1 })]);
    for (const d of [4, 5, 6]) { at(2026, 10, d, 8); await boot(); await completeToday(A); }
    at(2026, 10, 7, 8); await boot();                // Wednesday morning
    expect(S().getStreak(A)).toBe(3);
    await S().addChore(chore('bins', { frequency: 'weekly', weekDays: [1, 3, 5], weekDay: 1 }));
    await boot();                                    // next reload (or tomorrow's tick)
  }

  it('does not create an occurrence on a day that had already passed when it was created (H4)', async () => {
    await threeGoodDaysThenAddMWF();
    expect(instancesOf(A, 'bins').filter((i) => i.dueDate < '2026-10-07')).toHaveLength(0);
  });

  it('does not break a streak the child had already earned (H4)', async () => {
    await threeGoodDaysThenAddMWF();
    expect(S().getStreak(A)).toBe(3);
  });

  // Was a control documenting the bug (Monday arrived already overdue); now
  // it pins the fix: the child's first occurrence is today's.
  it('what the child sees: the new chore starts today, nothing arrives overdue (H4)', async () => {
    await threeGoodDaysThenAddMWF();
    const bins = instancesOf(A, 'bins');
    expect(bins.find((i) => i.dueDate === '2026-10-05')).toBeUndefined();
    expect(bins.filter((i) => i.status === 'overdue')).toHaveLength(0);
    expect(bins.find((i) => i.dueDate === '2026-10-07')?.status).toBe('pending');
  });
});

describe('H13 - days the display was off', () => {
  it('a daily chore missed while the app was closed leaves a record for each missed day (H13)', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 5, 8); await boot();                // Mon
    at(2026, 10, 9, 8); await boot();                // Fri - nothing ran Tue-Thu
    const days = instancesOf(A, 'teeth').map((i) => i.dueDate).sort();
    expect(days).toEqual(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']);
  });

  it('a streak does not survive three missed days just because the app was off (H13)', async () => {
    await seed([chore('teeth')]);
    for (const d of [4, 5]) { at(2026, 10, d, 8); await boot(); await completeToday(A); }
    at(2026, 10, 9, 8); await boot(); await completeToday(A);   // Tue-Thu never happened
    expect(S().getStreak(A)).toBe(1);
  });

  it('a weekly chore whose whole week passed while the app was off is not silently lost (H13)', async () => {
    await seed([chore('room', { frequency: 'weekly', weekDays: [6], weekDay: 6 })]);
    at(2026, 10, 2, 8); await boot();                // Fri 2nd: Sat 3rd generated
    at(2026, 10, 12, 8); await boot();               // Mon 12th: Sat 10th never existed
    expect(instancesOf(A, 'room').map((i) => i.dueDate).sort()).toContain('2026-10-10');
  });
});

describe('rollover mechanics (expected to hold)', () => {
  it('Sat 23:59 -> Sun 00:00 -> Mon: overdue marking, next week\'s chores, no duplicates, double ticks harmless', async () => {
    await seed([
      chore('teeth'),
      chore('trash', { frequency: 'weekly', weekDays: [1], weekDay: 1 }),
      chore('rotate', { assigneeIds: [A, B], rotate: true }),
    ]);
    at(2026, 10, 10, 23, 59); await boot();
    const satTeeth = instancesOf(A, 'teeth').find((i) => i.dueDate === '2026-10-10')!;
    expect(satTeeth.status).toBe('pending');

    at(2026, 10, 11, 0, 0); await midnightTick(); await midnightTick();    // double tick
    expect(instancesOf(A, 'teeth').find((i) => i.dueDate === '2026-10-10')!.status).toBe('overdue');
    expect(instancesOf(A, 'teeth').filter((i) => i.dueDate === '2026-10-11')).toHaveLength(1);
    // Sunday generates the new week's Monday occurrence.
    expect(instancesOf(A, 'trash').map((i) => i.dueDate)).toContain('2026-10-12');
    expectNoDuplicates();

    at(2026, 10, 12, 0, 0); await midnightTick();
    at(2026, 10, 12, 7, 0); await boot();
    expect(instancesOf(A, 'trash').filter((i) => i.dueDate === '2026-10-12')).toHaveLength(1);
    // Rotation hands each day to exactly one child.
    for (const d of ['2026-10-10', '2026-10-11', '2026-10-12']) {
      expect(S().instances.filter((i) => i.choreId === 'rotate' && i.dueDate === d)).toHaveLength(1);
    }
    expectNoDuplicates();
  });

  it('a multi-week jump keeps every completion and never duplicates', async () => {
    await seed([chore('teeth', { points: 2 }), chore('room', { frequency: 'weekly', weekDays: [3], weekDay: 3 })]);
    let lastDone = 0; let lastEarned = 0;
    for (const [m, d] of [[10, 5], [10, 7], [10, 28], [11, 2], [11, 30]] as const) {
      at(2026, m, d, 8); await boot(); await completeToday(A);
      expect(doneCount(A)).toBeGreaterThan(lastDone);
      expect(S().getLedger(A).earned).toBeGreaterThan(lastEarned);
      lastDone = doneCount(A); lastEarned = S().getLedger(A).earned;
      expectNoDuplicates();
    }
  });

  it('a clock that jumps backwards a day does not duplicate or lose anything', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 7, 8); await boot(); await completeToday(A);
    at(2026, 10, 8, 8); await boot();
    at(2026, 10, 7, 20); await boot();               // RTC reset / bad NTP
    expectNoDuplicates();
    expect(doneCount(A)).toBe(1);
  });

  it('the US spring-forward week (Sun 2026-03-08) gives one chore per local day', async () => {
    await seed([chore('teeth'), chore('rotate', { assigneeIds: [A, B], rotate: true })]);
    const seen: string[] = [];
    for (let d = 6; d <= 11; d++) {
      at(2026, 3, d, 0, 0); await midnightTick();
      at(2026, 3, d, 7, 0); await boot();
      seen.push(localDateStr());
    }
    expect(seen).toEqual(['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11']);
    expect(instancesOf(A, 'teeth').map((i) => i.dueDate).sort()).toEqual(seen);
    const owners = seen.map((d) => S().instances.find((i) => i.choreId === 'rotate' && i.dueDate === d)!.assigneeId);
    for (let i = 1; i < owners.length; i++) expect(owners[i]).not.toBe(owners[i - 1]);
    expectNoDuplicates();
  });
});

describe('timezone change (a tablet that travels, or a wrong system TZ fixed mid-week)', () => {
  it('a round trip to a later timezone and back leaves today\'s chore as today\'s, not overdue (H21)', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 7, 20, 0); await boot();            // Wed 20:00 in LA = Thu 04:00 in London
    env.TZ = 'Europe/London';
    await midnightTick();                            // London says it is Thursday
    env.TZ = 'America/Los_Angeles';
    await midnightTick();                            // back to Wednesday evening
    expect(instancesOf(A, 'teeth').find((i) => i.dueDate === '2026-10-07')!.status).toBe('pending');
  });
});
