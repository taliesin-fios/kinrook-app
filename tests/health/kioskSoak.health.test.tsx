/**
 * Code health audit (Oct 2026), Part B5: a kiosk left on the family screen for
 * three days. Looks for leaked timers and listeners and for state that only
 * grows: toasts, the "already chimed" list, in-memory instances.
 *
 * Measurement only. Fakes Date, setTimeout and setInterval but not
 * setImmediate, which is what fake-indexeddb schedules on, so the midnight
 * generateInstances() that App's checkDay runs can still reach the database.
 * Clock is mocked out (it is a self-contained 1 s ticker with correct cleanup).
 */
import { describe, it, expect, afterAll, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { dbPut, dbPutMany } from '../../src/db/indexedDB';
import { useFamilyStore } from '../../src/store/familyStore';
import { useCalendarStore } from '../../src/store/calendarStore';
import { markWelcomeSeen } from '../../src/lib/welcome';
import { localDateStr } from '../../src/lib/utils';
import { FamilyDashboard } from '../../src/screens/Dashboard/FamilyDashboard';
import { A, B, C, PARENT, S, at, chore, freshDb, seed } from '../audit/harness';
import type { Event, FamilyMember } from '../../src/types';

vi.mock('../../src/components/shared/Clock', () => ({ Clock: () => null }));

const nodeProcess = (globalThis as unknown as { process: { memoryUsage(): { heapUsed: number } } }).process;
const KIDS = [A, B, C];
const HOURS = 72;

function member(id: string, name: string, role: 'parent' | 'child'): FamilyMember {
  return { id, name, role, color: '#888888', icon: '🙂', createdAt: '2026-01-01T00:00:00.000Z' };
}

/** Four timed events a day with per-occurrence ids, the way iCal expansion names them. */
function eventsFor(days: number): Event[] {
  const out: Event[] = [];
  for (let d = 0; d < days; d++) {
    for (const h of [8, 12, 16, 19]) {
      const start = new Date(2026, 9, 5 + d, h, 0);
      const end = new Date(start.getTime() + 3_600_000);
      out.push({
        id: `ev-series-${h}-${start.getTime()}`, title: `Thing at ${h}`, start: start.toISOString(), end: end.toISOString(),
        allDay: false, memberIds: [A], updatedAt: '2026-01-01T00:00:00.000Z',
      });
    }
  }
  return out;
}

describe('kiosk soak: family screen left open for three days (measurement only)', () => {
  afterAll(() => { cleanup(); vi.useRealTimers(); sessionStorage.clear(); });

  it('timers, listeners and growing state stay bounded', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    at(2026, 10, 5, 7, 0);
    await freshDb();
    sessionStorage.clear();
    await seed(Array.from({ length: 10 }, (_, n) => chore(`c${n}`, { assigneeIds: KIDS })));
    for (const m of [member(PARENT, 'Pat', 'parent'), member(A, 'Ada', 'child'), member(B, 'Ben', 'child'), member(C, 'Cy', 'child')]) {
      await dbPut('familyMembers', m);
    }
    await dbPutMany('events', eventsFor(4));
    await markWelcomeSeen();
    await useFamilyStore.getState().loadMembers();
    await S().loadAll();
    await S().generateInstances();
    await useCalendarStore.getState().loadAll();

    // Count listener registrations on window and document.
    const live = { window: 0, document: 0 };
    for (const [name, target] of [['window', window], ['document', document]] as const) {
      const add = target.addEventListener.bind(target) as (...a: unknown[]) => void;
      const remove = target.removeEventListener.bind(target) as (...a: unknown[]) => void;
      vi.spyOn(target, 'addEventListener').mockImplementation((...a: unknown[]) => { live[name]++; add(...a); });
      vi.spyOn(target, 'removeEventListener').mockImplementation((...a: unknown[]) => { live[name]--; remove(...a); });
    }

    render(<FamilyDashboard onSelectChild={() => {}} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    const notifiedLen = () => JSON.parse(sessionStorage.getItem('kinrook:notified-events') ?? '[]').length;
    const toastCount = () => document.querySelectorAll('[aria-label$="starting soon"]').length;
    const snapshot = (h: number) => {
      const heapMb = Math.round(nodeProcess.memoryUsage().heapUsed / 1048576);
      console.log(`[health-soak] t+${String(h).padStart(2)}h timers=${vi.getTimerCount()} windowListeners=${live.window} ` +
        `documentListeners=${live.document} toasts=${toastCount()} notifiedIds=${notifiedLen()} instances=${S().instances.length} heap~${heapMb}MB`);
      return vi.getTimerCount();
    };

    const timersAtStart = snapshot(0);
    let lastDay = localDateStr();
    let maxTimers = timersAtStart;
    const STEP_MS = 5 * 60_000;
    for (let t = STEP_MS; t <= HOURS * 3_600_000; t += STEP_MS) {
      await act(async () => { await vi.advanceTimersByTimeAsync(STEP_MS); });
      maxTimers = Math.max(maxTimers, vi.getTimerCount());
      const today = localDateStr();
      if (today !== lastDay) {
        // App.checkDay: regenerate on the new day, then a child does today's chores at 17:00 (below).
        lastDay = today;
        await act(async () => { await S().generateInstances(); });
      }
      const now = new Date();
      if (now.getHours() === 17 && now.getMinutes() === 0) {
        for (const inst of S().instances.filter((i) => i.assigneeId === A && i.dueDate === today && i.status === 'pending')) {
          await act(async () => { await S().updateInstance({ ...inst, status: 'done', completedAt: now.toISOString() }); });
        }
      }
      if (t % (24 * 3_600_000) === 0) snapshot(t / 3_600_000);
    }
    console.log(`[health-soak] peak timers over ${HOURS}h: ${maxTimers} (start ${timersAtStart})`);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timersAtStart + 4);
  }, 240_000);
});
