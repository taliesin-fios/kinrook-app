/**
 * How far back unfinished chores follow a child around.
 *
 * The window used to be a hardcoded 7 days, written out twice. For a family
 * who misses a few days that produces a wall of red on a child's screen every
 * morning - and a list that long stops being a to-do list and starts being a
 * reproach. Some of those chores genuinely did not need doing that day.
 *
 * So the window is now a setting, with two rules that go with it:
 *
 * - Shortening it must never make a chore unreachable. Anything older than the
 *   window moves into a collapsed "Catch up" section rather than disappearing,
 *   because the whole point is that a child who simply forgot can still go
 *   back and finish it.
 * - A chore that did not need doing can be skipped outright, which is what the
 *   already-existing 'dismissed' status is for.
 */
import { configGet, configSet } from '../db/indexedDB';

export const CARRY_OVER_DAYS_KEY = 'carryOverDays';

/** 7 days - what the hardcoded behaviour always was. */
export const DEFAULT_CARRY_OVER_DAYS = 7;

/** 0 means today only: yesterday's leftovers go straight to Catch up. */
export const CARRY_OVER_OPTIONS = [
  { value: 0, label: 'Today only' },
  { value: 1, label: '1 day'  },
  { value: 3, label: '3 days' },
  { value: 7, label: '7 days' },
] as const;

/**
 * Hard floor on how far back Catch up itself reaches. A device that sat unused
 * for a year should not try to render several hundred rows the first time a
 * child opens the section.
 */
export const CATCH_UP_FLOOR_DAYS = 30;

export const KID_SKIP_KEY = 'kidCanSkipChores';

/** Grown-ups only by default - skipping is a judgement about what was needed. */
export const DEFAULT_KID_CAN_SKIP = false;

const VALID_DAYS = new Set<number>(CARRY_OVER_OPTIONS.map((o) => o.value));

/**
 * Shift a `YYYY-MM-DD` string by a whole number of days.
 *
 * Uses Date.UTC rather than local-time date arithmetic, matching dayIndex in
 * choreStore: building a local Date and calling setDate() lands on the wrong
 * day across a daylight-saving boundary, which is exactly when a chore would
 * silently drop out of the window for a morning.
 */
function shiftDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const out = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${out.getUTCFullYear()}-${pad(out.getUTCMonth() + 1)}-${pad(out.getUTCDate())}`;
}

/**
 * Earliest dueDate still shown inline on the chore list.
 *
 * `days` of 0 returns today, so nothing before today is inline. Everything
 * older than this belongs in Catch up - never nowhere.
 */
export function carryOverCutoff(todayStr: string, days: number): string {
  return shiftDays(todayStr, -Math.max(0, days));
}

/** Earliest dueDate Catch up will reach back to. */
export function catchUpFloor(todayStr: string): string {
  return shiftDays(todayStr, -CATCH_UP_FLOOR_DAYS);
}

export async function loadCarryOverDays(): Promise<number> {
  const raw = await configGet(CARRY_OVER_DAYS_KEY);
  if (raw === undefined || raw.trim() === '') return DEFAULT_CARRY_OVER_DAYS;
  const parsed = Number(raw);
  return VALID_DAYS.has(parsed) ? parsed : DEFAULT_CARRY_OVER_DAYS;
}

export async function saveCarryOverDays(days: number): Promise<void> {
  const safe = VALID_DAYS.has(days) ? days : DEFAULT_CARRY_OVER_DAYS;
  await configSet(CARRY_OVER_DAYS_KEY, String(safe));
}

export async function loadKidCanSkip(): Promise<boolean> {
  const raw = await configGet(KID_SKIP_KEY);
  return raw === undefined ? DEFAULT_KID_CAN_SKIP : raw === 'true';
}

export async function saveKidCanSkip(enabled: boolean): Promise<void> {
  await configSet(KID_SKIP_KEY, enabled ? 'true' : 'false');
}

/**
 * The status an unfinished chore should carry, given its due date.
 *
 * Shared by instance generation and by undo. Undo in particular has to get
 * this right: restoring a skipped or un-completed chore straight to 'pending'
 * would quietly stop it looking late, so a chore missed last week would come
 * back as if it were due today.
 */
export function unfinishedStatus(dueDate: string, todayStr: string): 'overdue' | 'pending' {
  return dueDate < todayStr ? 'overdue' : 'pending';
}
