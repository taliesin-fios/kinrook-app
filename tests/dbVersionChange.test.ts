/**
 * An open KinRook tab must not stall a newer build's database upgrade
 * (CODE_HEALTH_AUDIT.md C22). A kiosk never closes, so without a `blocking`
 * handler the first schema bump after an update would hang the new tab on
 * "Loading" for good.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB, openDB } from 'idb';
import { __resetDbSingleton, dbGetAll, dbPut, DB_VERSION } from '../src/db/indexedDB';

function within<T>(ms: number, p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`still blocked after ${ms} ms`)), ms))]);
}

describe('another tab upgrading the database', () => {
  beforeEach(async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
  });

  it('is not blocked by this tab\'s open connection, and this tab keeps working afterwards', async () => {
    await dbPut('familyMembers', { id: 'p1', name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' });
    expect(await dbGetAll('familyMembers')).toHaveLength(1); // this tab now holds a connection

    // A newer build in another window opens one version up.
    const newer = await within(2000, openDB('kinrook', DB_VERSION + 1, { upgrade() { /* additive */ } }));
    newer.close();

    // This (older) tab reopens, adopting the newer version, with data intact.
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['p1']);
  });
});
