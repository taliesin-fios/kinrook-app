/**
 * The relay Worker's logic.
 *
 * Vitest runs jsdom, not workerd, so this exercises the handler's decisions -
 * what it refuses, what it follows, what it says - rather than the runtime.
 * That is the part worth pinning: the Worker runs on the family's own
 * Cloudflare account and will fetch whatever it is told to, so the SSRF guard
 * and the redirect re-validation are the only things between it and being an
 * open proxy.
 *
 * The last describe block is the one that matters most, and it is the reason
 * `log()` in the Worker takes an outcome code and nothing else: a feed URL is
 * a bearer credential, and "never log the URL" is exactly the kind of rule
 * that gets broken by a debug line added during an incident. Here it is
 * enforced rather than documented.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import worker, { type Env } from '../workers/ical-relay/src/index';

const ORIGIN = 'https://kinrook.example';
const FEED = 'https://p47-caldav.icloud.com/published/2/SECRET-ADDRESS';
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR';

const env: Env = { ALLOWED_ORIGINS: ORIGIN };

/** A Response whose body streams `text`, as the Worker's reader expects. */
function bodyOf(text: string, init: ResponseInit = {}): Response {
  return new Response(new TextEncoder().encode(text), { status: 200, ...init });
}

function post(url: string, opts: { origin?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.origin !== null) headers.Origin = opts.origin ?? ORIGIN;
  return new Request('https://relay.example.com/ical', {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
  });
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('relay refuses what it should', () => {
  it('rejects a private target', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const resp = await worker.fetch(post('http://127.0.0.1/feed.ics'), env);
    expect(resp.status).toBe(400);
    expect(await resp.json()).toMatchObject({ error: expect.stringMatching(/private network/i) });
  });

  it('rejects the cloud metadata endpoint, the SSRF target that actually matters to a server', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const resp = await worker.fetch(post('http://169.254.169.254/latest/meta-data'), env);
    expect(resp.status).toBe(400);
  });

  it('never makes the upstream request when the target is refused', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    await worker.fetch(post('http://192.168.1.5/f.ics'), env);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('rejects a non-POST', async () => {
    const resp = await worker.fetch(
      new Request('https://relay.example.com/ical', { method: 'GET', headers: { Origin: ORIGIN } }),
      env
    );
    expect(resp.status).toBe(405);
  });

  it('rejects an origin that is not allowed', async () => {
    const resp = await worker.fetch(post(FEED, { origin: 'https://evil.example' }), env);
    expect(resp.status).toBe(403);
  });

  it('rejects a body that is not {url}', async () => {
    const resp = await worker.fetch(new Request('https://relay.example.com/ical', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ notUrl: 1 }),
    }), env);
    expect(resp.status).toBe(400);
  });

  it('honours ALLOWED_FEED_HOSTS on a label boundary, so icloud.com.evil.example is not icloud.com', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const narrowed: Env = { ...env, ALLOWED_FEED_HOSTS: 'icloud.com' };

    const spoof = await worker.fetch(post('https://icloud.com.evil.example/f.ics'), narrowed);
    expect(spoof.status).toBe(403);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)));
    const real = await worker.fetch(post(FEED), narrowed);
    expect(real.status).toBe(200);
  });
});

describe('redirects are re-validated on every hop', () => {
  it('refuses a public host that redirects toward loopback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/f.ics' } })
    ));

    const resp = await worker.fetch(post('https://example.com/f.ics'), env);
    expect(resp.status).toBe(400);
    expect(await resp.json()).toMatchObject({ error: expect.stringMatching(/private network/i) });
  });

  it('gives up rather than following a redirect loop forever', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'https://example.com/again.ics' } })
    ));

    const resp = await worker.fetch(post('https://example.com/f.ics'), env);
    expect(resp.status).toBe(400);
    expect(await resp.json()).toMatchObject({ error: expect.stringMatching(/too many times/i) });
  });

  it('follows a legitimate redirect and returns the feed', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(null, {
        status: 302, headers: { location: 'https://cdn.example.com/f.ics' },
      }))
      .mockResolvedValueOnce(bodyOf(ICS)));

    const resp = await worker.fetch(post('https://example.com/f.ics'), env);
    expect(await resp.json()).toMatchObject({ ok: true, text: ICS });
  });
});

