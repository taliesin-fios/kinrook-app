/**
 * Extra credit - bonus jobs a child can claim, and free-form "I did something
 * nobody listed" submissions.
 *
 * Both ride the existing chore-instance pipeline rather than introducing a
 * parallel one, so most of what matters here is that they enter it correctly:
 * a bonus job must not schedule itself, and a free-form entry must reach the
 * parent queue rather than quietly filing itself as finished and worth zero.
 */
import { photoGet } from '../src/db/indexedDB';
import { photoToDataUrl } from '../src/lib/photoBytes';
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore, visibleChores } from '../src/store/choreStore';
import { describeInstance } from '../src/lib/choreStatus';
import { FREEFORM_CHORE_ID, EXTRA_TITLE_MAX } from '../src/lib/extrasPrefs';
import { localDateStr } from '../src/lib/utils';
import type { Chore } from '../src/types';
import { keepFixturesStored } from './storedFixtures';

keepFixturesStored();

const KID = 'member-kid-1';
const OTHER = 'member-kid-2';
const today = localDateStr();

function chore(over: Partial<Chore> = {}): Chore {
  return {
    id: 'chore-wash-car', title: 'Wash the car', assigneeIds: [KID],
    frequency: 'once', points: 10, requiresApproval: false, active: true,
    createdBy: 'member-parent-1', updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function reset(chores: Chore[] = []) {
  useChoreStore.setState({
    chores, instances: [], rewards: [], redemptions: [],
    requireApprovalDefault: false,
  });
}

/** Pending approvals, selected exactly the way AdminScreen selects them. */
function pendingApprovals() {
  const { instances, chores } = useChoreStore.getState();
  return instances.filter((i) => {
    if (i.status !== 'done' || i.approvedAt) return false;
    return describeInstance(i, chores).requiresApproval;
  });
}

describe('bonus jobs', () => {
  beforeEach(() => reset());

  it('THE BUG: a bonus job must NOT schedule itself. It carries frequency "once" so the editor stays simple, and without the !c.bonus guard the "once" branch of generateInstances hands it to every assignee the instant a grown-up saves it - so every optional extra would appear as an assigned chore nobody agreed to.', async () => {
    reset([chore({ bonus: true, active: true })]);
    await useChoreStore.getState().generateInstances();
    expect(useChoreStore.getState().instances).toHaveLength(0);
  });

  it('an ordinary chore still generates, so the guard is not simply switching generation off', async () => {
    reset([chore({ frequency: 'daily' })]);
    await useChoreStore.getState().generateInstances();
    expect(useChoreStore.getState().instances).toHaveLength(1);
  });

  it('claiming creates a pending chore for that child', async () => {
    reset([chore({ bonus: true })]);
    const inst = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    expect(inst).not.toBeNull();
    expect(inst!.assigneeId).toBe(KID);
    expect(inst!.status).toBe('pending');
    expect(inst!.dueDate).toBe(today);
  });

  it('the claimed id cannot collide with a generated one', async () => {
    reset([chore({ bonus: true })]);
    const inst = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    expect(inst!.id.startsWith('cx-')).toBe(true);
    expect(inst!.id).not.toBe(`ci-chore-wash-car-${KID}-${today}`);
  });

  it('carries the point snapshot, and always requires approval even when the chore does not - a child who can both hand themselves a job and bank the points for it is pressing a button, not earning anything', async () => {
    reset([chore({ bonus: true, requiresApproval: false })]);
    const inst = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    expect(inst!.pointValue).toBe(10);
    expect(inst!.approvalRequired).toBe(true);
    expect(inst!.choreTitle).toBe('Wash the car');
  });

  it('points land only after a grown-up approves', async () => {
    reset([chore({ bonus: true })]);
    const inst = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    await useChoreStore.getState().updateInstance({
      ...useChoreStore.getState().instances[0],
      status: 'done', completedAt: new Date().toISOString(),
    });
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(0);

    await useChoreStore.getState().approveInstance(inst!.id);
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(10);
  });

  it('honours the per-day cap', async () => {
    reset([chore({ bonus: true, bonusLimitPerDay: 1 })]);
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', KID)).not.toBeNull();
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', KID)).toBeNull();
  });

  it('a cap above one allows repeat claims with distinct ids', async () => {
    reset([chore({ bonus: true, bonusLimitPerDay: 2 })]);
    const a = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    const b = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    expect(b).not.toBeNull();
    expect(a!.id).not.toBe(b!.id);
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', KID)).toBeNull();
  });

  it('a skipped claim frees the slot again rather than burning the day', async () => {
    reset([chore({ bonus: true, bonusLimitPerDay: 1 })]);
    const a = await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    await useChoreStore.getState().updateInstance({ ...a!, status: 'dismissed' });
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', KID)).not.toBeNull();
  });

  it('an empty assignee list means the job is offered to any child', async () => {
    reset([chore({ bonus: true, assigneeIds: [] })]);
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', OTHER)).not.toBeNull();
  });

  it('a job offered to one child cannot be taken by another', async () => {
    reset([chore({ bonus: true, assigneeIds: [KID] })]);
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', OTHER)).toBeNull();
  });

  it('a retired or unknown job cannot be claimed', async () => {
    reset([chore({ bonus: true, active: false })]);
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', KID)).toBeNull();
    expect(await useChoreStore.getState().claimBonusChore('no-such-chore', KID)).toBeNull();
  });

  it('an ordinary chore is not claimable through the bonus path', async () => {
    reset([chore({ bonus: false })]);
    expect(await useChoreStore.getState().claimBonusChore('chore-wash-car', KID)).toBeNull();
  });

  it('generateInstances leaves a claim alone - no duplicate, and not flipped overdue the same day', async () => {
    reset([chore({ bonus: true })]);
    await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    await useChoreStore.getState().generateInstances();
    const insts = useChoreStore.getState().instances;
    expect(insts).toHaveLength(1);
    expect(insts[0].status).toBe('pending');
  });
});

describe('free-form extras', () => {
  beforeEach(() => reset());

  it('THE BUG: the submission must resolve to a real Chore row. With none, resolveInstanceValue returns null, describeInstance reports requiresApproval false, the entry files itself under "done" instead of "waiting", and the parent approval queue - which selects on exactly that - never shows it. The request disappears with no error anywhere.', async () => {
    await useChoreStore.getState().submitFreeformExtra(KID, 'Weeded the whole garden');

    const { instances, chores } = useChoreStore.getState();
    expect(chores.some((c) => c.id === FREEFORM_CHORE_ID)).toBe(true);

    const view = describeInstance(instances[0], chores);
    expect(view.bucket).toBe('waiting');
    expect(view.requiresApproval).toBe(true);
    expect(pendingApprovals()).toHaveLength(1);
  });

  it('creates the hidden chore once, however many submissions there are', async () => {
    await useChoreStore.getState().submitFreeformExtra(KID, 'One');
    await useChoreStore.getState().submitFreeformExtra(KID, 'Two');
    expect(useChoreStore.getState().chores.filter((c) => c.id === FREEFORM_CHORE_ID)).toHaveLength(1);
    expect(useChoreStore.getState().instances).toHaveLength(2);
  });

  it('is worth nothing until a grown-up puts a number on it', async () => {
    const inst = await useChoreStore.getState().submitFreeformExtra(KID, 'Weeded the garden');
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(0);

    await useChoreStore.getState().approveInstance(inst!.id, { points: 4 });
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(4);
  });

  it('dismissing one awards nothing and takes it out of every bucket', async () => {
    const inst = await useChoreStore.getState().submitFreeformExtra(KID, 'Tidied the shed');
    const saved = useChoreStore.getState().instances[0];
    await useChoreStore.getState().updateInstance({ ...saved, status: 'dismissed' });

    const { instances, chores } = useChoreStore.getState();
    expect(describeInstance(instances[0], chores).bucket).toBeNull();
    expect(useChoreStore.getState().getLedger(KID).earned).toBe(0);
    expect(inst).not.toBeNull();
  });

  it('keeps what the child wrote as the title, trimmed and length-capped', async () => {
    await useChoreStore.getState().submitFreeformExtra(KID, '   Swept the porch   ');
    expect(useChoreStore.getState().instances[0].choreTitle).toBe('Swept the porch');

    await useChoreStore.getState().submitFreeformExtra(KID, 'x'.repeat(200));
    expect(useChoreStore.getState().instances[1].choreTitle).toHaveLength(EXTRA_TITLE_MAX);
  });

  it('refuses an empty description rather than filing a nameless request', async () => {
    expect(await useChoreStore.getState().submitFreeformExtra(KID, '   ')).toBeNull();
    expect(useChoreStore.getState().instances).toHaveLength(0);
  });

  it('keeps an optional note and photo', async () => {
    await useChoreStore.getState().submitFreeformExtra(KID, 'Washed the windows', {
      note: 'both sides', photoDataUrl: 'data:image/jpeg;base64,AAAA',
    });
    const inst = useChoreStore.getState().instances[0];
    expect(inst.completionNote).toBe('both sides');
    // Database v4: the photo is in the photos store, not inline (P8).
    expect(inst.photoDataUrl).toBeUndefined();
    expect(inst.hasPhoto).toBe(true);
    const photo = await photoGet(inst.id);
    expect(photo && photoToDataUrl(photo)).toBe('data:image/jpeg;base64,AAAA');
  });

  it('the hidden chore never generates instances of its own', async () => {
    await useChoreStore.getState().submitFreeformExtra(KID, 'Something');
    const before = useChoreStore.getState().instances.length;
    await useChoreStore.getState().generateInstances();
    expect(useChoreStore.getState().instances).toHaveLength(before);
  });

  it('is hidden from the chore list a grown-up manages', async () => {
    await useChoreStore.getState().submitFreeformExtra(KID, 'Something');
    expect(visibleChores(useChoreStore.getState().chores)).toHaveLength(0);
  });
});

describe('the synthetic rows never disturb generation', () => {
  it('generateInstances is a no-op over a store holding one of each extra kind', async () => {
    reset([chore({ bonus: true })]);
    await useChoreStore.getState().claimBonusChore('chore-wash-car', KID);
    await useChoreStore.getState().submitFreeformExtra(KID, 'Something extra');

    const before = useChoreStore.getState().instances.map((i) => i.id).sort();
    await useChoreStore.getState().generateInstances();
    expect(useChoreStore.getState().instances.map((i) => i.id).sort()).toEqual(before);
  });
});
