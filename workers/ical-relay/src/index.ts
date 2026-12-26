/**
 * KinRook iCal relay - a Cloudflare Worker that fetches a calendar feed on
 * behalf of the web build.
 *
 * WHY THIS EXISTS
 *
 * A calendar feed is a cross-origin request, and Apple iCloud and Google's
 * ICS endpoint both send no Access-Control-Allow-Origin, so a browser refuses
 * to hand the response to the page. The Electron build sidesteps this with an
 * IPC bridge to its main process. Web and Android had no equivalent, so
 * calendar subscription was a desktop-only feature.
 *
 * Relaying was rejected once before, on the grounds that it would route every
 * family's secret-bearing calendar URL through a third-party host. That
 * objection is answered by ownership, not by cleverness: this Worker runs on
 * the family's own Cloudflare account. It is not a third party. Deploying it
 * is opt-in - a build with no VITE_ICAL_RELAY_URL never calls it and behaves
 * exactly as before.
 *
 * WHAT THIS MUST NEVER DO
 *
 * The feed URL is itself a bearer credential. Google calls it a "secret
 * address" and offers a reset button precisely because anyone holding it can
 * read that calendar indefinitely, with no authentication. Treat it the way
 * you would treat a password:
 *
 *   - Never console.log the URL, in whole or in part, hostname included,
 *     error paths included, "just temporarily while debugging" included. The
 *     hostname alone discloses which provider a family uses; the path IS the
 *     credential.
 *   - Never log or echo the response body.
 *   - Never write either to KV, R2, D1, Durable Objects, the Cache API or
 *     Analytics Engine. Nothing about a request may outlive it.
 *   - Never forward the client's Cookie, Authorization or Referer upstream,
 *     and never return an upstream Set-Cookie to the client.
 *   - Keep [observability] disabled in wrangler.toml and Logpush off for this
 *     route. Cloudflare's own request logs capture the path and query string,
 *     which is the second reason this endpoint takes a POST body instead of a
 *     ?url= parameter.
 *
 * Logging a coarse outcome code is fine, and is all `log` below will emit.
 *
 * The SSRF rules are imported from the app rather than restated here, so the
 * browser, the desktop build and this Worker cannot disagree about what a
 * safe feed URL is. See src/lib/urlGuardRules.ts.
 */
import {
  assertPublicHttpUrl,
  normalizeFeedUrl,
  resolveRedirect,
  ICAL_MAX_REDIRECTS,
  ICAL_TIMEOUT_MS,
  ICAL_MAX_BYTES,
  ICAL_MAX_URL_LEN,
} from '../../../src/lib/urlGuardRules';

export interface Env {
  /** Comma-separated origins allowed to call this relay. */
  ALLOWED_ORIGINS?: string;
  /**
   * Comma-separated feed hostnames to allow, suffix-matched. Empty means any
   * public host (the SSRF denylist still applies). See the README - this is
   * the strongest anti-open-proxy control available here, and it is left to
   * the operator because a hard-coded list would break the school and
   * sports-league feeds that make up most of what families subscribe to.
   */
  ALLOWED_FEED_HOSTS?: string;
  /** Salt for the rate-limit key, so a raw IP is never used or stored. */
  RATE_LIMIT_SALT?: string;
  /** Optional Cloudflare rate-limiting binding; absent on some plans. */
  RATE_LIMITER?: { limit: (opts: { key: string }) => Promise<{ success: boolean }> };
}

/** Largest request body we will even read - a URL and nothing else. */
const MAX_REQUEST_BYTES = 4 * 1024;

type Outcome =
  | 'ok'
  | 'bad_method'
  | 'bad_request'
  | 'bad_origin'
  | 'blocked_private'
  | 'blocked_host'
  | 'rate_limited'
  | 'too_large'
  | 'timeout'
  | 'upstream_error';

/**
 * The only logging in this Worker. Takes an outcome code and nothing else -
 * deliberately not a message parameter, so there is no place to slip the URL
 * in later without editing this signature and reading the header above.
 */
function log(outcome: Outcome): void {
  console.log(`ical-relay ${outcome}`);
}

function splitList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * CORS headers for an allowed origin.
 *
 * NOT A SECURITY CONTROL. `Origin` is set by the browser but is trivially
 * forged by anything that is not a browser, so this keeps the relay from
 * being casually embedded in someone else's page - it does nothing against a
 * script with curl. The controls that actually matter are the SSRF denylist,
 * the optional feed-host allowlist and the rate limiter.
 *
 * Fails closed: an empty or unset ALLOWED_ORIGINS allows no origin at all,
 * and a request that carries no Origin header is refused. A browser always
 * sends Origin on the cross-origin POST the app makes, so the only callers a
 * missing header turns away are scripts - which could forge one, but then at
 * least have to name an origin the operator chose.
 *
 * The Electron origin must never appear in ALLOWED_ORIGINS: the desktop build
 * fetches through its own main process and never calls this. If it ever shows
 * up here, the bridge branch in ical.ts has broken.
 */
