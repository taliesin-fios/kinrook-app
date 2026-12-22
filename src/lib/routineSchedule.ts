/**
 * "What is happening, and what do I do next?" (Checkpoint 3).
 *
 * One shared calculation for every age view: which routine is on now, its
 * steps in order, the next one, time left, what to bring and the next event.
 * The Little, Kid and Big presenters only draw the result differently, so
 * there is exactly one place that decides what "next" means.
 *
 * Steps are ordinary chore instances (Chore.routineId / routineOrder). Doing a
 * step is doing the chore, through the same tap handler, so a routine can
 * never write a second completion or a second set of points.
 */
import { describeInstance } from './choreStatus';
import type { Chore, ChoreInstance, Event, Routine } from '../types';

export const MAX_BRING_ITEMS = 6;
export const BRING_ITEM_MAX_LENGTH = 30;
/** How far ahead an event is worth mentioning on the routine card. */
export const UPCOMING_EVENT_WINDOW_MIN = 180;

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHm(value: string | undefined): value is string {
  return typeof value === 'string' && HM.test(value);
}

/** Minutes after local midnight for "HH:MM". */
export function hmToMinutes(value: string): number {
  const m = HM.exec(value);
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

function minutesOfDay(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

/** True when the routine has a usable window (both ends valid, start before end). */
export function hasWindow(r: Routine): boolean {
  return isValidHm(r.startTime) && isValidHm(r.endTime)
    && hmToMinutes(r.startTime) < hmToMinutes(r.endTime);
}

/** Inside [start, end). A window never crosses midnight. */
export function isInWindow(r: Routine, now: Date): boolean {
  if (!hasWindow(r)) return false;
  const t = minutesOfDay(now);
  return t >= hmToMinutes(r.startTime!) && t < hmToMinutes(r.endTime!);
}

/** Whole minutes until the window closes (at least 1 while inside it). */
export function minutesLeftInWindow(r: Routine, now: Date): number {
  if (!isInWindow(r, now)) return 0;
  const end = hmToMinutes(r.endTime!) * 60;
  const t = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  return Math.max(1, Math.ceil((end - t) / 60));
}

/** "45 min", "1 h", "1 h 20 min". */
export function formatMinutes(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Clean, de-duplicated, capped bring-with-you list. */
export function normaliseBringItems(items: unknown): string[] {
  // Defensive: a hand-edited or damaged backup can hold anything here, and
  // this runs during render, so a bad value must be dropped, never thrown on.
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const t = raw.trim().slice(0, BRING_ITEM_MAX_LENGTH);
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= MAX_BRING_ITEMS) break;
  }
  return out;
}

export interface UpcomingEvent {
  event: Event;
  minutesUntil: number;
}

/**
 * The next timed event today for this child or the whole family (no
 * attendees listed), starting within `withinMin` minutes. All-day events are
 * not countdowns, so they are left to the agenda.
 */
export function nextEventFor(
  events: readonly Event[], childId: string, now: Date, withinMin = UPCOMING_EVENT_WINDOW_MIN,
): UpcomingEvent | null {
  let best: UpcomingEvent | null = null;
  for (const e of events) {
    if (e.allDay) continue;
    if (e.memberIds.length > 0 && !e.memberIds.includes(childId)) continue;
    const start = new Date(e.start);
    if (Number.isNaN(start.getTime())) continue;
    if (start.toDateString() !== now.toDateString()) continue;
    const minutesUntil = Math.ceil((start.getTime() - now.getTime()) / 60_000);
    if (minutesUntil <= 0 || minutesUntil > withinMin) continue;
    if (!best || minutesUntil < best.minutesUntil) best = { event: e, minutesUntil };
  }
  return best;
}

export interface RoutineNow {
  routine: Routine;
  /** Today's steps for this child, in routine order, skipped ones left out. */
  steps: ChoreInstance[];
  /** The first step still to do, or null when all are done or waiting. */
  next: ChoreInstance | null;
  /** The step after `next`, for "first … then …". */
  then: ChoreInstance | null;
  doneCount: number;
  totalCount: number;
  minutesLeft: number;
  bringItems: string[];
  upcoming: UpcomingEvent | null;
}

function stepOrder(chores: Map<string, Chore>) {
  return (a: ChoreInstance, b: ChoreInstance) => {
    const ca = chores.get(a.choreId);
    const cb = chores.get(b.choreId);
    const oa = ca?.routineOrder ?? Number.MAX_SAFE_INTEGER;
    const ob = cb?.routineOrder ?? Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return (ca?.title ?? '').localeCompare(cb?.title ?? '');
  };
}

/**
 * The routine on right now for one child, or null.
 *
 * `todayInstances` is that child's instances due today. A routine counts only
 * if it is active, its window contains `now`, and the child has at least one
 * step in it today; when windows overlap, the lower `order` wins. A routine
 * whose steps are all finished still returns (next = null) so the card can
 * say "done" until the window closes, rather than vanishing mid-celebration.
 */
export function routineNow(args: {
  routines: readonly Routine[];
  chores: readonly Chore[];
  todayInstances: readonly ChoreInstance[];
  events: readonly Event[];
  childId: string;
  now: Date;
}): RoutineNow | null {
  const { routines, chores, todayInstances, events, childId, now } = args;
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const candidates = routines
    .filter((r) => r.active && isInWindow(r, now))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

  for (const routine of candidates) {
    const steps = todayInstances
      .filter((i) => i.assigneeId === childId && i.status !== 'dismissed'
        && choreById.get(i.choreId)?.routineId === routine.id)
      .sort(stepOrder(choreById));
    if (steps.length === 0) continue;

    const finished = (i: ChoreInstance) => describeInstance(i, chores as Chore[]).bucket !== 'todo';
    const remaining = steps.filter((i) => !finished(i));
    return {
      routine,
      steps,
      next: remaining[0] ?? null,
      then: remaining[1] ?? null,
      doneCount: steps.length - remaining.length,
      totalCount: steps.length,
      minutesLeft: minutesLeftInWindow(routine, now),
      bringItems: normaliseBringItems(routine.bringItems),
      upcoming: nextEventFor(events, childId, now),
    };
  }
  return null;
}
