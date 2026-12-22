/**
 * What a child cannot do.
 *
 * KinRook is local-first: there is no server, so "enforced server-side" is not
 * available and pretending otherwise would be dishonest. What IS available,
 * and what these tests pin down, is that every rule lives on the single write
 * path in the store rather than in the screen that happens to own the buttons.
 * A screen that forgets to disable a button, or a child who finds a control
 * meant for a grown-up, still cannot make the numbers wrong.
 *
 * The honest limit, stated plainly: a child with developer tools can edit
 * local data, on any local-first app. That is unchanged by this feature, and
 * these tests do not pretend to close it. The cases below are the ones that
 * need no tooling at all.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { useGameTimeStore } from '../src/store/gameTimeStore';
import { useFamilyStore } from '../src/store/familyStore';
import { dbClear, dbPut, dbPutMany } from '../src/db/indexedDB';
import { advance } from '../src/lib/gameTime/session';
import type { Chore, ChoreInstance, Reward } from '../src/types';

const KID = 'child-1';
const SIBLING = 'child-2';
const PARENT = 'parent-1';

const chore: Chore = {
  id: 'c1', title: 'Dishes', assigneeIds: [KID, SIBLING], frequency: 'daily',
  points: 50, requiresApproval: false, active: true,
  createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z',
};

function earned(assigneeId: string, points: number): ChoreInstance {
  return {
    id: `ci-${assigneeId}`, choreId: 'c1', dueDate: '2026-09-13', assigneeId,
    status: 'done', completedAt: '2026-09-13T09:00:00.000Z',
    pointValue: points, approvalRequired: false, choreTitle: 'Dishes',
  };
}

const gameReward: Reward = {
  id: 'rw-game', title: '30 Minutes Game Time', pointCost: 40,
  icon: '🎮', active: true, kind: 'game-time', gameMinutes: 30,
};

async function seed() {
  await Promise.all([
    dbClear('rewardRedemptions'), dbClear('gameTimeEntries'),
    dbClear('gameSessions'), dbClear('choreInstances'),
  ]);
  useChoreStore.setState({
    chores: [chore],
    instances: [earned(KID, 50), earned(SIBLING, 500)],
    rewards: [gameReward],
    redemptions: [],
    routines: [],
  });
  useGameTimeStore.setState({ entries: [], sessions: [], gameTimeEnabled: true, loaded: true });
  useFamilyStore.setState({ isParentUnlocked: false });
  await persist();
}

/**
 * Push the store's current chores, instances and rewards into IndexedDB.
 *
 * Approval and refund now decide from PERSISTED records, inside the
 * transaction that commits them - that is what stops a stale tab approving
 * against points another tab has already spent. So a test that seeds only the
 * Zustand store is describing a state the real app can never be in: every
 * write path here is write-through.
 *
 * Call it after any setState that changes what a child has earned or what a
 * reward costs.
 */
/**
 * Simulate `seconds` of real play on a live session.
 *
 * Writes to IndexedDB as well as the store, because a session transition now
 * reads the persisted row inside the transaction that ends it - which is what
 * stops the reconcile tick resurrecting a session somebody has just ended.
 * A store-only mutation would describe a state the app cannot reach.
 */
async function playFor(sessionId: string, seconds: number) {
  const played = useGameTimeStore.getState().sessions
    .map((x) => (x.id === sessionId ? { ...x, consumedSec: seconds } : x));
  useGameTimeStore.setState({ sessions: played });
  const target = played.find((x) => x.id === sessionId)!;
  await dbPut('gameSessions', target);
}

async function persist() {
  const { chores, instances, rewards } = useChoreStore.getState();
  await Promise.all([
    dbClear('chores'), dbClear('choreInstances'), dbClear('rewards'),
  ]);
  await Promise.all([
    chores.length    && dbPutMany('chores', chores),
    instances.length && dbPutMany('choreInstances', instances),
    rewards.length   && dbPutMany('rewards', rewards),
  ]);
}


const points = (id = KID) => useChoreStore.getState().getTotalPoints(id);
const minutes = (id = KID) => useGameTimeStore.getState().getWallet(id).available;

