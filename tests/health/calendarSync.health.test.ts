/**
 * Code health audit (Oct 2026), Part C1: calendar sync defects.
 *
 * Every `it.fails` asserts the CORRECT behaviour for a defect this audit
 * confirmed (same convention as tests/audit/). It passes while the bug exists
 * and starts failing once it is fixed; then drop `.fails`. C-numbers match
 * CODE_HEALTH_AUDIT.md.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { deleteDB } from 'idb';
import { __resetDbSingleton, dbGetAll } from '../../src/db/indexedDB';
import { useCalendarStore } from '../../src/store/calendarStore';
import { useChoreStore } from '../../src/store/choreStore';
import { useFamilyStore } from '../../src/store/familyStore';
import { fetchICalEvents } from '../../src/lib/calendarProviders/ical';
import type { CalendarSource, Event } from '../../src/types';

// Node re-reads TZ on assignment (see tests/familyWeek.test.ts).
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/Los_Angeles';

const CAL = () => useCalendarStore.getState();

function source(id: string, ownerId = 'kid-a'): CalendarSource {
  return { id, type: 'ical', ownerId, label: `Feed ${id}`, url: `https://example.com/${id}.ics` };
}

function ev(id: string, sourceId?: string, memberIds = ['kid-a']): Event {
  return {
    id, sourceId, title: `Event ${id}`, start: '2026-10-10T17:00:00.000Z', end: '2026-10-10T18:00:00.000Z',
    allDay: false, memberIds, updatedAt: '2026-10-01T00:00:00.000Z',
  };
}

function ics(...vevents: string[][]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN',
    ...vevents.flatMap((l) => ['BEGIN:VEVENT', ...l, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
}

/** A fetch that answers only when `release()` is called, so a test can act mid-sync. */
function gatedFetch(body: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  vi.stubGlobal('fetch', vi.fn(async () => {
    await gate;
    return { ok: true, status: 200, statusText: 'OK', text: async () => body };
  }));
  return () => release();
}

beforeEach(async () => {
  __resetDbSingleton();
  await deleteDB('kinrook');
  useCalendarStore.setState({ sources: [], events: [] });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-08T12:00:00-07:00'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('C1: a sync that finishes after its source was deleted', () => {
  it('does not write the deleted source back to disk (C1)', async () => {
    const src = source('s1');
    await CAL().addSource(src);
    const release = gatedFetch(ics(['UID:a', 'DTSTART:20261010T170000Z', 'DTEND:20261010T180000Z', 'SUMMARY:Practice']));

    const sync = CAL().syncSource(src);
    await CAL().removeSource('s1');   // parent deletes the feed while it syncs
    release();
    await sync;

    // After a reload the feed must stay deleted, with no events.
    useCalendarStore.setState({ sources: [], events: [] });
    await CAL().loadAll();
    expect(CAL().sources.map((s) => s.id)).toEqual([]);
    expect(CAL().events.filter((e) => e.sourceId === 's1')).toEqual([]);
  });
});

describe('C1: a sync records only its own fields', () => {
  it('keeps a rename a parent made while the feed was syncing (C1)', async () => {
    const src = source('s1');
    await CAL().addSource(src);
    const release = gatedFetch(ics(['UID:a', 'DTSTART:20261010T170000Z', 'DTEND:20261010T180000Z', 'SUMMARY:Practice']));

    const sync = CAL().syncSource(src);
    await CAL().updateSource({ ...src, label: 'Soccer club' });
    release();
    await sync;

    const [onDisk] = await dbGetAll('calendarSources');
    expect(onDisk.label).toBe('Soccer club');
    expect(onDisk.lastSyncedAt).toBeTruthy();
    expect(CAL().sources[0].label).toBe('Soccer club');
    expect(CAL().events.map((e) => e.sourceId)).toEqual(['s1']);
  });
});

describe('C2: two syncs in flight at once (boot syncAll plus a manual Sync)', () => {
  it('keeps both sources\' events in memory (C2)', async () => {
    await Promise.all([
      CAL().replaceSourceEvents('s1', [ev('e1', 's1')]),
      CAL().replaceSourceEvents('s2', [ev('e2', 's2')]),
    ]);
    expect(CAL().events.map((e) => e.id).sort()).toEqual(['e1', 'e2']);
  });

  it('keeps a local event a parent added during a sync (C2)', async () => {
    // The add's write commits first, but the sync already took its snapshot.
    const add = CAL().addEvent(ev('local-1'));
    const replace = CAL().replaceSourceEvents('s1', [ev('e1', 's1')]);
    await Promise.all([add, replace]);
    expect(CAL().events.map((e) => e.id).sort()).toEqual(['e1', 'local-1']);
  });

  it('control: disk has both, so a reload repairs memory', async () => {
    await Promise.all([
      CAL().replaceSourceEvents('s1', [ev('e1', 's1')]),
      CAL().replaceSourceEvents('s2', [ev('e2', 's2')]),
    ]);
    expect((await dbGetAll('events')).map((e) => e.id).sort()).toEqual(['e1', 'e2']);
  });
});

