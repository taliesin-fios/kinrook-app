/**
 * eggPrefs - persistence for the hidden-surprises feature.
 *
 * Two appConfig keys, so there is no IndexedDB schema change:
 *
 * - `easterEggsEnabled` - the parent's on/off switch. Defaults ON.
 * - `easterEggsFound`   - JSON map of memberId -> discovered egg ids.
 *
 * The found-set is the *only* state eggs persist, and it exists for exactly
 * one reason: so a breadcrumb's faint hint stops pointing at something the
 * child has already found. It carries no points and no ledger meaning (see
 * lib/easterEggs.ts). A corrupt or missing value degrades to "nothing found
 * yet", which costs a child a repeat animation and nothing more.
 */
import { configGet, configSet } from '../db/indexedDB';

export const EGGS_ENABLED_CONFIG_KEY = 'easterEggsEnabled';
export const EGGS_FOUND_CONFIG_KEY   = 'easterEggsFound';
export const DEFAULT_EGGS_ENABLED    = true;

/** memberId -> ids of eggs that child has discovered. */
export type EggFoundMap = Record<string, string[]>;

export async function loadEggsEnabled(): Promise<boolean> {
  const saved = await configGet(EGGS_ENABLED_CONFIG_KEY);
  if (saved === null || saved === undefined) return DEFAULT_EGGS_ENABLED;
  return saved === 'true';
}

export async function saveEggsEnabled(enabled: boolean): Promise<void> {
  await configSet(EGGS_ENABLED_CONFIG_KEY, enabled ? 'true' : 'false');
}

/** Parse the stored map defensively - never throws, worst case returns {}. */
export function parseFoundMap(raw: string | null | undefined): EggFoundMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: EggFoundMap = {};
    for (const [memberId, ids] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(ids)) out[memberId] = ids.filter((i): i is string => typeof i === 'string');
    }
    return out;
  } catch {
    return {};
  }
}

export async function loadEggsFound(): Promise<EggFoundMap> {
  return parseFoundMap(await configGet(EGGS_FOUND_CONFIG_KEY));
}

export async function saveEggsFound(found: EggFoundMap): Promise<void> {
  await configSet(EGGS_FOUND_CONFIG_KEY, JSON.stringify(found));
}
