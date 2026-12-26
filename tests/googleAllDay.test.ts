/**
 * Google all-day events must land on their own local day.
 *
 * Google sends an all-day event as a bare date ({ date: '2026-09-25' }) with
 * an exclusive end date. It used to be stored as UTC midnight
 * ('2026-09-25T00:00:00.000Z'), which in any timezone west of UTC is the
 * previous evening - so the event showed on the day before as well. The same
 * bug was fixed in EventEditor on 2026-06-30.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchGoogleEvents } from '../src/lib/calendarProviders/google';
import { useCalendarStore } from '../src/store/calendarStore';
import type { CalendarSource } from '../src/types';

const source: CalendarSource = {
  id: 'g1',
  type: 'google',
  ownerId: 'p1',
  label: 'Google',
  tokenJson: JSON.stringify({
    v: 2, sealedRefresh: 'v1.sealed', accessToken: 'at',
    expiresAt: Date.now() + 3_600_000,
  }),
};

afterEach(() => {
  vi.unstubAllGlobals();
  useCalendarStore.setState({ events: [] });
});

function localDay(y: number, m: number, d: number): [Date, Date] {
  return [new Date(y, m - 1, d), new Date(y, m - 1, d + 1)];
}

describe('fetchGoogleEvents - all-day events', () => {
  it('stores the date as local midnight with an exclusive end, on its own day only', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [{
          id: 'e1', summary: 'Field trip',
          start: { date: '2026-09-25' }, end: { date: '2026-09-26' },
        }],
      }),
    }));

    const { events } = await fetchGoogleEvents(source, ['p1'], new Date(), new Date());
    expect(events[0].allDay).toBe(true);
    expect(events[0].start).toBe('2026-09-25T00:00:00');
    expect(events[0].end).toBe('2026-09-26T00:00:00');

    useCalendarStore.setState({ events });
    const { getEventsInRange } = useCalendarStore.getState();
    expect(getEventsInRange(...localDay(2026, 9, 24))).toHaveLength(0);
    expect(getEventsInRange(...localDay(2026, 9, 25))).toHaveLength(1);
    expect(getEventsInRange(...localDay(2026, 9, 26))).toHaveLength(0);
  });

  it('leaves timed events as the instants Google sent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [{
          id: 'e2', summary: 'Dentist',
          start: { dateTime: '2026-09-25T15:00:00-07:00' },
          end:   { dateTime: '2026-09-25T16:00:00-07:00' },
        }],
      }),
    }));

    const { events } = await fetchGoogleEvents(source, ['p1'], new Date(), new Date());
    expect(events[0].allDay).toBe(false);
    expect(events[0].start).toBe('2026-09-25T15:00:00-07:00');
  });
});
