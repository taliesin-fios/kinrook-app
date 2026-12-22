/**
 * backup - shared backup-payload builder + silent weekly auto-backup.
 *
 * The payload format matches the manual Export in Admin → Backup & Transfer,
 * so auto-backup files can be restored through the normal Import flow.
 *
 * Both directions live here on purpose. The version check used to sit inline
 * in AdminScreen while the version number was written here, and they drifted:
 * this file moved to 3 for Game Time while the importer still accepted only
 * 1 and 2, so for months every backup the app wrote - manual or automatic -
 * was rejected by the app's own Import with "Not a valid KinRook backup
 * file." Keeping the writer, the reader and the version list in one module is
 * what makes that drift impossible rather than merely unlikely.
 *
 * Auto-backup only runs inside the Electron kiosk shell, where the preload
 * script exposes `window.kinrookBackup.save(json)`.  In a plain browser the
 * bridge is absent and `maybeAutoBackup` is a no-op - manual export still
 * works everywhere.
 */
import {
  dbGetAll, dbReplaceFamilyData, configGet, configSet, configSetMany, KEYED_STORES, photoGetAll,
  type KeyedStore,
} from '../db/indexedDB';
import type { CalendarSource, ChoreInstance, PhotoRecord } from '../types';
import { base64ToBytes, bytesToBase64, photoFromDataUrl } from './photoBytes';
import { PHOTO_RETENTION_KEY, DEFAULT_PHOTO_RETENTION_DAYS } from './photoPrefs';
import { localDateStr } from './utils';
import { APPROVAL_DEFAULT_CONFIG_KEY } from './approvalPrefs';
import { EGGS_ENABLED_CONFIG_KEY, EGGS_FOUND_CONFIG_KEY } from './eggPrefs';
import { THEME_CONFIG_KEY, DEFAULT_THEME_ID } from './theme';
import { IDLE_TIMEOUT_KEY, DEFAULT_IDLE_MINUTES } from './idleTimeout';
import {
  CARRY_OVER_DAYS_KEY, DEFAULT_CARRY_OVER_DAYS,
  KID_SKIP_KEY, DEFAULT_KID_CAN_SKIP,
} from './carryOver';
import {
  EXTRAS_ENABLED_KEY, DEFAULT_EXTRAS_ENABLED,
  FREEFORM_EXTRAS_ENABLED_KEY, DEFAULT_FREEFORM_EXTRAS_ENABLED,
} from './extrasPrefs';
import { PENALTIES_ENABLED_KEY, DEFAULT_PENALTIES_ENABLED } from './penaltyPrefs';
import { GAME_TIME_ENABLED_KEY, DEFAULT_GAME_TIME_ENABLED } from './gameTime/prefs';
import {
  ALLOWANCE_ENABLED_KEY, DEFAULT_ALLOWANCE_ENABLED,
  ALLOWANCE_POINTS_PER_UNIT_KEY, DEFAULT_POINTS_PER_UNIT,
  ALLOWANCE_CURRENCY_SYMBOL_KEY, DEFAULT_CURRENCY_SYMBOL,
  ALLOWANCE_PAYOUTS_KEY,
} from './allowance';
import { LEADERBOARD_ENABLED_KEY, DEFAULT_LEADERBOARD_ENABLED } from './leaderboard';
import { NOTIFICATIONS_CONFIG_KEY, DEFAULT_NOTIFICATIONS_ENABLED } from './notificationPrefs';
import { CALENDAR_POSITION_KEY, DEFAULT_CALENDAR_POSITION } from './calendarPosition';
import { MISSED_DAYS_KEY, DEFAULT_COUNT_MISSED_DAYS } from './missedDaysPrefs';

