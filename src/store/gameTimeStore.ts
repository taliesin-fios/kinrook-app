/**
 * Game Time state - the minute ledger and the sessions that spend it.
 *
 * Every rule lives in these actions, not in the screens that call them. There
 * is no server to enforce anything, so this module IS the enforcement point:
 * one write path, which re-reads what it is about to change and refuses moves
 * that do not add up. A screen that forgets to disable a button therefore
 * cannot overdraw a balance or start a second session, which is the part that
 * actually matters.
 *
 * Points deliberately do not live here. They belong to choreStore, and the
 * wallet is a pure function taking both stores' records - see wallet.ts for
 * why a cross-store selector would have gone stale.
 */
import { create } from 'zustand';
import {
  dbGetAll, dbPut, dbDelete, dbStartSession, dbLiveSessions,
  dbTransitionSession, dbTransitionSessionWithWallet,
} from '../db/indexedDB';
import { localDateStr, generateId } from '../lib/utils';
import {
  loadGameTimeEnabled, saveGameTimeEnabled, DEFAULT_GAME_TIME_ENABLED,
  GAME_TIME_REASON_MAX, GAME_TIME_ADJUST_MAX,
} from '../lib/gameTime/prefs';
import { walletFor, liveSessionFor, sessionAllowance } from '../lib/gameTime/wallet';
import { advance, reconcile, complete, pause, resume, consumedMin, isLive, isSpent } from '../lib/gameTime/session';
import { DEFAULT_PROVIDER_ID } from '../lib/gameTime/providers';
import type { GameSession, GameTimeEntry, GameTimeWallet } from '../lib/gameTime/types';

/**
 * Children with a session start already in flight.
 *
 * Added SYNCHRONOUSLY, before the first await, so a double tap cannot get two
 * calls past the guard. Module-level rather than store state because it is
 * bookkeeping for one turn of the event loop, not something any screen
 * renders. dbStartSession closes the same hole at the database level; this
 * closes it before the work is even started.
 */
const starting = new Set<string>();

/**
 * The consumption entry for a session is named after the session.
 *
 * That makes billing idempotent: a retry, or a reconcile tick landing at the
 * same moment as a grown-up pressing End, writes the same key and overwrites
 * rather than charging the child twice for one sitting.
 */
function consumptionEntryId(sessionId: string): string {
  return `gt-session-${sessionId}`;
}

interface GameTimeState {
  entries: GameTimeEntry[];
  sessions: GameSession[];
  gameTimeEnabled: boolean;
  loaded: boolean;
}

interface GameTimeActions {
  loadAll: () => Promise<void>;
  setGameTimeEnabled: (enabled: boolean) => Promise<void>;

  /** A child's minute balance, derived from entries and any live session. */
  getWallet: (memberId: string) => GameTimeWallet;
  /** The one session a child may have running, if any. */
  getLiveSession: (memberId: string) => GameSession | undefined;

  /**
   * Record minutes granted by an approved purchase.
   *
   * Called by choreStore AFTER it has written the redemption and the entry
   * together in one transaction - this only brings in-memory state into line.
   * It deliberately does not write to IndexedDB itself, because a second write
   * would be a second transaction and would reopen the very gap the atomic one
   * exists to close.
   */
  notePurchase: (entry: GameTimeEntry) => void;

  /**
   * A grown-up adds or corrects minutes by hand. `minutes` is signed.
   *
   * Returns null for an empty reason: an unexplained change to a child's
   * balance is the one thing this whole design exists to prevent.
   */
  adjustMinutes: (
    memberId: string,
    minutes: number,
    reason: string,
    parentId?: string
  ) => Promise<GameTimeEntry | null>;

  /**
   * Begin a session, reserving minutes from the wallet.
   * Returns null when the child has none, or already has one running.
   */
  startSession: (memberId: string, opts?: { minutes?: number }) => Promise<GameSession | null>;

  pauseSession: (sessionId: string) => Promise<void>;
  resumeSession: (sessionId: string) => Promise<void>;

