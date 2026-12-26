/**
 * Points -> reward purchase -> game-time credit.
 *
 * The chain this file protects, in the words of the accounting rule:
 *
 *   CHORES -> POINTS -> REWARD PURCHASE -> GAME-TIME CREDIT -> GAME-TIME USAGE
 *
 * Each arrow is charged exactly once. The one that matters most is the last:
 * playing minutes the child already bought must never touch their points
 * again.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { useGameTimeStore } from '../src/store/gameTimeStore';
import { dbClear, dbPut, dbPutMany } from '../src/db/indexedDB';
import { purchaseEntryId } from '../src/lib/gameTime/purchase';
import type { Chore, ChoreInstance, Reward } from '../src/types';

const KID = 'child-1';
const PARENT = 'parent-1';

function chore(points: number): Chore {
  return {
    id: 'c1', title: 'Dishes', assigneeIds: [KID], frequency: 'daily',
    points, requiresApproval: false, active: true,
    createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function earned(points: number): ChoreInstance {
  return {
    id: 'ci-1', choreId: 'c1', dueDate: '2026-09-13', assigneeId: KID,
    status: 'done', completedAt: '2026-09-13T10:00:00.000Z',
    pointValue: points, approvalRequired: false, choreTitle: 'Dishes',
  };
}

function gameReward(over: Partial<Reward> = {}): Reward {
  return {
    id: 'rw-game', title: '30 Minutes Game Time', pointCost: 40,
    icon: '🎮', active: true, kind: 'game-time', gameMinutes: 30,
    ...over,
  };
}

function treatReward(): Reward {
  return { id: 'rw-treat', title: 'Ice cream', pointCost: 10, icon: '🍦', active: true };
}

/** 180 points banked, and both game-time and ordinary rewards on offer. */
async function seed(points = 180, rewards: Reward[] = [gameReward(), treatReward()]) {
  await Promise.all([
    dbClear('rewardRedemptions'), dbClear('gameTimeEntries'), dbClear('gameSessions'),
  ]);
  useChoreStore.setState({
    chores: [chore(points)], instances: [earned(points)], rewards, redemptions: [], routines: [],
  });
  useGameTimeStore.setState({ entries: [], sessions: [], gameTimeEnabled: true, loaded: true });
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


const points = () => useChoreStore.getState().getTotalPoints(KID);
const minutes = () => useGameTimeStore.getState().getWallet(KID).available;

describe('requesting a reward', () => {
  beforeEach(async () => { await seed(); });

  it('snapshots the minutes, so re-pricing the reward later cannot rewrite the purchase', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    expect(req?.minutesGranted).toBe(30);

    // Parent halves the reward afterwards.
    await useChoreStore.getState().updateReward(gameReward({ gameMinutes: 15 }));
    await persist();
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);

    expect(minutes()).toBe(30);   // what she was promised, not what it costs now
  });

  it('reserves the points immediately, before any grown-up has looked at it', async () => {
    await useChoreStore.getState().requestReward('rw-game', KID);
    expect(points()).toBe(140);
  });

  it('refuses a reward the child cannot afford', async () => {
    await seed(20);
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
    expect(useChoreStore.getState().redemptions).toHaveLength(0);
  });

  it('THE DOUBLE TAP: two requests fired together create only one', async () => {
    const [a, b] = await Promise.all([
      useChoreStore.getState().requestReward('rw-game', KID),
      useChoreStore.getState().requestReward('rw-game', KID),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(useChoreStore.getState().redemptions).toHaveLength(1);
    expect(points()).toBe(140);   // charged once, not twice
  });

  it('refuses a second request while one is still pending', async () => {
    await useChoreStore.getState().requestReward('rw-game', KID);
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
  });

  it('refuses a reward that is not offered to this child', async () => {
    await seed(180, [gameReward({ memberIds: ['child-2'] })]);
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
  });

  it('refuses a retired reward', async () => {
    await seed(180, [gameReward({ active: false })]);
    expect(await useChoreStore.getState().requestReward('rw-game', KID)).toBeNull();
  });
});

describe('approving a purchase', () => {
  beforeEach(async () => { await seed(); });

  it('THE WORKED EXAMPLE: 180 points, buy 30 minutes for 40 -> 140 points, 30 minutes', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    expect(await useChoreStore.getState().approveRedemption(req!.id, PARENT)).toBe('ok');

    expect(points()).toBe(140);
    expect(minutes()).toBe(30);

    const entries = useGameTimeStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'purchase', minutes: 30, memberId: KID,
      redemptionId: req!.id, reason: '30 Minutes Game Time', parentId: PARENT,
    });
  });

  it('deducts the points exactly once, however many times approve is called', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    const first = await useChoreStore.getState().approveRedemption(req!.id, PARENT);
    const second = await useChoreStore.getState().approveRedemption(req!.id, PARENT);

    expect(first).toBe('ok');
    expect(second).toBe('gone');
    expect(points()).toBe(140);
    expect(minutes()).toBe(30);
    expect(useGameTimeStore.getState().entries).toHaveLength(1);
  });

  it('TWO PARENTS, ONE REQUEST: concurrent approvals credit the minutes once', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await Promise.all([
      useChoreStore.getState().approveRedemption(req!.id, PARENT),
      useChoreStore.getState().approveRedemption(req!.id, 'parent-2'),
    ]);
    // The entry id is derived from the redemption, so even if both got
    // through they would write the same row rather than granting twice.
    expect(useGameTimeStore.getState().entries.filter((e) => e.id === purchaseEntryId(req!.id))).toHaveLength(1);
    expect(minutes()).toBe(30);
    expect(points()).toBe(140);
  });

  it('refuses a request the child can no longer cover', async () => {
    await seed(40);
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    // Points revoked after the request - the chore turned out not to be done.
    useChoreStore.setState({ chores: [chore(0)], instances: [earned(0)] });
    await persist();

    expect(await useChoreStore.getState().approveRedemption(req!.id, PARENT)).toBe('unfunded');
    expect(minutes()).toBe(0);
    expect(useChoreStore.getState().redemptions[0].status).toBe('pending');
  });

  it('an ordinary reward spends points and grants no minutes at all', async () => {
    const req = await useChoreStore.getState().requestReward('rw-treat', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);

    expect(points()).toBe(170);
    expect(minutes()).toBe(0);
    expect(useGameTimeStore.getState().entries).toHaveLength(0);
  });

  it('rejecting gives the reserved points back and grants nothing', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await useChoreStore.getState().rejectRedemption(req!.id, PARENT);

    expect(points()).toBe(180);
    expect(minutes()).toBe(0);
  });
});

