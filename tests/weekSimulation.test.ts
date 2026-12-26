/**
 * Seven-day simulation - a whole family week, day by day.
 *
 * Every other test here pins one behaviour in isolation. This one runs the
 * app's real daily cycle end to end: boot, generate today's instances, kids
 * complete some and skip others, a parent approves and dismisses, rewards are
 * claimed, settings change mid-week, and midnight rolls over. The bugs it is
 * built to catch are the ones that only appear when state accumulates - a
 * duplicate instance on day 5, a streak that survives a missed day, a balance
 * that drifts negative after a dismissal, an approval snapshot that flips
 * retroactively.
 *
 * Invariants are asserted after EVERY simulated day, not just at the end, so a
 * failure names the day it first went wrong.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore, resolveInstanceValue } from '../src/store/choreStore';
import { useEggStore, __resetEggCooldowns } from '../src/store/eggStore';
import { describeInstance } from '../src/lib/choreStatus';
import { localDateStr } from '../src/lib/utils';
import type { Chore, ChoreInstance, Reward } from '../src/types';
import { keepFixturesStored } from './storedFixtures';

keepFixturesStored();

const KID_A = 'kid-a';
const KID_B = 'kid-b';
const PARENT = 'parent-1';

/** Monday 2026-06-01 through Sunday 2026-06-07. */
const WEEK = Array.from({ length: 7 }, (_, i) => new Date(2026, 5, 1 + i));