/**
 * Every family setting that travels in a backup's `config` block, as a single
 * table both the export and the import read.
 *
 * This used to be two hand-written lists - a `config` object literal in
 * buildBackupPayload and a matching chain of `if (typeof c.x === 'string')`
 * branches in restoreBackupConfig - and they had already drifted: `themeId`
 * was exported but never restored, so every import silently reset the
 * family's theme to Stone & Fog with no error and nothing to notice.
 *
 * Driving both directions off one table makes that class of bug structurally
 * impossible: a new setting is one line here, and it cannot be half-wired.
 * `payloadKey` is the name inside the backup file (kept stable for backward
 * compatibility); `configKey` is the appConfig key it actually lives under.
 */
export const BACKUP_CONFIG_KEYS = [
  { payloadKey: 'themeId',                configKey: THEME_CONFIG_KEY,            fallback: DEFAULT_THEME_ID },
  { payloadKey: 'requireApprovalDefault', configKey: APPROVAL_DEFAULT_CONFIG_KEY, fallback: 'false' },
  { payloadKey: 'easterEggsEnabled',      configKey: EGGS_ENABLED_CONFIG_KEY,     fallback: 'true'  },
  // Which surprises each child has already found, so restoring a backup
  // doesn't make a kid re-discover everything (or re-see hints for eggs
  // they solved months ago).
  { payloadKey: 'easterEggsFound',        configKey: EGGS_FOUND_CONFIG_KEY,       fallback: '{}'    },
  { payloadKey: 'idleTimeoutMinutes',     configKey: IDLE_TIMEOUT_KEY,            fallback: String(DEFAULT_IDLE_MINUTES) },
  { payloadKey: 'carryOverDays',          configKey: CARRY_OVER_DAYS_KEY,         fallback: String(DEFAULT_CARRY_OVER_DAYS) },
  { payloadKey: 'kidCanSkipChores',       configKey: KID_SKIP_KEY,                fallback: String(DEFAULT_KID_CAN_SKIP) },
  { payloadKey: 'extrasEnabled',          configKey: EXTRAS_ENABLED_KEY,          fallback: String(DEFAULT_EXTRAS_ENABLED) },
  { payloadKey: 'freeformExtrasEnabled',  configKey: FREEFORM_EXTRAS_ENABLED_KEY, fallback: String(DEFAULT_FREEFORM_EXTRAS_ENABLED) },
  { payloadKey: 'penaltiesEnabled',       configKey: PENALTIES_ENABLED_KEY,       fallback: String(DEFAULT_PENALTIES_ENABLED) },
  { payloadKey: 'gameTimeEnabled',        configKey: GAME_TIME_ENABLED_KEY,       fallback: String(DEFAULT_GAME_TIME_ENABLED) },
  // The payout log is what "already paid" means: without it a restored
  // family showed every past allowance as owed again (audit H23).
  { payloadKey: 'allowancePayouts',       configKey: ALLOWANCE_PAYOUTS_KEY,       fallback: '[]' },
  { payloadKey: 'allowanceEnabled',       configKey: ALLOWANCE_ENABLED_KEY,       fallback: String(DEFAULT_ALLOWANCE_ENABLED) },
  { payloadKey: 'allowancePointsPerUnit', configKey: ALLOWANCE_POINTS_PER_UNIT_KEY, fallback: String(DEFAULT_POINTS_PER_UNIT) },
  { payloadKey: 'allowanceCurrencySymbol', configKey: ALLOWANCE_CURRENCY_SYMBOL_KEY, fallback: DEFAULT_CURRENCY_SYMBOL },
  { payloadKey: 'leaderboardEnabled',     configKey: LEADERBOARD_ENABLED_KEY,     fallback: String(DEFAULT_LEADERBOARD_ENABLED) },
  { payloadKey: 'notificationsEnabled',   configKey: NOTIFICATIONS_CONFIG_KEY,    fallback: String(DEFAULT_NOTIFICATIONS_ENABLED) },
  { payloadKey: 'calendarPosition',       configKey: CALENDAR_POSITION_KEY,       fallback: DEFAULT_CALENDAR_POSITION },
  { payloadKey: 'countMissedDays',        configKey: MISSED_DAYS_KEY,             fallback: String(DEFAULT_COUNT_MISSED_DAYS) },
  { payloadKey: 'photoRetentionDays',     configKey: PHOTO_RETENTION_KEY,         fallback: String(DEFAULT_PHOTO_RETENTION_DAYS) },
  // Deliberately absent: uiZoom. Zoom suits one screen (a wall kiosk vs a
  // phone), so it stays with the device rather than travelling in a backup.
] as const;

