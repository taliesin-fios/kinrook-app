/**
 * Realistic sample data for the KinRook family.
 * Family: Marcus & Diane Ravenwood + their 3 kids.
 * Used during development - call seedDatabase() once on first launch.
 */
import type {
  FamilyMember,
  Chore,
  ChoreInstance,
  Reward,
  Event,
} from '../types';
import { localDateStr } from '../lib/utils';
import { dbPutMany, dbGet, dbReplaceFamilyData, configGet, configSet } from './indexedDB';
import { ALLOWANCE_PAYOUTS_KEY } from '../lib/allowance';
import { EGGS_FOUND_CONFIG_KEY } from '../lib/eggPrefs';

const PIN_CONFIG_KEY = 'parentPinHash';

async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(pin);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ─── Members ──────────────────────────────────────────────────────────────────

export const seedMembers: FamilyMember[] = [
  {
    id: 'member-dad',
    name: 'Marcus',
    color: '#3b82f6',
    icon: '👨',
    role: 'parent',
    // PIN "1234" - seeded as placeholder; real PIN is set via PinGate on first run
    pinHash: undefined,
    createdAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'member-mom',
    name: 'Diane',
    color: '#8b5cf6',
    icon: '👩',
    role: 'parent',
    pinHash: undefined,
    createdAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'member-kid-1',
    name: 'Edgar',
    color: '#f97316',
    icon: '🦊',
    role: 'child',
    createdAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'member-kid-2',
    name: 'Lenore',
    color: '#ec4899',
    icon: '🦋',
    role: 'child',
    createdAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'member-kid-3',
    name: 'Hugin',
    color: '#22c55e',
    icon: '🐢',
    role: 'child',
    createdAt: '2025-09-01T00:00:00Z',
  },
];

// ─── Chores ───────────────────────────────────────────────────────────────────

export const seedChores: Chore[] = [
  {
    id: 'chore-dishes',
    title: 'Clear & rinse dishes after dinner',
    icon: '🍽️',
    assigneeIds: ['member-kid-1', 'member-kid-2'],
    frequency: 'daily',
    points: 1,
    requiresApproval: false,
    active: true,
    createdBy: 'member-dad',
    updatedAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'chore-trash',
    title: 'Take out the trash',
    icon: '🗑️',
    assigneeIds: ['member-kid-1'],
    frequency: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    points: 1,
    requiresApproval: false,
    active: true,
    createdBy: 'member-dad',
    updatedAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'chore-laundry',
    title: 'Put away clean laundry',
    icon: '👕',
    assigneeIds: ['member-kid-2', 'member-kid-3'],
    frequency: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=SA',
    points: 1,
    requiresApproval: true,
    active: true,
    createdBy: 'member-mom',
    updatedAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'chore-vacuum',
    title: 'Vacuum the living room',
    icon: '🌀',
    assigneeIds: ['member-kid-3'],
    frequency: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=SA',
    points: 1,
    requiresApproval: true,
    active: true,
    createdBy: 'member-mom',
    updatedAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'chore-feed-dog',
    title: 'Feed & water Biscuit (the dog)',
    icon: '🐕',
    assigneeIds: ['member-kid-1', 'member-kid-2', 'member-kid-3'],
    frequency: 'daily',
    points: 1,
    requiresApproval: false,
    active: true,
    createdBy: 'member-mom',
    updatedAt: '2025-09-01T00:00:00Z',
  },
  {
    id: 'chore-bedroom',
    title: 'Tidy bedroom before school',
    icon: '🛏️',
    assigneeIds: ['member-kid-1', 'member-kid-2', 'member-kid-3'],
    frequency: 'daily',
    points: 1,
    requiresApproval: false,
    active: true,
    createdBy: 'member-dad',
    updatedAt: '2025-09-01T00:00:00Z',
  },
];

// ─── Today's chore instances (relative to first run) ──────────────────────────

const today = localDateStr();
const yesterday = localDateStr(new Date(Date.now() - 86_400_000));

