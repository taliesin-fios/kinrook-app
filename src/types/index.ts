// ─── Family Members ───────────────────────────────────────────────────────────

export type MemberRole = 'parent' | 'child';

/**
 * Age group for child UI customisation.
 * little = 3-5  (pre-reader, picture-first, 2 tabs, stars not numbers)
 * kid    = 6-9  (early reader, icons + words, 3 tabs, jargon-free)
 * big    = 10+  (full UI - default when undefined)
 */
export type AgeGroup = 'little' | 'kid' | 'big';

export interface FamilyMember {
  id: string;
  name: string;
  /** Hex color for this member's UI accents, e.g. "#f97316" */
  color: string;
  /** Emoji or icon key identifying this member's avatar */
  icon: string;
  role: MemberRole;
  /**
   * What this grown-up is called in the UI. `role` stays the permission model
   * ('parent' can unlock settings); this is purely the displayed word, so
   * families that aren't parent-headed aren't labelled inaccurately.
   * Undefined is treated as 'Parent' for anyone created before this existed.
   */
  caregiverLabel?: CaregiverLabel;
  /** SHA-256 hash of the parent PIN - only present on parent members */
  pinHash?: string;
  createdAt: string; // ISO 8601
  /** Age-group mode for child UI - undefined treated as 'big' */
  ageGroup?: AgeGroup;
}

export type CaregiverLabel = 'Parent' | 'Guardian' | 'Caretaker';

export const CAREGIVER_LABELS: CaregiverLabel[] = ['Parent', 'Guardian', 'Caretaker'];

/** Displayed word for a grown-up, defaulting to Parent for legacy records. */
export function caregiverLabelOf(m: { caregiverLabel?: CaregiverLabel }): CaregiverLabel {
  return m.caregiverLabel ?? 'Parent';
}

// ─── Calendar Sources ─────────────────────────────────────────────────────────

export type CalendarSourceType = 'google' | 'caldav' | 'outlook' | 'ical';

export interface CalendarSource {
  id: string;
  type: CalendarSourceType;
  /** FamilyMember id of the owning account */
  ownerId: string;
  /** Display name for this calendar (e.g. "Mom's Google Calendar") */
  label: string;
  /** iCal / CalDAV subscription URL */
  url?: string;
  /** Opaque credentials/token bundle - never logged */
  tokenJson?: string;
  lastSyncedAt?: string; // ISO 8601
  /** Last sync error message, if any */
  lastSyncError?: string;
  /**
   * True when this source arrived from a backup import with its connection
   * credential redacted (see redactCalendarSource in lib/backup.ts). The
   * record keeps its type/label/owner so a parent can see what it used to be,
   * but it cannot sync until they re-enter the connection details. Without
   * this flag a redacted source would just fail sync with a confusing
   * "No URL configured" error instead of saying what actually happened.
   */
  needsReconnect?: boolean;
  /**
   * iCal only: never send this calendar's link through the calendar relay,
   * even when the browser cannot read it directly (QA M04). The parent's
   * choice for a link they would rather never left the device.
   */
  directOnly?: boolean;
}

// ─── Events ───────────────────────────────────────────────────────────────────

export interface Event {
  id: string;
  /** CalendarSource id - undefined for locally created events */
  sourceId?: string;
  /** The remote provider's event id */
  externalId?: string;
  title: string;
  start: string;  // ISO 8601
  end: string;    // ISO 8601
  allDay: boolean;
  /** FamilyMember ids attending this event */
  memberIds: string[];
  notes?: string;
  updatedAt: string; // ISO 8601
}

// ─── Chores ───────────────────────────────────────────────────────────────────

export type ChoreFrequency = 'once' | 'daily' | 'weekly' | 'custom';

