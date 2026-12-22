/**
 * Game Time domain types.
 *
 * Two balances, never mixed: a child's POINTS are earned from chores and spent
 * on rewards; their MINUTES are bought with points and spent by playing. The
 * chain is chores -> points -> reward purchase -> game-time credit -> usage,
 * and each arrow is charged exactly once.
 *
 * Both balances are DERIVED, never stored. Points come from getLedger over
 * chore instances and redemptions; minutes come from walletFor over the
 * records below. Nothing anywhere holds a mutable total that could drift out
 * of agreement with the events that produced it.
 */
import type { GameTimeProviderId } from './providers';

// ─── Minute ledger ────────────────────────────────────────────────────────────

/**
 * Why a child's minutes moved.
 *
 * - purchase    a reward redemption was approved and granted minutes
 * - adjustment  a grown-up added or corrected minutes by hand
 * - consumption a finished session billing the time actually played
 * - expiry      minutes timed out under a future expiry rule (see prefs)
 */
export type GameTimeEntryKind = 'purchase' | 'adjustment' | 'consumption' | 'expiry';

/**
 * One movement of a child's game-time balance.
 *
 * Append-only. Nothing edits an entry after it is written - a correction is
 * another entry, so the history always reads as a story rather than a number
 * that changed behind your back.
 */
export interface GameTimeEntry {
  id: string;
  memberId: string;
  /** Signed: positive credits minutes, negative spends them. */
  minutes: number;
  kind: GameTimeEntryKind;
  /** ISO 8601 instant. */
  at: string;
  /**
   * Local calendar day (YYYY-MM-DD), stored alongside `at`.
   *
   * Not redundant: `at` is a UTC instant, and deriving a day from it rolls
   * over at UTC midnight - so "minutes used today" would disagree with
   * "chores done today" for part of every evening. Chore instances carry the
   * same pair for the same reason (see ChoreInstance.dueDate).
   */
  day: string;
  /** The grown-up's own words, or the reward's title. Shown in history. */
  reason?: string;
  /** The redemption that bought these minutes. */
  redemptionId?: string;
  /** The session that used them. */
  sessionId?: string;
  /** Which grown-up did it, when a grown-up did. */
  parentId?: string;
  /** Reserved for per-device rules. Unused today - see providers.ts. */
  deviceId?: string;
}

// ─── Sessions ─────────────────────────────────────────────────────────────────

export type GameSessionStatus = 'active' | 'paused' | 'completed';

/** How a session came to an end - drives the wording shown in history. */
export type GameSessionEnding = 'finished' | 'ended-early' | 'abandoned';

/**
 * One stretch of game time.
 *
 * Elapsed time is NEVER read from a JavaScript timer. It is accumulated into
 * `consumedSec` from persisted wall-clock stamps, so a refresh, a crash, a
 * closed lid or a restarted wall display all recover the right number. The
 * on-screen countdown is a rendering of this, not the source of it.
 */
export interface GameSession {
  id: string;
  memberId: string;
  startedAt: string;      // ISO 8601
  /** Local calendar day it started on - see GameTimeEntry.day. */
  day: string;
  /**
   * The ceiling this session may consume, reserved from the wallet the moment
   * it starts. A session can never bill more than this, which is what bounds
   * the damage when the app is away for days (see advance()).
   */
  allottedMin: number;
  /**
   * Seconds actually consumed. A MONOTONE accumulator: it only ever grows, and
   * only while the session is active.
   */
  consumedSec: number;
  /** Wall-clock stamp that `consumedSec` has been accumulated up to. */
  tickedAt: string;
  status: GameSessionStatus;
  pausedAt?: string;
  endedAt?: string;
  /** FamilyMember id of the grown-up who ended it; absent when the child did. */
  endedBy?: string;
  endedReason?: GameSessionEnding;
  providerId: GameTimeProviderId;
  /** Reserved for per-device rules. Unused today. */
  deviceId?: string;
}

// ─── Derived views ────────────────────────────────────────────────────────────

/**
 * A child's minute balance, shaped deliberately like LedgerSummary.
 *
 * `credited - consumed` can in principle go negative (a grown-up can correct
 * minutes downwards past what is left, and a refund claws back a purchase), so
 * `available` is floored at 0 exactly as the point ledger floors its own.
 */
export interface GameTimeWallet {
  /** Every minute ever granted - purchases plus positive adjustments. */
  credited: number;
  /** Every minute ever spent - finished sessions plus negative adjustments. */
  consumed: number;
  /** Minutes held by a live session, unavailable to spend on another one. */
  reserved: number;
  /** credited - consumed - reserved, floored at 0. Spendable right now. */
  available: number;
  /**
   * The session holding `reserved`, when one is.
   *
   * Reported rather than silently folded into the number, so the UI can say
   * "30 min is in a session that's still running" instead of showing a balance
   * that appears to have dropped for no reason. LedgerSummary reports
   * unfundedPendingIds for the same reason.
   */
  reservedBySessionId?: string;
}
