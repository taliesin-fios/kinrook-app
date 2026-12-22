/**
 * Concurrency: six defects an external review found in the shipped feature.
 *
 * Every one had the same shape - read state from the in-memory Zustand
 * snapshot, await, then write unconditionally. Two callers in the same tick
 * both saw the pre-state and both wrote. The guards that existed re-read via
 * `get()`, which is the in-memory store, so they guarded nothing against a
 * genuine race.
 *
 * The fix is that every transition now decides from the PERSISTED row, inside
 * the transaction that commits it (dbTransitionSession / dbTransitionRedemption).
 * These scenarios are the reviewer's, kept verbatim in shape, with the
 * assertions turned round to state what should happen rather than what did.
 *
 * Note the seeding: these tests write chores, instances and rewards to
 * IndexedDB, not just to the store. That is not ceremony - it is the whole
 * point. A decision made from persisted state can only be tested against
 * persisted state, and the real app is write-through everywhere.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import { useGameTimeStore } from '../src/store/gameTimeStore';
import { dbClear, dbPut, dbPutMany, dbGetAll } from '../src/db/indexedDB';
import { advance, pause, resume, consumedMin } from '../src/lib/gameTime/session';
import type { Chore, ChoreInstance, Reward } from '../src/types';

const T0 = Date.parse('2026-09-14T18:00:00.000Z');
const MIN = 60_000;
const KID = 'audit-kid';

const REWARD: Reward = {
  id: 'audit-reward', title: 'Game', pointCost: 40, icon: '🎮',
  active: true, kind: 'game-time', gameMinutes: 30,
};

function earned(points: number): ChoreInstance {
  return {
    id: 'earn', choreId: 'earn-chore', dueDate: '2026-09-14', assigneeId: KID,
    status: 'done', completedAt: '2026-09-14T09:00:00.000Z',
    pointValue: points, approvalRequired: false, choreTitle: 'Chores',
  };
}

const CHORE: Chore = {
  id: 'earn-chore', title: 'Chores', assigneeIds: [KID], frequency: 'daily',
  points: 0, requiresApproval: false, active: true,
  createdBy: 'p1', updatedAt: '2026-01-01T00:00:00.000Z',
};

async function seed(points = 180, rewards: Reward[] = [REWARD]) {
  await Promise.all([
    dbClear('rewardRedemptions'), dbClear('gameTimeEntries'), dbClear('gameSessions'),
    dbClear('chores'), dbClear('choreInstances'), dbClear('rewards'),
  ]);
  const instances = [earned(points)];
  await Promise.all([
    dbPutMany('chores', [CHORE]),
    dbPutMany('choreInstances', instances),
    dbPutMany('rewards', rewards),
  ]);
  useChoreStore.setState({ chores: [CHORE], instances, rewards, redemptions: [], routines: [] });
  useGameTimeStore.setState({ entries: [], sessions: [], gameTimeEnabled: true, loaded: true });
}

/** Buy and approve 30 minutes, the ordinary way. */
async function buy() {
  const r = await useChoreStore.getState().requestReward('audit-reward', KID);
  await useChoreStore.getState().approveRedemption(r!.id, 'parent-1');
  return r!;
}

/** Simulate real play, persisted - see the file comment. */
async function playFor(sessionId: string, seconds: number) {
  const played = useGameTimeStore.getState().sessions
    .map((x) => (x.id === sessionId ? { ...x, consumedSec: seconds } : x));
  useGameTimeStore.setState({ sessions: played });
  await dbPut('gameSessions', played.find((x) => x.id === sessionId)!);
}

const points  = () => useChoreStore.getState().getTotalPoints(KID);
const minutes = () => useGameTimeStore.getState().getWallet(KID).available;

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(T0);
  await seed();
});
afterEach(() => vi.restoreAllMocks());