export const seedChoreInstances: ChoreInstance[] = [
  {
    id: 'ci-dishes-edgar-today',
    choreId: 'chore-dishes',
    dueDate: today,
    assigneeId: 'member-kid-1',
    status: 'pending',
  },
  {
    id: 'ci-dishes-lenore-today',
    choreId: 'chore-dishes',
    dueDate: today,
    assigneeId: 'member-kid-2',
    status: 'done',
    completedAt: new Date().toISOString(),
  },
  {
    id: 'ci-feed-edgar-today',
    choreId: 'chore-feed-dog',
    dueDate: today,
    assigneeId: 'member-kid-1',
    status: 'done',
    completedAt: new Date().toISOString(),
  },
  {
    id: 'ci-feed-lenore-today',
    choreId: 'chore-feed-dog',
    dueDate: today,
    assigneeId: 'member-kid-2',
    status: 'pending',
  },
  {
    id: 'ci-feed-hugin-today',
    choreId: 'chore-feed-dog',
    dueDate: today,
    assigneeId: 'member-kid-3',
    status: 'pending',
  },
  {
    id: 'ci-bedroom-edgar-today',
    choreId: 'chore-bedroom',
    dueDate: today,
    assigneeId: 'member-kid-1',
    status: 'pending',
  },
  {
    id: 'ci-bedroom-lenore-today',
    choreId: 'chore-bedroom',
    dueDate: today,
    assigneeId: 'member-kid-2',
    status: 'done',
    completedAt: new Date().toISOString(),
  },
  {
    id: 'ci-bedroom-hugin-today',
    choreId: 'chore-bedroom',
    dueDate: today,
    assigneeId: 'member-kid-3',
    status: 'overdue',
  },
  // Yesterday's dishes - overdue for Edgar
  {
    id: 'ci-dishes-edgar-yesterday',
    choreId: 'chore-dishes',
    dueDate: yesterday,
    assigneeId: 'member-kid-1',
    status: 'overdue',
  },
];

// ─── Rewards ──────────────────────────────────────────────────────────────────

export const seedRewards: Reward[] = [
  {
    id: 'reward-screen-time',
    title: '30 min extra screen time',
    pointCost: 5,
    icon: '📱',
    active: true,
  },
  {
    id: 'reward-game-time',
    title: '1 hr video games',
    pointCost: 7,
    icon: '🎮',
    active: true,
  },
  {
    id: 'reward-ice-cream',
    title: 'Ice cream trip',
    pointCost: 10,
    icon: '🍦',
    active: true,
  },
  {
    id: 'reward-movie-night',
    title: 'Movie night pick',
    pointCost: 15,
    icon: '🎬',
    active: true,
  },
  {
    id: 'reward-sleepover',
    title: 'Weekend sleepover',
    pointCost: 25,
    icon: '🌙',
    active: true,
  },
];

// ─── Sample events (next 7 days) ──────────────────────────────────────────────

