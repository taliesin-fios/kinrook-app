/**
 * useDayRollover - run something when the local date changes, without a
 * page reload, so in-progress state (notes, undo toasts) is never lost.
 *
 * This used to be one setTimeout aimed at the next midnight, rescheduled
 * after each run. Two ways that failed a kiosk: if the work threw, the
 * reschedule never ran and no new day's chores appeared until someone
 * reloaded; and a display asleep across midnight had nothing to catch up
 * with when it woke. Checking the date once a minute, and the moment the
 * page is visible again, covers both.
 *
 * `onNewDay` must be safe to call more than once for a day (generation is
 * idempotent). If it rejects, the next check runs it again rather than
 * skipping the day.
 */
import { useEffect } from 'react';
import { localDateStr } from '../lib/utils';

export function useDayRollover(onNewDay: () => Promise<void>): void {
  useEffect(() => {
    let lastDay = localDateStr();
    const checkDay = () => {
      const today = localDateStr();
      if (today === lastDay) return;
      lastDay = today;
      onNewDay().catch((err) => {
        // Let the next check retry rather than skipping the day.
        lastDay = '';
        console.warn('New-day work failed (will retry):', err);
      });
    };
    const id = setInterval(checkDay, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') checkDay(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onNewDay]);
}
