/**
 * Starter routines a parent previews and adjusts before anything is created
 * (Checkpoint 3: Morning and After school, then Bedtime and Leaving home).
 *
 * Each step becomes an ordinary chore in the routine, so points, approvals,
 * streaks and history all work exactly as they do for any chore, and nothing
 * here needs a schema change.
 */
import { generateId } from './utils';
import { isValidHm, normaliseBringItems } from './routineSchedule';
import type { Chore, Routine } from '../types';

export interface StarterStep {
  key: string;
  title: string;
  icon: string;
  points: number;
}

export interface StarterPack {
  key: 'morning' | 'after-school' | 'bedtime' | 'leaving-home';
  title: string;
  icon: string;
  blurb: string;
  startTime: string;
  endTime: string;
  /** Suggested days; the parent can change them in the preview. */
  weekDays: WeekDay[];
  steps: StarterStep[];
  bringItems: string[];
}

export type WeekDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const ALL_WEEK_DAYS: readonly WeekDay[] = [0, 1, 2, 3, 4, 5, 6];
const SCHOOL_DAYS: WeekDay[] = [1, 2, 3, 4, 5];

export const STARTER_PACKS: readonly StarterPack[] = [
  {
    key: 'morning',
    title: 'Morning',
    icon: '🌅',
    blurb: 'Up, dressed, fed and out of the door.',
    startTime: '06:30',
    endTime: '08:30',
    weekDays: SCHOOL_DAYS,
    steps: [
      { key: 'dressed',   title: 'Get dressed',     icon: '👕', points: 1 },
      { key: 'breakfast', title: 'Eat breakfast',   icon: '🥣', points: 1 },
      { key: 'teeth',     title: 'Brush teeth',     icon: '🪥', points: 1 },
      { key: 'shoes',     title: 'Shoes and coat on', icon: '👟', points: 1 },
      { key: 'bag',       title: 'Pack school bag', icon: '🎒', points: 1 },
    ],
    bringItems: ['Water bottle', 'Lunch', 'Homework folder'],
  },
  {
    key: 'after-school',
    title: 'After school',
    icon: '🏫',
    blurb: 'Unpack, refuel, homework, then free time.',
    startTime: '15:00',
    endTime: '17:30',
    weekDays: SCHOOL_DAYS,
    steps: [
      { key: 'unpack',   title: 'Unpack school bag',  icon: '🎒', points: 1 },
      { key: 'lunchbox', title: 'Lunchbox to the sink', icon: '🍱', points: 1 },
      { key: 'snack',    title: 'Have a snack',       icon: '🍎', points: 1 },
      { key: 'homework', title: 'Homework or reading', icon: '📚', points: 2 },
      { key: 'tidy',     title: 'Tidy up',            icon: '🧸', points: 1 },
    ],
    bringItems: [],
  },
  {
    key: 'bedtime',
    title: 'Bedtime',
    icon: '🌙',
    blurb: 'Wind down, wash up, story and lights out.',
    startTime: '19:00',
    endTime: '20:30',
    weekDays: [...ALL_WEEK_DAYS],
    steps: [
      { key: 'toys',    title: 'Toys away',          icon: '🧸', points: 1 },
      { key: 'bath',    title: 'Bath or wash',       icon: '🛁', points: 1 },
      { key: 'pyjamas', title: 'Pyjamas on',         icon: '👕', points: 1 },
      { key: 'teeth',   title: 'Brush teeth',        icon: '🪥', points: 1 },
      { key: 'clothes', title: "Lay out tomorrow's clothes", icon: '👖', points: 1 },
      { key: 'story',   title: 'Story or reading',   icon: '📖', points: 1 },
    ],
    bringItems: [],
  },
  {
    key: 'leaving-home',
    title: 'Leaving home',
    icon: '🚪',
    blurb: 'Ready at the door for a club, a visit or a trip out.',
    startTime: '09:00',
    endTime: '09:45',
    weekDays: [6],
    steps: [
      { key: 'toilet', title: 'Go to the toilet',     icon: '🚽', points: 1 },
      { key: 'shoes',  title: 'Shoes and coat on',    icon: '👟', points: 1 },
      { key: 'bag',    title: 'Grab your bag',        icon: '🎒', points: 1 },
      { key: 'door',   title: 'Wait by the door',     icon: '🚪', points: 1 },
    ],
    bringItems: ['Water bottle', 'Snack'],
  },
];

export function starterPack(key: StarterPack['key']): StarterPack {
  const pack = STARTER_PACKS.find((p) => p.key === key);
  if (!pack) throw new Error(`Unknown starter pack: ${key}`);
  return pack;
}

/** What the parent chose in the preview. */
export interface StarterChoice {
  title: string;
  stepKeys: string[];       // kept steps, in pack order
  assigneeIds: string[];    // at least one child
  weekDays: WeekDay[];      // at least one day
  startTime: string;
  endTime: string;
  bringItems: string[];
}

export function defaultChoice(pack: StarterPack, childIds: string[]): StarterChoice {
  return {
    title: pack.title,
    stepKeys: pack.steps.map((s) => s.key),
    assigneeIds: [...childIds],
    weekDays: [...pack.weekDays],
    startTime: pack.startTime,
    endTime: pack.endTime,
    bringItems: [...pack.bringItems],
  };
}

/** Valid, de-duplicated days in week order. */
export function normaliseWeekDays(days: readonly number[]): WeekDay[] {
  return ALL_WEEK_DAYS.filter((d) => days.includes(d));
}

/** Problems that stop creation, in plain words; empty when it can go ahead. */
export function validateChoice(choice: StarterChoice): string[] {
  const errors: string[] = [];
  if (!choice.title.trim()) errors.push('Give the routine a name.');
  if (choice.stepKeys.length === 0) errors.push('Keep at least one step.');
  if (choice.assigneeIds.length === 0) errors.push('Choose at least one child.');
  if (normaliseWeekDays(choice.weekDays).length === 0) errors.push('Choose at least one day.');
  if (!isValidHm(choice.startTime) || !isValidHm(choice.endTime)) errors.push('Set a start and an end time.');
  else if (!(choice.startTime < choice.endTime)) errors.push('The routine has to end after it starts.');
  return errors;
}

/**
 * The routine and its chores, ready to save. Pure: ids and timestamps come
 * from the arguments' clock so tests are deterministic.
 */
export function buildStarterRoutine(
  pack: StarterPack,
  choice: StarterChoice,
  opts: { parentId: string; nextOrder: number; now?: Date; id?: (prefix: string) => string },
): { routine: Routine; chores: Chore[] } {
  const now = (opts.now ?? new Date()).toISOString();
  const id = opts.id ?? generateId;
  const routine: Routine = {
    id: id('routine'),
    title: choice.title.trim().slice(0, 60),
    icon: pack.icon,
    order: opts.nextOrder,
    active: true,
    startTime: choice.startTime,
    endTime: choice.endTime,
    bringItems: normaliseBringItems(choice.bringItems),
    createdBy: opts.parentId,
    updatedAt: now,
  };
  const kept = pack.steps.filter((s) => choice.stepKeys.includes(s.key));
  const chores: Chore[] = kept.map((step, index) => ({
    id: id('chore'),
    title: step.title,
    icon: step.icon,
    assigneeIds: [...choice.assigneeIds],
    frequency: 'weekly',
    weekDays: normaliseWeekDays(choice.weekDays),
    points: step.points,
    requiresApproval: false,
    active: true,
    routineId: routine.id,
    routineOrder: index,
    createdBy: opts.parentId,
    updatedAt: now,
  }));
  return { routine, chores };
}
