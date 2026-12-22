/**
 * Easter eggs - hidden animations kids can stumble onto while doing chores.
 *
 * Two deliberately different kinds:
 *
 * - **Breadcrumbs** are deterministic. Do the exact thing and it always fires.
 *   Each one leaves a faint mark on the card it involves (see EggHint), so a
 *   curious kid can tell there is *something* there without being told what.
 *   These are the ones that reward paying attention.
 *
 * - **Randoms** fire on a low-probability roll after any completion, so even a
 *   kid who has found every breadcrumb still gets the occasional surprise.
 *
 * Design constraints this file exists to honour:
 *
 * - **No points, ever.** Eggs are pure delight. Tying them to the ledger would
 *   make a kid who never finds one feel cheated out of points, and would drag
 *   parents into adjudicating them. See lib/leaderboard.ts for the same stance
 *   applied to rankings.
 * - **No new dependency.** Effects are CSS keyframes and DOM (see index.css)
 *   and the fanfare is an oscillator, matching the "nothing bundled, works
 *   offline" rule in lib/sound.ts.
 * - **Deterministic under test.** Every roll takes an injectable `rng`.
 */
import type { ChoreInstance } from '../types';

/** Which CSS animation an egg plays. Defined in src/index.css. */
export type EggEffect =
  | 'sparkle-burst'   // particles rush upward and out
  | 'emoji-rain'      // a light fall from the top of the screen
  | 'orbit'           // emoji circle a central glyph
  | 'ripple';         // concentric rings pulse outward

export type EggKind = 'breadcrumb' | 'random';

export interface Egg {
  id: string;
  kind: EggKind;
  effect: EggEffect;
  /** Short line shown under the animation. Kept simple for early readers. */
  title: string;
  /**
   * Breadcrumb only: the faint mark shown on a related card while this egg is
   * still undiscovered. Absent for randoms - a random egg has nothing to hunt.
   */
  hint?: string;
}

export const EGGS: Egg[] = [
  // ── Breadcrumbs ───────────────────────────────────────────────────────────
  { id: 'triple-crown',  kind: 'breadcrumb', effect: 'orbit',         title: 'Three in a row!',   hint: '👑' },
  { id: 'first-light',   kind: 'breadcrumb', effect: 'sparkle-burst', title: 'Up with the sun',   hint: '🌅' },
  { id: 'last-light',    kind: 'breadcrumb', effect: 'ripple',        title: 'Last one, at last', hint: '🌙' },
  { id: 'clean-sweep',   kind: 'breadcrumb', effect: 'emoji-rain',    title: 'Top to bottom!',    hint: '🧹' },
  { id: 'rooks-rest',    kind: 'breadcrumb', effect: 'orbit',         title: 'The rook stirs',    hint: '🪶' },
  { id: 'exact-change',  kind: 'breadcrumb', effect: 'sparkle-burst', title: 'Exactly enough!',   hint: '🎯' },

  // ── Randoms ───────────────────────────────────────────────────────────────
  { id: 'stray-cat',     kind: 'random', effect: 'emoji-rain',    title: 'A cat wandered by' },
  { id: 'shooting-star', kind: 'random', effect: 'sparkle-burst', title: 'Make a wish' },
  { id: 'bubbles',       kind: 'random', effect: 'ripple',        title: 'Bubbles!' },
  { id: 'fireflies',     kind: 'random', effect: 'orbit',         title: 'Fireflies' },
];

export const BREADCRUMB_EGGS = EGGS.filter((e) => e.kind === 'breadcrumb');
export const RANDOM_EGGS     = EGGS.filter((e) => e.kind === 'random');

export function eggById(id: string): Egg | undefined {
  return EGGS.find((e) => e.id === id);
}

/**
 * Per-theme particle sets, so an egg feels like it belongs to the world the
 * family picked rather than being the same generic confetti everywhere.
 * Keyed by the theme ids in lib/theme.ts; unknown ids fall back to `default`.
 */
