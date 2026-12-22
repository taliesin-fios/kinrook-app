/**
 * ChoresScreen's chore cards keep their DOM when something else on the screen
 * changes (CODE_HEALTH_AUDIT.md P11). They used to be components declared
 * inside ChoresScreen's render, so each render minted a new component type
 * and React remounted every card - resetting the tick animation and focus
 * every time one chore was ticked.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { useFamilyStore } from '../src/store/familyStore';
import { localDateStr } from '../src/lib/utils';
import { A, PARENT, S, chore, freshDb, seed } from './audit/harness';

describe('ChoresScreen card stability', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 8, 9, 0));
    await freshDb();
    await seed([chore('dishes', { title: 'Wash dishes' }), chore('bed', { title: 'Make bed' })]);
    useFamilyStore.setState({
      members: [
        { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      activeChildId: A,
    });
    await S().loadAll();
    await S().generateInstances();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('a card is the same DOM node after another chore is ticked', async () => {
    render(<ChoresScreen />);
    const before = screen.getByText('Make bed');
    const dishes = S().instances.find((i) => i.choreId === 'dishes' && i.dueDate === localDateStr())!;
    await act(async () => {
      await S().updateInstance({ ...dishes, status: 'done', completedAt: new Date().toISOString() });
    });
    expect(screen.getByText('Make bed')).toBe(before);
  });
});

describe('ChoresScreen and days the screen was off', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('shows an overdue chore the child saw, but not a day recorded while the screen was off', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await freshDb();
    await seed([chore('teeth', { title: 'Brush teeth' })]);
    useFamilyStore.setState({
      members: [{ id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' }],
      activeChildId: A,
    });
    vi.setSystemTime(new Date(2026, 9, 5, 9, 0)); await S().loadAll(); await S().generateInstances(); // Mon, not done
    vi.setSystemTime(new Date(2026, 9, 7, 9, 0)); await S().loadAll(); await S().generateInstances(); // Wed; Tue missed
    await S().setCarryOverDays(7);
    expect(S().instances.find((i) => i.dueDate === '2026-10-06')?.missed).toBe(true);

    render(<ChoresScreen />);
    // Wednesday's (today) and Monday's (seen, not done) - not Tuesday's.
    expect(screen.getAllByText('Brush teeth')).toHaveLength(2);
  });
});
