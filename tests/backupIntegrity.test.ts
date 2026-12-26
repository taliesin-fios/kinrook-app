/**
 * Backup restore integrity - regressions for the independent QA review
 * (findings H01, H02, H05, M01, M02).
 *
 * Every case here was reproduced against the shipped code before the fix:
 *
 * - H01: family tables and settings were restored in separate transactions,
 *   so a settings write that failed after the family commit reported an error
 *   while the previous family was already gone.
 * - H02: a setting the imported file did not carry kept the previous
 *   household's value - including its allowance payout log.
 * - H05: two rows sharing an id passed validation and one silently overwrote
 *   the other.
 * - M01: a row holding only an id passed validation and reached storage.
 * - M02: an unreadable photo was dropped while its chore kept `hasPhoto`, and
 *   nothing told the parent.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { deleteDB } from 'idb';
import {
  assertValidBackup, restoreBackupPayload, buildBackupPayload, backupWarnings, saveSafetyCopy,
  BACKUP_VERSION, BACKUP_CONFIG_KEYS,
} from '../src/lib/backup';
import {
  dbPut, dbGetAll, configGet, configSet, photoGetAll, photoPut, __resetDbSingleton,
} from '../src/db/indexedDB';
import { ALLOWANCE_PAYOUTS_KEY } from '../src/lib/allowance';
import { resetDatabase } from '../src/db/seeds';
import { KID_SKIP_KEY, DEFAULT_KID_CAN_SKIP } from '../src/lib/carryOver';
import { IDLE_TIMEOUT_KEY } from '../src/lib/idleTimeout';
import { ZOOM_CONFIG_KEY } from '../src/lib/zoom';

const memberA = {
  id: 'm1', name: 'Ada', color: '#f97316', icon: '🦊',
  role: 'child', createdAt: '2026-01-01T00:00:00.000Z',
};
const memberB = {
  id: 'm2', name: 'Bo', color: '#22c55e', icon: '🐻',
  role: 'child', createdAt: '2026-02-01T00:00:00.000Z',
};
const choreB = {
  id: 'c2', title: 'Water plants', assigneeIds: ['m2'], frequency: 'daily',
  points: 5, requiresApproval: false, active: true,
  createdBy: 'm2', updatedAt: '2026-02-01T00:00:00.000Z',
};
const instanceB = {
  id: 'ci-c2-m2-2026-02-02', choreId: 'c2', assigneeId: 'm2',
  dueDate: '2026-02-02', status: 'done', completedAt: '2026-02-02T09:00:00.000Z',
  hasPhoto: true,
};

const payoutA = JSON.stringify([
  { id: 'payout-1', memberId: 'm1', points: 40, amount: 4, paidAt: '2026-01-20T00:00:00.000Z' },
]);

async function seedHouseholdA(): Promise<void> {
  await dbPut('familyMembers', memberA as never);
  await configSet(ALLOWANCE_PAYOUTS_KEY, payoutA);
  await configSet(KID_SKIP_KEY, 'true');
  await configSet(IDLE_TIMEOUT_KEY, '30');
}

beforeEach(async () => {
  __resetDbSingleton();
  await deleteDB('kinrook');
  __resetDbSingleton();
});

// ─── H01 ──────────────────────────────────────────────────────────────────────

describe('H01: a restore whose settings write fails changes nothing', () => {
  let original: typeof IDBObjectStore.prototype.put;
  beforeEach(() => { original = IDBObjectStore.prototype.put; });
  afterEach(() => { IDBObjectStore.prototype.put = original; });

  it('keeps the previous family AND its settings when appConfig refuses the write', async () => {
    await seedHouseholdA();

    // Storage refuses every settings write from here on - as a full disk
    // would - while the family tables still accept rows.
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'appConfig') throw new DOMException('Disk full', 'QuotaExceededError');
      return original.apply(this, args);
    } as typeof original;

    await expect(restoreBackupPayload({
      version: BACKUP_VERSION,
      familyMembers: [memberB],
      config: { kidCanSkipChores: 'false' },
    })).rejects.toThrow();

    IDBObjectStore.prototype.put = original;
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m1']);
    expect(await configGet(KID_SKIP_KEY)).toBe('true');
    expect(await configGet(ALLOWANCE_PAYOUTS_KEY)).toBe(payoutA);
  });

  it('rolls back when the settings write fails LATER, as a real full disk does', async () => {
    await seedHouseholdA();

    // A quota error rarely throws on put(): the write is accepted and the
    // transaction is aborted afterwards. Simulate exactly that - let the
    // settings writes queue, then abort the transaction they belong to.
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = original.apply(this, args);
      if (this.name === 'appConfig') {
        const tx = this.transaction;
        // A microtask, not setTimeout: the abort must land after put() was
        // accepted but before the transaction can commit. A timer sometimes
        // fired after the commit, so the test passed or failed by luck.
        queueMicrotask(() => { try { tx.abort(); } catch { /* already finished */ } });
      }
      return request;
    } as typeof original;

    await expect(restoreBackupPayload({
      version: BACKUP_VERSION,
      familyMembers: [memberB],
      config: { kidCanSkipChores: 'false' },
    })).rejects.toThrow();

    IDBObjectStore.prototype.put = original;
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m1']);
    expect(await configGet(KID_SKIP_KEY)).toBe('true');
    expect(await configGet(ALLOWANCE_PAYOUTS_KEY)).toBe(payoutA);
  });
});

