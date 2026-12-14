/**
 * Extra credit - two switches, not one.
 *
 * A family may well want the curated bonus pool (jobs a grown-up listed and
 * priced in advance) without the open-ended "I did something, please pay me"
 * channel, which needs a grown-up to put a number on every submission. Folding
 * them into one setting would force that choice.
 *
 * Both default on: the whole point of the feature is recognising work nobody
 * scheduled, and a family that dislikes it can turn it off in one tap.
 */
import { configGet, configSet } from '../db/indexedDB';

export const EXTRAS_ENABLED_KEY = 'extrasEnabled';
export const FREEFORM_EXTRAS_ENABLED_KEY = 'freeformExtrasEnabled';

export const DEFAULT_EXTRAS_ENABLED = true;
export const DEFAULT_FREEFORM_EXTRAS_ENABLED = true;

/** The hidden chore every free-form submission hangs off. */
export const FREEFORM_CHORE_ID = 'chore-freeform';

/** Longest title kept from what a child types, so one entry cannot swamp a list. */
export const EXTRA_TITLE_MAX = 80;

function readBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  return raw === 'true';
}

export async function loadExtrasEnabled(): Promise<boolean> {
  return readBool(await configGet(EXTRAS_ENABLED_KEY), DEFAULT_EXTRAS_ENABLED);
}

export async function saveExtrasEnabled(enabled: boolean): Promise<void> {
  await configSet(EXTRAS_ENABLED_KEY, enabled ? 'true' : 'false');
}

export async function loadFreeformExtrasEnabled(): Promise<boolean> {
  return readBool(await configGet(FREEFORM_EXTRAS_ENABLED_KEY), DEFAULT_FREEFORM_EXTRAS_ENABLED);
}

export async function saveFreeformExtrasEnabled(enabled: boolean): Promise<void> {
  await configSet(FREEFORM_EXTRAS_ENABLED_KEY, enabled ? 'true' : 'false');
}
