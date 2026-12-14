/**
 * KinRook Google auth broker - a Cloudflare Worker that holds KinRook's
 * Google OAuth client secrets so no device ever has to.
 *
 * WHY THIS EXISTS
 *
 * Connecting Google Calendar used to mean every parent created their own
 * Google Cloud project and pasted its client ID and client SECRET into the
 * app, which stored the secret on the device and sent it from browser JS on
 * every token refresh. That is unusable for a normal family and breaks the
 * rule that a client secret never lives in client code.
 *
 * Google's rules leave exactly one way around it for the web build: a browser
 * on its own can only get hour-long access tokens with no refresh token, so a
 * kiosk would drop off Google every hour. Getting a refresh token needs the
 * authorization code exchanged with the client secret, and that has to happen
 * on a server. Android and iOS have the same shape - the native sign-in hands
 * back a one-time "server auth code" meant for exactly this exchange. The
 * desktop app uses Google's "Desktop app" client type, whose secret Google
 * documents as optional and non-confidential, but it is held here anyway so
 * the desktop build carries no secret either.
 *
 * So every platform gets a code its own way, and this Worker is the only
 * place a code is ever turned into tokens.
 *
 * THE REFRESH TOKEN NEVER REACHES A DEVICE IN THE CLEAR
 *
 * It is sealed with AES-GCM under TOKEN_SEAL_KEY, a key only this Worker
 * holds, and the device stores the sealed blob. A copied database, a leaked
 * backup or a malicious extension gets ciphertext it cannot use without this
 * Worker - which also means disconnecting a family is one revoke call here.
 * The Worker stores nothing itself: no KV, no D1, nothing that outlives a
 * request. Each request carries the sealed token it needs.
 *
 * WHAT THIS MUST NEVER DO
 *
 *   - Never log a code, a verifier, a token (sealed or not) or a Google
 *     response body. `log` below takes an outcome code and nothing else.
 *   - Never write any of them to KV, R2, D1, Durable Objects, the Cache API
 *     or Analytics Engine.
 *   - Keep [observability] disabled in wrangler.toml and Logpush off.
 */

export interface Env {
  /** Comma-separated origins allowed to call this broker. */
  ALLOWED_ORIGINS?: string;
  /**
   * Comma-separated redirect URIs the web build may use. Empty allows any
   * https URI - Google itself still refuses one that is not registered on
   * the client, so this is defence in depth, not the only check.
   */
  ALLOWED_REDIRECT_URIS?: string;
  GOOGLE_WEB_CLIENT_ID?: string;
  /** Secret. Set with `wrangler secret put GOOGLE_WEB_CLIENT_SECRET`. */
  GOOGLE_WEB_CLIENT_SECRET?: string;
  GOOGLE_DESKTOP_CLIENT_ID?: string;
  /** Secret. Optional per Google, but kept off the device all the same. */
  GOOGLE_DESKTOP_CLIENT_SECRET?: string;
  /** Secret. 32 random bytes, base64. See README.md for how to make one. */
  TOKEN_SEAL_KEY?: string;
  /** Optional Cloudflare rate-limiting binding; absent on some plans. */
  RATE_LIMITER?: { limit: (opts: { key: string }) => Promise<{ success: boolean }> };
  /** Salt for the rate-limit key, so a raw IP is never used or stored. */
  RATE_LIMIT_SALT?: string;
}

/**
 * Which Google client a code belongs to.
 *
 * - web:     the browser build's redirect flow.
 * - native:  Android/iOS "server auth code", issued to the WEB client (that
 *            is how Google's native sign-in works) with no redirect URI.
 * - desktop: the Electron app's loopback flow, Desktop-app client type.
 */
export type ClientKind = 'web' | 'native' | 'desktop';

const TOKEN_URL  = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const MAX_REQUEST_BYTES = 8 * 1024;
const GOOGLE_TIMEOUT_MS = 15_000;
/** Bound into every sealed blob, so a blob from another purpose will not open. */
const SEAL_AAD = new TextEncoder().encode('kinrook-google-refresh-v1');

type Outcome =
  | 'exchange_ok' | 'refresh_ok' | 'revoke_ok'
  | 'bad_method' | 'bad_request' | 'bad_origin' | 'bad_redirect'
  | 'not_configured' | 'rate_limited' | 'bad_seal'
  | 'google_rejected' | 'google_unreachable' | 'google_unavailable';

/** The only logging in this Worker - an outcome code, never a value. */
function log(outcome: Outcome): void {
  console.log(`google-auth ${outcome}`);
}

function splitList(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * CORS for an allowed origin. Not a security control on its own - Origin is
 * trivially forged outside a browser - but it stops another site's page from
 * driving this broker with a visitor's browser.
 */
function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = splitList(env.ALLOWED_ORIGINS).map((o) => o.toLowerCase());
  if (!origin || (allowed.length > 0 && !allowed.includes(origin.toLowerCase()))) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, extra: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
}

