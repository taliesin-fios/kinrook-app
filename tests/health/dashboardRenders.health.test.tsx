/**
 * Code health audit (Oct 2026), Part B2: how often the kiosk home screen
 * renders and recomputes, and what each render costs, with two years of
 * history loaded.
 *
 * Measurement only. React's <Profiler> counts commits and their
 * actualDuration (jsdom, development React, so read durations as relative).
 * The pure ledger functions are wrapped with counters (vi.mock passthrough,
 * so the store getters that delegate to them are counted too) to see how
 * often the per-child
 * memos really recompute. Clock is mocked out: it re-renders itself every
 * second by design and would drown the dashboard's own commits.
 *
 * Only setInterval is faked (fake-indexeddb runs on real setTimeout and would
 * deadlock), which is enough to drive the dashboard's 60 s rerender tick and
 * NotificationCenter's 30 s scan.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Profiler, useEffect, useState, type ReactNode } from 'react';
import { render, act, screen, cleanup } from '@testing-library/react';
import { dbPut, dbPutMany } from '../../src/db/indexedDB';
import { useFamilyStore } from '../../src/store/familyStore';
import { useCalendarStore } from '../../src/store/calendarStore';
import { markWelcomeSeen } from '../../src/lib/welcome';
import { localDateStr } from '../../src/lib/utils';
import { FamilyDashboard } from '../../src/screens/Dashboard/FamilyDashboard';
import { CalendarScreen } from '../../src/screens/Calendar/CalendarScreen';
import { RewardsScreen } from '../../src/screens/Rewards/RewardsScreen';
import { A, B, C, PARENT, S, chore, freshDb, reward, seed } from '../audit/harness';
import type { ChoreInstance, FamilyMember } from '../../src/types';

vi.mock('../../src/components/shared/Clock', () => ({ Clock: () => null }));
vi.mock('../../src/lib/ledger', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/ledger')>();
  return {
    ...real,
    computeLedger: vi.fn((...a: Parameters<typeof real.computeLedger>) => { counters.ledger++; return real.computeLedger(...a); }),
    pendingPointsFor: vi.fn((...a: Parameters<typeof real.pendingPointsFor>) => { counters.pending++; return real.pendingPointsFor(...a); }),
    streakFor: vi.fn((...a: Parameters<typeof real.streakFor>) => { counters.streak++; return real.streakFor(...a); }),
  };
});

const KIDS = [A, B, C];
const CHORES = Array.from({ length: 10 }, (_, n) => chore(`c${n}`, { assigneeIds: KIDS, points: 1 + (n % 5) }));

function member(id: string, name: string, role: 'parent' | 'child'): FamilyMember {
  return { id, name, role, color: '#888888', icon: '🙂', createdAt: '2026-01-01T00:00:00.000Z' };
}

const commits: { id: string; phase: string; ms: number }[] = [];
const counters = vi.hoisted(() => ({ ledger: 0, streak: 0, pending: 0, events: 0 }));

function Probe({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Profiler id={id} onRender={(pid, phase, actualDuration) => { commits.push({ id: pid, phase, ms: actualDuration }); }}>
      {children}
    </Profiler>
  );
}

/** Snapshot the counters, run `fn`, report what happened in between. */
async function window_(label: string, fn: () => Promise<void> | void) {
  const c0 = commits.length;
  const k0 = { ...counters };
  await fn();
  const slice = commits.slice(c0);
  const total = slice.reduce((s, c) => s + c.ms, 0);
  const max = slice.reduce((m, c) => Math.max(m, c.ms), 0);
  const d = (k: keyof typeof counters) => counters[k] - k0[k];
  console.log(`[health-render] ${label}: commits=${slice.length} totalRenderMs=${total.toFixed(1)} maxCommitMs=${max.toFixed(1)} ` +
    `ledger=${d('ledger')} pendingPoints=${d('pending')} streak=${d('streak')}`);
  return { commits: slice.length, ledger: d('ledger'), streak: d('streak') };
}

/** Let fake-indexeddb callbacks and React effects settle on real timers. */
async function settle(ms = 50) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
}

