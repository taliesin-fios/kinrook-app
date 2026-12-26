/**
 * Tests for redactCalendarSource - the credential scrub applied to calendar
 * sources on their way into a backup file.
 *
 * The non-obvious case is the iCal `url`. It looks like harmless metadata but
 * it is a bearer credential: a private "secret address" that grants permanent
 * unauthenticated read access to that calendar. Backups are meant to leave the
 * device, so shipping the URL inside one hands out calendar access to anyone
 * who ever touches the file. Export previously stripped only `tokenJson`.
 */
import { describe, it, expect } from 'vitest';
import { redactCalendarSource } from '../src/lib/backup';
import type { CalendarSource } from '../src/types';

function source(over: Partial<CalendarSource> = {}): CalendarSource {
  return {
    id: 'src-1',
    type: 'ical',
    ownerId: 'p1',
    label: "Mom's Calendar",
    ...over,
  };
}

describe('redactCalendarSource', () => {
  it('strips a private iCal URL, which is itself a bearer credential', () => {
    const redacted = redactCalendarSource(source({ url: 'https://calendar.google.com/calendar/ical/SECRET/basic.ics' }));
    expect(redacted.url).toBeUndefined();
  });

  it('strips tokenJson (OAuth client credentials and refresh token)', () => {
    const redacted = redactCalendarSource(source({
      type: 'google',
      tokenJson: JSON.stringify({ clientId: 'x', clientSecret: 'GOCSPX-real', refreshToken: 'rt' }),
    }));
    expect(redacted.tokenJson).toBeUndefined();
  });

  it('keeps the non-secret identity so an importing family sees what was connected', () => {
    const redacted = redactCalendarSource(source({ url: 'https://example.com/private.ics' }));
    expect(redacted.id).toBe('src-1');
    expect(redacted.type).toBe('ical');
    expect(redacted.ownerId).toBe('p1');
    expect(redacted.label).toBe("Mom's Calendar");
  });

  it('flags needsReconnect so the UI can explain itself instead of failing later', () => {
    expect(redactCalendarSource(source({ url: 'https://example.com/p.ics' })).needsReconnect).toBe(true);
    expect(redactCalendarSource(source({ type: 'google', tokenJson: '{}' })).needsReconnect).toBe(true);
  });

  it('does not flag a source that never had a credential to begin with', () => {
    // e.g. an Outlook/CalDAV stub saved before those providers existed
    expect(redactCalendarSource(source({ type: 'outlook' })).needsReconnect).toBeUndefined();
  });

  it('does not mutate the original record', () => {
    const original = source({ url: 'https://example.com/p.ics', tokenJson: '{"a":1}' });
    redactCalendarSource(original);
    expect(original.url).toBe('https://example.com/p.ics');
    expect(original.tokenJson).toBe('{"a":1}');
  });

  it('no serialized secret survives a round trip through JSON', () => {
    // The real threat model: the payload gets JSON.stringify'd to a file.
    const redacted = redactCalendarSource(source({
      type: 'google',
      url: 'https://calendar.google.com/calendar/ical/SUPERSECRET/basic.ics',
      tokenJson: JSON.stringify({ clientSecret: 'GOCSPX-leaked', refreshToken: 'rt-leaked' }),
    }));
    const onDisk = JSON.stringify(redacted);
    expect(onDisk).not.toContain('SUPERSECRET');
    expect(onDisk).not.toContain('GOCSPX-leaked');
    expect(onDisk).not.toContain('rt-leaked');
  });
});