  /**
   * Finish a session and bill the minutes actually played.
   *
   * Unused time is never billed, so ending early simply leaves it in the
   * wallet. There is no refund step because nothing was ever taken.
   */
  endSession: (sessionId: string, endedBy?: string) => Promise<void>;

  /** A grown-up lengthens a running session, topping the wallet up if needed. */
  extendSession: (sessionId: string, minutes: number, parentId?: string) => Promise<boolean>;

  /** Bring one known session up to date, settling it if its time is up. */
  settleSession: (session: GameSession, now?: number) => Promise<void>;

  /**
   * Bring every live session up to date with the wall clock, finishing any
   * that are over.
   *
   * This is what makes the countdown survive a reload, a sleeping display or
   * an overnight power cut: the persisted stamps are the truth, and this is
   * where they are read.
   */
  reconcileSessions: (now?: number) => Promise<void>;

  /** Drop a removed child's game-time records. */
  forgetMember: (memberId: string) => Promise<void>;
}

export const useGameTimeStore = create<GameTimeState & GameTimeActions>()((set, get) => ({
  entries: [],
  sessions: [],
  gameTimeEnabled: DEFAULT_GAME_TIME_ENABLED,
  loaded: false,

  loadAll: async () => {
    const [entries, sessions, gameTimeEnabled] = await Promise.all([
      dbGetAll('gameTimeEntries'),
      dbGetAll('gameSessions'),
      loadGameTimeEnabled(),
    ]);
    set({ entries, sessions, gameTimeEnabled, loaded: true });
    // Anything that ran out while the app was closed is settled here, before
    // any screen has had the chance to render a stale countdown.
    await get().reconcileSessions();
  },

  setGameTimeEnabled: async (enabled) => {
    await saveGameTimeEnabled(enabled);
    set({ gameTimeEnabled: enabled });
  },

  getWallet: (memberId) => walletFor(memberId, get().entries, get().sessions),

  getLiveSession: (memberId) => liveSessionFor(memberId, get().sessions),

  notePurchase: (entry) => {
    set((s) => ({
      entries: s.entries.some((e) => e.id === entry.id)
        ? s.entries.map((e) => (e.id === entry.id ? entry : e))
        : [...s.entries, entry],
    }));
  },

  adjustMinutes: async (memberId, minutes, reason, parentId) => {
    const clean = reason.trim().slice(0, GAME_TIME_REASON_MAX);
    if (!clean) return null;

    const rounded = Math.round(minutes);
    if (!rounded) return null;
    // Clamped in both directions, so a mistyped extra zero cannot hand over a
    // week of screen time or wipe out a month of saving.
    const capped = Math.sign(rounded) * Math.min(GAME_TIME_ADJUST_MAX, Math.abs(rounded));

    const now = new Date();
    const entry: GameTimeEntry = {
      id:       generateId('gt-adjust'),
      memberId,
      minutes:  capped,
      kind:     'adjustment',
      at:       now.toISOString(),
      day:      localDateStr(now),
      reason:   clean,
      parentId,
    };
    await dbPut('gameTimeEntries', entry);
    set((s) => ({ entries: [...s.entries, entry] }));
    return entry;
  },

  startSession: async (memberId, opts = {}) => {
    // Synchronous guard, before any await - see `starting` above. This stops a
    // double tap in THIS tab; dbStartSession stops everything else.
    if (starting.has(memberId)) return null;
    starting.add(memberId);
    try {
      await get().reconcileSessions();

      const attempt = async (): Promise<Awaited<ReturnType<typeof dbStartSession>>> => {
        const now = new Date();
        const draft: GameSession = {
          id:          generateId('gs'),
          memberId,
          startedAt:   now.toISOString(),
          day:         localDateStr(now),
          allottedMin: 0,   // decided below, against persisted records
          consumedSec: 0,
          tickedAt:    now.toISOString(),
          status:      'active',
          providerId:  DEFAULT_PROVIDER_ID,
        };
        // The wallet is computed from what is ON DISK, not from this tab's
        // snapshot of it.
        return dbStartSession(draft, ({ entries, sessions }) => {
          const allowed = sessionAllowance(walletFor(memberId, entries, sessions));
          const wanted = opts.minutes === undefined ? allowed : Math.round(opts.minutes);
          return Math.min(allowed, Math.max(0, wanted));
        });
      };

      let result = await attempt();

      // Blocked by a session this tab had never heard of - which used to be a
      // dead end. Its own reconcile found nothing to settle (it looks in
      // memory) while the start guard looks at disk, so the child was locked
      // out of their game time until someone reloaded the app. Settle the row
      // we have just been handed, then try once more.
      if (!result.session && result.blockedBy) {
        await get().settleSession(result.blockedBy);
        result = await attempt();
      }

      if (!result.session) return null;
      applySession(set, result.session);
      return result.session;
    } finally {
      starting.delete(memberId);
    }
  },

  pauseSession: async (sessionId) => {
    const now = Date.now();
    const outcome = await dbTransitionSession(sessionId, (current) =>
      current.status !== 'active' ? null : { session: pause(current, now) }
    );
    absorb(set, outcome);
  },

  resumeSession: async (sessionId) => {
    const now = Date.now();
    const outcome = await dbTransitionSession(sessionId, (current) =>
      current.status !== 'paused' ? null : { session: resume(current, now) }
    );
    absorb(set, outcome);
  },

  endSession: async (sessionId, endedBy) => {
    const now = Date.now();

    const outcome = await dbTransitionSession(sessionId, (current) => {
      // Someone else already resolved it - their numbers stand, and `absorb`
      // below adopts them rather than leaving this tab believing otherwise.
      if (current.status === 'completed') return null;
      const advanced = advance(current, now);
      // 'ended-early' only if there was actually time left. A child pressing
      // End on a session whose time ran out a minute ago - before any tick
      // fired - was being recorded as having stopped early.
      const finished = complete(
        advanced, now, isSpent(advanced) ? 'finished' : 'ended-early', endedBy
      );
      const minutes = consumedMin(finished);
      // Only what was actually played is billed. The remainder was reserved
      // but never taken, so it needs no refund - it stops being reserved.
      return {
        session: finished,
        entry:   minutes > 0 ? buildConsumption(finished, minutes, now, endedBy) : undefined,
      };
    });

    absorb(set, outcome);
  },

  extendSession: async (sessionId, minutes, parentId) => {
    const now = Date.now();
    const extra = Math.min(GAME_TIME_ADJUST_MAX, Math.max(1, Math.round(minutes) || 0));

    // The gift and the longer allotment commit together. They used to be two
    // separate writes computed from one stale capture, so two concurrent
    // extensions granted 15 minutes each but both wrote the same allotment.
    const outcome = await dbTransitionSessionWithWallet(sessionId, (current, { entries, sessions }) => {
      if (!isLive(current)) return null;

      // A grown-up adding five more minutes should not first have to go and
      // top the wallet up, so any shortfall is granted here - as its own
      // recorded entry, so history shows a gift rather than minutes appearing
      // from nowhere.
      const shortfall = extra - walletFor(current.memberId, entries, sessions).available;
      return {
        session: { ...advance(current, now), allottedMin: current.allottedMin + extra },
        entry:   shortfall > 0
          ? buildAdjustment(current.memberId, shortfall, 'Added to a game session', now, parentId)
          : undefined,
      };
    });

    absorb(set, outcome);
    return outcome.written;
  },

  /** Bring one known session up to date. Shared by the tick and startSession. */
  settleSession: async (session, now = Date.now()) => {
    const outcome = await dbTransitionSession(session.id, (current) => {
      const next = reconcile(current, now);
      // Unchanged, or already resolved by someone else.
      if (next === current) return null;

      if (next.status !== 'completed') {
        // Still running - bank the progress so a crash costs seconds rather
        // than the whole session.
        return { session: next };
      }
      const minutes = consumedMin(next);
      return {
        session: next,
        entry:   minutes > 0 ? buildConsumption(next, minutes, now) : undefined,
      };
    });
    absorb(set, outcome);
  },

  reconcileSessions: async (now = Date.now()) => {
    // The union of what DISK says is live and what this tab believes is live.
    //
    // Disk is the half that matters for settling: a tab that had never seen a
    // session could otherwise neither finish it nor start a new one, and no
    // amount of retrying would help.
    //
    // Memory is the half that matters for repair. A session this tab still
    // thinks is running may have been ended elsewhere, in which case disk no
    // longer lists it as live - so visiting only disk would leave the ghost
    // in place, still holding a reservation in the UI. Visiting it anyway
    // gets the authoritative row back and `absorb` adopts it.
    const fromDisk = await dbLiveSessions();
    const ids = new Set(fromDisk.map((s) => s.id));
    for (const s of get().sessions) if (isLive(s)) ids.add(s.id);

    for (const id of ids) {
      await get().settleSession({ id } as GameSession, now);
    }
  },

  forgetMember: async (memberId) => {
    const { entries, sessions } = get();
    await Promise.all([
      ...entries.filter((e) => e.memberId === memberId).map((e) => dbDelete('gameTimeEntries', e.id)),
      ...sessions.filter((s) => s.memberId === memberId).map((s) => dbDelete('gameSessions', s.id)),
    ]);
    set({
      entries:  entries.filter((e) => e.memberId !== memberId),
      sessions: sessions.filter((s) => s.memberId !== memberId),
    });
  },
}));

