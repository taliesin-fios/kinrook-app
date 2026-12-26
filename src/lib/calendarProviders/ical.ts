/**
 * iCal / webcal subscription provider (Phase 2).
 *
 * Fetches a remote .ics feed and parses it with ical.js.
 * webcal:// URLs are rewritten to https://.
 *
 * CORS, and why there are two fetch paths:
 *
 * A calendar feed is a cross-origin request, so the browser will only hand us
 * the response if the provider sends Access-Control-Allow-Origin. Measured
 * 2026-09-07 against the live endpoints: Apple iCloud (p##-caldav.icloud.com)
 * sends none, and neither does Google Calendar's ical endpoint - so BOTH are
 * blocked in a browser, despite an earlier comment here claiming Google worked.
 * Some smaller ICS hosts do send `ACAO: *` and work fine. When it is blocked,
 * the failure arrives as a bare `TypeError: Failed to fetch`, indistinguishable
 * from being offline.
 *
 * Electron is not exempt: the renderer runs at http://localhost:4173 with
 * webSecurity on. So the desktop build routes through `window.kinrookICal`,
 * an IPC bridge to the main process, which is not a web origin and can fetch
 * any feed (see electron/main.cjs).
 *
 * Capacitor is not exempt either, despite what this comment used to claim.
 * Android serves the app from an https://localhost origin inside an ordinary
 * WebView, and capacitor.config.ts enables no CapacitorHttp and no scheme
 * override, so a native build is CORS-blocked exactly like the web one.
 *
 * Which leaves the relay. Fixing this on web was once rejected because it
 * would mean routing every family's secret-bearing calendar URL through a
 * third-party host. The objection is answered by ownership rather than by
 * cleverness: workers/ical-relay runs on the family's OWN Cloudflare account,
 * so it is not a third party. It is opt-in - VITE_ICAL_RELAY_URL is a
 * build-time variable, and a build without it behaves exactly as this file
 * did before, direct fetch and a clear error.
 *
 * So there are three paths, tried in this order:
 *
 *   1. the Electron bridge, when it is there;
 *   2. a direct browser fetch, which works for any provider that sends CORS
 *      headers;
 *   3. the relay, only after a direct fetch has actually failed.
 *
 * Direct-before-relay is deliberate. The feed URL is a credential, and
 * sending it to any server - even the family's own - when the browser could
 * have fetched it unaided is a disclosure with nothing bought by it. The cost
 * is one failed request per sync for blocked providers, which is nothing
 * against a ±90-day calendar window.
 */

// ical.js (about 76 kB) is only needed while a feed syncs, so it is loaded on
// demand in fetchICalEvents rather than with every boot. Types only here.
import type ICALModule from 'ical.js';
import type { CalendarSource, Event } from '../../types';
import { assertPublicHttpUrl, normalizeFeedUrl, ICAL_MAX_BYTES } from '../urlGuardRules';
import { registerMissingTimezones } from './icalTimezones';

// Re-exported because CalendarSourceEditor and the existing tests import it
// from here; the implementation is shared with the relay and the desktop
// build in urlGuardRules.
export { normalizeFeedUrl };

// Keep events from 30 days back to 90 days ahead, to avoid flooding IndexedDB.
const PAST_DAYS   = 30;
const FUTURE_DAYS = 90;

function makeId(sourceId: string, uid: string): string {
  return `ical-${sourceId}-${uid.replace(/[^A-Za-z0-9]/g, '_').slice(0, 80)}`;
}

/**
 * Validate an iCal feed URL before fetching it. Allows only http(s) and
 * rejects loopback / private / link-local hosts to avoid SSRF.
 *
 * The rules themselves live in src/lib/urlGuardRules.ts, shared with the
 * Cloudflare relay and mirrored for the Electron main process. This name and
 * signature are kept because the source editor and several tests call it.
 *
 * In the browser this check is a courtesy - it turns a URL that could never
 * work into a clear message before a request goes out. The controls that
 * matter are the server-side ones in the relay and the Electron main process,
 * which re-validate independently rather than trusting anything sent to them.
 */
export function validateFeedUrl(raw: string): URL {
  return assertPublicHttpUrl(raw);
}

