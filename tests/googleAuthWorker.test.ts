/**
 * The Google auth broker Worker.
 *
 * It is the only place KinRook's Google client secret exists, and the only
 * thing that can turn a sealed refresh token back into a real one. What is
 * pinned here: the secret goes to Google and nowhere else, the refresh token
 * never leaves in the clear, a tampered or foreign blob will not open, and
 * nothing sensitive is ever logged.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import worker, { seal, unseal, type Env } from '../workers/google-auth/src/index';

const ORIGIN = 'https://kinrook.example';
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));

const env: Env = {
  ALLOWED_ORIGINS: `${ORIGIN},http://localhost:4173`,
  GOOGLE_WEB_CLIENT_ID: 'web-id.apps.googleusercontent.com',
  GOOGLE_WEB_CLIENT_SECRET: 'GOCSPX-web-secret',
  GOOGLE_DESKTOP_CLIENT_ID: 'desk-id.apps.googleusercontent.com',
  GOOGLE_DESKTOP_CLIENT_SECRET: 'GOCSPX-desk-secret',
  TOKEN_SEAL_KEY: KEY,
};

function post(path: string, body: unknown, origin: string | null = ORIGIN): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (origin) headers.Origin = origin;
  return new Request(`https://auth.example.com${path}`, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
}

function google(body: unknown, status = 200) {
  const f = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', f);
  return f;
}

function formOf(call: unknown[]): URLSearchParams {
  return new URLSearchParams((call[1] as { body: string }).body);
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('exchange', () => {
  it('swaps a web code using the secret, and returns the refresh token only sealed', async () => {
    const f = google({ access_token: 'at-1', refresh_token: 'rt-SECRET', expires_in: 3600 });
    const resp = await worker.fetch(post('/google/exchange', {
      kind: 'web', code: 'c1', codeVerifier: 'v1', redirectUri: 'https://kinrook.example',
    }), env);

    expect(resp.status).toBe(200);
    const text = await resp.text();
    expect(text).not.toContain('rt-SECRET');
    expect(text).not.toContain('GOCSPX');
    const out = JSON.parse(text);
    expect(out.accessToken).toBe('at-1');
    expect(await unseal(env, out.sealedRefresh)).toEqual({ kind: 'web', refreshToken: 'rt-SECRET' });

    const form = formOf(f.mock.calls[0]);
    expect(f.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect(form.get('client_id')).toBe(env.GOOGLE_WEB_CLIENT_ID);
    expect(form.get('client_secret')).toBe('GOCSPX-web-secret');
    expect(form.get('code_verifier')).toBe('v1');
    expect(form.get('redirect_uri')).toBe('https://kinrook.example');
  });

  it('exchanges a native server auth code against the web client with no redirect', async () => {
    const f = google({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    const resp = await worker.fetch(post('/google/exchange', { kind: 'native', code: 'c' }), env);
    expect(resp.status).toBe(200);
    const form = formOf(f.mock.calls[0]);
    expect(form.get('client_id')).toBe(env.GOOGLE_WEB_CLIENT_ID);
    expect(form.get('redirect_uri')).toBe('');
  });

  it('uses the desktop client for a loopback code', async () => {
    const f = google({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    const resp = await worker.fetch(post('/google/exchange', {
      kind: 'desktop', code: 'c', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:53111/oauth2callback',
    }, 'http://localhost:4173'), env);
    expect(resp.status).toBe(200);
    expect(formOf(f.mock.calls[0]).get('client_id')).toBe(env.GOOGLE_DESKTOP_CLIENT_ID);
  });

  it('refuses a desktop code aimed at anything but loopback', async () => {
    const f = google({});
    const resp = await worker.fetch(post('/google/exchange', {
      kind: 'desktop', code: 'c', redirectUri: 'https://evil.example/cb',
    }), env);
    expect(resp.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('enforces the web redirect allowlist when one is set', async () => {
    const f = google({});
    const resp = await worker.fetch(post('/google/exchange', {
      kind: 'web', code: 'c', redirectUri: 'https://other.example',
    }), { ...env, ALLOWED_REDIRECT_URIS: 'https://kinrook.example' });
    expect(resp.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('treats a grant with no refresh token as a failure, not a half-connection', async () => {
    google({ access_token: 'at', expires_in: 3600 });
    const resp = await worker.fetch(post('/google/exchange', {
      kind: 'web', code: 'c', redirectUri: 'https://kinrook.example',
    }), env);
    expect(resp.status).toBe(400);
  });

  it('says plainly when the deployment has no credentials', async () => {
    google({});
    const resp = await worker.fetch(post('/google/exchange', { kind: 'native', code: 'c' }),
      { ...env, GOOGLE_WEB_CLIENT_SECRET: undefined });
    expect(resp.status).toBe(503);
  });

  it('says plainly when the seal key is malformed', async () => {
    google({});
    const resp = await worker.fetch(post('/google/exchange', { kind: 'native', code: 'c' }),
      { ...env, TOKEN_SEAL_KEY: 'short' });
    expect(resp.status).toBe(503);
  });
});

describe('refresh', () => {
  it('opens the seal and refreshes with the matching client', async () => {
    const blob = await seal(env, { kind: 'desktop', refreshToken: 'rt-D' });
    const f = google({ access_token: 'at-2', expires_in: 1800 });
    const resp = await worker.fetch(post('/google/refresh', { sealedRefresh: blob }), env);
    expect(resp.status).toBe(200);
    expect((await resp.json()).accessToken).toBe('at-2');
    const form = formOf(f.mock.calls[0]);
    expect(form.get('refresh_token')).toBe('rt-D');
    expect(form.get('client_id')).toBe(env.GOOGLE_DESKTOP_CLIENT_ID);
  });

  it('refuses a tampered blob without calling Google, and asks for a reconnect', async () => {
    const blob = await seal(env, { kind: 'web', refreshToken: 'rt' });
    // Flip the second-to-last character to a different one. (Choosing the
    // replacement from the LAST character, as this once did, wrote the same
    // character back about 1 run in 64 - an untampered blob, and a flaky test.)
    const at = blob.length - 2;
    const tampered = blob.slice(0, at) + (blob[at] === 'A' ? 'B' : 'A') + blob.slice(at + 1);
    const f = google({});
    const resp = await worker.fetch(post('/google/refresh', { sealedRefresh: tampered }), env);
    expect(resp.status).toBe(400);
    expect((await resp.json()).reconnect).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses a blob sealed under another deployment\'s key', async () => {
    const other = { ...env, TOKEN_SEAL_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))) };
    const blob = await seal(other, { kind: 'web', refreshToken: 'rt' });
    google({});
    const resp = await worker.fetch(post('/google/refresh', { sealedRefresh: blob }), env);
    expect(resp.status).toBe(400);
  });

  it('flags a revoked grant for reconnection', async () => {
    const blob = await seal(env, { kind: 'web', refreshToken: 'rt' });
    google({ error: 'invalid_grant' }, 400);
    const resp = await worker.fetch(post('/google/refresh', { sealedRefresh: blob }), env);
    expect(resp.status).toBe(400);
    expect((await resp.json()).reconnect).toBe(true);
  });
});

describe('revoke', () => {
  it('revokes the real refresh token at Google', async () => {
    const blob = await seal(env, { kind: 'web', refreshToken: 'rt-R' });
    const f = google({});
    const resp = await worker.fetch(post('/google/revoke', { sealedRefresh: blob }), env);
    expect(resp.status).toBe(200);
    expect(f.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/revoke');
    expect(formOf(f.mock.calls[0]).get('token')).toBe('rt-R');
  });
});

describe('what the broker refuses', () => {
  it('refuses a foreign origin', async () => {
    const resp = await worker.fetch(post('/google/refresh', { sealedRefresh: 'x' }, 'https://evil.example'), env);
    expect(resp.status).toBe(403);
  });

  it('refuses GET and unknown paths', async () => {
    const resp = await worker.fetch(new Request('https://auth.example.com/google/exchange'), env);
    expect(resp.status).toBe(404);
  });

  it('refuses a malformed body', async () => {
    const resp = await worker.fetch(post('/google/exchange', { kind: 'web', code: 5 }), env);
    expect(resp.status).toBe(400);
  });
});

describe('logging', () => {
  it('never logs a code, a token, a seal or a secret', async () => {
    const logs: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); });
    }
    google({ access_token: 'at-LOGME', refresh_token: 'rt-LOGME', expires_in: 3600 });
    const ex = await worker.fetch(post('/google/exchange', {
      kind: 'web', code: 'code-LOGME', codeVerifier: 'ver-LOGME', redirectUri: 'https://kinrook.example',
    }), env);
    const { sealedRefresh } = await ex.json();
    google({ error: 'invalid_grant' }, 400);
    await worker.fetch(post('/google/refresh', { sealedRefresh }), env);

    const all = logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    for (const needle of ['LOGME', 'GOCSPX', sealedRefresh.slice(3, 20)]) {
      expect(all).not.toContain(needle);
    }
  });
});
