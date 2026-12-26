/**
 * Audit (Oct 2026): overlapping calls into the chore store. Findings H5 and H6
 * in CHORE_APP_DEEP_AUDIT.md.
 *
 * The game-time store was rebuilt in September so every transition decides
 * inside one IndexedDB transaction. The chore side still reads the in-memory
 * snapshot, awaits, then writes - the pattern that review found unsafe.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dbGetAll } from '../../src/db/indexedDB';
import { useChoreStore } from '../../src/store/choreStore';
import { A, S, at, boot, chore, freshDb, instancesOf, seed, todayOf } from './harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(2026, 10, 7, 9);
  await freshDb();
});
afterEach(() => { vi.useRealTimers(); });

describe('H5 - generateInstances overlapping itself or a completion', () => {
  it('two overlapping runs never leave the same instance in memory twice (H5)', async () => {
    await seed([chore('teeth'), chore('dishes')]);
    await S().loadAll();
    await Promise.all([S().generateInstances(), S().generateInstances()]);
    const ids = S().instances.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('control: on disk the overlap is harmless - ids are deterministic', async () => {
    await seed([chore('teeth'), chore('dishes')]);
    await S().loadAll();
    await Promise.all([S().generateInstances(), S().generateInstances()]);
    expect(await dbGetAll('choreInstances')).toHaveLength(2);
  });

  it('a chore finished while the overdue sweep is running stays finished (H5)', async () => {
    await seed([chore('teeth')]);
    at(2026, 10, 6, 9); await boot();                       // Tuesday's instance, left pending
    const tue = todayOf(A)[0];
    at(2026, 10, 7, 0, 0);
    await S().loadAll();
    // Midnight sweep starts; the child taps Tuesday's chore in the same moment.
    const sweep = S().generateInstances();
    const tap = S().updateInstance({ ...tue, status: 'done', completedAt: new Date().toISOString() });
    await Promise.all([sweep, tap]);

    const mem  = S().instances.find((i) => i.id === tue.id)!;
    const disk = (await dbGetAll('choreInstances')).find((i) => i.id === tue.id)!;
    expect([mem.status, disk.status]).toEqual(['done', 'done']);
  });
});

describe('H5b - a second tab with a stale copy', () => {
  // There is no cross-tab sync (no BroadcastChannel, no storage events -
  // confirmed in the browser: tab A still showed 2/3 after tab B made it 3/3).
  // So a tab left open all day carries a stale snapshot, and its midnight
  // sweep writes that snapshot back. The window is the whole day, not a tick.
  it('a chore finished in one tab is not reset to overdue by the other tab at midnight (H5)', async () => {
    await seed([chore('teeth', { points: 5 })]);
    await boot();
    const staleTabA = S().instances;                         // tab A loaded in the morning
    await S().updateInstance({ ...todayOf(A)[0], status: 'done', completedAt: new Date().toISOString() }); // tab B
    expect(S().getLedger(A).earned).toBe(5);

    useChoreStore.setState({ instances: staleTabA });         // tab A's memory never heard about it
    at(2026, 10, 8, 0, 0);
    await S().generateInstances();                            // tab A's midnight check

    await boot();                                             // any later reload reads disk
    expect(S().getLedger(A).earned).toBe(5);
  });
});

describe('H6 - double taps on extras', () => {
  it('a double tap on a once-a-day bonus job claims it once (H6)', async () => {
    await seed([chore('wash-car', { frequency: 'once', bonus: true, assigneeIds: [], bonusLimitPerDay: 1, points: 10 })]);
    await S().loadAll();
    await Promise.all([S().claimBonusChore('wash-car', A), S().claimBonusChore('wash-car', A)]);
    expect(instancesOf(A, 'wash-car')).toHaveLength(1);
  });

  it('a double tap on "Send" files one free-form extra, not two (H6)', async () => {
    await S().loadAll();
    await Promise.all([
      S().submitFreeformExtra(A, 'Helped carry shopping'),
      S().submitFreeformExtra(A, 'Helped carry shopping'),
    ]);
    expect(S().instances.filter((i) => i.assigneeId === A)).toHaveLength(1);
  });

  it('control: a double tap on a reward request is already guarded', async () => {
    await seed([chore('dishes', { points: 20 })]);
    await boot();
    await S().updateInstance({ ...todayOf(A)[0], status: 'done', completedAt: new Date().toISOString() });
    await S().addReward({ id: 'treat', title: 'Treat', pointCost: 10, icon: '🍦', active: true });
    const [r1, r2] = await Promise.all([S().requestReward('treat', A), S().requestReward('treat', A)]);
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
  });
});
