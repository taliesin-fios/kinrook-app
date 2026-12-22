/**
 * "Still there?" - the last few seconds before the kiosk returns to the family
 * splash screen.
 *
 * Without this the screen simply changed under whoever was using it, which is
 * worst for exactly the child least able to explain what happened: a kid part
 * way through typing a note, or a parent reading a chore list one-handed.
 *
 * Any tap, key or scroll dismisses it via the idle timer's own activity
 * listeners, so the button is a visible affordance rather than the only way
 * out - which matters for a young child who may not read it in time.
 *
 * Sits at z-60, above the PIN gate and settings panel (both z-50/z-40). It is
 * the last thing shown before the session ends, so it has to be legible over
 * whatever is already on screen - including an abandoned PIN pad, which the
 * timeout correctly closes.
 */
import { useEffect, useState } from 'react';
import { KinRookLogo } from './KinRookLogo';

export function IdleWarning({ totalMs, onStay }: {
  /** Length of the warning window, used to seed the countdown. */
  totalMs: number;
  onStay: () => void;
}) {
  // Seeded once: this component is mounted fresh each time a warning appears
  // and unmounted when it clears, so totalMs never changes during its life.
  const [remaining, setRemaining] = useState(() => Math.ceil(totalMs / 1000));

  useEffect(() => {
    const id = setInterval(() => setRemaining((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-6 px-6"
      style={{ backgroundColor: 'rgba(0,0,0,0.72)' }}
      role="alertdialog"
      aria-label="Still there?"
    >
      <KinRookLogo size={72} />
      <p className="text-3xl font-bold text-center" style={{ color: 'var(--th-text-primary)' }}>
        Still there?
      </p>
      <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>
        Going back to the family screen in {remaining}s
      </p>
      <button
        type="button"
        onClick={onStay}
        className="rounded-2xl px-8 text-xl font-semibold active:opacity-80"
        style={{ minHeight: 80, backgroundColor: 'var(--th-accent)', color: '#fff' }}
      >
        I&apos;m still here
      </button>
    </div>
  );
}