// ── Sealing ───────────────────────────────────────────────────────────────────

function b64encode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const std = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True when TOKEN_SEAL_KEY is present and the right size. */
function sealReady(env: Env): boolean {
  try { return b64decode(env.TOKEN_SEAL_KEY ?? '').length === 32; } catch { return false; }
}

async function sealKey(env: Env): Promise<CryptoKey> {
  const raw = b64decode(env.TOKEN_SEAL_KEY ?? '');
  if (raw.length !== 32) throw new Error('TOKEN_SEAL_KEY must be 32 bytes, base64.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** What a sealed blob carries: the refresh token and which client owns it. */
interface Sealed { kind: ClientKind; refreshToken: string }

export async function seal(env: Env, value: Sealed): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: SEAL_AAD }, await sealKey(env), data,
  ));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return `v1.${b64encode(out)}`;
}

export async function unseal(env: Env, blob: string): Promise<Sealed> {
  if (!blob.startsWith('v1.')) throw new Error('bad seal');
  const bytes = b64decode(blob.slice(3));
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: SEAL_AAD },
    await sealKey(env), bytes.slice(12),
  );
  const parsed = JSON.parse(new TextDecoder().decode(pt)) as Sealed;
  if (!parsed.refreshToken || !['web', 'native', 'desktop'].includes(parsed.kind)) {
    throw new Error('bad seal');
  }
  return parsed;
}

// ── Google ────────────────────────────────────────────────────────────────────

/** Client credentials for a kind, or null when this deployment lacks them. */
function clientFor(kind: ClientKind, env: Env): { id: string; secret?: string } | null {
  if (kind === 'desktop') {
    if (!env.GOOGLE_DESKTOP_CLIENT_ID) return null;
    return { id: env.GOOGLE_DESKTOP_CLIENT_ID, secret: env.GOOGLE_DESKTOP_CLIENT_SECRET || undefined };
  }
  // Native server auth codes are issued to the WEB client - see ClientKind.
  if (!env.GOOGLE_WEB_CLIENT_ID || !env.GOOGLE_WEB_CLIENT_SECRET) return null;
  return { id: env.GOOGLE_WEB_CLIENT_ID, secret: env.GOOGLE_WEB_CLIENT_SECRET };
}

async function callGoogle(url: string, params: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
}

/**
 * Validate a redirect URI for its kind. Google enforces the registered list
 * too; this refuses the obviously wrong ones before asking.
 */
function redirectAllowed(kind: ClientKind, uri: string | undefined, env: Env): boolean {
  if (kind === 'native') return uri === undefined || uri === '';
  if (typeof uri !== 'string') return false;
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (kind === 'desktop') {
    // Google's installed-app pattern: loopback IP on any port.
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  }
  const allowed = splitList(env.ALLOWED_REDIRECT_URIS);
  if (allowed.length > 0) return allowed.includes(uri);
  return u.protocol === 'https:';
}

// ── Handlers ──────────────────────────────────────────────────────────────────

class BadRequest extends Error {}

function str(v: unknown, max = 4096): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > max) throw new BadRequest();
  return v;
}

async function handleExchange(body: Record<string, unknown>, env: Env, cors: Record<string, string>): Promise<Response> {
  const kind = str(body.kind) as ClientKind | undefined;
  const code = str(body.code);
  const codeVerifier = str(body.codeVerifier);
  const redirectUri = str(body.redirectUri);
  if (!kind || !['web', 'native', 'desktop'].includes(kind) || !code) throw new BadRequest();

  const client = clientFor(kind, env);
  if (!client || !sealReady(env)) {
    log('not_configured');
    return json({ error: 'Google sign-in is not set up on this server.' }, 503, cors);
  }
  if (!redirectAllowed(kind, redirectUri, env)) {
    log('bad_redirect');
    return json({ error: 'That sign-in return address is not allowed.' }, 400, cors);
  }

  const params: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    client_id: client.id,
    redirect_uri: redirectUri ?? '',
  };
  if (client.secret) params.client_secret = client.secret;
  if (codeVerifier) params.code_verifier = codeVerifier;

  let resp: Response;
  try {
    resp = await callGoogle(TOKEN_URL, params);
  } catch {
    log('google_unreachable');
    return json({ error: 'Could not reach Google. Try again shortly.' }, 502, cors);
  }
  if (!resp.ok) {
    log('google_rejected');
    return json({ error: 'Google did not accept that sign-in. Please try connecting again.' }, 400, cors);
  }
  const data = await resp.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!data.access_token || !data.refresh_token) {
    // No refresh token means the kiosk would drop off in an hour. Google only
    // omits it when consent was skipped - the client always asks for
    // prompt=consent, so treat this as a failed connection, not a partial one.
    log('google_rejected');
    return json({ error: 'Google did not grant ongoing access. Please try connecting again.' }, 400, cors);
  }
  log('exchange_ok');
  return json({
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    sealedRefresh: await seal(env, { kind, refreshToken: data.refresh_token }),
  }, 200, cors);
}