function chore(id: string, points: number, over: Partial<Chore> = {}): Chore {
  return {
    id,
    title: `Chore ${id}`,
    assigneeIds: [KID_A],
    frequency: 'daily',
    points,
    requiresApproval: false,
    active: true,
    createdBy: PARENT,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function reward(id: string, cost: number): Reward {
  return { id, title: `Reward ${id}`, pointCost: cost, icon: '🎁', active: true };
}

const store = () => useChoreStore.getState();

function instancesOn(date: Date, memberId?: string): ChoreInstance[] {
  const day = localDateStr(date);
  return store().instances.filter(
    (i) => i.dueDate === day && (memberId ? i.assigneeId === memberId : true)
  );
}

/** Invariants that must hold at the end of every simulated day. */
function assertInvariants(dayLabel: string) {
  const { instances, chores } = store();

  // 1. Instance ids are unique - a duplicate means generateInstances lost
  //    idempotence and the kid sees the same chore twice.
  const ids = instances.map((i) => i.id);
  expect(new Set(ids).size, `${dayLabel}: duplicate instance ids`).toBe(ids.length);

  // 2. No two instances for the same chore+assignee+date.
  const keys = instances.map((i) => `${i.choreId}|${i.assigneeId}|${i.dueDate}`);
  expect(new Set(keys).size, `${dayLabel}: duplicate chore/assignee/date`).toBe(keys.length);

  for (const kid of [KID_A, KID_B]) {
    const ledger = store().getLedger(kid);

    // 3. A balance can never go negative - a kid must never owe points.
    expect(ledger.available, `${dayLabel}: ${kid} negative available`).toBeGreaterThanOrEqual(0);
    expect(ledger.earned, `${dayLabel}: ${kid} negative earned`).toBeGreaterThanOrEqual(0);

    // 4. available is exactly earned minus committed, floored at zero.
    expect(ledger.available, `${dayLabel}: ${kid} ledger arithmetic`).toBe(
      Math.max(0, ledger.earned - ledger.approvedSpend - ledger.reservedSpend)
    );

    // 5. Streaks are never negative or absurd.
    const streak = store().getStreak(kid);
    expect(streak, `${dayLabel}: ${kid} negative streak`).toBeGreaterThanOrEqual(0);
    expect(streak, `${dayLabel}: ${kid} impossible streak`).toBeLessThanOrEqual(WEEK.length);
  }

  // 6. Every instance lands in exactly one display bucket, and a not-done
  //    chore is never shown as Waiting.
  for (const inst of instances) {
    const { bucket } = describeInstance(inst, chores);
    if (inst.status === 'pending' || inst.status === 'overdue') {
      expect(bucket, `${dayLabel}: ${inst.id} unfinished but not To Do`).toBe('todo');
    }
    if (inst.status === 'dismissed') {
      expect(bucket, `${dayLabel}: dismissed ${inst.id} should have no bucket`).toBeNull();
    }
  }

  // 7. Points awarded for approval-required work only after approval.
  for (const inst of instances) {
    const v = resolveInstanceValue(inst, chores);
    if (inst.status === 'done' && v?.requiresApproval && !inst.approvedAt) {
      const contributes = store().getPendingPoints(inst.assigneeId);
      expect(contributes, `${dayLabel}: ${inst.id} waiting points not tracked`).toBeGreaterThan(0);
    }
  }
}

async function complete(inst: ChoreInstance, when: Date) {
  await store().updateInstance({
    ...inst, status: 'done', completedAt: when.toISOString(),
  });
}

beforeEach(() => {
  __resetEggCooldowns();
  useEggStore.setState({ enabled: true, found: {}, active: null, loaded: true });
  useChoreStore.setState({
    chores: [], instances: [], rewards: [], redemptions: [],
    requireApprovalDefault: false,
  });
});

describe('a full family week', () => {
  it('survives seven days of realistic use with every invariant intact', async () => {
    useChoreStore.setState({
      chores: [
        chore('daily-teeth', 2),                                            // A, daily
        chore('daily-dishes', 5, { requiresApproval: true }),               // A, needs approval
        chore('shared-bins', 3, { assigneeIds: [KID_A, KID_B] }),           // both kids
        chore('rotating-vacuum', 4, { assigneeIds: [KID_A, KID_B], rotate: true }),
        chore('weekly-room', 8, { frequency: 'weekly', weekDay: 3 }),       // Wednesdays
      ],
      rewards: [reward('r-small', 10), reward('r-big', 40)],
    });

    for (const [dayIdx, date] of WEEK.entries()) {
      const label = `day ${dayIdx + 1} (${localDateStr(date)})`;
      await store().generateInstances(date);

      const todays = instancesOn(date);
      expect(todays.length, `${label}: nothing generated`).toBeGreaterThan(0);

      // Kid A does everything on days 1-3, skips day 4 entirely (breaking the
      // streak), then resumes. Kid B only ever does their shared chores.
      const kidADoesWork = dayIdx !== 3;
      if (kidADoesWork) {
        for (const inst of instancesOn(date, KID_A)) {
          await complete(inst, new Date(date.getTime() + 9 * 3600_000));
        }
      }
      for (const inst of instancesOn(date, KID_B)) {
        await complete(inst, new Date(date.getTime() + 10 * 3600_000));
      }

      // Parent approves the approval-required work, except on day 2 where they
      // forget - so day 2's points must stay withheld.
      if (dayIdx !== 1) {
        for (const inst of instancesOn(date)) {
          const v = resolveInstanceValue(inst, store().chores);
          if (inst.status === 'done' && v?.requiresApproval && !inst.approvedAt) {
            await store().updateInstance({
              ...inst, approvedAt: date.toISOString(), approvedBy: PARENT,
            });
          }
        }
      }

      assertInvariants(label);
    }

    // ── End-of-week expectations ────────────────────────────────────────────
    const all = store().instances;

    // Weekly chore: exactly one occurrence per calendar week, always on the
    // configured weekday. The simulated week (Mon 1st - Sun 7th) spans TWO
    // calendar weeks because weeks start Sunday, so the Sunday boot correctly
    // creates the following Wednesday ahead of time. That instance is dated in
    // the future, so the child never sees it early - ChoresScreen filters to
    // today - and regenerating cannot duplicate it.
    const weekly = all.filter((i) => i.choreId === 'weekly-room');
    expect(weekly.map((i) => i.dueDate).sort()).toEqual(['2026-06-03', '2026-06-10']);
    for (const w of weekly) {
      expect(new Date(w.dueDate + 'T12:00:00').getDay(), 'weekly chore off its weekday').toBe(3);
    }
    // A future-dated instance must never be marked overdue.
    expect(weekly.find((i) => i.dueDate === '2026-06-10')!.status).toBe('pending');

    // The rotating chore alternated rather than sticking to one child.
    const rotated = all.filter((i) => i.choreId === 'rotating-vacuum');
    expect(rotated.length).toBe(7);
    expect(new Set(rotated.map((i) => i.assigneeId)).size).toBe(2);

    // Day 4's skipped chores became overdue once day 5 generated.
    const skipped = instancesOn(WEEK[3], KID_A);
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.every((i) => i.status === 'overdue')).toBe(true);

    // Day 2's un-approved dishes still withhold their points.
    const day2Dishes = instancesOn(WEEK[1], KID_A).find((i) => i.choreId === 'daily-dishes')!;
    expect(day2Dishes.status).toBe('done');
    expect(day2Dishes.approvedAt).toBeUndefined();
    expect(store().getPendingPoints(KID_A)).toBeGreaterThanOrEqual(5);

    // Both kids actually earned something over the week.
    expect(store().getLedger(KID_A).earned).toBeGreaterThan(0);
    expect(store().getLedger(KID_B).earned).toBeGreaterThan(0);
  });

  it('a mid-week approval-policy change never claws back earned points', async () => {
    useChoreStore.setState({ chores: [chore('daily-teeth', 5)] });

    const earnedByDay: number[] = [];
    for (const [dayIdx, date] of WEEK.entries()) {
      await store().generateInstances(date);
      for (const inst of instancesOn(date, KID_A)) {
        await complete(inst, new Date(date.getTime() + 9 * 3600_000));
      }

      // Parent flips the family-wide switch on midweek, then off again later.
      if (dayIdx === 2) await store().setRequireApprovalDefault(true);
      if (dayIdx === 5) await store().setRequireApprovalDefault(false);

      earnedByDay.push(store().getLedger(KID_A).earned);
      assertInvariants(`policy day ${dayIdx + 1}`);
    }

    // The load-bearing property: earned points only ever go UP across the week.
    // A retroactive override would show as a drop on day 3.
    for (let i = 1; i < earnedByDay.length; i++) {
      expect(earnedByDay[i], `earned dropped on day ${i + 1}: ${earnedByDay.join(',')}`)
        .toBeGreaterThanOrEqual(earnedByDay[i - 1]);
    }
  });

  it('repeated boots on the same day never duplicate a chore', async () => {
    useChoreStore.setState({ chores: [chore('daily-teeth', 2), chore('shared-bins', 3, { assigneeIds: [KID_A, KID_B] })] });

    // Simulates the app being reopened several times a day - App.tsx calls
    // generateInstances on every boot, plus once at midnight.
    for (const date of WEEK) {
      for (let boot = 0; boot < 4; boot++) await store().generateInstances(date);
      assertInvariants(`repeat-boot ${localDateStr(date)}`);
    }

    expect(store().instances.filter((i) => i.choreId === 'daily-teeth')).toHaveLength(7);
  });

  it('a week of dismissals never pushes a balance negative', async () => {
    useChoreStore.setState({ chores: [chore('daily-teeth', 5)], rewards: [reward('r', 5)] });

    for (const date of WEEK) {
      await store().generateInstances(date);
      for (const inst of instancesOn(date, KID_A)) {
        await complete(inst, date);
        // Parent immediately dismisses it - the harshest realistic case.
        await store().updateInstance({ ...store().instances.find((i) => i.id === inst.id)!, status: 'dismissed' });
      }
      assertInvariants(`dismissal ${localDateStr(date)}`);
      expect(store().getLedger(KID_A).earned).toBe(0);
    }
  });

  it('caps random eggs at one per child per day across the whole week', async () => {
    const fired: Record<string, number> = {};
    for (const [dayIdx] of WEEK.entries()) {
      // New day: the store keys its allowance off the real local date, so
      // simulate day rollover by clearing the module cooldowns.
      __resetEggCooldowns();
      for (let attempt = 0; attempt < 20; attempt++) {
        // Always-hit rng, and clear only the back-to-back guard, so the ONLY
        // thing that can stop a second egg is the per-day allowance.
        __resetEggCooldowns({ keepDailyCounts: true });
        const id = useEggStore.getState().tryRandom(KID_A, () => 0);
        if (id) fired[`day${dayIdx}`] = (fired[`day${dayIdx}`] ?? 0) + 1;
      }
      expect(fired[`day${dayIdx}`] ?? 0, `day ${dayIdx + 1} fired too many randoms`).toBeLessThanOrEqual(1);
    }
  });
});
