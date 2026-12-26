/**
 * Audit (Oct 2026): what happens to a chore's instances when a grown-up adds,
 * edits, deletes or approves it. Findings H1, H2, H3, H9 and H16 in
 * CHORE_APP_DEEP_AUDIT.md.
 */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/Los_Angeles';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dbDelete, dbGetAll } from '../../src/db/indexedDB';
import { buildHistory } from '../../src/lib/history';
import {
  A, B, PARENT, S, at, boot, chore, complete, completeToday, freshDb, instancesOf,
  midnightTick, reward, seed, todayOf,
} from './harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(2026, 10, 7, 9);            // Wednesday
  await freshDb();
});
afterEach(() => { vi.useRealTimers(); });

describe('H1 - a chore saved in Admin reaches the child the same day', () => {
  // AdminScreen.handleSaveChore calls addChore/updateChore and nothing else.
  // generateInstances runs only at boot, on a date change and after
  // onboarding (App.tsx), so on a kiosk that is never reloaded a chore added
  // at 16:00 first appears tomorrow.
  it('a new daily chore has an instance for today right after it is saved (H1)', async () => {
    await seed([chore('teeth')]);
    await boot();

    at(2026, 10, 7, 16);
    await S().addChore(chore('feed-dog', { assigneeIds: [A] }));   // handleSaveChore, 'new'

    expect(todayOf(A, 'feed-dog')).toHaveLength(1);
  });

  it('a chore re-assigned to another child reaches that child the same day (H1)', async () => {
    await seed([chore('dishes', { assigneeIds: [A] })]);
    await boot();

    await S().updateChore({ ...S().chores[0], assigneeIds: [B] });  // handleSaveChore, edit

    expect(todayOf(B, 'dishes')).toHaveLength(1);
  });
});

describe('H2 - taking a chore away keeps the points already earned from it', () => {
  // Admin's "Delete" became "Retire" (retireChore): the chore is switched
  // off and kept, because points and history derive from its instances.
  async function earnTenThenSpendIt() {
    await seed([chore('dishes', { points: 5 })], [reward('treat', 10)]);
    at(2026, 10, 6, 9); await boot(); await completeToday(A);   // Tue: +5
    at(2026, 10, 7, 9); await boot(); await completeToday(A);   // Wed: +5
    const r = await S().requestReward('treat', A);
    expect(r).not.toBeNull();
    expect(await S().approveRedemption(r!.id, PARENT)).toBe('ok');
    expect(S().getLedger(A)).toMatchObject({ earned: 10, approvedSpend: 10, available: 0 });
  }

  it('earned points survive the chore being deleted (H2)', async () => {
    await earnTenThenSpendIt();
    await S().retireChore('dishes');
    expect(S().getLedger(A).earned).toBe(10);
  });

  it('completed history survives on disk after the chore is deleted (H2)', async () => {
    await earnTenThenSpendIt();
    await S().retireChore('dishes');
    const onDisk = (await dbGetAll('choreInstances')).filter((i) => i.assigneeId === A && i.status === 'done');
    expect(onDisk).toHaveLength(2);
  });

  it('after a deletion, the next points a child earns are spendable - no hidden debt (H2)', async () => {
    await earnTenThenSpendIt();
    await S().retireChore('dishes');
    await S().addChore(chore('bins', { points: 5 }));
    await S().generateInstances();
    await completeToday(A, 'bins');
    // Earned 15 in total, spent 10 - five are the child's to spend.
    expect(S().getLedger(A).available).toBe(5);
  });

  it("the child's points history still shows the work after the chore is deleted (H2)", async () => {
    await earnTenThenSpendIt();
    await S().retireChore('dishes');
    const { instances, chores, redemptions, rewards } = S();
    const earned = buildHistory({ memberId: A, instances, chores, redemptions, rewards })
      .filter((e) => e.kind === 'earned');
    expect(earned).toHaveLength(2);
  });
});