// ─── H02 ──────────────────────────────────────────────────────────────────────

describe('H02: a restore never carries the previous household\'s settings forward', () => {
  it('resets settings the imported file omits, payout log included', async () => {
    await seedHouseholdA();

    await restoreBackupPayload({
      version: BACKUP_VERSION,
      familyMembers: [memberB],
      config: { themeId: 'stone-fog' }, // says nothing about payouts or skipping
    });

    expect(await configGet(ALLOWANCE_PAYOUTS_KEY)).toBe('[]');
    expect(await configGet(KID_SKIP_KEY)).toBe(String(DEFAULT_KID_CAN_SKIP));

    // And household A's payment record does not leak into B's next backup.
    const exported = await buildBackupPayload() as { config: Record<string, string> };
    expect(exported.config.allowancePayouts).toBe('[]');
    expect(exported.config.kidCanSkipChores).toBe(String(DEFAULT_KID_CAN_SKIP));
  });

  it('resets every family setting when the file has no config block at all', async () => {
    await seedHouseholdA();
    await restoreBackupPayload({ version: 1, familyMembers: [memberB] });
    for (const { configKey, fallback } of BACKUP_CONFIG_KEYS) {
      expect(await configGet(configKey), configKey).toBe(fallback);
    }
  });

  it('leaves device-level settings (zoom) alone - they belong to the screen, not the family', async () => {
    await configSet(ZOOM_CONFIG_KEY, '1.25');
    await restoreBackupPayload({ version: BACKUP_VERSION, familyMembers: [memberB] });
    expect(await configGet(ZOOM_CONFIG_KEY)).toBe('1.25');
  });
});

// ─── H05 ──────────────────────────────────────────────────────────────────────

describe('H05: duplicate ids are rejected before anything is replaced', () => {
  it('rejects two family members sharing an id', () => {
    expect(() => assertValidBackup({
      version: BACKUP_VERSION,
      familyMembers: [memberB, { ...memberB, name: 'Bo again' }],
    })).toThrow(/damaged.*same ID/i);
  });

  it('rejects duplicate ids in any table, not just members', () => {
    expect(() => assertValidBackup({
      version: BACKUP_VERSION,
      familyMembers: [memberB],
      chores: [choreB, choreB],
    })).toThrow(/damaged.*same ID/i);
  });

  it('rejects two photos sharing an id', () => {
    const photo = { id: 'p1', mime: 'image/jpeg', data: 'AAAA', createdAt: '2026-02-02T09:00:00.000Z' };
    expect(() => assertValidBackup({
      version: BACKUP_VERSION, familyMembers: [memberB], photos: [photo, photo],
    })).toThrow(/damaged.*same ID/i);
  });

  it('restoreBackupPayload validates on its own, so no caller can skip the check', async () => {
    await seedHouseholdA();
    await expect(restoreBackupPayload({
      version: BACKUP_VERSION, familyMembers: [memberB, memberB],
    })).rejects.toThrow(/same ID/i);
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m1']);
  });
});

// ─── M01 ──────────────────────────────────────────────────────────────────────