declare global {
  interface Window {
    kinrookICal?: {
      fetch: (url: string) => Promise<{
        ok: boolean; status: number; statusText: string; text: string;
      }>;
    };
  }
}

/**
 * Turn a failed browser fetch into something a parent can act on.
 *
 * `fetch` rejects with an opaque `TypeError: Failed to fetch` for a CORS
 * block, a DNS failure and a dropped connection alike, so the old message
 * ("Failed to fetch iCal feed: Failed to fetch") told a parent nothing and
 * looked like their URL was wrong when it was fine.
 */
export function describeFetchFailure(err: unknown, relayTried = false): string {
  const msg = err instanceof Error ? err.message : String(err);
  const opaque = err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg);

  if (!opaque) return `Could not load this calendar: ${msg}`;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'No internet connection - try syncing again when you are back online.';
  }

  // When a relay is configured and still could not get the feed, telling a
  // parent to go install the desktop app is simply wrong advice - the relay
  // exists so they do not have to. Point at the thing that actually failed.
  if (relayTried) {
    return (
      'This calendar could not be loaded. The calendar relay could not reach ' +
      'the provider - it may be down, or the calendar may no longer be shared. ' +
      '(Being offline would also cause this.)'
    );
  }

  return (
    'This calendar could not be read in a web browser. Most providers block it - ' +
    'including Apple iCloud and Google Calendar. Use the KinRook desktop app to ' +
    'subscribe to these calendars; it can read any feed. ' +
    '(Being offline would also cause this.)'
  );
}

/**
 * The relay's base URL, or undefined when none was configured at build time.
 *
 * Read through a helper so tests can stub it: Vite replaces
 * `import.meta.env.VITE_*` at build time, but vitest keeps the object live.
 */
function relayUrl(): string | undefined {
  const configured = import.meta.env.VITE_ICAL_RELAY_URL;
  return typeof configured === 'string' && configured.length > 0 ? configured : undefined;
}

/**
 * The host of the calendar relay this copy of KinRook may send calendar links
 * to, or undefined when it never will: no relay was built in, or this is the
 * desktop app, which reads every feed itself. What the calendar editor names
 * when it tells a parent about the relay (QA M04).
 */
export function calendarRelayHost(): string | undefined {
  if (typeof window !== 'undefined' && window.kinrookICal) return undefined;
  const relay = relayUrl();
  if (!relay) return undefined;
  try {
    return new URL(relay).host;
  } catch {
    return undefined;
  }
}

/** Response shape shared by the Electron bridge and the relay. */
interface FeedResponse {
  ok: boolean;
  status: number;
  statusText: string;
  text: string;
}

/** The relay answered and said no, with a reason worth showing a parent. */
class RelayRefusal extends Error {}

/**
 * Ask the relay for a feed the browser was not allowed to fetch itself.
 *
 * POST with the URL in the body, never a query parameter: the feed address is
 * a bearer credential, and a query string would put it in Cloudflare's access
 * logs, any intermediary's logs, and the Referer of whatever the page loads
 * next.
 */
async function fetchViaRelay(relay: string, url: string): Promise<FeedResponse> {
  const resp = await fetch(`${relay.replace(/\/$/, '')}/ical`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
    cache: 'no-cache',
  });
  if (!resp.ok) {
    // The relay explains its refusals ("host not allowed", "too large",
    // "private network") in a JSON `error`. Pass that on: without it a parent
    // only hears that the relay "could not reach the provider".
    const reason = await resp.json().then((b: { error?: unknown }) => b?.error).catch(() => undefined);
    if (typeof reason === 'string' && reason.length > 0) throw new RelayRefusal(reason);
    throw new TypeError(`Relay returned HTTP ${resp.status}`);
  }
  return await resp.json() as FeedResponse;
}

