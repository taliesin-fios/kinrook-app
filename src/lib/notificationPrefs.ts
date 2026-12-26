/**
 * notificationPrefs - persisted on/off switch for kiosk event notifications
 * (chime + on-screen toast for events starting soon).  Stored in IndexedDB
 * appConfig alongside zoom/theme.  Defaults ON.
 */
import { configGet, configSet } from '../db/indexedDB';

export const NOTIFICATIONS_CONFIG_KEY = 'notificationsEnabled';
export const DEFAULT_NOTIFICATIONS_ENABLED = true;

/** How far ahead of an event's start to fire its reminder. */
export const NOTIFICATION_LEAD_MS = 15 * 60 * 1000; // 15 minutes

export async function loadNotificationsEnabled(): Promise<boolean> {
  const saved = await configGet(NOTIFICATIONS_CONFIG_KEY);
  if (saved === null || saved === undefined) return DEFAULT_NOTIFICATIONS_ENABLED;
  return saved === 'true';
}

export async function saveNotificationsEnabled(enabled: boolean): Promise<void> {
  await configSet(NOTIFICATIONS_CONFIG_KEY, enabled ? 'true' : 'false');
}
