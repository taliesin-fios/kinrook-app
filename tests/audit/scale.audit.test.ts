/**
 * Audit (Oct 2026): how the derived-everything design copes with two years of
 * history. Nothing is ever pruned, and every balance, streak and dashboard
 * card re-derives from the full instance table, so cost grows with history.
 *
 * Measurement only - no thresholds. Figures are printed for the report and
 * are fake-indexeddb in jsdom, so read them as relative, not absolute.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { dbPutMany } from '../../src/db/indexedDB';
import { buildBackupPayload } from '../../src/lib/backup';
import { buildHistory } from '../../src/lib/history';
import { localDateStr } from '../../src/lib/utils';
import { A, B, C, S, at, chore, freshDb, seed } from './harness';
import type { ChoreInstance } from '../../src/types';

const KIDS = [A, B, C];
const DAYS = 730;
const CHORES = Array.from({ length: 10 }, (_, n) => chore(`c${n}`, { assigneeIds: KIDS, points: 1 + (n % 5) }));

async function time<T>(fn: () => Promise<T> | T): Promise<[T, number]> {
  const t0 = performance.now();
  const out = await fn();
  return [out, Math.round(performance.now() - t0)];
}

describe('two years of history, three children, ten daily chores', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    at(2026, 10, 7, 9);
    await freshDb();
    await seed(CHORES);
    const rows: ChoreInstance[] = [];
    for (let d = DAYS; d >= 1; d--) {
      const due = localDateStr(new Date(2026, 9, 7 - d));
      for (const c of CHORES) for (const k of KIDS) {
        rows.push({
          id: `ci-${c.id}-${k}-${due}`, choreId: c.id, dueDate: due, assigneeId: k,
          status: d % 9 === 0 ? 'overdue' : 'done', completedAt: `${due}T18:00:00.000Z`,
          pointValue: c.points, approvalRequired: false, choreTitle: c.title,
        });
      }
    }
    await dbPutMany('choreInstances', rows);
  }, 120_000);
  afterAll(() => { vi.useRealTimers(); });

  it('reports load, generation, ledger, streak, history and backup timings', async () => {
    const [, load] = await time(() => S().loadAll());
    const n = S().instances.length;
    const [, gen] = await time(() => S().generateInstances());
    const [, ledger] = await time(() => KIDS.map((k) => S().getLedger(k)));
    const [, streak] = await time(() => KIDS.map((k) => S().getStreak(k)));
    const [, history] = await time(() => buildHistory({
      memberId: A, instances: S().instances, chores: S().chores, redemptions: [], rewards: [],
    }));
    // One FamilyDashboard render derives ledger + pending + streak per child.
    const [, dashboard] = await time(() => KIDS.map((k) => [S().getLedger(k), S().getPendingPoints(k), S().getStreak(k)]));
    const [payload, backup] = await time(() => buildBackupPayload());
    const backupKb = Math.round(JSON.stringify(payload).length / 1024);

    console.log(`[scale] instances=${n} loadAll=${load}ms generate=${gen}ms ledger(x3)=${ledger}ms ` +
      `streak(x3)=${streak}ms history=${history}ms dashboardDerive=${dashboard}ms backup=${backup}ms backupSize=${backupKb}KB`);
    expect(n).toBe(DAYS * CHORES.length * KIDS.length);
  }, 120_000);
});