describe('M01: rows missing required details are rejected', () => {
  it('rejects a family member that is only an id', () => {
    expect(() => assertValidBackup({ version: BACKUP_VERSION, familyMembers: [{ id: 'm9' }] }))
      .toThrow(/damaged.*family member/i);
  });

  it('rejects a member with a role the app does not know', () => {
    expect(() => assertValidBackup({
      version: BACKUP_VERSION, familyMembers: [{ ...memberB, role: 'admin' }],
    })).toThrow(/damaged.*family member/i);
  });

  it('rejects a chore with no assignee list (the store calls assigneeIds.includes unguarded)', () => {
    const { assigneeIds: _a, ...noAssignees } = choreB;
    expect(() => assertValidBackup({
      version: BACKUP_VERSION, familyMembers: [memberB], chores: [noAssignees],
    })).toThrow(/damaged.*chore/i);
  });

  it('rejects a chore instance with no chore or due date', () => {
    expect(() => assertValidBackup({
      version: BACKUP_VERSION, familyMembers: [memberB], choreInstances: [{ id: 'ci-1', status: 'done' }],
    })).toThrow(/damaged/i);
  });

  it('rejects a game-time entry whose minutes are not a number', () => {
    expect(() => assertValidBackup({
      version: BACKUP_VERSION, familyMembers: [memberB],
      gameTimeEntries: [{ id: 'gt-1', memberId: 'm2', minutes: '30', kind: 'purchase', at: 'x', day: 'y' }],
    })).toThrow(/damaged/i);
  });

  it('still accepts a well-formed file', () => {
    expect(() => assertValidBackup({
      version: BACKUP_VERSION, familyMembers: [memberB], chores: [choreB], choreInstances: [instanceB],
    })).not.toThrow();
  });
});

// ─── M02 ──────────────────────────────────────────────────────────────────────

describe('M02: unreadable photos are reported and their chores stop claiming a photo', () => {
  const badPhoto = { id: instanceB.id, mime: 'image/jpeg', data: '%%% not base64 %%%', createdAt: '2026-02-02T09:00:00.000Z' };
  const payload = () => ({
    version: BACKUP_VERSION,
    familyMembers: [memberB], chores: [choreB], choreInstances: [instanceB],
    photos: [badPhoto],
  });

  it('clears hasPhoto on a chore whose photo could not be restored', async () => {
    const report = await restoreBackupPayload(payload());
    expect(await photoGetAll()).toHaveLength(0);
    const [inst] = await dbGetAll('choreInstances');
    expect(inst.hasPhoto).not.toBe(true);
    expect(report.photosSkipped).toBe(1);
  });

  it('tells the parent BEFORE they confirm the import', () => {
    const warnings = backupWarnings(assertValidBackup(payload()));
    expect(warnings.join(' ')).toMatch(/1 photo.*could not be read/i);
  });

  it('treats a non-image "photo" as unreadable', async () => {
    const report = await restoreBackupPayload({
      ...payload(),
      photos: [{ ...badPhoto, mime: 'text/html', data: btoa('<script>x</script>') }],
    });
    expect(report.photosSkipped).toBe(1);
    expect(await photoGetAll()).toHaveLength(0);
  });

  it('keeps a readable photo and its flag', async () => {
    const report = await restoreBackupPayload({
      ...payload(),
      photos: [{ ...badPhoto, data: btoa('\xff\xd8\xff\xe0jpeg') }],
    });
    expect(report.photosSkipped).toBe(0);
    expect(await photoGetAll()).toHaveLength(1);
    const [inst] = await dbGetAll('choreInstances');
    expect(inst.hasPhoto).toBe(true);
  });

  it('a clean file produces no warnings', () => {
    expect(backupWarnings(assertValidBackup({ version: BACKUP_VERSION, familyMembers: [memberB] }))).toEqual([]);
  });
});


// ─── Safety copy ──────────────────────────────────────────────────────────────

describe('saveSafetyCopy on desktop', () => {
  afterEach(() => { delete window.kinrookBackup; });

  it('falls back to a copy without photos when the full one is refused, and says so', async () => {
    await dbPut('familyMembers', memberB as never);
    await dbPut('choreInstances', instanceB as never);
    await photoPut({ id: instanceB.id, mime: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]).buffer, createdAt: '2026-02-02T09:00:00.000Z' });
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('Backup is too large'))
      .mockResolvedValueOnce('/backups/x.json');
    window.kinrookBackup = { save };

    expect(await saveSafetyCopy()).toEqual({ where: 'device', photos: false });
    expect(save).toHaveBeenCalledTimes(2);
    const [json, label] = save.mock.calls[1];
    expect(label).toBe('before-import');
    expect(JSON.parse(json).photos).toEqual([]);
    expect(JSON.parse(json).familyMembers).toHaveLength(1);
  });

  it('throws when even the slim copy fails, so the import can stop', async () => {
    await dbPut('familyMembers', memberB as never);
    window.kinrookBackup = { save: vi.fn().mockRejectedValue(new Error('disk full')) };
    await expect(saveSafetyCopy()).rejects.toThrow('disk full');
  });
});

// ─── Links between tables ─────────────────────────────────────────────────────
// Deleting a member or a chore also removes everything that points at it
// (purgeMember, dbDeleteChoreAndInstances), so in a backup the app wrote,
// those links always resolve. One that does not is a sign of a damaged or
// hand-edited file: the parent is told before confirming. It is a warning,
// not a refusal, so a family is never locked out of an old backup.

