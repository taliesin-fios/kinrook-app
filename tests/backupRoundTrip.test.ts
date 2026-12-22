/**
 * Full export → import round trip, the test that would have caught the
 * version-3 bug on the day it was introduced.
 *
 * tests/backupConfigKeys.test.ts already polices the appConfig half of a
 * backup. This covers the other half - the data tables - and, crucially, runs
 * the real validator and the real restore path rather than a hand-rolled
 * approximation of them. The version check used to live inside a React
 * component, which is precisely why no test like this existed: there was no
 * importable function to call.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import {
  buildBackupPayload, assertValidBackup, restoreBackupPayload, BACKUP_CONFIG_KEYS,
} from '../src/lib/backup';
import {
  dbPut, dbGetAll, configGet, configSet, KEYED_STORES, __resetDbSingleton,
} from '../src/db/indexedDB';

/** One row in every family-data store, so nothing can be silently dropped. */
async function seedOneOfEverything(): Promise<void> {
  await dbPut('familyMembers', {
    id: 'm1', name: 'Ada', color: '#f97316', icon: '🦊',
    role: 'child', createdAt: '2026-01-01T00:00:00.000Z',
  });
  await dbPut('chores', {
    id: 'c1', title: 'Feed the cat', assigneeIds: ['m1'], frequency: 'daily',
    points: 5, requiresApproval: false, active: true,
    createdBy: 'm1', updatedAt: '2026-01-01T00:00:00.000Z',
  });
  await dbPut('choreInstances', {
    id: 'ci1', choreId: 'c1', dueDate: '2026-09-19',
    assigneeId: 'm1', status: 'done', completedAt: '2026-09-19T08:00:00.000Z',
  });
  await dbPut('rewards', {
    id: 'rw1', title: 'Ice cream', pointCost: 20, icon: '🍦', active: true,
  });
  await dbPut('rewardRedemptions', {
    id: 'rr1', rewardId: 'rw1', memberId: 'm1', pointsSpent: 20,
    status: 'approved', requestedAt: '2026-09-19T09:00:00.000Z',
  });
  await dbPut('events', {
    id: 'e1', title: 'Dentist', start: '2026-09-20T09:00:00.000Z',
    end: '2026-09-20T10:00:00.000Z', allDay: false, memberIds: ['m1'],
    updatedAt: '2026-09-19T00:00:00.000Z',
  });
  await dbPut('calendarSources', {
    id: 'cs1', type: 'ical', ownerId: 'm1', label: "Ada's school",
    url: 'https://example.com/secret-feed-address.ics',
    tokenJson: '{"refresh_token":"super-secret"}',
  });
  await dbPut('routines', {
    id: 'r1', title: 'Morning', order: 0, active: true,
    createdBy: 'm1', updatedAt: '2026-01-01T00:00:00.000Z',
  });
  await dbPut('gameTimeEntries', {
    id: 'gt1', memberId: 'm1', minutes: 30, kind: 'purchase',
    at: '2026-09-19T10:00:00.000Z', day: '2026-09-19', reason: '30 Minutes Game Time',
  });
  await dbPut('gameSessions', {
    id: 'gs1', memberId: 'm1', startedAt: '2026-09-19T18:00:00.000Z',
    day: '2026-09-19', allottedMin: 30, consumedSec: 600,
    tickedAt: '2026-09-19T18:10:00.000Z', status: 'completed',
    endedReason: 'ended-early', providerId: 'manual',
  });
}

