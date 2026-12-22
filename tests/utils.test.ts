/**
 * Tests for date/streak helpers in lib/utils.
 */
import { describe, it, expect } from 'vitest';
import { localDateStr, streakMilestone } from '../src/lib/utils';

describe('localDateStr', () => {
  it('formats a date as local YYYY-MM-DD', () => {
    const d = new Date(2026, 0, 5, 23, 30); // Jan 5 2026, 11:30pm local
    expect(localDateStr(d)).toBe('2026-01-05');
  });

  it('reflects the LOCAL calendar day, not UTC', () => {
    // Late-evening local time must not roll forward to UTC tomorrow.
    const d = new Date(2026, 5, 5, 22, 0); // Jun 5 2026, 10pm local
    expect(localDateStr(d)).toBe('2026-06-05');
  });

  it('zero-pads month and day', () => {
    expect(localDateStr(new Date(2026, 2, 9))).toBe('2026-03-09');
  });
});

describe('streakMilestone', () => {
  it('returns null below the first tier', () => {
    expect(streakMilestone(0)).toBeNull();
    expect(streakMilestone(2)).toBeNull();
  });

  it('maps streaks to their highest reached tier', () => {
    expect(streakMilestone(3)?.days).toBe(3);
    expect(streakMilestone(6)?.days).toBe(3);
    expect(streakMilestone(7)?.days).toBe(7);
    expect(streakMilestone(13)?.days).toBe(7);
    expect(streakMilestone(14)?.days).toBe(14);
    expect(streakMilestone(30)?.days).toBe(30);
    expect(streakMilestone(99)?.days).toBe(30);
  });
});
