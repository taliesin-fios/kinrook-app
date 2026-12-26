/**
 * Regression test for the P0 "calendar source replacement race" bug.
 *
 * The old replaceSourceEvents ran independent dbPut/dbDelete calls (each its
 * own IndexedDB transaction) via Promise.all. An event whose ID is unchanged
 * between two syncs was BOTH put and deleted concurrently - a real race where
 * the delete could commit after the put and silently erase a still-current
 * event from disk. dbReplaceEvents does the whole replace in one transaction
 * and explicitly never deletes an ID that's also being re-written.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { dbGetAll, dbPut, dbClear, dbReplaceEvents } from '../src/db/indexedDB';
import type { Event } from '../src/types';

function makeEvent(id: string, sourceId: string, title: string): Event {
  return {
    id,
    sourceId,
    title,
    start: '2026-01-01T10:00:00.000Z',
    end: '2026-01-01T11:00:00.000Z',
    allDay: false,
    memberIds: ['m1'],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('dbReplaceEvents', () => {
  beforeEach(async () => {
    await dbClear('events');
  });

  it('an event unchanged across a sync (same ID in both old and new sets) survives, not deleted', async () => {
    const unchanged = makeEvent('evt-1', 'src-1', 'Soccer practice');
    await dbPut('events', unchanged);

    // Simulate a re-sync where this same event comes back unchanged, alongside
    // the caller's list of what USED to exist for this source (which includes
    // this same ID) - this is exactly the shape calendarStore.replaceSourceEvents
    // constructs.
    await dbReplaceEvents(['evt-1'], [unchanged]);

    const all = await dbGetAll('events');
    expect(all.find((e) => e.id === 'evt-1')).toBeTruthy();
  });

  it('an event present only in removeIds (genuinely deleted upstream) is removed', async () => {
    const gone = makeEvent('evt-2', 'src-1', 'Cancelled meeting');
    await dbPut('events', gone);

    await dbReplaceEvents(['evt-2'], []); // new sync returned nothing for this source

    const all = await dbGetAll('events');
    expect(all.find((e) => e.id === 'evt-2')).toBeUndefined();
  });

  it('a brand-new event (not in removeIds) is added', async () => {
    await dbReplaceEvents([], [makeEvent('evt-3', 'src-1', 'New event')]);

    const all = await dbGetAll('events');
    expect(all.find((e) => e.id === 'evt-3')).toBeTruthy();
  });

  it('mixed batch: unchanged event kept, deleted event removed, new event added - all in one call', async () => {
    const unchanged = makeEvent('evt-4', 'src-1', 'Unchanged');
    const removed    = makeEvent('evt-5', 'src-1', 'Removed');
    await dbPut('events', unchanged);
    await dbPut('events', removed);

    const fresh = makeEvent('evt-6', 'src-1', 'Fresh');
    await dbReplaceEvents(['evt-4', 'evt-5'], [unchanged, fresh]);

    const all = await dbGetAll('events');
    const ids = all.map((e) => e.id).sort();
    expect(ids).toEqual(['evt-4', 'evt-6']);
  });
});
