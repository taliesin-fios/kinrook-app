/**
 * Writes made from a tab whose memory is out of date.
 *
 * Nothing syncs two open tabs, so any action that plans from memory and then
 * writes blindly can undo what the other tab did. Each test does real work
 * "in tab A", then puts tab B's older memory back and acts from there.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { A, B, PARENT, S, boot, chore, freshDb, seed, todayOf, complete } from './audit/harness';
import { dbGet, dbGetAll, dbPut, photoGetAll } from '../src/db/indexedDB';
import { useChoreStore } from '../src/store/choreStore';
import { useGameTimeStore } from '../src/store/gameTimeStore';
import { useFamilyStore } from '../src/store/familyStore';
import { savePhotoForInstance } from '../src/lib/photo';
import { buildBackupPayload, backupWarnings } from '../src/lib/backup';
import type { FamilyMember } from '../src/types';

const member = (id: string, role: 'parent' | 'child'): FamilyMember =>
  ({ id, name: id, color: '#111111', icon: '🦊', role, createdAt: '2026-01-01T00:00:00.000Z' });

/** Remember this tab's memory; the returned function puts it back. */
function staleTab(): () => void {
  const { chores, instances, redemptions, rewards } = S();
  return () => useChoreStore.setState({ chores, instances, redemptions, rewards });
}

beforeEach(async () => {
  await freshDb();
  for (const m of [member(PARENT, 'parent'), member(A, 'child'), member(B, 'child')]) await dbPut('familyMembers', m);
  await useFamilyStore.getState().loadMembers();
  await seed([chore('c1', { requiresApproval: true, points: 10 }), chore('c2', { points: 7 })]);
  await boot();
});

/** Tab A: the child finishes the chore and a grown-up approves it. Tab B never hears of it. */
async function approvedElsewhere(choreId = 'c1'): Promise<string> {
  const restore = staleTab();
  const [inst] = todayOf(A, choreId);
  await complete(inst);
  await S().approveInstance(inst.id, { approvedBy: PARENT });
  restore();
  return inst.id;
}

async function expectStillApproved(id: string, points: number) {
  const stored = await dbGet('choreInstances', id);
  expect(stored?.status).toBe('done');
  expect(stored?.approvedAt).toBeDefined();
  // This tab has caught up too, without a reload.
  expect(S().getLedger(A).earned).toBe(points);
}

describe('changing a chore never erases work finished in another tab', () => {
  const c1 = () => S().chores.find((c) => c.id === 'c1')!;

  it('renaming it', async () => {
    const id = await approvedElsewhere();
    await S().updateChore({ ...c1(), title: 'New name' });
    await expectStillApproved(id, 10);
  });

  it('giving it to another child', async () => {
    const id = await approvedElsewhere();
    await S().updateChore({ ...c1(), assigneeIds: [B] });
    await expectStillApproved(id, 10);
  });

  it('retiring it', async () => {
    const id = await approvedElsewhere();
    await S().retireChore('c1');
    await expectStillApproved(id, 10);
  });

  it('turning on "every chore needs approval"', async () => {
    const id = await approvedElsewhere('c2');
    await S().setRequireApprovalDefault(true);
    await expectStillApproved(id, 7);
  });

  it('turning the default off keeps approval on a chore this tab never saw', async () => {
    await S().setRequireApprovalDefault(true);
    const restore = staleTab();
    await S().addChore(chore('c3', { requiresApproval: true }));
    await S().generateInstances();
    const [inst] = todayOf(A, 'c3');
    restore();
    await S().setRequireApprovalDefault(false);
    expect((await dbGet('choreInstances', inst.id))?.approvalRequired).toBe(true);
    expect((await dbGet('choreInstances', todayOf(A, 'c2')[0].id))?.approvalRequired).toBe(false);
  });

  it('control: an edit still re-values unfinished work', async () => {
    await S().updateChore({ ...c1(), title: 'New name', points: 20 });
    const stored = await dbGet('choreInstances', todayOf(A, 'c1')[0].id);
    expect(stored).toMatchObject({ choreTitle: 'New name', pointValue: 20, status: 'pending' });
  });
});

