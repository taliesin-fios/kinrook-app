/**
 * "Send back" (deep audit H12): a grown-up returns finished work to be done
 * again, with a note the child sees. Before this, the only "no" was Dismiss,
 * which made the chore vanish and showed the note nowhere.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { dbGetAll } from '../src/db/indexedDB';
import { useFamilyStore } from '../src/store/familyStore';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { A, PARENT, S, at, boot, chore, completeToday, freshDb, seed, todayOf } from './audit/harness';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(2026, 10, 7, 9);
  await freshDb();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('sending a chore back', () => {
  it('returns it to To Do with the note, earning nothing until it is done and approved', async () => {
    await seed([chore('car', { title: 'Wash the car', requiresApproval: true, points: 10 })]);
    await boot();
    await completeToday(A);
    await S().sendBackInstance(todayOf(A)[0].id, { note: 'The wheels are still muddy', parentId: PARENT });

    const [inst] = todayOf(A);
    expect(inst.status).toBe('pending');
    expect(inst.completedAt).toBeUndefined();
    expect(inst.sentBackNote).toBe('The wheels are still muddy');
    expect(inst.sentBackBy).toBe(PARENT);
    expect((await dbGetAll('choreInstances'))[0].status).toBe('pending');
    expect(S().getPendingPoints(A)).toBe(0);

    // Redone and approved: the points arrive as usual.
    await completeToday(A);
    await S().approveInstance(todayOf(A)[0].id, { approvedBy: PARENT });
    expect(S().getLedger(A).earned).toBe(10);
  });

  it('an earlier day goes back as overdue, not as today\'s', async () => {
    await seed([chore('car', { requiresApproval: true })]);
    at(2026, 10, 6, 9); await boot(); await completeToday(A);
    at(2026, 10, 7, 9); await boot();
    const tue = S().instances.find((i) => i.dueDate === '2026-10-06')!;
    await S().sendBackInstance(tue.id, { parentId: PARENT });
    expect(S().instances.find((i) => i.id === tue.id)!.status).toBe('overdue');
  });

  it('does nothing to work that was already approved, or is not finished', async () => {
    await seed([chore('car', { requiresApproval: true })]);
    await boot();
    const pending = todayOf(A)[0];
    await S().sendBackInstance(pending.id, { note: 'x' });
    expect(todayOf(A)[0].sentBackAt).toBeUndefined();

    await completeToday(A);
    await S().approveInstance(pending.id, { approvedBy: PARENT });
    await S().sendBackInstance(pending.id, { note: 'x' });
    expect(todayOf(A)[0].status).toBe('done');
    expect(todayOf(A)[0].sentBackAt).toBeUndefined();
  });

  it('the child sees the note on the chore', async () => {
    await seed([chore('car', { title: 'Wash the car', requiresApproval: true })]);
    useFamilyStore.setState({
      members: [{ id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' }],
      activeChildId: A,
    });
    await boot();
    await completeToday(A);
    await S().sendBackInstance(todayOf(A)[0].id, { note: 'The wheels are still muddy' });
    render(<ChoresScreen />);
    expect(screen.getByText(/Sent back: "The wheels are still muddy"/)).toBeInTheDocument();
  });
});