describe('backup round trip', () => {
  beforeEach(async () => {
    // Close the cached connection BEFORE deleting - an open connection blocks
    // deleteDB indefinitely rather than erroring.
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('THE BUG: a backup the app just wrote must import back into the app. It did not - the writer stamped version 3 while the reader accepted only 1 and 2, so every export was rejected as "not a valid KinRook backup file".', async () => {
    await seedOneOfEverything();

    // Through text, because that is what actually happens: the payload is
    // JSON.stringify'd to a file and JSON.parse'd back on the way in.
    const onDisk = JSON.stringify(await buildBackupPayload());

    __resetDbSingleton();
    await deleteDB('kinrook');

    await restoreBackupPayload(assertValidBackup(JSON.parse(onDisk)));

    expect(await dbGetAll('familyMembers')).toHaveLength(1);
    expect(await dbGetAll('chores')).toHaveLength(1);
    expect(await dbGetAll('choreInstances')).toHaveLength(1);
    expect(await dbGetAll('rewards')).toHaveLength(1);
    expect(await dbGetAll('rewardRedemptions')).toHaveLength(1);
    expect(await dbGetAll('events')).toHaveLength(1);
    expect(await dbGetAll('calendarSources')).toHaveLength(1);
    expect(await dbGetAll('routines')).toHaveLength(1);
    expect(await dbGetAll('gameTimeEntries')).toHaveLength(1);
    expect(await dbGetAll('gameSessions')).toHaveLength(1);
  });

  it('carries a row from every store in the schema, so adding a table cannot silently skip backups', async () => {
    await seedOneOfEverything();
    const payload = await buildBackupPayload();

    // Pinned against the real schema rather than a list kept here: a store
    // added to KEYED_STORES fails this test until the backup builder is
    // taught about it. That is how `routines` came to survive a reset but not
    // a backup, one bug earlier.
    for (const store of KEYED_STORES) {
      const rows = payload[store];
      expect(Array.isArray(rows), `${store} is missing from the backup payload`).toBe(true);
      expect((rows as unknown[]).length, `${store} exported no rows`).toBeGreaterThan(0);
    }
  });

  it('restores family settings, not just tables', async () => {
    await seedOneOfEverything();
    // Non-default markers: a default value would match the post-wipe fallback
    // by coincidence and hide a restore that never ran. That is exactly how
    // the themeId bug stayed invisible.
    for (const { configKey, payloadKey } of BACKUP_CONFIG_KEYS) {
      await configSet(configKey, `MARKER::${payloadKey}`);
    }

    const onDisk = JSON.stringify(await buildBackupPayload());
    __resetDbSingleton();
    await deleteDB('kinrook');

    await restoreBackupPayload(assertValidBackup(JSON.parse(onDisk)));

    for (const { configKey, payloadKey } of BACKUP_CONFIG_KEYS) {
      expect(await configGet(configKey), `${payloadKey} did not survive the round trip`)
        .toBe(`MARKER::${payloadKey}`);
    }
  });

  it('never carries calendar credentials across, and flags the source for reconnection', async () => {
    await seedOneOfEverything();

    const onDisk = JSON.stringify(await buildBackupPayload());
    // The secret feed address is itself a bearer credential - it must not be
    // anywhere in the file, not merely absent from the restored row.
    expect(onDisk).not.toContain('secret-feed-address');
    expect(onDisk).not.toContain('super-secret');

    __resetDbSingleton();
    await deleteDB('kinrook');
    await restoreBackupPayload(assertValidBackup(JSON.parse(onDisk)));

    const [source] = await dbGetAll('calendarSources');
    expect(source.url).toBeUndefined();
    expect(source.tokenJson).toBeUndefined();
    expect(source.needsReconnect).toBe(true);
    // The record itself survives, so the family can see what used to be
    // connected rather than wondering where their calendar went.
    expect(source.label).toBe("Ada's school");
  });

  it('replaces the previous family rather than merging into it', async () => {
    await seedOneOfEverything();
    const onDisk = JSON.stringify(await buildBackupPayload());

    // Import onto a device that already has a different family, without
    // wiping first - the restore itself must clear.
    await dbPut('familyMembers', {
      id: 'stranger', name: 'Someone Else', color: '#000000', icon: '👻',
      role: 'parent', createdAt: '2026-01-01T00:00:00.000Z',
    });

    await restoreBackupPayload(assertValidBackup(JSON.parse(onDisk)));

    const members = await dbGetAll('familyMembers');
    expect(members).toHaveLength(1);
    expect(members[0].id).toBe('m1');
  });
});
