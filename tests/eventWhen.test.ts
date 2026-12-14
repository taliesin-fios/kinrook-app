/**
 * eventWhen - the "when" line on upcoming events.
 *
 * The bug it fixes: the dashboard child cards and the kid Home "Next Up"
 * showed only a time, so tomorrow's practice read "4:00 PM" on Monday night.
 */
import { describe, it, expect } from 'vitest';
import { eventWhen } from '../src/lib/utils';

// Monday Sept 28 2026, 9:30 PM local.
const NOW = new Date(2026, 8, 28, 21, 30);

function at(y: number, mo: number, d: number, h = 0, mi = 0): string {
  return new Date(y, mo - 1, d, h, mi).toISOString();
}
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

describe('eventWhen - timed events', () => {
  it('shows just the time for later today', () => {
    const s = at(2026, 9, 28, 22, 0);
    expect(eventWhen({ start: s, allDay: false }, NOW)).toBe(time(s));
  });

  it('says Tomorrow for tomorrow, which is the case that misled', () => {
    const s = at(2026, 9, 29, 16, 0);
    expect(eventWhen({ start: s, allDay: false }, NOW)).toBe(`Tomorrow · ${time(s)}`);
  });

  it('names the weekday later this week', () => {
    const s = at(2026, 9, 30, 10, 0);
    const wd = new Date(s).toLocaleDateString([], { weekday: 'short' });
    expect(eventWhen({ start: s, allDay: false }, NOW)).toBe(`${wd} · ${time(s)}`);
  });

  it('adds the date from a week out, so two Wednesdays cannot be confused', () => {
    const s = at(2026, 10, 7, 10, 0);
    const label = eventWhen({ start: s, allDay: false }, NOW);
    expect(label).toContain(new Date(s).toLocaleDateString([], { month: 'short' }));
    expect(label.endsWith(time(s))).toBe(true);
  });

  it('treats 12:05 AM tomorrow as tomorrow, not today', () => {
    const s = at(2026, 9, 29, 0, 5);
    expect(eventWhen({ start: s, allDay: false }, NOW)).toMatch(/^Tomorrow · /);
  });

  it('treats 11:59 PM tonight as today', () => {
    const s = at(2026, 9, 28, 23, 59);
    expect(eventWhen({ start: s, allDay: false }, NOW)).toBe(time(s));
  });
});

describe('eventWhen - all-day events', () => {
  it('says Today and Tomorrow', () => {
    expect(eventWhen({ start: '2026-09-28T00:00:00', allDay: true }, NOW)).toBe('Today');
    expect(eventWhen({ start: '2026-09-29T00:00:00', allDay: true }, NOW)).toBe('Tomorrow');
  });

  it('reads a bare date as its own local day, not the UTC one', () => {
    // "2026-09-29" parsed naively is UTC midnight - Monday evening in the
    // Americas, which would wrongly say Today.
    expect(eventWhen({ start: '2026-09-29', allDay: true }, NOW)).toBe('Tomorrow');
  });

  it('gives the weekday and date further out, with no time', () => {
    const label = eventWhen({ start: '2026-10-01T00:00:00', allDay: true }, NOW);
    expect(label).toBe(new Date(2026, 9, 1).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }));
  });
});
