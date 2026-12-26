/**
 * The app side of Google sign-in.
 *
 * What is pinned: no client secret is ever sent from or stored on the
 * device, every platform's code goes through the broker, only the sealed
 * refresh token is kept, a withdrawn grant turns into "reconnect required"
 * instead of an endless sync error, and a build without Google configured
 * says so rather than offering a button that cannot work.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  connectGoogle, completeGoogleOAuth, fetchGoogleEvents, googleUnavailableReason,
  parseTokenData, GoogleReconnectError,
} from '../src/lib/calendarProviders/google';
import { useCalendarStore } from '../src/store/calendarStore';
import { dbClear, dbPut } from '../src/db/indexedDB';
import type { CalendarSource } from '../src/types';

const BROKER = 'https://auth.kinrook.example';

function configure(over: Record<string, string> = {}) {
  vi.stubEnv('VITE_GOOGLE_AUTH_URL', BROKER);
  vi.stubEnv('VITE_GOOGLE_WEB_CLIENT_ID', 'web-id.apps.googleusercontent.com');
  vi.stubEnv('VITE_GOOGLE_DESKTOP_CLIENT_ID', 'desk-id.apps.googleusercontent.com');
  for (const [k, v] of Object.entries(over)) vi.stubEnv(k, v);
}

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const grant = { accessToken: 'at-1', expiresAt: Date.now() + 3_600_000, sealedRefresh: 'v1.SEALED' };

function source(tokenJson?: string): CalendarSource {
  return { id: 'g1', type: 'google', ownerId: 'p1', label: 'Mom', tokenJson };
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (window as { kinrookGoogle?: unknown }).kinrookGoogle;
});

describe('availability', () => {
  it('is unavailable, with a parent-readable reason, when the build has no broker', () => {
    vi.stubEnv('VITE_GOOGLE_AUTH_URL', '');
    expect(googleUnavailableReason()).toMatch(/not set up/i);
  });

  it('is available on the web once the broker and web client are configured', () => {
    configure();
    expect(googleUnavailableReason()).toBeNull();
  });

  it('on desktop needs the desktop client specifically', () => {
    configure({ VITE_GOOGLE_DESKTOP_CLIENT_ID: '' });
    (window as { kinrookGoogle?: unknown }).kinrookGoogle = { authorize: vi.fn() };
    expect(googleUnavailableReason()).toMatch(/not set up/i);
  });

  it('refuses to start connecting when not set up', async () => {
    vi.stubEnv('VITE_GOOGLE_AUTH_URL', '');
    await expect(connectGoogle({ sourceId: 's', label: 'l', ownerId: 'o' })).rejects.toThrow(/not set up/i);
  });
});

describe('connecting on the desktop', () => {
  it('sends the loopback code to the broker and keeps only the sealed token', async () => {
    configure();
    const authorize = vi.fn().mockResolvedValue({
      code: 'code-1', codeVerifier: 'ver-1', redirectUri: 'http://127.0.0.1:5555/oauth2callback',
    });
    (window as { kinrookGoogle?: unknown }).kinrookGoogle = { authorize };
    const fetchMock = vi.fn().mockResolvedValue(respond(grant));
    vi.stubGlobal('fetch', fetchMock);

    const tokenJson = await connectGoogle({ sourceId: 's', label: 'l', ownerId: 'o' });

    expect(authorize).toHaveBeenCalledWith(
      'desk-id.apps.googleusercontent.com',
      'https://www.googleapis.com/auth/calendar.readonly',
    );
    expect(fetchMock.mock.calls[0][0]).toBe(`${BROKER}/google/exchange`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      kind: 'desktop', code: 'code-1', codeVerifier: 'ver-1',
      redirectUri: 'http://127.0.0.1:5555/oauth2callback',
    });
    const td = JSON.parse(tokenJson!);
    expect(td).toMatchObject({ v: 2, sealedRefresh: 'v1.SEALED', accessToken: 'at-1' });
    expect(tokenJson).not.toMatch(/secret|refreshToken/i);
  });
});

describe('connecting on the web', () => {
  it('completes a callback through the broker with the stored verifier', async () => {
    configure();
    sessionStorage.setItem('kinrook:gcal_state', 'g1:abc');
    sessionStorage.setItem('kinrook:gcal_verifier', 'ver-W');
    sessionStorage.setItem('kinrook:gcal_pending', JSON.stringify({ sourceId: 'g1', label: 'Mom', ownerId: 'p1' }));
    const fetchMock = vi.fn().mockResolvedValue(respond(grant));
    vi.stubGlobal('fetch', fetchMock);

    const result = await completeGoogleOAuth('code-W', 'g1:abc');

    expect(result?.pending.sourceId).toBe('g1');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({ kind: 'web', code: 'code-W', codeVerifier: 'ver-W' });
    expect(sent).not.toHaveProperty('clientSecret');
    expect(parseTokenData(source(result!.tokenJson))?.sealedRefresh).toBe('v1.SEALED');
    // Single-use: the stored request is gone.
    expect(sessionStorage.getItem('kinrook:gcal_verifier')).toBeNull();
  });

  it('ignores a callback whose state does not match this tab\'s request', async () => {
    configure();
    sessionStorage.setItem('kinrook:gcal_state', 'g1:abc');
    sessionStorage.setItem('kinrook:gcal_verifier', 'v');
    sessionStorage.setItem('kinrook:gcal_pending', '{}');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await completeGoogleOAuth('code', 'g1:forged')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('using a connection', () => {
  const expired = JSON.stringify({ v: 2, sealedRefresh: 'v1.SEALED', accessToken: 'old', expiresAt: 1 });

  it('refreshes an expired token through the broker, then reads every page of events', async () => {
    configure();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond({ accessToken: 'at-new', expiresAt: Date.now() + 3_600_000 }))
      .mockResolvedValueOnce(respond({
        items: [{ id: 'a', summary: 'A', start: { dateTime: '2026-10-01T10:00:00Z' }, end: { dateTime: '2026-10-01T11:00:00Z' } }],
        nextPageToken: 'p2',
      }))
      .mockResolvedValueOnce(respond({
        items: [
          { id: 'b', summary: 'B', start: { dateTime: '2026-10-02T10:00:00Z' }, end: { dateTime: '2026-10-02T11:00:00Z' } },
          { id: 'c', status: 'cancelled', start: { dateTime: '2026-10-03T10:00:00Z' }, end: { dateTime: '2026-10-03T11:00:00Z' } },
        ],
      }));
    vi.stubGlobal('fetch', fetchMock);

    const { events, updatedTokenJson } = await fetchGoogleEvents(source(expired), ['p1'], new Date(), new Date());

    expect(fetchMock.mock.calls[0][0]).toBe(`${BROKER}/google/refresh`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ sealedRefresh: 'v1.SEALED' });
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer at-new');
    expect(String(fetchMock.mock.calls[2][0])).toContain('pageToken=p2');
    expect(events.map((e) => e.title)).toEqual(['A', 'B']);
    expect(JSON.parse(updatedTokenJson!)).toMatchObject({ v: 2, sealedRefresh: 'v1.SEALED', accessToken: 'at-new' });
  });

  it('treats an old client-secret credential as needing a reconnect, without calling anything', async () => {
    configure();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const legacy = JSON.stringify({ clientId: 'x', clientSecret: 'GOCSPX', accessToken: 'at', expiresAt: Date.now() + 1e6 });

    await expect(fetchGoogleEvents(source(legacy), ['p1'], new Date(), new Date()))
      .rejects.toBeInstanceOf(GoogleReconnectError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('marks the source "reconnect required" when Google has withdrawn access', async () => {
    configure();
    await dbClear('calendarSources');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      respond({ error: 'Google access was withdrawn.', reconnect: true }, 400),
    ));
    const src = source(expired);
    // On disk as well as in memory: a sync records its outcome against the
    // stored row, and a source missing from disk is one that was deleted.
    await dbPut('calendarSources', src);
    useCalendarStore.setState({ sources: [src], events: [] });

    await expect(useCalendarStore.getState().syncSource(src)).rejects.toThrow(/withdrawn/);

    const after = useCalendarStore.getState().sources[0];
    expect(after.needsReconnect).toBe(true);
    expect(after.lastSyncError).toMatch(/withdrawn/);
  });

  it('skips a source that is waiting on a reconnect when syncing everything', async () => {
    configure();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    useCalendarStore.setState({ sources: [{ ...source(expired), needsReconnect: true }], events: [] });

    await useCalendarStore.getState().syncAll();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
