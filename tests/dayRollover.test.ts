/**
 * useDayRollover: the once-a-minute date check App uses for midnight work,
 * extracted so it can be tested. Behaviour is unchanged from the inline
 * version: fire on a new local date, catch up when a sleeping display wakes,
 * and retry on the next check if the work failed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDayRollover } from '../src/hooks/useDayRollover';

describe('useDayRollover', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 9, 8, 23, 58));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('runs once when the date changes, not every minute', () => {
    const onNewDay = vi.fn(async () => {});
    renderHook(() => useDayRollover(onNewDay));
    vi.advanceTimersByTime(60_000);
    expect(onNewDay).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * 60_000); // past midnight
    expect(onNewDay).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * 60_000);
    expect(onNewDay).toHaveBeenCalledTimes(1);
  });

  it('catches up when a display that slept across midnight wakes', () => {
    const onNewDay = vi.fn(async () => {});
    renderHook(() => useDayRollover(onNewDay));
    vi.setSystemTime(new Date(2026, 9, 9, 7, 30));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onNewDay).toHaveBeenCalledTimes(1);
  });

  it('tries again at the next check when the work fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onNewDay = vi.fn()
      .mockRejectedValueOnce(new Error('disk busy'))
      .mockResolvedValue(undefined);
    renderHook(() => useDayRollover(onNewDay));
    vi.advanceTimersByTime(3 * 60_000);
    expect(onNewDay).toHaveBeenCalledTimes(1);
    await Promise.resolve(); await Promise.resolve();
    vi.advanceTimersByTime(60_000);
    expect(onNewDay).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
