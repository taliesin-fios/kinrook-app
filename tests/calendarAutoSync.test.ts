/**
 * A running kiosk keeps its calendars fresh (CODE_HEALTH_AUDIT.md C19).
 *
 * Calendars used to sync only at boot or when a parent pressed Sync, so a
 * display that was never reloaded showed weeks-old events. These pin the
 * periodic sync and the one-run-at-a-time guard on syncAll.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useCalendarStore } from '../src/store/calendarStore';
import { useCalendarAutoSync, CALENDAR_SYNC_INTERVAL_MS } from '../src/hooks/useCalendarAutoSync';
import type { CalendarSource } from '../src/types';

const SOURCE: CalendarSource = { id: 's1', type: 'ical', ownerId: 'kid-a', label: 'School', url: 'https://example.com/s.ics' };
const realSyncAll = useCalendarStore.getState().syncAll;
const realSyncSource = useCalendarStore.getState().syncSource;

describe('useCalendarAutoSync', () => {
  let syncAll: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-10-08T09:00:00'));
    syncAll = vi.fn<() => Promise<void>>(async () => {
      useCalendarStore.setState({ lastSyncedAt: new Date().toISOString() });
    });
    useCalendarStore.setState({
      sources: [SOURCE], events: [], lastSyncedAt: new Date().toISOString(), syncAll,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    useCalendarStore.setState({ syncAll: realSyncAll, syncSource: realSyncSource, sources: [], lastSyncedAt: null });
  });

  it('syncs again once the last sync is half an hour old, and not before', () => {
    renderHook(() => useCalendarAutoSync(true));
    vi.advanceTimersByTime(CALENDAR_SYNC_INTERVAL_MS - 60_000);
    expect(syncAll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(syncAll).toHaveBeenCalledTimes(1);
  });

  it('keeps going for as long as the display runs: 48 syncs in a day', async () => {
    renderHook(() => useCalendarAutoSync(true));
    for (let m = 0; m < 24 * 60; m++) {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve(); // let the mocked sync record lastSyncedAt
    }
    expect(syncAll).toHaveBeenCalledTimes(48);
  });

  it('catches up the moment a sleeping display wakes', () => {
    renderHook(() => useCalendarAutoSync(true));
    // Asleep: timers barely run, but the clock moves on.
    vi.setSystemTime(new Date('2026-10-08T15:00:00'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(syncAll).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a family with no calendars', () => {
    useCalendarStore.setState({ sources: [], lastSyncedAt: null });
    renderHook(() => useCalendarAutoSync(true));
    vi.advanceTimersByTime(2 * CALENDAR_SYNC_INTERVAL_MS);
    expect(syncAll).not.toHaveBeenCalled();
  });

  it('does nothing while disabled (boot, onboarding)', () => {
    renderHook(() => useCalendarAutoSync(false));
    vi.advanceTimersByTime(2 * CALENDAR_SYNC_INTERVAL_MS);
    expect(syncAll).not.toHaveBeenCalled();
  });

  it('stops when unmounted', () => {
    const { unmount } = renderHook(() => useCalendarAutoSync(true));
    unmount();
    vi.advanceTimersByTime(2 * CALENDAR_SYNC_INTERVAL_MS);
    expect(syncAll).not.toHaveBeenCalled();
  });
});

describe('syncAll runs one at a time', () => {
  afterEach(() => {
    useCalendarStore.setState({ syncAll: realSyncAll, syncSource: realSyncSource, sources: [], lastSyncedAt: null });
  });

  it('a second caller shares the run in flight instead of fetching every feed again', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const syncSource = vi.fn(async () => { await gate; });
    useCalendarStore.setState({ sources: [SOURCE, { ...SOURCE, id: 's2' }], syncSource, syncAll: realSyncAll });

    const first = useCalendarStore.getState().syncAll();
    const second = useCalendarStore.getState().syncAll();
    expect(second).toBe(first);
    release();
    await Promise.all([first, second]);
    expect(syncSource).toHaveBeenCalledTimes(2); // once per source, not twice

    // And a later call starts a fresh run.
    await useCalendarStore.getState().syncAll();
    expect(syncSource).toHaveBeenCalledTimes(4);
  });
});
