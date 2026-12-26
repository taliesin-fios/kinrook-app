import { create } from 'zustand';
import { savePhotoForInstance, removePhotoForInstance } from '../lib/photo';
import {
  dbGet, dbGetAll, dbPut, dbDelete, dbPutMany, dbPutRoutineWithChores, dbTransitionInstance, dbReconcileInstances, dbCreateInstance, dbPurgeMember, dbUnassignMember, dbApplyGeneration, dbDeleteChoreAndInstances, configGet, configSet,
  dbCreateRedemption, dbTransitionRedemption, dbTransitionRedemptionRow,
} from '../db/indexedDB';
import { localDateStr, parseBydays } from '../lib/utils';
import {
  loadCarryOverDays, saveCarryOverDays, loadKidCanSkip, saveKidCanSkip, unfinishedStatus,
  DEFAULT_CARRY_OVER_DAYS, DEFAULT_KID_CAN_SKIP,
} from '../lib/carryOver';
import {
  loadPenaltiesEnabled, savePenaltiesEnabled,
  DEFAULT_PENALTIES_ENABLED, PENALTY_CHORE_ID, PENALTY_REASON_MAX,
} from '../lib/penaltyPrefs';
import {
  loadExtrasEnabled, saveExtrasEnabled,
  loadFreeformExtrasEnabled, saveFreeformExtrasEnabled,
  DEFAULT_EXTRAS_ENABLED, DEFAULT_FREEFORM_EXTRAS_ENABLED,
  FREEFORM_CHORE_ID, EXTRA_TITLE_MAX,
} from '../lib/extrasPrefs';
import { computeLedger, resolveInstanceValue, pendingPointsFor, streakFor } from '../lib/ledger';
import { walletFor } from '../lib/gameTime/wallet';
import { BONUS_CHORE_ID, BONUS_REASON_MAX } from '../lib/systemChores';
import { removeMemberPayouts } from '../lib/allowance';
import {
  loadCountMissedDays, saveCountMissedDays, DEFAULT_COUNT_MISSED_DAYS,
  LAST_GENERATED_KEY, MISSED_DAYS_MAX,
} from '../lib/missedDaysPrefs';
import { useEggStore } from './eggStore';
import { useGameTimeStore } from './gameTimeStore';
import { useCalendarStore } from './calendarStore';
import { rewardKindOf, minutesFor, purchaseEntryId, refundEntryId } from '../lib/gameTime/purchase';
import type { GameTimeEntry } from '../lib/gameTime/types';
import {
  DEFAULT_REQUIRE_APPROVAL,
  loadRequireApprovalDefault,
  saveRequireApprovalDefault,
} from '../lib/approvalPrefs';
import type { ChoreState, Chore, ChoreInstance, Reward, RewardRedemption, LedgerSummary, Routine } from '../types';

interface ChoreActions {
  loadAll: () => Promise<void>;

  // Chores
  addChore: (chore: Chore) => Promise<void>;
  updateChore: (chore: Chore) => Promise<void>;
  /**
   * Take a chore out of use. Points and history derive from its instances,
   * so a chore a child has done work on is RETIRED - switched off, hidden
   * from the list, kept - rather than deleted (deep audit H2). One with no
   * finished work at all is simply removed, since there is nothing to keep.
   */
  retireChore: (id: string) => Promise<void>;
  /** Bring a retired chore back into use from today. */
  restoreChore: (id: string) => Promise<void>;

  /**
   * Cascade-delete all data for a removed family member:
   * their chore instances, reward redemptions, and membership in chore assignee lists.
   */
  purgeMember: (memberId: string) => Promise<void>;

  /**
   * Take a member off every chore and reward while keeping their history -
   * for a child who becomes a grown-up (audit H24). Their unfinished chores
   * go; everything they finished, earned or spent stays.
   */
  unassignMember: (memberId: string) => Promise<void>;

  // Instances
  addInstance: (instance: ChoreInstance) => Promise<void>;
  updateInstance: (instance: ChoreInstance) => Promise<void>;
  /**
   * Approve a completed chore, optionally awarding a different number of
   * points than the chore is worth - "you did half of it", or valuing a
   * free-form extra the child described.
   *
   * `points` is clamped to a whole number in 0..999 and can never go negative:
   * this is not the penalty mechanism, and a negative pointValue here would
   * flow unguarded into the weekly leaderboard totals.
   */
  approveInstance: (
    instId: string,
    opts?: { points?: number; note?: string; approvedBy?: string }
  ) => Promise<void>;

  // Rewards
  addReward: (reward: Reward) => Promise<void>;
  updateReward: (reward: Reward) => Promise<void>;
  /**
   * Delete a reward. Any request still waiting on it is turned down first:
   * left pending, it kept the child's points reserved forever, sat hidden from
   * the approval queue, and kept the dashboard banner nagging (deep audit H16).
   */
  removeReward: (id: string, parentId?: string) => Promise<void>;
  /**
   * Turn down pending requests whose reward no longer exists - the requests a
   * reward deletion stranded before removeReward did this itself. Run at boot.
   */
  releaseOrphanedRequests: () => Promise<number>;

  /**
   * A child asks for a reward.
   *
   * Enforced here rather than in the screen: the balance is re-read at the
   * moment of writing, a second request for the same reward is refused, and a
   * double tap cannot get two requests past the check. Returns the request, or
   * null when it was not allowed.
   */
  requestReward: (rewardId: string, memberId: string) => Promise<RewardRedemption | null>;

  /**
   * A grown-up approves a request: the points are spent now, and for a
   * game-time reward the minutes are granted in the SAME transaction.
   *
   * 'unfunded' means the child cannot cover it - approving would overdraw the
   * balance, which is exactly what the reservation model exists to stop.
   */
  approveRedemption: (
    id: string,
    parentId?: string
  ) => Promise<'ok' | 'unfunded' | 'gone'>;

  rejectRedemption: (id: string, parentId?: string) => Promise<void>;

  /**
   * A grown-up reverses a reward they already approved. The points come back.
   *
   * Refused with 'minutes-spent' when a game-time purchase can no longer be
   * safely undone - if the child has already played those minutes, taking the
   * minutes back AND returning the points would hand them the time for free.
   */
  refundRedemption: (
    id: string,
    parentId?: string
  ) => Promise<'ok' | 'minutes-spent' | 'gone'>;

  /**
   * Full point ledger for a member - earned, spent, reserved-by-pending, and
   * what's actually spendable right now. See LedgerSummary in types for why
   * pending requests reserve points up front.
   */
  getLedger: (memberId: string) => LedgerSummary;

  /**
   * Spendable balance for a member - shorthand for `getLedger().available`.
   * Net of BOTH approved redemptions and points held by pending requests, so
   * a child can't queue up more rewards than they can afford.
   */
  getTotalPoints: (memberId: string) => number;

  /**
   * Points from completed approval-required chores still waiting on a parent.
   * Shown to the child as "⏳ +N waiting" so the balance never looks like it
   * silently dropped when a chore is dismissed.
   */
  getPendingPoints: (memberId: string) => number;

  /**
   * Compute the current chore-completion streak for a member.
   * A streak is the number of consecutive days (ending today or yesterday) on
   * which the member had at least one non-dismissed chore instance and completed
   * all of them.  Days with no chores do not break the streak.
   */
  getStreak: (memberId: string) => number;