describe('a redemption cannot be resolved twice, two different ways', () => {
  it('THE BUG: approve racing reject gave the points back AND kept the minutes', async () => {
    const r = await useChoreStore.getState().requestReward('audit-reward', KID);
    await Promise.all([
      useChoreStore.getState().approveRedemption(r!.id, 'parent-1'),
      useChoreStore.getState().rejectRedemption(r!.id, 'parent-2'),
    ]);

    const [persisted] = await dbGetAll('rewardRedemptions');
    const entries = await dbGetAll('gameTimeEntries');

    // Either outcome is legitimate - whoever committed first won. What must
    // never happen is the two disagreeing.
    if (persisted.status === 'approved') {
      expect(points()).toBe(140);
      expect(entries.filter((e) => e.kind === 'purchase')).toHaveLength(1);
      expect(minutes()).toBe(30);
    } else {
      expect(persisted.status).toBe('rejected');
      expect(points()).toBe(180);
      expect(entries.filter((e) => e.kind === 'purchase')).toHaveLength(0);
      expect(minutes()).toBe(0);
    }
  });

  it('two concurrent refunds cannot spend the same remaining minutes twice', async () => {
    const a = await buy();
    const b = await buy();
    const s = (await useGameTimeStore.getState().startSession(KID, { minutes: 30 }))!;
    await playFor(s.id, 30 * 60);
    await useGameTimeStore.getState().reconcileSessions(T0 + 30 * MIN);
    expect(minutes()).toBe(30);   // 60 bought, 30 played

    const results = await Promise.all([
      useChoreStore.getState().refundRedemption(a.id, 'parent-1'),
      useChoreStore.getState().refundRedemption(b.id, 'parent-2'),
    ]);

    // Only one purchase is still demonstrably unspent, so only one comes back.
    expect(results.filter((x) => x === 'ok')).toHaveLength(1);
    expect(results.filter((x) => x === 'minutes-spent')).toHaveLength(1);

    const w = useGameTimeStore.getState().getWallet(KID);
    expect(w.credited - w.consumed).toBeGreaterThanOrEqual(0);
  });
});

describe('a session transition cannot be overwritten by a stale one', () => {
  it('THE BUG: the 15-second tick resurrected a session that had just ended', async () => {
    await buy();
    const s = (await useGameTimeStore.getState().startSession(KID))!;
    const tick = Date.parse(s.startedAt) + 10 * MIN;
    vi.mocked(Date.now).mockReturnValue(tick);

    await Promise.all([
      useGameTimeStore.getState().endSession(s.id, 'parent-1'),
      useGameTimeStore.getState().reconcileSessions(tick),
    ]);

    const [persisted] = await dbGetAll('gameSessions');
    expect(persisted.status).toBe('completed');

    const debit = (await dbGetAll('gameTimeEntries')).find((e) => e.kind === 'consumption');
    expect(debit?.minutes).toBe(-10);

    // And a later tick must not re-bill it at the full allotment.
    await useGameTimeStore.getState().reconcileSessions(tick + 20 * MIN);
    const after = (await dbGetAll('gameTimeEntries')).find((e) => e.kind === 'consumption');
    expect(after?.minutes).toBe(-10);
    expect(minutes()).toBe(20);
  });

  it('pausing while the tick lands keeps both consistent', async () => {
    await buy();
    const s = (await useGameTimeStore.getState().startSession(KID))!;
    const at = Date.parse(s.startedAt) + 5 * MIN;
    vi.mocked(Date.now).mockReturnValue(at);

    await Promise.all([
      useGameTimeStore.getState().pauseSession(s.id),
      useGameTimeStore.getState().reconcileSessions(at),
    ]);

    const [persisted] = await dbGetAll('gameSessions');
    // Paused whichever order they committed in: if the tick lands first it
    // only advances the clock and pause then takes effect; if pause lands
    // first the tick advances a paused row and leaves it paused. Accepting
    // 'active' here - as this test first did - would have quietly tolerated a
    // pause that did nothing at all.
    expect(persisted.status).toBe('paused');
    // And whichever won, the time played is the time played.
    expect(consumedMin(persisted)).toBe(5);
  });

  it('two concurrent extensions cannot grant more minutes than they add', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 10, 'seed', 'parent-1');
    const s = (await useGameTimeStore.getState().startSession(KID))!;
    expect(s.allottedMin).toBe(10);

    const results = await Promise.all([
      useGameTimeStore.getState().extendSession(s.id, 15, 'parent-1'),
      useGameTimeStore.getState().extendSession(s.id, 15, 'parent-2'),
    ]);

    const live = useGameTimeStore.getState().getLiveSession(KID)!;
    const w = useGameTimeStore.getState().getWallet(KID);

    // THE BUG granted 2x15 but wrote one 25-minute allotment, leaving 15
    // minutes conjured out of nowhere.
    //
    // Asserted as absolute figures, not as "granted === added". That weaker
    // form also passes if one extension is silently DROPPED - 25 allotted
    // against 25 credited balances just as neatly as 40 against 40 - so it
    // would have let a real regression through.
    expect(results).toEqual([true, true]);
    expect(live.allottedMin).toBe(40);               // 10 seeded + 15 + 15
    expect(w.credited).toBe(40);
    expect(w.available).toBe(0);
  });
});