describe('a backup whose records point at a missing member or chore', () => {
  const base = () => ({
    version: BACKUP_VERSION,
    familyMembers: [memberB],
    chores: [choreB],
    choreInstances: [{ ...instanceB, hasPhoto: false }],
  });

  it('gives no warning when every link resolves', () => {
    expect(backupWarnings(assertValidBackup(base()))).toEqual([]);
  });

  it('warns, before the confirm, about records whose member or chore is not in the file', () => {
    const warnings = backupWarnings(assertValidBackup({
      ...base(),
      chores: [{ ...choreB, assigneeIds: ['m2', 'ghost'] }],
      choreInstances: [
        { ...instanceB, hasPhoto: false },
        { ...instanceB, id: 'i2', assigneeId: 'ghost', hasPhoto: false },
        { ...instanceB, id: 'i3', choreId: 'deleted-chore', hasPhoto: false },
      ],
      rewardRedemptions: [
        { id: 'r1', rewardId: 'x', memberId: 'ghost', pointsSpent: 5, status: 'approved', requestedAt: '2026-02-02T09:00:00.000Z' },
      ],
    }));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^4 records refer to a family member or chore that is not in this file/);
  });

  it('does not warn about requests for a reward that was since deleted - the app keeps those by design', () => {
    expect(backupWarnings(assertValidBackup({
      ...base(),
      rewardRedemptions: [{ id: 'r1', rewardId: 'gone', memberId: 'm2', pointsSpent: 5, status: 'approved', requestedAt: '2026-02-02T09:00:00.000Z' }],
    }))).toEqual([]);
  });

  it('an export of the sample family, with its chores generated and done, has no broken links', async () => {
    await resetDatabase();
    const { useChoreStore } = await import('../src/store/choreStore');
    await useChoreStore.getState().loadAll();
    await useChoreStore.getState().generateInstances();
    const first = useChoreStore.getState().instances[0];
    await useChoreStore.getState().completeInstance(first.id, new Date().toISOString());
    expect(backupWarnings(assertValidBackup(await buildBackupPayload()))).toEqual([]);
  });

  it('still restores such a file', async () => {
    await restoreBackupPayload({
      ...base(),
      choreInstances: [{ ...instanceB, assigneeId: 'ghost', hasPhoto: false }],
    });
    expect((await dbGetAll('choreInstances')).map((i) => i.assigneeId)).toEqual(['ghost']);
  });
});

// ─── Values that would corrupt points or crash the family screen ──────────────

describe('a file with a wrong-type value the app does arithmetic on or reads unguarded is refused', () => {
  const good = {
    familyMembers: memberB,
    chores: choreB,
    choreInstances: { ...instanceB, hasPhoto: false },
    rewardRedemptions: {
      id: 'r1', rewardId: 'x', memberId: 'm2', pointsSpent: 5, status: 'pending', requestedAt: '2026-02-02T09:00:00.000Z',
    },
    events: { id: 'e1', title: 'Swim', start: '2026-02-02', end: '2026-02-02', memberIds: ['m2'] },
    gameTimeEntries: { id: 'g1', memberId: 'm2', minutes: 5, at: '2026-02-02T09:00:00.000Z' },
    gameSessions: {
      id: 's1', memberId: 'm2', status: 'ended', startedAt: '2026-02-02T09:00:00.000Z', allottedMin: 30, consumedSec: 60,
    },
  };
  type Table = keyof typeof good;
  const file = (table?: Table, over: Record<string, unknown> = {}) => ({
    version: BACKUP_VERSION,
    ...Object.fromEntries(Object.entries(good).map(([t, row]) => [t, [t === table ? { ...row, ...over } : row]])),
  });

  it('control: the good file passes, and pointValue stays optional', () => {
    expect(() => assertValidBackup(file())).not.toThrow();
  });

  it.each<[Table, string, unknown]>([
    ['chores', 'points', '5'],
    ['chores', 'points', undefined],
    ['choreInstances', 'pointValue', '5'],
    ['rewardRedemptions', 'requestedAt', undefined],
    ['familyMembers', 'color', undefined],
    ['events', 'memberIds', undefined],
    ['gameTimeEntries', 'at', undefined],
    ['gameSessions', 'startedAt', undefined],
    ['gameSessions', 'allottedMin', '30'],
    ['gameSessions', 'consumedSec', undefined],
  ])('%s.%s = %j', (table, field, value) => {
    expect(() => assertValidBackup(file(table, { [field]: value }))).toThrow(new RegExp(`damaged.*${field}`));
  });
});