describe('FamilyDashboard render cost with two years of history (measurement only)', () => {
  const host = { bump: () => {} };
  function Host() {
    const [, setN] = useState(0);
    useEffect(() => { host.bump = () => setN((n) => n + 1); }, []);
    return <Probe id="dashboard"><FamilyDashboard onSelectChild={() => {}} /></Probe>;
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await freshDb();
    await seed(CHORES, [reward('r1', 500)]);
    for (const m of [member(PARENT, 'Pat', 'parent'), member(A, 'Ada', 'child'), member(B, 'Ben', 'child'), member(C, 'Cy', 'child')]) {
      await dbPut('familyMembers', m);
    }
    const rows: ChoreInstance[] = [];
    for (let d = 730; d >= 1; d--) {
      const now = new Date();
      const due = localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - d));
      for (const c of CHORES) for (const k of KIDS) {
        rows.push({
          id: `ci-${c.id}-${k}-${due}`, choreId: c.id, dueDate: due, assigneeId: k, status: 'done',
          completedAt: `${due}T18:00:00.000Z`, pointValue: c.points, approvalRequired: false, choreTitle: c.title,
        });
      }
    }
    await dbPutMany('choreInstances', rows);
    await markWelcomeSeen();
    await useFamilyStore.getState().loadMembers();
    await S().loadAll();
    await S().generateInstances();
    await useCalendarStore.getState().loadAll();


  }, 180_000);

  afterAll(() => { cleanup(); vi.useRealTimers(); });

  // One test on purpose: Testing Library unmounts after every `it`.
  it('mount, idle, taps, parent re-render, unrelated store change', async () => {
    await window_('mount (21,900 instances)', async () => {
      render(<Host />);
      await settle(200);
    });

    const idle = await window_('idle 1 min', async () => {
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await settle();
    });
    expect(idle.commits).toBeGreaterThan(0);
    // The minute tick refreshes "starts in" text only; no child's balance or
    // streak is re-derived (it was 3 + 3 + 3 per minute before).
    expect(idle.ledger + idle.streak).toBe(0);

    await window_('idle 60 min', async () => {
      for (let i = 0; i < 60; i++) await act(async () => { vi.advanceTimersByTime(60_000); });
      await settle();
    });

    const today = localDateStr();
    const pending = S().instances.filter((i) => i.assigneeId === A && i.dueDate === today && i.status === 'pending').slice(0, 5);
    expect(pending).toHaveLength(5);
    await window_('5 chore taps', async () => {
      for (const inst of pending) {
        await act(async () => { await S().updateInstance({ ...inst, status: 'done', completedAt: new Date().toISOString() }); });
      }
      await settle();
    });

    // What App does to its whole tree on every calendar sync (it subscribes to sources).
    const parent = await window_('parent re-render, no data change', async () => {
      await act(async () => { host.bump(); });
      await settle();
    });
    expect(parent.ledger + parent.streak).toBe(0);

    await window_('calendar source added (dashboard does not read sources)', async () => {
      await act(async () => {
        await useCalendarStore.getState().addSource({
          id: 'src-x', type: 'ical', name: 'X', ownerId: A, color: '#123456', url: 'https://example.com/x.ics',
          createdAt: '2026-01-01T00:00:00.000Z',
        } as never);
      });
      await settle();
    });
  }, 120_000);
});

describe('screens that read store data only through getter functions', () => {
  afterAll(() => { cleanup(); });

  it('CalendarScreen on its own does not re-render when an event is added', async () => {
    cleanup();
    useFamilyStore.setState({ activeChildId: A });
    const c0 = commits.length;
    render(<Probe id="calendar"><CalendarScreen /></Probe>);
    await settle();
    const afterMount = commits.length;
    const start = new Date(); start.setHours(start.getHours() + 2, 0, 0, 0);
    const end = new Date(start); end.setHours(end.getHours() + 1);
    await act(async () => {
      await useCalendarStore.getState().addEvent({
        id: 'ev-new', title: 'Brand new dentist visit', start: start.toISOString(), end: end.toISOString(),
        allDay: false, memberIds: [A], updatedAt: new Date().toISOString(),
      });
    });
    await settle();
    const rerenders = commits.length - afterMount;
    const shown = screen.queryByText('Brand new dentist visit') !== null;
    console.log(`[health-render] CalendarScreen standalone: mountCommits=${afterMount - c0} commitsAfterAddEvent=${rerenders} newEventShown=${shown}`);
    // Was 0 commits and not shown: it relied on App re-rendering the tree.
    expect(shown).toBe(true);
  });

  it('RewardsScreen on its own does not re-render when a chore completion changes the balance', async () => {
    cleanup();
    useFamilyStore.setState({ activeChildId: A });
    render(<Probe id="rewards"><RewardsScreen /></Probe>);
    await settle();
    const before = S().getTotalPoints(A);
    const c0 = commits.length;
    const today = localDateStr();
    const inst = S().instances.find((i) => i.assigneeId === A && i.dueDate === today && i.status === 'pending')!;
    await act(async () => { await S().updateInstance({ ...inst, status: 'done', completedAt: new Date().toISOString() }); });
    await settle();
    const after = S().getTotalPoints(A);
    console.log(`[health-render] RewardsScreen standalone: balance ${before}->${after} commitsAfterCompletion=${commits.length - c0}`);
    // Was 0: the balance on screen stayed stale until the parent re-rendered.
    expect(after).toBe(before + 1);
    expect(commits.length - c0).toBeGreaterThan(0);
  });
});
