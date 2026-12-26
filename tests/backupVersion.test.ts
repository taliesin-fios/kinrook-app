/**
 * The version handshake between the backup writer and the backup reader.
 *
 * THE BUG this suite exists for: buildBackupPayload was bumped to 3 when Game
 * Time shipped, but the import check in AdminScreen still read
 * `version !== 1 && version !== 2`. For months every backup the app wrote -
 * manual export and silent weekly auto-backup alike - was rejected by the
 * app's own Import with "Not a valid KinRook backup file." The data was
 * intact and correct; the app simply refused to read it, and told the family
 * their backup was invalid while doing so.
 *
 * The number and the accept-list now live side by side in backup.ts, and the
 * first test below is the pin that keeps them there.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import {
  BACKUP_VERSION, SUPPORTED_BACKUP_VERSIONS, assertValidBackup,
  restoreBackupPayload, buildBackupPayload,
} from '../src/lib/backup';
import { dbGetAll, __resetDbSingleton } from '../src/db/indexedDB';

/** Minimal valid payload - assertValidBackup only insists on these two. */
function payloadAt(version: number): Record<string, unknown> {
  return { version, familyMembers: [] };
}

describe('backup version handshake', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('THE BUG: the app must accept the version it writes. Bumping BACKUP_VERSION without widening SUPPORTED_BACKUP_VERSIONS makes every backup this build produces unimportable by this same build.', () => {
    expect(SUPPORTED_BACKUP_VERSIONS).toContain(BACKUP_VERSION);
  });

  it('accepts a file it just wrote, end to end', async () => {
    const payload = await buildBackupPayload();
    const reparsed = JSON.parse(JSON.stringify(payload));
    expect(() => assertValidBackup(reparsed)).not.toThrow();
  });

  it('accepts every supported version', () => {
    for (const v of SUPPORTED_BACKUP_VERSIONS) {
      expect(() => assertValidBackup(payloadAt(v)), `version ${v} was rejected`).not.toThrow();
    }
  });

  it('tells a family to update rather than calling their file invalid, when it came from a newer build', () => {
    // The distinction matters: a v4 file is not corrupt, it is simply ahead of
    // this build. Collapsing it into "not a valid backup" is what made the
    // original bug so alarming - the app called the family's own data junk.
    expect(() => assertValidBackup(payloadAt(BACKUP_VERSION + 1)))
      .toThrow(/newer version/i);
  });

  it('rejects a file that is not a backup at all', () => {
    expect(() => assertValidBackup(null)).toThrow(/not a valid/i);
    expect(() => assertValidBackup('a string')).toThrow(/not a valid/i);
    expect(() => assertValidBackup([])).toThrow(/not a valid/i);
    expect(() => assertValidBackup({})).toThrow(/not a valid/i);
    // Right version, but no family - a JSON file that happens to have a
    // `version` field is not a KinRook backup.
    expect(() => assertValidBackup({ version: BACKUP_VERSION })).toThrow(/not a valid/i);
    // A version that is a string, not a number.
    expect(() => assertValidBackup({ version: '3', familyMembers: [] })).toThrow(/not a valid/i);
  });
});

/**
 * Older files stay readable. A version-1 family genuinely had no routines and
 * no game time, so the absent tables are correct data, not missing data - the
 * restore must leave them empty rather than throw.
 */
describe('restoring older backups', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('restores a version-1 file, which carries neither routines nor game time', async () => {
    await restoreBackupPayload(assertValidBackup({
      version: 1,
      familyMembers: [{
        id: 'm1', name: 'Ada', color: '#f97316', icon: '🦊',
        role: 'child', createdAt: '2026-01-01T00:00:00.000Z',
      }],
    }));

    expect(await dbGetAll('familyMembers')).toHaveLength(1);
    expect(await dbGetAll('routines')).toHaveLength(0);
    expect(await dbGetAll('gameTimeEntries')).toHaveLength(0);
    expect(await dbGetAll('gameSessions')).toHaveLength(0);
  });

  it('restores a version-2 file, which carries routines but no game time', async () => {
    await restoreBackupPayload(assertValidBackup({
      version: 2,
      familyMembers: [{
        id: 'm1', name: 'Ada', color: '#f97316', icon: '🦊',
        role: 'child', createdAt: '2026-01-01T00:00:00.000Z',
      }],
      routines: [{
        id: 'r1', title: 'Morning', order: 0, active: true,
        createdBy: 'm1', updatedAt: '2026-01-01T00:00:00.000Z',
      }],
    }));

    expect(await dbGetAll('routines')).toHaveLength(1);
    expect(await dbGetAll('gameSessions')).toHaveLength(0);
  });
});
