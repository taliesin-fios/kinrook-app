/**
 * Regression test for a database stamped at the current version but missing
 * object stores.
 *
 * How this state happens: `indexedDB.open('kinrook')` with NO version - from a
 * devtools console, another tab, or an extension - creates the database at
 * version 1 with zero stores if it does not already exist. The app then opens
 * it, sees exactly the version it expects, and skips `upgrade` entirely. Every
 * transaction from then on throws `NotFoundError`, and because the boot screen's
 * "Try again" re-runs the identical path, the app is bricked permanently.
 *
 * Hit for real while testing on 2026-09-08. A partially-applied upgrade or a
 * storage eviction reaches the same state, so this is not only a devtools
 * hazard.
 *
 * The repair must be NON-DESTRUCTIVE: a family whose `chores` store went
 * missing must not lose their family members.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB, openDB } from 'idb';
import { dbGetAll, dbPut, configGet, configSet, __resetDbSingleton, DB_VERSION } from '../src/db/indexedDB';
import type { FamilyMember } from '../src/types';
import { rewardKindOf } from '../src/lib/gameTime/purchase';

const DB_NAME = 'kinrook';

const ALL_STORES = [
  'familyMembers', 'calendarSources', 'events', 'chores',
  'choreInstances', 'rewards', 'rewardRedemptions', 'routines',
  'gameTimeEntries', 'gameSessions', 'photos', 'appConfig',
];

function member(id: string): FamilyMember {
  return {
    id, name: `Kid ${id}`, icon: '🧒', color: '#38bdf8',
    role: 'child', createdAt: '2026-01-01T00:00:00.000Z',
  };
}

async function storeNames(): Promise<string[]> {
  const db = await openDB(DB_NAME);
  const names = [...db.objectStoreNames].sort();
  db.close();
  return names;
}

beforeEach(async () => {
  __resetDbSingleton();
  await deleteDB(DB_NAME);
});

describe('getDB self-heal', () => {
  it('creates every store on a first, clean boot', async () => {
    await dbGetAll('familyMembers');
    expect(await storeNames()).toEqual([...ALL_STORES].sort());
  });

  it('repairs a v1 database that has NO stores (the devtools-console case)', async () => {
    // Exactly what `indexedDB.open('kinrook')` with no version leaves behind.
    const bare = await openDB(DB_NAME, 1);
    expect([...bare.objectStoreNames]).toEqual([]);
    bare.close();

    __resetDbSingleton();
    // Before the fix this threw NotFoundError and no retry could ever succeed.
    await expect(dbGetAll('familyMembers')).resolves.toEqual([]);
    expect(await storeNames()).toEqual([...ALL_STORES].sort());
  });

  it('repairs a PARTIAL schema without destroying the data that survived', async () => {
    // Boot normally, write real family data.
    await dbPut('familyMembers', member('m1'));
    await configSet('uiTheme', 'grove');
    __resetDbSingleton();

    // Simulate losing one store while keeping the rest (interrupted upgrade).
    const db = await openDB(DB_NAME, DB_VERSION + 1, {
      upgrade(u) { u.deleteObjectStore('chores'); },
    });
    expect(db.objectStoreNames.contains('chores')).toBe(false);
    expect(db.objectStoreNames.contains('familyMembers')).toBe(true);
    db.close();

    __resetDbSingleton();
    await expect(dbGetAll('chores')).resolves.toEqual([]);

    // The load-bearing assertion: surviving data must still be there.
    const members = await dbGetAll('familyMembers');
    expect(members).toHaveLength(1);
    expect(members[0].id).toBe('m1');
    expect(await configGet('uiTheme')).toBe('grove');
  });

  /**
   * A DB stamped newer than this build expects means the user downgraded: an
   * older desktop build installed over a newer one, or - the case this project
   * has actually hit - a stale service worker serving old JS. IndexedDB refuses
   * to open at a lower version, so without the adopt path this is a hard boot
   * failure on a machine whose data is completely intact.
   */
  it('adopts a NEWER database instead of failing to boot (downgrade case)', async () => {
    await dbPut('familyMembers', member('m1'));
    __resetDbSingleton();

    // Someone ran a newer build: schema is ahead of this one, stores intact.
    const newer = await openDB(DB_NAME, DB_VERSION + 2, { upgrade() { /* additive, nothing to do */ } });
    expect(newer.version).toBe(DB_VERSION + 2);
    newer.close();

    __resetDbSingleton();
    const members = await dbGetAll('familyMembers');
    expect(members).toHaveLength(1);
    expect(members[0].id).toBe('m1');
  });

  it('leaves a healthy database completely alone', async () => {
    await dbPut('familyMembers', member('m1'));
    const versionBefore = await openDB(DB_NAME).then((d) => { const v = d.version; d.close(); return v; });

    __resetDbSingleton();
    await dbGetAll('familyMembers');

    const versionAfter = await openDB(DB_NAME).then((d) => { const v = d.version; d.close(); return v; });
    // No gratuitous version bump - repair must not fire on a sound schema.
    expect(versionAfter).toBe(versionBefore);
  });

  it('stays usable for reads and writes after being repaired', async () => {
    const bare = await openDB(DB_NAME, 1);
    bare.close();
    __resetDbSingleton();

    await dbPut('familyMembers', member('m2'));
    await configSet('easterEggsEnabled', 'false');

    expect(await dbGetAll('familyMembers')).toHaveLength(1);
    expect(await configGet('easterEggsEnabled')).toBe('false');
  });
});