const THEME_EMOJI: Record<string, string[]> = {
  'stone-fog':   ['✨', '🌫️', '🪨', '⭐', '🕊️'],
  'grove':       ['🍃', '🌿', '🦋', '🌸', '✨'],
  'woad-iron':   ['⚔️', '🔷', '✨', '🛡️', '💠'],
  'norse-fjord': ['❄️', '🌊', '⚡', '✨', '🐋'],
  default:       ['✨', '⭐', '🌟', '💫', '🎉'],
};

/** Emoji set for an egg under the active theme. Never empty. */
export function emojiFor(egg: Egg, themeId: string): string[] {
  const base = THEME_EMOJI[themeId] ?? THEME_EMOJI.default;
  // The breadcrumb's own glyph leads, so the animation reads as "that thing
  // you noticed on the card" rather than as generic sparkle.
  return egg.hint ? [egg.hint, ...base] : base;
}

// ── Trigger evaluation ──────────────────────────────────────────────────────

/** Everything a breadcrumb rule is allowed to look at. */
export interface ChoreEggContext {
  /** The instance just completed. */
  completed: ChoreInstance;
  /** Today's instances for this child, in the order the screen lists them. */
  todayInstances: ChoreInstance[];
  /** Completion timestamps (ms) from this session, oldest first, incl. `completed`. */
  recentCompletionsMs: number[];
  /** When the completion happened - injected so tests need no clock control. */
  now: Date;
}

const TRIPLE_CROWN_WINDOW_MS = 60_000;
const EARLY_HOUR = 7;   // before 07:00 counts as "first light"
const LATE_HOUR  = 20;  // from 20:00 counts as "last light"

/**
 * Which breadcrumb eggs the completion just satisfied. Pure - the caller
 * decides what to do about already-found ones and cooldowns.
 */
export function choreEggsTriggered(ctx: ChoreEggContext): string[] {
  const { completed, todayInstances, recentCompletionsMs, now } = ctx;

  // Guard: a rule must never fire on an instance that isn't actually done
  // (e.g. an undo racing the evaluation).
  if (completed.status !== 'done') return [];

  const hit: string[] = [];

  // Three completions inside a minute.
  if (recentCompletionsMs.length >= 3) {
    const last3 = recentCompletionsMs.slice(-3);
    if (last3[2] - last3[0] <= TRIPLE_CROWN_WINDOW_MS) hit.push('triple-crown');
  }

  const hour = now.getHours();
  if (hour < EARLY_HOUR) hit.push('first-light');

  const live = todayInstances.filter((i) => i.status !== 'dismissed');
  const allDone = live.length > 0 && live.every((i) => i.status === 'done');

  // The day's last chore, finished after dark.
  if (allDone && hour >= LATE_HOUR) hit.push('last-light');

  // Every chore done, and done strictly in the order the screen listed them.
  // Requires 3+ so finishing a single chore isn't a "sweep".
  if (allDone && live.length >= 3 && live.every((i) => !!i.completedAt)) {
    const times = live.map((i) => Date.parse(i.completedAt as string));
    const inOrder = times.every((t, idx) => idx === 0 || t >= times[idx - 1]);
    if (inOrder) hit.push('clean-sweep');
  }

  return hit;
}

/** Odds that any single chore completion also rolls a random egg. */
export const RANDOM_EGG_CHANCE = 0.04;

/**
 * Roll for a random egg. `rng` is injected so tests are deterministic; the
 * caller still applies the once-a-day cooldown (see eggStore).
 */
export function rollRandomEgg(rng: () => number = Math.random): string | null {
  if (rng() >= RANDOM_EGG_CHANCE) return null;
  const pick = Math.floor(rng() * RANDOM_EGGS.length);
  return RANDOM_EGGS[Math.min(pick, RANDOM_EGGS.length - 1)].id;
}
