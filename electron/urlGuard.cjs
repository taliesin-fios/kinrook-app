'use strict';

/**
 * KinRook - URL guard for main-process calendar fetches.
 *
 * The renderer already validates feed URLs (src/lib/calendarProviders/ical.ts),
 * but the main process is a trust boundary: it can reach the loopback
 * interface and the local network, which the browser sandbox cannot. So it
 * re-applies the rules itself rather than trusting anything the renderer sent.
 *
 * THIS FILE IS A MIRROR of src/lib/urlGuardRules.ts, which is the canonical
 * copy and is shared directly by the renderer and the Cloudflare relay. The
 * duplication is deliberate and bounded: package.json ships `electron/**` raw
 * and never bundles it, so main.cjs cannot import ESM TypeScript, and
 * bundling it to remove this copy would cost the property the next paragraph
 * describes. Change a rule in one, change it in the other -
 * tests/urlGuardParity.test.ts runs one table of vectors through both and
 * compares outcomes and message text, so a drift fails the suite rather than
 * shipping.
 *
 * Deliberately its own file, with no `require('electron')` at the top, so the
 * rules can be unit-tested from plain Node (tests/electronUrlGuard.test.ts).
 * A security check nobody can run in CI is a security check that rots.
 *
 * Note this is a hostname/literal-IP check with no DNS resolution, matching the
 * renderer. It stops the obvious cases - typos, copy-pasted LAN addresses, and
 * a redirect chain that turns toward the local network - not a determined
 * DNS-rebinding attacker, who would need a resolve-then-pin fetch to stop.
 */

/**
 * Mirror of URL_GUARD_MESSAGES in src/lib/urlGuardRules.ts. Kept as a table
 * rather than inline strings so the parity test can compare wording, not just
 * whether both sides threw - these had already drifted ("doesn't" here vs
 * "does not" there) before anything checked.
 */
const MESSAGES = {
  invalid: "That doesn't look like a valid URL.",
  scheme: 'Calendar URLs must start with http:// or https://',
  private: "That address points to a private network and can't be used.",
  redirectNoLocation: 'The calendar server redirected without saying where.',
};

/** webcal:// is what Apple and others hand out; it is plain https underneath. */
function normalizeFeedUrl(raw) {
  return String(raw).replace(/^webcal:\/\//i, 'https://');
}

/**
 * Throw unless `raw` is an http(s) URL pointing at a public host.
 * Returns the parsed URL on success.
 */
function assertPublicHttpUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(MESSAGES.invalid);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(MESSAGES.scheme);
  }
  let host = u.hostname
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
  const isPrivate =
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
    /^f[cd][0-9a-f]{2}:/i.test(host); // IPv6 unique-local fc00::/7
  if (isPrivate) {
    throw new Error(MESSAGES.private);
  }
  return u;
}

/**
 * Resolve a redirect `Location` against the URL it came from, and re-validate
 * it. A public host is free to answer 302 with `http://127.0.0.1/...`, so every
 * hop has to clear the same bar as the URL the parent actually typed.
 */
function resolveRedirect(location, currentUrl) {
  if (!location) throw new Error(MESSAGES.redirectNoLocation);
  return assertPublicHttpUrl(new URL(location, currentUrl).toString()).toString();
}

module.exports = { normalizeFeedUrl, assertPublicHttpUrl, resolveRedirect, MESSAGES };