describe('relay returns what the app expects', () => {
  it('mirrors the Electron bridge shape on success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)));
    const resp = await worker.fetch(post(FEED), env);
    expect(await resp.json()).toEqual({ ok: true, status: 200, statusText: expect.any(String), text: ICS });
  });

  it('reports an upstream 404 as ok:false rather than failing itself', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(null, { status: 404, statusText: 'Not Found' })
    ));
    const resp = await worker.fetch(post(FEED), env);
    expect(resp.status).toBe(200);
    expect(await resp.json()).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses a feed over the size cap instead of buffering it', async () => {
    const huge = 'X'.repeat(6 * 1024 * 1024);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(huge)));
    const resp = await worker.fetch(post(FEED), env);
    expect(resp.status).toBe(413);
  });

  it('never caches a feed response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)));
    const resp = await worker.fetch(post(FEED), env);
    expect(resp.headers.get('cache-control')).toBe('no-store');
  });
});

/**
 * The feed address is a bearer credential. The hostname alone discloses which
 * provider a family uses; the path IS the credential.
 */
describe('the relay never logs the feed URL', () => {
  const scenarios: Array<[string, () => void]> = [
    ['a successful fetch', () => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)))],
    ['an upstream error', () => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })))],
    ['a network failure', () => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')))],
    ['an oversized feed', () => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf('X'.repeat(6 * 1024 * 1024))))],
  ];

  it.each(scenarios)('keeps it out of the logs during %s', async (_label, setup) => {
    setup();
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ];

    await worker.fetch(post(FEED), env);

    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        const line = call.map(String).join(' ');
        // Not the path, which is the credential itself...
        expect(line).not.toContain('SECRET-ADDRESS');
        // ...and not the hostname either, which leaks the provider.
        expect(line).not.toContain('icloud.com');
      }
    }
  });

  it('does not put the URL in the error it returns to the caller either', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const resp = await worker.fetch(post('http://127.0.0.1/SECRET-ADDRESS.ics'), env);
    expect(await resp.text()).not.toContain('SECRET-ADDRESS');
  });
});

describe('origin lock fails closed', () => {
  it('refuses every origin when ALLOWED_ORIGINS is empty', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    for (const empty of [{}, { ALLOWED_ORIGINS: '' }, { ALLOWED_ORIGINS: ' , ' }] as Env[]) {
      const resp = await worker.fetch(post(FEED), empty);
      expect(resp.status).toBe(403);
      expect(resp.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a request with no Origin header, and never fetches upstream', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const resp = await worker.fetch(post(FEED, { origin: null }), env);
    expect(resp.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a preflight from an origin that is not allowed', async () => {
    const resp = await worker.fetch(new Request('https://relay.example.com/ical', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    }), env);
    expect(resp.status).toBe(403);
    expect(resp.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('answers a preflight from the allowed origin with CORS headers', async () => {
    const resp = await worker.fetch(new Request('https://relay.example.com/ical', {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
    }), env);
    expect(resp.status).toBe(204);
    expect(resp.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });

  it('matches origins case-insensitively and only exactly - no prefix or suffix tricks', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)));
    expect((await worker.fetch(post(FEED, { origin: ORIGIN.toUpperCase() }), env)).status).toBe(200);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)));
    for (const o of [`${ORIGIN}.evil.example`, `${ORIGIN}:8443`, 'https://evil.kinrook.example', 'null']) {
      expect((await worker.fetch(post(FEED, { origin: o }), env)).status).toBe(403);
    }
  });

  it('accepts any origin from a comma-separated list', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(bodyOf(ICS)));
    const two: Env = { ALLOWED_ORIGINS: `https://other.example, ${ORIGIN}` };
    expect((await worker.fetch(post(FEED), two)).status).toBe(200);
  });
});

describe('the shipped config', () => {
  it('lists the KinRook site and nothing else in ALLOWED_ORIGINS', () => {
    const toml = Object.values(import.meta.glob('../workers/ical-relay/wrangler.toml', {
      query: '?raw', import: 'default', eager: true,
    }) as Record<string, string>)[0];
    const m = toml.match(/^ALLOWED_ORIGINS\s*=\s*"([^"]*)"/m);
    expect(m?.[1]).toBe('https://kinrook.pages.dev');
  });
});