declare global {
  interface Window {
    /** Injected by electron/preload.cjs - absent in a plain browser */
    kinrookBackup?: {
      /** `label` names the file apart; the main process accepts only 'before-import'. */
      save: (json: string, label?: string) => Promise<string>;
    };
  }
}

export const LAST_BACKUP_KEY = 'lastAutoBackupAt';
const BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // weekly

/**
 * The version stamped on every backup this build writes.
 *
 * 1 = original. 2 = routines added. 3 = Game Time added. 4 = photo proof
 * moved out of choreInstances into a top-level `photos` list (base64), which
 * the parent can leave out when exporting.
 *
 * An older file simply has no rows for the newer tables and imports
 * correctly; labelling a file that DOES carry them with an older number would
 * let an older build read it and silently drop them.
 */
export const BACKUP_VERSION = 4;

/**
 * Every version this build can read.
 *
 * BACKUP_VERSION must appear here or the app cannot re-import its own
 * backups - which is exactly the bug this pairing exists to prevent, and
 * tests/backupVersion.test.ts asserts the membership so bumping one without
 * the other fails the suite instead of shipping.
 */
export const SUPPORTED_BACKUP_VERSIONS: readonly number[] = [1, 2, 3, 4];

/** A parsed backup file, after assertValidBackup has vouched for it. */
export interface BackupPayload {
  version: number;
  exportedAt?: string;
  config?: unknown;
  [table: string]: unknown;
}

/**
 * Validate a parsed backup file, or throw with a message a parent can act on.
 *
 * The three failure modes are deliberately distinct. A file from a newer
 * build is not corrupt - it is a file this app is too old to read, and saying
 * so points at the fix ("update, then import again"). Collapsing that into
 * "not a valid backup file" is what made the version-3 bug so alarming: the
 * app called the family's own data invalid.
 */
export function assertValidBackup(parsed: unknown): BackupPayload {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Not a valid KinRook backup file.');
  }
  const p = parsed as Record<string, unknown>;
  if (typeof p.version !== 'number' || !Array.isArray(p.familyMembers)) {
    throw new Error('Not a valid KinRook backup file.');
  }
  if (p.version > BACKUP_VERSION) {
    throw new Error(
      'This backup was made by a newer version of KinRook. Update the app, then import again.'
    );
  }
  if (!SUPPORTED_BACKUP_VERSIONS.includes(p.version)) {
    throw new Error(`This backup uses an unsupported format (version ${p.version}).`);
  }
  // Every table that is present must be a list of rows IndexedDB can key.
  // Caught here, the parent hears about a bad file before being asked to
  // confirm replacing their family with it. Absent tables are fine - an older
  // file has no routines or game time.
  for (const store of KEYED_STORES) {
    const rows = p[store];
    if (rows === undefined) continue;
    const ok = Array.isArray(rows) && rows.every((r) =>
      !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string' &&
      (r as { id: string }).id.length > 0
    );
    if (!ok) throw new Error('Not a valid KinRook backup file.');
    const { label, missing } = ROW_RULES[store];
    // Two rows with one id would both "restore", and IndexedDB would keep
    // only the last - a child or a chore history gone with no error (QA H05).
    if (new Set(rows.map((r) => (r as { id: string }).id)).size !== rows.length) {
      throw damaged(`two ${label}s have the same ID`);
    }
    // A row that is only an id passes the check above but breaks the screens
    // that read it later (QA M01). Only fields the app reads without a guard
    // are required, so an older file that lacks a newer optional field still
    // imports.
    for (const row of rows) {
      const field = missing(row as Row);
      if (field) throw damaged(`a ${label} is missing its ${field}`);
    }
  }
  if (p.photos !== undefined) {
    if (!(Array.isArray(p.photos) && p.photos.every(isBackupPhoto))) {
      throw new Error('Not a valid KinRook backup file.');
    }
    if (new Set(p.photos.map((ph) => ph.id)).size !== p.photos.length) {
      throw damaged('two photos have the same ID');
    }
  }
  return parsed as BackupPayload;
}