describe('a stale tab cannot spend what another tab already spent', () => {
  it('cannot start a session on minutes that are gone', async () => {
    await buy();
    const staleSnapshot = {
      entries:  useGameTimeStore.getState().entries,
      sessions: useGameTimeStore.getState().sessions,
    };

    const s = (await useGameTimeStore.getState().startSession(KID))!;
    await playFor(s.id, 30 * 60);
    await useGameTimeStore.getState().reconcileSessions(Date.parse(s.startedAt) + 30 * MIN);
    expect(minutes()).toBe(0);

    // Tab B still believes it has 30 minutes; the database knows better.
    useGameTimeStore.setState(staleSnapshot);
    expect(await useGameTimeStore.getState().startSession(KID)).toBeNull();
  });

  it('cannot spend 80 points of rewards against 40 earned', async () => {
    await seed(40);
    const staleRedemptions = useChoreStore.getState().redemptions;

    await buy();                                        // spends all 40
    useChoreStore.setState({ redemptions: staleRedemptions });

    // The stale tab tries again. It is now refused at REQUEST time - the
    // affordability check reads persisted redemptions, which already include
    // the first one - rather than getting as far as an approval that refuses.
    const second = await useChoreStore.getState().requestReward('audit-reward', KID);
    expect(second).toBeNull();

    const persisted = await dbGetAll('rewardRedemptions');
    const spent = persisted
      .filter((r) => r.status === 'approved')
      .reduce((sum, r) => sum + r.pointsSpent, 0);

    expect(spent).toBe(40);
    const granted = (await dbGetAll('gameTimeEntries'))
      .filter((e) => e.kind === 'purchase')
      .reduce((sum, e) => sum + e.minutes, 0);
    expect(granted).toBe(30);
  });
});

describe('how a session is recorded as having ended', () => {
  it('THE BUG: ending a session whose time had run out said "Stopped early"', async () => {
    await buy();
    const s = (await useGameTimeStore.getState().startSession(KID))!;

    // Time fully up, but the 15-second tick has not fired yet, and the child
    // presses End.
    await playFor(s.id, s.allottedMin * 60);
    await useGameTimeStore.getState().endSession(s.id);

    const [persisted] = await dbGetAll('gameSessions');
    expect(persisted.status).toBe('completed');
    expect(persisted.endedReason).toBe('finished');
  });

  it('still says ended-early when there genuinely was time left', async () => {
    await buy();
    const s = (await useGameTimeStore.getState().startSession(KID))!;
    await playFor(s.id, 10 * 60);
    await useGameTimeStore.getState().endSession(s.id, 'parent-1');

    const [persisted] = await dbGetAll('gameSessions');
    expect(persisted.endedReason).toBe('ended-early');
  });
});

