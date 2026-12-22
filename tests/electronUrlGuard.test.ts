/**
 * Tests for the Electron main-process URL guard (electron/urlGuard.cjs).
 *
 * Why this is tested separately from the renderer's validateFeedUrl, which
 * enforces the same rules: the main process is the one that can actually reach
 * loopback and the LAN. The renderer's copy is a UX convenience a compromised
 * or buggy renderer could skip entirely; this copy is the control that matters.
 * Two implementations of one rule set drift unless both are pinned.
 *
 * The redirect cases are the ones with no renderer equivalent at all: the
 * browser follows redirects itself, but the main process follows them manually
 * so that a public host answering `302 -> http://127.0.0.1/` is refused
 * mid-chain instead of quietly fetching from inside the family's network.
 */
import { describe, it, expect } from 'vitest';
// Untyped CommonJS - this is the module the Electron main process requires, and
// importing the real file (rather than a copy) is the entire point of the test.
// @ts-expect-error no type declarations for a plain .cjs Electron module
import * as urlGuard from '../electron/urlGuard.cjs';

const { normalizeFeedUrl, assertPublicHttpUrl, resolveRedirect } = urlGuard as {
  normalizeFeedUrl: (raw: string) => string;
  assertPublicHttpUrl: (raw: string) => URL;
  resolveRedirect: (location: string | null, currentUrl: string) => string;
};

describe('assertPublicHttpUrl - accepts real feeds', () => {
  it.each([
    'https://calendar.google.com/calendar/ical/abc/basic.ics',
    'https://p47-caldav.icloud.com/published/2/MTIzNDU2Nzg5',
    'http://example.com/feed.ics',
    'https://example.com:8443/feed.ics',
  ])('accepts %s', (url) => {
    expect(() => assertPublicHttpUrl(url)).not.toThrow();
  });
});

describe('assertPublicHttpUrl - refuses private and non-http targets', () => {
  it.each([
    ['loopback',        'http://127.0.0.1/feed.ics'],
    ['loopback range',  'http://127.1.2.3/feed.ics'],
    ['localhost',       'http://localhost:4173/feed.ics'],
    ['all-zeros',       'http://0.0.0.0/feed.ics'],
    ['class A private', 'http://10.0.0.5/feed.ics'],
    ['class B private', 'http://172.16.4.4/feed.ics'],
    ['class B upper',   'http://172.31.255.1/feed.ics'],
    ['class C private', 'http://192.168.1.1/feed.ics'],
    ['link-local',      'http://169.254.169.254/latest/meta-data'],
    ['IPv6 loopback',   'http://[::1]/feed.ics'],
    ['IPv6 link-local', 'http://[fe80::1]/feed.ics'],
    ['IPv6 ULA',        'http://[fd00::1]/feed.ics'],
  ])('refuses %s', (_label, url) => {
    expect(() => assertPublicHttpUrl(url)).toThrow(/private network/i);
  });

  it.each([
    ['file',   'file:///C:/Windows/win.ini'],
    ['ftp',    'ftp://example.com/feed.ics'],
    ['data',   'data:text/calendar,BEGIN:VCALENDAR'],
    ['webcal', 'webcal://example.com/feed.ics'], // must be normalized first
  ])('refuses the %s scheme', (_label, url) => {
    expect(() => assertPublicHttpUrl(url)).toThrow(/must start with http/i);
  });

  it('refuses something that is not a URL at all', () => {
    expect(() => assertPublicHttpUrl('not a url')).toThrow(/valid URL/i);
  });

  it('does not mistake a public address that merely starts with 172 for private', () => {
    // 172.15 and 172.32 sit outside the 172.16/12 private block.
    expect(() => assertPublicHttpUrl('http://172.15.0.1/f.ics')).not.toThrow();
    expect(() => assertPublicHttpUrl('http://172.32.0.1/f.ics')).not.toThrow();
  });
});

describe('normalizeFeedUrl', () => {
  it('rewrites the webcal scheme Apple hands out', () => {
    expect(normalizeFeedUrl('webcal://p47-caldav.icloud.com/published/2/ABC'))
      .toBe('https://p47-caldav.icloud.com/published/2/ABC');
  });

  it('lets a normalized iCloud link through the guard', () => {
    const raw = 'webcal://p47-caldav.icloud.com/published/2/ABC';
    expect(() => assertPublicHttpUrl(normalizeFeedUrl(raw))).not.toThrow();
  });

  it('does not let webcal smuggle a private host through', () => {
    expect(() => assertPublicHttpUrl(normalizeFeedUrl('webcal://127.0.0.1/f.ics')))
      .toThrow(/private network/i);
  });
});

describe('resolveRedirect - every hop is re-checked', () => {
  const from = 'https://example.com/calendar.ics';

  it('follows an ordinary redirect to another public host', () => {
    expect(resolveRedirect('https://cdn.example.net/real.ics', from))
      .toBe('https://cdn.example.net/real.ics');
  });

  it('resolves a relative Location against the current URL', () => {
    expect(resolveRedirect('/other.ics', from)).toBe('https://example.com/other.ics');
  });

  it('REFUSES a public host redirecting into loopback', () => {
    expect(() => resolveRedirect('http://127.0.0.1:4173/secrets', from))
      .toThrow(/private network/i);
  });

  it('REFUSES a public host redirecting into the LAN', () => {
    expect(() => resolveRedirect('http://192.168.0.1/admin', from))
      .toThrow(/private network/i);
  });

  it('REFUSES a redirect to the cloud metadata address', () => {
    expect(() => resolveRedirect('http://169.254.169.254/latest/meta-data', from))
      .toThrow(/private network/i);
  });

  it('REFUSES a redirect that switches to a non-http scheme', () => {
    expect(() => resolveRedirect('file:///etc/passwd', from)).toThrow(/must start with http/i);
  });

  it('complains clearly when a 3xx carries no Location header', () => {
    expect(() => resolveRedirect(null, from)).toThrow(/without saying where/i);
  });
});