type Row = Record<string, unknown>;

function damaged(what: string): Error {
  return new Error(`This backup file is damaged (${what}), so nothing was changed.`);
}

const isText = (v: unknown): boolean => typeof v === 'string';
const isNum = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const isTextList = (v: unknown): boolean => Array.isArray(v) && v.every(isText);

/** The first required field `row` lacks, or null. */
function firstMissing(row: Row, required: Record<string, (v: unknown) => boolean>): string | null {
  for (const [field, ok] of Object.entries(required)) {
    if (!ok(row[field])) return field;
  }
  return null;
}

/**
 * What each table's rows must carry, beyond an id.
 *
 * Deliberately the fields the app dereferences unguarded - `chore.assigneeIds
 * .includes`, a member's role deciding which screen it gets - or adds up
 * ("5" + "5" made a balance of 55), and nothing newer. Requiring every field in the type would reject a family's own older
 * backups, which is worse than the bug this guards against.
 *
 * References between tables (an instance's choreId, a redemption's rewardId)
 * are type-checked but NOT required to resolve: the app already tolerates and
 * cleans up orphans (releaseOrphanedRequests, photoPrune), and a family's
 * real history can hold them, so rejecting the file over one would lock
 * them out of their own backup.
 */
const ROW_RULES: Record<KeyedStore, { label: string; missing: (row: Row) => string | null }> = {
  familyMembers: {
    label: 'family member',
    missing: (r) => firstMissing(r, { name: isText, color: isText, role: (v) => v === 'parent' || v === 'child' }),
  },
  calendarSources: { label: 'calendar', missing: (r) => firstMissing(r, { type: isText }) },
  events: {
    label: 'calendar event',
    missing: (r) => firstMissing(r, { title: isText, start: isText, end: isText, memberIds: isTextList }),
  },
  chores: { label: 'chore', missing: (r) => firstMissing(r, { title: isText, assigneeIds: isTextList, points: isNum }) },
  choreInstances: {
    label: 'chore record',
    missing: (r) => firstMissing(r, {
      choreId: isText, assigneeId: isText, dueDate: isText, status: isText,
      // Absent on rows from before values were snapshotted.
      pointValue: (v) => v === undefined || isNum(v),
    }),
  },
  rewards: { label: 'reward', missing: (r) => firstMissing(r, { title: isText, pointCost: isNum }) },
  rewardRedemptions: {
    label: 'reward request',
    missing: (r) => firstMissing(r, {
      rewardId: isText, memberId: isText, pointsSpent: isNum, status: isText, requestedAt: isText,
    }),
  },
  routines: { label: 'routine', missing: (r) => firstMissing(r, { title: isText }) },
  gameTimeEntries: {
    label: 'game time record',
    missing: (r) => firstMissing(r, { memberId: isText, minutes: isNum, at: isText }),
  },
  gameSessions: {
    label: 'game session',
    missing: (r) => firstMissing(r, {
      memberId: isText, status: isText, startedAt: isText, allottedMin: isNum, consumedSec: isNum,
    }),
  },
};

