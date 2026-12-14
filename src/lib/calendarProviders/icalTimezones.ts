/**
 * Time zones for feeds that name a TZID without defining it.
 *
 * RFC 5545 requires a VTIMEZONE block for every TZID a feed uses, and Google,
 * iCloud and Outlook all send one. Some school and club systems do not. For
 * those, ical.js falls back to its global TimezoneService and, finding nothing
 * there, reads the time as the DEVICE's local time - so "10:00 New York" in a
 * family in Los Angeles showed at 10:00 Pacific, three hours late
 * (CODE_HEALTH_AUDIT.md C4).
 *
 * The fix registers a VTIMEZONE for each such TZID, built from the zone rules
 * the browser already ships (Intl). ical.js then resolves the zone natively,
 * so one-off events, recurring series and moved occurrences all come out
 * right. A TZID that Intl does not know either (a Windows name such as
 * "Eastern Standard Time") is left alone and keeps the old behaviour.
 *
 * Takes the ical.js module as a parameter so this file never imports it,
 * which keeps ical.js out of the startup bundle once it is loaded on demand.
 */

import type ICALModule from 'ical.js';

type ICAL = typeof ICALModule;
type Component = InstanceType<ICAL['Component']>;

/** Years covered by a built zone. Series that start earlier use the first rule. */
const FIRST_YEAR = 1970;
const LAST_YEAR = 2045;
const WEEK_MS = 7 * 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** UTC offset of `timeZone` at `instant`, in minutes (New York in summer: -240). */
export function offsetMinutes(instant: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(timeZone).formatToParts(new Date(instant))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return Math.round((wall - Math.floor(instant / 1000) * 1000) / 60_000);
}

/** The IANA name Intl understands for a feed's TZID, or null. */
function ianaName(tzid: string): string | null {
  const candidates = [tzid, tzid.replace(/^.*?\/([A-Za-z_]+\/[A-Za-z0-9_+-]+)$/, '$1')];
  for (const c of candidates) {
    try {
      formatterFor(c);
      return c;
    } catch {
      formatters.delete(c);
    }
  }
  return null;
}

interface Transition { at: number; from: number; to: number }

/** Every offset change of `timeZone` between FIRST_YEAR and LAST_YEAR. */
function transitions(timeZone: string): { first: number; changes: Transition[] } {
  const start = Date.UTC(FIRST_YEAR, 0, 1);
  const end = Date.UTC(LAST_YEAR, 0, 1);
  const first = offsetMinutes(start, timeZone);
  const changes: Transition[] = [];
  let prevAt = start;
  let prev = first;
  for (let t = start + WEEK_MS; t <= end; t += WEEK_MS) {
    const off = offsetMinutes(t, timeZone);
    if (off === prev) { prevAt = t; continue; }
    // Narrow the change down to the minute.
    let lo = prevAt;
    let hi = t;
    while (hi - lo > 60_000) {
      const mid = lo + Math.floor((hi - lo) / 2 / 60_000) * 60_000;
      if (offsetMinutes(mid, timeZone) === prev) lo = mid; else hi = mid;
    }
    changes.push({ at: hi, from: prev, to: off });
    prevAt = t;
    prev = off;
  }
  return { first, changes };
}

function utcOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}${String(abs % 60).padStart(2, '0')}`;
}

/** A local date-time (in the offset that applied just before `at`) as YYYYMMDDTHHMMSS. */
function localStamp(at: number, offset: number): string {
  const d = new Date(at + offset * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

/** VTIMEZONE text for `tzid`, with its offsets taken from Intl zone `iana`. */
export function buildVtimezone(tzid: string, iana: string): string {
  const { first, changes } = transitions(iana);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KinRook//tz//EN', 'BEGIN:VTIMEZONE', `TZID:${tzid}`];
  if (changes.length === 0) {
    lines.push('BEGIN:STANDARD', `DTSTART:${FIRST_YEAR}0101T000000`,
      `TZOFFSETFROM:${utcOffset(first)}`, `TZOFFSETTO:${utcOffset(first)}`, 'END:STANDARD');
  } else {
    // One block per (from, to) pair, its onsets listed as RDATEs.
    const groups = new Map<string, Transition[]>();
    for (const c of changes) {
      const key = `${c.from}>${c.to}`;
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    for (const list of groups.values()) {
      const kind = list[0].to > list[0].from ? 'DAYLIGHT' : 'STANDARD';
      const onsets = list.map((c) => localStamp(c.at, c.from));
      lines.push(`BEGIN:${kind}`, `DTSTART:${onsets[0]}`,
        `TZOFFSETFROM:${utcOffset(list[0].from)}`, `TZOFFSETTO:${utcOffset(list[0].to)}`);
      for (const r of onsets.slice(1)) lines.push(`RDATE:${r}`);
      lines.push(`END:${kind}`);
    }
  }
  lines.push('END:VTIMEZONE', 'END:VCALENDAR');
  return lines.join('\r\n');
}

/**
 * Register a zone with ical.js for every TZID the feed's events use but the
 * feed does not define. Returns the TZIDs registered.
 */
export function registerMissingTimezones(ICAL: ICAL, calendar: Component): string[] {
  const defined = new Set(
    calendar.getAllSubcomponents('vtimezone').map((z) => String(z.getFirstPropertyValue('tzid')))
  );
  const used = new Set<string>();
  for (const ev of calendar.getAllSubcomponents('vevent')) {
    for (const prop of ev.getAllProperties()) {
      const tzid = prop.getParameter('tzid');
      if (typeof tzid === 'string' && tzid) used.add(tzid);
    }
  }
  const registered: string[] = [];
  for (const tzid of used) {
    if (defined.has(tzid) || ICAL.TimezoneService.has(tzid)) continue;
    const iana = ianaName(tzid);
    if (!iana) continue;
    const vcal = new ICAL.Component(ICAL.parse(buildVtimezone(tzid, iana)) as unknown[]);
    const vtz = vcal.getFirstSubcomponent('vtimezone');
    if (!vtz) continue;
    ICAL.TimezoneService.register(new ICAL.Timezone(vtz), tzid);
    registered.push(tzid);
  }
  return registered;
}
