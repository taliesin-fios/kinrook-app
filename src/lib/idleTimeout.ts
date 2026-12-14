/**
 * How long the kiosk waits before returning to the family splash screen.
 *
 * There has always been a 5-minute timer, but it was hardcoded, ran only on
 * the child home screen, and only changed which screen was showing - the child
 * stayed signed in and an unlocked parent panel stayed unlocked. On a shared
 * family tablet that is the whole point of the timer, so it is now a real
 * setting that actually ends the session.
 */
import { configGet, configSet } from '../db/indexedDB';

export const IDLE_TIMEOUT_KEY = 'idleTimeoutMinutes';

/** Matches the old hardcoded INACTIVITY_MS, so nothing changes until asked. */
export const DEFAULT_IDLE_MINUTES = 5;

/** 0 means never - for a family who would rather the screen just stayed put. */
export const IDLE_TIMEOUT_OPTIONS = [
  { value: 1,  label: '1 min'  },
  { value: 2,  label: '2 min'  },
  { value: 5,  label: '5 min'  },
  { value: 10, label: '10 min' },
  { value: 30, label: '30 min' },
  { value: 0,  label: 'Never'  },
] as const;

/** How long the "Still there?" countdown runs before the timeout fires. */
export const IDLE_WARN_MS = 20_000;

const VALID = new Set<number>(IDLE_TIMEOUT_OPTIONS.map((o) => o.value));

/**
 * Read the configured timeout, in minutes.
 *
 * The validation against the option list is not paranoia. Any value that
 * parses but is tiny - a hand-edited appConfig, a truncated write, "0.001" -
 * produces a kiosk that bounces to the splash screen faster than a parent can
 * reach Settings to correct it, and the setting that caused it is only
 * reachable through the screen it keeps closing. Falling back to the default
 * keeps that unrecoverable state impossible.
 */
export async function loadIdleTimeoutMinutes(): Promise<number> {
  const raw = await configGet(IDLE_TIMEOUT_KEY);
  if (raw === undefined) return DEFAULT_IDLE_MINUTES;
  // An empty or whitespace-only value must be rejected BEFORE Number(), which
  // maps both to 0 - a valid option meaning "Never". A truncated or
  // half-written config would otherwise read as a deliberate choice to switch
  // the timer off, silently disabling it on a shared tablet.
  if (raw.trim() === '') return DEFAULT_IDLE_MINUTES;
  const parsed = Number(raw);
  return VALID.has(parsed) ? parsed : DEFAULT_IDLE_MINUTES;
}

// ─── Live updates ────────────────────────────────────────────────────────────
//
// App used to read the timeout once at boot while Settings kept its own copy,
// so changing it - Never to 1 min, say - showed the new value on screen while
// the timer that signs the child out and re-locks Settings ran on the old one
// until the app restarted (QA H04). Every write now publishes the value it
// stored, and the running timer subscribes (see useIdleTimeoutMinutes).

type Listener = (minutes: number) => void;
const listeners = new Set<Listener>();

/** Be told whenever the stored timeout changes. Returns the unsubscribe. */
export function onIdleTimeoutChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(minutes: number): void {
  for (const listener of listeners) listener(minutes);
}

export async function saveIdleTimeoutMinutes(minutes: number): Promise<void> {
  const safe = VALID.has(minutes) ? minutes : DEFAULT_IDLE_MINUTES;
  await configSet(IDLE_TIMEOUT_KEY, String(safe));
  publish(safe);
}

/**
 * Re-read the stored timeout and publish it - for writers that bypass
 * saveIdleTimeoutMinutes, i.e. a backup restore, which writes every family
 * setting in one transaction.
 */
export async function reloadIdleTimeoutMinutes(): Promise<number> {
  const minutes = await loadIdleTimeoutMinutes();
  publish(minutes);
  return minutes;
}
