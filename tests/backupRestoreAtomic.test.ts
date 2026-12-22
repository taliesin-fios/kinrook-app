/**
 * A backup import must either replace the family completely or leave it
 * exactly as it was.
 *
 * The restore used to wipe every table in one transaction and then write the
 * backup's rows in ten more. The wipe had already committed by the time a bad
 * row made one of those writes fail, so a malformed or hand-edited file left
 * the family with half its data - or none - and only an error banner to show
 * for it. The validator could not catch it first either: it checked the
 * version and that `familyMembers` was an array, nothing more.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import { assertValidBackup, restoreBackupPayload, BACKUP_VERSION } from '../src/lib/backup';
import {
  dbPut, dbGetAll, dbReplaceFamilyData, __resetDbSingleton,
} from '../src/db/indexedDB';

async function seedFamily(): Promise<void> {
  await dbPut('familyMembers', {
    id: 'm1', name: 'Ada', color: '#f97316', icon: '🦊',
    role: 'child', createdAt: '2026-01-01T00:00:00.000Z',
  });
  await dbPut('chores', {
    id: 'c1', title: 'Feed the cat', assigneeIds: ['m1'], frequency: 'daily',
    points: 5, requiresApproval: false, active: true,
    createdBy: 'm1', updatedAt: '2026-01-01T00:00:00.000Z',
  });
}

async function expectFamilyIntact(): Promise<void> {
  const members = await dbGetAll('familyMembers');
  expect(members.map((m) => m.id)).toEqual(['m1']);
  const chores = await dbGetAll('chores');
  expect(chores.map((c) => c.id)).toEqual(['c1']);
}

const newMember = {
  id: 'm2', name: 'Bo', color: '#22c55e', icon: '🐻',
  role: 'child', createdAt: '2026-02-01T00:00:00.000Z',
};

describe('backup restore is all or nothing', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
    __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
    await seedFamily();
  });

  it('dbReplaceFamilyData rolls the wipe back when a row cannot be written', async () => {
    await expect(dbReplaceFamilyData({
      familyMembers: [newMember],
      // No `id` - IndexedDB rejects it, which must abort the whole restore.
      chores: [{ title: 'Broken' }],
    })).rejects.toThrow();

    await expectFamilyIntact();
  });

  it('dbReplaceFamilyData replaces the family when every row is good', async () => {
    await dbReplaceFamilyData({ familyMembers: [newMember] });

    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m2']);
    // Tables the backup does not mention are still wiped - this is a
    // replacement, not a merge.
    expect(await dbGetAll('chores')).toHaveLength(0);
  });

  it('restoreBackupPayload leaves the family alone when a write fails', async () => {
    // Skips the validator on purpose, to prove the restore is safe on its own.
    const payload = {
      version: BACKUP_VERSION,
      familyMembers: [newMember],
      chores: [{ title: 'Broken' }],
    };
    await expect(restoreBackupPayload(payload)).rejects.toThrow();
    await expectFamilyIntact();
  });
});

describe('assertValidBackup checks the rows, not just the version', () => {
  const base = { version: BACKUP_VERSION, familyMembers: [newMember] };

  it('accepts a well-formed file', () => {
    expect(() => assertValidBackup({ ...base, chores: [] })).not.toThrow();
  });

  it('accepts an older file that simply lacks the newer tables', () => {
    expect(() => assertValidBackup({ version: 1, familyMembers: [newMember] })).not.toThrow();
  });

  it('rejects a row with no id', () => {
    expect(() => assertValidBackup({ ...base, chores: [{ title: 'Broken' }] }))
      .toThrow(/not a valid KinRook backup/i);
  });

  it('rejects a table that is not a list', () => {
    expect(() => assertValidBackup({ ...base, rewards: { r1: {} } }))
      .toThrow(/not a valid KinRook backup/i);
  });

  it('rejects a row that is not an object', () => {
    expect(() => assertValidBackup({ ...base, familyMembers: ['m1'] }))
      .toThrow(/not a valid KinRook backup/i);
  });
});
