/**
 * Audit H11: with two grown-ups, "approved by" used to name whoever was added
 * first, whoever actually unlocked. One shared PIN cannot tell them apart, so
 * Family Settings now asks "Who's here?" and credits that grown-up. With one
 * grown-up nothing changes; with several and no answer, nobody is named.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminScreen } from '../src/screens/Admin/AdminScreen';
import { useFamilyStore } from '../src/store/familyStore';
import { actingParentId } from '../src/lib/utils';
import { buildHistory } from '../src/lib/history';
import type { FamilyMember, ChoreInstance, RewardRedemption } from '../src/types';
import type { GameTimeEntry } from '../src/lib/gameTime/types';
import { A, PARENT, S, boot, chore, completeToday, freshDb, seed, todayOf } from './audit/harness';

vi.mock('../src/components/shared/Clock', () => ({ Clock: () => null }));

const created = '2026-01-01T00:00:00.000Z';
const PAT: FamilyMember = { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: created };
const SAM: FamilyMember = { id: 'parent-2', name: 'Sam', role: 'parent', color: '#448844', icon: '👩', createdAt: created };
const ADA: FamilyMember = { id: A, name: 'Ada', role: 'child', color: '#884488', icon: '🦊', createdAt: created };

describe('actingParentId', () => {
  it('is the only grown-up when there is one, chosen or not', () => {
    expect(actingParentId([PAT, ADA])).toBe(PARENT);
    expect(actingParentId([PAT, ADA], 'someone-else')).toBe(PARENT);
  });

  it('is the chosen grown-up when there are several', () => {
    expect(actingParentId([PAT, SAM, ADA], SAM.id)).toBe(SAM.id);
  });

  it('names nobody with several grown-ups and no choice, instead of the first one', () => {
    expect(actingParentId([PAT, SAM, ADA])).toBeUndefined();
    expect(actingParentId([PAT, SAM, ADA], null)).toBeUndefined();
  });

  it('ignores a choice that is a child or no longer in the family', () => {
    expect(actingParentId([PAT, SAM, ADA], A)).toBeUndefined();
    expect(actingParentId([PAT, SAM, ADA], 'removed-parent')).toBeUndefined();
  });

  it('has nobody when there are no grown-ups', () => {
    expect(actingParentId([ADA])).toBeUndefined();
  });
});

describe('the choice lasts only while settings are unlocked', () => {
  it('is cleared by the lock, so the next person is asked again', () => {
    useFamilyStore.setState({ members: [PAT, SAM, ADA] });
    useFamilyStore.getState().unlockParent();
    useFamilyStore.getState().setActingParent(SAM.id);
    expect(useFamilyStore.getState().actingParentId).toBe(SAM.id);
    useFamilyStore.getState().lockParent();
    expect(useFamilyStore.getState().actingParentId).toBeNull();
  });
});

describe('history names the grown-up', () => {
  const members = [PAT, SAM, ADA];
  const done = (over: Partial<ChoreInstance>): ChoreInstance => ({
    id: 'ci', choreId: 'c1', dueDate: '2026-09-13', assigneeId: A, status: 'done',
    completedAt: '2026-09-13T09:00:00.000Z', pointValue: 5, choreTitle: 'Dishes', ...over,
  });
  const build = (over: Partial<Parameters<typeof buildHistory>[0]>) =>
    buildHistory({ memberId: A, chores: [], instances: [], redemptions: [], rewards: [], members, ...over });

  it('on an approved chore', () => {
    const [row] = build({ instances: [done({ approvalRequired: true, approvedAt: '2026-09-13T10:00:00.000Z', approvedBy: SAM.id })] });
    expect(row).toMatchObject({ kind: 'earned', detail: 'Approved by Sam', by: 'Sam' });
  });

  it('not on a chore that never needed approval', () => {
    const [row] = build({ instances: [done({ approvalRequired: false, approvedBy: SAM.id })] });
    expect(row.by).toBeUndefined();
    expect(row.detail).toBeUndefined();
  });

  it('on a reward approved and then given back', () => {
    const r: RewardRedemption = {
      id: 'r1', rewardId: 'gone', memberId: A, pointsSpent: 10, status: 'refunded',
      requestedAt: '2026-09-13T08:00:00.000Z', resolvedAt: '2026-09-13T09:00:00.000Z', resolvedBy: PAT.id,
      refundedAt: '2026-09-13T11:00:00.000Z', refundedBy: SAM.id,
    };
    const rows = build({ redemptions: [r] });
    expect(rows.find((x) => x.kind === 'refunded')?.detail).toBe('Given back by Sam');
    expect(rows.find((x) => x.kind === 'spent')?.detail).toBe('Approved by Pat');
  });

  it('on minutes a grown-up gave', () => {
    const e = { id: 'e1', memberId: A, kind: 'adjustment', minutes: 15, at: '2026-09-13T09:00:00.000Z', day: '2026-09-13', parentId: PAT.id } as GameTimeEntry;
    const [row] = build({ entries: [e] });
    expect(row.detail).toBe('Given by Pat');
  });

  it('falls back to "a grown-up" when nobody was recorded or they were removed', () => {
    const e = { id: 'e1', memberId: A, kind: 'adjustment', minutes: 15, at: '2026-09-13T09:00:00.000Z', day: '2026-09-13', parentId: 'removed' } as GameTimeEntry;
    const [row] = build({ entries: [e] });
    expect(row.detail).toBe('Given by a grown-up');
    expect(row.by).toBeUndefined();
  });
});

describe("Family Settings asks who's here", () => {
  beforeEach(async () => {
    localStorage.clear();
    await freshDb();
    useFamilyStore.setState({ actingParentId: null });
  });
  afterEach(() => cleanup());

  async function openAdmin() {
    render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Settings areas' })).toBeInTheDocument());
  }

  it('does not ask a family with one grown-up', async () => {
    useFamilyStore.setState({ members: [PAT, ADA] });
    await openAdmin();
    expect(screen.queryByRole('radiogroup', { name: "Who's here?" })).toBeNull();
  });

  it('credits the grown-up who picked themselves, not the first one added', async () => {
    const user = userEvent.setup();
    useFamilyStore.setState({ members: [PAT, SAM, ADA] });
    await seed([chore('c1', { requiresApproval: true })]);
    await boot();
    await completeToday(A, 'c1');
    await openAdmin();

    const group = screen.getByRole('radiogroup', { name: "Who's here?" });
    expect(group).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Sam/ }));
    expect(screen.getByRole('radio', { name: /Sam/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /Pat/ })).toHaveAttribute('aria-checked', 'false');

    await user.click(screen.getByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(todayOf(A, 'c1')[0].approvedAt).toBeTruthy());
    expect(todayOf(A, 'c1')[0].approvedBy).toBe(SAM.id);
    expect(S().instances.find((i) => i.choreId === 'c1')?.approvedBy).toBe(SAM.id);
  });

  it('credits nobody when no one has picked', async () => {
    const user = userEvent.setup();
    useFamilyStore.setState({ members: [PAT, SAM, ADA] });
    await seed([chore('c1', { requiresApproval: true })]);
    await boot();
    await completeToday(A, 'c1');
    await openAdmin();

    await user.click(screen.getByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(todayOf(A, 'c1')[0].approvedAt).toBeTruthy());
    expect(todayOf(A, 'c1')[0].approvedBy).toBeUndefined();
  });
});
