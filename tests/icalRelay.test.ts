/**
 * Transport selection once the relay exists.
 *
 * The rule the app has to get right is the ORDER: Electron bridge, then a
 * direct browser fetch, then - only after that direct fetch has actually
 * failed - the relay. A feed URL is a bearer credential, so handing it to a
 * server when the browser could have fetched it unaided is a disclosure that
 * buys nothing.
 *
 * The other rule is that a build with no relay configured must behave exactly
 * as it did before the relay existed, because that is what makes deploying one
 * genuinely optional for anyone self-hosting.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchICalEvents } from '../src/lib/calendarProviders/ical';
import type { CalendarSource } from '../src/types';

const RELAY = 'https://relay.example.com';
const FEED = 'https://p47-caldav.icloud.com/published/2/SECRET-ADDRESS';

function isoStamp(daysAhead: number, plusHours = 0): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000 + plusHours * 3_600_000);
  return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN',
  'BEGIN:VEVENT', 'UID:evt-1', 'SUMMARY:Soccer practice',
  `DTSTART:${isoStamp(1)}`, `DTEND:${isoStamp(1, 1)}`,
  'END:VEVENT', 'END:VCALENDAR',
].join('\r\n');

const source: CalendarSource = {
  id: 'src-1', type: 'ical', ownerId: 'member-1', label: 'Family', url: FEED,
};

/** A CORS block, which is what the browser actually reports for these feeds. */
function corsBlocked(): never {
  throw new TypeError('Failed to fetch');
}

afterEach(() => {
  delete (window as { kinrookICal?: unknown }).kinrookICal;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('relay is a last resort, not a default', () => {
  it('never contacts the relay when the Electron bridge is present - a desktop family\'s feed URL must not leave the device', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    (window as { kinrookICal?: unknown }).kinrookICal = {
      fetch: vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: 'OK', text: ICS }),
    };
    const webFetch = vi.fn();
    vi.stubGlobal('fetch', webFetch);

    await fetchICalEvents(source, ['member-1']);

    expect(webFetch).not.toHaveBeenCalled();
  });

  it('never contacts the relay when a direct fetch works', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    const webFetch = vi.fn().mockResolvedValue({
      ok: true, status: 200, statusText: 'OK', text: async () => ICS,
    });
    vi.stubGlobal('fetch', webFetch);

    await fetchICalEvents(source, ['member-1']);

    expect(webFetch).toHaveBeenCalledTimes(1);
    expect(String(webFetch.mock.calls[0][0])).not.toContain('relay.example.com');
  });
});

describe('relay fallback', () => {
  it('falls back to the relay after a CORS block, and reads the feed', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    const webFetch = vi.fn()
      .mockImplementationOnce(corsBlocked)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, status: 200, statusText: 'OK', text: ICS }),
      });
    vi.stubGlobal('fetch', webFetch);

    const events = await fetchICalEvents(source, ['member-1']);

    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Soccer practice');
    expect(webFetch).toHaveBeenCalledTimes(2);
  });

  it('sends the feed URL in the POST body and never in the request URL - it is a bearer credential, and a query string would land in access logs and Referer headers', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    const webFetch = vi.fn()
      .mockImplementationOnce(corsBlocked)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, status: 200, statusText: 'OK', text: ICS }),
      });
    vi.stubGlobal('fetch', webFetch);

    await fetchICalEvents(source, ['member-1']);

    const [relayTarget, init] = webFetch.mock.calls[1];
    expect(init.method).toBe('POST');
    // The secret must not be anywhere in the URL - not as a query parameter,
    // not encoded, not as a path segment.
    expect(String(relayTarget)).not.toContain('SECRET-ADDRESS');
    expect(String(relayTarget)).not.toContain(encodeURIComponent(FEED));
    expect(String(relayTarget)).toBe(`${RELAY}/ical`);
    expect(JSON.parse(init.body as string)).toEqual({ url: FEED });
  });

  it('passes an upstream HTTP failure through as the calendar server\'s answer, not the relay\'s', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(corsBlocked)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: false, status: 404, statusText: 'Not Found', text: '' }),
      }));

    await expect(fetchICalEvents(source, ['member-1']))
      .rejects.toThrow(/calendar server said: HTTP 404/i);
  });

  it('stops telling parents to install the desktop app when a relay is configured and failed - the relay exists so they do not have to', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(corsBlocked)
      .mockImplementationOnce(corsBlocked));

    await expect(fetchICalEvents(source, ['member-1'])).rejects.toThrow(/relay could not reach/i);
    await expect(fetchICalEvents(source, ['member-1'])).rejects.not.toThrow(/desktop app/i);
  });
});

describe('no relay configured', () => {
  it('behaves exactly as before - one direct fetch, then the original error naming the real cause', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', '');
    const webFetch = vi.fn().mockImplementation(corsBlocked);
    vi.stubGlobal('fetch', webFetch);

    await expect(fetchICalEvents(source, ['member-1'])).rejects.toThrow(/desktop app/i);
    // Exactly one attempt: nothing was relayed, and no second request went out
    // carrying the feed URL to a host that was never configured.
    expect(webFetch).toHaveBeenCalledTimes(1);
  });
});

describe('a calendar set to direct-only never reaches the relay (QA M04)', () => {
  it('fails with a clear reason instead of sending the link to the relay', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    const webFetch = vi.fn().mockImplementation((input: string) => {
      if (String(input).startsWith(RELAY)) throw new Error('relay must not be contacted');
      return corsBlocked();
    });
    vi.stubGlobal('fetch', webFetch);

    await expect(fetchICalEvents({ ...source, directOnly: true }, ['member-1']))
      .rejects.toThrow(/set to never use the calendar relay/);
    expect(webFetch).toHaveBeenCalledTimes(1);
    expect(String(webFetch.mock.calls[0][0])).toBe(FEED);
  });

  it('a direct fetch that works is unaffected by the setting', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', RELAY);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(ICS, { status: 200 })));
    const events = await fetchICalEvents({ ...source, directOnly: true }, ['member-1']);
    expect(events.map((e) => e.title)).toEqual(['Soccer practice']);
  });
});