/**
 * Adopt whatever the database now holds, whether or not this call wrote it.
 *
 * The distinction matters more than it looks. A transition that loses a race
 * is told "nothing written" - but it is also told what the winner wrote, and
 * it has to take that, or it carries on showing a session that ended minutes
 * ago and a balance to match. Because every later attempt would lose the same
 * race and learn the same nothing, the wrong view was permanent.
 */
function absorb(
  set: (fn: (s: GameTimeState) => Partial<GameTimeState>) => void,
  outcome: { session: GameSession | null; entry?: GameTimeEntry }
): void {
  if (!outcome.session) return;
  applySession(set, outcome.session, outcome.entry);
}

/** Fold a session, and any entry that came with it, into memory. */
function applySession(
  set: (fn: (s: GameTimeState) => Partial<GameTimeState>) => void,
  session: GameSession,
  entry?: GameTimeEntry
): void {
  set((s) => ({
    sessions: s.sessions.some((x) => x.id === session.id)
      ? s.sessions.map((x) => (x.id === session.id ? session : x))
      : [...s.sessions, session],
    entries: entry
      ? [...s.entries.filter((e) => e.id !== entry.id), entry]
      : s.entries,
  }));
}

/** A grown-up's minute gift or correction, as written inside a transaction. */
function buildAdjustment(
  memberId: string,
  minutes: number,
  reason: string,
  now: number,
  parentId?: string
): GameTimeEntry {
  const at = new Date(now);
  return {
    id:       generateId('gt-adjust'),
    memberId,
    minutes,
    kind:     'adjustment',
    at:       at.toISOString(),
    day:      localDateStr(at),
    reason,
    parentId,
  };
}

/** The single debit a finished session writes. */
function buildConsumption(
  session: GameSession,
  minutes: number,
  now: number,
  parentId?: string
): GameTimeEntry {
  const at = new Date(now);
  return {
    id:        consumptionEntryId(session.id),
    memberId:  session.memberId,
    minutes:   -minutes,
    kind:      'consumption',
    at:        session.endedAt ?? at.toISOString(),
    // The day play STARTED, not the day it was settled. A Saturday-night
    // session first reconciled on Sunday morning is Saturday's game time, and
    // counting it against Sunday would quietly eat into the next day's
    // allowance - which is the figure a parent actually looks at.
    day:       session.day,
    sessionId: session.id,
    ...(parentId ? { parentId } : {}),
  };
}
