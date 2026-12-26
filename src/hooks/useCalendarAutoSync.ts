/**
 * useCalendarAutoSync - keep a running display's calendars fresh.
 *
 * Calendars used to sync only at boot and when a parent pressed Sync. A wall
 * kiosk is never reloaded, so external events went stale for weeks, and once
 * the boot sync was 90 days old the feed window (30 days back, 90 ahead) held
 * nothing in the future at all. Google access tokens are also refreshed only
 * during a sync.
 *
 * Checks once a minute, and the moment the display wakes, whether the last
 * sync is older than CALENDAR_SYNC_INTERVAL_MS. syncAll shares a run already
 * in flight, so this never doubles up with the boot sync or a manual one, and
 * per-source failures are recorded on the source, not thrown here.
 */
import { useEffect } from 'react';
import { useCalendarStore } from '../store/calendarStore';

/** How often a running display refreshes its calendars. */
export const CALENDAR_SYNC_INTERVAL_MS = 30 * 60_000;

const CHECK_EVERY_MS = 60_000;

export function useCalendarAutoSync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const maybeSync = () => {
      const { sources, lastSyncedAt, syncAll } = useCalendarStore.getState();
      if (sources.length === 0) return;
      const last = lastSyncedAt ? Date.parse(lastSyncedAt) : 0;
      if (Date.now() - last < CALENDAR_SYNC_INTERVAL_MS) return;
      syncAll().catch(() => {});
    };
    const id = setInterval(maybeSync, CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') maybeSync(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
}
