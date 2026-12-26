/**
 * KinRook - the canonical rules for what counts as a safe calendar feed URL.
 *
 * Three places fetch a family's calendar feed, and each one is a different
 * trust boundary:
 *
 *   1. the browser (src/lib/calendarProviders/ical.ts) - sandboxed, and the
 *      check here is mostly a friendly error before the request goes out;
 *   2. the Electron main process (electron/main.cjs) - can reach loopback and
 *      the local network, so this is a real control;
 *   3. the Cloudflare Worker relay (workers/ical-relay) - runs on the
 *      family's own account and will fetch anything it is told to, so this is
 *      the only thing standing between it and being an open proxy.
 *
 * This module is the single source of truth for 1 and 3. It deliberately uses
 * nothing but `URL` and `Error`, so it runs unchanged in a browser, in
 * workerd, and in Node under vitest.
 *
 * electron/urlGuard.cjs is a hand-kept CommonJS mirror of this file. That
 * duplication is not an oversight: package.json ships `electron/**` raw and
 * never bundles it, so main.cjs cannot import ESM TypeScript, and the one
 * property worth protecting - that the security rules are runnable from plain
 * Node in CI - depends on it staying require-able. The two copies are pinned
 * together by tests/urlGuardParity.test.ts, which runs one shared table of
 * vectors through both and compares outcomes AND message text. If you change
 * a rule here, that test tells you to change it there.
 *
 * Scope: this is a hostname and literal-IP check with no DNS resolution. It
 * stops typos, copy-pasted LAN addresses, and a redirect chain that turns
 * toward the local network. It does not stop a determined DNS-rebinding
 * attacker, who would need a resolve-then-pin fetch.
 */

/**
 * Limits shared by both fetching implementations. They live here so the
 * Worker and the Electron main process cannot quietly disagree about how big
 * a feed may be or how long it may take.
 */
export const ICAL_MAX_REDIRECTS = 5;
export const ICAL_TIMEOUT_MS = 20_000;
export const ICAL_MAX_BYTES = 5 * 1024 * 1024;
export const ICAL_MAX_URL_LEN = 2048;

/**
 * Every rejection message, as named constants.
 *
 * The parity test compares these strings between the two implementations, not
 * merely whether both threw - the copies had already drifted to "That doesn't
 * look like a valid URL." in the renderer and "That does not look like a
 * valid URL." in Electron, which is exactly the kind of small divergence that
 * grows into a behavioural one unnoticed.
 */
export const URL_GUARD_MESSAGES = {
  invalid: "That doesn't look like a valid URL.",
  scheme: 'Calendar URLs must start with http:// or https://',
  private: "That address points to a private network and can't be used.",
  redirectNoLocation: 'The calendar server redirected without saying where.',
} as const;

/** Strip webcal:// - Apple and others hand it out; it is https underneath. */
export function normalizeFeedUrl(raw: string): string {
  return String(raw).replace(/^webcal:\/\//i, 'https://');
}

/**
 * True for a hostname that names the local machine or a private network.
 *
 * Takes a hostname, not a URL, so the Worker can reuse it on a redirect
 * target without re-parsing. IPv6 brackets are stripped by the caller path in
 * assertPublicHttpUrl; this accepts either form.
 */
export function isPrivateHost(hostname: string): boolean {
  let host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '') // strip IPv6 brackets
    .replace(/\.$/, '');      // "localhost." is localhost
  // An IPv4 address wrapped in IPv6 (::ffff:127.0.0.1, which URL normalises
  // to ::ffff:7f00:1) reaches that IPv4 host, so judge the address inside.
  const mapped = host.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) {
    const hi = parseInt(mapped[1], 16);
    const lo = parseInt(mapped[2], 16);
    host = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||  // RFC 6761: always loopback
    host === '::' ||
    host === '::1' ||
    /^0\./.test(host) ||             // 0.0.0.0/8, "this network"
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || // 100.64/10 carrier NAT (and Tailscale)
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^fe80:/i.test(host) ||
    /^f[cd][0-9a-f]{2}:/i.test(host) // IPv6 unique-local fc00::/7
  );
}

/**
 * Throw unless `raw` is an http(s) URL pointing at a public host.
 * Returns the parsed URL on success.
 */
export function assertPublicHttpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(URL_GUARD_MESSAGES.invalid);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(URL_GUARD_MESSAGES.scheme);
  }
  if (isPrivateHost(u.hostname)) {
    throw new Error(URL_GUARD_MESSAGES.private);
  }
  return u;
}

/**
 * Resolve a redirect `Location` against the URL it came from, and re-validate
 * it. A public host is free to answer 302 with `http://127.0.0.1/...`, so
 * every hop has to clear the same bar as the URL the parent actually typed.
 */
export function resolveRedirect(location: string | null, currentUrl: string): string {
  if (!location) throw new Error(URL_GUARD_MESSAGES.redirectNoLocation);
  return assertPublicHttpUrl(new URL(location, currentUrl).toString()).toString();
}
