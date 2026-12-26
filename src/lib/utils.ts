import type { FamilyMember } from '../types';

/**
 * Generates a unique ID with a domain prefix.
 * Pattern: `<prefix>-<epoch_ms>-<random_5chars>`
 */
export function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Format a Date as a `YYYY-MM-DD` key using the device's **local** calendar
 * date - not UTC.
 *
 * `Date.toISOString().slice(0, 10)` returns the UTC date, which rolls over at
 * UTC midnight.  On a wall-mounted kiosk this means "today" can silently jump
 * to tomorrow's date in the evening (negative UTC offsets) or stay on
 * yesterday in the early morning (positive offsets), landing chores and events
 * on the wrong day.  This helper always reflects the local calendar day.
 */
export function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * "1 pt" / "5 pts". A standalone count read "1 pts" in several places; a
 * ratio like "1 / 5 pts" is plural either way and does not need this.
 */
export function formatPoints(n: number): string {
  return `${n} ${Math.abs(n) === 1 ? 'pt' : 'pts'}`;
}

/**
 * When an event happens, worded for a glance at the kiosk.
 *
 * Timed:   "4:00 PM" today, "Tomorrow · 4:00 PM", "Wed · 10:00 AM" within
 *          the week, "Wed, Oct 8 · 10:00 AM" further out.
 * All-day: "Today", "Tomorrow", "Wed, Oct 1".
 *
 * A bare time used to be shown for any upcoming event, so tomorrow's 4 PM
 * practice read as "4:00 PM" on Monday night and a child took it for today.
 */
export function eventWhen(ev: { start: string; allDay: boolean }, now: Date = new Date()): string {
  // A date-only all-day string parses as UTC midnight, which is the previous
  // day west of UTC; force local midnight like calendarStore does.
  const start = new Date(ev.allDay && ev.start.length === 10 ? `${ev.start}T00:00:00` : ev.start);
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const today    = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Rounded, so a DST change inside the span cannot land on 0.96 of a day.
  const days = Math.round((startDay.getTime() - today.getTime()) / 86_400_000);

  const weekday  = start.toLocaleDateString([], { weekday: 'short' });
  const withDate = start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const time     = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  if (ev.allDay) {
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    return withDate;
  }
  if (days === 0) return time;
  if (days === 1) return `Tomorrow · ${time}`;
  if (days > 1 && days < 7) return `${weekday} · ${time}`;
  return `${withDate} · ${time}`;
}

export interface StreakMilestone {
  /** The milestone threshold reached (3 / 7 / 14 / 30 days) */
  days: number;
  emoji: string;
  label: string;
}

/**
 * Map a chore-completion streak to its highest reached milestone tier, or null
 * for streaks below the first tier (1–2 days).  Drives the celebratory badge on
 * child cards.
 */
export function streakMilestone(streak: number): StreakMilestone | null {
  if (streak >= 30) return { days: 30, emoji: '👑', label: 'Legend' };
  if (streak >= 14) return { days: 14, emoji: '⭐', label: 'Unstoppable' };
  if (streak >= 7)  return { days: 7,  emoji: '🏅', label: 'Week streak' };
  if (streak >= 3)  return { days: 3,  emoji: '✨', label: 'On a roll' };
  return null;
}

/**
 * Parse every BYDAY entry from an RFC 5545 RRULE string.
 * Returns all listed weekday numbers (0=Sun … 6=Sat), or an empty array if
 * none are found. BYDAY can list multiple days separated by commas, e.g.
 * `BYDAY=MO,WE,FR` - the old implementation only matched the first token via
 * a single-capture regex, silently collapsing an imported multi-day rrule
 * down to Monday alone.
 */
export function parseBydays(rrule?: string): (0 | 1 | 2 | 3 | 4 | 5 | 6)[] {
  if (!rrule) return [];
  const m = rrule.match(/BYDAY=([A-Z,]+)/);
  if (!m) return [];
  const map: Record<string, 0 | 1 | 2 | 3 | 4 | 5 | 6> = {
    SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
  };
  return m[1]
    .split(',')
    .map((token) => map[token])
    .filter((d): d is 0 | 1 | 2 | 3 | 4 | 5 | 6 => d !== undefined);
}

/** The avatar icons of the given members, space-separated, skipping unknown ids. */
export function memberIcons(memberIds: string[], members: FamilyMember[]): string {
  return memberIds
    .map((id) => members.find((m) => m.id === id)?.icon)
    .filter(Boolean)
    .join(' ');
}

/**
 * The grown-up recorded as having approved, rejected or created something.
 *
 * KinRook has one shared family PIN, so it cannot tell grown-ups apart by
 * who unlocked. With one grown-up that does not matter: it is them. With two
 * or more, the settings screen asks "Who's here?" and passes the answer in as
 * `chosenId` (audit H11). Until someone picks, nobody is credited, rather than
 * crediting the first grown-up in the list for everything as it used to.
 * Every such attribution goes through here so the rule lives in one place.
 */
export function actingParentId(
  members: FamilyMember[],
  chosenId?: string | null,
): string | undefined {
  const parents = members.filter((m) => m.role === 'parent');
  if (parents.length === 1) return parents[0].id;
  return parents.some((p) => p.id === chosenId) ? chosenId ?? undefined : undefined;
}