describe('spending the minutes', () => {
  beforeEach(async () => { await seed(); });

  async function buyThirtyMinutes() {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);
    return req!;
  }

  it('THE WHOLE POINT: playing the minutes never touches the points again', async () => {
    await buyThirtyMinutes();
    const pointsAfterPurchase = points();

    const session = await useGameTimeStore.getState().startSession(KID);
    expect(session).not.toBeNull();
    expect(points()).toBe(pointsAfterPurchase);

    await useGameTimeStore.getState().endSession(session!.id);
    expect(points()).toBe(pointsAfterPurchase);   // 140, still
  });

  it('a running session reserves the minutes, so a second one cannot start', async () => {
    await buyThirtyMinutes();
    const first = await useGameTimeStore.getState().startSession(KID);
    expect(first).not.toBeNull();

    expect(await useGameTimeStore.getState().startSession(KID)).toBeNull();
    expect(useGameTimeStore.getState().sessions).toHaveLength(1);
  });

  it('TWO TAPS ON START: concurrent starts create exactly one session', async () => {
    await buyThirtyMinutes();
    const [a, b] = await Promise.all([
      useGameTimeStore.getState().startSession(KID),
      useGameTimeStore.getState().startSession(KID),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(useGameTimeStore.getState().sessions).toHaveLength(1);
  });

  it('cannot start a session with no minutes', async () => {
    expect(await useGameTimeStore.getState().startSession(KID)).toBeNull();
  });

  it('ending immediately bills nothing and keeps the whole balance', async () => {
    await buyThirtyMinutes();
    const session = await useGameTimeStore.getState().startSession(KID);
    await useGameTimeStore.getState().endSession(session!.id);

    expect(minutes()).toBe(30);
    expect(useGameTimeStore.getState().sessions[0].status).toBe('completed');
  });

  it('ENDING EARLY: only the minutes played are billed, the rest stay', async () => {
    await buyThirtyMinutes();
    const session = await useGameTimeStore.getState().startSession(KID);

    // Ten minutes of real play, as the persisted stamps would record it.
    await playFor(session!.id, 600);
    await useGameTimeStore.getState().endSession(session!.id, PARENT);

    expect(minutes()).toBe(20);
    expect(points()).toBe(140);   // untouched
  });

  it('billing a session twice is impossible - the entry is named after it', async () => {
    await buyThirtyMinutes();
    const session = await useGameTimeStore.getState().startSession(KID);
    await playFor(session!.id, 600);

    await useGameTimeStore.getState().endSession(session!.id);
    await useGameTimeStore.getState().endSession(session!.id);

    const consumption = useGameTimeStore.getState().entries.filter((e) => e.kind === 'consumption');
    expect(consumption).toHaveLength(1);
    expect(minutes()).toBe(20);
  });

  it('THE EXPIRY RACE: a reconcile landing with a manual end bills once', async () => {
    await buyThirtyMinutes();
    const session = await useGameTimeStore.getState().startSession(KID);
    // The session has run its full length.
    await playFor(session!.id, 1800);

    await Promise.all([
      useGameTimeStore.getState().reconcileSessions(),
      useGameTimeStore.getState().endSession(session!.id, PARENT),
    ]);

    expect(useGameTimeStore.getState().entries.filter((e) => e.kind === 'consumption')).toHaveLength(1);
    expect(minutes()).toBe(0);
    expect(points()).toBe(140);
  });
});

describe('refunding a purchase', () => {
  beforeEach(async () => { await seed(); });

  it('gives the points back and takes the minutes away', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);
    expect(await useChoreStore.getState().refundRedemption(req!.id, PARENT)).toBe('ok');

    expect(points()).toBe(180);
    expect(minutes()).toBe(0);
  });

  it('keeps the purchase in the record rather than erasing it', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);
    await useChoreStore.getState().refundRedemption(req!.id, PARENT);

    const kinds = useGameTimeStore.getState().entries.map((e) => e.minutes);
    expect(kinds).toEqual([30, -30]);   // granted, then given back
    expect(useChoreStore.getState().redemptions[0]).toMatchObject({
      status: 'refunded', refundedBy: PARENT,
    });
  });

  it('refuses once the minutes have been played - that would be free game time', async () => {
    const req = await useChoreStore.getState().requestReward('rw-game', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);

    const session = await useGameTimeStore.getState().startSession(KID);
    await playFor(session!.id, 1800);
    await useGameTimeStore.getState().endSession(session!.id);

    expect(await useChoreStore.getState().refundRedemption(req!.id, PARENT)).toBe('minutes-spent');
    expect(points()).toBe(140);   // not returned
  });

  it('refunding twice cannot pay the child twice', async () => {
    const req = await useChoreStore.getState().requestReward('rw-treat', KID);
    await useChoreStore.getState().approveRedemption(req!.id, PARENT);

    expect(await useChoreStore.getState().refundRedemption(req!.id, PARENT)).toBe('ok');
    expect(await useChoreStore.getState().refundRedemption(req!.id, PARENT)).toBe('gone');
    expect(points()).toBe(180);
  });
});

