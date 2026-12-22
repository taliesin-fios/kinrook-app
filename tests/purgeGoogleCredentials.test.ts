/**
 * Tests for purgeLegacyGoogleCredentials - the boot-time wipe of Google
 * credentials saved under the old paste-your-own-client-secret model.
 *
 * It decides by the shape of the token, not a once-per-device flag: the first
 * version was one-shot while the old UI kept shipping, so a later reconnect
 * stored a fresh plaintext secret that was never purged.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  dbClear,
  dbPut,
  dbGetAll,
  purgeLegacyGoogleCredentials,
} from '../src/db/indexedDB';
import type { CalendarSource } from '../src/types';

const BROKER_TOKEN = JSON.stringify({ v: 2, sealedRefresh: 'v1.sealed', accessToken: 'at', expiresAt: 1 });

function googleSource(over: Partial<CalendarSource> = {}): CalendarSource {
  return {
    id: 'g1',
    type: 'google',
    ownerId: 'p1',
    label: 'Google',
    tokenJson: JSON.stringify({ clientId: 'x', clientSecret: 'GOCSPX-real', refreshToken: 'rt' }),
    ...over,
  };
}

describe('purgeLegacyGoogleCredentials', () => {
  beforeEach(async () => {
    await dbClear('calendarSources');
  });

  it('strips an old client-secret credential and flags needsReconnect', async () => {
    await dbPut('calendarSources', googleSource());

    await purgeLegacyGoogleCredentials();

    const [src] = await dbGetAll('calendarSources');
    expect(src.tokenJson).toBeUndefined();
    expect(src.needsReconnect).toBe(true);
  });

  it('leaves a broker-model credential alone', async () => {
    await dbPut('calendarSources', googleSource({ tokenJson: BROKER_TOKEN }));

    await purgeLegacyGoogleCredentials();

    const [src] = await dbGetAll('calendarSources');
    expect(src.tokenJson).toBe(BROKER_TOKEN);
    expect(src.needsReconnect).toBeUndefined();
  });

  it('purges an old-model credential saved AFTER an earlier purge ran', async () => {
    await purgeLegacyGoogleCredentials();
    await dbPut('calendarSources', googleSource({ tokenJson: JSON.stringify({ clientSecret: 'GOCSPX-new' }) }));

    await purgeLegacyGoogleCredentials();

    const [src] = await dbGetAll('calendarSources');
    expect(src.tokenJson).toBeUndefined();
  });

  it('treats unparseable token data as legacy', async () => {
    await dbPut('calendarSources', googleSource({ tokenJson: 'not json' }));
    await purgeLegacyGoogleCredentials();
    const [src] = await dbGetAll('calendarSources');
    expect(src.tokenJson).toBeUndefined();
  });

  it('leaves an ical source untouched', async () => {
    await dbPut('calendarSources', {
      id: 'i1', type: 'ical', ownerId: 'p1', label: 'iCal',
      url: 'https://example.com/private.ics',
    });

    await purgeLegacyGoogleCredentials();

    const [src] = await dbGetAll('calendarSources');
    expect(src.url).toBe('https://example.com/private.ics');
    expect(src.needsReconnect).toBeUndefined();
  });
});