function daysFromNow(n: number, hour = 0, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export const seedEvents: Event[] = [
  {
    id: 'event-soccer',
    title: "Edgar's Soccer Practice",
    start: daysFromNow(1, 16, 0),
    end: daysFromNow(1, 17, 30),
    allDay: false,
    memberIds: ['member-kid-1', 'member-dad'],
    notes: "Bring orange slices - it's Edgar's snack week",
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'event-dentist',
    title: 'Dentist - Lenore & Hugin',
    start: daysFromNow(2, 10, 0),
    end: daysFromNow(2, 11, 30),
    allDay: false,
    memberIds: ['member-kid-2', 'member-kid-3', 'member-mom'],
    notes: 'Bring insurance card',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'event-school-play',
    title: "Lenore's School Play",
    start: daysFromNow(3, 18, 30),
    end: daysFromNow(3, 20, 0),
    allDay: false,
    memberIds: ['member-kid-2', 'member-dad', 'member-mom'],
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'event-library',
    title: 'Library Book Return',
    start: daysFromNow(4, 0, 0),
    end: daysFromNow(4, 0, 0),
    allDay: true,
    memberIds: ['member-kid-1', 'member-kid-3'],
    notes: 'Edgar has 3 books, Hugin has 2',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'event-family-dinner',
    title: 'Sunday Family Dinner @ Grandma Ruth\'s',
    start: daysFromNow(6, 17, 0),
    end: daysFromNow(6, 20, 0),
    allDay: false,
    memberIds: ['member-dad', 'member-mom', 'member-kid-1', 'member-kid-2', 'member-kid-3'],
    notes: 'Marcus bringing the potato salad',
    updatedAt: new Date().toISOString(),
  },
];

// ─── Starter chores & rewards (used during onboarding) ───────────────────────

export interface StarterChore {
  id: string;
  title: string;
  frequency: 'daily' | 'weekly';
  points: number;
  icon: string;
}

export interface StarterReward {
  id: string;
  title: string;
  pointCost: number;
  icon: string;
}

export const STARTER_CHORES: StarterChore[] = [
  { id: 'sc-make-bed',    title: 'Make bed',                frequency: 'daily',  points: 1, icon: '🛏️' },
  { id: 'sc-dishes',      title: 'Wash dishes',             frequency: 'daily',  points: 1, icon: '🍽️' },
  { id: 'sc-tidy-room',   title: 'Tidy bedroom',            frequency: 'daily',  points: 1, icon: '🧹' },
  { id: 'sc-homework',    title: 'Do homework',             frequency: 'daily',  points: 2, icon: '📚' },
  { id: 'sc-feed-pet',    title: 'Feed pet',                frequency: 'daily',  points: 1, icon: '🐾' },
  { id: 'sc-trash',       title: 'Take out trash',          frequency: 'weekly', points: 1, icon: '🗑️' },
  { id: 'sc-vacuum',      title: 'Vacuum',                  frequency: 'weekly', points: 1, icon: '🌀' },
  { id: 'sc-laundry',     title: 'Put away laundry',        frequency: 'weekly', points: 2, icon: '👕' },
];

export const STARTER_REWARDS: StarterReward[] = [
  { id: 'sr-screen-time', title: '30 min extra screen time', pointCost: 5,  icon: '📱' },
  { id: 'sr-video-games', title: '1 hr video games',         pointCost: 7,  icon: '🎮' },
  { id: 'sr-ice-cream',   title: 'Ice cream trip',           pointCost: 10, icon: '🍦' },
  { id: 'sr-movie-night', title: 'Movie night pick',         pointCost: 15, icon: '🎬' },
  { id: 'sr-stay-up',     title: 'Stay up 30 min late',      pointCost: 8,  icon: '🌙' },
  { id: 'sr-sleepover',   title: 'Friend sleepover',         pointCost: 25, icon: '🏕️' },
];

/**
 * Insert selected starter chores from the onboarding pick-list.
 * Assigns each chore to all provided child IDs.
 */
export async function insertStarterChores(
  choreIds: string[],
  childIds: string[],
  parentId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const chores: Chore[] = STARTER_CHORES
    .filter((sc) => choreIds.includes(sc.id))
    .map((sc) => ({
      id: sc.id,
      title: sc.title,
      icon: sc.icon,
      assigneeIds: childIds,
      frequency: sc.frequency,
      points: sc.points,
      requiresApproval: false,
      active: true,
      createdBy: parentId,
      updatedAt: now,
      // Onboarding can finish mid-week: no starter chore is late on day one.
      scheduledFrom: localDateStr(),
    }));
  if (chores.length > 0) await dbPutMany('chores', chores);
}

/**
 * Insert selected starter rewards from the onboarding pick-list.
 */
export async function insertStarterRewards(rewardIds: string[]): Promise<void> {
  const rewards: Reward[] = STARTER_REWARDS
    .filter((sr) => rewardIds.includes(sr.id))
    .map((sr) => ({
      id: sr.id,
      title: sr.title,
      pointCost: sr.pointCost,
      icon: sr.icon,
      active: true,
    }));
  if (rewards.length > 0) await dbPutMany('rewards', rewards);
}

// ─── Seed runner ──────────────────────────────────────────────────────────────

/**
 * Called on every app boot. Initialises the IndexedDB schema by performing
 * a no-op read (which triggers the upgrade handler if needed).
 * Does NOT pre-populate any family data - the onboarding wizard handles that
 * on first launch, and resetDatabase() handles the "reset to sample" flow.
 */
export async function seedDatabase(): Promise<void> {
  // Trigger DB open / schema upgrade without inserting any data.
  await dbGet('familyMembers', '__init__');
}

/**
 * Replaces the family with the sample Ravenwood family.
 *
 * One transaction, through the same dbReplaceFamilyData a backup import
 * uses: it used to clear the family and then write the sample in five more,
 * so a write that failed partway left the device with no family at all.
 *
 * Preferences (zoom, theme, chore rules) and the PIN are kept, as the screen
 * promises. Family RECORDS kept in appConfig are not: the allowance payout
 * log and found eggs belong to the members being replaced, exactly as
 * choreStore.purgeMember treats them for one member. Kept, the old family's
 * payment history rode along into the sample family's backups, and a second
 * reset showed the sample children as already paid.
 */
export async function resetDatabase(): Promise<void> {
  await dbReplaceFamilyData(
    {
      familyMembers: seedMembers,
      chores: seedChores,
      choreInstances: seedChoreInstances,
      rewards: seedRewards,
      events: seedEvents,
    },
    [],
    { [ALLOWANCE_PAYOUTS_KEY]: '[]', [EGGS_FOUND_CONFIG_KEY]: '{}' },
  );

  const existingPin = await configGet(PIN_CONFIG_KEY);
  if (!existingPin) {
    await configSet(PIN_CONFIG_KEY, await hashPin('0000'));
  }

  console.info('[KinRook] Database reset to sample data.');
}
