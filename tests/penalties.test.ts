/**
 * Point deductions.
 *
 * Stored as ordinary chore instances carrying a negative pointValue, on a
 * hidden system chore. That is what lets every points consumer stay unchanged -
 * they all already sum resolveInstanceValue over done instances. The price is
 * that a negative number now flows through machinery written when points could
 * only go up, so most of this file is about the places that assumption used to
 * hide.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { describeInstance, isChoreWork } from '../src/lib/choreStatus';
import { weeklyEarnedPoints } from '../src/lib/leaderboard';
import { PENALTY_CHORE_ID, DEFAULT_PENALTIES_ENABLED } from '../src/lib/penaltyPrefs';
import { BONUS_CHORE_ID } from '../src/lib/systemChores';
import { localDateStr } from '../src/lib/utils';
import type { Chore, ChoreInstance, RewardRedemption } from '../src/types';
import { keepFixturesStored } from './storedFixtures';

keepFixturesStored();

const KID = 'member-kid-1';
const PARENT = 'member-parent-1';
const today = localDateStr();

function chore(over: Partial<Chore> = {}): Chore {
  return {
    id: 'chore-dishes', title: 'Dishes', assigneeIds: [KID],
    frequency: 'daily', points: 10, requiresApproval: false, active: true,
    createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function done(over: Partial<ChoreInstance> = {}): ChoreInstance {
  return {
    id: 'ci-1', choreId: 'chore-dishes', dueDate: today, assigneeId: KID,
    status: 'done', completedAt: new Date().toISOString(),
    pointValue: 10, approvalRequired: false, choreTitle: 'Dishes',
    ...over,
  };
}

function redemption(over: Partial<RewardRedemption> = {}): RewardRedemption {
  return {
    id: 'r-1', rewardId: 'rw-1', memberId: KID, pointsSpent: 3,
    status: 'pending', requestedAt: '2026-09-01T10:00:00.000Z',
    ...over,
  };
}

function seed(instances: ChoreInstance[], redemptions: RewardRedemption[] = []) {
  useChoreStore.setState({ chores: [chore()], instances, rewards: [], redemptions });
}

describe('applying a deduction', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('is off by default - a chore app that can dock points is a different thing to live with', () => {
    expect(DEFAULT_PENALTIES_ENABLED).toBe(false);
  });

  it('subtracts from the balance', async () => {
    seed([done()]);
    await useChoreStore.getState().applyPenalty(KID, 4, 'Left the bike out', PARENT);
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(6);
  });

  it('stores the amount negated, already approved, with the reason as its title', async () => {
    seed([done()]);
    const inst = await useChoreStore.getState().applyPenalty(KID, 5, '  Left the bike out  ', PARENT);
    expect(inst!.pointValue).toBe(-5);
    expect(inst!.choreTitle).toBe('Left the bike out');
    expect(inst!.approvedAt).toBeTruthy();
    expect(inst!.approvalRequired).toBe(false);
    expect(inst!.id.startsWith('cp-')).toBe(true);
  });

  it('clamps the amount and refuses an empty reason - a deduction a child cannot understand is just a punishment', async () => {
    seed([done({ pointValue: 2000 })]);
    expect(await useChoreStore.getState().applyPenalty(KID, 5, '   ')).toBeNull();
    const a = await useChoreStore.getState().applyPenalty(KID, -3, 'x');
    expect(a!.pointValue).toBe(-1);
    const b = await useChoreStore.getState().applyPenalty(KID, 1e6, 'y');
    expect(b!.pointValue).toBe(-999);
  });

  it('the weekly leaderboard agrees with the ledger', async () => {
    seed([done()]);
    await useChoreStore.getState().applyPenalty(KID, 4, 'Left the bike out', PARENT);
    const { instances, chores } = useChoreStore.getState();
    expect(weeklyEarnedPoints(KID, instances, chores, '2000-01-01', today))
      .toBe(useChoreStore.getState().getLedger(KID).earned);
  });

  it('does not count towards points waiting on a grown-up', async () => {
    seed([]);
    await useChoreStore.getState().applyPenalty(KID, 4, 'Left the bike out', PARENT);
    expect(useChoreStore.getState().getPendingPoints(KID)).toBe(0);
  });

  it('stops at zero - taking more than the child has would leave a hidden debt that swallows the next points they earn', async () => {
    seed([done({ pointValue: 2 })]);
    const inst = await useChoreStore.getState().applyPenalty(KID, 50, 'Big one', PARENT);
    expect(inst!.pointValue).toBe(-2);
    const ledger = useChoreStore.getState().getLedger(KID);
    expect(ledger.earned).toBe(0);
    expect(ledger.available).toBe(0);
  });

  it('with nothing to take, refuses and records nothing', async () => {
    seed([]);
    expect(await useChoreStore.getState().applyPenalty(KID, 5, 'Left the bike out', PARENT)).toBeNull();
    expect(useChoreStore.getState().instances).toHaveLength(0);
  });

  it('caps against what is spendable, so it cannot unfund a reward already asked for', async () => {
    seed([done({ pointValue: 10 })], [redemption({ pointsSpent: 7 })]);
    const inst = await useChoreStore.getState().applyPenalty(KID, 50, 'Big one', PARENT);
    expect(inst!.pointValue).toBe(-3);
    expect(useChoreStore.getState().getLedger(KID).unfundedPendingIds).toHaveLength(0);
  });
});

describe('deductions against pending reward requests', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('THE BUG: a deduction that drives the balance negative must not make a ZERO-COST reward permanently unapprovable. The funding test is `pointsSpent <= unreserved`, and against a negative unreserved even 0 <= -5 is false - so a free reward would join unfundedPendingIds forever and the approval guard would refuse it every time. RewardEditor clamps cost at 1, but a backup import or seed data can carry a zero-cost reward.', async () => {
    seed([done({ pointValue: 2 })], [redemption({ pointsSpent: 0 })]);
    await useChoreStore.getState().applyPenalty(KID, 50, 'Big one', PARENT);

    const ledger = useChoreStore.getState().getLedger(KID);
    expect(ledger.unfundedPendingIds).not.toContain('r-1');
  });

  it('leaves genuinely unaffordable requests unfunded, with nothing reserved', async () => {
    seed([done({ pointValue: 2 })], [redemption({ pointsSpent: 5 })]);
    await useChoreStore.getState().applyPenalty(KID, 50, 'Big one', PARENT);

    const ledger = useChoreStore.getState().getLedger(KID);
    expect(ledger.unfundedPendingIds).toContain('r-1');
    expect(ledger.reservedSpend).toBe(0);
    expect(ledger.available).toBe(0);
  });

  it('a request the child can still afford stays funded', async () => {
    seed([done({ pointValue: 10 })], [redemption({ pointsSpent: 3 })]);
    await useChoreStore.getState().applyPenalty(KID, 2, 'Small one', PARENT);

    const ledger = useChoreStore.getState().getLedger(KID);
    expect(ledger.unfundedPendingIds).toHaveLength(0);
    expect(ledger.reservedSpend).toBe(3);
    expect(ledger.available).toBe(5);
  });
});

describe('deductions and the streak', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('THE BUG: a deduction must not extend a streak. It is stored as a "done" instance, so on a day with no other chores the streak walk would see a fully-done day and count it - rewarding the child with a longer streak for the very thing they were docked for.', async () => {
    // Yesterday fully done; nothing due today but the deduction.
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    seed([done({ dueDate: localDateStr(yesterday) })]);
    await useChoreStore.getState().applyPenalty(KID, 3, 'Left the bike out', PARENT);
    expect(useChoreStore.getState().getStreak(KID)).toBe(1);
  });

  it('does not break a streak the child had genuinely earned either', async () => {
    seed([done()]);
    const before = useChoreStore.getState().getStreak(KID);
    expect(before).toBeGreaterThan(0);

    await useChoreStore.getState().applyPenalty(KID, 3, 'Left the bike out', PARENT);
    expect(useChoreStore.getState().getStreak(KID)).toBe(before);
  });
});

describe('how a deduction displays', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('reads as finished business, not something awaiting approval', async () => {
    seed([done()]);
    const penalty = await useChoreStore.getState().applyPenalty(KID, 5, 'Left the bike out', PARENT);
    const view = describeInstance(penalty!, useChoreStore.getState().chores);
    expect(view.bucket).toBe('done');
    expect(view.awaitingApproval).toBe(false);
    expect(view.points).toBe(-5);
  });

  it('hangs off one hidden chore however many deductions there are', async () => {
    seed([done()]);
    await useChoreStore.getState().applyPenalty(KID, 1, 'One', PARENT);
    await useChoreStore.getState().applyPenalty(KID, 2, 'Two', PARENT);
    expect(useChoreStore.getState().chores.filter((c) => c.id === PENALTY_CHORE_ID)).toHaveLength(1);
    expect(useChoreStore.getState().instances.filter((i) => i.choreId === PENALTY_CHORE_ID)).toHaveLength(2);
  });

  it('the hidden chore never generates instances of its own', async () => {
    seed([done()]);
    await useChoreStore.getState().applyPenalty(KID, 5, 'Left the bike out', PARENT);
    await useChoreStore.getState().generateInstances();
    // The ordinary daily chore in the fixture legitimately generates one; the
    // penalty row must contribute nothing beyond the deduction itself.
    const fromPenaltyChore = useChoreStore.getState().instances
      .filter((i) => i.choreId === PENALTY_CHORE_ID);
    expect(fromPenaltyChore).toHaveLength(1);
    expect(fromPenaltyChore[0].id.startsWith('cp-')).toBe(true);
  });
});

describe('deductions are not chores', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('THE BUG: a deduction must not be counted or listed as a chore. It is stored as a done instance dated today, so every "chores today" count picked it up - a child who was docked saw their progress go from 3/5 to 4/6 - and it rendered as a completed chore card on their own list, titled with the reason they were told off.', async () => {
    seed([done()]);
    const penalty = await useChoreStore.getState().applyPenalty(KID, 3, 'Left the bike out', PARENT);

    expect(isChoreWork(penalty!)).toBe(false);
    expect(isChoreWork(done())).toBe(true);

    // What a "chores today" list is built from.
    const todaysChores = useChoreStore.getState().instances
      .filter((i) => i.assigneeId === KID && i.dueDate === today && isChoreWork(i));
    expect(todaysChores).toHaveLength(1);
    expect(todaysChores[0].choreTitle).toBe('Dishes');
  });

  it('but it still counts towards the points total, which is the whole design', async () => {
    seed([done()]);
    await useChoreStore.getState().applyPenalty(KID, 3, 'Left the bike out', PARENT);
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(7);
  });

  it('an extra the child described IS chore work - they really did it', async () => {
    seed([]);
    const extra = await useChoreStore.getState().submitFreeformExtra(KID, 'Raked the leaves');
    expect(isChoreWork(extra!)).toBe(true);
  });
});

/**
 * Bonus points are the mirror of a deduction: the same hidden-system-chore
 * trick with the sign flipped. Which means they inherit the same hazard - a
 * 'done' instance that is not a chore, which anything COUNTING or LISTING
 * chores has to keep out.
 */
