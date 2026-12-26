/**
 * The child's Game Time card.
 *
 * Two states, and only two, because this sits on a screen a four-year-old
 * uses: either there are minutes and one obvious button to start them, or a
 * session is running and the countdown is the whole card.
 *
 * No accounting appears here. How many minutes were bought, what they cost and
 * where they went belongs in the grown-up's panel and the history sheet - a
 * child looking at this should see a number and a button, not a ledger.
 */
import { useMemo } from 'react';
import { useGameTimeStore } from '../../store/gameTimeStore';
import { useFamilyStore } from '../../store/familyStore';
import { useNowTick } from '../../hooks/useNowTick';
import { advance, formatRemaining, remainingMin } from '../../lib/gameTime/session';
import { walletFor } from '../../lib/gameTime/wallet';
import { speak } from '../../lib/speech';
import type { AgeGroup } from '../../types';
import { textOn } from '../../lib/contrast';

interface Props {
  memberId: string;
  color: string;
  ageGroup: AgeGroup;
}

export function GameTimeCard({ memberId, color, ageGroup }: Props) {
  const entries = useGameTimeStore((s) => s.entries);
  const sessions = useGameTimeStore((s) => s.sessions);
  const startSession = useGameTimeStore((s) => s.startSession);
  const endSession = useGameTimeStore((s) => s.endSession);
  const pauseSession = useGameTimeStore((s) => s.pauseSession);
  const resumeSession = useGameTimeStore((s) => s.resumeSession);
  const isParentUnlocked = useFamilyStore((s) => s.isParentUnlocked);

  const wallet = useMemo(() => walletFor(memberId, entries, sessions), [memberId, entries, sessions]);
  const live = useMemo(
    () => sessions.find((s) => s.id === wallet.reservedBySessionId),
    [sessions, wallet.reservedBySessionId]
  );

  const running = live?.status === 'active';
  const now = useNowTick(running);

  // Derived fresh from the stored stamps on every render. `now` only decides
  // how often that happens.
  const shown = useMemo(
    () => (live && now ? advance(live, now) : live),
    [live, now]
  );

  const little = ageGroup === 'little';

  // ── A session is running (or paused) ──────────────────────────────────────
  if (shown) {
    const paused = shown.status === 'paused';
    return (
      <div
        className="rounded-3xl px-5 py-5 flex flex-col items-center gap-3"
        style={{ backgroundColor: `${color}1f`, boxShadow: `0 0 0 2px ${color}55` }}
      >
        <p
          className="text-base font-semibold tracking-wide uppercase"
          style={{ color: 'var(--th-text-secondary)' }}
        >
          {little ? 'Game Time' : paused ? 'Game Time · Paused' : 'Game Time'}
        </p>

        <p
          className="font-bold tabular-nums leading-none"
          style={{ fontSize: little ? 72 : 56, color, opacity: paused ? 0.55 : 1 }}
          // Read as "24 minutes 18 seconds left" rather than "24 colon 18".
          aria-label={`${remainingMin(shown)} minutes left`}
        >
          {formatRemaining(shown)}
        </p>
        <p className="text-base" style={{ color: 'var(--th-text-muted)' }}>
          {paused ? 'Paused' : 'remaining'}
        </p>

        <div className="flex gap-3 w-full">
          {/* Pause is a grown-up's control: a child who can pause can stop the
              clock the moment they are asked to come to dinner and resume it
              later, which is not what anyone agreed to. Ending IS theirs -
              stopping early keeps the minutes they did not use. */}
          {isParentUnlocked && (
            <button
              onClick={() => (paused ? resumeSession(shown.id) : pauseSession(shown.id))}
              className="flex-1 rounded-2xl text-lg font-semibold active:opacity-70"
              style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
            >
              {paused ? '▶ Resume' : '⏸ Pause'}
            </button>
          )}
          <button
            onClick={() => { speak('Game time finished'); void endSession(shown.id); }}
            className="flex-1 rounded-2xl text-lg font-bold active:opacity-80"
            style={{ minHeight: 72, backgroundColor: color, color: textOn(color) }}
          >
            {little ? '✋ All done' : '■ End Session'}
          </button>
        </div>
      </div>
    );
  }

  // ── No session ────────────────────────────────────────────────────────────
  if (wallet.available <= 0) {
    return (
      <div className="rounded-3xl px-5 py-5 flex flex-col items-center gap-2" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
        <p className="text-base font-semibold tracking-wide uppercase" style={{ color: 'var(--th-text-secondary)' }}>
          Game Time
        </p>
        <p className="text-3xl font-bold tabular-nums" style={{ color: 'var(--th-text-muted)' }}>0 min</p>
        <p className="text-base text-center" style={{ color: 'var(--th-text-muted)' }}>
          {little ? 'Do jobs to get game time!' : 'Buy some with your points in Rewards.'}
        </p>
      </div>
    );
  }

  return (
    <div
      className="rounded-3xl px-5 py-5 flex flex-col items-center gap-3"
      style={{ backgroundColor: `${color}1a` }}
    >
      <p className="text-base font-semibold tracking-wide uppercase" style={{ color: 'var(--th-text-secondary)' }}>
        Game Time
      </p>
      <p className="font-bold tabular-nums leading-none" style={{ fontSize: little ? 56 : 44, color }}>
        {wallet.available} min
      </p>
      <button
        onClick={() => { speak('Game time'); void startSession(memberId); }}
        className="w-full rounded-2xl text-xl font-bold active:opacity-80"
        style={{ minHeight: 80, backgroundColor: color, color: textOn(color) }}
      >
        ▶ Start Game Time
      </button>
    </div>
  );
}