export async function fetchICalEvents(
  source: CalendarSource,
  memberIds: string[]
): Promise<Event[]> {
  if (!source.url) throw new Error('No URL configured for this iCal source.');

  // webcal → https, then validate (throws on private/invalid hosts). The
  // main process re-validates independently; this is the fast, friendly one.
  const url = validateFeedUrl(normalizeFeedUrl(source.url)).toString();

  let text: string;
  const bridge = typeof window !== 'undefined' ? window.kinrookICal : undefined;

  if (bridge) {
    // Desktop: main-process fetch, no CORS. Errors here are already worded
    // for a parent (see electron/main.cjs), so pass them straight through.
    // Nothing below runs on Electron, so a desktop family's feed URL never
    // leaves the device even when a relay is configured in the same build.
    const resp = await bridge.fetch(url);
    if (!resp.ok) throw new Error(`The calendar server said: HTTP ${resp.status} ${resp.statusText}`);
    text = resp.text;
  } else {
    try {
      const resp = await fetch(url, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`The calendar server said: HTTP ${resp.status} ${resp.statusText}`);
      text = await resp.text();
    } catch (err) {
      // A non-ok HTTP response is already a clear message; don't re-wrap it.
      if (err instanceof Error && err.message.startsWith('The calendar server said:')) throw err;

      // Only now, having established the browser genuinely cannot fetch it.
      const relay = relayUrl();
      if (!relay) throw new Error(describeFetchFailure(err));
      // The parent chose to keep this link off the relay. Honour it, and say
      // why the calendar is not loading rather than give generic advice.
      if (source.directOnly) {
        throw new Error(
          'This browser cannot read this calendar directly, and it is set to never use ' +
          'the calendar relay. Allow the relay in this calendar\'s settings, or use the ' +
          'KinRook desktop app, which reads any calendar itself.'
        );
      }

      try {
        const resp = await fetchViaRelay(relay, url);
        if (!resp.ok) {
          throw new Error(`The calendar server said: HTTP ${resp.status} ${resp.statusText}`);
        }
        text = resp.text;
      } catch (relayErr) {
        if (relayErr instanceof Error && relayErr.message.startsWith('The calendar server said:')) {
          throw relayErr;
        }
        if (relayErr instanceof RelayRefusal) {
          throw new Error(`The calendar relay refused this calendar: ${relayErr.message}`);
        }
        throw new Error(describeFetchFailure(relayErr, true));
      }
    }
  }

  // The desktop main process and the relay both refuse a feed over this size;
  // a browser fetch has to as well, or the same calendar loads in one build
  // and not another (and a runaway feed is parsed and stored in full).
  if (new Blob([text]).size > ICAL_MAX_BYTES) {
    throw new Error('That calendar feed is too large to load.');
  }

  // Parse
  const ICAL: typeof ICALModule = (await import('ical.js')).default;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let jcal: any;
  try {
    jcal = ICAL.parse(text);
  } catch (err) {
    // A mistyped or expired share link usually answers HTTP 200 with a login
    // or error *page*, so the parser is the first thing to notice. Say that,
    // rather than handing a parent an ical.js stack message.
    if (!/^\s*BEGIN:VCALENDAR/i.test(text)) {
      throw new Error(
        'That link did not return a calendar. Check that it is the calendar’s ' +
        'iCal / .ics address and that the calendar is still shared publicly.'
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`This calendar file could not be read: ${msg}`);
  }

  const comp    = new ICAL.Component(jcal);
  // Before any event is read: a TZID the feed uses but never defines would
  // otherwise be read as the device's own time zone (see icalTimezones.ts).
  registerMissingTimezones(ICAL, comp);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vevents = comp.getAllSubcomponents('vevent') as any[];

  const now       = Date.now();
  const cutPast   = now - PAST_DAYS   * 86_400_000;
  const cutFuture = now + FUTURE_DAYS * 86_400_000;
  const updatedAt = new Date().toISOString();

  // A recurring series arrives as one master VEVENT (with the RRULE) plus one
  // VEVENT per changed occurrence, all sharing a UID and told apart by
  // RECURRENCE-ID. The exceptions can appear before or after their master, so
  // they are collected first and attached to it afterwards.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const masters: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const exceptionsByUid = new Map<string, any[]>();
  for (const ve of vevents) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ev = new ICAL.Event(ve as any);
      if (ev.isRecurrenceException() && ev.uid) {
        const list = exceptionsByUid.get(ev.uid) ?? [];
        list.push(ev);
        exceptionsByUid.set(ev.uid, list);
      } else {
        masters.push(ev);
      }
    } catch {
      // Skip malformed VEVENTs
    }
  }

  const byId = new Map<string, Event>();
  const add = (e: Event) => byId.set(e.id, e);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function toEvent(id: string, uid: string, item: any, start: ICALTime, end: ICALTime): Event {
    return {
      id,
      sourceId:   source.id,
      externalId: uid,
      title:      (item.summary as string | null) ?? '(No title)',
      start:      start.toJSDate().toISOString(),
      end:        end.toJSDate().toISOString(),
      allDay:     start.isDate,
      memberIds,
      notes:      (item.description as string | null) ?? undefined,
      updatedAt,
    };
  }

  const masterUids = new Set<string>();

  for (const ev of masters) {
    try {
      const dtstart = ev.startDate as ICALTime | null;
      if (!dtstart) continue;
      const dtend = (ev.endDate ?? dtstart) as ICALTime;
      const uid   = (ev.uid as string | null) ?? `${source.id}-${dtstart.toJSDate().getTime()}`;
      masterUids.add(uid);

      if (!ev.isRecurring()) {
        const startMs = dtstart.toJSDate().getTime();
        const endMs   = dtend.toJSDate().getTime();
        if (endMs < cutPast || startMs > cutFuture) continue;
        add(toEvent(makeId(source.id, uid), uid, ev, dtstart, dtend));
        continue;
      }

      for (const exc of exceptionsByUid.get(uid) ?? []) ev.relateException(exc);

      // The iterator walks from the series' first occurrence, so a daily
      // series that began years ago costs thousands of steps before it
      // reaches the window. The cap only exists to stop a pathological rule
      // (FREQ=SECONDLY, say) from hanging a sync; every real family series
      // reaches the far end of the window long before it.
      const it = ev.iterator();
      for (let step = 0; step < MAX_RECURRENCE_STEPS; step++) {
        const next = it.next() as ICALTime | null;
        if (!next) break;
        if (next.toJSDate().getTime() > cutFuture) break;
        const occ = ev.getOccurrenceDetails(next) as {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          item: any; startDate: ICALTime; endDate: ICALTime;
        };
        const startMs = occ.startDate.toJSDate().getTime();
        const endMs   = occ.endDate.toJSDate().getTime();
        if (endMs < cutPast || startMs > cutFuture) continue;
        // Keyed by the occurrence's ORIGINAL slot, so a moved occurrence
        // keeps its id from one sync to the next. The suffix goes on after
        // makeId's truncation, so a long UID cannot make two occurrences
        // collide.
        const slotMs = next.toJSDate().getTime();
        add(toEvent(`${makeId(source.id, uid)}-${slotMs}`, uid, occ.item, occ.startDate, occ.endDate));
      }
    } catch {
      // Skip malformed VEVENTs
    }
  }

  // An exception whose master is not in the feed is still a real event on
  // someone's calendar - show it on its own, as a one-off.
  for (const [uid, list] of exceptionsByUid) {
    if (masterUids.has(uid)) continue;
    for (const exc of list) {
      try {
        const dtstart = exc.startDate as ICALTime | null;
        if (!dtstart) continue;
        const dtend   = (exc.endDate ?? dtstart) as ICALTime;
        const startMs = dtstart.toJSDate().getTime();
        const endMs   = dtend.toJSDate().getTime();
        if (endMs < cutPast || startMs > cutFuture) continue;
        const slotMs = (exc.recurrenceId as ICALTime).toJSDate().getTime();
        add(toEvent(`${makeId(source.id, uid)}-${slotMs}`, uid, exc, dtstart, dtend));
      } catch {
        // Skip malformed VEVENTs
      }
    }
  }

  // Ids are unique by construction above; the map is what guarantees it, so
  // a feed that repeats a VEVENT cannot put two copies into the store.
  return [...byId.values()];
}

/** The slice of ICAL.Time this module relies on. */
interface ICALTime {
  toJSDate(): Date;
  isDate: boolean;
}

/** Upper bound on occurrences walked per series - see fetchICalEvents. */
const MAX_RECURRENCE_STEPS = 20_000;