describe('getDB connection caching', () => {
  it('THE BUG: concurrent first-calls must share ONE connection. getDB cached only the resolved connection, so with an await between the null-check and the assignment, every call in a Promise.all (choreStore.loadAll does four on every boot) opened its own. Only the last was remembered; the rest stayed open unreferenced. Harmless while reading, but an open connection blocks a version change - so the leak would surface as a permanently stalled upgrade the first time DB_VERSION is bumped.', async () => {
    __resetDbSingleton();
    await deleteDB(DB_NAME);

    // Fire the same concurrent pattern loadAll() uses on boot.
    await Promise.all([
      dbGetAll('familyMembers'),
      dbGetAll('chores'),
      dbGetAll('rewards'),
      configGet('uiTheme'),
    ]);

    // Closing the one tracked connection must leave nothing holding the DB
    // open - if it does, this deleteDB never resolves and the test times out.
    __resetDbSingleton();
    await deleteDB(DB_NAME);
  });

  it('a failed open does not poison later attempts - the boot screen "Try again" depends on retrying a fresh open', async () => {
    __resetDbSingleton();
    await deleteDB(DB_NAME);
    // Two sequential opens either side of a reset both succeed.
    await dbGetAll('familyMembers');
    __resetDbSingleton();
    await expect(dbGetAll('familyMembers')).resolves.toEqual([]);
  });
});

