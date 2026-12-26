/**
 * The game-time wallet - derived, never stored.
 *
 * A pure function rather than a store selector, deliberately. The wallet needs
 * records from two different Zustand stores, and a selector living in one of
 * them would not re-render when the OTHER changed - so a child's minutes would
 * sit visibly stale on screen the moment a grown-up approved their purchase.
 * Taking both as arguments makes that impossible, and makes the whole thing
 * testable without touching IndexedDB, exactly like weeklyEarnedPoints and
 * pointsOwed.
 *
 * The shape mirrors getLedger on purpose: earn, reserve, spend, floor at zero.
 * A family should not have to learn two different sets of arithmetic.
 */
import { isLive } from './session';
import type { GameSession, GameTimeEntry, GameTimeWallet } from './types';

/** The one session a child may have running. Oldest wins if data ever disagrees. */
export function liveSessionFor(memberId: string, sessions: GameSession[]): GameSession | undefined {
  return sessions
    .filter((s) => s.memberId === memberId && isLive(s))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0];
}

/** A child's minute balance. */
export function walletFor(
  memberId: string,
  entries: GameTimeEntry[],
  sessions: GameSession[]
): GameTimeWallet {
  let credited = 0;
  let consumed = 0;

  for (const e of entries) {
    if (e.memberId !== memberId) continue;
    if (e.minutes >= 0) credited += e.minutes;
    else consumed += -e.minutes;
  }

  // A running session reserves its WHOLE allotment, exactly as a pending
  // reward request reserves its points, and holds it until the session ends.
  //
  // Not "whatever it has left to play", which is the tempting version and is
  // wrong: ten minutes into a thirty-minute session those ten minutes have
  // been played but not yet billed - the single consumption entry is written
  // at the end - so a shrinking reservation would show them as ten minutes the
  // child could go and spend on a second session. Holding the full allotment
  // keeps `available` honest for the entire life of the session, and the
  // unused remainder comes back the moment it ends.
  const live = liveSessionFor(memberId, sessions);
  const reserved = live ? Math.max(0, Math.round(live.allottedMin)) : 0;

  return {
    credited,
    consumed,
    reserved,
    // Floored for the same reason LedgerSummary.available is: a correction or
    // a refund can legitimately drive the raw figure below zero, and a child
    // should see "0 minutes", never "-12 minutes".
    available: Math.max(0, credited - consumed - reserved),
    ...(live ? { reservedBySessionId: live.id } : {}),
  };
}

/**
 * Minutes a session may start with.
 *
 * Today: everything the child has. This is the single extension point for
 * every rule the family might want later - a daily maximum, allowed gaming
 * hours, school-night versus weekend limits, a per-device cap - each of which
 * becomes a smaller number returned from here, and nothing else in the feature
 * has to learn about it.
 */
export function sessionAllowance(wallet: GameTimeWallet): number {
  return wallet.available;
}
