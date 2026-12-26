/**
 * Feeds that name a TZID but never define it (CODE_HEALTH_AUDIT.md C4).
 * Times must come out in the named zone, not the device's, across DST, for
 * recurring series, and in zones with half-hour or southern-hemisphere rules.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchICalEvents } from '../src/lib/calendarProviders/ical';
import { offsetMinutes, buildVtimezone } from '../src/lib/calendarProviders/icalTimezones';
import type { CalendarSource } from '../src/types';

// The device is in Los Angeles; the feeds are not.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/Los_Angeles';

const source: CalendarSource = { id: 's1', type: 'ical', ownerId: 'kid-a', label: 'Club', url: 'https://example.com/c.ics' };

function serve(...vevents: string[][]) {
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN',
    ...vevents.flatMap((l) => ['BEGIN:VEVENT', ...l, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK', text: async () => ics }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-20T12:00:00Z'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('offsetMinutes', () => {
  it('reads offsets from the browser\'s zone rules', () => {
    expect(offsetMinutes(Date.UTC(2026, 6, 1), 'America/New_York')).toBe(-240);
    expect(offsetMinutes(Date.UTC(2026, 0, 15), 'America/New_York')).toBe(-300);
    expect(offsetMinutes(Date.UTC(2026, 0, 15), 'Asia/Kolkata')).toBe(330);
    expect(offsetMinutes(Date.UTC(2026, 0, 15), 'Australia/Sydney')).toBe(660);
  });

  it('builds a zone with both of a DST zone\'s rules', () => {
    const text = buildVtimezone('America/New_York', 'America/New_York');
    expect(text).toContain('BEGIN:DAYLIGHT');
    expect(text).toContain('TZOFFSETTO:-0400');
    expect(text).toContain('TZOFFSETTO:-0500');
  });
});

describe('events in a zone the feed does not define', () => {
  it('a winter date uses standard time (10:00 EST is 15:00 UTC)', async () => {
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
    serve(['UID:w', 'DTSTART;TZID=America/New_York:20270112T100000', 'DTEND;TZID=America/New_York:20270112T110000', 'SUMMARY:Winter']);
    const [ev] = await fetchICalEvents(source, ['kid-a']);
    expect(ev.start).toBe('2027-01-12T15:00:00.000Z');
  });

  it('a weekly series keeps 10:00 local on both sides of the November clock change', async () => {
    serve(['UID:series', 'DTSTART;TZID=America/Chicago:20260901T100000', 'DTEND;TZID=America/Chicago:20260901T110000',
      'RRULE:FREQ=WEEKLY;BYDAY=TU', 'SUMMARY:Practice']);
    const events = await fetchICalEvents(source, ['kid-a']);
    const local = events.map((e) => new Date(e.start).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }));
    expect(events.length).toBeGreaterThan(8);
    expect(new Set(local)).toEqual(new Set(['10:00 AM']));
    // And the UTC instant really moves by an hour across the change.
    const oct27 = events.find((e) => e.start.startsWith('2026-10-27'))!;
    const nov3 = events.find((e) => e.start.startsWith('2026-11-03'))!;
    expect(oct27.start).toBe('2026-10-27T15:00:00.000Z');
    expect(nov3.start).toBe('2026-11-03T16:00:00.000Z');
  });

  it('half-hour and southern-hemisphere zones', async () => {
    serve(
      ['UID:in', 'DTSTART;TZID=Asia/Kolkata:20261025T093000', 'DTEND;TZID=Asia/Kolkata:20261025T103000', 'SUMMARY:Call'],
      ['UID:au', 'DTSTART;TZID=Australia/Sydney:20261025T090000', 'DTEND;TZID=Australia/Sydney:20261025T100000', 'SUMMARY:Swim'],
    );
    const events = await fetchICalEvents(source, ['kid-a']);
    expect(events.find((e) => e.title === 'Call')!.start).toBe('2026-10-25T04:00:00.000Z');
    expect(events.find((e) => e.title === 'Swim')!.start).toBe('2026-10-24T22:00:00.000Z'); // AEDT, +11
  });

  it('a TZID nothing recognises still loads, as before, in device time', async () => {
    serve(['UID:x', 'DTSTART;TZID=Eastern Standard Time:20261025T100000', 'DTEND;TZID=Eastern Standard Time:20261025T110000', 'SUMMARY:Outlook-ish']);
    const [ev] = await fetchICalEvents(source, ['kid-a']);
    expect(ev.start).toBe('2026-10-25T17:00:00.000Z'); // 10:00 Los Angeles
  });
});