describe('H3 - editing a chore reconciles the instances not yet done', () => {
  it('raising the points in the morning raises what today\'s unfinished chore is worth (H3)', async () => {
    await seed([chore('dishes', { points: 5 })]);
    await boot();
    await S().updateChore({ ...S().chores[0], points: 10 });
    await completeToday(A);
    expect(S().getLedger(A).earned).toBe(10);
  });

  it('turning a chore off stops it following the child as overdue (H3)', async () => {
    await seed([chore('dishes')]);
    await boot();
    await S().updateChore({ ...S().chores[0], active: false });
    at(2026, 10, 8, 7);
    await midnightTick();
    expect(instancesOf(A, 'dishes').filter((i) => i.status === 'overdue')).toHaveLength(0);
  });

  it('re-assigning a chore takes it off the old child (H3)', async () => {
    await seed([chore('dishes', { assigneeIds: [A] })]);
    await boot();
    await S().updateChore({ ...S().chores[0], assigneeIds: [B] });
    await boot();                                         // even after a reload
    expect(todayOf(A, 'dishes').filter((i) => i.status === 'pending')).toHaveLength(0);
  });

  it('moving a weekly chore from Friday to Thursday leaves one occurrence this week, not two (H3)', async () => {
    await seed([chore('room', { frequency: 'weekly', weekDays: [5], weekDay: 5 })]);
    await boot();
    await S().updateChore({ ...S().chores[0], weekDays: [4], weekDay: 4 });
    await boot();
    const thisWeek = instancesOf(A, 'room').filter((i) => i.dueDate >= '2026-10-04' && i.dueDate <= '2026-10-10');
    expect(thisWeek).toHaveLength(1);
  });

  it('control: completed history is NOT re-valued when the points change (snapshots work)', async () => {
    await seed([chore('dishes', { points: 5 })]);
    await boot();
    await completeToday(A);
    await S().updateChore({ ...S().chores[0], points: 50 });
    expect(S().getLedger(A).earned).toBe(5);
  });

  it('control: moving a chore to another child keeps the first child\'s earned points', async () => {
    await seed([chore('dishes', { assigneeIds: [A], points: 5 })]);
    await boot();
    await completeToday(A);
    await S().updateChore({ ...S().chores[0], assigneeIds: [B] });
    at(2026, 10, 8, 9); await boot();
    expect(S().getLedger(A).earned).toBe(5);
    expect(todayOf(B, 'dishes')).toHaveLength(1);
  });
});

describe('H9 - approveInstance only approves a finished, unapproved chore', () => {
  it('approving a chore the child has not done (e.g. undone on another screen) changes nothing (H9)', async () => {
    await seed([chore('dishes', { requiresApproval: true })]);
    await boot();
    const [inst] = todayOf(A);
    await S().approveInstance(inst.id, { approvedBy: PARENT });
    expect(todayOf(A)[0].approvedAt).toBeUndefined();
  });

  it('a second approval does not erase the record of an adjusted award (H9)', async () => {
    await seed([chore('dishes', { requiresApproval: true, points: 5 })]);
    await boot();
    await completeToday(A);
    const id = todayOf(A)[0].id;
    await S().approveInstance(id, { points: 3, approvedBy: PARENT });
    expect(todayOf(A)[0].awardedBasePoints).toBe(5);
    await S().approveInstance(id, { approvedBy: PARENT });       // double tap / stale tab
    expect(todayOf(A)[0].awardedBasePoints).toBe(5);
  });

  // Was a control documenting the bug (an early approval made the later
  // completion count unseen); now it pins the fix.
  it('a chore approved before it was done still waits for a grown-up once finished (H9)', async () => {
    await seed([chore('dishes', { requiresApproval: true, points: 5 })]);
    await boot();
    const [inst] = todayOf(A);
    await S().approveInstance(inst.id, { approvedBy: PARENT });
    await complete(todayOf(A)[0]);
    expect(S().getLedger(A).earned).toBe(0);
    await S().approveInstance(inst.id, { approvedBy: PARENT });
    expect(S().getLedger(A).earned).toBe(5);
  });
});

describe('H16 - deleting a reward someone has asked for', () => {
  it('releases the points that request was holding (H16)', async () => {
    await seed([chore('dishes', { points: 10 })], [reward('treat', 10)]);
    await boot();
    await completeToday(A);
    expect(await S().requestReward('treat', A)).not.toBeNull();
    expect(S().getLedger(A).available).toBe(0);

    await S().removeReward('treat');
    expect(S().getLedger(A).available).toBe(10);
  });

  // Was a control documenting the bug ("can still be approved, spending
  // points on nothing", e.g. via "All rewards"); now it pins the fix.
  it('a request for a deleted reward is turned down and can no longer be approved (H16)', async () => {
    await seed([chore('dishes', { points: 10 })], [reward('treat', 10)]);
    await boot();
    await completeToday(A);
    const r = await S().requestReward('treat', A);
    await S().removeReward('treat', PARENT);
    expect(S().redemptions.find((x) => x.id === r!.id)?.status).toBe('rejected');
    expect(await S().approveRedemption(r!.id, PARENT)).not.toBe('ok');
    expect(S().getLedger(A).approvedSpend).toBe(0);
  });

  it('boot turns down requests a reward deletion stranded before this fix (H16)', async () => {
    await seed([chore('dishes', { points: 10 })], [reward('treat', 10)]);
    await boot();
    await completeToday(A);
    await S().requestReward('treat', A);
    await dbDelete('rewards', 'treat');          // the old removeReward: reward only
    await boot();
    expect(S().getLedger(A).available).toBe(0);  // still reserved until cleaned up
    expect(await S().releaseOrphanedRequests()).toBe(1);
    expect(S().getLedger(A).available).toBe(10);
    expect(await S().releaseOrphanedRequests()).toBe(0);
  });
});