describe('C3: deleting a family member leaves their calendars behind', () => {
  it('removes the member\'s calendar sources and their events (C3)', async () => {
    await CAL().addSource(source('s1', 'kid-a'));
    await CAL().replaceSourceEvents('s1', [ev('e1', 's1', ['kid-a'])]);
    await CAL().addEvent(ev('local-1', undefined, ['kid-a']));

    // Exactly what AdminScreen's member delete runs.
    useFamilyStore.setState({ members: [] });
    await useChoreStore.getState().purgeMember('kid-a');
    await useFamilyStore.getState().removeMember('kid-a');

    expect((await dbGetAll('calendarSources')).map((s) => s.id)).toEqual([]);
    expect((await dbGetAll('events')).filter((e) => e.memberIds.includes('kid-a'))).toEqual([]);
  });

  it('keeps a shared event for the rest of the family, and leaves other feeds alone (C3)', async () => {
    await CAL().addSource(source('s1', 'kid-a'));
    await CAL().addSource(source('s2', 'kid-b'));
    await CAL().replaceSourceEvents('s2', [ev('e2', 's2', ['kid-b'])]);
    await CAL().addEvent(ev('party', undefined, ['kid-a', 'kid-b']));

    useFamilyStore.setState({ members: [] });
    await useChoreStore.getState().purgeMember('kid-a');

    const events = await dbGetAll('events');
    expect(events.find((e) => e.id === 'party')?.memberIds).toEqual(['kid-b']);
    expect(events.map((e) => e.id).sort()).toEqual(['e2', 'party']);
    expect((await dbGetAll('calendarSources')).map((s) => s.id)).toEqual(['s2']);
    expect(CAL().sources.map((s) => s.id)).toEqual(['s2']);
  });
});

describe('C4: a feed that names a TZID but carries no VTIMEZONE block', () => {
  it('reads 10:00 New York as 14:00 UTC, not as 10:00 on the device clock (C4)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200, statusText: 'OK',
      text: async () => ics(['UID:tz-1', 'DTSTART;TZID=America/New_York:20261010T100000',
        'DTEND;TZID=America/New_York:20261010T110000', 'SUMMARY:School assembly']),
    }));
    const [event] = await fetchICalEvents(source('s1'), ['kid-a']);
    expect(event.start).toBe('2026-10-10T14:00:00.000Z');
  });

  it('control: with the VTIMEZONE block included the time is right', async () => {
    const withTz = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN',
      'BEGIN:VTIMEZONE', 'TZID:America/New_York',
      'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
      'BEGIN:STANDARD', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT', 'UID:tz-1', 'DTSTART;TZID=America/New_York:20261010T100000',
      'DTEND;TZID=America/New_York:20261010T110000', 'SUMMARY:School assembly', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK', text: async () => withTz }));
    const [event] = await fetchICalEvents(source('s1'), ['kid-a']);
    expect(event.start).toBe('2026-10-10T14:00:00.000Z');
  });
});

describe('C5: the relay\'s reason for refusing a feed is thrown away', () => {
  it('tells the parent the relay refused the host, not that it "could not reach the provider" (C5)', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', 'https://relay.example.com');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('https://relay.example.com')) {
        return new Response(JSON.stringify({ error: 'That calendar host is not allowed by this relay.' }), { status: 403 });
      }
      throw new TypeError('Failed to fetch'); // the browser's CORS block
    }));
    await expect(fetchICalEvents(source('s1'), ['kid-a'])).rejects.toThrow(/not allowed/);
  });
});

describe('C6: the web fetch path has no size cap', () => {
  it('refuses a feed over the 5 MB cap the desktop and the relay already enforce (C6)', async () => {
    const filler = 'X-FILLER:' + 'a'.repeat(1000);
    const body = ics(['UID:big', 'DTSTART:20261010T170000Z', 'DTEND:20261010T180000Z', 'SUMMARY:Big',
      ...Array.from({ length: 6000 }, () => filler)]);
    expect(body.length).toBeGreaterThan(5 * 1024 * 1024);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK', text: async () => body }));
    await expect(fetchICalEvents(source('s1'), ['kid-a'])).rejects.toThrow(/too large/i);
  });
});
