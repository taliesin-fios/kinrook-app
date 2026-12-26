/**
 * eggStore - runtime state for the hidden-surprises feature.
 *
 * Deliberately NOT wrapped in persist(), matching every other store here: the
 * appConfig keys in lib/eggPrefs.ts are the sole source of truth, and Zustand's
 * async rehydration racing an explicit load() is the exact bug that made
 * choreStore drop persist() (see the note there).
 *
 * The store owns two things a pure module cannot: which egg is playing right
 * now (one at a time, screen-wide), and the cooldowns that stop a lucky streak
 * of random rolls from turning a chore list into a fireworks display.
 */
import { create } from 'zustand';
import {
  loadEggsEnabled, saveEggsEnabled, loadEggsFound, saveEggsFound,
  DEFAULT_EGGS_ENABLED,
} from '../lib/eggPrefs';
import type { EggFoundMap } from '../lib/eggPrefs';
import { eggById, rollRandomEgg } from '../lib/easterEggs';
import type { Egg } from '../lib/easterEggs';
import { localDateStr } from '../lib/utils';

/** At most one random egg per child per day... */
const RANDOM_PER_DAY = 1;
/** ...and never two eggs of any kind back to back. */
const EGG_COOLDOWN_MS = 30_000;

export interface ActiveEgg {
  egg: Egg;
  memberId: string;
  /** Changes on every fire so the overlay remounts even for a repeat egg. */
  key: number;
}

interface EggState {
  enabled: boolean;
  found: EggFoundMap;
  active: ActiveEgg | null;
  loaded: boolean;
}

interface EggActions {
  load: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;

  /**
   * Play an egg for a child, recording it as found. No-ops when the feature is
   * off, the id is unknown, or the cooldown has not elapsed. Returns whether
   * anything actually fired.
   */
  fire: (eggId: string, memberId: string) => boolean;

  /**
   * Roll for a random egg, honouring the per-day allowance. `rng` is injectable
   * for tests. Returns the egg id that fired, or null.
   */
  tryRandom: (memberId: string, rng?: () => number) => string | null;

  /** Has this child already discovered this egg? Drives the breadcrumb hints. */
  hasFound: (memberId: string, eggId: string) => boolean;

  /**
   * Drop one child's discoveries, in storage AND in memory. Called from
   * choreStore.purgeMember - clearing only the appConfig key would leave this
   * store holding the deleted child's found-set until the next reload, so a
   * new member reusing that id would silently inherit it.
   */
  forgetMember: (memberId: string) => Promise<void>;

  dismiss: () => void;
}

/** Session-scoped, deliberately not persisted - cooldowns reset on relaunch. */
let lastFiredAtMs = 0;
let randomsToday: { date: string; byMember: Record<string, number> } = {
  date: '', byMember: {},
};

/**
 * Test seam - reset the module-level cooldowns between cases.
 *
 * `keepDailyCounts` clears only the back-to-back guard, leaving the per-day
 * random allowance intact, so a test can tell the two limits apart instead of
 * passing because either one happened to fire.
 */
export function __resetEggCooldowns(opts: { keepDailyCounts?: boolean } = {}): void {
  lastFiredAtMs = 0;
  if (!opts.keepDailyCounts) randomsToday = { date: '', byMember: {} };
}

export const useEggStore = create<EggState & EggActions>()((set, get) => ({
  enabled: DEFAULT_EGGS_ENABLED,
  found: {},
  active: null,
  loaded: false,

  load: async () => {
    const [enabled, found] = await Promise.all([loadEggsEnabled(), loadEggsFound()]);
    set({ enabled, found, loaded: true });
  },

  setEnabled: async (enabled) => {
    await saveEggsEnabled(enabled);
    // Turning the feature off mid-animation should clear the screen too.
    set((s) => ({ enabled, active: enabled ? s.active : null }));
  },

  hasFound: (memberId, eggId) => (get().found[memberId] ?? []).includes(eggId),

  forgetMember: async (memberId) => {
    const found = { ...get().found };
    if (!(memberId in found)) return;
    delete found[memberId];
    set({ found });
    await saveEggsFound(found);
  },

  fire: (eggId, memberId) => {
    const { enabled } = get();
    if (!enabled) return false;

    const egg = eggById(eggId);
    if (!egg) return false;

    const now = Date.now();
    if (now - lastFiredAtMs < EGG_COOLDOWN_MS) return false;
    lastFiredAtMs = now;

    const found = { ...get().found };
    const mine  = found[memberId] ?? [];
    if (!mine.includes(eggId)) {
      found[memberId] = [...mine, eggId];
      set({ found });
      // Fire-and-forget: a failed write costs a repeated hint, never data.
      void saveEggsFound(found);
    }

    set({ active: { egg, memberId, key: now } });
    return true;
  },

  tryRandom: (memberId, rng) => {
    if (!get().enabled) return null;

    const today = localDateStr();
    if (randomsToday.date !== today) randomsToday = { date: today, byMember: {} };
    if ((randomsToday.byMember[memberId] ?? 0) >= RANDOM_PER_DAY) return null;

    const eggId = rollRandomEgg(rng);
    if (!eggId) return null;
    if (!get().fire(eggId, memberId)) return null;

    randomsToday.byMember[memberId] = (randomsToday.byMember[memberId] ?? 0) + 1;
    return eggId;
  },

  dismiss: () => set({ active: null }),
}));