/**
 * Wipe the family and write a validated backup in its place.
 *
 * Pure IndexedDB work, deliberately free of React and store concerns so it
 * can be unit-tested end to end against the builder above - the round-trip
 * test that would have caught the version drift is only possible because this
 * does not live inside a component. Reloading the zustand stores afterwards
 * is the caller's job.
 *
 * Tables absent from an older file are skipped rather than cleared-and-empty,
 * which is the same thing here because the wipe already ran - a version-1
 * family genuinely had no routines and no game time.
 */
/** A photo as backup v4 carries it: the PhotoRecord with its bytes as base64. */
export interface BackupPhoto {
  id: string;
  mime: string;
  data: string;
  createdAt: string;
}

function isBackupPhoto(v: unknown): v is BackupPhoto {
  const p = v as Partial<BackupPhoto> | null;
  return !!p && typeof p === 'object' &&
    typeof p.id === 'string' && p.id.length > 0 &&
    typeof p.mime === 'string' && typeof p.data === 'string' &&
    typeof p.createdAt === 'string';
}

/**
 * The photos to restore from a backup, and its choreInstances with any inline
 * photo taken out.
 *
 * Backup v4 carries photos in their own list. v1 to v3 carried each photo
 * inline as `photoDataUrl`; those are moved into the photos store on import,
 * exactly as the database upgrade moves them, so an old file and a new one
 * end up stored the same way.
 */
export function splitBackupPhotos(payload: BackupPayload): {
  photos: PhotoRecord[];
  instances: unknown[] | undefined;
  /** Photos the file carried that could not be read, and were left out. */
  skipped: number;
} {
  const photos: PhotoRecord[] = [];
  const unreadable = new Set<string>();
  for (const p of Array.isArray(payload.photos) ? payload.photos : []) {
    if (!isBackupPhoto(p)) continue;
    const photo = readBackupPhoto(p);
    if (photo) photos.push(photo);
    else unreadable.add(p.id);
  }
  const rows = payload.choreInstances;
  if (!Array.isArray(rows)) return { photos, instances: undefined, skipped: unreadable.size };
  const instances = rows.map((row) => {
    const inst = row as ChoreInstance;
    // The chore's photo was in the file but could not be read: stop the
    // record claiming a photo it no longer has (QA M02). Same as exporting
    // without photos, which clears the flag too.
    if (inst.hasPhoto && unreadable.has(inst.id)) {
      const { hasPhoto: _gone, ...rest } = inst;
      return rest;
    }
    if (typeof inst.photoDataUrl !== 'string') return row;
    const photo = photoFromDataUrl(inst.id, inst.photoDataUrl, inst.completedAt ?? `${inst.dueDate}T12:00:00.000Z`);
    if (!photo) return row; // left inline; the UI still shows it
    photos.push(photo);
    const { photoDataUrl: _moved, ...rest } = inst;
    return { ...rest, hasPhoto: true };
  });
  return { photos, instances, skipped: unreadable.size };
}

/**
 * A backup photo as stored bytes, or null when it is not a picture we can
 * show: bad base64, no bytes at all, or a type that is not an image.
 */
function readBackupPhoto(p: BackupPhoto): PhotoRecord | null {
  if (!/^image\/[a-z0-9.+-]+$/i.test(p.mime)) return null;
  try {
    const bytes = base64ToBytes(p.data);
    if (bytes.byteLength === 0) return null;
    return { id: p.id, mime: p.mime.toLowerCase(), bytes, createdAt: p.createdAt };
  } catch {
    return null;
  }
}

/**
 * Things a parent should know BEFORE confirming an import of a file that
 * passed validation - parts of it that will not come across. Empty for a
 * clean file.
 */
export function backupWarnings(payload: BackupPayload): string[] {
  const warnings: string[] = [];
  const { skipped } = splitBackupPhotos(payload);
  if (skipped > 0) {
    warnings.push(
      `${skipped} photo${skipped === 1 ? '' : 's'} in this file could not be read and will be left out. ` +
      'The chores themselves will still be restored.'
    );
  }
  const broken = countBrokenLinks(payload);
  if (broken > 0) {
    warnings.push(
      `${broken} record${broken === 1 ? ' refers' : 's refer'} to a family member or chore that is not in this file. ` +
      'They will be restored, but may not show up. This can happen if the file was damaged or edited.'
    );
  }
  return warnings;
}

