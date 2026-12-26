/**
 * Google Calendar provider.
 *
 * HOW CONNECTING WORKS
 *
 * No Google client secret lives in this app, on any platform. Every platform
 * gets a one-time authorization code its own way, and hands it to KinRook's
 * Google auth broker (workers/google-auth), which alone holds the secret:
 *
 *   - desktop (Electron): the main process opens the system browser and
 *     catches the answer on a loopback port - Google's "Desktop app" pattern.
 *     See `kinrook:google-desktop-auth` in electron/main.cjs.
 *   - native (Android/iOS): Google's native sign-in, via
 *     @capgo/capacitor-social-login in offline mode, returns a server auth
 *     code meant for exactly this exchange.
 *   - web: a normal redirect to Google with PKCE; App.tsx completes it when
 *     the page comes back with ?code=.
 *
 * The broker answers with a short-lived access token and the refresh token
 * SEALED under a key only it holds. The device stores the sealed blob, so a
 * copied database or a leaked backup cannot be used to read the family's
 * calendar. Refreshing goes back through the broker.
 *
 * Why not skip the server: Google gives a browser-only app hour-long access
 * tokens and no refresh token, so a kiosk would drop off Google every hour,
 * and every other platform's code exchange needs the secret too.
 *
 * The broker URL and the public client IDs are build-time settings (see
 * .env.example). A build without them does not offer Google at all rather
 * than offering something that cannot work.
 */
import { Capacitor } from '@capacitor/core';
import type { CalendarSource, Event } from '../../types';

// ── Constants ─────────────────────────────────────────────────────────────────

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const API_BASE = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

const SK_VERIFIER = 'kinrook:gcal_verifier';
const SK_STATE    = 'kinrook:gcal_state';
const SK_PENDING  = 'kinrook:gcal_pending';

/** A year of a busy family calendar is a few pages; this only bounds a runaway. */
const MAX_EVENT_PAGES = 20;

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * What a Google source keeps in `tokenJson`.
 *
 * `v: 2` marks the broker model. Anything else - in particular the old
 * `{ clientId, clientSecret, refreshToken }` shape - is not a usable
 * connection and is purged at boot (see purgeLegacyGoogleCredentials).
 */
export interface GoogleTokenData {
  v: 2;
  /** Refresh token sealed by the broker; opaque here. */
  sealedRefresh: string;
  accessToken?: string;
  /** Unix ms. */
  expiresAt?: number;
}

export interface GooglePendingSource {
  sourceId: string;
  label: string;
  ownerId: string;
}

export type GooglePlatform = 'desktop' | 'native' | 'web';

/** An error that means the family has to connect Google again. */
export class GoogleReconnectError extends Error {
  readonly reconnect = true;
}

declare global {
  interface Window {
    /** Injected by electron/preload.cjs - absent everywhere else. */
    kinrookGoogle?: {
      authorize: (clientId: string, scope: string) => Promise<{
        code: string; codeVerifier: string; redirectUri: string;
      }>;
    };
  }
}

// ── Configuration ─────────────────────────────────────────────────────────────

interface GoogleConfig {
  brokerUrl?: string;
  webClientId?: string;
  desktopClientId?: string;
  iosClientId?: string;
  redirectUri?: string;
}