export interface Chore {
  id: string;
  title: string;
  /** FamilyMember ids this chore is assigned to */
  assigneeIds: string[];
  frequency: ChoreFrequency;
  /** RFC 5545 RRULE string - only used when frequency === 'custom' */
  rrule?: string;
  /** ISO 8601 date string (YYYY-MM-DD) - used for 'once' frequency */
  dueDate?: string;
  /**
   * Day of week for weekly chores (0 = Sunday … 6 = Saturday).
   * Falls back to BYDAY in rrule, then Monday if neither is set.
   * Superseded by `weekDays` when that is present.
   */
  weekDay?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /**
   * Multiple days of the week for weekly chores (e.g. Mon/Wed/Fri). When
   * present this wins over `weekDay`. Undefined means "use `weekDay` for
   * back-compat with chores created before multi-day support existed.
   */
  weekDays?: (0 | 1 | 2 | 3 | 4 | 5 | 6)[];
  /**
   * Emoji icon for this chore - shown as the primary visual for younger children.
   * e.g. '🍽️' for dishes, '🛏️' for making the bed.
   */
  icon?: string;
  points: number;
  requiresApproval: boolean;
  active: boolean;
  /**
   * When true and the chore has 2+ assignees, each occurrence (day/week) is
   * given to a single child, cycling round-robin through `assigneeIds` so the
   * workload rotates fairly.  When false, every assignee gets the chore each
   * occurrence (the original behaviour).
   */
  rotate?: boolean;
  /**
   * An extra job, offered rather than assigned: never auto-scheduled, and
   * turned into a real chore only when a child claims it from the Extras
   * sheet. See the `!c.bonus` guard in generateInstances - a bonus chore keeps
   * frequency 'once' for the editor's sake, and without that guard the 'once'
   * branch would hand it to every assignee the moment it was created.
   *
   * Deliberately a flag rather than a new ChoreFrequency value: frequency is
   * read by the generator's three-way branch, the editor's options list,
   * resolveWeekDays and the admin label, and welding "is a bonus" to "has no
   * schedule" would rule out a bonus that is only offered at weekends.
   */
  bonus?: boolean;
  /** How many times a day one child may claim it. Undefined means once. */
  bonusLimitPerDay?: number;
  /**
   * A hidden row the app owns rather than the family - the anchor for
   * free-form extras. Kept out of the admin chore list so nobody can edit or
   * delete it. It exists because an instance whose choreId resolves to nothing
   * is worth 0 and reads as needing no approval, which would drop a child's
   * request out of the parent queue silently.
   */
  freeform?: boolean;
  /** Routine this chore belongs to, if any. A dangling id groups as ungrouped. */
  routineId?: string;
  /** Position within its routine. Undefined sorts last, then by title. */
  routineOrder?: number;
  /** FamilyMember id of the parent who created this chore */
  createdBy: string;
  updatedAt: string; // ISO 8601
  /**
   * First local date (YYYY-MM-DD) generation may create an occurrence for:
   * the day the chore was added, or last had its schedule changed. Without
   * it a Mon/Wed/Fri chore added on Wednesday arrived with Monday already
   * overdue (deep audit H4). Undefined for chores saved before this existed,
   * which generate exactly as they always did.
   */
  scheduledFrom?: string;
  /**
   * When a grown-up retired the chore (ISO 8601). A retired chore is off
   * (active: false) and hidden from the chore list, but kept: points and
   * history are derived from its instances, so deleting it used to wipe
   * everything a child had earned from it (deep audit H2).
   */
  retiredAt?: string;
}

/**
 * A named group of chores that belong together - "Morning routine", "Bedtime".
 *
 * A record of its own rather than a free-text key on Chore: a routine needs a
 * name, an icon and an order, and deriving those from its member chores would
 * put the name in N rows (making a rename an N-row write) and leave an empty
 * routine unrepresentable - so a grown-up building one would have nowhere to
 * put the first chore.
 */
