/**
 * EggHint - the breadcrumb.
 *
 * A faint, slowly shimmering glyph on a card that is part of a hidden-surprise
 * sequence. It is never explained anywhere in the UI: noticing it, and working
 * out what it wants, is the game. Once the child finds that egg the hint stops
 * rendering, so the marks that remain always point at something undiscovered.
 *
 * Rendered as a <span>, never a <button>: index.css forces a 64px minimum on
 * every button and [role="button"] for touch targets, which would turn this
 * into a huge blank box. It is decorative and non-interactive, hence
 * aria-hidden - a screen-reader user is not served by "sparkle sparkle" on
 * every chore.
 */
import { useEggStore } from '../../store/eggStore';
import { eggById } from '../../lib/easterEggs';

export function EggHint({ eggId, memberId }: { eggId: string; memberId: string }) {
  const enabled = useEggStore((s) => s.enabled);
  // Subscribe to the derived boolean, NOT to the `hasFound` helper. Selecting
  // the helper returns the same function identity forever, so Zustand sees no
  // change and this component never re-renders when the found-set updates -
  // the hint would linger until some unrelated parent render cleared it.
  const found = useEggStore((s) => (s.found[memberId] ?? []).includes(eggId));

  if (!enabled || found) return null;

  // Glyph comes from the egg definition itself - a second copy of the table
  // here would drift the moment an egg is added or re-themed.
  const glyph = eggById(eggId)?.hint;
  if (!glyph) return null;

  return (
    <span className="egg-hint text-sm select-none" aria-hidden="true">{glyph}</span>
  );
}