/**
 * Records whose member or chore is missing from the file. Deleting a member
 * or a chore removes what points at it (purgeMember,
 * dbDeleteChoreAndInstances), so a file the app wrote has none. Reward links
 * are not counted: requests for a deleted reward are kept by design.
 */
function countBrokenLinks(payload: BackupPayload): number {
  const rows = (store: KeyedStore): Row[] =>
    (Array.isArray(payload[store]) ? payload[store] : []) as Row[];
  const members = new Set(rows('familyMembers').map((m) => m.id));
  const chores = new Set(rows('chores').map((c) => c.id));
  const noMember = (id: unknown) => !members.has(id as string);
  let broken = 0;
  for (const c of rows('chores')) {
    if ((c.assigneeIds as unknown[]).some(noMember)) broken++;
  }
  for (const i of rows('choreInstances')) {
    if (noMember(i.assigneeId) || !chores.has(i.choreId as string)) broken++;
  }
  for (const store of ['rewardRedemptions', 'gameTimeEntries', 'gameSessions'] as const) {
    for (const r of rows(store)) if (noMember(r.memberId)) broken++;
  }
  return broken;
}

/** What a restore actually did, for the message the parent sees afterwards. */
export interface RestoreReport {
  photosRestored: number;
  photosSkipped: number;
}

export async function restoreBackupPayload(input: unknown): Promise<RestoreReport> {
  // Validated here as well as before the confirm prompt, so no caller can
  // reach the wipe with a file that would lose data quietly.
  const payload = assertValidBackup(input);
  // The wipe, every write AND the family's settings happen in one
  // transaction, so a file that fails partway - or a settings write that
  // fails at the end (QA H01) - leaves the current family exactly as it was.
  // See dbReplaceFamilyData. A table absent from an older file (routines
  // before v2, game time before v3) is simply cleared, which is correct: that
  // family had none.
  const tables: Partial<Record<KeyedStore, unknown[]>> = {};
  for (const store of KEYED_STORES) {
    const rows = payload[store];
    if (Array.isArray(rows)) tables[store] = rows;
  }
  const { photos, instances, skipped } = splitBackupPhotos(payload);
  if (instances) tables.choreInstances = instances;
  await dbReplaceFamilyData(tables, photos, backupConfigEntries(payload.config));
  return { photosRestored: photos.length, photosSkipped: skipped };
}

/**
 * Strip connection credentials from a calendar source before it leaves the
 * device in a backup file.
 *
 * Two fields have to go, not one:
 *
 * - `tokenJson` holds OAuth client credentials and refresh tokens.
 * - `url` is a private iCal subscription address, which is itself a bearer
 *   credential. Google calls it a "secret address" and provides a reset
 *   button precisely because anyone holding it can read that calendar
 *   indefinitely with no authentication at all.
 *
 * Backups are designed to leave the device - emailed to yourself, dropped in
 * cloud storage, carried to a new tablet - so neither belongs in one. The
 * record itself is kept (type, label, owner) so an importing family can see
 * which calendars used to be connected, flagged `needsReconnect` so the UI can
 * say that plainly instead of failing later with a confusing sync error.
 */
export function redactCalendarSource(source: CalendarSource): CalendarSource {
  const hadCredential = Boolean(source.tokenJson || source.url);
  const redacted: CalendarSource = { ...source, tokenJson: undefined, url: undefined };
  if (hadCredential) redacted.needsReconnect = true;
  return redacted;
}

export interface BackupOptions {
  /**
   * Carry photo proof (default true). Without it the file is much smaller;
   * restored chores then show no photo, and `hasPhoto` is cleared so nothing
   * looks for one.
   */
  includePhotos?: boolean;
}

