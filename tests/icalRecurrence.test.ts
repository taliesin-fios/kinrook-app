/**
 * Recurring events in iCal feeds.
 *
 * A school or activity calendar is mostly RRULE series: "Soccer, every
 * Tuesday" is ONE VEVENT with a start date that may be a year old. The
 * provider used to map each VEVENT to exactly one Event, so such a series was
 * dropped entirely (its first occurrence is outside the window) and a family
 * saw none of the practices - only a moved occurrence, if the feed had one,
 * because that arrives as its own VEVENT.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchICalEvents } from '../src/lib/calendarProviders/ical';
import { localDateStr } from '../src/lib/utils';
import type { CalendarSource } from '../src/types';

const NOW = new Date('2026-09-25T12:00:00Z');

const source: CalendarSource = {
  id: 'src-1',
  type: 'ical',
  ownerId: 'member-1',
  label: 'Family',
  url: 'https://example.com/family.ics',
};

function feed(...vevents: string[][]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//EN',
    ...vevents.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n');
}

function serve(ics: string) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, status: 200, statusText: 'OK', text: async () => ics,
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// A weekly Tuesday series that started a year before "now".
const SOCCER = [
  'UID:soccer@example.com',
  'SUMMARY:Soccer',
  'DTSTART:20250902T170000Z',
  'DTEND:20250902T180000Z',
  'RRULE:FREQ=WEEKLY;BYDAY=TU',
];

describe('fetchICalEvents - recurring series', () => {
  it('expands a series that started long before the window into one event per week', async () => {
    serve(feed(SOCCER));
    const events = await fetchICalEvents(source, ['member-1']);

    // Window is 30 days back to 90 days ahead: roughly 17 Tuesdays.
    expect(events.length).toBeGreaterThanOrEqual(16);
    expect(events.length).toBeLessThanOrEqual(18);
    for (const ev of events) {
      expect(ev.title).toBe('Soccer');
      expect(new Date(ev.start).getUTCDay()).toBe(2);
      expect(new Date(ev.end).getTime() - new Date(ev.start).getTime()).toBe(3_600_000);
    }
    // Every occurrence falls inside the window.
    const earliest = NOW.getTime() - 31 * 86_400_000;
    const latest   = NOW.getTime() + 91 * 86_400_000;
    for (const ev of events) {
      expect(new Date(ev.start).getTime()).toBeGreaterThan(earliest);
      expect(new Date(ev.start).getTime()).toBeLessThan(latest);
    }
  });

  it('gives every occurrence a unique id', async () => {
    serve(feed(SOCCER));
    const events = await fetchICalEvents(source, ['member-1']);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it('puts a moved occurrence in place of its slot instead of adding a duplicate', async () => {
    const moved = [
      'UID:soccer@example.com',
      'RECURRENCE-ID:20260929T170000Z',
      'SUMMARY:Soccer (moved)',
      'DTSTART:20260929T190000Z',
      'DTEND:20260929T200000Z',
    ];
    serve(feed(SOCCER));
    const plain = await fetchICalEvents(source, ['member-1']);
    serve(feed(SOCCER, moved));
    const events = await fetchICalEvents(source, ['member-1']);

    expect(events).toHaveLength(plain.length);
    const onThe29th = events.filter((e) => e.start.startsWith('2026-09-29'));
    expect(onThe29th).toHaveLength(1);
    expect(onThe29th[0].title).toBe('Soccer (moved)');
    expect(onThe29th[0].start).toBe('2026-09-29T19:00:00.000Z');
  });

  it('keeps an occurrence moved even when the exception comes before its master', async () => {
    const moved = [
      'UID:soccer@example.com',
      'RECURRENCE-ID:20260929T170000Z',
      'SUMMARY:Soccer (moved)',
      'DTSTART:20260929T190000Z',
      'DTEND:20260929T200000Z',
    ];
    serve(feed(moved, SOCCER));
    const events = await fetchICalEvents(source, ['member-1']);
    const onThe29th = events.filter((e) => e.start.startsWith('2026-09-29'));
    expect(onThe29th.map((e) => e.title)).toEqual(['Soccer (moved)']);
  });

  it('honours EXDATE', async () => {
    serve(feed([...SOCCER, 'EXDATE:20260929T170000Z']));
    const events = await fetchICalEvents(source, ['member-1']);
    expect(events.some((e) => e.start.startsWith('2026-09-29'))).toBe(false);
    expect(events.some((e) => e.start.startsWith('2026-10-06'))).toBe(true);
  });

  it('stops a series at its COUNT', async () => {
    serve(feed([
      'UID:camp@example.com',
      'SUMMARY:Camp',
      'DTSTART:20260928T150000Z',
      'DTEND:20260928T160000Z',
      'RRULE:FREQ=DAILY;COUNT=3',
    ]));
    const events = await fetchICalEvents(source, ['member-1']);
    expect(events.map((e) => e.start)).toEqual([
      '2026-09-28T15:00:00.000Z',
      '2026-09-29T15:00:00.000Z',
      '2026-09-30T15:00:00.000Z',
    ]);
  });

  it('stops a series at its UNTIL', async () => {
    serve(feed([
      'UID:swim@example.com',
      'SUMMARY:Swim',
      'DTSTART:20260901T150000Z',
      'DTEND:20260901T160000Z',
      'RRULE:FREQ=WEEKLY;UNTIL=20260915T235959Z',
    ]));
    const events = await fetchICalEvents(source, ['member-1']);
    expect(events.map((e) => e.start)).toEqual([
      '2026-09-01T15:00:00.000Z',
      '2026-09-08T15:00:00.000Z',
      '2026-09-15T15:00:00.000Z',
    ]);
  });

  it('lands an all-day series on the right local dates', async () => {
    serve(feed([
      'UID:library@example.com',
      'SUMMARY:Library day',
      'DTSTART;VALUE=DATE:20260101',
      'DTEND;VALUE=DATE:20260102',
      'RRULE:FREQ=WEEKLY;BYDAY=FR',
    ]));
    const events = await fetchICalEvents(source, ['member-1']);
    expect(events.length).toBeGreaterThan(10);
    for (const ev of events) {
      expect(ev.allDay).toBe(true);
      const start = new Date(ev.start);
      // Local midnight on a Friday, lasting exactly one local day.
      expect(start.getDay()).toBe(5);
      expect(start.getHours()).toBe(0);
      expect(localDateStr(new Date(ev.end))).toBe(localDateStr(new Date(start.getTime() + 36 * 3_600_000)));
    }
  });

  it('leaves a one-off event with the same id it always had', async () => {
    serve(feed([
      'UID:party@example.com',
      'SUMMARY:Party',
      'DTSTART:20261003T180000Z',
      'DTEND:20261003T200000Z',
    ]));
    const events = await fetchICalEvents(source, ['member-1']);
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe('ical-src-1-party_example_com');
  });

  it('does not loop forever on a series with no end', async () => {
    serve(feed([
      'UID:tick@example.com',
      'SUMMARY:Every minute',
      'DTSTART:20200101T000000Z',
      'DTEND:20200101T000100Z',
      'RRULE:FREQ=MINUTELY',
    ]));
    const events = await fetchICalEvents(source, ['member-1']);
    // Bounded, whatever the exact figure.
    expect(events.length).toBeLessThanOrEqual(1000);
  });
});