export interface Routine {
  id: string;
  title: string;
  /** Emoji shown on the collapsed card, e.g. '🌅'. */
  icon?: string;
  /** Position among routines; lower first, ties broken by title. */
  order: number;
  active: boolean;
  /**
   * Optional time window, local "HH:MM" (24 h). While the clock is inside it
   * the child's screen leads with this routine's next step and a countdown.
   * Both or neither; a routine without a window is grouping only, as before.
   * Optional fields need no schema change: routines are stored whole.
   */
  startTime?: string;
  endTime?: string;
  /** Things to take along, shown with the routine ("Water bottle"). */
  bringItems?: string[];
  createdBy: string;
  updatedAt: string; // ISO 8601
}

export type ChoreInstanceStatus = 'pending' | 'done' | 'overdue' | 'dismissed';

export interface ChoreInstance {
  id: string;
  choreId: string;
  /** ISO 8601 date string (YYYY-MM-DD) */
  dueDate: string;
  /** FamilyMember id of the child responsible for this instance */
  assigneeId: string;
  status: ChoreInstanceStatus;
  completedAt?: string;  // ISO 8601
  approvedAt?: string;   // ISO 8601
  /** FamilyMember id of the parent who approved */
  approvedBy?: string;
  /** Optional note left by the child when marking a chore done */
  completionNote?: string;
  /** Optional feedback left by the parent when approving or dismissing */
  parentNote?: string;
  /**
   * LEGACY: photo proof stored inline as a base64 JPEG data-URL. Database v4
   * moves every inline photo into the `photos` store (see PhotoRecord) and
   * deletes this field; backups v1 to v3 still carry it and are converted on
   * import. New code never writes it. Still read as a fallback, so a photo
   * the migration could not parse is shown rather than lost.
   */
  photoDataUrl?: string;
  /**
   * True when a photo for this instance is in the `photos` store (keyed by
   * this instance's id). The photo itself is loaded only when something shows
   * it, so a history of photos no longer sits in memory (audit P8). It can be
   * true with no photo left, after retention removed it: the UI then shows
   * nothing.
   */
  hasPhoto?: boolean;
  /**
   * When the current photo was saved (ISO 8601). Changes on a retake, so a
   * photo already on screen reloads. Optional: rows saved before it have none.
   */
  photoTakenAt?: string;
  /**
   * Snapshot of the parent chore's point value, title and approval
   * requirement at the moment this instance was generated. Present on
   * instances created after point-snapshotting was added; absent on older
   * instances, which fall back to looking up the live `Chore` record (so an
   * edited chore's point value can retroactively change old history - the
   * exact problem snapshotting exists to prevent going forward).
   */
  pointValue?: number;
  approvalRequired?: boolean;
  choreTitle?: string;
  /**
   * What the chore was worth before a grown-up changed the award while
   * approving it. Written only when the value actually changed, so history can
   * show "5 -> 3" rather than silently displaying a number nobody recognises.
   *
   * The adjusted value itself goes into `pointValue`, not here - see
   * approveInstance in choreStore for why that placement is what keeps every
   * points consumer in agreement without touching any of them.
   */
  awardedBasePoints?: number;
  /**
   * Recorded afterwards for a day the screen was off (see missedDaysPrefs).
   * It is overdue, so it breaks a streak and parents can see it, but it is
   * kept off the child's catch-up list: they never saw this chore to do it.
   */
  missed?: boolean;
  /**
   * A grown-up sent the chore back to be done again (deep audit H12), with an
   * optional note for the child ("the car still has mud on it"). Shown on the
   * child's card while the chore is unfinished; kept afterwards as a record.
   */
  sentBackAt?: string;
  sentBackNote?: string;
  sentBackBy?: string;
}

// ─── Rewards ──────────────────────────────────────────────────────────────────

export type RewardCategory = 'screen-time' | 'treat' | 'outing' | 'privilege' | 'money' | 'other';

/**
 * What a child actually gets.
 *
 * `standard` is every reward KinRook has ever had - a treat, an outing, a
 * privilege - handed over by a grown-up once they approve it. `game-time`
 * grants minutes to the child's Game Time wallet instead, which the app then
 * keeps count of.
 *
 * Undefined means `standard`, so every reward created before game time
 * existed keeps working untouched.
 */