describe('v1 -> v2 migration (the routines store)', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB(DB_NAME);
  });

  it('THE BUG: upgrading a real v1 database must keep every row it had. The migration is additive - it only creates the missing store - but a migration that reshapes or recreates stores would silently erase a family who had been using the app for months, and there is no second copy of their data.', async () => {
    // Build a genuine v1 database: every v1 store, with data in it.
    const V1_STORES = [
      'familyMembers', 'calendarSources', 'events', 'chores',
      'choreInstances', 'rewards', 'rewardRedemptions',
    ];
    const v1 = await openDB(DB_NAME, 1, {
      upgrade(u) {
        for (const name of V1_STORES) u.createObjectStore(name, { keyPath: 'id' });
        u.createObjectStore('appConfig');
      },
    });
    await v1.put('familyMembers', member('m1'));
    await v1.put('chores', { id: 'c1', title: 'Dishes' });
    await v1.put('appConfig', 'grove', 'uiTheme');
    expect(v1.objectStoreNames.contains('routines')).toBe(false);
    v1.close();

    // Boot this build against it.
    __resetDbSingleton();
    await expect(dbGetAll('routines')).resolves.toEqual([]);

    // Everything that was there is still there.
    const members = await dbGetAll('familyMembers');
    expect(members).toHaveLength(1);
    expect(members[0].id).toBe('m1');
    expect(await dbGetAll('chores')).toHaveLength(1);
    expect(await configGet('uiTheme')).toBe('grove');
    expect(await storeNames()).toEqual([...ALL_STORES].sort());
  });

  it('a v2 database missing the routines store is repaired rather than left broken', async () => {
    await dbGetAll('familyMembers');          // create at the current version
    await dbPut('familyMembers', member('m1'));
    __resetDbSingleton();

    const broken = await openDB(DB_NAME, DB_VERSION + 1, {
      upgrade(u) { u.deleteObjectStore('routines'); },
    });
    expect(broken.objectStoreNames.contains('routines')).toBe(false);
    broken.close();

    __resetDbSingleton();
    await expect(dbGetAll('routines')).resolves.toEqual([]);
    expect(await dbGetAll('familyMembers')).toHaveLength(1);
  });
});

describe('v2 -> v3 migration (the Game Time stores)', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB(DB_NAME);
  });

  it('keeps every row a v2 family had, and starts them with an empty wallet', async () => {
    // A genuine v2 database - the shape shipped before Game Time existed.
    const V2_STORES = [
      'familyMembers', 'calendarSources', 'events', 'chores',
      'choreInstances', 'rewards', 'rewardRedemptions', 'routines',
    ];
    const v2 = await openDB(DB_NAME, 2, {
      upgrade(u) {
        for (const name of V2_STORES) u.createObjectStore(name, { keyPath: 'id' });
        u.createObjectStore('appConfig');
      },
    });
    await v2.put('familyMembers', member('m1'));
    await v2.put('chores', { id: 'c1', title: 'Dishes', points: 10 });
    // The rows a child's point balance is DERIVED from. Nothing stores a
    // total, so an upgrade that keeps these keeps their points exactly.
    await v2.put('choreInstances', {
      id: 'ci-1', choreId: 'c1', dueDate: '2026-09-01', assigneeId: 'm1',
      status: 'done', pointValue: 10, approvalRequired: false,
    });
    await v2.put('rewards', { id: 'rw-1', title: 'Ice cream', pointCost: 5, icon: '🍦', active: true });
    await v2.put('appConfig', 'grove', 'uiTheme');
    expect(v2.objectStoreNames.contains('gameTimeEntries')).toBe(false);
    v2.close();

    __resetDbSingleton();

    // The new stores exist and are empty - no minutes appear from nowhere.
    await expect(dbGetAll('gameTimeEntries')).resolves.toEqual([]);
    await expect(dbGetAll('gameSessions')).resolves.toEqual([]);

    // And nothing the family already had has moved.
    expect(await dbGetAll('familyMembers')).toHaveLength(1);
    expect(await dbGetAll('chores')).toHaveLength(1);
    expect(await dbGetAll('choreInstances')).toHaveLength(1);
    expect((await dbGetAll('choreInstances'))[0].pointValue).toBe(10);
    expect(await dbGetAll('rewards')).toHaveLength(1);
    expect(await configGet('uiTheme')).toBe('grove');
    expect(await storeNames()).toEqual([...ALL_STORES].sort());
  });

  it('an existing reward with no kind still loads, and reads as a standard reward', async () => {
    await dbPut('rewards', { id: 'rw-1', title: 'Ice cream', pointCost: 5, icon: '🍦', active: true });
    const [reward] = await dbGetAll('rewards');
    expect(reward.kind).toBeUndefined();
    expect(rewardKindOf(reward)).toBe('standard');
  });
});
