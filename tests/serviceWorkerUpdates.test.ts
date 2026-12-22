/**
 * A display that never reloads still picks up a new web build
 * (CODE_HEALTH_AUDIT.md C21), without interrupting anyone.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useServiceWorkerUpdates, SW_UPDATE_CHECK_MS, RELOAD_AFTER_IDLE_MS } from '../src/hooks/useServiceWorkerUpdates';

class FakeContainer extends EventTarget {
  controller: object | null;
  update = vi.fn(async () => {});
  constructor(controlled: boolean) { super(); this.controller = controlled ? {} : null; }
  getRegistration = vi.fn(async () => ({ update: this.update }));
  takeOver() { this.controller = {}; this.dispatchEvent(new Event('controllerchange')); }
}

function install(sw: FakeContainer | undefined) {
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true });
}

describe('useServiceWorkerUpdates', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-10-08T09:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
    install(undefined);
  });

  it('asks the browser for a new version every hour', async () => {
    const sw = new FakeContainer(true);
    install(sw);
    renderHook(() => useServiceWorkerUpdates(true, vi.fn()));
    vi.advanceTimersByTime(SW_UPDATE_CHECK_MS * 3);
    await vi.waitFor(() => expect(sw.update).toHaveBeenCalledTimes(3));
  });

  it('reloads onto the new version once the family screen has been idle', () => {
    const sw = new FakeContainer(true);
    install(sw);
    const reload = vi.fn();
    renderHook(() => useServiceWorkerUpdates(true, reload));
    sw.takeOver();
    vi.advanceTimersByTime(RELOAD_AFTER_IDLE_MS - 30_000);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits while someone is using the screen', () => {
    const sw = new FakeContainer(true);
    install(sw);
    const reload = vi.fn();
    renderHook(() => useServiceWorkerUpdates(true, reload));
    sw.takeOver();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(60_000);
      window.dispatchEvent(new Event('pointerdown'));
    }
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RELOAD_AFTER_IDLE_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads a child or parent mid-task, only once back on the family screen', () => {
    const sw = new FakeContainer(true);
    install(sw);
    const reload = vi.fn();
    const { rerender } = renderHook(({ ok }) => useServiceWorkerUpdates(ok, reload), { initialProps: { ok: false } });
    sw.takeOver();
    vi.advanceTimersByTime(30 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    rerender({ ok: true });
    vi.advanceTimersByTime(30_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not treat the first install as an update', () => {
    const sw = new FakeContainer(false); // first visit: no worker yet
    install(sw);
    const reload = vi.fn();
    renderHook(() => useServiceWorkerUpdates(true, reload));
    sw.takeOver(); // clientsClaim on first install
    vi.advanceTimersByTime(10 * 60_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('is a no-op where there is no service worker (Electron serves none)', () => {
    install(undefined);
    const reload = vi.fn();
    expect(() => renderHook(() => useServiceWorkerUpdates(true, reload))).not.toThrow();
    vi.advanceTimersByTime(2 * SW_UPDATE_CHECK_MS);
    expect(reload).not.toHaveBeenCalled();
  });
});