export type RewardKind = 'standard' | 'game-time';

export interface Reward {
  id: string;
  title: string;
  pointCost: number;
  /** Emoji or icon key */
  icon: string;
  active: boolean;
  /** Undefined is treated as 'standard' - see RewardKind. */
  kind?: RewardKind;
  /**
   * Minutes granted when this is approved. Only meaningful for a game-time
   * reward, and snapshotted onto the redemption at request time so that
   * re-pricing the reward later cannot rewrite what a past purchase was worth
   * (the same discipline as pointsSpent and ChoreInstance.pointValue).
   */
  gameMinutes?: number;
  /** Optional detail shown under the title, e.g. house rules for the reward. */
  description?: string;
  /**
   * FamilyMember ids of children this reward is available to. Undefined or
   * an empty array means "every child" - the original, and still default,
   * behaviour. A reward that becomes empty-but-defined (e.g. its only
   * targeted child was removed) is normalised back to undefined rather than
   * being left as an accidental "nobody can redeem this" state.
   */
  memberIds?: string[];
  category?: RewardCategory;
}

export const REWARD_CATEGORIES: { value: RewardCategory; label: string; icon: string }[] = [
  { value: 'screen-time', label: 'Screen Time', icon: '📱' },
  { value: 'treat',       label: 'Treat',       icon: '🍬' },
  { value: 'outing',      label: 'Outing',      icon: '🚗' },
  { value: 'privilege',   label: 'Privilege',   icon: '✨' },
  { value: 'money',       label: 'Money',       icon: '💵' },
  { value: 'other',       label: 'Other',       icon: '⭐' },
];

/**
 * Where a reward request has got to.
 *
 * `refunded` is a grown-up reversing something they already approved. It is
 * deliberately a status of its own rather than a flip back to 'rejected':
 * getLedger counts only 'approved' as spend, so the points return either way,
 * but history has to be able to show that the reward was granted and then
 * given back, rather than silently rewriting the past to say it never
 * happened.
 *
 * There is no 'cancelled'. A child withdrawing a request and a grown-up
 * turning it down leave the child in exactly the same place, and 'rejected'
 * already says it.
 */
export type RedemptionStatus = 'pending' | 'approved' | 'rejected' | 'refunded';

export interface RewardRedemption {
  id: string;
  rewardId: string;
  /** FamilyMember id of the child redeeming */
  memberId: string;
  pointsSpent: number;
  /**
   * Snapshot of the reward's game minutes at request time, for a game-time
   * reward. Editing the reward from 30 minutes to 15 afterwards must not
   * change what this purchase was worth - the same reason pointsSpent is
   * copied here rather than read back off the Reward.
   */
  minutesGranted?: number;
  status: RedemptionStatus;
  requestedAt: string;  // ISO 8601
  resolvedAt?: string;  // ISO 8601
  /** FamilyMember id of the parent who resolved */
  resolvedBy?: string;
  /** When a refund reversed it, and who did that. */
  refundedAt?: string;  // ISO 8601
  refundedBy?: string;
}

/**
 * A child's point ledger.
 *
 * The key rule is that a *pending* reward request reserves its points
 * immediately, rather than only counting once a parent approves it. Without
 * reservations a child could request several different rewards whose combined
 * cost exceeds their balance (each request individually passed an
 * `earned - approvedSpend` affordability check), and the overspend was then
 * silently hidden by clamping the displayed balance at zero.
 *
 * Reservations are funded oldest-request-first. If a child somehow ends up
 * with more pending requests than they can cover - e.g. data created before
 * this rule existed, or points revoked after requesting - the newest requests
 * are left *unfunded* and listed in `unfundedPendingIds`. Approving an
 * unfunded request is what would actually overdraw the balance, so approval
 * flows must refuse those rather than letting them through.
 */
