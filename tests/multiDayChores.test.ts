/**
 * Tests for multi-day weekly chores (Chore.weekDays) and the rotation math
 * that had to change to support them.
 *
 * The critical constraint: a single-day weekly chore's rotation sequence
 * must be byte-for-byte identical to what it was before multi-day support
 * existed, so existing families' chore assignments never shift underneath
 * them. The "equivalence" test below pins that exact sequence using the
 * same day-index arithmetic the store uses internally.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useChoreStore } from '../src/store/choreStore';
import type { Chore } from '../src/types';
import { keepFixturesStored } from './storedFixtures';

keepFixturesStored();

function makeChore(over: Partial<Chore>): Chore {
  return {
    id: 'chore-1',
    title: 'Chore',
    assigneeIds: ['kidA'],
    frequency: 'weekly',
    weekDay: 1,
    points: 1,
    requiresApproval: false,
    active: true,
    createdBy: 'parent-1',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}

describe('multi-day weekly chore generation', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('an explicit weekDays array generates one instance per selected day', async () => {
    useChoreStore.setState({
      chores: [makeChore({ weekDay: undefined, weekDays: [1, 3, 5], assigneeIds: ['kidA'] })],
    });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 3)); // a Wednesday in that week

    const dueDates = useChoreStore.getState().instances.map((i) => i.dueDate).sort();
    expect(dueDates).toEqual(['2026-06-01', '2026-06-03', '2026-06-05']);
  });

  it('BYDAY=MO,WE,FR in an imported rrule generates all three days, not just Monday', async () => {
    // 'custom' frequency with no weekDay/weekDays set, exactly what a
    // pre-existing multi-day rrule from a backup import looks like. The old
    // parseByday regex only matched the first BYDAY token and would have
    // silently collapsed this to a single Monday instance.
    useChoreStore.setState({
      chores: [makeChore({
        frequency: 'custom',
        weekDay: undefined,
        rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR',
        assigneeIds: ['kidA'],
      })],
    });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 3));

    const dueDates = useChoreStore.getState().instances.map((i) => i.dueDate).sort();
    expect(dueDates).toEqual(['2026-06-01', '2026-06-03', '2026-06-05']);
  });

  it('a legacy single weekDay (no weekDays field) still generates exactly one instance', async () => {
    useChoreStore.setState({ chores: [makeChore({ weekDay: 2 /* Tuesday */ })] }); // no weekDays
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 3));

    const insts = useChoreStore.getState().instances;
    expect(insts).toHaveLength(1);
    expect(insts[0].dueDate).toBe('2026-06-02');
  });
});

describe('weekly rotation equivalence (single-day must not shift)', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('a single-day weekly rotating chore follows the exact original A,B,C,A sequence', async () => {
    const chore = makeChore({
      weekDay: 1, // Monday
      assigneeIds: ['A', 'B', 'C'],
      rotate: true,
    });
    const mondays = [
      new Date(2026, 5, 1), new Date(2026, 5, 8),
      new Date(2026, 5, 15), new Date(2026, 5, 22),
    ];
    const sequence: string[] = [];
    for (const monday of mondays) {
      useChoreStore.setState({ chores: [chore], instances: [] }); // fresh state per week, isolate each generation
      await useChoreStore.getState().generateInstances(monday);
      sequence.push(useChoreStore.getState().instances[0].assigneeId);
    }
    // Computed independently from the day-index arithmetic documented in
    // choreStore.ts: floor(dayIndex(monday)/7) % 3, for these four Mondays.
    expect(sequence).toEqual(['A', 'B', 'C', 'A']);
  });
});

describe('multi-day rotation actually rotates (no fixed-weekday regression)', () => {
  beforeEach(() => {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [] });
  });

  it('Monday is not assigned to the same child every week when 3 kids share a 3-day/week chore', async () => {
    // Regression guard: an earlier design (cycle = weekBucket * daysThisWeek +
    // indexWithinWeek) permanently fixed each weekday to one child whenever
    // the assignee count evenly divided the day count - e.g. exactly this
    // 3-assignee/3-day case would assign Monday to the same child forever.
    const chore = makeChore({
      weekDay: undefined,
      weekDays: [1, 3, 5], // Mon/Wed/Fri
      assigneeIds: ['A', 'B', 'C'],
      rotate: true,
    });
    const weekStarts = [new Date(2026, 5, 1), new Date(2026, 5, 8), new Date(2026, 5, 15)];
    const mondayAssignees: string[] = [];
    for (const weekStart of weekStarts) {
      useChoreStore.setState({ chores: [chore], instances: [] });
      await useChoreStore.getState().generateInstances(weekStart);
      const monday = useChoreStore.getState().instances.sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      mondayAssignees.push(monday.assigneeId);
    }
    // All three weeks must not collapse to the same child.
    expect(new Set(mondayAssignees).size).toBeGreaterThan(1);
    // Occurrence counting with a one-step weekly shift (see
    // assigneesForOccurrence): Sunday-aligned week w gives Monday cycle 4w,
    // so these three weeks rotate through every child.
    expect(new Set(mondayAssignees).size).toBe(3);
  });

  it('generates a distinct-enough weekly pattern across Mon/Wed/Fri (not every day landing on the same child)', async () => {
    const chore = makeChore({
      weekDay: undefined,
      weekDays: [1, 3, 5],
      assigneeIds: ['A', 'B', 'C'],
      rotate: true,
    });
    useChoreStore.setState({ chores: [chore] });
    await useChoreStore.getState().generateInstances(new Date(2026, 5, 3));

    const byDate = useChoreStore.getState().instances.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    // Mon and Fri used to coincide - weeks were counted from a Thursday. With
    // three kids on three days, each now takes exactly one turn this week.
    expect(new Set(byDate.map((i) => i.assigneeId)).size).toBe(3);
  });
});

describe('multi-day rotation never gives one child back-to-back turns', () => {
  const cases: { days: (0 | 1 | 2 | 3 | 4 | 5 | 6)[]; kids: string[] }[] = [
    { days: [1, 3, 5], kids: ['A', 'B'] },
    { days: [1, 3, 5], kids: ['A', 'B', 'C'] },
    { days: [2, 4], kids: ['A', 'B'] },
    { days: [0, 6], kids: ['A', 'B'] },            // a weekend chore spans the week boundary
    { days: [1, 2, 3, 4], kids: ['A', 'B', 'C', 'D'] },
    { days: [1, 2, 3, 4, 5, 6], kids: ['A', 'B', 'C'] },
  ];

  it.each(cases)('$days shared by $kids', async ({ days, kids }) => {
    useChoreStore.setState({
      chores: [makeChore({ weekDay: undefined, weekDays: days, assigneeIds: kids, rotate: true })],
      instances: [],
    });
    // Eight weeks, generated the way the app does it: once per day.
    for (let d = 0; d < 56; d++) {
      await useChoreStore.getState().generateInstances(new Date(2026, 5, 1 + d));
    }
    const turns = useChoreStore.getState().instances
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .map((i) => i.assigneeId);

    for (let i = 1; i < turns.length; i++) {
      expect(turns[i], `turn ${i} repeats`).not.toBe(turns[i - 1]);
    }
    // Everyone gets a fair share: counts differ by at most one.
    const counts = kids.map((k) => turns.filter((t) => t === k).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });
});
