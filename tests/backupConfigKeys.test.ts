/**
 * Backup round-trip for family settings.
 *
 * Settings live in the appConfig key/value store, not in one of the tables the
 * backup exports wholesale, so each one has to be carried across explicitly.
 * That used to mean two hand-written lists - an object literal on the export
 * side and a chain of if-branches on the import side - which is the setup this
 * suite exists to police.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildBackupPayload, restoreBackupConfig, BACKUP_CONFIG_KEYS,
} from '../src/lib/backup';
import { deleteDB } from 'idb';
import { configGet, configSet, dbPut, __resetDbSingleton } from '../src/db/indexedDB';

/** A value distinguishable from every default, so a silent reset is visible. */
function markerFor(payloadKey: string): string {
  return `MARKER::${payloadKey}`;
}

describe('backup config round-trip', () => {
  beforeEach(async () => {
    // Close the cached connection BEFORE deleting - an open connection blocks
    // deleteDB indefinitely rather than erroring.
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('THE BUG: every key the export writes must be read back by the import. themeId was exported for months but had no restore branch, so importing a backup silently reset the family theme to Stone & Fog - no error, nothing to notice, and the value was sitting right there in the file.', async () => {
    // Write a distinct marker for every setting, then export.
    for (const { configKey, payloadKey } of BACKUP_CONFIG_KEYS) {
      await configSet(configKey, markerFor(payloadKey));
    }
    const payload = await buildBackupPayload() as { config: Record<string, string> };

    // Wipe every setting, simulating an import onto a fresh device.
    for (const { configKey } of BACKUP_CONFIG_KEYS) {
      await configSet(configKey, 'WIPED');
    }

    await restoreBackupConfig(payload.config);

    for (const { configKey, payloadKey } of BACKUP_CONFIG_KEYS) {
      expect(await configGet(configKey), `${payloadKey} did not survive the round-trip`)
        .toBe(markerFor(payloadKey));
    }
  });

  it('exports exactly the keys in the table - no more, no fewer', async () => {
    const payload = await buildBackupPayload() as { config: Record<string, string> };
    expect(Object.keys(payload.config).sort())
      .toEqual(BACKUP_CONFIG_KEYS.map((k) => k.payloadKey).sort());
  });

  it('falls back to the documented default when a setting was never written', async () => {
    const payload = await buildBackupPayload() as { config: Record<string, string> };
    for (const { payloadKey, fallback } of BACKUP_CONFIG_KEYS) {
      expect(payload.config[payloadKey]).toBe(fallback);
    }
  });

  it('ignores unknown and non-string entries rather than throwing, so an older or hand-edited backup still imports', async () => {
    await expect(
      restoreBackupConfig({ somethingFromTheFuture: 'x', requireApprovalDefault: 42 })
    ).resolves.toBeUndefined();
    // The bogus number must not have been written through. The documented
    // default is written in its place - a restore never keeps the previous
    // household's value for a setting the file does not carry (QA H02).
    const approvalKey = BACKUP_CONFIG_KEYS.find((k) => k.payloadKey === 'requireApprovalDefault')!;
    expect(await configGet(approvalKey.configKey)).toBe(approvalKey.fallback);
    expect(await configGet('somethingFromTheFuture')).toBeUndefined();
  });

  it('tolerates a missing or malformed config block', async () => {
    await expect(restoreBackupConfig(undefined)).resolves.toBeUndefined();
    await expect(restoreBackupConfig('not an object')).resolves.toBeUndefined();
    await expect(restoreBackupConfig(null)).resolves.toBeUndefined();
  });
});

/**
 * Game minutes are derived from two tables, exactly as points are derived from
 * chore instances and redemptions. A backup that carried the settings but not
 * those tables would restore a family whose wallets had silently emptied -
 * which is the same class of bug as the theme one above, one level down.
 */
describe('backup carries the Game Time tables', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('exports minute entries and sessions, so a restored family keeps its game time', async () => {
    await dbPut('gameTimeEntries', {
      id: 'gt-1', memberId: 'child-1', minutes: 30, kind: 'purchase',
      at: '2026-09-13T10:00:00.000Z', day: '2026-09-13', reason: '30 Minutes Game Time',
    });
    await dbPut('gameSessions', {
      id: 'gs-1', memberId: 'child-1', startedAt: '2026-09-13T18:00:00.000Z',
      day: '2026-09-13', allottedMin: 30, consumedSec: 600,
      tickedAt: '2026-09-13T18:10:00.000Z', status: 'completed',
      endedReason: 'ended-early', providerId: 'manual',
    });

    const payload = await buildBackupPayload() as {
      version: number;
      gameTimeEntries: unknown[];
      gameSessions: unknown[];
    };

    expect(payload.gameTimeEntries).toHaveLength(1);
    expect(payload.gameSessions).toHaveLength(1);
    // Bumped so an older build cannot read a file carrying these and silently
    // drop them.
    expect(payload.version).toBeGreaterThanOrEqual(3);
  });
});
