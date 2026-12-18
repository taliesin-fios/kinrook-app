/**
 * Regression test for "reset to sample data leaves the old family's routines".
 *
 * resetDatabase() used to spell out its own list of stores to wipe, and that
 * list was never updated when DB_VERSION 2 added `routines`. A parent tapping
 * "Reset to sample data" therefore kept the previous family's Routine rows;
 * since the Ravenwood sample chores carry no routineId, the UI drew them as
 * empty routine cards belonging to a family that no longer existed.
 *
 * Both wipe paths now go through dbClearFamilyData(), so the guarantee under
 * test is "every family-data store is empty afterwards", not just routines.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  dbGetAll, dbPut, dbClearFamilyData, photoPut, photoGetAll, configGet, configSet,
} from '../src/db/indexedDB';
import { ALLOWANCE_PAYOUTS_KEY, loadPayouts } from '../src/lib/allowance';
import { EGGS_FOUND_CONFIG_KEY } from '../src/lib/eggPrefs';
import { KID_SKIP_KEY } from '../src/lib/carryOver';

/** familyStore's private key for the PIN hash. */
const PIN_CONFIG_KEY = 'parentPinHash';
import { photoFromDataUrl } from '../src/lib/photoBytes';
import { resetDatabase } from '../src/db/seeds';
import type { Routine } from '../src/types';

const oldFamilyRoutine: Routine = {
  id: 'routine-old-family',
  title: 'Morning launch sequence',
  icon: '🌅',
  order: 0,
  active: true,
  createdBy: 'parent-of-the-previous-family',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('resetDatabase', () => {
  beforeEach(async () => {
    await dbClearFamilyData();
  });

  it('clears the previous family\'s photos', async () => {
    await photoPut(photoFromDataUrl('ci-dishes-edgar-today', 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==', '2026-01-01T00:00:00.000Z')!);
    expect(await photoGetAll()).toHaveLength(1);

    await resetDatabase();

    expect(await photoGetAll()).toEqual([]);
  });

  it('clears routines belonging to the previous family', async () => {
    await dbPut('routines', oldFamilyRoutine);
    expect(await dbGetAll('routines')).toHaveLength(1);

    await resetDatabase();

    expect(await dbGetAll('routines')).toEqual([]);
  });

  it('re-seeds the sample family, and none of its chores reference a routine', async () => {
    await dbPut('routines', oldFamilyRoutine);

    await resetDatabase();

    // The sample data must actually land - otherwise the assertion above would
    // pass for a reset that wiped everything and seeded nothing.
    const members = await dbGetAll('familyMembers');
    expect(members.length).toBeGreaterThan(0);

    // This is why a stale routine showed up as an empty card: no seeded chore
    // can adopt it.
    const chores = await dbGetAll('chores');
    expect(chores.length).toBeGreaterThan(0);
    expect(chores.filter((c) => c.routineId)).toEqual([]);
  });

  it('leaves no family-data store carrying rows from the previous family', async () => {
    await dbPut('routines', oldFamilyRoutine);
    await dbPut('rewardRedemptions', {
      id: 'redemption-old-family',
      rewardId: 'reward-gone',
      memberId: 'child-gone',
      pointsSpent: 10,
      redeemedAt: '2026-01-01T00:00:00.000Z',
      status: 'pending',
    } as never);
    await dbPut('calendarSources', {
      id: 'source-old-family',
      type: 'ical',
      name: "Previous family's school calendar",
      url: 'https://example.com/old.ics',
      color: '#888888',
      enabled: true,
      memberIds: [],
    } as never);

    await resetDatabase();

    // Stores the sample family does not populate must end up empty, not
    // merely overwritten.
    expect(await dbGetAll('routines')).toEqual([]);
    expect(await dbGetAll('rewardRedemptions')).toEqual([]);
    expect(await dbGetAll('calendarSources')).toEqual([]);
  });
});

/**
 * The Game Time stores arrived in DB v3, after the fix above. They are here to
 * prove the derived-list approach actually did what it was written for: a
 * store added later is covered without anyone remembering to add it.
 */
describe('resetDatabase covers stores added after the fix', () => {
  it('wipes game-time minutes and sessions too, with no list to update', async () => {
    await dbPut('gameTimeEntries', {
      id: 'gt-1', memberId: 'old-child', minutes: 30, kind: 'purchase',
      at: '2026-09-13T10:00:00.000Z', day: '2026-09-13',
    });
    await dbPut('gameSessions', {
      id: 'gs-1', memberId: 'old-child', startedAt: '2026-09-13T18:00:00.000Z',
      day: '2026-09-13', allottedMin: 30, consumedSec: 0,
      tickedAt: '2026-09-13T18:00:00.000Z', status: 'active', providerId: 'manual',
    });

    await resetDatabase();

    // A surviving 'active' session would be the worst of the two: it reserves
    // minutes for a child the reset just deleted, and nothing would release it.
    expect(await dbGetAll('gameTimeEntries')).toEqual([]);
    expect(await dbGetAll('gameSessions')).toEqual([]);
  });
});

/**
 * Same class as QA H02: family records kept in appConfig must not outlive
 * the family. Removing one member already drops their payout history and
 * found eggs (choreStore.purgeMember); replacing the whole family with the
 * sample one did not, so the previous family's payment log survived into the
 * sample family's backups - and a second reset showed the sample children as
 * already paid. Preferences and the PIN are kept, as the screen promises.
 */
describe('resetDatabase and family records in appConfig', () => {
  beforeEach(async () => { await dbClearFamilyData(); });

  it('drops the payout log and found eggs, keeps preferences and the PIN', async () => {
    await configSet(ALLOWANCE_PAYOUTS_KEY, JSON.stringify([
      { id: 'p1', memberId: 'member-kid-1', points: 50, amount: 5, paidAt: '2026-01-01T00:00:00.000Z' },
    ]));
    await configSet(EGGS_FOUND_CONFIG_KEY, JSON.stringify({ 'member-kid-1': ['egg-1'] }));
    await configSet(KID_SKIP_KEY, 'true');
    await configSet(PIN_CONFIG_KEY, 'existing-hash');

    await resetDatabase();

    expect(await loadPayouts()).toEqual([]);
    expect(await configGet(EGGS_FOUND_CONFIG_KEY)).toBe('{}');
    expect(await configGet(KID_SKIP_KEY)).toBe('true');
    expect(await configGet(PIN_CONFIG_KEY)).toBe('existing-hash');
  });

  it('is all or nothing: a failed write leaves the previous family in place', async () => {
    await dbPut('routines', oldFamilyRoutine);
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'events') throw new DOMException('Disk full', 'QuotaExceededError');
      return original.apply(this, args);
    } as typeof original;
    try {
      await expect(resetDatabase()).rejects.toThrow();
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    expect((await dbGetAll('routines')).map((r) => r.id)).toEqual(['routine-old-family']);
    expect(await dbGetAll('familyMembers')).toEqual([]);
  });
});
