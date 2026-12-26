/**
 * Game Time settings.
 *
 * Off by default, following the same reasoning as point deductions: turning
 * points into screen time changes what the app IS for a family. Plenty of
 * households want chores and rewards without putting a game clock in the
 * kitchen, and nobody should end up with one by accident.
 */
import { configGet, configSet } from '../../db/indexedDB';

export const GAME_TIME_ENABLED_KEY = 'gameTimeEnabled';
export const DEFAULT_GAME_TIME_ENABLED = false;

/** Longest reason kept on a minute adjustment, matching points adjustments. */
export const GAME_TIME_REASON_MAX = 80;

/** Most minutes a single grant or correction may move, to survive a typo. */
export const GAME_TIME_ADJUST_MAX = 600;

export async function loadGameTimeEnabled(): Promise<boolean> {
  const raw = await configGet(GAME_TIME_ENABLED_KEY);
  if (raw === undefined || raw.trim() === '') return DEFAULT_GAME_TIME_ENABLED;
  return raw === 'true';
}

export async function saveGameTimeEnabled(enabled: boolean): Promise<void> {
  await configSet(GAME_TIME_ENABLED_KEY, enabled ? 'true' : 'false');
}

/**
 * Bounds for the minutes a game-time reward grants.
 *
 * Five-minute steps deliberately: it is the granularity families actually
 * think in ("fifteen minutes", "half an hour"), and it happens to match the
 * increment Home Assistant's Nintendo Switch bonus-time action accepts, so a
 * reward built today is already expressible if that connector is ever built.
 */
export const GAME_MINUTES_MIN = 5;
export const GAME_MINUTES_MAX = 240;
export const GAME_MINUTES_STEP = 5;
