/**
 * Fire a callback after a stretch of no user interaction.
 *
 * Extracted from the timer that used to live inline in App.tsx, with the three
 * gaps that version had closed:
 *
 * - Scrolling counted as idle. The old listener set was pointerdown/keydown/
 *   touchstart, so a child reading a long chore list with a wheel or trackpad
 *   was doing nothing as far as the timer could tell. `wheel` is now included.
 *   `pointermove` deliberately is not - a nudged mouse, or a tablet on a
 *   slightly uneven surface, would hold the kiosk open forever.
 *
 * - A backgrounded tab was unreliable. Browsers throttle setTimeout in hidden
 *   tabs to roughly once a minute, and Electron can stall it entirely while
 *   the window is occluded, so the screen could sit unlocked on a child's page
 *   for as long as the tab stayed hidden. The timers are now cleared on hide
 *   and reconciled against wall-clock time on show.
 *
 * - There was no warning. Work in progress vanished with no chance to object.
 *
 * The (options, enabled) signature matches useEscapeKey, and `enabled` is what
 * callers use to suspend the timer while a PIN gate is open.
 */
import { useEffect, useRef } from 'react';

export interface IdleTimeoutOptions {
  /** Milliseconds of inactivity before `onIdle`. 0 disables the timer. */
  timeoutMs: number;
  /** How long before `onIdle` to call `onWarn`. 0 or undefined disables it. */
  warnMs?: number;
  onIdle: () => void;
  onWarn?: () => void;
  /** Activity arrived after a warning had been shown - dismiss it. */
  onActive?: () => void;
}

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

export function useIdleTimeout(options: IdleTimeoutOptions, enabled = true): void {
  // Held in a ref so changing callbacks never re-arm a running countdown - a
  // parent that re-renders every second would otherwise reset the timer
  // forever and it would never fire.
  const opts = useRef(options);
  // Declared before the timer effect below so it has already run by the time
  // any timer arms, keeping the callbacks current without re-arming anything.
  useEffect(() => { opts.current = options; });

  const { timeoutMs, warnMs = 0 } = options;
  const active = enabled && timeoutMs > 0;

  useEffect(() => {
    if (!active) return;

    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let warnTimer: ReturnType<typeof setTimeout> | undefined;
    let warned = false;
    let lastActivity = Date.now();

    const clearTimers = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (warnTimer) clearTimeout(warnTimer);
      idleTimer = undefined;
      warnTimer = undefined;
    };

    /** (Re)arm both timers for `remaining` ms until the idle moment. */
    function arm(remaining: number) {
      clearTimers();
      idleTimer = setTimeout(() => {
        warned = false;
        opts.current.onIdle();
      }, Math.max(0, remaining));

      const untilWarn = remaining - warnMs;
      if (warnMs > 0 && remaining > warnMs) {
        warnTimer = setTimeout(() => {
          warned = true;
          opts.current.onWarn?.();
        }, untilWarn);
      } else if (warnMs > 0 && !warned) {
        // Resumed inside the warning window - warn straight away rather than
        // dropping the child back to the splash screen with no notice at all.
        warned = true;
        opts.current.onWarn?.();
      }
    }

    function onActivity() {
      lastActivity = Date.now();
      if (warned) {
        warned = false;
        opts.current.onActive?.();
      }
      arm(timeoutMs);
    }

    function onVisibility() {
      if (document.visibilityState === 'hidden') {
        // Stop relying on a timer the browser is free to throttle; the elapsed
        // time is reconstructed from the clock when we come back.
        clearTimers();
        return;
      }
      const elapsed = Date.now() - lastActivity;
      if (elapsed >= timeoutMs) {
        warned = false;
        opts.current.onIdle();
      } else {
        arm(timeoutMs - elapsed);
      }
    }

    arm(timeoutMs);
    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, onActivity, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearTimers();
      for (const evt of ACTIVITY_EVENTS) window.removeEventListener(evt, onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, timeoutMs, warnMs]);
}