  /**
   * Set the family-wide "every chore needs approval" default.
   *
   * Persists the flag, then backfills `approvalRequired` on instances the kids
   * have NOT finished yet (pending/overdue). Completed and dismissed instances
   * are deliberately left alone: rewriting them would retroactively un-award
   * points the child already earned and saw, which is exactly the surprise this
   * design exists to avoid. Turning the switch back off restores each pending
   * instance to its own chore's requiresApproval value.
   */
  setRequireApprovalDefault: (enabled: boolean) => Promise<void>;
  setCarryOverDays: (days: number) => Promise<void>;
  setKidCanSkip: (enabled: boolean) => Promise<void>;
  setExtrasEnabled: (enabled: boolean) => Promise<void>;
  setFreeformExtrasEnabled: (enabled: boolean) => Promise<void>;
  setPenaltiesEnabled: (enabled: boolean) => Promise<void>;
  setCountMissedDays: (enabled: boolean) => Promise<void>;
  /**
   * A grown-up returns finished work to be done again, optionally with a note
   * the child sees on the chore. Only a done, not-yet-approved chore can be
   * sent back; it goes back to To Do (or overdue, for an earlier day).
   */
  sendBackInstance: (instId: string, opts?: { note?: string; parentId?: string }) => Promise<void>;
  /**
   * A grown-up turns down a finished chore: dismissed, with their note. Only
   * while the stored row is done and unapproved, like approve and send back;
   * returns the saved row, or null if it was settled meanwhile.
   */
  rejectInstance: (instId: string, opts?: { note?: string }) => Promise<ChoreInstance | null>;
  /**
   * A child's Undo, decided from the stored row. 'done' takes back a
   * completion nobody has approved yet; 'skip' un-skips a chore that is
   * still skipped. Resolves with the updated instance, or null when there
   * was nothing it may undo.
   */
  undoInstance: (instId: string, kind: 'done' | 'skip') => Promise<ChoreInstance | null>;
  /**
   * A child's tap: mark the chore done only if the stored row is still to do
   * (pending or overdue). Returns the saved row, or null if it was already
   * settled - done, or dismissed by a grown-up - perhaps in another tab.
   */
  completeInstance: (instId: string, completedAt: string) => Promise<ChoreInstance | null>;
  /** A child's skip, under the same rule as completeInstance. */
  skipInstance: (instId: string) => Promise<ChoreInstance | null>;
  /** Set a child's note on their finished chore, touching no other field of the stored row. */
  setCompletionNote: (instId: string, note: string) => Promise<void>;
  /** Mark a finished chore as having a photo, touching no other field of the stored row. */
  setCompletionPhoto: (instId: string, takenAt: string) => Promise<boolean>;
  addRoutine: (routine: Routine) => Promise<void>;
  updateRoutine: (routine: Routine) => Promise<void>;
  /**
   * Delete a routine WITHOUT deleting its chores - they simply become
   * ungrouped. Cascading would mean a grown-up tidying up their groups
   * silently destroyed the chores inside them, which is never what "remove
   * this grouping" should mean.
   */
  removeRoutine: (id: string) => Promise<void>;
  /**
   * Create a routine together with its step chores (starter packs). The
   * routine is written first, then all chores in one transaction, then
   * instances are generated once so today's steps reach the child at once.
   */
  addRoutineWithChores: (routine: Routine, chores: Chore[]) => Promise<void>;
  /**
   * Deduct points from a child, with a reason they will see.
   *
   * `points` is given as a positive number and stored negated. Recorded
   * already-approved, since a grown-up applying it IS the approval.
   *
   * Capped at the child's spendable balance, so it can never create a debt.
   * Returns null when there is no reason, or nothing left to take - compare
   * the result's pointValue with what was asked to see if it was capped.
   */
  applyPenalty: (
    memberId: string,
    points: number,
    reason: string,
    parentId?: string
  ) => Promise<ChoreInstance | null>;
  /**
   * Award points a child did not earn from a listed chore - the mirror of
   * applyPenalty, and the only way a balance can move UP without work.
   *
   * Unlike deductions this has no enable flag. A grown-up handing out extra
   * points is the carrot the whole app is built on; it is docking them that
   * families need to opt into.
   */
  grantBonusPoints: (
    memberId: string,
    points: number,
    reason: string,
    parentId?: string
  ) => Promise<ChoreInstance | null>;
  /**
   * A child takes on an offered bonus job, creating the instance on the spot.
   * Returns null when the job is not claimable - gone, retired, not offered to
   * this child, or already taken as many times today as it allows.
   */
  claimBonusChore: (choreId: string, memberId: string) => Promise<ChoreInstance | null>;
  /**
   * A child records something they did that nobody listed. Lands in the parent
   * approval queue worth nothing until a grown-up puts a number on it.
   */
  submitFreeformExtra: (
    memberId: string,
    title: string,
    opts?: { note?: string; photoDataUrl?: string }
  ) => Promise<ChoreInstance | null>;

  /**
   * Auto-generate chore instances for today (daily) and this week (weekly).
   * Also marks past-due pending instances as 'overdue'.
   * Idempotent - safe to call on every boot.
   */
  generateInstances: (referenceDate?: Date) => Promise<void>;
}


/**
 * Resolve the set of weekdays a weekly/custom chore runs on, in priority
 * order: explicit multi-day `weekDays` -> single `weekDay` -> BYDAY(s) parsed
 * from an imported rrule -> Monday as the final fallback. Always returns at
 * least one day, deduplicated and sorted ascending (0=Sun...6=Sat) so a
 * chore's rotation index within the week is stable regardless of the order
 * days were selected in.
 */
function resolveWeekDays(chore: Chore): (0 | 1 | 2 | 3 | 4 | 5 | 6)[] {
  const fromRrule = parseBydays(chore.rrule);
  const raw =
    chore.weekDays && chore.weekDays.length > 0 ? chore.weekDays :
    chore.weekDay !== undefined ? [chore.weekDay] :
    fromRrule.length > 0 ? fromRrule :
    [1 as const];
  return [...new Set(raw)].sort((a, b) => a - b);
}

/**
 * Return the ISO date string for the occurrence of `targetDay` (0=Sun…6=Sat)
 * in the calendar week that contains `d` (week starts Sunday).
 */
function weekDayDate(d: Date, targetDay: number): string {
  const copy = new Date(d);
  copy.setDate(d.getDate() - d.getDay() + targetDay); // back to Sunday, then forward
  return localDateStr(copy);
}

/**
 * Integer day number for a `YYYY-MM-DD` string - consecutive calendar days map
 * to consecutive integers.  Used to drive deterministic round-robin rotation so
 * the same date always resolves to the same on-duty child.
 *
 * Uses Date.UTC so the division is DST-safe: local midnight is ambiguous on
 * spring-forward / fall-back days, but UTC midnight is always exactly 86 400 s
 * apart.
 */
function dayIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Shift a YYYY-MM-DD string by whole days (UTC arithmetic, so DST-proof). */
function shiftDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const out = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${out.getUTCFullYear()}-${pad(out.getUTCMonth() + 1)}-${pad(out.getUTCDate())}`;
}

/**
 * Rows for one day nobody saw (deep audit H13): every active, scheduled chore
 * that would have run that day and has no row for it. Same ids as normal
 * generation, so a day that did run is never duplicated.
 */
function missedRowsFor(
  chores: Chore[],
  instances: ChoreInstance[],
  day: string,
  requireApprovalDefault: boolean,
): ChoreInstance[] {
  const [y, m, d] = day.split('-').map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  const out: ChoreInstance[] = [];
  for (const chore of chores) {
    if (!chore.active || chore.bonus || chore.freeform) continue;
    if (chore.scheduledFrom && day < chore.scheduledFrom) continue;
    let owners: string[];
    if (chore.frequency === 'daily') {
      owners = assigneesForOccurrence(chore, day);
    } else if (chore.frequency === 'weekly' || chore.frequency === 'custom') {
      const days = resolveWeekDays(chore);
      const dayIdx = days.indexOf(weekday as (typeof days)[number]);
      if (dayIdx === -1) continue;
      owners = assigneesForOccurrence(chore, day, dayIdx, days.length);
    } else {
      continue; // one-off chores are generated once, whenever they are due
    }
    for (const assigneeId of owners) {
      const exists = chore.rotate
        ? instances.some((i) => i.choreId === chore.id && i.dueDate === day)
        : instances.some((i) => i.choreId === chore.id && i.assigneeId === assigneeId && i.dueDate === day);
      if (exists) continue;
      out.push({
        id:               `ci-${chore.id}-${assigneeId}-${day}`,
        choreId:          chore.id,
        dueDate:          day,
        assigneeId,
        status:           'overdue',
        missed:           true,
        pointValue:       chore.points,
        approvalRequired: chore.requiresApproval || requireApprovalDefault,
        choreTitle:       chore.title,
      });
    }
  }
  return out;
}

/** True when an edit changes who gets a chore, or when. */
function scheduleChanged(prev: Chore, next: Chore): boolean {
  const days = (c: Chore) => JSON.stringify(resolveWeekDays(c));
  return prev.frequency !== next.frequency || prev.active !== next.active ||
    !!prev.rotate !== !!next.rotate || !!prev.bonus !== !!next.bonus ||
    prev.dueDate !== next.dueDate || days(prev) !== days(next) ||
    JSON.stringify(prev.assigneeIds) !== JSON.stringify(next.assigneeIds);
}

/**
 * How an edited chore's unfinished, generated instances must change (H3).
 *
 * Only 'ci-' rows that are pending or overdue are considered. A row stays
 * (with its point value, approval rule and title re-snapshotted from the
 * edit) when the chore is still active and still gives that child that day;
 * otherwise it goes. Past overdue rows are not re-valued - they record what
 * the chore was when it was missed - and stay unless the chore was turned
 * off or the child no longer has it. Pure, so it is easy to test.
 */
function planReconcile(
  chore: Chore,
  instances: ChoreInstance[],
  todayStr: string,
  requireApprovalDefault: boolean,
): { puts: ChoreInstance[]; deleteIds: string[] } {
  const puts: ChoreInstance[] = [];
  const deleteIds: string[] = [];
  const days = resolveWeekDays(chore);

  const owns = (inst: ChoreInstance): boolean => {
    if (!chore.active || chore.bonus) return false;
    if (chore.frequency === 'daily') return assigneesForOccurrence(chore, inst.dueDate).includes(inst.assigneeId);
    if (chore.frequency === 'once') return chore.assigneeIds.includes(inst.assigneeId);
    const [y, m, d] = inst.dueDate.split('-').map(Number);
    const dayIdx = days.indexOf(new Date(y, m - 1, d).getDay() as (typeof days)[number]);
    if (dayIdx === -1) return false;
    return assigneesForOccurrence(chore, inst.dueDate, dayIdx, days.length).includes(inst.assigneeId);
  };

  for (const inst of instances) {
    if (inst.choreId !== chore.id || !inst.id.startsWith('ci-')) continue;
    if (inst.status !== 'pending' && inst.status !== 'overdue') continue;
    if (!owns(inst)) {
      // A past day the child simply missed stays on record unless the chore
      // is off or no longer theirs; only today-and-later rows are rescheduled.
      const stillTheirs = chore.active && !chore.bonus && chore.assigneeIds.includes(inst.assigneeId);
      if (inst.dueDate < todayStr && stillTheirs) continue;
      deleteIds.push(inst.id);
      continue;
    }
    if (inst.dueDate < todayStr) continue;
    const approvalRequired = chore.requiresApproval || requireApprovalDefault;
    if (inst.pointValue !== chore.points || inst.approvalRequired !== approvalRequired || inst.choreTitle !== chore.title) {
      puts.push({ ...inst, pointValue: chore.points, approvalRequired, choreTitle: chore.title });
    }
  }
  return { puts, deleteIds };
}

/** Short random tail, so two claims of the same job on the same day differ. */
function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

/**
 * Reward requests already in flight, keyed child:reward.
 *
 * Added synchronously before the first await in requestReward - see the
 * comment there for why a deterministic id cannot close this particular hole.
 */
const requesting = new Set<string>();

/**
 * Extra-job claims and free-form extras in flight, keyed by child and job (or
 * text). The same synchronous guard as `requesting`: both actions check
 * memory, then await a write, so a double tap ran both checks before either
 * write landed - two claims of a once-a-day job, two identical items in the
 * parent's queue (deep audit H6).
 */
const extrasInFlight = new Set<string>();

/**
 * The hidden chore that free-form extras, deductions and bonuses hang off.
 *
 * A free-form submission needs a real Chore row to point at, because
 * resolveInstanceValue does `chores.find(...)` and returns null without one -
 * and a null there does not merely look untidy. describeInstance would then
 * report the entry as worth 0 and needing no approval, which files it under
 * "done" rather than "waiting", and the parent approval queue selects exactly
 * on that. The child's request would vanish with no error anywhere.
 *
 * The alternative was teaching seven separate `chores.find -> return null`
 * render guards to fall back, plus every guard added later. One row fixes all
 * of them and round-trips through backup for free.
 *
 * `active: false` keeps it out of instance generation; `freeform: true` keeps
 * it out of the admin chore list, so it has no edit or delete button.
 */
function systemChore(id: string, title: string, icon: string): Chore {
  return {
    id,
    title,
    assigneeIds:      [],
    frequency:        'once',
    points:           0,
    requiresApproval: true,
    active:           false,
    bonus:            true,
    freeform:         true,
    icon,
    createdBy:        'system',
    updatedAt:        new Date().toISOString(),
  };
}

/** Store and load a system chore if this tab does not have it yet. */
async function ensureSystemChore(
  get: () => ChoreState & ChoreActions,
  id: string,
  title: string,
  icon: string
): Promise<void> {
  if (get().chores.some((c) => c.id === id)) return;
  await get().addChore(systemChore(id, title, icon));
}

type SetChoreState = (fn: (s: ChoreState) => Partial<ChoreState>) => void;

/**
 * After a refused change - the chore was already settled, perhaps in another
 * tab - show what is stored instead of the stale copy, or drop it if it is
 * gone. Otherwise the item sits in the queue with buttons that do nothing.
 */
async function adoptStoredInstance(set: SetChoreState, id: string): Promise<void> {
  const stored = await dbGet('choreInstances', id);
  set((s) => ({ instances: s.instances.flatMap((i) => (i.id !== id ? [i] : stored ? [stored] : [])) }));
}

/** The same for a reward request. */
async function adoptStoredRedemption(set: SetChoreState, id: string): Promise<void> {
  const stored = await dbGet('rewardRedemptions', id);
  set((s) => ({ redemptions: s.redemptions.flatMap((r) => (r.id !== id ? [r] : stored ? [stored] : [])) }));
}

/**
 * Write a parent's balance adjustment - a deduction or a bonus.
 *
 * Both are the same row with the sign flipped, so they share one writer. The
 * row is an ordinary `done` chore instance on a hidden system chore, already
 * approved, carrying a signed `pointValue` and the grown-up's own words as its
 * title. See applyPenalty's doc comment for why a signed instance beats a
 * separate adjustments table.
 *
 * Returns null for an empty reason - an unexplained change to a child's
 * balance is the one thing this whole design exists to make impossible.
 */
async function writeAdjustment(
  set: SetChoreState,
  opts: {
    memberId:   string;
    points:     number;
    reason:     string;
    parentId?:  string;
    /** -1 for a deduction, 1 for a bonus. */
    sign:       1 | -1;
    /** Id namespace, keeping these out of the 'ci-' keyspace generateInstances owns. */
    idPrefix:   string;
    choreId:    string;
    choreTitle: string;
    icon:       string;
    reasonMax:  number;
  }
): Promise<ChoreInstance | null> {
  const clean = opts.reason.trim().slice(0, opts.reasonMax);
  if (!clean) return null;

  // Clamped the same way in both directions. The ceiling is what stops a
  // mistyped "1000" from swamping a term's worth of chores in one tap.
  const amount = Math.min(999, Math.max(1, Math.round(opts.points) || 1));

  const now = new Date().toISOString();
  const row = (points: number): ChoreInstance => ({
    id:               `${opts.idPrefix}-${opts.memberId}-${Date.now()}-${randomSuffix()}`,
    choreId:          opts.choreId,
    dueDate:          localDateStr(),
    assigneeId:       opts.memberId,
    status:           'done',
    completedAt:      now,
    // Already approved: a grown-up applying it is the approval. Without this
    // it would sit in the approval queue waiting for someone to confirm their
    // own decision, and count towards "points waiting".
    approvedAt:       now,
    approvedBy:       opts.parentId,
    pointValue:       opts.sign * points,
    approvalRequired: false,
    choreTitle:       clean,
  });

  // A deduction stops at zero, judged by the STORED balance in the same
  // transaction that writes it: two tabs could otherwise each take the same
  // points and leave the hidden debt the cap exists to prevent.
  const { created, ctx } = await dbCreateInstance((stored) => {
    if (opts.sign === 1) return row(amount);
    const { available } = computeLedger(opts.memberId, stored);
    return available > 0 ? row(Math.min(amount, available)) : null;
  }, systemChore(opts.choreId, opts.choreTitle, opts.icon));
  // Adopt what it was judged on, so this screen shows the real balance.
  set(() => ({
    instances: created ? [...ctx.instances, created] : ctx.instances,
    redemptions: ctx.redemptions,
    chores: ctx.chores,
  }));
  return created;
}

/** Chores a grown-up should see and be able to edit - system rows excluded. */
export function visibleChores(chores: Chore[]): Chore[] {
  return chores.filter((c) => !c.freeform);
}

/**
 * Re-exported from lib/ledger so its five existing importers keep working.
 * It lives there because an affordability check has to run inside an
 * IndexedDB transaction, which cannot reach into this store.
 */
export { resolveInstanceValue } from '../lib/ledger';

/**
 * Resolve which assignee(s) own a chore on a given occurrence date.
 * Non-rotating chores → all assignees.  Rotating chores with 2+ assignees →
 * a single child, chosen round-robin (per-day for daily, per-occurrence for
 * weekly).
 *
 * Single-day weekly chores (and daily ones) keep the original formula, so an
 * existing family's rotation never shifts under them.
 *
 * Multi-day weekly chores (`daysPerWeek` > 1) count occurrences: the n-th
 * turn since the epoch goes to child n mod count, so turns strictly alternate
 * and every child gets the same share. Two things this replaced:
 *
 * - The old cycle, floor(dayIndex / 7) + positionInWeek, counted weeks from
 *   dayIndex 0 - 1970-01-01, a THURSDAY. A Mon/Wed/Fri chore therefore
 *   jumped a "week" between Wednesday and Friday and handed one child two
 *   turns in a row. Weeks here start on Sunday, matching weekDayDate.
 * - Pure occurrence counting pins each weekday to one child whenever the
 *   child count evenly divides the days per week (3 kids, Mon/Wed/Fri: the
 *   same child every Monday, forever). For 3+ children that case adds a
 *   one-step shift per week, which varies the weekdays and still never gives
 *   anyone back-to-back turns. With exactly 2 children no shift can do both,
 *   and strict alternation wins: "it was my turn last time" is the complaint
 *   families actually have.
 */
function assigneesForOccurrence(
  chore: Chore,
  dueDate: string,
  dayIndexWithinWeek = 0,
  daysPerWeek = 1
): string[] {
  const ids = chore.assigneeIds;
  if (!chore.rotate || ids.length <= 1) return ids;
  const n = ids.length;
  let cycle: number;
  if (daysPerWeek > 1) {
    // dayIndex 0 is a Thursday, so +4 puts week boundaries on Sundays.
    const week = Math.floor((dayIndex(dueDate) + 4) / 7);
    const shift = n > 2 && daysPerWeek % n === 0 ? week : 0;
    cycle = week * daysPerWeek + dayIndexWithinWeek + shift;
  } else {
    cycle = chore.frequency === 'weekly'
      ? Math.floor(dayIndex(dueDate) / 7)
      : dayIndex(dueDate);
  }
  const idx = ((cycle % n) + n) % n; // safe for negatives
  return [ids[idx]];
}

// Domain data lives exclusively in the normalized IndexedDB tables (via
// dbGetAll/dbPut/etc. below) - this store is NOT Zustand-persisted. It used to
// be wrapped in persist() with its own full-state snapshot mirrored into
// IndexedDB's appConfig, but that created a second, independent copy of the
// same data with no ordering guarantee against the authoritative tables:
// persist's async rehydration on boot could race the explicit loadAll() call
// and silently overwrite fresh table data with a stale snapshot (e.g. after a
// backup import, which writes the tables directly and never touched the old
// snapshot). Removing persist() doesn't lose anything - loadAll() has always
// read from the tables, never from the snapshot.
export const useChoreStore = create<ChoreState & ChoreActions>()(
  (set, get) => ({
      chores: [],
      instances: [],
      rewards: [],
      redemptions: [],
      requireApprovalDefault: DEFAULT_REQUIRE_APPROVAL,
      carryOverDays: DEFAULT_CARRY_OVER_DAYS,
      kidCanSkip: DEFAULT_KID_CAN_SKIP,
      extrasEnabled: DEFAULT_EXTRAS_ENABLED,
      freeformExtrasEnabled: DEFAULT_FREEFORM_EXTRAS_ENABLED,
      penaltiesEnabled: DEFAULT_PENALTIES_ENABLED,
      countMissedDays: DEFAULT_COUNT_MISSED_DAYS,
      routines: [],

      loadAll: async () => {
        const [
          chores, instances, rewards, redemptions,
          requireApprovalDefault, carryOverDays, kidCanSkip,
          extrasEnabled, freeformExtrasEnabled, penaltiesEnabled, routines, countMissedDays,
        ] = await Promise.all([
            dbGetAll('chores'),
            dbGetAll('choreInstances'),
            dbGetAll('rewards'),
            dbGetAll('rewardRedemptions'),
            loadRequireApprovalDefault(),
            loadCarryOverDays(),
            loadKidCanSkip(),
            loadExtrasEnabled(),
            loadFreeformExtrasEnabled(),
            loadPenaltiesEnabled(),
            dbGetAll('routines'),
            loadCountMissedDays(),
          ]);
        set({
          chores, instances, rewards, redemptions,
          requireApprovalDefault, carryOverDays, kidCanSkip,
          extrasEnabled, freeformExtrasEnabled, penaltiesEnabled, routines, countMissedDays,
        });
      },

      // ── Chores ────────────────────────────────────────────────────────────

      addChore: async (input) => {
        // Stamped so generation never back-fills days before it existed (H4).
        const chore = input.scheduledFrom ? input : { ...input, scheduledFrom: localDateStr() };
        await dbPut('chores', chore);
        set((s) => ({ chores: [...s.chores, chore] }));
        // Reach the child today, not after midnight or a reload (H1).
        await get().generateInstances();
      },

      updateChore: async (input) => {
        const prev = get().chores.find((c) => c.id === input.id);
        const chore = prev && scheduleChanged(prev, input)
          ? { ...input, scheduledFrom: localDateStr() }
          : input;
        await dbPut('chores', chore);
        set((s) => ({ chores: s.chores.map((c) => (c.id === chore.id ? chore : c)) }));

        // Bring the copies already handed out in line with the edit (H3):
        // unfinished generated rows are re-valued, moved off a child who no
        // longer has it, or removed for a day it no longer runs. Done,
        // dismissed and claimed rows are history and are never touched.
        // Planned from the stored rows: this tab may not know a chore was done
        // and approved in another one, and writing its copy back erased that.
        const { requireApprovalDefault } = get();
        const instances = await dbReconcileInstances(
          (stored) => planReconcile(chore, stored, localDateStr(), requireApprovalDefault),
        );
        set({ instances });
        // ...and create whatever the new schedule adds for today and this week (H1).
        await get().generateInstances();
      },

      retireChore: async (id) => {
        const chore = get().chores.find((c) => c.id === id);
        if (!chore) return;
        // From disk: work done in another tab counts as history too.
        const hasHistory = (await dbGetAll('choreInstances')).some(
          (i) => i.choreId === id && (i.status === 'done' || (i.status === 'dismissed' && !!i.completedAt))
        );
        if (!hasHistory) {
          await dbDeleteChoreAndInstances(id);
          set((s) => ({
            chores:    s.chores.filter((c) => c.id !== id),
            instances: s.instances.filter((i) => i.choreId !== id),
          }));
          return;
        }
        // Off and stamped. updateChore's reconcile removes the unfinished
        // copies still handed out; finished ones are never touched, so the
        // child's points, streak and history stay exactly as they were.
        await get().updateChore({ ...chore, active: false, retiredAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      },

      restoreChore: async (id) => {
        const chore = get().chores.find((c) => c.id === id);
        if (!chore) return;
        await get().updateChore({ ...chore, active: true, retiredAt: undefined, updatedAt: new Date().toISOString() });
      },

      // ── Instances ─────────────────────────────────────────────────────────

      addInstance: async (instance) => {
        await dbPut('choreInstances', instance);
        set((s) => ({ instances: [...s.instances, instance] }));
      },

      updateInstance: async (instance) => {
        await dbPut('choreInstances', instance);
        set((s) => ({
          instances: s.instances.map((i) => (i.id === instance.id ? instance : i)),
        }));
      },

      /**
       * Approve an instance, writing any adjusted award into `pointValue`.
       *
       * Writing into pointValue is what makes this cost nothing elsewhere:
       * resolveInstanceValue already prefers the instance snapshot over the
       * live Chore, so getLedger, getPendingPoints, describeInstance,
       * weeklyEarnedPoints, PointsHistory and pointsOwed all pick the adjusted
       * value up with no changes to any of them.
       *
       * It stays immutable afterwards for free: nothing rewrites pointValue on
       * an instance that already has approvedAt, and setRequireApprovalDefault's
       * backfill explicitly skips anything not pending/overdue.
       */
      approveInstance: async (instId, opts = {}) => {
        const { chores } = get();
        const now = new Date().toISOString();
        // Decided from the row on disk, in one transaction (deep audit H9).
        // Only a finished chore that nobody has approved yet can be approved:
        // a stale screen could otherwise approve work the child had undone
        // elsewhere, and a second approval wiped the first one's adjusted
        // award (awardedBasePoints).
        const settled = await dbTransitionInstance(instId, (inst) => {
          if (inst.status !== 'done' || inst.approvedAt) return null;

          const resolved = resolveInstanceValue(inst, chores);
          const base     = resolved?.points ?? 0;

          const adjusted = opts.points === undefined
            ? base
            : Math.min(999, Math.max(0, Math.round(opts.points)));

          // All three snapshot fields must be written, not just pointValue.
          // resolveInstanceValue only trusts the snapshot when pointValue AND
          // approvalRequired are both defined, so on an instance created before
          // snapshotting existed, writing pointValue alone leaves it falling
          // through to the live Chore - and the grown-up's adjustment silently
          // does nothing at all.
          const chore = chores.find((c) => c.id === inst.choreId);
          return {
            ...inst,
            approvedAt:       now,
            approvedBy:       opts.approvedBy,
            parentNote:       opts.note?.trim() || inst.parentNote,
            pointValue:       adjusted,
            approvalRequired: inst.approvalRequired ?? resolved?.requiresApproval ?? false,
            choreTitle:       inst.choreTitle ?? chore?.title,
            // Only worth recording when there was a real prior value to show.
            // A free-form extra arrives at 0 by design - nobody had valued it
            // yet - so "adjusted from 0" would state a fact that never was.
            awardedBasePoints: adjusted !== base && base > 0 ? base : undefined,
          };
        });
        if (settled) {
          set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        } else {
          await adoptStoredInstance(set, instId);
        }
      },

      setRequireApprovalDefault: async (enabled) => {
        await saveRequireApprovalDefault(enabled);

        // Backfill unfinished instances only - see the interface doc above.
        // From the stored rows, as in updateChore, and the stored chores: one
        // added in another tab must not lose its own approval rule here.
        const instances = await dbReconcileInstances((stored, chores) => ({
          deleteIds: [],
          puts: stored.flatMap((inst) => {
            if (inst.status !== 'pending' && inst.status !== 'overdue') return [];
            const chore  = chores.find((c) => c.id === inst.choreId);
            const target = (chore?.requiresApproval ?? false) || enabled;
            return inst.approvalRequired === target ? [] : [{ ...inst, approvalRequired: target }];
          }),
        }));
        set({ requireApprovalDefault: enabled, instances });
      },

      // Purely a display window - unlike the approval default, changing this
      // rewrites no instances, so there is nothing to backfill.
      setCarryOverDays: async (days) => {
        await saveCarryOverDays(days);
        set({ carryOverDays: days });
      },

      setKidCanSkip: async (enabled) => {
        await saveKidCanSkip(enabled);
        set({ kidCanSkip: enabled });
      },

      setExtrasEnabled: async (enabled) => {
        await saveExtrasEnabled(enabled);
        set({ extrasEnabled: enabled });
      },

      setFreeformExtrasEnabled: async (enabled) => {
        await saveFreeformExtrasEnabled(enabled);
        set({ freeformExtrasEnabled: enabled });
      },

      // ── Routines ──────────────────────────────────────────────────────────

      addRoutine: async (routine) => {
        await dbPut('routines', routine);
        set((s) => ({ routines: [...s.routines, routine] }));
      },

      addRoutineWithChores: async (routine, newChores) => {
        // Stamped as addChore does, so generation never back-fills (H4).
        const stamped = newChores.map((c) => (c.scheduledFrom ? c : { ...c, scheduledFrom: localDateStr() }));
        // One transaction: a failure leaves neither an empty routine nor
        // orphan chores. Memory is updated by id, so a retry of the same
        // routine (same ids) after a later failure replaces, never doubles.
        await dbPutRoutineWithChores(routine, stamped);
        const ids = new Set(stamped.map((c) => c.id));
        set((s) => ({
          routines: [...s.routines.filter((r) => r.id !== routine.id), routine],
          chores: [...s.chores.filter((c) => !ids.has(c.id)), ...stamped],
        }));
        await get().generateInstances();
      },

      updateRoutine: async (routine) => {
        await dbPut('routines', routine);
        set((s) => ({ routines: s.routines.map((r) => (r.id === routine.id ? routine : r)) }));
      },

      removeRoutine: async (id) => {
        // Chores survive; only their grouping goes. Mirrors how purgeMember
        // strips a departing child from assignee lists rather than deleting
        // the chores they were on.
        const { chores } = get();
        const orphaned = chores
          .filter((c) => c.routineId === id)
          .map((c) => ({ ...c, routineId: undefined, routineOrder: undefined }));

        await dbDelete('routines', id);
        if (orphaned.length > 0) await dbPutMany('chores', orphaned);

        set((s) => ({
          routines: s.routines.filter((r) => r.id !== id),
          chores:   s.chores.map((c) => orphaned.find((o) => o.id === c.id) ?? c),
        }));
      },

      setPenaltiesEnabled: async (enabled) => {
        await savePenaltiesEnabled(enabled);
        set({ penaltiesEnabled: enabled });
      },

      setCountMissedDays: async (enabled) => {
        await saveCountMissedDays(enabled);
        set({ countMissedDays: enabled });
      },

      rejectInstance: async (instId, opts = {}) => {
        const settled = await dbTransitionInstance(instId, (inst) =>
          inst.status === 'done' && !inst.approvedAt
            ? { ...inst, status: 'dismissed', parentNote: opts.note?.trim() || undefined }
            : null);
        if (!settled) {
          await adoptStoredInstance(set, instId);
          return null;
        }
        set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        return settled;
      },

      sendBackInstance: async (instId, opts = {}) => {
        const now = new Date().toISOString();
        const todayStr = localDateStr();
        // Decided from the stored row, like approval: a stale queue cannot
        // send back work that was approved, or undone, in the meantime.
        const settled = await dbTransitionInstance(instId, (inst) => {
          if (inst.status !== 'done' || inst.approvedAt) return null;
          return {
            ...inst,
            status:         inst.dueDate < todayStr ? 'overdue' : 'pending',
            // The attempt is withdrawn: it earns nothing and the child does it
            // again, with a fresh note or photo if they like.
            completedAt:    undefined,
            completionNote: undefined,
            photoDataUrl:   undefined,
            hasPhoto:       undefined,
            sentBackAt:     now,
            sentBackNote:   opts.note?.trim() || undefined,
            sentBackBy:     opts.parentId,
          };
        });
        if (settled) {
          set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
          // The withdrawn attempt's photo goes with it.
          await removePhotoForInstance(settled.id);
        } else {
          await adoptStoredInstance(set, instId);
        }
      },

      undoInstance: async (instId, kind) => {
        const todayStr = localDateStr();
        // From the stored row, like approve and send back (deep audit H9).
        // The screen's copy can be stale: a grown-up may have approved the
        // chore inside the undo window, from another tab or device, and
        // undoing it then reversed their decision while keeping approvedAt -
        // so the child's next tap counted as approved with no new approval.
        const settled = await dbTransitionInstance(instId, (inst) => {
          // A chore from a past day goes back to being overdue, not pending,
          // or it would silently stop looking late.
          const status = unfinishedStatus(inst.dueDate, todayStr);
          if (kind === 'skip') {
            return inst.status === 'dismissed' ? { ...inst, status } : null;
          }
          if (inst.status !== 'done' || inst.approvedAt) return null;
          return {
            ...inst,
            status,
            completedAt:    undefined,
            completionNote: undefined,
            photoDataUrl:   undefined,
            hasPhoto:       undefined,
          };
        });
        if (!settled) {
          await adoptStoredInstance(set, instId);
          return null;
        }
        set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        if (kind === 'done') await removePhotoForInstance(settled.id);
        return settled;
      },

      completeInstance: async (instId, completedAt) => {
        const settled = await dbTransitionInstance(instId, (inst) =>
          inst.status === 'pending' || inst.status === 'overdue'
            ? { ...inst, status: 'done', completedAt }
            : null);
        if (!settled) {
          await adoptStoredInstance(set, instId);
          return null;
        }
        set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        return settled;
      },

      skipInstance: async (instId) => {
        const settled = await dbTransitionInstance(instId, (inst) =>
          inst.status === 'pending' || inst.status === 'overdue'
            ? { ...inst, status: 'dismissed' }
            : null);
        if (!settled) {
          await adoptStoredInstance(set, instId);
          return null;
        }
        set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        return settled;
      },

      setCompletionNote: async (instId, note) => {
        const settled = await dbTransitionInstance(instId, (inst) =>
          inst.status === 'done' ? { ...inst, completionNote: note.trim() || undefined } : null);
        if (settled) {
          set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        }
      },

      setCompletionPhoto: async (instId, takenAt) => {
        const settled = await dbTransitionInstance(instId, (inst) =>
          inst.status === 'done' ? { ...inst, hasPhoto: true, photoTakenAt: takenAt } : null);
        if (!settled) return false;
        set((s) => ({ instances: s.instances.map((i) => (i.id === settled.id ? settled : i)) }));
        return true;
      },

      /**
       * A deduction is an ordinary chore instance carrying a NEGATIVE
       * pointValue, on a hidden system chore.
       *
       * Every consumer of points already sums resolveInstanceValue over
       * status==='done' instances, so a negative value flows through
       * getLedger, weeklyEarnedPoints, PointsHistory and pointsOwed with no
       * changes to any of them - which is the whole reason not to build a
       * separate penalties table that all four would have to learn about.
       *
       * The cost of that choice: LedgerSummary.earned now means NET earned.
       */
      applyPenalty: (memberId, points, reason, parentId) => {
        // A deduction stops at zero. Taking more than the child has used to
        // leave a hidden debt: the screen showed 0, and the next points they
        // earned silently went to paying it off. Capping here, at the moment
        // it is applied, keeps the history honest too - it records what was
        // actually taken. Nothing to take means nothing is recorded.
        return writeAdjustment(set, {
          memberId, points, reason, parentId,
          sign:       -1,
          idPrefix:   'cp',
          choreId:    PENALTY_CHORE_ID,
          choreTitle: 'Point deduction',
          icon:       '🚫',
          reasonMax:  PENALTY_REASON_MAX,
        });
      },

      /**
       * A bonus is the very same row with the sign flipped - see
       * writeAdjustment.
       *
       * Deliberately NOT routed through the free-form extras queue: that path
       * exists for a child reporting work and waiting on a grown-up to price
       * it. This is a grown-up deciding on their own, so like a deduction it
       * lands already approved.
       */
      grantBonusPoints: (memberId, points, reason, parentId) =>
        writeAdjustment(set, {
          memberId, points, reason, parentId,
          sign:       1,
          idPrefix:   'cb',
          choreId:    BONUS_CHORE_ID,
          choreTitle: 'Bonus points',
          icon:       '🎁',
          reasonMax:  BONUS_REASON_MAX,
        }),

      // ── Extra credit ──────────────────────────────────────────────────────

      claimBonusChore: async (choreId, memberId) => {
        const key = `claim:${memberId}:${choreId}`;
        if (extrasInFlight.has(key)) return null;
        extrasInFlight.add(key);
        try {
          const { chores, instances } = get();
          const chore = chores.find((c) => c.id === choreId);
          if (!chore || !chore.bonus || !chore.active) return null;

          // An empty assignee list on a bonus job means "anyone" - it is offered
          // to the family, not handed to a particular child.
          const offered = chore.assigneeIds.length === 0 || chore.assigneeIds.includes(memberId);
          if (!offered) return null;

          const todayStr = localDateStr();
          const takenToday = instances.filter(
            (i) => i.choreId === choreId && i.assigneeId === memberId &&
                   i.dueDate === todayStr && i.status !== 'dismissed'
          ).length;
          if (takenToday >= (chore.bonusLimitPerDay ?? 1)) return null;

          const inst: ChoreInstance = {
            // 'cx-' keeps this out of the 'ci-' keyspace generateInstances owns,
            // and the random tail lets a job be claimed twice where the cap
            // allows without the second claim colliding with the first.
            id:               `cx-${choreId}-${memberId}-${todayStr}-${randomSuffix()}`,
            choreId,
            dueDate:          todayStr,
            assigneeId:       memberId,
            status:           'pending',
            pointValue:       chore.points,
            // Always, regardless of the chore's own setting: a child who can both
            // hand themselves a job and bank the points for it is not earning
            // anything, they are pressing a button.
            approvalRequired: true,
            choreTitle:       chore.title,
          };
          await get().addInstance(inst);
          return inst;
        } finally {
          extrasInFlight.delete(key);
        }
      },

      submitFreeformExtra: async (memberId, title, opts = {}) => {
        const key = `extra:${memberId}:${title.trim()}`;
        if (extrasInFlight.has(key)) return null;
        extrasInFlight.add(key);
        try {
          const clean = title.trim().slice(0, EXTRA_TITLE_MAX);
          if (!clean) return null;

          await ensureSystemChore(get, FREEFORM_CHORE_ID, 'Something extra', '✨');

          const now = new Date().toISOString();
          const inst: ChoreInstance = {
            id:               `cf-${memberId}-${Date.now()}-${randomSuffix()}`,
            choreId:          FREEFORM_CHORE_ID,
            dueDate:          localDateStr(),
            assigneeId:       memberId,
            // Already done - the child is reporting something finished, not
            // taking on a job. It is the VALUE that is still open.
            status:           'done',
            completedAt:      now,
            completionNote:   opts.note?.trim() || undefined,
            // The photo goes in the photos store below, not inline (P8).
            hasPhoto:         opts.photoDataUrl ? true : undefined,
            // Worth nothing until a grown-up says otherwise. Together with
            // approvalRequired this puts it in the "waiting" bucket, which is
            // exactly what the parent approval queue filters on.
            pointValue:       0,
            approvalRequired: true,
            choreTitle:       clean,
          };
          if (opts.photoDataUrl) await savePhotoForInstance(inst.id, opts.photoDataUrl, now);
          await get().addInstance(inst);
          return inst;
        } finally {
          extrasInFlight.delete(key);
        }
      },

      // ── Rewards ───────────────────────────────────────────────────────────

      addReward: async (reward) => {
        await dbPut('rewards', reward);
        set((s) => ({ rewards: [...s.rewards, reward] }));
      },

      updateReward: async (reward) => {
        await dbPut('rewards', reward);
        set((s) => ({ rewards: s.rewards.map((r) => (r.id === reward.id ? reward : r)) }));
      },

      removeReward: async (id, parentId) => {
        // From disk, so a request another tab made is caught too. Each goes
        // through the normal rejection transition, which re-checks it is
        // still pending.
        const waiting = (await dbGetAll('rewardRedemptions'))
          .filter((r) => r.rewardId === id && r.status === 'pending');
        for (const r of waiting) await get().rejectRedemption(r.id, parentId);
        await dbDelete('rewards', id);
        set((s) => ({ rewards: s.rewards.filter((r) => r.id !== id) }));
      },

      releaseOrphanedRequests: async () => {
        const [rewards, redemptions] = await Promise.all([dbGetAll('rewards'), dbGetAll('rewardRedemptions')]);
        const exists = new Set(rewards.map((r) => r.id));
        const orphaned = redemptions.filter((r) => r.status === 'pending' && !exists.has(r.rewardId));
        for (const r of orphaned) await get().rejectRedemption(r.id);
        return orphaned.length;
      },

      // ── Member purge ──────────────────────────────────────────────────────────

      purgeMember: async (memberId) => {
        // Their records in every table, found from what is stored, with their
        // photos and their place on chores and rewards - see dbPurgeMember.
        const { chores, rewards } = await dbPurgeMember(memberId);

        // Drop the member's allowance payout history and their discovered
        // easter eggs. Both live in appConfig, not one of this store's
        // IndexedDB tables, so they need their own calls.
        await removeMemberPayouts(memberId);
        await useEggStore.getState().forgetMember(memberId);
        // Their game time went with the purge above; a leftover 'active'
        // session in memory would sit there reserving minutes against a
        // member who no longer exists.
        useGameTimeStore.getState().forgetMember(memberId);
        // Their calendar feeds kept syncing for nobody, and their name stayed
        // on events nobody could see (audit C3).
        await useCalendarStore.getState().forgetMember(memberId);

        set((s) => ({
          instances:   s.instances.filter((i) => i.assigneeId !== memberId),
          redemptions: s.redemptions.filter((r) => r.memberId !== memberId),
          chores,
          rewards,
        }));
      },

      unassignMember: async (memberId) => {
        const { chores, rewards, removedInstanceIds } = await dbUnassignMember(memberId);
        const gone = new Set(removedInstanceIds);
        set((s) => ({
          instances: s.instances.filter((i) => !gone.has(i.id)),
          chores,
          rewards,
        }));
      },

      // ── Redemptions ───────────────────────────────────────────────────────

      requestReward: async (rewardId, memberId) => {
        // Synchronous guard, set before any await, so two taps on Confirm
        // cannot both get past the checks below. Redemption ids are
        // time-and-random based, so the second tap would otherwise produce a
        // different id and charge the child twice.
        const key = `${memberId}:${rewardId}`;
        if (requesting.has(key)) return null;
        requesting.add(key);
        try {
          // Every term is read from the PERSISTED catalogue, inside the
          // transaction that writes the request. Reading the in-memory copy
          // meant a tab holding a stale catalogue could snapshot a price that
          // had already been changed - and since the snapshot is deliberately
          // honoured afterwards, approval then charged the old price in good
          // faith. Snapshotting exists to protect a request made BEFORE a
          // re-pricing, not to let a stale tab opt out of one made after it.
          const created = await dbCreateRedemption((ctx) => {
            const reward = ctx.rewards.find((r) => r.id === rewardId);
            if (!reward || !reward.active) return null;

            // A reward aimed at particular children is not for everyone.
            if (reward.memberIds?.length && !reward.memberIds.includes(memberId)) return null;

            // One open request per reward. Without this a child could queue
            // the same reward five times over and a hurried grown-up could
            // approve the lot.
            const alreadyAsked = ctx.redemptions.some(
              (r) => r.rewardId === rewardId && r.memberId === memberId && r.status === 'pending'
            );
            if (alreadyAsked) return null;

            const ledger = computeLedger(memberId, {
              instances:   ctx.instances,
              chores:      ctx.chores,
              redemptions: ctx.redemptions,
            });
            if (ledger.available < reward.pointCost) return null;

            return {
              id:          `redemption-${Date.now()}-${randomSuffix()}`,
              rewardId,
              memberId,
              pointsSpent: reward.pointCost,
              ...(rewardKindOf(reward) === 'game-time'
                ? { minutesGranted: Math.max(0, Math.round(reward.gameMinutes ?? 0)) }
                : {}),
              status:      'pending' as const,
              requestedAt: new Date().toISOString(),
            };
          });

          if (created) set((st) => ({ redemptions: [...st.redemptions, created] }));
          return created;
        } finally {
          requesting.delete(key);
        }
      },

      approveRedemption: async (id, parentId) => {
        const now = new Date();
        let verdict: 'ok' | 'unfunded' | 'gone' = 'gone';
        let written: GameTimeEntry | undefined;

        // Every part of this decision is made against what is on disk, inside
        // the transaction that commits it. Reading the in-memory store instead
        // is what let a stale tab approve 80 points of rewards against 40
        // points earned, and let an approval and a rejection of the same
        // request both succeed - leaving the child with the points back AND
        // the minutes.
        const settled = await dbTransitionRedemption(id, (current, ctx) => {
          written = undefined;

          // Already approved, rejected or refunded by whoever got here first.
          if (current.status !== 'pending') { verdict = 'gone'; return null; }

          // Refuse to approve a request the child cannot cover - that is
          // exactly what would overdraw the balance.
          const ledger = computeLedger(current.memberId, {
            instances:   ctx.instances,
            chores:      ctx.chores,
            redemptions: ctx.redemptions,
          });
          if (ledger.unfundedPendingIds.includes(current.id)) {
            verdict = 'unfunded';
            return null;
          }

          const reward  = ctx.rewards.find((rw) => rw.id === current.rewardId);
          const minutes = minutesFor(current, reward);

          const approved: RewardRedemption = {
            ...current,
            status:     'approved',
            resolvedAt: now.toISOString(),
            resolvedBy: parentId,
          };

          written = minutes > 0 ? {
            id:           purchaseEntryId(current.id),
            memberId:     current.memberId,
            minutes,
            kind:         'purchase',
            at:           now.toISOString(),
            day:          localDateStr(now),
            reason:       reward?.title ?? 'Game time',
            redemptionId: current.id,
            parentId,
          } : undefined;

          verdict = 'ok';
          return { redemption: approved, entry: written };
        });

        if (settled) {
          set((st) => ({
            redemptions: st.redemptions.map((x) => (x.id === id ? settled : x)),
          }));
          if (written) useGameTimeStore.getState().notePurchase(written);
        } else {
          await adoptStoredRedemption(set, id);
        }
        return verdict;
      },

      rejectRedemption: async (id, parentId) => {
        const now = new Date();
        // Reads and locks only the request itself - a rejection weighs nothing
        // else. Approval and refund still need the wider span because they
        // genuinely have to price the decision.
        const settled = await dbTransitionRedemptionRow(id, (current) =>
          current.status !== 'pending' ? null : {
            ...current,
            status:     'rejected' as const,
            resolvedAt: now.toISOString(),
            resolvedBy: parentId,
          }
        );
        if (settled) {
          set((st) => ({
            redemptions: st.redemptions.map((x) => (x.id === id ? settled : x)),
          }));
        } else {
          await adoptStoredRedemption(set, id);
        }
      },

      refundRedemption: async (id, parentId) => {
        const now = new Date();
        let verdict: 'ok' | 'minutes-spent' | 'gone' = 'gone';
        let written: GameTimeEntry | undefined;

        const settled = await dbTransitionRedemption(id, (current, ctx) => {
          written = undefined;
          if (current.status !== 'approved') { verdict = 'gone'; return null; }

          const reward  = ctx.rewards.find((rw) => rw.id === current.rewardId);
          const minutes = minutesFor(current, reward);

          // A game-time purchase can only be undone while its minutes are
          // demonstrably still there. If the child has already played them,
          // clawing the minutes back AND returning the points would be a gift
          // of free game time - and with one shared pool of minutes there is
          // no way to prove WHICH minutes were played, so "they still have at
          // least this many" is the only honest test available.
          //
          // Checked against persisted records inside the transaction, so two
          // refunds can no longer both pass it and spend the same balance.
          if (minutes > 0) {
            const wallet = walletFor(current.memberId, ctx.entries, ctx.sessions);
            if (wallet.available < minutes) { verdict = 'minutes-spent'; return null; }
          }

          const refunded: RewardRedemption = {
            ...current,
            status:     'refunded',
            refundedAt: now.toISOString(),
            refundedBy: parentId,
          };

          // The reversal is its own entry rather than the deletion of the
          // original. History has to be able to say "she got 30 minutes, then
          // they were given back"; quietly erasing the purchase would leave a
          // balance that changed with nothing on screen to explain it.
          written = minutes > 0 ? {
            id:           refundEntryId(current.id),
            memberId:     current.memberId,
            minutes:      -minutes,
            kind:         'adjustment',
            at:           now.toISOString(),
            day:          localDateStr(now),
            reason:       'Refunded',
            redemptionId: current.id,
            parentId,
          } : undefined;

          verdict = 'ok';
          return { redemption: refunded, entry: written };
        });

        if (settled) {
          set((st) => ({
            redemptions: st.redemptions.map((x) => (x.id === id ? settled : x)),
          }));
          if (written) useGameTimeStore.getState().notePurchase(written);
        }
        return verdict;
      },

      // ── Derived ───────────────────────────────────────────────────────────

      getLedger: (memberId) => {
        const { instances, redemptions, chores } = get();
        return computeLedger(memberId, { instances, redemptions, chores });
      },

      getTotalPoints: (memberId) => get().getLedger(memberId).available,

      getPendingPoints: (memberId) => {
        const { instances, chores } = get();
        return pendingPointsFor(memberId, instances, chores);
      },

      getStreak: (memberId) => streakFor(memberId, get().instances, localDateStr()),

      // ── Auto-generation ───────────────────────────────────────────────────

      generateInstances: async (referenceDate) => {
        const today    = referenceDate ?? new Date();
        const todayStr = localDateStr(today);
        const { chores, instances, requireApprovalDefault, countMissedDays } = get();
        const lastRun  = await configGet(LAST_GENERATED_KEY);

        const toAdd:    ChoreInstance[] = [];
        const toUpdate: ChoreInstance[] = [];

        // 1. Mark past pending instances as overdue - and put back to pending
        //    any "overdue" one that is not actually past. That only happens when
        //    the clock or time zone moved backwards (a tablet that travelled, a
        //    wrong system time corrected); without this, today's chore stayed
        //    marked late on its own day (deep audit H21).
        for (const inst of instances) {
          if (inst.status === 'pending' && inst.dueDate < todayStr) {
            toUpdate.push({ ...inst, status: 'overdue' });
          } else if (inst.status === 'overdue' && inst.dueDate >= todayStr) {
            toUpdate.push({ ...inst, status: 'pending' });
          }
        }

        // 2. Generate new instances for active chores.
        //    For rotating chores the on-duty child is resolved per occurrence,
        //    and the dedup check is keyed by date only (any assignee) so a
        //    second instance is never created if the rotation roster shifts.
        // Bonus jobs are offered, never assigned, so they are excluded here and
        // only become instances when a child claims one. This filter is
        // load-bearing rather than cosmetic: a bonus chore carries
        // frequency 'once', and the 'once' branch below would otherwise create
        // an instance for every assignee the moment a grown-up saved it.
        for (const chore of chores.filter((c) => c.active && !c.bonus)) {
          if (chore.frequency === 'daily') {
            for (const assigneeId of assigneesForOccurrence(chore, todayStr)) {
              const exists = chore.rotate
                ? instances.some((i) => i.choreId === chore.id && i.dueDate === todayStr)
                : instances.some((i) => i.choreId === chore.id && i.assigneeId === assigneeId && i.dueDate === todayStr);
              if (!exists) {
                toAdd.push({
                  id:               `ci-${chore.id}-${assigneeId}-${todayStr}`,
                  choreId:          chore.id,
                  dueDate:          todayStr,
                  assigneeId,
                  status:           'pending',
                  pointValue:       chore.points,
                  approvalRequired: chore.requiresApproval || requireApprovalDefault,
                  choreTitle:       chore.title,
                });
              }
            }
          } else if (chore.frequency === 'weekly' || chore.frequency === 'custom') {
            // 'custom' chores (RRULE-based, e.g. from an imported backup) are
            // approximated as weekly using their BYDAY - without this branch
            // they would silently never generate instances.
            // Resolve every weekday this chore runs on (see resolveWeekDays for
            // the fallback chain), one instance per day per occurrence.
            const days = resolveWeekDays(chore);
            for (let dayIdx = 0; dayIdx < days.length; dayIdx++) {
              const targetStr = weekDayDate(today, days[dayIdx]);
              // Not before the chore existed, or its schedule last changed (H4).
              if (chore.scheduledFrom && targetStr < chore.scheduledFrom) continue;
              for (const assigneeId of assigneesForOccurrence(chore, targetStr, dayIdx, days.length)) {
                const exists = chore.rotate
                  ? instances.some((i) => i.choreId === chore.id && i.dueDate === targetStr)
                  : instances.some((i) => i.choreId === chore.id && i.assigneeId === assigneeId && i.dueDate === targetStr);
                if (!exists) {
                  toAdd.push({
                    id:               `ci-${chore.id}-${assigneeId}-${targetStr}`,
                    choreId:          chore.id,
                    dueDate:          targetStr,
                    assigneeId,
                    status:           targetStr < todayStr ? 'overdue' : 'pending',
                    pointValue:       chore.points,
                    approvalRequired: chore.requiresApproval || requireApprovalDefault,
                    choreTitle:       chore.title,
                  });
                }
              }
            }
          } else if (chore.frequency === 'once') {
            // One-time chores don't rotate - every assignee owns the single occurrence.
            const dueDate = chore.dueDate ?? todayStr;
            for (const assigneeId of chore.assigneeIds) {
              const exists = instances.some(
                (i) => i.choreId === chore.id && i.assigneeId === assigneeId
              );
              if (!exists) {
                toAdd.push({
                  id:               `ci-${chore.id}-${assigneeId}-once`,
                  choreId:          chore.id,
                  dueDate,
                  assigneeId,
                  status:           unfinishedStatus(dueDate, todayStr),
                  pointValue:       chore.points,
                  approvalRequired: chore.requiresApproval || requireApprovalDefault,
                  choreTitle:       chore.title,
                });
              }
            }
          }
        }

        // 3. Days the screen was off (H13). Between the last day this device
        //    ran and yesterday, capped at MISSED_DAYS_MAX, every scheduled
        //    chore gets a row marked missed - so the streak breaks and parents
        //    can see the gap. Off with the family setting; nothing on the very
        //    first run, when no "last day" is known.
        if (countMissedDays && lastRun && lastRun < todayStr) {
          const from = shiftDateStr(todayStr, -MISSED_DAYS_MAX) > lastRun ? shiftDateStr(todayStr, -MISSED_DAYS_MAX) : shiftDateStr(lastRun, 1);
          const planned = new Set(toAdd.map((i) => i.id));
          for (let day = from; day < todayStr; day = shiftDateStr(day, 1)) {
            for (const missed of missedRowsFor(chores, instances, day, requireApprovalDefault)) {
              if (!planned.has(missed.id)) { toAdd.push(missed); planned.add(missed.id); }
            }
          }
        }
        if (!lastRun || lastRun < todayStr) await configSet(LAST_GENERATED_KEY, todayStr);

        // Persist - decided against disk, in one transaction (H5): a status
        // change lands only if the row is still what this plan saw, and a new
        // row never replaces one another tab already wrote.
        if (toAdd.length === 0 && toUpdate.length === 0) return;
        const written = await dbApplyGeneration(
          toAdd,
          toUpdate.map((next) => ({ from: next.status === 'overdue' ? 'pending' : 'overdue', next })),
        );

        // Adopt what disk now holds, by id: an overlapping run, or a row this
        // tab never knew about, can no longer put the same chore in twice.
        const byId = new Map(written.map((i) => [i.id, i]));
        set((s) => {
          const seen = new Set<string>();
          const merged = s.instances.map((i) => {
            seen.add(i.id);
            return byId.get(i.id) ?? i;
          });
          for (const i of written) if (!seen.has(i.id)) { merged.push(i); seen.add(i.id); }
          return { instances: merged };
        });
      },
    })
);