function env(name: string): string | undefined {
  const v = (import.meta.env as Record<string, unknown>)[name];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Read through a function, not module constants, so tests can stub the env. */
function config(): GoogleConfig {
  return {
    brokerUrl:       env('VITE_GOOGLE_AUTH_URL')?.replace(/\/$/, ''),
    webClientId:     env('VITE_GOOGLE_WEB_CLIENT_ID'),
    desktopClientId: env('VITE_GOOGLE_DESKTOP_CLIENT_ID'),
    iosClientId:     env('VITE_GOOGLE_IOS_CLIENT_ID'),
    redirectUri:     env('VITE_GOOGLE_REDIRECT_URI'),
  };
}

export function currentGooglePlatform(): GooglePlatform {
  if (typeof window !== 'undefined' && window.kinrookGoogle) return 'desktop';
  if (Capacitor.isNativePlatform()) return 'native';
  return 'web';
}

/**
 * Why Google cannot be connected in this build, or null when it can.
 *
 * Worded for a parent; the setup detail lives in KINROOK_GOOGLE_CLOUD_SETUP.md.
 */
export function googleUnavailableReason(): string | null {
  const c = config();
  const notSetUp = 'Google Calendar is not set up in this copy of KinRook yet.';
  if (!c.brokerUrl) return notSetUp;
  switch (currentGooglePlatform()) {
    case 'desktop': return c.desktopClientId ? null : notSetUp;
    case 'native':
      if (!c.webClientId) return notSetUp;
      if (Capacitor.getPlatform() === 'ios' && !c.iosClientId) return notSetUp;
      return null;
    case 'web': return c.webClientId ? null : notSetUp;
  }
}

function webRedirectUri(): string {
  return config().redirectUri ?? window.location.origin;
}

// ── Token data ────────────────────────────────────────────────────────────────

export function parseTokenData(source: CalendarSource): GoogleTokenData | null {
  if (!source.tokenJson) return null;
  try {
    const td = JSON.parse(source.tokenJson) as Partial<GoogleTokenData>;
    return td.v === 2 && typeof td.sealedRefresh === 'string' ? td as GoogleTokenData : null;
  } catch {
    return null;
  }
}

/** True when a stored tokenJson is a live broker-model connection. */
export function isGoogleConnected(source: CalendarSource): boolean {
  return source.type === 'google' && parseTokenData(source) !== null;
}

// ── Broker ────────────────────────────────────────────────────────────────────

interface Grant { accessToken: string; expiresAt: number; sealedRefresh?: string }

async function broker(path: string, body: Record<string, unknown>): Promise<Grant> {
  const base = config().brokerUrl;
  if (!base) throw new Error('Google Calendar is not set up in this copy of KinRook yet.');
  let resp: Response;
  try {
    resp = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new Error('Could not reach the KinRook sign-in service. Check the internet connection and try again.');
  }
  const data = await resp.json().catch(() => ({})) as Partial<Grant> & { error?: string; reconnect?: boolean };
  if (!resp.ok) {
    const msg = data.error ?? `Google sign-in failed (${resp.status}).`;
    throw data.reconnect ? new GoogleReconnectError(msg) : new Error(msg);
  }
  if (!data.accessToken) throw new Error('Google sign-in returned no access.');
  return data as Grant;
}

function tokenJsonFrom(grant: Grant): string {
  const td: GoogleTokenData = {
    v: 2,
    sealedRefresh: grant.sealedRefresh!,
    accessToken: grant.accessToken,
    expiresAt: grant.expiresAt,
  };
  return JSON.stringify(td);
}

// ── PKCE (web) ────────────────────────────────────────────────────────────────

function randomVerifier(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const buf = new Uint8Array(64);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

async function sha256Base64url(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(digest)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── Connecting ────────────────────────────────────────────────────────────────

/**
 * Connect Google for a source.
 *
 * Resolves with the new tokenJson on desktop and native. On the web the page
 * navigates away to Google and this never meaningfully resolves - App.tsx
 * finishes the job via completeGoogleOAuth when the page comes back.
 */
export async function connectGoogle(pending: GooglePendingSource): Promise<string | null> {
  const reason = googleUnavailableReason();
  if (reason) throw new Error(reason);
  const c = config();

  switch (currentGooglePlatform()) {
    case 'desktop': {
      const { code, codeVerifier, redirectUri } =
        await window.kinrookGoogle!.authorize(c.desktopClientId!, GOOGLE_SCOPE);
      return tokenJsonFrom(await broker('/google/exchange', {
        kind: 'desktop', code, codeVerifier, redirectUri,
      }));
    }

    case 'native': {
      // Loaded on demand so the web bundle never pulls in native sign-in.
      const { SocialLogin } = await import('@capgo/capacitor-social-login');
      await SocialLogin.initialize({
        google: {
          webClientId: c.webClientId,
          iOSClientId: c.iosClientId,
          iOSServerClientId: c.webClientId,
          mode: 'offline',
        },
      });
      const res = await SocialLogin.login({
        provider: 'google',
        // forceRefreshToken asks Google for a fresh consent grant, which is
        // what makes it issue a refresh token for the broker to keep.
        options: { scopes: [GOOGLE_SCOPE], forceRefreshToken: true },
      });
      const serverAuthCode = (res.result as { serverAuthCode?: string }).serverAuthCode;
      if (!serverAuthCode) throw new Error('Google did not return a sign-in code. Please try again.');
      return tokenJsonFrom(await broker('/google/exchange', { kind: 'native', code: serverAuthCode }));
    }

    case 'web': {
      const verifier  = randomVerifier();
      const challenge = await sha256Base64url(verifier);
      const state     = `${pending.sourceId}:${crypto.randomUUID()}`;

      sessionStorage.setItem(SK_VERIFIER, verifier);
      sessionStorage.setItem(SK_STATE,    state);
      sessionStorage.setItem(SK_PENDING,  JSON.stringify(pending));

      const params = new URLSearchParams({
        response_type:         'code',
        client_id:             c.webClientId!,
        redirect_uri:          webRedirectUri(),
        scope:                 GOOGLE_SCOPE,
        code_challenge:        challenge,
        code_challenge_method: 'S256',
        state,
        // offline + consent is what makes Google issue a refresh token.
        access_type:           'offline',
        prompt:                'consent',
      });
      window.location.href = `${AUTH_URL}?${params}`;
      return null;
    }
  }
}

export interface OAuthCallbackResult {
  pending: GooglePendingSource;
  tokenJson: string;
}

/**
 * Web only: called by App.tsx when the page returns from Google with ?code=.
 * Returns null when the state does not match this tab's request (CSRF guard,
 * or a stale callback URL).
 */
export async function completeGoogleOAuth(code: string, state: string): Promise<OAuthCallbackResult | null> {
  const savedState = sessionStorage.getItem(SK_STATE);
  const verifier   = sessionStorage.getItem(SK_VERIFIER);
  const rawPending = sessionStorage.getItem(SK_PENDING);

  if (!savedState || !verifier || !rawPending) return null;
  if (savedState !== state) return null;

  // Cleared before the exchange: a code is single-use, so a retry of this
  // same callback could never succeed anyway.
  sessionStorage.removeItem(SK_VERIFIER);
  sessionStorage.removeItem(SK_STATE);
  sessionStorage.removeItem(SK_PENDING);

  const pending = JSON.parse(rawPending) as GooglePendingSource;
  const grant = await broker('/google/exchange', {
    kind: 'web', code, codeVerifier: verifier, redirectUri: webRedirectUri(),
  });
  return { pending, tokenJson: tokenJsonFrom(grant) };
}

/** Best-effort revoke at Google, for when a family removes the calendar. */
export async function disconnectGoogle(source: CalendarSource): Promise<void> {
  const td = parseTokenData(source);
  if (!td) return;
  try { await broker('/google/revoke', { sealedRefresh: td.sealedRefresh }); } catch { /* best effort */ }
}

// ── Access tokens ─────────────────────────────────────────────────────────────

async function getValidToken(
  source: CalendarSource
): Promise<{ accessToken: string; updatedTokenJson?: string }> {
  const td = parseTokenData(source);
  if (!td) throw new GoogleReconnectError('Google Calendar needs to be connected again.');

  // Refresh if missing or expiring within 60 s.
  if (!td.accessToken || !td.expiresAt || Date.now() > td.expiresAt - 60_000) {
    const grant = await broker('/google/refresh', { sealedRefresh: td.sealedRefresh });
    const updated: GoogleTokenData = { ...td, accessToken: grant.accessToken, expiresAt: grant.expiresAt };
    return { accessToken: grant.accessToken, updatedTokenJson: JSON.stringify(updated) };
  }
  return { accessToken: td.accessToken };
}

// ── Event fetching ────────────────────────────────────────────────────────────

export interface FetchGoogleResult {
  events: Event[];
  /** Present only if the access token was refreshed */
  updatedTokenJson?: string;
}

export async function fetchGoogleEvents(
  source: CalendarSource,
  memberIds: string[],
  from: Date,
  to: Date
): Promise<FetchGoogleResult> {
  const { accessToken, updatedTokenJson } = await getValidToken(source);

  const items: Record<string, unknown>[] = [];
  let pageToken: string | undefined;
  // Google pages its results; the old code read only the first page, so a
  // busy calendar silently lost everything past event 500.
  for (let page = 0; page < MAX_EVENT_PAGES; page++) {
    const params = new URLSearchParams({
      timeMin:      from.toISOString(),
      timeMax:      to.toISOString(),
      singleEvents: 'true',
      orderBy:      'startTime',
      maxResults:   '250',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const resp = await fetch(`${API_BASE}/calendars/primary/events?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (resp.status === 401) {
      throw new GoogleReconnectError('Google Calendar needs to be connected again.');
    }
    if (!resp.ok) throw new Error(`Google Calendar API error: ${resp.status}`);

    const data = await resp.json() as { items?: Record<string, unknown>[]; nextPageToken?: string };
    items.push(...(data.items ?? []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  const events: Event[] = items
    .filter((item) => item['status'] !== 'cancelled')
    .map((item) => {
      const start   = item['start'] as { date?: string; dateTime?: string };
      const end     = item['end']   as { date?: string; dateTime?: string };
      const allDay  = !!start?.date;
      // All-day dates are LOCAL midnight, never UTC: a 'Z' here put the event
      // on the previous evening everywhere west of UTC, so it showed on two
      // days. Google's end date is exclusive, which is what the range check in
      // calendarStore.getEventsInRange already expects.
      const startIso = allDay ? `${start.date}T00:00:00` : (start?.dateTime ?? '');
      const endIso   = allDay ? `${end?.date}T00:00:00` : (end?.dateTime ?? startIso);

      return {
        id:         `gcal-${source.id}-${item['id'] as string}`,
        sourceId:   source.id,
        externalId: item['id'] as string,
        title:      (item['summary'] as string | undefined) ?? '(No title)',
        start:      startIso,
        end:        endIso,
        allDay,
        memberIds,
        notes:      (item['description'] as string | undefined) ?? undefined,
        updatedAt:  new Date().toISOString(),
      };
    });

  return { events, updatedTokenJson };
}