async function openSealed(
  body: Record<string, unknown>, env: Env, cors: Record<string, string>,
): Promise<{ sealed: Sealed; client: { id: string; secret?: string } } | Response> {
  const blob = str(body.sealedRefresh);
  if (!blob) throw new BadRequest();
  if (!sealReady(env)) {
    log('not_configured');
    return json({ error: 'Google sign-in is not set up on this server.' }, 503, cors);
  }
  let sealed: Sealed;
  try {
    sealed = await unseal(env, blob);
  } catch {
    log('bad_seal');
    return json({ error: 'This Google connection is no longer valid. Please reconnect.', reconnect: true }, 400, cors);
  }
  const client = clientFor(sealed.kind, env);
  if (!client) {
    log('not_configured');
    return json({ error: 'Google sign-in is not set up on this server.' }, 503, cors);
  }
  return { sealed, client };
}

async function handleRefresh(body: Record<string, unknown>, env: Env, cors: Record<string, string>): Promise<Response> {
  const opened = await openSealed(body, env, cors);
  if (opened instanceof Response) return opened;
  const { sealed, client } = opened;

  const params: Record<string, string> = {
    grant_type: 'refresh_token',
    refresh_token: sealed.refreshToken,
    client_id: client.id,
  };
  if (client.secret) params.client_secret = client.secret;

  let resp: Response;
  try {
    resp = await callGoogle(TOKEN_URL, params);
  } catch {
    log('google_unreachable');
    return json({ error: 'Could not reach Google. Try again shortly.' }, 502, cors);
  }
  if (!resp.ok) {
    if (resp.status === 400 || resp.status === 401) {
      log('google_rejected');
      // invalid_grant = revoked, expired or password changed. The family has to
      // connect again; say so, so the app can flag the source.
      return json({ error: 'Google access was withdrawn. Please reconnect Google Calendar.', reconnect: true }, 400, cors);
    }
    // 5xx and 429 are Google having a bad minute, not a withdrawn grant. A
    // `reconnect` here parks the source until a parent signs in again, so
    // answer "try later" and let the next sync succeed on its own.
    log('google_unavailable');
    return json({ error: 'Google Calendar is not responding right now. KinRook will try again at the next sync.' }, 502, cors);
  }
  let data: { access_token?: string; expires_in?: number };
  try {
    data = await resp.json() as { access_token?: string; expires_in?: number };
  } catch {
    log('google_unavailable');
    return json({ error: 'Google Calendar sent an unreadable answer. KinRook will try again at the next sync.' }, 502, cors);
  }
  if (!data.access_token) {
    log('google_rejected');
    return json({ error: 'Google access was withdrawn. Please reconnect Google Calendar.', reconnect: true }, 400, cors);
  }
  log('refresh_ok');
  return json({ accessToken: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 }, 200, cors);
}

async function handleRevoke(body: Record<string, unknown>, env: Env, cors: Record<string, string>): Promise<Response> {
  const opened = await openSealed(body, env, cors);
  if (opened instanceof Response) return opened;
  try {
    await callGoogle(REVOKE_URL, { token: opened.sealed.refreshToken });
  } catch {
    // Best effort: the device forgets the token either way.
  }
  log('revoke_ok');
  return json({ ok: true }, 200, cors);
}

async function rateLimitKey(request: Request, env: Env): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const data = new TextEncoder().encode(`${env.RATE_LIMIT_SALT ?? 'kinrook'}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const ROUTES: Record<string, typeof handleExchange> = {
  '/google/exchange': handleExchange,
  '/google/refresh':  handleRefresh,
  '/google/revoke':   handleRevoke,
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (origin && Object.keys(cors).length === 0) {
      log('bad_origin');
      return json({ error: 'Origin not allowed.' }, 403, {});
    }

    const route = ROUTES[new URL(request.url).pathname];
    if (request.method !== 'POST' || !route) {
      log('bad_method');
      return json({ error: 'Not found.' }, 404, cors);
    }
    if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
      log('bad_request');
      return json({ error: 'Expected application/json.' }, 415, cors);
    }

    if (env.RATE_LIMITER) {
      const { success } = await env.RATE_LIMITER.limit({ key: await rateLimitKey(request, env) });
      if (!success) {
        log('rate_limited');
        return json({ error: 'Too many requests. Try again shortly.' }, 429, cors);
      }
    }

    try {
      const raw = await request.text();
      if (raw.length > MAX_REQUEST_BYTES) throw new BadRequest();
      const body = JSON.parse(raw) as unknown;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequest();
      return await route(body as Record<string, unknown>, env, cors);
    } catch (err) {
      if (err instanceof BadRequest || err instanceof SyntaxError) {
        log('bad_request');
        return json({ error: 'Malformed request.' }, 400, cors);
      }
      throw err;
    }
  },
};