export function originAllowed(origin: string | null, env: Env): boolean {
  if (!origin) return false;
  return splitList(env.ALLOWED_ORIGINS).includes(origin.toLowerCase());
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  if (!origin || !originAllowed(origin, env)) return {};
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
    headers: {
      'content-type': 'application/json',
      // Nothing about a feed response may be cached anywhere.
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

/** True when the host is permitted by ALLOWED_FEED_HOSTS (empty list = all). */
function feedHostAllowed(hostname: string, env: Env): boolean {
  const allowed = splitList(env.ALLOWED_FEED_HOSTS);
  if (allowed.length === 0) return true;
  const host = hostname.toLowerCase();
  // Suffix match on a label boundary, so "icloud.com" allows
  // "p47-caldav.icloud.com" but not "icloud.com.evil.example".
  return allowed.some((a) => host === a || host.endsWith(`.${a}`));
}

/**
 * Read a response body, refusing anything over the cap.
 *
 * Streamed rather than `await resp.arrayBuffer()` then checking the length:
 * buffering first means paying the memory for a hostile 2 GB response before
 * deciding to reject it, which is the denial of service rather than the
 * defence against it.
 */
async function readCapped(resp: Response): Promise<string> {
  const reader = resp.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > ICAL_MAX_BYTES) {
      await reader.cancel();
      throw new Error('TOO_LARGE');
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    joined.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(joined);
}

/** Rate-limit key: a salted hash, never the raw IP. */
async function rateLimitKey(request: Request, env: Env): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const data = new TextEncoder().encode(`${env.RATE_LIMIT_SALT ?? 'kinrook'}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin, env);

    // Checked before anything else, preflight included. An origin that is not
    // on the list - or no Origin at all, or an empty list - gets a plain 403
    // with no CORS headers, so the browser refuses the response as well.
    if (!originAllowed(origin, env)) {
      log('bad_origin');
      return json({ error: 'Origin not allowed.' }, 403, {});
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/ical') {
      log('bad_method');
      return json({ error: 'POST /ical only.' }, 405, cors);
    }

    if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
      log('bad_request');
      return json({ error: 'Expected application/json.' }, 415, cors);
    }

    if (env.RATE_LIMITER) {
      const key = await rateLimitKey(request, env);
      const { success } = await env.RATE_LIMITER.limit({ key });
      if (!success) {
        log('rate_limited');
        return json({ error: 'Too many requests. Try again shortly.' }, 429, cors);
      }
    }

    let feedUrl: string;
    try {
      const raw = await request.text();
      if (raw.length > MAX_REQUEST_BYTES) throw new Error('body too large');
      const body = JSON.parse(raw) as { url?: unknown };
      if (typeof body.url !== 'string' || !body.url || body.url.length > ICAL_MAX_URL_LEN) {
        throw new Error('bad url field');
      }
      feedUrl = body.url;
    } catch {
      log('bad_request');
      return json({ error: 'Expected a JSON body of the form {"url": "..."}.' }, 400, cors);
    }

    // The client validated this too, but a client-side check is worth nothing
    // to a server: this is the control.
    let target: string;
    try {
      const parsed = assertPublicHttpUrl(normalizeFeedUrl(feedUrl));
      if (!feedHostAllowed(parsed.hostname, env)) {
        log('blocked_host');
        return json({ error: 'That calendar host is not allowed by this relay.' }, 403, cors);
      }
      target = parsed.toString();
    } catch (err) {
      log('blocked_private');
      // The guard's own messages are written for a parent and name no host.
      return json({ error: err instanceof Error ? err.message : 'Invalid URL.' }, 400, cors);
    }

    // Follow redirects by hand so every hop clears the same bar as the URL the
    // parent typed - a public host is free to answer 302 with
    // http://169.254.169.254/ and a relay that followed it would be handing
    // out its own account's metadata.
    for (let hop = 0; hop <= ICAL_MAX_REDIRECTS; hop++) {
      let resp: Response;
      try {
        resp = await fetch(target, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(ICAL_TIMEOUT_MS),
          // A fixed, minimal header set. The client's cookies, Authorization
          // and Referer are deliberately not forwarded.
          headers: {
            Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
            'User-Agent': 'KinRook-iCal-Relay/1.0',
          },
        });
      } catch (err) {
        const timedOut = err instanceof Error && /timeout|aborted/i.test(err.message);
        log(timedOut ? 'timeout' : 'upstream_error');
        return json(
          {
            ok: false,
            status: 0,
            statusText: timedOut ? 'The calendar server took too long to answer.' : 'Could not reach the calendar server.',
            text: '',
          },
          200,
          cors
        );
      }

      if (resp.status >= 300 && resp.status < 400) {
        try {
          target = resolveRedirect(resp.headers.get('location'), target);
        } catch (err) {
          log('blocked_private');
          return json({ error: err instanceof Error ? err.message : 'Bad redirect.' }, 400, cors);
        }
        continue;
      }

      if (!resp.ok) {
        // Passed through as a 200 carrying ok:false, matching the Electron
        // bridge's shape so ical.ts has one response handler, not two.
        log('upstream_error');
        return json(
          { ok: false, status: resp.status, statusText: resp.statusText, text: '' },
          200,
          cors
        );
      }

      try {
        const text = await readCapped(resp);
        log('ok');
        return json({ ok: true, status: resp.status, statusText: resp.statusText, text }, 200, cors);
      } catch {
        log('too_large');
        return json({ error: 'That calendar is too large to load.' }, 413, cors);
      }
    }

    log('upstream_error');
    return json({ error: 'That calendar redirected too many times.' }, 400, cors);
  },
};