describe('a child cannot mint points or minutes', () => {
  beforeEach(async () => { await seed(); });

  it('cannot buy a reward they cannot afford, whatever the screen shows', async () => {
    // The catalogue disables the card, but the rule is not the card's to keep.
    useChoreStore.setState({ rewards: [{ ...gameReward, pointCost: 500 }] });
    await persist();
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
    expect(minutes()).toBe(0);
  });

  it('cannot get minutes by asking twice for the same reward', async () => {
    const first = await useChoreStore.getState().requestReward('rw-game', KID);
    const second = await useChoreStore.getState().requestReward('rw-game', KID);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(points()).toBe(10);   // 50 - 40, reserved once
  });

  it('cannot queue two different requests worth more than they have', async () => {
    useChoreStore.setState({ rewards: [
      { ...gameReward, id: 'a', pointCost: 40 },
      { ...gameReward, id: 'b', pointCost: 40 },
    ] });
    await persist();
    expect(await useChoreStore.getState().requestReward('a', KID)).not.toBeNull();
    // 10 points left - the second is unaffordable and must be refused outright.
    expect(await useChoreStore.getState().requestReward('b', KID)).toBeNull();
  });

  it('an unfunded request cannot be approved into an overdraft', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    // Points revoked after the request was made.
    useChoreStore.setState({ instances: [earned(KID, 0), earned(SIBLING, 500)] });
    await persist();

    expect(await useChoreStore.getState().approveRedemption(req!.id, PARENT)).toBe('unfunded');
    expect(minutes()).toBe(0);
    expect(points()).toBe(0);
  });

  it('cannot start a session with no minutes', async () => {
    expect(await useGameTimeStore.getState().startSession(KID)).toBeNull();
    expect(useGameTimeStore.getState().sessions).toHaveLength(0);
  });

  it('cannot start a session longer than the minutes they own', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 10, 'Bonus', PARENT);
    const session = await useGameTimeStore.getState().startSession(KID, { minutes: 999 });
    expect(session!.allottedMin).toBe(10);
  });

  it('cannot change a reward price by asking - the cost is snapshotted', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    expect(req!.pointsSpent).toBe(40);
    // Even if the reward is re-priced before approval, the request stands.
    await useChoreStore.getState().updateReward({ ...gameReward, pointCost: 1 });
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);
    expect(points()).toBe(10);
  });

  it('an adjustment with no reason does nothing at all', async () => {
    expect(await useGameTimeStore.getState().adjustMinutes(KID, 60, '', PARENT)).toBeNull();
    expect(await useChoreStore.getState().grantBonusPoints(KID, 60, '   ', PARENT)).toBeNull();
    expect(minutes()).toBe(0);
    expect(points()).toBe(50);
  });

  it('an adjustment is clamped, so a mistyped extra zero cannot hand over a week', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 99_999, 'Oops', PARENT);
    expect(minutes()).toBe(600);
    await useChoreStore.getState().grantBonusPoints(KID, 99_999, 'Oops', PARENT);
    expect(points()).toBe(50 + 999);
  });
});

describe('a child cannot reset their own timer', () => {
  beforeEach(async () => { await seed(); });

  it('THE REFRESH: reopening the app does not give the time back', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    const session = await useGameTimeStore.getState().startSession(KID);

    // Ten minutes pass. The stored row is what a reload would read back.
    const stored = useGameTimeStore.getState().sessions[0];
    const tenLater = Date.parse(stored.startedAt) + 10 * 60_000;
    const afterReload = advance(stored, tenLater);

    expect(Math.round(afterReload.consumedSec)).toBe(600);
    expect(afterReload.id).toBe(session!.id);
  });

  it('THE CLOCK: winding the device back adds no time', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    await useGameTimeStore.getState().startSession(KID);

    const stored = useGameTimeStore.getState().sessions[0];
    const start = Date.parse(stored.startedAt);
    const played = advance(stored, start + 10 * 60_000);
    const tampered = advance(played, start - 60 * 60_000);

    expect(tampered.consumedSec).toBe(played.consumedSec);
  });

  it('a second session cannot be started to sidestep the first', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    await useGameTimeStore.getState().startSession(KID);
    expect(await useGameTimeStore.getState().startSession(KID)).toBeNull();
    expect(useGameTimeStore.getState().sessions).toHaveLength(1);
  });
});

describe('a child cannot touch another child', () => {
  beforeEach(async () => { await seed(); });

  it("a sibling's 500 points do not fund this child's reward", async () => {
    expect(points(KID)).toBe(50);
    expect(points(SIBLING)).toBe(500);
    useChoreStore.setState({ rewards: [{ ...gameReward, pointCost: 300 }] });
    await persist();
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
  });

  it("a sibling's session does not reserve this child's minutes", async () => {
    await useGameTimeStore.getState().adjustMinutes(SIBLING, 60, 'Bonus', PARENT);
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    await useGameTimeStore.getState().startSession(SIBLING);

    expect(minutes(KID)).toBe(30);
    expect(await useGameTimeStore.getState().startSession(KID)).not.toBeNull();
  });

  it('a reward aimed at one child cannot be claimed by the other', async () => {
    useChoreStore.setState({ rewards: [{ ...gameReward, pointCost: 10, memberIds: [SIBLING] }] });
    await persist();
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
    expect(await useChoreStore.getState().requestReward('rw-game', SIBLING)).not.toBeNull();
  });

  it('removing a child takes their minutes and sessions with them', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    await useGameTimeStore.getState().startSession(KID);
    await useGameTimeStore.getState().forgetMember(KID);

    expect(useGameTimeStore.getState().entries.filter((e) => e.memberId === KID)).toHaveLength(0);
    // A leftover 'active' session would reserve minutes for a member who no
    // longer exists, with nothing anywhere able to release it.
    expect(useGameTimeStore.getState().sessions.filter((s) => s.memberId === KID)).toHaveLength(0);
  });
});

describe('completed history cannot be rewritten', () => {
  beforeEach(async () => { await seed(); });

  it('an already-resolved request cannot be resolved again', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);

    expect(await useChoreStore.getState().approveRedemption(req!.id, PARENT)).toBe('gone');
    await useChoreStore.getState().rejectRedemption(req!.id, PARENT);
    expect(useChoreStore.getState().redemptions[0].status).toBe('approved');
  });

  it('a finished session cannot be billed again by ending it twice', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    const session = await useGameTimeStore.getState().startSession(KID);
    await playFor(session!.id, 600);

    await useGameTimeStore.getState().endSession(session!.id);
    const after = minutes();
    await useGameTimeStore.getState().endSession(session!.id);
    expect(minutes()).toBe(after);
  });

  it('a correction is a new row, never an edit of an old one', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    await useGameTimeStore.getState().adjustMinutes(KID, -10, 'Counted twice', PARENT);

    const entries = useGameTimeStore.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0].minutes).toBe(30);    // the original is untouched
    expect(entries[1].minutes).toBe(-10);
  });
});
