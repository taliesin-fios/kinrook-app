/**
 * Tests for validateFeedUrl - the iCal SSRF guard - and normalizeFeedUrl,
 * the webcal:// rewrite that Apple iCloud share links depend on.
 */
import { describe, it, expect } from 'vitest';
import { validateFeedUrl, normalizeFeedUrl } from '../src/lib/calendarProviders/ical';

describe('validateFeedUrl', () => {
  it('accepts a public https feed', () => {
    expect(() => validateFeedUrl('https://calendar.google.com/calendar/ical/x/basic.ics')).not.toThrow();
  });

  it('accepts a public http feed', () => {
    expect(() => validateFeedUrl('http://example.com/feed.ics')).not.toThrow();
  });

  it('rejects loopback (127.0.0.1)', () => {
    expect(() => validateFeedUrl('http://127.0.0.1/feed.ics')).toThrow();
  });

  it('rejects localhost', () => {
    expect(() => validateFeedUrl('http://localhost:8080/feed.ics')).toThrow();
  });

  it('rejects private LAN ranges', () => {
    expect(() => validateFeedUrl('http://192.168.1.5/feed.ics')).toThrow();
    expect(() => validateFeedUrl('http://10.0.0.1/feed.ics')).toThrow();
    expect(() => validateFeedUrl('http://172.16.0.1/feed.ics')).toThrow();
  });

  it('rejects link-local metadata endpoint (169.254.x)', () => {
    expect(() => validateFeedUrl('http://169.254.169.254/latest/meta-data')).toThrow();
  });

  it('rejects non-http(s) schemes', () => {
    expect(() => validateFeedUrl('file:///etc/passwd')).toThrow();
    expect(() => validateFeedUrl('ftp://example.com/feed.ics')).toThrow();
  });

  it('rejects garbage input', () => {
    expect(() => validateFeedUrl('not a url')).toThrow();
  });
});

/**
 * webcal:// is the scheme Apple (and others) hand out from a "share calendar"
 * dialog. validateFeedUrl rejects it outright, so the rewrite has to happen
 * first - and it was never covered, despite being the only thing standing
 * between an iCloud share link and an immediate "must start with http://".
 */
describe('normalizeFeedUrl - webcal rewrite', () => {
  it('rewrites webcal:// to https://', () => {
    expect(normalizeFeedUrl('webcal://p123-caldav.icloud.com/published/2/ABC'))
      .toBe('https://p123-caldav.icloud.com/published/2/ABC');
  });

  it('is case-insensitive about the scheme', () => {
    expect(normalizeFeedUrl('WEBCAL://example.com/f.ics')).toBe('https://example.com/f.ics');
  });

  it('leaves an https URL untouched', () => {
    const u = 'https://example.com/f.ics';
    expect(normalizeFeedUrl(u)).toBe(u);
  });

  it('only rewrites at the start, not mid-URL', () => {
    const u = 'https://example.com/redirect?to=webcal://evil.test/f.ics';
    expect(normalizeFeedUrl(u)).toBe(u);
  });

  it('a rewritten Apple iCloud share link passes validation', () => {
    const raw = 'webcal://p123-caldav.icloud.com/published/2/MTIzNDU2Nzg5';
    expect(() => validateFeedUrl(normalizeFeedUrl(raw))).not.toThrow();
  });

  it('an https Apple iCloud published URL passes validation', () => {
    expect(() => validateFeedUrl('https://p47-caldav.icloud.com/published/2/MTIzNDU2Nzg5'))
      .not.toThrow();
  });

  it('a rewritten webcal pointing at a private host is still rejected', () => {
    expect(() => validateFeedUrl(normalizeFeedUrl('webcal://192.168.1.5/f.ics'))).toThrow();
  });
});