describe('a tab only ever learns the truth from disk', () => {
  it('THE BUG: a session it never saw locked the child out of Start forever', async () => {
    await buy();
    // Enough left over that a second session is affordable once the first is
    // settled - otherwise a refusal would be correct for the wrong reason.
    await useGameTimeStore.getState().adjustMinutes(KID, 30, 'seed', 'p');
    // Tab A starts a session and closes. Tab B never saw it at all.
    const s = (await useGameTimeStore.getState().startSession(KID, { minutes: 30 }))!;
    useGameTimeStore.setState({ sessions: [], entries: useGameTimeStore.getState().entries });

    // An hour later - the session's 30 minutes are long gone - B presses Start.
    const later = Date.parse(s.startedAt) + 60 * MIN;
    vi.mocked(Date.now).mockReturnValue(later);

    // B's reconcile used to look only at its own memory, find nothing, and
    // then be refused by the start guard, which looks at disk. No amount of
    // retrying recovered; only a reload did.
    const next = await useGameTimeStore.getState().startSession(KID);
    expect(next).not.toBeNull();

    // The old session was settled properly on the way, not just ignored.
    const sessions = await dbGetAll('gameSessions');
    expect(sessions.find((x) => x.id === s.id)!.status).toBe('completed');
    expect(sessions.filter((x) => x.status === 'active')).toHaveLength(1);
  });

  it('THE BUG: losing a race left a ghost session on screen permanently', async () => {
    await useGameTimeStore.getState().adjustMinutes(KID, 60, 'seed', 'p');
    const s = (await useGameTimeStore.getState().startSession(KID, { minutes: 30 }))!;
    const tabB = {
      sessions: useGameTimeStore.getState().sessions,
      entries:  useGameTimeStore.getState().entries,
    };

    // Tab A ends it after ten minutes.
    vi.mocked(Date.now).mockReturnValue(Date.parse(s.startedAt) + 10 * MIN);
    await useGameTimeStore.getState().endSession(s.id);

    // Tab B still believes it is running, and asks again.
    useGameTimeStore.setState(tabB);
    await useGameTimeStore.getState().reconcileSessions();

    // B used to be told only "nothing written" and keep its ghost, showing an
    // active session and 30 minutes instead of 50 - for good, since every
    // later attempt lost the same race and learned the same nothing.
    expect(useGameTimeStore.getState().getLiveSession(KID)).toBeUndefined();
    expect(minutes()).toBe(50);
  });

  it('THE BUG: a stale catalogue could lock in a price that had already changed', async () => {
    // Tab B is holding the reward at its old price of 40.
    const staleCatalogue = useChoreStore.getState().rewards;

    // A grown-up re-prices it to 80 on another tab.
    await useChoreStore.getState().updateReward({ ...REWARD, pointCost: 80 });
    await dbPutMany('rewards', [{ ...REWARD, pointCost: 80 }]);

    useChoreStore.setState({ rewards: staleCatalogue });
    const req = await useChoreStore.getState().requestReward('audit-reward', KID);

    // The request must be priced from the live catalogue. Snapshotting exists
    // to protect a request made BEFORE a re-pricing, not to let a stale tab
    // opt out of one made after it.
    expect(req?.pointsSpent).toBe(80);
  });
});

describe('the clock', () => {
  it('THE BUG: rolling it back then pausing lost the high-water mark', async () => {
    await buy();
    const s = (await useGameTimeStore.getState().startSession(KID))!;
    const base = Date.parse(s.startedAt);

    const played = advance(s, base + 10 * MIN);
    // Wind the device back an hour, pause, resume, then put it right.
    const paused  = pause(played, base - 60 * MIN);
    const resumed = resume(paused, base - 60 * MIN);

    // Eleven minutes of real play, not a whole exhausted allotment.
    expect(consumedMin(advance(resumed, base + 11 * MIN))).toBe(11);
  });
});