export interface LedgerSummary {
  /**
   * NET points from completed (and, where required, approved) chore instances.
   *
   * "Net" because point deductions are stored as ordinary done instances with
   * a negative pointValue, so they subtract here rather than being tracked
   * separately - which is what lets every points consumer stay unchanged. This
   * figure can therefore be negative; `available` is what is floored at 0.
   */
  earned: number;
  /** Points already spent on approved redemptions. */
  approvedSpend: number;
  /** Points held by funded pending requests, not yet approved. */
  reservedSpend: number;
  /** earned - approvedSpend - reservedSpend, floored at 0. Spendable now. */
  available: number;
  /** Pending request ids that could NOT be covered by the balance. */
  unfundedPendingIds: string[];
}

// ─── Session ──────────────────────────────────────────────────────────────────

/** Stored in localStorage - which child is using the kiosk right now */
export interface ChildSession {
  memberId: string;
  startedAt: string; // ISO 8601
  /**
   * ISO 8601 timestamp of the last recorded interaction, used to expire a
   * session across a reload or an overnight power-off - cases no in-memory
   * timer can see.
   *
   * Deliberately separate from `startedAt`: expiring against session START
   * would kick a child out mid-use simply for having been signed in a while,
   * which is the opposite of what an *inactivity* timeout means. Absent on
   * sessions written before this existed, where callers fall back to
   * `startedAt` - treating those as never-expiring would exempt every
   * already-installed device from the feature permanently.
   */
  lastActiveAt?: string;
}

// ─── Store shapes (convenience re-exports used by Zustand stores) ──────────────

export interface FamilyState {
  members: FamilyMember[];
  activeChildId: string | null;
  isParentUnlocked: boolean;
  /** The grown-up at the settings screen, picked when there are several (audit H11). */
  actingParentId: string | null;
}

export interface ChoreState {
  chores: Chore[];
  instances: ChoreInstance[];
  rewards: Reward[];
  redemptions: RewardRedemption[];
  /**
   * Family-wide "every chore needs a grown-up's approval" default, sitting
   * above each Chore's own requiresApproval flag. Mirrored here from the
   * appConfig key so generateInstances can read it synchronously; see
   * src/lib/approvalPrefs.ts for why it applies going forward only.
   */
  requireApprovalDefault: boolean;
  /**
   * How many days of unfinished chores follow a child around inline. Mirrored
   * here from appConfig because the chore list and the family overview need it
   * synchronously while rendering - loading it in an effect would flash the
   * full seven-day list and then collapse it. See src/lib/carryOver.ts.
   */
  carryOverDays: number;
  /** Whether kids may skip a chore themselves, or only grown-ups. */
  kidCanSkip: boolean;
  /** Offer the bonus-job pool to kids at all. See src/lib/extrasPrefs.ts. */
  extrasEnabled: boolean;
  /** Let kids submit something nobody listed, for a grown-up to value. */
  freeformExtrasEnabled: boolean;
  /** Allow point deductions. Off by default - see src/lib/penaltyPrefs.ts. */
  penaltiesEnabled: boolean;
  /** Record days the screen was off as missed. On by default - see src/lib/missedDaysPrefs.ts. */
  countMissedDays: boolean;
  routines: Routine[];
}

export interface CalendarState {
  sources: CalendarSource[];
  events: Event[];
  lastSyncedAt: string | null;
}

/**
 * A photo-proof image, stored in its own IndexedDB store (database v4) and
 * keyed by the id of the ChoreInstance it belongs to. Raw JPEG bytes, not
 * base64: about a quarter smaller, and kept out of the instance rows so
 * loading chores no longer loads every photo ever taken (audit P8).
 */
export interface PhotoRecord {
  /** The ChoreInstance id this photo proves. */
  id: string;
  /** MIME type, normally image/jpeg. */
  mime: string;
  bytes: ArrayBuffer;
  /** ISO 8601. When the photo was taken; retention counts from here. */
  createdAt: string;
}