describe('a deduction is capped by the stored balance', () => {
  it('two tabs cannot take the same points twice', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await S().approveInstance(inst.id, { approvedBy: PARENT });
    const restore = staleTab();
    await S().applyPenalty(A, 10, 'Broke a window', PARENT);
    restore();

    expect(await S().applyPenalty(A, 10, 'Broke a window', PARENT)).toBeNull();
    // Nothing taken, and this tab now shows the real balance.
    expect(S().getLedger(A).earned).toBe(0);
    await S().loadAll();
    expect(S().getLedger(A).earned).toBe(0);
  });

  it('takes only what is left', async () => {
    const [inst] = todayOf(A, 'c2');
    await complete(inst);
    expect((await S().applyPenalty(A, 50, 'Late', PARENT))?.pointValue).toBe(-7);
  });
});

describe('deleting a child removes everything stored for them', () => {
  it('including records this tab never saw', async () => {
    const restore = staleTab();
    await S().submitFreeformExtra(A, 'Helped with shopping');
    await dbPut('gameTimeEntries', {
      id: 'g1', memberId: A, minutes: 5, kind: 'adjustment', at: '2026-01-01T00:00:00.000Z', day: '2026-01-01',
    } as never);
    restore();
    useGameTimeStore.setState({ entries: [], sessions: [] });

    await S().purgeMember(A);
    await useFamilyStore.getState().removeMember(A);
    expect((await dbGetAll('choreInstances')).filter((i) => i.assigneeId === A)).toEqual([]);
    expect(await dbGetAll('gameTimeEntries')).toEqual([]);
    expect(backupWarnings(await buildBackupPayload())).toEqual([]);
  });

  it('including their photos, so the next export does not carry them', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    await savePhotoForInstance(inst.id, 'data:image/jpeg;base64,/9j/');
    await S().setCompletionPhoto(inst.id, new Date().toISOString());
    await S().purgeMember(A);
    expect(await photoGetAll()).toEqual([]);
  });

  it('and an export never includes a photo whose chore is gone', async () => {
    await savePhotoForInstance('no-such-chore', 'data:image/jpeg;base64,/9j/');
    expect((await buildBackupPayload()).photos).toEqual([]);
  });
});

describe('daily generation checks the stored chore', () => {
  const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d; };

  it('does not hand out a chore another tab deleted', async () => {
    const restore = staleTab();
    await S().retireChore('c2');            // no history, so it is deleted outright
    restore();
    await S().generateInstances(tomorrow());
    expect((await dbGetAll('choreInstances')).filter((i) => i.choreId === 'c2')).toEqual([]);
  });

  it('does not hand a chore to a child another tab took it from', async () => {
    const restore = staleTab();
    await S().updateChore({ ...S().chores.find((c) => c.id === 'c2')!, assigneeIds: [B] });
    restore();
    await S().generateInstances(tomorrow());
    expect((await dbGetAll('choreInstances')).filter((i) => i.choreId === 'c2' && i.assigneeId === A)).toEqual([]);
  });
});

describe('a refused decision shows what is stored, so the queue does not keep a dead item', () => {
  for (const act of ['approveInstance', 'rejectInstance', 'sendBackInstance'] as const) {
    it(act, async () => {
      const [inst] = todayOf(A, 'c1');
      await complete(inst);
      const restore = staleTab();
      await S().approveInstance(inst.id, { approvedBy: PARENT });
      restore();
      await S()[act](inst.id, {});
      expect(S().instances.find((i) => i.id === inst.id)?.approvedAt).toBeDefined();
    });
  }

  it('drops an item that no longer exists', async () => {
    const [inst] = todayOf(A, 'c1');
    await complete(inst);
    const restore = staleTab();
    await S().purgeMember(A);
    restore();
    await S().approveInstance(inst.id, {});
    expect(S().instances.find((i) => i.id === inst.id)).toBeUndefined();
  });

  it('a reward request settled in another tab leaves the queue', async () => {
    await S().addReward({ id: 'r1', title: 'Treat', pointCost: 5, icon: '🍦', active: true });
    await complete(todayOf(A, 'c2')[0]);
    const req = (await S().requestReward('r1', A))!;
    const restore = staleTab();
    await S().rejectRedemption(req.id, PARENT);
    restore();
    expect(await S().approveRedemption(req.id, PARENT)).toBe('gone');
    expect(S().redemptions.find((r) => r.id === req.id)?.status).toBe('rejected');
  });
});
