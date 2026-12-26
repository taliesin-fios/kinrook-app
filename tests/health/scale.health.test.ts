/**
 * Code health audit (Oct 2026), Part B3/B4: store and DB hot paths at 2 and
 * 5 years of history, with and without inline photo proof.
 *
 * Measurement only - no thresholds, same convention as
 * tests/audit/scale.audit.test.ts. fake-indexeddb in jsdom, so read the
 * figures as relative. Each `[health-scale]` line is quoted in
 * CODE_HEALTH_AUDIT.md.
 */
import { describe, it, expect, afterAll, vi } from 'vitest';
import { dbPutMany } from '../../src/db/indexedDB';
import { buildBackupPayload } from '../../src/lib/backup';
import { localDateStr } from '../../src/lib/utils';
import { A, B, C, S, at, chore, freshDb, seed } from '../audit/harness';
import type { ChoreInstance } from '../../src/types';

const nodeProcess = (globalThis as unknown as { process: { memoryUsage(): { heapUsed: number } } }).process;
const KIDS = [A, B, C];
const CHORES = Array.from({ length: 10 }, (_, n) => chore(`c${n}`, { assigneeIds: KIDS, points: 1 + (n % 5) }));

/**
 * A stand-in for one compressed photo: compressImage caps the long edge at
 * 320 px at JPEG quality 0.7. The browser run in the audit measured real
 * outputs; this length is the measured upper figure for a busy photo.
 */
const PHOTO_CHARS = 26_000;
const PHOTO = 'data:image/jpeg;base64,' + 'A'.repeat(PHOTO_CHARS - 23);

async function time<T>(fn: () => Promise<T> | T): Promise<[T, number]> {
  const t0 = performance.now();
  const out = await fn();
  return [out, Math.round(performance.now() - t0)];
}

function history(days: number, photosPerKidPerDay: number): ChoreInstance[] {
  const rows: ChoreInstance[] = [];
  for (let d = days; d >= 1; d--) {
    const due = localDateStr(new Date(2026, 9, 7 - d));
    CHORES.forEach((c, ci) => {
      for (const k of KIDS) {
        rows.push({
          id: `ci-${c.id}-${k}-${due}`, choreId: c.id, dueDate: due, assigneeId: k,
          status: d % 9 === 0 ? 'overdue' : 'done', completedAt: `${due}T18:00:00.000Z`,
          pointValue: c.points, approvalRequired: false, choreTitle: c.title,
          ...(ci < photosPerKidPerDay ? { photoDataUrl: PHOTO } : {}),
        });
      }
    });
  }
  return rows;
}

async function measure(label: string, days: number, photosPerKidPerDay = 0): Promise<void> {
  at(2026, 10, 7, 9);
  await freshDb();
  await seed(CHORES);
  await dbPutMany('choreInstances', history(days, photosPerKidPerDay));

  const heap0 = nodeProcess.memoryUsage().heapUsed;
  const [, load] = await time(() => S().loadAll());
  const heapMb = Math.round((nodeProcess.memoryUsage().heapUsed - heap0) / 1048576);
  const n = S().instances.length;
  const [, gen] = await time(() => S().generateInstances());
  // One child tap: ChoresScreen.handleTap -> updateInstance maps the whole array.
  const today = S().instances.find((i) => i.status === 'pending' && i.assigneeId === A)!;
  const [, tap] = await time(() => S().updateInstance({ ...today, status: 'done', completedAt: new Date().toISOString() }));
  const [, dash] = await time(() => KIDS.map((k) => [S().getLedger(k), S().getPendingPoints(k), S().getStreak(k)]));
  const [payload, backup] = await time(() => buildBackupPayload());
  const backupKb = Math.round(JSON.stringify(payload).length / 1024);

  console.log(`[health-scale] ${label}: instances=${n} loadAll=${load}ms heapDelta~${heapMb}MB ` +
    `generate=${gen}ms tap=${tap}ms dashboardDerive=${dash}ms backup=${backup}ms backupSize=${backupKb}KB`);
  expect(n).toBe(days * CHORES.length * KIDS.length);
}

describe('store hot paths at scale (measurement only)', () => {
  afterAll(() => { vi.useRealTimers(); });

  it('2 years, no photos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await measure('2y', 730);
  }, 180_000);

  it('5 years, no photos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await measure('5y', 1825);
  }, 300_000);

  it('2 years, one photo per child per day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await measure('2y+photos(1/kid/day)', 730, 1);
  }, 300_000);
});
