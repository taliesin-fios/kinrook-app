/**
 * Checkpoint 3: routines and household transitions (Morning, After school, Bedtime, Leaving home).
 *
 * - The schedule rules: window boundaries, time left, next event.
 * - One shared "what's next" calculation, three age presentations.
 * - A routine step is the chore: completing it writes exactly one completion.
 * - Progress survives a reload and resets on the next day.
 * - Starter packs are previewed and adjusted before anything is created.
 * - New routine fields round-trip through a backup with no schema change.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { StarterRoutinePicker } from '../src/components/parents/StarterRoutinePicker';
import { ROUTINE_TAP_COOLDOWN_MS } from '../src/components/kids/RoutineNowCard';
import * as idb from '../src/db/indexedDB';
import { useFamilyStore } from '../src/store/familyStore';
import { useCalendarStore } from '../src/store/calendarStore';
import { dbGetAll } from '../src/db/indexedDB';
import { buildBackupPayload, assertValidBackup, restoreBackupPayload } from '../src/lib/backup';
import {
  isInWindow, minutesLeftInWindow, formatMinutes, nextEventFor, routineNow,
  normaliseBringItems, hasWindow, MAX_BRING_ITEMS,
} from '../src/lib/routineSchedule';
import {
  STARTER_PACKS, starterPack, defaultChoice, validateChoice, buildStarterRoutine,
} from '../src/lib/routineStarterPacks';
import { localDateStr } from '../src/lib/utils';
import type { AgeGroup, Chore, ChoreInstance, Event, FamilyMember, Routine } from '../src/types';
import { A, B, PARENT, S, chore, freshDb, seed } from './audit/harness';

// Monday 5 October 2026, local time.
const mon = (h: number, m = 0, s = 0) => new Date(2026, 9, 5, h, m, s);

function routine(id: string, over: Partial<Routine> = {}): Routine {
  return {
    id, title: 'Morning', icon: '🌅', order: 0, active: true,
    startTime: '06:30', endTime: '08:30', createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z', ...over,
  };
}
function inst(id: string, choreId: string, over: Partial<ChoreInstance> = {}): ChoreInstance {
  return { id, choreId, dueDate: '2026-10-05', assigneeId: A, status: 'pending', ...over } as ChoreInstance;
}
function event(id: string, startIso: string, over: Partial<Event> = {}): Event {
  return { id, title: `Event ${id}`, start: startIso, end: startIso, allDay: false, memberIds: [], updatedAt: '', ...over };
}

describe('routine schedule rules', () => {
  const r = routine('r');

  it('is inside its window from the start minute up to, not including, the end', () => {
    expect(isInWindow(r, mon(6, 29, 59))).toBe(false);
    expect(isInWindow(r, mon(6, 30))).toBe(true);
    expect(isInWindow(r, mon(8, 29, 59))).toBe(true);
    expect(isInWindow(r, mon(8, 30))).toBe(false);
  });

  it('treats a missing, malformed or backwards window as no window', () => {
    expect(hasWindow(routine('x', { startTime: undefined, endTime: undefined }))).toBe(false);
    expect(hasWindow(routine('x', { startTime: '7:00', endTime: '08:00' }))).toBe(false);
    expect(hasWindow(routine('x', { startTime: '09:00', endTime: '08:00' }))).toBe(false);
    expect(hasWindow(routine('x', { startTime: '24:00', endTime: '25:00' }))).toBe(false);
    expect(isInWindow(routine('x', { startTime: '09:00', endTime: '08:00' }), mon(8, 30))).toBe(false);
  });

  it('counts whole minutes left, never zero while inside', () => {
    expect(minutesLeftInWindow(r, mon(8, 0))).toBe(30);
    expect(minutesLeftInWindow(r, mon(8, 29, 30))).toBe(1);
    expect(minutesLeftInWindow(r, mon(9, 0))).toBe(0);
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(80)).toBe('1 h 20 min');
  });

  it('finds the next timed event today for this child or the whole family', () => {
    const now = mon(7, 0);
    const events = [
      event('mine',   mon(8, 15).toISOString(), { memberIds: [A] }),
      event('family', mon(7, 45).toISOString()),
      event('sib',    mon(7, 10).toISOString(), { memberIds: [B] }),
      event('allday', '2026-10-05', { allDay: true }),
      event('past',   mon(6, 0).toISOString()),
      event('far',    mon(11, 0).toISOString()),
      event('tomorrow', new Date(2026, 9, 6, 7, 30).toISOString()),
    ];
    expect(nextEventFor(events, A, now)).toEqual({ event: events[1], minutesUntil: 45 });
    expect(nextEventFor([events[0]], A, now)?.minutesUntil).toBe(75);
    expect(nextEventFor(events.slice(2), A, now)).toBeNull();
  });

  it('cleans bring-with-you items, and drops damaged values instead of crashing', () => {
    expect(normaliseBringItems(['  Lunch ', '', 'lunch', 'Water bottle'])).toEqual(['Lunch', 'Water bottle']);
    expect(normaliseBringItems([null, 5, 'Hat', { x: 1 }])).toEqual(['Hat']);
    expect(normaliseBringItems(5)).toEqual([]);
    expect(normaliseBringItems('Lunch')).toEqual([]);
    expect(normaliseBringItems(Array.from({ length: 10 }, (_, i) => `Item ${i}`))).toHaveLength(MAX_BRING_ITEMS);
  });
});

describe('routineNow: one calculation for every age', () => {
  const chores: Chore[] = [
    chore('dress', { title: 'Get dressed', routineId: 'm', routineOrder: 0 }),
    chore('teeth', { title: 'Brush teeth', routineId: 'm', routineOrder: 2 }),
    chore('eat',   { title: 'Breakfast',   routineId: 'm', routineOrder: 1, requiresApproval: true }),
    chore('loose', { title: 'Feed cat' }),
  ];

  it('orders steps by routine order and gives next and then', () => {
    const now = routineNow({
      routines: [routine('m')], chores, events: [], childId: A, now: mon(7),
      todayInstances: [inst('i-teeth', 'teeth'), inst('i-dress', 'dress'), inst('i-eat', 'eat'), inst('i-loose', 'loose')],
    })!;
    expect(now.steps.map((i) => i.id)).toEqual(['i-dress', 'i-eat', 'i-teeth']);
    expect(now.next?.id).toBe('i-dress');
    expect(now.then?.id).toBe('i-eat');
    expect(now.totalCount).toBe(3);
  });

  it('counts a step waiting for approval as done, and leaves skipped steps out', () => {
    const now = routineNow({
      routines: [routine('m')], chores, events: [], childId: A, now: mon(7),
      todayInstances: [
        inst('i-dress', 'dress', { status: 'done' }),
        inst('i-eat', 'eat', { status: 'done' }),          // awaiting approval
        inst('i-teeth', 'teeth', { status: 'dismissed' }), // skipped
      ],
    })!;
    expect(now.totalCount).toBe(2);
    expect(now.doneCount).toBe(2);
    expect(now.next).toBeNull();
  });

  it('is null outside the window, for an inactive routine, or with no steps for this child', () => {
    const base = { chores, events: [], childId: A, todayInstances: [inst('i-dress', 'dress')] };
    expect(routineNow({ ...base, routines: [routine('m')], now: mon(9) })).toBeNull();
    expect(routineNow({ ...base, routines: [routine('m', { active: false })], now: mon(7) })).toBeNull();
    expect(routineNow({ ...base, routines: [routine('m')], now: mon(7), childId: B })).toBeNull();
  });

  it('picks the lower order when windows overlap, skipping one with nothing for the child', () => {
    const both = [routine('m', { order: 1 }), routine('other', { order: 0, title: 'Other' })];
    const now = routineNow({ routines: both, chores, events: [], childId: A, now: mon(7), todayInstances: [inst('i-dress', 'dress')] });
    expect(now?.routine.id).toBe('m');
  });
});

describe('starter packs', () => {
  it('offers Morning, After school, Bedtime and Leaving home, each previewable with steps and times', () => {
    expect(STARTER_PACKS.map((p) => p.key)).toEqual(['morning', 'after-school', 'bedtime', 'leaving-home']);
    for (const p of STARTER_PACKS) {
      expect(p.steps.length).toBeGreaterThan(2);
      expect(p.startTime < p.endTime).toBe(true);
    }
  });

  it('builds a routine whose steps are ordinary chores, in order, only the kept ones', () => {
    const pack = starterPack('morning');
    const choice = { ...defaultChoice(pack, [A, B]), stepKeys: ['dressed', 'teeth', 'bag'], title: '  School mornings ' };
    let n = 0;
    const { routine: r, chores } = buildStarterRoutine(pack, choice, {
      parentId: PARENT, nextOrder: 3, now: new Date('2026-10-01T00:00:00Z'), id: (p) => `${p}-${++n}`,
    });
    expect(r).toMatchObject({ title: 'School mornings', order: 3, startTime: '06:30', endTime: '08:30', active: true });
    expect(r.bringItems).toEqual(['Water bottle', 'Lunch', 'Homework folder']);
    expect(chores.map((c) => c.title)).toEqual(['Get dressed', 'Brush teeth', 'Pack school bag']);
    expect(chores.map((c) => c.routineOrder)).toEqual([0, 1, 2]);
    for (const c of chores) {
      expect(c).toMatchObject({ routineId: r.id, assigneeIds: [A, B], frequency: 'weekly', weekDays: [1, 2, 3, 4, 5], requiresApproval: false });
    }
  });

  it('refuses a cleared time field rather than saving a routine that never shows', () => {
    const pack = starterPack('morning');
    expect(validateChoice({ ...defaultChoice(pack, [A]), startTime: '' })).toEqual(['Set a start and an end time.']);
    expect(validateChoice({ ...defaultChoice(pack, [A]), endTime: '' })).toEqual(['Set a start and an end time.']);
  });

  it('Bedtime runs every evening and Leaving home suggests Saturday with things to bring', () => {
    const bed = starterPack('bedtime');
    expect(bed.weekDays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(bed.startTime >= '18:00' && bed.endTime <= '23:59').toBe(true);
    const out = starterPack('leaving-home');
    expect(out.weekDays).toEqual([6]);
    expect(out.bringItems.length).toBeGreaterThan(0);
    for (const p of [bed, out]) {
      expect(validateChoice(defaultChoice(p, [A]))).toEqual([]);
      expect(new Set(p.steps.map((s) => s.key)).size).toBe(p.steps.length);
    }
  });

  it('saves the days the parent picked, in week order, and refuses none', () => {
    const pack = starterPack('leaving-home');
    const choice = { ...defaultChoice(pack, [A]), weekDays: [6, 3, 3] as (0 | 1 | 2 | 3 | 4 | 5 | 6)[] };
    const { chores } = buildStarterRoutine(pack, choice, { parentId: PARENT, nextOrder: 0 });
    for (const c of chores) expect(c.weekDays).toEqual([3, 6]);
    expect(validateChoice({ ...choice, weekDays: [] })).toEqual(['Choose at least one day.']);
  });

  it('refuses an empty name, no steps, no children or a backwards window', () => {
    const pack = starterPack('after-school');
    expect(validateChoice(defaultChoice(pack, [A]))).toEqual([]);
    expect(validateChoice({ ...defaultChoice(pack, [A]), title: ' ', stepKeys: [], assigneeIds: [], startTime: '18:00' }))
      .toHaveLength(4);
  });
});

const KID = (ageGroup: AgeGroup): FamilyMember => ({
  id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', ageGroup, createdAt: '2026-01-01T00:00:00.000Z',
});

async function setupMorning(ageGroup: AgeGroup, at: Date) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at);
  await freshDb();
  useCalendarStore.setState({ events: [event('bus', mon(7, 40).toISOString(), { title: 'School bus' })] });
  useFamilyStore.setState({
    members: [
      { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
      KID(ageGroup),
    ],
    activeChildId: A,
  });
  await S().loadAll();
  const pack = starterPack('morning');
  const { routine: r, chores } = buildStarterRoutine(pack, defaultChoice(pack, [A]), { parentId: PARENT, nextOrder: 0 });
  await S().addRoutineWithChores(r, chores);
  return r;
}

describe('the routine on the child screen', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); useCalendarStore.setState({ events: [] }); });

  it('Little: picture first, "First … Then …", read-aloud, no numbers', async () => {
    await setupMorning('little', mon(7, 0));
    render(<ChoresScreen />);
    const card = screen.getByTestId('routine-now');
    expect(card).toHaveAttribute('data-age', 'little');
    expect(within(card).getByText('Get dressed')).toBeInTheDocument();
    expect(within(card).getByTestId('routine-then')).toHaveTextContent('Then: Eat breakfast');
    expect(within(card).getByRole('button', { name: /Read aloud/ })).toBeInTheDocument();
    expect(within(card).queryByTestId('routine-time-left')).toBeNull();
    expect(within(card).getByTestId('routine-next-event')).toHaveTextContent('School bus soon');
    expect(within(card).getByTestId('routine-bring')).toHaveTextContent('Water bottle');
  });

  it('Kid: one obvious Done button, stars and minutes left', async () => {
    await setupMorning('kid', mon(7, 0));
    render(<ChoresScreen />);
    const card = screen.getByTestId('routine-now');
    expect(within(card).getByTestId('routine-time-left')).toHaveTextContent('1 h 30 min left · 0 of 5 done');
    expect(within(card).getByText('1 star')).toHaveClass('sr-only');
    expect(within(card).getAllByRole('button', { name: /^Done:/ })).toHaveLength(1);
    expect(within(card).getByTestId('routine-next-event')).toHaveTextContent('School bus in 40 min');
  });

  it('Big: the remaining agenda with points', async () => {
    await setupMorning('big', mon(7, 0));
    render(<ChoresScreen />);
    const agenda = screen.getByTestId('routine-agenda');
    expect(within(agenda).getAllByRole('listitem')).toHaveLength(5);
    expect(agenda).toHaveTextContent('Get dressed');
  });

  it('does not show outside the window, or on a day the routine does not run', async () => {
    await setupMorning('kid', mon(9, 0));
    render(<ChoresScreen />);
    expect(screen.queryByTestId('routine-now')).toBeNull();
    cleanup();
    vi.setSystemTime(new Date(2026, 9, 10, 7, 0));      // Saturday
    await S().generateInstances();
    render(<ChoresScreen />);
    expect(screen.queryByTestId('routine-now')).toBeNull();
  });

  it('Done completes the chore exactly once, moves to the next step, and survives a reload', async () => {
    await setupMorning('kid', mon(7, 0));
    render(<ChoresScreen />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done: Get dressed' })); });

    const dressedChore = S().chores.find((c) => c.title === 'Get dressed')!;
    const dressed = () => S().instances.filter((i) => i.choreId === dressedChore.id && i.dueDate === localDateStr());
    await waitFor(() => expect(dressed()[0]?.status).toBe('done'));
    expect(dressed()).toHaveLength(1);
    // The button now points at the next step but is held briefly, so a quick
    // second tap (a small child's double tap) cannot complete it as well.
    const nextBtn = screen.getByRole('button', { name: 'Done: Eat breakfast' });
    expect(nextBtn).toBeDisabled();
    await act(async () => { fireEvent.click(nextBtn); });
    const eatChore = S().chores.find((c) => c.title === 'Eat breakfast')!;
    expect(S().instances.find((i) => i.choreId === eatChore.id && i.dueDate === localDateStr())?.status).toBe('pending');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done: Eat breakfast' })).toBeEnabled(), { timeout: ROUTINE_TAP_COOLDOWN_MS + 1000 });
    expect(screen.queryByRole('button', { name: 'Done: Get dressed' })).toBeNull();

    // Reload: progress comes back from storage.
    cleanup();
    await S().loadAll();
    render(<ChoresScreen />);
    expect(screen.getByTestId('routine-time-left')).toHaveTextContent('1 of 5 done');
    const stored = (await dbGetAll('choreInstances')).filter((i) => i.choreId === dressedChore.id && i.dueDate === '2026-10-05');
    expect(stored).toHaveLength(1);
  });

  it('starts fresh the next school day', async () => {
    await setupMorning('kid', mon(7, 0));
    const dressedChore = S().chores.find((c) => c.title === 'Get dressed')!;
    const first = S().instances.find((i) => i.choreId === dressedChore.id && i.dueDate === '2026-10-05')!;
    await S().updateInstance({ ...first, status: 'done', completedAt: new Date().toISOString() });

    vi.setSystemTime(new Date(2026, 9, 6, 7, 0));       // Tuesday
    await S().generateInstances();
    render(<ChoresScreen />);
    expect(screen.getByTestId('routine-time-left')).toHaveTextContent('0 of 5 done');
    expect(screen.getByRole('button', { name: 'Done: Get dressed' })).toBeInTheDocument();
  });
});

describe('starter picker', () => {
  beforeEach(async () => { await freshDb(); await seed([]); });
  afterEach(() => cleanup());

  it('nothing is created until the parent confirms the previewed, adjusted routine', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<StarterRoutinePicker kids={[KID('kid')]} parentId={PARENT} nextOrder={0} onCreate={onCreate} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /After school/ }));
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Tidy up/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create routine' })); });
    expect(onCreate).toHaveBeenCalledTimes(1);
    const [r, chores] = onCreate.mock.calls[0] as [Routine, Chore[]];
    expect(r.title).toBe('After school');
    expect(chores.map((c) => c.title)).not.toContain('Tidy up');
    expect(chores).toHaveLength(4);
  });

  it('lets the parent change the days before creating Bedtime', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<StarterRoutinePicker kids={[KID('kid')]} parentId={PARENT} nextOrder={0} onCreate={onCreate} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Bedtime/ }));
    const friday = screen.getByRole('button', { name: 'Friday' });
    const saturday = screen.getByRole('button', { name: 'Saturday' });
    expect(friday).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(friday);
    fireEvent.click(saturday);
    expect(friday).toHaveAttribute('aria-pressed', 'false');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create routine' })); });
    const [r, chores] = onCreate.mock.calls[0] as [Routine, Chore[]];
    expect(r).toMatchObject({ title: 'Bedtime', startTime: '19:00', endTime: '20:30' });
    expect(chores[0].weekDays).toEqual([0, 1, 2, 3, 4]);
  });

  it('says when no day is picked instead of creating', async () => {
    const onCreate = vi.fn();
    render(<StarterRoutinePicker kids={[KID('kid')]} parentId={PARENT} nextOrder={0} onCreate={onCreate} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Leaving home/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Saturday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one day.');
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('says what is missing instead of creating', async () => {
    const onCreate = vi.fn();
    render(<StarterRoutinePicker kids={[KID('kid')]} parentId={PARENT} nextOrder={0} onCreate={onCreate} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Morning/ }));
    fireEvent.click(screen.getByRole('button', { name: /Ada/ }));     // deselect the only child
    fireEvent.click(screen.getByRole('button', { name: 'Create routine' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one child.');
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe('creating a starter routine safely', () => {
  beforeEach(async () => { await freshDb(); await S().loadAll(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('a failed save leaves no empty routine behind', async () => {
    const pack = starterPack('morning');
    const { routine: r, chores } = buildStarterRoutine(pack, defaultChoice(pack, [A]), { parentId: PARENT, nextOrder: 0 });
    vi.spyOn(idb, 'dbPutRoutineWithChores').mockRejectedValueOnce(new Error('disk full'));
    await expect(S().addRoutineWithChores(r, chores)).rejects.toThrow('disk full');
    expect(await dbGetAll('routines')).toEqual([]);
    expect(await dbGetAll('chores')).toEqual([]);
    expect(S().routines).toEqual([]);
  });

  it('pressing Create again after a failure saves one routine, not two', async () => {
    const onCreate = vi.fn()
      .mockRejectedValueOnce(new Error('generation failed'))
      .mockImplementation((r: Routine, c: Chore[]) => S().addRoutineWithChores(r, c));
    render(<StarterRoutinePicker kids={[KID('kid')]} parentId={PARENT} nextOrder={0} onCreate={onCreate} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Morning/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create routine' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create routine' })); });
    const [first] = onCreate.mock.calls[0] as [Routine, Chore[]];
    const [second, secondChores] = onCreate.mock.calls[1] as [Routine, Chore[]];
    expect(second.id).toBe(first.id);
    expect(new Set(secondChores.map((c) => c.id))).toEqual(new Set((onCreate.mock.calls[0][1] as Chore[]).map((c) => c.id)));
    // And the store replaces by id if the same routine is saved twice.
    await S().addRoutineWithChores(second, secondChores);
    expect(S().routines.filter((r) => r.title === 'Morning')).toHaveLength(1);
    expect(await dbGetAll('chores')).toHaveLength(5);
  });
});

describe('routine fields in backups', () => {
  beforeEach(async () => { await freshDb(); });

  it('window and bring items survive export and import, with no schema change', async () => {
    await S().addRoutine(routine('m', { bringItems: ['Lunch'] }));
    const payload = assertValidBackup(JSON.parse(JSON.stringify(await buildBackupPayload())));
    await freshDb();
    await restoreBackupPayload(payload);
    const [back] = await dbGetAll('routines');
    expect(back).toMatchObject({ startTime: '06:30', endTime: '08:30', bringItems: ['Lunch'] });
  });
});
