/**
 * Rooklet, the family's shared rook (Checkpoint 5: cooperative motivation).
 *
 * The household looks after one Rooklet together. It reacts to the whole
 * family's progress today, never to one child's, and it has no way to be
 * hurt: there is no hunger, decay, sadness or "failed" pose, and a missed day
 * costs nothing. It only ever gets happier as the family does more. Family
 * wins are counted, never streaks that can be broken.
 *
 * Pure functions here; the sprite component draws the result.
 */
import { isChoreWork } from './choreStatus';
import type { ChoreInstance } from '../types';

export type RookletMood = 'resting' | 'waiting' | 'cheering' | 'celebrating';

/** Rows of public/rooklet/rooklet.webp (6 columns, 96x104 cells). */
export const ROOKLET_SPRITE = {
  src: '/rooklet/rooklet.webp',
  cellWidth: 96,
  cellHeight: 104,
  columns: 6,
  rows: {
    resting:     { row: 0, frames: 6, seconds: 2.4 },   // idle: breathing, blinking
    cheering:    { row: 1, frames: 4, seconds: 1.2 },   // waving
    celebrating: { row: 2, frames: 5, seconds: 1.0 },   // jumping
    waiting:     { row: 3, frames: 6, seconds: 2.4 },   // waiting, attentive
  },
} as const;

/** Chores that count towards today's family progress: real work, not skipped. */
export function countsTowardsQuest(inst: ChoreInstance): boolean {
  return isChoreWork(inst) && inst.status !== 'dismissed';
}

export interface FamilyProgress {
  done: number;
  total: number;
}

export function familyProgress(instances: readonly ChoreInstance[], dateStr: string): FamilyProgress {
  const today = instances.filter((i) => i.dueDate === dateStr && countsTowardsQuest(i));
  return { done: today.filter((i) => i.status === 'done').length, total: today.length };
}

export function rookletMood({ done, total }: FamilyProgress): RookletMood {
  if (total === 0) return 'resting';
  if (done === 0) return 'waiting';
  if (done >= total) return 'celebrating';
  return 'cheering';
}

/** What Rooklet "says": short, warm, about the family, never about one child. */
export function rookletLine({ done, total }: FamilyProgress): string {
  const mood = rookletMood({ done, total });
  switch (mood) {
    case 'resting':     return 'Nothing on today. Rooklet is having a rest.';
    case 'waiting':     return 'Rooklet is ready when you are.';
    case 'celebrating': return 'Everyone pitched in. Rooklet is so proud of this family!';
    case 'cheering': {
      const left = total - done;
      return left === 1 ? 'One more job and the family quest is done!' : `${left} jobs to go. Rooklet is cheering you on!`;
    }
  }
}

/** Spoken when the family finishes, for screen readers. */
export const ROOKLET_CELEBRATION = 'Family quest complete! Rooklet is celebrating.';

/** YYYY-MM-DD for the local day `offset` days before `dateStr`. */
function shiftDate(dateStr: string, offset: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d - offset, 12);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

export interface WinDay {
  date: string;
  /** True when the family had chores that day and finished every one. */
  won: boolean;
  /** True when there was nothing to do: neither a win nor a miss. */
  empty: boolean;
}

/**
 * The last `days` days, oldest first, ending today. A day with chores left
 * undone is simply not a win: it is drawn the same as an empty day, so the
 * history only ever shows what went right.
 */
export function familyWins(instances: readonly ChoreInstance[], todayStr: string, days = 7): WinDay[] {
  const out: WinDay[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = shiftDate(todayStr, offset);
    const { done, total } = familyProgress(instances, date);
    out.push({ date, won: total > 0 && done >= total, empty: total === 0 });
  }
  return out;
}