describe('parent-granted bonus points', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  function bonus(over: Partial<ChoreInstance> = {}): ChoreInstance {
    return done({
      id: 'cb-1', choreId: BONUS_CHORE_ID, choreTitle: 'Tidied the whole shed',
      pointValue: 25, approvedAt: new Date().toISOString(), ...over,
    });
  }

  it('adds to the balance', () => {
    seed([bonus()]);
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(25);
  });

  it('is NOT a chore, so it cannot inflate "3 of 5 done"', () => {
    expect(isChoreWork(bonus())).toBe(false);
    expect(isChoreWork(done())).toBe(true);
  });

  it('does not extend a streak - a gift is not a day of chores', () => {
    // A bonus on an otherwise-empty day would make that day read as fully
    // complete, handing out a streak day for no work at all.
    seed([bonus({ dueDate: today })]);
    expect(useChoreStore.getState().getStreak(KID)).toBe(0);
  });

  it('counts towards the week, because the week really was worth more', () => {
    seed([bonus({ dueDate: today })]);
    expect(weeklyEarnedPoints(KID, useChoreStore.getState().instances, [chore()], today, today)).toBe(25);
  });

  it('reads as a gift, not as a chore that was completed', () => {
    const view = describeInstance(bonus(), [chore()]);
    expect(view.points).toBe(25);
    expect(view.awaitingApproval).toBe(false);   // a grown-up granting IS the approval
  });

  it('a free-form extra is still real work, and stays a chore', () => {
    // Only the two bookkeeping rows are excluded - a child reporting something
    // they actually did belongs in the counts like any other chore.
    expect(isChoreWork(done({ choreId: 'chore-freeform' }))).toBe(true);
  });
});
