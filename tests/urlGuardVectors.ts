/**
 * One table of URL-guard vectors, shared by every suite that checks the rules.
 *
 * Not a test file - it exports fixtures. It exists so the canonical rules
 * (src/lib/urlGuardRules.ts) and the CommonJS mirror the Electron main
 * process requires (electron/urlGuard.cjs) are measured against exactly the
 * same cases, rather than each against its own hand-written list that happens
 * to agree today.
 */

/** Which message a rejection should carry, by key in URL_GUARD_MESSAGES. */
export type GuardMessageKey = 'invalid' | 'scheme' | 'private';

export interface GuardVector {
  label: string;
  url: string;
  /** Undefined means the URL is expected to be accepted. */
  reject?: GuardMessageKey;
}

export const GUARD_VECTORS: GuardVector[] = [
  // ── Accepted ──────────────────────────────────────────────────────────────
  { label: 'a Google Calendar ics address', url: 'https://calendar.google.com/calendar/ical/x/basic.ics' },
  { label: 'an iCloud published feed', url: 'https://p47-caldav.icloud.com/published/2/MTIzNDU2Nzg5' },
  { label: 'plain http', url: 'http://example.com/feed.ics' },
  { label: 'a host that merely starts with a private-looking label', url: 'https://10x.example.com/f.ics' },
  // 172.32 is outside the 172.16-31 private block - the regex must not be
  // loosened to /^172\./, which would reject a legitimate public address.
  { label: 'a public 172.x address outside the private block', url: 'http://172.32.0.1/f.ics' },
  { label: 'a non-default port', url: 'https://example.com:8443/f.ics' },
  { label: 'a public address just below 100.64/10', url: 'http://100.63.255.255/f.ics' },
  { label: 'a public address just above 100.64/10', url: 'http://100.128.0.1/f.ics' },
  { label: 'a public IPv4 address wrapped in IPv6', url: 'http://[::ffff:8.8.8.8]/f.ics' },
  { label: 'a public IPv6 address', url: 'http://[2606:4700::1111]/f.ics' },
  { label: 'a host whose name merely ends in "localhost" without a dot', url: 'https://mylocalhost.example/f.ics' },

  // ── Rejected: private / local ─────────────────────────────────────────────
  { label: 'loopback by IP', url: 'http://127.0.0.1/feed.ics', reject: 'private' },
  { label: 'loopback by name', url: 'http://localhost:8080/feed.ics', reject: 'private' },
  { label: 'the all-zeroes address', url: 'http://0.0.0.0/f.ics', reject: 'private' },
  { label: 'a 192.168 LAN address', url: 'http://192.168.1.5/feed.ics', reject: 'private' },
  { label: 'a 10.x LAN address', url: 'http://10.0.0.1/feed.ics', reject: 'private' },
  { label: 'a 172.16 LAN address', url: 'http://172.16.0.1/feed.ics', reject: 'private' },
  { label: 'the top of the 172 private block', url: 'http://172.31.255.254/f.ics', reject: 'private' },
  // The cloud metadata endpoint - the single most valuable SSRF target there
  // is, and the reason this guard exists at all on the server side.
  { label: 'the cloud metadata address', url: 'http://169.254.169.254/latest/meta-data', reject: 'private' },
  { label: 'IPv6 loopback', url: 'http://[::1]/f.ics', reject: 'private' },
  { label: 'an IPv6 link-local address', url: 'http://[fe80::1]/f.ics', reject: 'private' },
  { label: 'an IPv6 unique-local address', url: 'http://[fd00::1]/f.ics', reject: 'private' },
  { label: 'loopback spelled in mixed case', url: 'http://LOCALHOST/f.ics', reject: 'private' },
  // Spellings that reach the same places (CODE_HEALTH_AUDIT.md C7).
  { label: 'IPv4-mapped IPv6 loopback', url: 'http://[::ffff:127.0.0.1]/f.ics', reject: 'private' },
  { label: 'IPv4-mapped IPv6 LAN address', url: 'http://[::ffff:192.168.1.10]/f.ics', reject: 'private' },
  { label: 'IPv4-compatible IPv6 loopback', url: 'http://[::127.0.0.1]/f.ics', reject: 'private' },
  { label: 'the IPv6 unspecified address', url: 'http://[::]/f.ics', reject: 'private' },
  { label: 'localhost with a trailing dot', url: 'http://localhost./f.ics', reject: 'private' },
  { label: 'a *.localhost name', url: 'http://printer.localhost/f.ics', reject: 'private' },
  { label: 'carrier-grade NAT 100.64/10', url: 'http://100.64.0.1/f.ics', reject: 'private' },
  { label: 'the top of 100.64/10', url: 'http://100.127.255.254/f.ics', reject: 'private' },
  { label: 'the 0.0.0.0/8 block', url: 'http://0.1.2.3/f.ics', reject: 'private' },

  // ── Rejected: scheme ──────────────────────────────────────────────────────
  { label: 'a file:// path', url: 'file:///etc/passwd', reject: 'scheme' },
  { label: 'an ftp:// URL', url: 'ftp://example.com/feed.ics', reject: 'scheme' },
  { label: 'a data: URL', url: 'data:text/calendar,BEGIN:VCALENDAR', reject: 'scheme' },
  // webcal must be normalised before validation, never accepted raw - the
  // source editor calls normalizeFeedUrl first for exactly this reason.
  { label: 'a raw webcal:// URL', url: 'webcal://example.com/f.ics', reject: 'scheme' },

  // ── Rejected: unparseable ─────────────────────────────────────────────────
  { label: 'free text', url: 'not a url', reject: 'invalid' },
  { label: 'an empty string', url: '', reject: 'invalid' },
];

/** Redirect hops, for the implementations that follow them. */
export const REDIRECT_VECTORS: GuardVector[] = [
  { label: 'a relative hop on a public host', url: '/other.ics' },
  { label: 'an absolute hop to a public host', url: 'https://cdn.example.com/f.ics' },
  { label: 'a hop that turns toward loopback', url: 'http://127.0.0.1/f.ics', reject: 'private' },
  { label: 'a hop to the metadata endpoint', url: 'http://169.254.169.254/', reject: 'private' },
  { label: 'a hop to a file:// path', url: 'file:///etc/passwd', reject: 'scheme' },
];

/** The base a REDIRECT_VECTORS relative hop resolves against. */
export const REDIRECT_BASE = 'https://example.com/calendar/feed.ics';
