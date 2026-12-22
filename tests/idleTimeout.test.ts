/**
 * The kiosk inactivity timer.
 *
 * This replaces a timer that lived inline in App.tsx and had three holes:
 * scrolling did not count as activity, a backgrounded tab stopped the clock
 * without stopping the passage of time, and there was no warning before it
 * fired. Each has a case here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { deleteDB } from 'idb';
import { useIdleTimeout } from '../src/hooks/useIdleTimeout';
import {
  loadIdleTimeoutMinutes, saveIdleTimeoutMinutes,
  DEFAULT_IDLE_MINUTES, IDLE_TIMEOUT_KEY,
} from '../src/lib/idleTimeout';
import { configSet, __resetDbSingleton } from '../src/db/indexedDB';

const MIN = 60_000;

/** Dispatch a real activity event of the given type. */
function activity(type = 'pointerdown') {
  window.dispatchEvent(new Event(type));
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true, get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useIdleTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });
  afterEach(() => { vi.useRealTimers(); });

  it('fires after the timeout elapses', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));
    vi.advanceTimersByTime(MIN - 1);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('activity just before the deadline resets the countdown', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));
    vi.advanceTimersByTime(MIN - 1);
    activity();
    vi.advanceTimersByTime(MIN - 1);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('THE BUG: scrolling counts as activity. The old listener set was pointerdown/keydown/touchstart only, so a child reading a long chore list by wheel or trackpad looked completely idle and got bounced to the splash screen mid-read.', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));
    vi.advanceTimersByTime(MIN - 1);
    activity('wheel');
    vi.advanceTimersByTime(MIN - 1);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('ignores pointermove, so a nudged mouse cannot hold the kiosk open forever', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));
    vi.advanceTimersByTime(MIN - 1);
    activity('pointermove');
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('timeoutMs of 0 means never', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: 0, onIdle }));
    vi.advanceTimersByTime(60 * MIN);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('enabled:false never fires, and disabling mid-countdown cancels it', () => {
    const onIdle = vi.fn();
    const { rerender } = renderHook(
      ({ on }: { on: boolean }) => useIdleTimeout({ timeoutMs: MIN, onIdle }, on),
      { initialProps: { on: true } }
    );
    vi.advanceTimersByTime(MIN / 2);
    rerender({ on: false });
    vi.advanceTimersByTime(MIN);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('warns before firing, and activity after the warning cancels it', () => {
    const onIdle = vi.fn(); const onWarn = vi.fn(); const onActive = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, warnMs: 20_000, onIdle, onWarn, onActive }));

    vi.advanceTimersByTime(MIN - 20_000);
    expect(onWarn).toHaveBeenCalledTimes(1);
    expect(onIdle).not.toHaveBeenCalled();

    activity();
    expect(onActive).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN - 1);
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('does not call onActive when no warning was showing', () => {
    const onActive = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, warnMs: 20_000, onIdle: vi.fn(), onActive }));
    vi.advanceTimersByTime(1000);
    activity();
    expect(onActive).not.toHaveBeenCalled();
  });

  it('THE BUG: a tab hidden longer than the timeout expires the moment it returns, not a full timeout later. Browsers throttle setTimeout in hidden tabs to about once a minute, and Electron can stall it entirely while occluded, so the kiosk sat unlocked on a child screen for as long as the tab stayed hidden.', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));

    setVisibility('hidden');
    // Time passes with the timers cleared - exactly what a throttled tab does.
    vi.advanceTimersByTime(10 * MIN);
    expect(onIdle).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('a tab hidden for LESS than the timeout resumes with only the remainder left', () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));

    setVisibility('hidden');
    vi.advanceTimersByTime(MIN * 0.75);
    setVisibility('visible');
    expect(onIdle).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MIN * 0.25);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('unmounting removes listeners and timers - nothing fires afterwards', () => {
    const onIdle = vi.fn();
    const { unmount } = renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle }));
    unmount();
    vi.advanceTimersByTime(10 * MIN);
    activity();
    expect(onIdle).not.toHaveBeenCalled();
  });

  it('a callback identity change does not restart the countdown - a parent re-rendering on a clock tick would otherwise hold the timer open forever', () => {
    const onIdle = vi.fn();
    const { rerender } = renderHook(() => useIdleTimeout({ timeoutMs: MIN, onIdle: () => onIdle() }));
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(MIN / 5);
      rerender();
    }
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});

describe('idle timeout setting', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('defaults to the old hardcoded 5 minutes when never set', async () => {
    expect(await loadIdleTimeoutMinutes()).toBe(DEFAULT_IDLE_MINUTES);
  });

  it('round-trips a valid choice, including Never', async () => {
    await saveIdleTimeoutMinutes(10);
    expect(await loadIdleTimeoutMinutes()).toBe(10);
    await saveIdleTimeoutMinutes(0);
    expect(await loadIdleTimeoutMinutes()).toBe(0);
  });

  it('THE BUG: a corrupt value falls back to the default instead of being used. A stored "0.001" parses fine and yields a kiosk that returns to the splash screen every few milliseconds - and the only way to fix the setting is through the screen it keeps closing.', async () => {
    for (const bad of ['0.001', '-5', 'abc', '', '999']) {
      await configSet(IDLE_TIMEOUT_KEY, bad);
      expect(await loadIdleTimeoutMinutes()).toBe(DEFAULT_IDLE_MINUTES);
    }
  });

  it('refuses to save a value outside the offered options', async () => {
    await saveIdleTimeoutMinutes(0.001);
    expect(await loadIdleTimeoutMinutes()).toBe(DEFAULT_IDLE_MINUTES);
  });
});
