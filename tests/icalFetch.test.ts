/**
 * Tests for the iCal fetch path.
 *
 * Two things are pinned here:
 *
 * 1. The desktop build must route through window.kinrookICal (the Electron
 *    main-process bridge). Both the browser and the Electron renderer run on a
 *    web origin with webSecurity on, so a direct fetch() of an Apple iCloud
 *    feed is CORS-blocked; only the main process can read it.
 *
 * 2. The failure a parent sees must distinguish "you're offline" from "this
 *    provider won't let a browser read it". Both arrive as an identical opaque
 *    `TypeError: Failed to fetch`, and the old message ("Failed to fetch iCal
 *    feed: Failed to fetch") made a working URL look broken.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchICalEvents, describeFetchFailure } from '../src/lib/calendarProviders/ical';
import type { CalendarSource } from '../src/types';

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//test//EN',
  'BEGIN:VEVENT',
  'UID:evt-1',
  'SUMMARY:Soccer practice',
  `DTSTART:${isoStamp(1)}`,
  `DTEND:${isoStamp(1, 1)}`,
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

/** A UTC stamp `daysAhead` from now, inside the provider's ±window. */
function isoStamp(daysAhead: number, plusHours = 0): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000 + plusHours * 3_600_000);
  return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

const source: CalendarSource = {
  id: 'src-1',
  type: 'ical',
  ownerId: 'member-1',
  label: 'Family',
  url: 'https://p47-caldav.icloud.com/published/2/ABC',
};

afterEach(() => {
  delete (window as { kinrookICal?: unknown }).kinrookICal;
  vi.unstubAllGlobals();
});

describe('fetchICalEvents - transport selection', () => {
  it('prefers the Electron bridge when it is present, and never calls fetch', async () => {
    const bridgeFetch = vi.fn().mockResolvedValue({
      ok: true, status: 200, statusText: 'OK', text: ICS,
    });
    (window as { kinrookICal?: unknown }).kinrookICal = { fetch: bridgeFetch };
    const webFetch = vi.fn();
    vi.stubGlobal('fetch', webFetch);

    const events = await fetchICalEvents(source, ['member-1']);

    expect(bridgeFetch).toHaveBeenCalledOnce();
    expect(webFetch).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Soccer practice');
  });

  it('falls back to window.fetch on the web, where no bridge exists', async () => {
    const webFetch = vi.fn().mockResolvedValue({
      ok: true, status: 200, statusText: 'OK', text: async () => ICS,
    });
    vi.stubGlobal('fetch', webFetch);

    const events = await fetchICalEvents(source, ['member-1']);

    expect(webFetch).toHaveBeenCalledOnce();
    expect(events).toHaveLength(1);
  });

  it('rewrites a webcal:// iCloud link before handing it to the bridge', async () => {
    const bridgeFetch = vi.fn().mockResolvedValue({
      ok: true, status: 200, statusText: 'OK', text: ICS,
    });
    (window as { kinrookICal?: unknown }).kinrookICal = { fetch: bridgeFetch };

    await fetchICalEvents(
      { ...source, url: 'webcal://p47-caldav.icloud.com/published/2/ABC' },
      ['member-1']
    );

    expect(bridgeFetch.mock.calls[0][0]).toMatch(/^https:\/\/p47-caldav\.icloud\.com/);
  });

  it('still refuses a private address before any transport is used', async () => {
    const bridgeFetch = vi.fn();
    (window as { kinrookICal?: unknown }).kinrookICal = { fetch: bridgeFetch };

    await expect(
      fetchICalEvents({ ...source, url: 'http://192.168.1.10/f.ics' }, ['member-1'])
    ).rejects.toThrow(/private network/i);
    expect(bridgeFetch).not.toHaveBeenCalled();
  });

  it('reports an HTTP error status rather than a parse failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 404, statusText: 'Not Found', text: async () => '',
    }));

    await expect(fetchICalEvents(source, ['member-1'])).rejects.toThrow(/404 Not Found/);
  });

  it('says the link did not return a calendar when a login page comes back with HTTP 200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200, statusText: 'OK',
      text: async () => '<!doctype html><html><body>Sign in</body></html>',
    }));

    await expect(fetchICalEvents(source, ['member-1']))
      .rejects.toThrow(/did not return a calendar/i);
  });
});

describe('describeFetchFailure', () => {
  const onLine = (value: boolean) =>
    Object.defineProperty(navigator, 'onLine', { value, configurable: true });

  beforeEach(() => onLine(true));
  afterEach(() => onLine(true));

  it('names the browser restriction and both blocked providers, and points at desktop', () => {
    const msg = describeFetchFailure(new TypeError('Failed to fetch'));
    expect(msg).toMatch(/web browser/i);
    expect(msg).toMatch(/iCloud/);
    expect(msg).toMatch(/Google/);
    expect(msg).toMatch(/desktop app/i);
    // The old useless wording must not come back.
    expect(msg).not.toBe('Failed to fetch iCal feed: Failed to fetch');
  });

  /**
   * Measured against the live endpoints on 2026-09-07: neither
   * calendar.google.com's ical endpoint nor p##-caldav.icloud.com sends an
   * Access-Control-Allow-Origin header, so BOTH are blocked in a browser. An
   * earlier version of this message told parents to use a Google secret iCal
   * address instead - a dead end. Never promise a browser-side workaround here.
   */
  it('does not claim any provider works around the block in a browser', () => {
    const msg = describeFetchFailure(new TypeError('Failed to fetch'));
    expect(msg).not.toMatch(/works here/i);
    expect(msg).not.toMatch(/Google Calendar secret/i);
  });

  it('says offline instead when the browser knows there is no connection', () => {
    onLine(false);
    const msg = describeFetchFailure(new TypeError('Failed to fetch'));
    expect(msg).toMatch(/no internet connection/i);
    expect(msg).not.toMatch(/iCloud/);
  });

  it('passes a specific, non-opaque error through rather than guessing', () => {
    expect(describeFetchFailure(new Error('DNS lookup failed for host'))).toMatch(/DNS lookup failed/);
  });
});
