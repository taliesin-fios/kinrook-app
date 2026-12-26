import { useEffect, useState } from 'react';

/**
 * A clock that re-renders once a second while `active`.
 *
 * For DISPLAY only. The countdown it drives is always recomputed from the
 * session's persisted timestamps, so a tick that is late, throttled by a
 * hidden tab, or missed entirely because the display slept changes what the
 * screen shows for a moment and never what the child is charged. The real
 * accumulation happens in the store's reconcile loop.
 *
 * Returns 0 when inactive so a caller can memo on it without branching.
 */
export function useNowTick(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    // No synchronous setNow here: the first interval tick is at most a second
    // away, and until it lands the countdown simply renders the stored value.
    // advance() floors its delta at zero, so a `now` that is briefly stale
    // shows a slightly old number rather than a wrong one.
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    // A hidden tab's interval is throttled to roughly one a minute, so the
    // countdown would sit frozen on a stale number for up to a minute after
    // the display comes back. Re-reading the clock on the way in fixes it
    // before anyone sees it.
    const onVisible = () => { if (document.visibilityState === 'visible') setNow(Date.now()); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, intervalMs]);

  return active ? now : 0;
}