describe('parent adjustments', () => {
  beforeEach(async () => { await seed(); });

  it('grants bonus minutes with a reason attached', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 15, 'Helped with the shopping', PARENT);
    expect(minutes()).toBe(15);
    expect(useGameTimeStore.getState().entries[0]).toMatchObject({
      kind: 'adjustment', minutes: 15, reason: 'Helped with the shopping', parentId: PARENT,
    });
  });

  it('corrects minutes downwards', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'Bonus', PARENT);
    await useGameTimeStore.getState().adjustMinutes(KID, -10, 'Counted twice by mistake', PARENT);
    expect(minutes()).toBe(20);
  });

  it('refuses an unexplained change - that is the whole design', async () => {
    expect(await useGameTimeStore.getState().adjustMinutes(KID, 15, '   ', PARENT)).toBeNull();
    expect(minutes()).toBe(0);
  });

  it('grants bonus POINTS as an already-approved row, without disturbing minutes', async () => {
    await useChoreStore.getState().grantBonusPoints(KID, 25, 'Tidied the whole shed', PARENT);
    expect(points()).toBe(205);
    expect(minutes()).toBe(0);
  });

  it('extending a live session tops the wallet up and records the gift', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 10, 'Bonus', PARENT);
    const session = await useGameTimeStore.getState().startSession(KID);
    expect(session!.allottedMin).toBe(10);

    expect(await useGameTimeStore.getState().extendSession(session!.id, 15, PARENT)).toBe(true);

    const live = useGameTimeStore.getState().getLiveSession(KID);
    expect(live!.allottedMin).toBe(25);
    // The 15 extra minutes she did not have are recorded, not conjured.
    expect(useGameTimeStore.getState().entries.some(
      (e) => e.reason === 'Added to a game session' && e.minutes === 15
    )).toBe(true);
    expect(points()).toBe(180);   // never charged for an extension
  });
});