/** Build the full backup payload (same shape as the manual export). */
export async function buildBackupPayload(opts: BackupOptions = {}): Promise<BackupPayload> {
  const includePhotos = opts.includePhotos ?? true;
  const [
    familyMembers, chores, choreInstances, rewards, rewardRedemptions,
    events, calendarSources, routines, gameTimeEntries, gameSessions, storedPhotos,
  ] =
    await Promise.all([
      dbGetAll('familyMembers'),
      dbGetAll('chores'),
      dbGetAll('choreInstances'),
      dbGetAll('rewards'),
      dbGetAll('rewardRedemptions'),
      dbGetAll('events'),
      dbGetAll('calendarSources'),
      dbGetAll('routines'),
      dbGetAll('gameTimeEntries'),
      dbGetAll('gameSessions'),
      includePhotos ? photoGetAll() : Promise.resolve([] as PhotoRecord[]),
    ]);

  // Only photos whose chore is in the file: one left behind by a deleted child
  // must not travel into a backup before the clean-up sweep removes it.
  const exportedIds = new Set(choreInstances.map((i) => i.id));
  const photos = storedPhotos.filter((p) => exportedIds.has(p.id));

  const configValues = await Promise.all(
    BACKUP_CONFIG_KEYS.map((k) => configGet(k.configKey))
  );
  const config: Record<string, string> = {};
  BACKUP_CONFIG_KEYS.forEach((k, i) => {
    config[k.payloadKey] = configValues[i] ?? k.fallback;
  });

  return {
    // See BACKUP_VERSION - never a bare literal here, because the number the
    // writer stamps and the list the reader accepts drifting apart is the one
    // failure that makes every backup unimportable.
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    familyMembers,
    chores,
    choreInstances: includePhotos
      ? choreInstances
      : choreInstances.map(({ photoDataUrl: _p, hasPhoto: _h, photoTakenAt: _t, ...rest }) => rest),
    rewards,
    rewardRedemptions,
    routines,
    // A child's game minutes are derived from these two tables exactly as
    // their points are derived from chore instances - so leaving them out of
    // a backup would restore a family whose wallets had silently emptied.
    gameTimeEntries,
    gameSessions,
    events,
    // Calendar sources keep type/label/owner but never their credentials.
    // See redactCalendarSource - this covers the private iCal URL too, not
    // just tokenJson.
    calendarSources: calendarSources.map(redactCalendarSource),
    // Photo proof (v4). Empty when the parent left photos out.
    photosIncluded: includePhotos,
    photos: photos.map((p): BackupPhoto => ({
      id: p.id, mime: p.mime, data: bytesToBase64(p.bytes), createdAt: p.createdAt,
    })),
    config,
  };
}

/**
 * Every family setting a restore writes, as appConfig key -> value.
 *
 * ALL of BACKUP_CONFIG_KEYS, always. A setting the file carries as a string
 * gets that value; one it lacks - an older file, a hand-edited one, a
 * non-string - gets its documented default. Skipping missing keys, as this
 * used to, kept the PREVIOUS household's value: restore family B over family
 * A and B inherited A's allowance payout log and preferences, and carried
 * them into its own next backup (QA H02). A restore replaces the family's
 * tables wholesale; its settings are part of the family and follow suit.
 *
 * Device-level settings (zoom, PIN) are not in BACKUP_CONFIG_KEYS and are
 * never touched. Unknown keys in the file are ignored.
 */
export function backupConfigEntries(config: unknown): Record<string, string> {
  const c = config && typeof config === 'object' ? config as Record<string, unknown> : {};
  const entries: Record<string, string> = {};
  for (const { payloadKey, configKey, fallback } of BACKUP_CONFIG_KEYS) {
    const value = c[payloadKey];
    entries[configKey] = typeof value === 'string' ? value : fallback;
  }
  return entries;
}

