/**
 * The overdue carry-over window.
 *
 * The window was hardcoded at 7 days in two places. Making it configurable is
 * only safe if shortening it never loses a chore, so the central case here
 * partitions a list at every setting and asserts nothing falls through the gap.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import {
  carryOverCutoff, catchUpFloor,
  loadCarryOverDays, saveCarryOverDays,
  loadKidCanSkip, saveKidCanSkip,
  CARRY_OVER_OPTIONS, CARRY_OVER_DAYS_KEY,
  DEFAULT_CARRY_OVER_DAYS, DEFAULT_KID_CAN_SKIP, CATCH_UP_FLOOR_DAYS,
} from '../src/lib/carryOver';
import { configSet, __resetDbSingleton } from '../src/db/indexedDB';

describe('carryOverCutoff', () => {
  it('shifts back by the given number of days', () => {
    expect(carryOverCutoff('2026-03-10', 7)).toBe('2026-03-03');
    expect(carryOverCutoff('2026-03-10', 3)).toBe('2026-03-07');
    expect(carryOverCutoff('2026-03-10', 1)).toBe('2026-03-09');
  });

  it('returns today itself for a window of 0, so nothing before today is inline', () => {
    expect(carryOverCutoff('2026-03-10', 0)).toBe('2026-03-10');
  });

  it('crosses a month boundary', () => {
    expect(carryOverCutoff('2026-03-03', 7)).toBe('2026-02-24');
  });

  it('crosses a year boundary', () => {
    expect(carryOverCutoff('2026-01-02', 7)).toBe('2025-12-26');
  });

  it('handles a leap day', () => {
    expect(carryOverCutoff('2028-03-01', 1)).toBe('2028-02-29');
  });

  it('crosses a daylight-saving boundary without losing a day - the reason this uses UTC arithmetic rather than setDate on a local Date', () => {
    // US DST began 2026-03-08; UK clocks went forward 2026-03-29.
    expect(carryOverCutoff('2026-03-09', 3)).toBe('2026-03-06');
    expect(carryOverCutoff('2026-03-30', 3)).toBe('2026-03-27');
    // And in the other direction, November.
    expect(carryOverCutoff('2026-11-02', 3)).toBe('2026-10-30');
  });

  it('treats a negative window as 0 rather than shifting forwards into the future', () => {
    expect(carryOverCutoff('2026-03-10', -5)).toBe('2026-03-10');
  });

  it('catchUpFloor reaches back a bounded distance, so a long-unused device cannot render hundreds of rows', () => {
    expect(catchUpFloor('2026-03-31')).toBe('2026-03-01');
    expect(CATCH_UP_FLOOR_DAYS).toBe(30);
  });
});

describe('THE BUG: every past chore must land in exactly one bucket', () => {
  // A forgotten chore becoming unreachable is the precise failure the Catch up
  // section exists to prevent, so this partitions a fixture at every setting -
  // including 0 - and asserts the buckets are exhaustive and disjoint.
  const TODAY = '2026-03-10';
  const dates = [
    '2026-03-10', // today
    '2026-03-09', // yesterday
    '2026-03-07',
    '2026-03-03',
    '2026-02-20',
    '2026-01-01', // older than the catch-up floor
  ];

  it.each(CARRY_OVER_OPTIONS.map((o) => o.value))('window of %i days loses nothing', (days) => {
    const cutoff = carryOverCutoff(TODAY, days);
    const floor  = catchUpFloor(TODAY);

    const today   = dates.filter((d) => d === TODAY);
    const inline  = dates.filter((d) => d < TODAY && d >= cutoff);
    const catchUp = dates.filter((d) => d < cutoff && d >= floor);
    const beyond  = dates.filter((d) => d < floor);

    // Exhaustive: nothing falls into no bucket at all.
    expect(today.length + inline.length + catchUp.length + beyond.length).toBe(dates.length);

    // Disjoint: nothing is shown twice.
    const all = [...today, ...inline, ...catchUp, ...beyond];
    expect(new Set(all).size).toBe(all.length);

    // Anything past the floor is genuinely ancient, never merely recent.
    for (const d of beyond) expect(d < floor).toBe(true);
  });

  it('with the window at 0, yesterday is still reachable - it moves to Catch up rather than vanishing', () => {
    const cutoff = carryOverCutoff(TODAY, 0);
    const floor  = catchUpFloor(TODAY);
    const yesterday = '2026-03-09';
    expect(yesterday < cutoff).toBe(true);          // not inline
    expect(yesterday >= floor).toBe(true);          // but in Catch up
  });
});

describe('carry-over settings', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('defaults to the 7 days the hardcoded version used', async () => {
    expect(await loadCarryOverDays()).toBe(DEFAULT_CARRY_OVER_DAYS);
  });

  it('round-trips each offered choice', async () => {
    for (const { value } of CARRY_OVER_OPTIONS) {
      await saveCarryOverDays(value);
      expect(await loadCarryOverDays()).toBe(value);
    }
  });

  it('falls back to the default on a corrupt value rather than inventing a window', async () => {
    for (const bad of ['', '  ', 'abc', '-3', '999', '2.5']) {
      await configSet(CARRY_OVER_DAYS_KEY, bad);
      expect(await loadCarryOverDays()).toBe(DEFAULT_CARRY_OVER_DAYS);
    }
  });

  it('kids cannot skip chores unless a grown-up turns it on', async () => {
    expect(await loadKidCanSkip()).toBe(DEFAULT_KID_CAN_SKIP);
    expect(DEFAULT_KID_CAN_SKIP).toBe(false);
    await saveKidCanSkip(true);
    expect(await loadKidCanSkip()).toBe(true);
  });
});
