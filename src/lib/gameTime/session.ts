/**
 * Session timing - pure functions over persisted timestamps.
 *
 * Nothing here reads a clock of its own; every function takes `now`. That is
 * what lets the tests drive a whole session, a power cut and a tampered clock
 * without fake timers, the same way carryOver and leaderboard take their date
 * strings as arguments.
 *
 * The invariant everything rests on:
 *
 *   `tickedAt` is the wall-clock moment `consumedSec` has been accumulated up
 *   to, and it is only meaningful while the session is ACTIVE.
 *
 * So every transition OUT of active must bank first, and every transition INTO
 * active must reset `tickedAt` first. Get that wrong in either direction and a
 * pause taken overnight bills eight hours of sleep as game time.
 */
import type { GameSession, GameSessionEnding } from './types';

/** How often the app advances a running session. Display only ticks faster. */
export const TICK_MS = 15_000;

/**
 * A paused session this old is finished, not paused.
 *
 * Pause is inert by design - it accumulates nothing - so without this a child
 * who pauses and wanders off holds their whole allotment reserved forever,
 * with no affordance anywhere to get it back. A day is long enough that no
 * real pause is ever cut short.
 */
export const PAUSE_ABANDON_MS = 24 * 60 * 60 * 1000;

/** Total seconds this session may ever bill. */
export function capSec(session: GameSession): number {
  return Math.max(0, Math.round(session.allottedMin * 60));
}

/** Seconds left to play. Never negative. */
export function remainingSec(session: GameSession): number {
  return Math.max(0, capSec(session) - session.consumedSec);
}

export function remainingMin(session: GameSession): number {
  return Math.ceil(remainingSec(session) / 60);
}

/**
 * Whole minutes actually played - what a finished session bills.
 *
 * Rounded to the NEAREST minute, not up. Rounding up bills a whole extra
 * minute for any fraction of a second, so a child who plays exactly ten
 * minutes is charged eleven - `consumedSec` is accumulated as a float from
 * wall-clock deltas, so it is essentially never a whole number of minutes.
 * Rounding to nearest also makes the figure stable: the same ten minutes of
 * play bills the same ten minutes however many times the clock ticked.
 *
 * The cost is that a session ended within thirty seconds bills nothing. That
 * is the right trade in a system where nobody is stopping the console anyway -
 * and the allotment ceiling still caps everything a session can take.
 */
export function consumedMin(session: GameSession): number {
  return Math.round(session.consumedSec / 60);
}

export function isLive(session: GameSession): boolean {
  return session.status === 'active' || session.status === 'paused';
}

/**
 * Accumulate elapsed time into a session. The single place `consumedSec` grows.
 *
 * Returns a NEW session; never mutates. Safe to call on anything, at any time,
 * as often as you like - which matters, because it is called on every load,
 * every tick and at the start of every action.
 *
 * Three deliberate details:
 *
 * - `Math.max(0, delta)` means a device clock rolled BACKWARDS accumulates
 *   nothing. It cannot refund time already billed.
 * - `tickedAt` moves to `max(tickedAt, now)`, never simply to `now`. Setting
 *   it unconditionally would drag the high-water mark backwards along with a
 *   tampered clock, so restoring the clock afterwards would then bill the
 *   whole gap at once.
 * - The delta is NOT capped per tick. A kiosk display that sleeps, or a
 *   browser that throttles a hidden tab, is the NORMAL case while a child is
 *   off playing on a console - capping the catch-up would under-bill exactly
 *   the situation this feature exists to measure. `capSec` is the real bound:
 *   a session can never bill more than the allotment it reserved up front, so
 *   even an app that is away for a week costs the child only what they
 *   already set aside.
 */
export function advance(session: GameSession, now: number): GameSession {
  const ticked = Date.parse(session.tickedAt);
  const safeTicked = Number.isNaN(ticked) ? now : ticked;
  const nextTickedAt = new Date(Math.max(safeTicked, now)).toISOString();

  if (session.status !== 'active') {
    // Paused and completed rows accumulate nothing, but still carry the stamp
    // forward so that resuming after a long gap has nothing stale to bill.
    return session.tickedAt === nextTickedAt ? session : { ...session, tickedAt: nextTickedAt };
  }

  const deltaSec = Math.max(0, (now - safeTicked) / 1000);
  const consumedSec = Math.min(capSec(session), session.consumedSec + deltaSec);

  return { ...session, consumedSec, tickedAt: nextTickedAt };
}

/** Has this session used everything it reserved? */
export function isSpent(session: GameSession): boolean {
  return session.consumedSec >= capSec(session);
}

/** Mark a session finished. Idempotent - a completed session is returned as-is. */
export function complete(
  session: GameSession,
  now: number,
  reason: GameSessionEnding,
  endedBy?: string
): GameSession {
  if (session.status === 'completed') return session;
  return {
    ...session,
    status:      'completed',
    endedAt:     new Date(now).toISOString(),
    endedReason: reason,
    ...(endedBy ? { endedBy } : {}),
  };
}

/**
 * Bring a session up to date with the wall clock, resolving it if it is over.
 *
 * This is the whole of the "what happened while we weren't looking" story, and
 * it is called on boot, on every tick, and when the tab becomes visible again.
 *
 * A session found spent is completed as `finished` - which is exactly what
 * would have happened had the app stayed awake and watching, so the child is
 * charged neither more nor less than if the screen had never slept.
 */
export function reconcile(session: GameSession, now: number): GameSession {
  if (session.status === 'completed') return session;

  if (session.status === 'paused') {
    const pausedAt = Date.parse(session.pausedAt ?? session.tickedAt);
    if (!Number.isNaN(pausedAt) && now - pausedAt > PAUSE_ABANDON_MS) {
      return complete(advance(session, now), now, 'abandoned');
    }
    return advance(session, now);
  }

  const advanced = advance(session, now);
  return isSpent(advanced) ? complete(advanced, now, 'finished') : advanced;
}

/** Bank time, then pause. Banking FIRST is what makes the pause honest. */
export function pause(session: GameSession, now: number): GameSession {
  if (session.status !== 'active') return session;
  const banked = advance(session, now);
  return { ...banked, status: 'paused', pausedAt: new Date(now).toISOString() };
}

/**
 * Resume from a pause.
 *
 * `tickedAt` is reset BEFORE the status flips back to active, so however long
 * the session sat paused - a minute, or a night with the tablet switched off -
 * none of it is billable.
 *
 * It moves to `max(tickedAt, now)` rather than plainly to `now`, for the same
 * reason advance() does. Resuming under a clock that has been wound BACKWARDS
 * would otherwise drag the high-water mark back with it, and the next advance
 * would then bill the whole apparent gap once the clock was restored - turning
 * a pause and an immediate resume into a way of emptying an allotment. This
 * comment used to claim the behaviour it now actually has.
 */
export function resume(session: GameSession, now: number): GameSession {
  if (session.status !== 'paused') return session;
  const ticked = Date.parse(session.tickedAt);
  const safeTicked = Number.isNaN(ticked) ? now : ticked;
  return {
    ...session,
    status:   'active',
    tickedAt: new Date(Math.max(safeTicked, now)).toISOString(),
    pausedAt: undefined,
  };
}

/** mm:ss for the countdown. Hours are impossible - the allotment is in minutes. */
export function formatRemaining(session: GameSession): string {
  const total = Math.ceil(remainingSec(session));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
