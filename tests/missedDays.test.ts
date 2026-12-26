/**
 * "Count days the screen was off" (deep audit H13). On by default: missed
 * days are recorded and break streaks. The audit tests pin the default; these
 * pin the setting, the first run, the cap, and what the child is shown.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { configGet } from '../src/db/indexedDB';
import { MISSED_DAYS_KEY, LAST_GENERATED_KEY } from '../src/lib/missedDaysPrefs';
import { A, S, at, boot, chore, completeToday, freshDb, instancesOf, seed } from './audit/harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await freshDb();
});
afterEach(() => { vi.useRealTimers(); });

describe('days the screen was off', () => {
  it('turned off, the gap is skipped and the streak survives, as before', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 4, 8); await boot(); await completeToday(A);
    await S().setCountMissedDays(false);
    at(2026, 10, 5, 8); await boot(); await completeToday(A);
    at(2026, 10, 9, 8); await boot(); await completeToday(A);
    expect(instancesOf(A, 'teeth').map((i) => i.dueDate).sort()).toEqual(['2026-10-04', '2026-10-05', '2026-10-09']);
    expect(S().getStreak(A)).toBe(3);
  });

  it('is on by default and remembered when changed', async () => {
    at(2026, 10, 4, 8); await boot();
    expect(S().countMissedDays).toBe(true);
    await S().setCountMissedDays(false);
    expect(await configGet(MISSED_DAYS_KEY)).toBe('false');
    await boot();
    expect(S().countMissedDays).toBe(false);
  });

  it('a device\'s first run records nothing backwards - it does not know what it missed', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 9, 8); await boot();
    expect(instancesOf(A, 'teeth').map((i) => i.dueDate)).toEqual(['2026-10-09']);
    expect(await configGet(LAST_GENERATED_KEY)).toBe('2026-10-09');
  });

  it('records at most a week back, however long the screen was off', async () => {
    await seed([chore('teeth')]);
    at(2026, 9, 1, 8); await boot();
    at(2026, 10, 9, 8); await boot();
    const missed = instancesOf(A, 'teeth').filter((i) => i.missed).map((i) => i.dueDate).sort();
    expect(missed).toEqual(['2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08']);
  });

  it('missed rows are overdue and flagged, so parents see them and the child\'s list does not', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 5, 8); await boot();
    at(2026, 10, 7, 8); await boot();
    const tue = instancesOf(A, 'teeth').find((i) => i.dueDate === '2026-10-06')!;
    expect(tue.status).toBe('overdue');
    expect(tue.missed).toBe(true);
    // Monday ran but was not done: an ordinary overdue chore, not "missed".
    expect(instancesOf(A, 'teeth').find((i) => i.dueDate === '2026-10-05')!.missed).toBeUndefined();
  });
});
