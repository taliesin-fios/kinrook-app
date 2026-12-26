/**
 * Shared set-up for the October 2026 deep audit (CHORE_APP_DEEP_AUDIT.md).
 *
 * Not a test file itself - vitest only collects *.test.ts. Every audit test
 * runs against fake-indexeddb with only `Date` faked, the same way
 * tests/familyWeek.test.ts does it, because fake-indexeddb schedules its
 * callbacks on real timers and faking those would deadlock every await.
 *
 * Tests marked `it.fails` assert the CORRECT behaviour for a defect the audit
 * confirmed. They pass while the bug exists and start failing once it is
 * fixed - at which point drop `.fails` and keep the test as a regression
 * guard.
 */
import { vi } from 'vitest';
import { deleteDB } from 'idb';
import { useChoreStore } from '../../src/store/choreStore';
import { useGameTimeStore } from '../../src/store/gameTimeStore';
import { __resetDbSingleton, dbPut } from '../../src/db/indexedDB';
import { localDateStr } from '../../src/lib/utils';
import type { Chore, ChoreInstance, Reward } from '../../src/types';

export const PARENT = 'parent-1';
export const A = 'kid-a';
export const B = 'kid-b';
export const C = 'kid-c';

export const S = () => useChoreStore.getState();

export function chore(id: string, over: Partial<Chore> = {}): Chore {
  return {
    id, title: `Chore ${id}`, assigneeIds: [A], frequency: 'daily', points: 5,
    requiresApproval: false, active: true, createdBy: PARENT,
    updatedAt: '2026-01-01T00:00:00.000Z', ...over,
  };
}

export function reward(id: string, pointCost: number, over: Partial<Reward> = {}): Reward {
  return { id, title: `Reward ${id}`, pointCost, icon: '🎁', active: true, ...over };
}

/** Put the system clock at a local wall-clock time. Month is 1-based. */
export function at(y: number, m: number, d: number, h = 9, min = 0): void {
  vi.setSystemTime(new Date(y, m - 1, d, h, min));
}

/** Wipe the database and every in-memory copy. Call with Date already faked. */
export async function freshDb(): Promise<void> {
  __resetDbSingleton();
  await deleteDB('kinrook');
  __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
  useChoreStore.setState({
    chores: [], instances: [], rewards: [], redemptions: [], routines: [],
    requireApprovalDefault: false,
  });
  useGameTimeStore.setState({ entries: [], sessions: [], loaded: false });
}

export async function seed(chores: Chore[], rewards: Reward[] = []): Promise<void> {
  for (const c of chores) await dbPut('chores', c);
  for (const r of rewards) await dbPut('rewards', r);
}

/** A cold start: memory dropped, stores reloaded from IndexedDB, then generation - as App.tsx boot does. */
export async function boot(): Promise<void> {
  useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [], routines: [] });
  await S().loadAll();
  await S().generateInstances();
}

/** What App.tsx's once-a-minute date check does on a new day - no reload. */
export async function midnightTick(): Promise<void> {
  await S().generateInstances();
}

export function instancesOf(memberId: string, choreId?: string): ChoreInstance[] {
  return S().instances.filter(
    (i) => i.assigneeId === memberId && (choreId === undefined || i.choreId === choreId)
  );
}

export function todayOf(memberId: string, choreId?: string): ChoreInstance[] {
  const today = localDateStr();
  return instancesOf(memberId, choreId).filter((i) => i.dueDate === today);
}

/** Tap a chore done, exactly as ChoresScreen.handleTap writes it. */
export async function complete(inst: ChoreInstance): Promise<void> {
  await S().updateInstance({ ...inst, status: 'done', completedAt: new Date().toISOString() });
}

export async function completeToday(memberId: string, choreId?: string): Promise<void> {
  for (const inst of todayOf(memberId, choreId).filter((i) => i.status === 'pending')) {
    await complete(inst);
  }
}