/**
 * Re-apply the `config` block of a backup on its own, in one transaction -
 * see backupConfigEntries for what is written. restoreBackupPayload does not
 * call this: it writes the same entries inside the family transaction.
 */
export async function restoreBackupConfig(config: unknown): Promise<void> {
  await configSetMany(backupConfigEntries(config));
}

/** Suggested filename for a backup taken today. */
export function backupFilename(label?: string): string {
  return `kinrook-backup-${localDateStr()}${label ? `-${label}` : ''}.json`;
}

/** Hand a backup to the browser as a file download (the manual Export path). */
export function downloadBackup(payload: BackupPayload, filename: string): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** The label on the safety copy an import takes of the family it replaces. */
export const SAFETY_COPY_LABEL = 'before-import';

export interface SafetyCopyResult {
  /** 'device': written by the desktop app; 'download': handed to the browser. */
  where: 'device' | 'download';
  /** Whether photo proof made it into the copy. */
  photos: boolean;
}

/**
 * Save a full backup of the family on this device, before an import
 * replaces it.
 *
 * A restore is now all-or-nothing, so a failed import can no longer lose
 * data - but a SUCCESSFUL import of the wrong file still replaces the family
 * for good. This copy is the way back from that.
 *
 * Desktop writes it silently next to the weekly backups, named apart so the
 * next weekly backup cannot overwrite it; if the file with photos is refused
 * (the writer's size cap), it is written without photos and says so.
 * Everywhere else it is downloaded like a manual export. Throws if it could
 * not be saved, so the caller can stop the import.
 */
export async function saveSafetyCopy(): Promise<SafetyCopyResult> {
  const payload = await buildBackupPayload();
  const bridge = window.kinrookBackup;
  if (!bridge) {
    downloadBackup(payload, backupFilename(SAFETY_COPY_LABEL));
    return { where: 'download', photos: true };
  }
  try {
    await bridge.save(JSON.stringify(payload, null, 2), SAFETY_COPY_LABEL);
    return { where: 'device', photos: true };
  } catch (err) {
    if (!Array.isArray(payload.photos) || payload.photos.length === 0) throw err;
    const slim = await buildBackupPayload({ includePhotos: false });
    await bridge.save(JSON.stringify(slim, null, 2), SAFETY_COPY_LABEL);
    return { where: 'device', photos: false };
  }
}

/**
 * Write a silent backup to disk via the Electron bridge if the last one is
 * more than a week old.  Never throws; failures are logged and retried on the
 * next boot.  If the file with photos is refused (too large), a backup
 * without photos is written instead.  Skips entirely when there is no family data yet.
 */
export async function maybeAutoBackup(): Promise<void> {
  try {
    const bridge = window.kinrookBackup;
    if (!bridge) return; // plain browser - no disk access

    const last = await configGet(LAST_BACKUP_KEY);
    if (last && Date.now() - new Date(last).getTime() < BACKUP_INTERVAL_MS) return;

    const members = await dbGetAll('familyMembers');
    if (members.length === 0) return; // nothing worth backing up yet

    const payload = await buildBackupPayload();
    try {
      await bridge.save(JSON.stringify(payload, null, 2));
    } catch (err) {
      // The desktop writer refuses files over its size cap (200 MB), which a
      // long photo history can reach. Rather than lose the whole week's backup,
      // save everything else: the family, chores, points and settings matter
      // more than the photo proof. Any other failure gets the same retry.
      if (!Array.isArray(payload.photos) || payload.photos.length === 0) throw err;
      console.warn('Auto-backup with photos failed; saving it without photos:', err);
      const slim = await buildBackupPayload({ includePhotos: false });
      await bridge.save(JSON.stringify(slim, null, 2));
    }
    await configSet(LAST_BACKUP_KEY, new Date().toISOString());
  } catch (err) {
    console.warn('Auto-backup failed (will retry next boot):', err);
  }
}
