import { openDB, deleteDB, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { photoFromDataUrl } from '../lib/photoBytes';
import type {
  FamilyMember,
  CalendarSource,
  Event,
  Chore,
  ChoreInstance,
  Reward,
  RewardRedemption,
  Routine,
  PhotoRecord,
} from '../types';
import type { GameTimeEntry, GameSession } from '../lib/gameTime/types';

// ─── DB Schema ────────────────────────────────────────────────────────────────

const DB_NAME = 'kinrook';

/**
 * Schema version.  Bump this and add a `if (oldVersion < N)` block to the
 * upgrade callback below whenever the schema changes (new store, new index,
 * data reshape).  Adding plain optional fields to stored objects does NOT
 * require a version bump.
 */
export const DB_VERSION = 4;

interface KinRookDB {
  familyMembers: { key: string; value: FamilyMember; keyPath: 'id' };
  calendarSources: { key: string; value: CalendarSource; keyPath: 'id' };
  events: { key: string; value: Event; keyPath: 'id' };
  chores: { key: string; value: Chore; keyPath: 'id' };
  choreInstances: { key: string; value: ChoreInstance; keyPath: 'id' };
  rewards: { key: string; value: Reward; keyPath: 'id' };
  rewardRedemptions: { key: string; value: RewardRedemption; keyPath: 'id' };
  routines: { key: string; value: Routine; keyPath: 'id' };
  gameTimeEntries: { key: string; value: GameTimeEntry; keyPath: 'id' };
  gameSessions: { key: string; value: GameSession; keyPath: 'id' };
  photos: { key: string; value: PhotoRecord; keyPath: 'id' };
  appConfig: { key: string; value: string };
}

// ─── Singleton ────────────────────────────────────────────────────────────────

/**
 * Every family-data store, each keyed by an `id` property on the record. Exported so backup coverage can be pinned against
 * the real schema: tests/backupRoundTrip.test.ts asserts a backup carries one
 * key per store, so adding a store here fails the suite until the backup
 * builder and restorer are both taught about it. That is the structural fix
 * for the class of bug where a new table shipped but silently never travelled.
 */
export const KEYED_STORES = [
  'familyMembers',
  'calendarSources',
  'events',
  'chores',
  'choreInstances',
  'rewards',
  'rewardRedemptions',
  'routines',
  'gameTimeEntries',
  'gameSessions',
] as const;

/**
 * Photo proof (database v4). Deliberately NOT in KEYED_STORES: its rows hold
 * raw bytes, which JSON cannot carry, so backups write photos as their own
 * base64 list (see backup.ts) instead of as a table.
 */
export const PHOTO_STORE = 'photos' as const;

/** Every store this schema expects, including photos and the out-of-line appConfig. */
const ALL_STORES: readonly string[] = [...KEYED_STORES, PHOTO_STORE, 'appConfig'];

/**
 * Create any missing store. Deliberately idempotent and NOT gated on
 * oldVersion, so it doubles as the repair path (see repairIfStoresMissing).
 * Runs inside the versionchange transaction openDB gives us.
 */
function ensureStores(db: IDBPDatabase<KinRookDB>): void {
  for (const name of KEYED_STORES) {
    if (!db.objectStoreNames.contains(name)) {
      db.createObjectStore(name, { keyPath: 'id' });
    }
  }
  if (!db.objectStoreNames.contains(PHOTO_STORE)) {
    db.createObjectStore(PHOTO_STORE, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains('appConfig')) {
    db.createObjectStore('appConfig');
  }
}

function missingStores(db: IDBPDatabase<KinRookDB>): string[] {
  return ALL_STORES.filter((name) => !db.objectStoreNames.contains(name));
}

let _db: IDBPDatabase<KinRookDB> | null = null;
/**
 * The in-flight open, cached alongside the resolved connection.
 *
 * Caching only the resolved `_db` is not enough: callers routinely fire
 * several DB reads concurrently (choreStore.loadAll does Promise.all over four
 * tables on every boot), and with an await between the check and the
 * assignment every one of those calls saw `_db === null` and opened its own
 * connection. Only the last assignment was remembered, so the rest stayed open
 * with no reference to close them. Redundant connections are mostly harmless
 * while reading, but an open connection blocks a version change - so the leak
 * would surface as a permanently stalled upgrade the first time the schema
 * version is bumped.
 */
let _opening: Promise<IDBPDatabase<KinRookDB>> | null = null;

/**
 * Called when this build's own upgrade is waiting on another tab or window
 * that still holds an older connection open. App shows a "close other KinRook
 * windows" note; the default does nothing.
 */
let onUpgradeBlocked: () => void = () => {};

/**
 * Called when another tab or window erased the database. App reloads, which
 * lands this tab on onboarding; the default does nothing.
 */
let onErasedElsewhere: () => void = () => {};
export function onDatabaseErasedElsewhere(handler: () => void): void {
  onErasedElsewhere = handler;
}
export function onDatabaseUpgradeBlocked(handler: () => void): void {
  onUpgradeBlocked = handler;
}

/**
 * Connection lifecycle, shared by every open.
 *
 * `blocking`: another tab - typically a newer build after an update - needs
 * to upgrade the schema, and an open connection here would stall it forever
 * (the kiosk never closes). So close it and forget it. The next database call
 * from this tab reopens, and openOrAdopt adopts the newer version, which is
 * safe because every migration is additive.
 *
 * `terminated`: the browser closed the connection abnormally (storage
 * cleared, disk error). Forget it so the next call reopens instead of using
 * a dead handle.
 */
const lifecycle = {
  blocked: () => onUpgradeBlocked(),
  blocking: (_current: number, blockedVersion: number | null) => {
    try { _db?.close(); } catch { /* already closed */ }
    _db = null;
    // A null target version means another tab is deleting the database
    // ("Erase all data on this device"). Refuse to reopen here too, or this
    // tab's next game-time tick or sync would recreate the database and write
    // part of the erased family back into it; then let App reload this tab.
    if (blockedVersion === null) {
      _erased = true;
      onErasedElsewhere();
    }
  },
  terminated: () => { _db = null; },
};

/**
 * Set once the database has been deleted by "Erase all data on this device".
 * From then until the page reloads, every database call refuses rather than
 * reopening: a game-time tick or calendar sync landing between the delete and
 * the reload would otherwise recreate the database and could write a piece
 * of the erased family back into it.
 */
let _erased = false;

async function getDB(): Promise<IDBPDatabase<KinRookDB>> {
  if (_erased) throw new Error('KinRook data on this device was erased. Reload to start again.');
  if (_db) return _db;
  if (_opening) return _opening;

  _opening = (async () => {
    const db = await repairIfStoresMissing(await openOrAdopt());
    _db = db;
    return db;
  })();

  try {
    return await _opening;
  } finally {
    // Cleared either way: on success `_db` now serves the fast path, and on
    // failure the next call must be free to retry rather than re-await a
    // rejected promise forever (the boot screen's "Try again" depends on it).
    _opening = null;
  }
}

function isVersionError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === 'VersionError';
}

/**
 * Open at the version this build expects - or adopt a newer one if the machine
 * already has it.
 *
 * A DB stamped NEWER than DB_VERSION means the user has downgraded: an older
 * desktop build installed over a newer one, or a stale service worker serving
 * old JS (this app has a history of exactly that - see the black-screen entry
 * in KINROOK_TROUBLESHOOTING.md). IndexedDB refuses to open at a lower version
 * and throws VersionError, which would otherwise be a hard, unexplained boot
 * failure on a machine whose data is perfectly intact.
 *
 * Opening with no version accepts whatever exists. That is safe here because
 * the schema check that follows confirms the stores this build needs are
 * present, and every migration so far is additive - an older build reading a
 * newer schema simply ignores fields it does not know about.
 */
async function openOrAdopt(): Promise<IDBPDatabase<KinRookDB>> {
  try {
    return await openDB<KinRookDB>(DB_NAME, DB_VERSION, {
      ...lifecycle,
      /**
       * Sequential migration scaffold.  Each block upgrades from the version
       * below it, so a user can jump from any old version straight to the
       * latest (IndexedDB runs upgrade once with their current oldVersion).
       *
       * Adding a migration:
       *   1. Bump DB_VERSION above.
       *   2. Append a new `if (oldVersion < N) { ... }` block here.
       *   3. Use `transaction` (third param) for index creation or data
       *      reshaping on existing stores.
       */
      upgrade(db, oldVersion, _newVersion, transaction) {
        if (oldVersion < 1) ensureStores(db);
        // v2 added the routines store. ensureStores is idempotent and creates
        // only what is missing, so re-running it IS the whole migration - no
        // data is reshaped, and a v1 database keeps every row it had.
        if (oldVersion < 2) ensureStores(db);
        // v3 added the two Game Time stores. Additive in the same way: both
        // start empty, every existing row is untouched, and no child's point
        // balance moves - points were never a stored number to migrate.
        if (oldVersion < 3) ensureStores(db);

        // v4 moves photo proof out of choreInstances into its own store
        // (audit P8). The store is created first; then every instance that
        // carries an inline photo has it moved, as bytes, and the field
        // deleted. All in this one versionchange transaction, so a failure
        // leaves the database at v3 exactly as it was.
        if (oldVersion < 4) {
          ensureStores(db);
          // A row whose photo can't be converted (not a data URL, bad
          // base64) keeps its inline photo, which the UI still shows; that
          // is logged, not fatal. A failed IndexedDB request is different:
          // it aborts the whole versionchange (most likely the disk is full,
          // since every photo briefly exists twice), the database stays at
          // v3 untouched, and boot shows its error with a free-space hint.
          if (oldVersion >= 1) {
            moveInlinePhotos(transaction).catch((err) => console.warn('Photo move during upgrade stopped early:', err));
          }
        }

        // Future migrations:
        // if (oldVersion < 5) { ... }
      },
    });
  } catch (err) {
    if (!isVersionError(err)) throw err;
    return await openDB<KinRookDB>(DB_NAME, undefined, lifecycle);
  }
}

/**
 * The v3 -> v4 data move: every choreInstance with an inline `photoDataUrl`
 * gets a PhotoRecord under its own id, `hasPhoto: true`, and loses the field.
 *
 * Runs only IndexedDB requests between awaits, which keeps the versionchange
 * transaction alive until the cursor is done. A photo that is not a base64
 * data-URL is left inline, untouched: the UI still falls back to showing
 * `photoDataUrl`, so an odd row is kept rather than lost.
 */
async function moveInlinePhotos(
  tx: IDBPTransaction<KinRookDB, ArrayLike<StoreNames<KinRookDB>>, 'versionchange'>
): Promise<void> {
  const instances = tx.objectStore('choreInstances');
  const photos = tx.objectStore(PHOTO_STORE);
  let cursor = await instances.openCursor();
  while (cursor) {
    const inst = cursor.value;
    const photo = inst.photoDataUrl ? photoFromDataUrl(inst.id, inst.photoDataUrl, inst.completedAt ?? `${inst.dueDate}T12:00:00.000Z`) : null;
    if (photo) {
      void photos.put(photo);
      const { photoDataUrl: _moved, ...rest } = inst;
      void cursor.update({ ...rest, hasPhoto: true });
    }
    cursor = await cursor.continue();
  }
}

/**
 * Self-heal a database that is at the current version but missing stores.
 *
 * IndexedDB only runs `upgrade` when the version number changes, so a DB
 * stamped v1 with no stores in it is a permanent dead end: every transaction
 * throws `NotFoundError: One of the specified object stores was not found`,
 * and retrying the same boot fails identically forever.
 *
 * That state is reachable in practice. `indexedDB.open('kinrook')` with no
 * version - from a devtools console, another tab, or an extension - creates
 * the database at v1 with zero stores if it does not already exist, and the
 * app then opens it, sees the version it expects, and skips the upgrade. A
 * partially-applied upgrade or storage eviction lands in the same place.
 *
 * The repair reopens at version + 1 purely to get a versionchange transaction,
 * then creates only what is absent. It is NOT destructive: existing stores and
 * their contents are untouched, so a family's data survives. Attempted once -
 * if it does not take, the error propagates to the boot screen rather than
 * looping.
 */
async function repairIfStoresMissing(
  db: IDBPDatabase<KinRookDB>
): Promise<IDBPDatabase<KinRookDB>> {
  const missing = missingStores(db);
  if (missing.length === 0) return db;

  const nextVersion = db.version + 1;
  db.close();

  const repaired = await openDB<KinRookDB>(DB_NAME, nextVersion, {
    ...lifecycle,
    upgrade(upgradeDb) {
      ensureStores(upgradeDb);
    },
  });

  const stillMissing = missingStores(repaired);
  if (stillMissing.length > 0) {
    throw new Error(
      `KinRook's local database is missing: ${stillMissing.join(', ')}. ` +
      'Reopening the app usually fixes this; if it does not, restore from a backup.'
    );
  }
  return repaired;
}

/**
 * Test seam - close and drop the cached connection so a test can simulate a
 * fresh boot against a differently-shaped database. Closing matters: an open
 * connection blocks both deleteDB and any version change.
 */
export function __resetDbSingleton(): void {
  try { _db?.close(); } catch { /* already closed */ }
  _db = null;
  _opening = null;
  _erased = false;
}

/**
 * Delete the whole KinRook database: every family-data store and appConfig
 * (PIN, recovery code, settings, the legacy proUnlocked row) together.
 *
 * Closes this tab's connection first, since an open connection blocks the
 * delete. Another KinRook tab or window closes its own on the resulting
 * versionchange (see `lifecycle.blocking`); if one cannot, `onBlocked` is
 * told so the caller can ask for it to be closed, and the delete finishes
 * once it is. Afterwards the database refuses all use until the page
 * reloads - see `_erased`.
 */
export async function deleteKinRookDatabase(onBlocked?: () => void): Promise<void> {
  _erased = true;
  // A concurrent open must finish before it can be closed.
  try { await _opening; } catch { /* a failed open leaves nothing to close */ }
  try { _db?.close(); } catch { /* already closed */ }
  _db = null;
  _opening = null;
  try {
    await deleteDB(DB_NAME, { blocked: () => onBlocked?.() });
  } catch (err) {
    // Nothing was deleted, so the database is still the family's: let this
    // tab use it again rather than refuse every save until a reload.
    _erased = false;
    throw err;
  }
}

// ─── Per-store typed helpers ──────────────────────────────────────────────────

export async function dbGetAll(store: 'familyMembers'): Promise<FamilyMember[]>;
export async function dbGetAll(store: 'calendarSources'): Promise<CalendarSource[]>;
export async function dbGetAll(store: 'events'): Promise<Event[]>;
export async function dbGetAll(store: 'chores'): Promise<Chore[]>;
export async function dbGetAll(store: 'choreInstances'): Promise<ChoreInstance[]>;
export async function dbGetAll(store: 'rewards'): Promise<Reward[]>;
export async function dbGetAll(store: 'rewardRedemptions'): Promise<RewardRedemption[]>;
export async function dbGetAll(store: 'routines'): Promise<Routine[]>;
export async function dbGetAll(store: 'gameTimeEntries'): Promise<GameTimeEntry[]>;
export async function dbGetAll(store: 'gameSessions'): Promise<GameSession[]>;
export async function dbGetAll(store: string): Promise<unknown[]> {
  const db = await getDB();
  return db.getAll(store as 'familyMembers');
}

export async function dbGet(store: 'familyMembers', id: string): Promise<FamilyMember | undefined>;
export async function dbGet(store: 'calendarSources', id: string): Promise<CalendarSource | undefined>;
export async function dbGet(store: 'events', id: string): Promise<Event | undefined>;
export async function dbGet(store: 'chores', id: string): Promise<Chore | undefined>;
export async function dbGet(store: 'choreInstances', id: string): Promise<ChoreInstance | undefined>;
export async function dbGet(store: 'rewards', id: string): Promise<Reward | undefined>;
export async function dbGet(store: 'rewardRedemptions', id: string): Promise<RewardRedemption | undefined>;
export async function dbGet(store: 'routines', id: string): Promise<Routine | undefined>;
export async function dbGet(store: 'gameTimeEntries', id: string): Promise<GameTimeEntry | undefined>;
export async function dbGet(store: 'gameSessions', id: string): Promise<GameSession | undefined>;
export async function dbGet(store: string, id: string): Promise<unknown> {
  const db = await getDB();
  return db.get(store as 'familyMembers', id);
}

export async function dbPut(store: 'familyMembers', value: FamilyMember): Promise<void>;
export async function dbPut(store: 'calendarSources', value: CalendarSource): Promise<void>;
export async function dbPut(store: 'events', value: Event): Promise<void>;
export async function dbPut(store: 'chores', value: Chore): Promise<void>;
export async function dbPut(store: 'choreInstances', value: ChoreInstance): Promise<void>;
export async function dbPut(store: 'rewards', value: Reward): Promise<void>;
export async function dbPut(store: 'rewardRedemptions', value: RewardRedemption): Promise<void>;
export async function dbPut(store: 'routines', value: Routine): Promise<void>;
export async function dbPut(store: 'gameTimeEntries', value: GameTimeEntry): Promise<void>;
export async function dbPut(store: 'gameSessions', value: GameSession): Promise<void>;
export async function dbPut(store: string, value: unknown): Promise<void> {
  const db = await getDB();
  await db.put(store as 'familyMembers', value as FamilyMember);
}

/**
 * A routine and its step chores in one transaction (starter packs): either
 * both land or neither does, so a failure never leaves an empty routine.
 */
export async function dbPutRoutineWithChores(routine: Routine, chores: Chore[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['routines', 'chores'], 'readwrite');
  await Promise.all([
    tx.objectStore('routines').put(routine),
    ...chores.map((c) => tx.objectStore('chores').put(c)),
    tx.done,
  ]);
}

export async function dbPutMany(store: 'familyMembers', values: FamilyMember[]): Promise<void>;
export async function dbPutMany(store: 'calendarSources', values: CalendarSource[]): Promise<void>;
export async function dbPutMany(store: 'events', values: Event[]): Promise<void>;
export async function dbPutMany(store: 'chores', values: Chore[]): Promise<void>;
export async function dbPutMany(store: 'choreInstances', values: ChoreInstance[]): Promise<void>;
export async function dbPutMany(store: 'rewards', values: Reward[]): Promise<void>;
export async function dbPutMany(store: 'rewardRedemptions', values: RewardRedemption[]): Promise<void>;
export async function dbPutMany(store: 'routines', values: Routine[]): Promise<void>;
export async function dbPutMany(store: 'gameTimeEntries', values: GameTimeEntry[]): Promise<void>;
export async function dbPutMany(store: 'gameSessions', values: GameSession[]): Promise<void>;
export async function dbPutMany(store: string, values: unknown[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(store as 'familyMembers', 'readwrite');
  await Promise.all([
    ...values.map((v) => tx.store.put(v as FamilyMember)),
    tx.done,
  ]);
}

export async function dbDelete(store: 'familyMembers', id: string): Promise<void>;
export async function dbDelete(store: 'calendarSources', id: string): Promise<void>;
export async function dbDelete(store: 'events', id: string): Promise<void>;
export async function dbDelete(store: 'chores', id: string): Promise<void>;
export async function dbDelete(store: 'choreInstances', id: string): Promise<void>;
export async function dbDelete(store: 'rewards', id: string): Promise<void>;
export async function dbDelete(store: 'rewardRedemptions', id: string): Promise<void>;
export async function dbDelete(store: 'routines', id: string): Promise<void>;
export async function dbDelete(store: 'gameTimeEntries', id: string): Promise<void>;
export async function dbDelete(store: 'gameSessions', id: string): Promise<void>;
export async function dbDelete(store: string, id: string): Promise<void> {
  const db = await getDB();
  await db.delete(store as 'familyMembers', id);
}

/**
 * Atomically replace all events for a calendar source: delete `removeIds` that
 * aren't also being re-written, and put the fresh `incoming` set - all inside
 * ONE readwrite transaction on the `events` store.
 *
 * Why this exists: the naive version (Promise.all of independent dbPut/dbDelete
 * calls) opens a separate IndexedDB transaction per operation. An event whose ID
 * is unchanged between syncs then gets a concurrent put AND delete from two
 * different transactions with no ordering guarantee - if the delete's
 * transaction commits after the put's, the event silently vanishes from disk
 * even though it's still in the in-memory Zustand state. A single transaction
 * makes the whole replace atomic and removes that race entirely.
 */
export async function dbReplaceEvents(removeIds: string[], incoming: Event[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('events', 'readwrite');
  const incomingIds = new Set(incoming.map((e) => e.id));
  await Promise.all([
    ...removeIds.filter((id) => !incomingIds.has(id)).map((id) => tx.store.delete(id)),
    ...incoming.map((e) => tx.store.put(e)),
    tx.done,
  ]);
}

/**
 * Apply a finished calendar sync in ONE transaction over the source and its
 * events, deciding from disk whether the source still exists.
 *
 * A sync spends seconds on the network holding a copy of the source it
 * started with. Writing that copy back - as syncSource once did - resurrected
 * a source a parent deleted meanwhile (and its events, and for Google its
 * token), and threw away any edit made during the sync. Here a missing source
 * means nothing is written, and only the sync's own fields (`patch`) are
 * merged into whatever the row holds now.
 *
 * `incoming` replaces the source's events; pass null to record only the patch
 * (a failed sync). Returns the updated source, or null if it was deleted.
 */
export async function dbApplySourceSync(
  sourceId: string,
  incoming: Event[] | null,
  patch: Partial<CalendarSource>,
): Promise<CalendarSource | null> {
  const db = await getDB();
  const tx = db.transaction(['calendarSources', 'events'], 'readwrite');
  const sources = tx.objectStore('calendarSources');
  const events = tx.objectStore('events');
  const current = await sources.get(sourceId);
  if (!current) {
    await tx.done;
    return null;
  }
  const writes: Promise<unknown>[] = [];
  const updated: CalendarSource = { ...current, ...patch };
  try {
    if (incoming) {
      const keep = new Set(incoming.map((e) => e.id));
      for (const e of await events.getAll()) {
        if (e.sourceId === sourceId && !keep.has(e.id)) writes.push(events.delete(e.id));
      }
      for (const e of incoming) writes.push(events.put(e));
    }
    writes.push(sources.put(updated));
  } catch (err) {
    // A synchronous put() throw does not abort the transaction by itself
    // (see dbReplaceFamilyData).
    writes.forEach((w) => w.catch(() => {}));
    tx.done.catch(() => {});
    tx.abort();
    throw err;
  }
  await Promise.all([...writes, tx.done]);
  return updated;
}

/** Delete a calendar source and every event it brought in, in one transaction. */
export async function dbRemoveSource(sourceId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['calendarSources', 'events'], 'readwrite');
  const events = tx.objectStore('events');
  const writes: Promise<unknown>[] = [tx.objectStore('calendarSources').delete(sourceId)];
  for (const e of await events.getAll()) {
    if (e.sourceId === sourceId) writes.push(events.delete(e.id));
  }
  await Promise.all([...writes, tx.done]);
}

/**
 * Remove a departing family member from the calendar, in one transaction:
 * delete the calendar sources they own with every event those brought in,
 * take them off the attendee list of every other event, and delete an event
 * left with no attendees. Returns the sources it deleted, so the caller can
 * withdraw any Google access they held.
 */
export async function dbForgetCalendarMember(memberId: string): Promise<CalendarSource[]> {
  const db = await getDB();
  const tx = db.transaction(['calendarSources', 'events'], 'readwrite');
  const sources = tx.objectStore('calendarSources');
  const events = tx.objectStore('events');
  const removed = (await sources.getAll()).filter((src) => src.ownerId === memberId);
  const removedIds = new Set(removed.map((src) => src.id));
  const writes: Promise<unknown>[] = removed.map((src) => sources.delete(src.id));
  const all: Event[] = await events.getAll();
  for (const e of all) {
    if (e.sourceId && removedIds.has(e.sourceId)) {
      writes.push(events.delete(e.id));
    } else if (e.memberIds.includes(memberId)) {
      const memberIds = e.memberIds.filter((id) => id !== memberId);
      writes.push(memberIds.length > 0 ? events.put({ ...e, memberIds }) : events.delete(e.id));
    }
  }
  await Promise.all([...writes, tx.done]);
  return removed;
}

/**
 * Everything a session decision that needs a BALANCE depends on, read fresh
 * from disk inside the transaction that will write the result.
 */
export interface SessionContext {
  entries: GameTimeEntry[];
  sessions: GameSession[];
}

/** What a decision function asks to be written. `null` means "do nothing". */
export type SessionTransition = { session: GameSession; entry?: GameTimeEntry } | null;

/**
 * The outcome of a transition, whether or not this caller was the one to win.
 *
 * `written` says whether THIS call's decision was committed. `session` is the
 * row as it now stands on disk either way - and that distinction is the point.
 * Returning a bare null conflated "nothing was written" with "nothing was
 * learned", so a tab that lost a race kept showing a session that had already
 * ended, with a wallet to match, and no later call could repair it: every
 * subsequent attempt lost the same race and was told nothing again.
 */
export interface SessionOutcome {
  written: boolean;
  /** Authoritative row, or null if it no longer exists. */
  session: GameSession | null;
  /** The consumption entry belonging to `session`, when it has one. */
  entry?: GameTimeEntry;
}

/** The consumption entry for a session is named after it - see gameTimeStore. */
function consumptionIdFor(sessionId: string): string {
  return `gt-session-${sessionId}`;
}

/**
 * Apply a change to one session, deciding from PERSISTED state.
 *
 * Reads only the row itself. That is deliberate: this runs on the 15-second
 * tick for the life of every live session, and pulling whole tables in to
 * decide "has five seconds passed" is work a family's tablet does thousands of
 * times a day for nothing. Decisions that genuinely need a balance use
 * dbTransitionSessionWithWallet instead.
 *
 * `decide` MUST be synchronous and free of IO. An idb transaction commits the
 * moment you await anything that is not part of it, so an async decision would
 * write into a closed transaction.
 */
export async function dbTransitionSession(
  sessionId: string,
  decide: (current: GameSession) => SessionTransition
): Promise<SessionOutcome> {
  const db = await getDB();
  const tx = db.transaction(['gameSessions', 'gameTimeEntries'], 'readwrite');
  const sessionStore = tx.objectStore('gameSessions');
  const entryStore   = tx.objectStore('gameTimeEntries');

  const current = await sessionStore.get(sessionId);
  if (!current) {
    await tx.done;
    return { written: false, session: null };
  }

  const outcome = decide(current);

  if (!outcome) {
    // Refused - but hand back what is actually on disk, plus the debit that
    // settled it, so a losing tab can put itself right instead of staying
    // wrong forever.
    const entry = current.status === 'completed'
      ? await entryStore.get(consumptionIdFor(current.id))
      : undefined;
    await tx.done;
    return { written: false, session: current, entry };
  }

  await Promise.all([
    sessionStore.put(outcome.session),
    ...(outcome.entry ? [entryStore.put(outcome.entry)] : []),
    tx.done,
  ]);
  return { written: true, session: outcome.session, entry: outcome.entry };
}

/**
 * The same, for a decision that has to weigh the child's minute balance -
 * today only extending a running session. Pays for the wider read because it
 * happens when a grown-up presses a button, not on a timer.
 */
export async function dbTransitionSessionWithWallet(
  sessionId: string,
  decide: (current: GameSession, ctx: SessionContext) => SessionTransition
): Promise<SessionOutcome> {
  const db = await getDB();
  const tx = db.transaction(['gameSessions', 'gameTimeEntries'], 'readwrite');
  const sessionStore = tx.objectStore('gameSessions');
  const entryStore   = tx.objectStore('gameTimeEntries');

  const [current, sessions, entries] = await Promise.all([
    sessionStore.get(sessionId),
    sessionStore.getAll(),
    entryStore.getAll(),
  ]);

  if (!current) {
    await tx.done;
    return { written: false, session: null };
  }

  const outcome = decide(current, { entries, sessions });
  if (!outcome) {
    await tx.done;
    return { written: false, session: current };
  }

  await Promise.all([
    sessionStore.put(outcome.session),
    ...(outcome.entry ? [entryStore.put(outcome.entry)] : []),
    tx.done,
  ]);
  return { written: true, session: outcome.session, entry: outcome.entry };
}

/**
 * Sessions that are still running, according to DISK.
 *
 * The reconcile loop used to take its list from the in-memory store, which
 * meant a tab that had never seen a session could not settle it - and, because
 * the start guard below does read disk, could not start a new one either. The
 * child was simply locked out of their own game time until a reload, with
 * nothing on screen to explain it.
 */
export async function dbLiveSessions(): Promise<GameSession[]> {
  const db = await getDB();
  const all = await db.getAll('gameSessions');
  return all.filter((s) => s.status === 'active' || s.status === 'paused');
}

/**
 * Start a session, but only if the child can actually have one.
 *
 * Two conditions, both checked against persisted state inside the transaction:
 * no session is already running, and the wallet can fund the allotment.
 *
 * When it refuses because one is already running, it returns that session
 * rather than a bare null, so the caller can settle a stale one and try again
 * instead of failing silently.
 *
 * `fund` receives the persisted records and returns the allotment to commit -
 * or 0 to refuse. Synchronous, for the reason given on dbTransitionSession.
 */
export async function dbStartSession(
  session: GameSession,
  fund: (ctx: SessionContext) => number
): Promise<{ session: GameSession | null; blockedBy: GameSession | null }> {
  const db = await getDB();
  const tx = db.transaction(['gameSessions', 'gameTimeEntries'], 'readwrite');
  const sessionStore = tx.objectStore('gameSessions');
  const entryStore   = tx.objectStore('gameTimeEntries');

  const [sessions, entries] = await Promise.all([
    sessionStore.getAll(),
    entryStore.getAll(),
  ]);

  const live = sessions.find(
    (s) => s.memberId === session.memberId && (s.status === 'active' || s.status === 'paused')
  );
  if (live) {
    await tx.done;
    return { session: null, blockedBy: live };
  }

  const allottedMin = fund({ entries, sessions });
  if (allottedMin <= 0) {
    await tx.done;
    return { session: null, blockedBy: null };
  }

  const funded = { ...session, allottedMin };
  await Promise.all([sessionStore.put(funded), tx.done]);
  return { session: funded, blockedBy: null };
}

/**
 * Everything a redemption decision is allowed to depend on - the four stores
 * an affordability check actually reads, plus the minute ledger a game-time
 * reward has to move.
 */
export interface RedemptionContext {
  redemptions: RewardRedemption[];
  entries: GameTimeEntry[];
  sessions: GameSession[];
  instances: ChoreInstance[];
  chores: Chore[];
  rewards: Reward[];
}

/** What a decision function asks to be written. `null` means "do nothing". */
export type RedemptionTransition =
  { redemption: RewardRedemption; entry?: GameTimeEntry } | null;

/**
 * Resolve a reward request - approve, reject or refund - deciding from
 * PERSISTED state, and moving any minutes in the same transaction.
 *
 * Three races closed at once, all the same shape:
 *
 * - Approve racing reject. Both used to read the in-memory row, see 'pending',
 *   and write. Approval committed the +30 minutes, rejection then committed
 *   'rejected' and gave the points back, leaving the child with both.
 * - Two refunds of different purchases racing for one remaining balance. Both
 *   checked `available >= minutes` before either wrote.
 * - A stale tab approving against points another tab had already spent.
 *
 * The span is wide - redemptions, minute entries, sessions, chore instances
 * and chores - because that is genuinely what the decision reads: points come
 * from instances and chores via computeLedger, minutes from entries and
 * sessions via walletFor. Narrowing it would just move the race.
 *
 * `decide` MUST be synchronous - see dbTransitionSession.
 */
export async function dbTransitionRedemption(
  redemptionId: string,
  decide: (current: RewardRedemption, ctx: RedemptionContext) => RedemptionTransition
): Promise<RewardRedemption | null> {
  const db = await getDB();
  const tx = db.transaction(
    ['rewardRedemptions', 'gameTimeEntries', 'gameSessions', 'choreInstances', 'chores', 'rewards'],
    'readwrite'
  );
  const redemptionStore = tx.objectStore('rewardRedemptions');
  const entryStore      = tx.objectStore('gameTimeEntries');

  const [current, redemptions, entries, sessions, instances, chores, rewards] = await Promise.all([
    redemptionStore.get(redemptionId),
    redemptionStore.getAll(),
    entryStore.getAll(),
    tx.objectStore('gameSessions').getAll(),
    tx.objectStore('choreInstances').getAll(),
    tx.objectStore('chores').getAll(),
    tx.objectStore('rewards').getAll(),
  ]);

  if (!current) {
    await tx.done;
    return null;
  }

  const outcome = decide(current, { redemptions, entries, sessions, instances, chores, rewards });
  if (!outcome) {
    await tx.done;
    return null;
  }

  await Promise.all([
    redemptionStore.put(outcome.redemption),
    ...(outcome.entry ? [entryStore.put(outcome.entry)] : []),
    tx.done,
  ]);
  return outcome.redemption;
}

/**
 * Create a reward request, with its terms taken from the PERSISTED catalogue.
 *
 * `requestReward` used to read the reward out of the in-memory store, so a tab
 * holding a stale catalogue would snapshot a price that had already been
 * changed - and because the snapshot is deliberately honoured thereafter,
 * approval then charged the old price in good faith. Snapshotting is meant to
 * protect a request made BEFORE a re-pricing, not to let a stale tab opt out
 * of one made after it.
 *
 * `decide` gets the live catalogue and ledger inputs and returns the request
 * to write, or null to refuse. Synchronous, as ever.
 */
export async function dbCreateRedemption(
  decide: (ctx: RedemptionContext) => RewardRedemption | null
): Promise<RewardRedemption | null> {
  const db = await getDB();
  const tx = db.transaction(
    ['rewardRedemptions', 'gameTimeEntries', 'gameSessions', 'choreInstances', 'chores', 'rewards'],
    'readwrite'
  );

  const [redemptions, entries, sessions, instances, chores, rewards] = await Promise.all([
    tx.objectStore('rewardRedemptions').getAll(),
    tx.objectStore('gameTimeEntries').getAll(),
    tx.objectStore('gameSessions').getAll(),
    tx.objectStore('choreInstances').getAll(),
    tx.objectStore('chores').getAll(),
    tx.objectStore('rewards').getAll(),
  ]);

  const created = decide({ redemptions, entries, sessions, instances, chores, rewards });
  if (!created) {
    await tx.done;
    return null;
  }

  await Promise.all([tx.objectStore('rewardRedemptions').put(created), tx.done]);
  return created;
}

/**
 * Resolve a request whose decision needs nothing but the request itself -
 * rejection. Avoids locking and materialising five tables it never reads.
 */
export async function dbTransitionRedemptionRow(
  redemptionId: string,
  decide: (current: RewardRedemption) => RewardRedemption | null
): Promise<RewardRedemption | null> {
  const db = await getDB();
  const tx = db.transaction('rewardRedemptions', 'readwrite');
  const current = await tx.store.get(redemptionId);
  if (!current) {
    await tx.done;
    return null;
  }
  const next = decide(current);
  if (!next) {
    await tx.done;
    return null;
  }
  await Promise.all([tx.store.put(next), tx.done]);
  return next;
}

/**
 * Read one chore instance and write its successor in ONE transaction - the
 * chore-side counterpart of dbTransitionRedemptionRow. `decide` sees the row
 * as it is on disk and must be synchronous (an idb transaction commits the
 * moment you await anything outside it); returning null writes nothing.
 * Returns what was written, or null.
 */
export async function dbTransitionInstance(
  instanceId: string,
  decide: (current: ChoreInstance) => ChoreInstance | null
): Promise<ChoreInstance | null> {
  const db = await getDB();
  const tx = db.transaction('choreInstances', 'readwrite');
  const current = await tx.store.get(instanceId);
  const next = current ? decide(current) : null;
  if (!next) {
    await tx.done;
    return null;
  }
  await Promise.all([tx.store.put(next), tx.done]);
  return next;
}

/**
 * Apply one run of chore generation in ONE transaction, deciding from disk.
 *
 * generateInstances plans from the in-memory list, which can be stale: a
 * second tab open since the morning, or a child's tap landing while the
 * midnight sweep runs. Writing that plan blindly reset a finished chore to
 * overdue - for good, since disk is what the next reload reads (deep audit
 * H5). Here a status change is written only if the row is still in the
 * status the plan saw (`from`), and a new row never replaces one already on
 * disk. A new row is also dropped if its stored chore has since been deleted,
 * switched off or taken from that child: a stale tab would otherwise create
 * records pointing at nothing. Returns every row as it stands after the transaction, for the store
 * to adopt by id.
 */
export async function dbApplyGeneration(
  adds: ChoreInstance[],
  updates: { from: ChoreInstance['status']; next: ChoreInstance }[],
): Promise<ChoreInstance[]> {
  const db = await getDB();
  const tx = db.transaction(['choreInstances', 'chores'], 'readwrite');
  const store = tx.objectStore('choreInstances');
  const ids = [...adds.map((a) => a.id), ...updates.map((u) => u.next.id)];
  const [chores, current] = await Promise.all([
    tx.objectStore('chores').getAll(),
    Promise.all(ids.map((id) => store.get(id))),
  ]);
  const choreById = new Map(chores.map((c) => [c.id, c]));
  const onDisk = new Map(ids.map((id, n) => [id, current[n]]));
  const result: ChoreInstance[] = [];
  const writes: Promise<unknown>[] = [];
  for (const add of adds) {
    const existing = onDisk.get(add.id);
    if (existing) { result.push(existing); continue; }
    const chore = choreById.get(add.choreId);
    if (!chore?.active || !chore.assigneeIds.includes(add.assigneeId)) continue;
    writes.push(store.put(add));
    onDisk.set(add.id, add);
    result.push(add);
  }
  for (const { from, next } of updates) {
    const existing = onDisk.get(next.id);
    if (!existing) continue;                       // deleted meanwhile: leave it gone
    if (existing.status !== from) { result.push(existing); continue; }
    writes.push(store.put(next));
    result.push(next);
  }
  await Promise.all([...writes, tx.done]);
  return result;
}

/**
 * Delete a chore and every instance of it, in one transaction. Only for a
 * chore with no history worth keeping - see choreStore.retireChore.
 */
export async function dbDeleteChoreAndInstances(choreId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['chores', 'choreInstances'], 'readwrite');
  const instances = tx.objectStore('choreInstances');
  const all: ChoreInstance[] = await instances.getAll();
  await Promise.all([
    tx.objectStore('chores').delete(choreId),
    ...all.filter((i) => i.choreId === choreId).map((i) => instances.delete(i.id)),
    tx.done,
  ]);
}

/**
 * Plan changes to chore instances from the STORED rows and write them, in one
 * transaction. `plan` must be synchronous. Planning from a tab's memory
 * instead put its stale copy back over work finished and approved in another
 * tab. Returns every row as it stands afterwards, for the store to adopt.
 */
export async function dbReconcileInstances(
  plan: (stored: ChoreInstance[], chores: Chore[]) => { puts: ChoreInstance[]; deleteIds: string[] },
): Promise<ChoreInstance[]> {
  const db = await getDB();
  const tx = db.transaction(['choreInstances', 'chores'], 'readwrite');
  const store = tx.objectStore('choreInstances');
  const [stored, chores] = await Promise.all([store.getAll(), tx.objectStore('chores').getAll()]);
  const { puts, deleteIds } = plan(stored, chores);
  await Promise.all([
    ...puts.map((i) => store.put(i)),
    ...deleteIds.map((id) => store.delete(id)),
    tx.done,
  ]);
  const gone = new Set(deleteIds);
  const byId = new Map(puts.map((p) => [p.id, p]));
  return stored.filter((i) => !gone.has(i.id)).map((i) => byId.get(i.id) ?? i);
}

/** The stored records a child's points balance is worked out from. */
export interface LedgerRows {
  instances: ChoreInstance[];
  chores: Chore[];
  redemptions: RewardRedemption[];
}

/**
 * Add a chore instance decided from the stored balance, in one transaction.
 * `decide` must be synchronous; returning null writes nothing. Returns the
 * row written, if any, and the rows it was decided from. `parent` is the chore
 * the row hangs off, stored with it if it is not there yet - and only then, so
 * a refusal leaves nothing behind.
 */
export async function dbCreateInstance(
  decide: (ctx: LedgerRows) => ChoreInstance | null,
  parent: Chore,
): Promise<{ created: ChoreInstance | null; ctx: LedgerRows }> {
  const db = await getDB();
  const tx = db.transaction(['choreInstances', 'chores', 'rewardRedemptions'], 'readwrite');
  const [instances, chores, redemptions] = await Promise.all([
    tx.objectStore('choreInstances').getAll(),
    tx.objectStore('chores').getAll(),
    tx.objectStore('rewardRedemptions').getAll(),
  ]);
  const ctx = { instances, chores, redemptions };
  const created = decide(ctx);
  const addParent = created !== null && !chores.some((c: Chore) => c.id === parent.id);
  await Promise.all([
    ...(created ? [tx.objectStore('choreInstances').put(created)] : []),
    ...(addParent ? [tx.objectStore('chores').put(parent)] : []),
    tx.done,
  ]);
  if (addParent) ctx.chores = [...chores, parent];
  return { created, ctx };
}

/**
 * Remove everything stored for one member, in ONE transaction: their chore
 * instances with the photos, reward requests and game time, and their place
 * on chores and rewards. Found by scanning the stored rows, not a tab's
 * memory, which may not know about all of them. Returns the chore and reward
 * tables as they stand afterwards.
 *
 * A chore left with nobody is kept, so parents can re-assign it. A reward
 * left with nobody goes back to undefined ("everyone") rather than becoming
 * an accidental "nobody can redeem this".
 */
export async function dbPurgeMember(memberId: string): Promise<{ chores: Chore[]; rewards: Reward[] }> {
  const db = await getDB();
  const tx = db.transaction(
    ['choreInstances', PHOTO_STORE, 'rewardRedemptions', 'chores', 'rewards', 'gameTimeEntries', 'gameSessions'],
    'readwrite',
  );
  const [instances, redemptions, entries, sessions, storedChores, storedRewards] = await Promise.all([
    tx.objectStore('choreInstances').getAll(),
    tx.objectStore('rewardRedemptions').getAll(),
    tx.objectStore('gameTimeEntries').getAll(),
    tx.objectStore('gameSessions').getAll(),
    tx.objectStore('chores').getAll(),
    tx.objectStore('rewards').getAll(),
  ]);
  const writes: Promise<unknown>[] = [];
  for (const i of instances.filter((x) => x.assigneeId === memberId)) {
    writes.push(tx.objectStore('choreInstances').delete(i.id), tx.objectStore(PHOTO_STORE).delete(i.id));
  }
  for (const r of redemptions) if (r.memberId === memberId) writes.push(tx.objectStore('rewardRedemptions').delete(r.id));
  for (const e of entries) if (e.memberId === memberId) writes.push(tx.objectStore('gameTimeEntries').delete(e.id));
  for (const s of sessions) if (s.memberId === memberId) writes.push(tx.objectStore('gameSessions').delete(s.id));

  const chores = (storedChores as Chore[]).map((c) => {
    if (!c.assigneeIds.includes(memberId)) return c;
    const next = { ...c, assigneeIds: c.assigneeIds.filter((id) => id !== memberId) };
    writes.push(tx.objectStore('chores').put(next));
    return next;
  });
  const rewards = (storedRewards as Reward[]).map((r) => {
    if (!r.memberIds?.includes(memberId)) return r;
    const remaining = r.memberIds.filter((id) => id !== memberId);
    const next = { ...r, memberIds: remaining.length > 0 ? remaining : undefined };
    writes.push(tx.objectStore('rewards').put(next));
    return next;
  });
  await Promise.all([...writes, tx.done]);
  return { chores, rewards };
}

/**
 * Take a member off every chore and reward, as when a child becomes a grown-up
 * (audit H24). Unlike dbPurgeMember it keeps their record: finished chores,
 * rewards and game time stay, so nothing in their history changes. Only
 * chores still waiting to be done go, since nobody would see or tick them.
 * One transaction, so a failure leaves them fully assigned, never half.
 */
export async function dbUnassignMember(memberId: string): Promise<{ chores: Chore[]; rewards: Reward[]; removedInstanceIds: string[] }> {
  const db = await getDB();
  const tx = db.transaction(['choreInstances', PHOTO_STORE, 'chores', 'rewards'], 'readwrite');
  const [instances, storedChores, storedRewards] = await Promise.all([
    tx.objectStore('choreInstances').getAll(),
    tx.objectStore('chores').getAll(),
    tx.objectStore('rewards').getAll(),
  ]);
  const writes: Promise<unknown>[] = [];
  const removedInstanceIds: string[] = [];
  for (const i of instances) {
    if (i.assigneeId !== memberId || (i.status !== 'pending' && i.status !== 'overdue')) continue;
    removedInstanceIds.push(i.id);
    writes.push(tx.objectStore('choreInstances').delete(i.id), tx.objectStore(PHOTO_STORE).delete(i.id));
  }
  const chores = (storedChores as Chore[]).map((c) => {
    if (!c.assigneeIds.includes(memberId)) return c;
    const next = { ...c, assigneeIds: c.assigneeIds.filter((id) => id !== memberId) };
    writes.push(tx.objectStore('chores').put(next));
    return next;
  });
  const rewards = (storedRewards as Reward[]).map((r) => {
    if (!r.memberIds?.includes(memberId)) return r;
    const remaining = r.memberIds.filter((id) => id !== memberId);
    const next = { ...r, memberIds: remaining.length > 0 ? remaining : undefined };
    writes.push(tx.objectStore('rewards').put(next));
    return next;
  });
  await Promise.all([...writes, tx.done]);
  return { chores, rewards, removedInstanceIds };
}

export async function dbClear(store: 'familyMembers'): Promise<void>;
export async function dbClear(store: 'calendarSources'): Promise<void>;
export async function dbClear(store: 'events'): Promise<void>;
export async function dbClear(store: 'chores'): Promise<void>;
export async function dbClear(store: 'choreInstances'): Promise<void>;
export async function dbClear(store: 'rewards'): Promise<void>;
export async function dbClear(store: 'rewardRedemptions'): Promise<void>;
export async function dbClear(store: 'routines'): Promise<void>;
export async function dbClear(store: 'gameTimeEntries'): Promise<void>;
export async function dbClear(store: 'gameSessions'): Promise<void>;
export async function dbClear(store: string): Promise<void> {
  const db = await getDB();
  await db.clear(store as 'familyMembers');
}

/**
 * Wipe every store that holds family data - i.e. all of KEYED_STORES, which is
 * the same list the upgrade handler creates. appConfig is deliberately left
 * alone: it holds device-level settings (zoom, theme, PIN) that outlive a
 * given family.
 *
 * Reset-to-sample (seeds.ts) and backup import both use dbReplaceFamilyData
 * below, which clears the same KEYED_STORES list - so a store added in a
 * future DB_VERSION cannot be forgotten by either, which is exactly how
 * `routines` came to survive a reset.
 */
export async function dbClearFamilyData(): Promise<void> {
  // One transaction over every store rather than a Promise.all of separate
  // dbClear calls. Two reasons: a wipe that fails halfway leaves a family
  // half-deleted with no way back, and mapping over KEYED_STORES cannot type
  // against dbClear's per-store overloads - the union of store names matches
  // none of them individually, so it fails to compile.
  const db = await getDB();
  // Photos go too: they belong to the family being cleared, and the sample
  // family's fixed instance ids would otherwise keep a stranger's pictures
  // attached (and in every export).
  const tx = db.transaction([...KEYED_STORES, PHOTO_STORE], 'readwrite');
  await Promise.all([
    ...KEYED_STORES.map((store) => tx.objectStore(store).clear()),
    tx.objectStore(PHOTO_STORE).clear(),
    tx.done,
  ]);
}

export type KeyedStore = (typeof KEYED_STORES)[number];

/**
 * Replace the whole family with `tables` - the backup import path.
 *
 * The wipe and every write share ONE transaction, so a row IndexedDB refuses
 * (no `id`, say) aborts the lot and the family on the device is untouched.
 * The import used to wipe in one transaction and write in ten more, so a bad
 * file committed the wipe and then failed, leaving half a family or none.
 *
 * Every store is cleared, including ones `tables` does not mention: this is a
 * replacement, not a merge, and an older backup genuinely had no rows there.
 */
export async function dbReplaceFamilyData(
  tables: Partial<Record<KeyedStore, unknown[]>>,
  photos: readonly PhotoRecord[] = [],
  /**
   * appConfig entries to write in the same transaction - the family's
   * settings. They used to be written afterwards in transactions of their
   * own, so a settings write that failed (a full disk, say) reported an
   * error AFTER the previous family had already been replaced. Keys not
   * listed here are left alone: device settings such as zoom and the PIN
   * are not part of a family.
   */
  config: Readonly<Record<string, string>> = {},
): Promise<void> {
  const db = await getDB();
  // Photos are replaced in the same transaction: the old family's photos are
  // keyed by the old family's instance ids and must not outlive them.
  const tx = db.transaction([...KEYED_STORES, PHOTO_STORE, 'appConfig'], 'readwrite');
  const writes: Promise<unknown>[] = [];
  try {
    for (const store of KEYED_STORES) {
      const os = tx.objectStore(store);
      writes.push(os.clear());
      // put() throws SYNCHRONOUSLY for a row it cannot key, and a synchronous
      // throw does not abort the transaction - the clears queued above would
      // still commit. Hence the explicit abort below.
      for (const row of tables[store] ?? []) writes.push(os.put(row as never));
    }
    const photoStore = tx.objectStore(PHOTO_STORE);
    writes.push(photoStore.clear());
    for (const photo of photos) writes.push(photoStore.put(photo));
    const configStore = tx.objectStore('appConfig');
    for (const [key, value] of Object.entries(config)) writes.push(configStore.put(value, key));
  } catch (err) {
    // Swallow the already-queued requests' rejections; `err` is the story.
    writes.forEach((p) => p.catch(() => {}));
    tx.done.catch(() => {});
    tx.abort();
    throw err;
  }
  await Promise.all([...writes, tx.done]);
}

// ─── Photos (database v4) ─────────────────────────────────────────────────────

export async function photoPut(photo: PhotoRecord): Promise<void> {
  const db = await getDB();
  await db.put(PHOTO_STORE, photo);
}

export async function photoGet(id: string): Promise<PhotoRecord | undefined> {
  const db = await getDB();
  return db.get(PHOTO_STORE, id);
}

export async function photoDelete(id: string): Promise<void> {
  const db = await getDB();
  await db.delete(PHOTO_STORE, id);
}

export async function photoGetAll(): Promise<PhotoRecord[]> {
  const db = await getDB();
  return db.getAll(PHOTO_STORE);
}

/** How many photos are stored and their total size in bytes. */
export async function photoStats(): Promise<{ count: number; bytes: number }> {
  const db = await getDB();
  let count = 0;
  let bytes = 0;
  let cursor = await db.transaction(PHOTO_STORE).store.openCursor();
  while (cursor) {
    count += 1;
    bytes += cursor.value.bytes?.byteLength ?? 0;
    cursor = await cursor.continue();
  }
  return { count, bytes };
}

/**
 * Delete photos taken before `cutoffIso` (none when it is undefined), and any
 * photo whose instance no longer exists. Returns how many were deleted.
 * Instances keep `hasPhoto`; the UI shows nothing for a photo that is gone.
 */
export async function photoPrune(
  cutoffIso: string | undefined,
  liveInstanceIds: ReadonlySet<string>,
  opts: {
    /** Never removed for age: e.g. photos still waiting for a grown-up's approval. */
    keepIds?: ReadonlySet<string>;
    /**
     * Photos created at or after this time are never treated as orphans. A
     * photo is saved just before its chore instance, and the live-id list is
     * read in an earlier transaction, so a photo taken while the clean-up runs
     * would otherwise look orphaned and be deleted.
     */
    orphanGraceIso?: string;
  } = {},
): Promise<number> {
  const db = await getDB();
  const tx = db.transaction(PHOTO_STORE, 'readwrite');
  let removed = 0;
  let cursor = await tx.store.openCursor();
  while (cursor) {
    const p = cursor.value;
    const expired = cutoffIso !== undefined && p.createdAt < cutoffIso && !opts.keepIds?.has(p.id);
    const orphan = !liveInstanceIds.has(p.id)
      && !(opts.orphanGraceIso !== undefined && p.createdAt >= opts.orphanGraceIso);
    if (expired || orphan) {
      void cursor.delete();
      removed += 1;
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return removed;
}

// ─── appConfig (string key/value) ─────────────────────────────────────────────

export async function configGet(key: string): Promise<string | undefined> {
  const db = await getDB();
  const tx = db.transaction('appConfig', 'readonly');
  const val = await tx.store.get(key);
  return val as string | undefined;
}

export async function configSet(key: string, value: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('appConfig', 'readwrite');
  // Awaited together: a write that fails rejects both, and awaiting them one
  // after the other left tx.done's rejection unhandled.
  await Promise.all([tx.store.put(value, key), tx.done]);
}

/** Write several appConfig entries in one transaction: all of them or none. */
export async function configSetMany(entries: Readonly<Record<string, string>>): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('appConfig', 'readwrite');
  await Promise.all([
    ...Object.entries(entries).map(([key, value]) => tx.store.put(value, key)),
    tx.done,
  ]);
}

/**
 * Read, change and write one appConfig entry as a single transaction.
 *
 * A configGet followed by a configSet is two transactions with a gap between
 * them, and two callers in that gap both read the same old value - the later
 * write then erases the earlier one. That is how simultaneous allowance
 * payouts lost records (QA H03). IndexedDB runs overlapping readwrite
 * transactions one after another, so doing the read inside the writing
 * transaction closes the gap.
 *
 * `update` must be synchronous: awaiting anything other than this
 * transaction's own requests would let it auto-commit early. Returning null
 * leaves the entry as it was. Resolves with the value stored afterwards.
 */
export async function configUpdate(
  key: string,
  update: (current: string | undefined) => string | null,
): Promise<string | undefined> {
  const db = await getDB();
  const tx = db.transaction('appConfig', 'readwrite');
  // Watched from the start: if anything below fails, tx.done rejects too,
  // and that second rejection must not surface as an unhandled one.
  const done = tx.done;
  done.catch(() => {});
  const current = (await tx.store.get(key)) as string | undefined;
  const next = update(current);
  if (next !== null) await tx.store.put(next, key);
  await done;
  return next ?? current;
}

export async function configDelete(key: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('appConfig', 'readwrite');
  await tx.store.delete(key);
  await tx.done;
}

// ─── Legacy Zustand snapshot cleanup ───────────────────────────────────────────
//
// familyStore/choreStore/calendarStore used to be wrapped in Zustand's
// persist() middleware, which mirrored each store's entire state into
// appConfig under keys like `zustand:family-store`. That's been removed (see
// the comment above each store) in favor of the normalized tables being the
// sole source of truth. Existing devices that ran the old code still have
// these orphaned blobs sitting in appConfig; this sweeps them out. It is pure
// cleanup - the tables were always the authoritative read source, even when
// persist() was active, so there is nothing to "recover" from these blobs.
const LEGACY_ZUSTAND_KEYS = ['zustand:family-store', 'zustand:chore-store', 'zustand:calendar-store'];

export async function cleanupLegacyZustandSnapshots(): Promise<void> {
  try {
    const db = await getDB();
    const tx = db.transaction('appConfig', 'readwrite');
    await Promise.all([
      ...LEGACY_ZUSTAND_KEYS.map((k) => tx.store.delete(k)),
      tx.done,
    ]);
  } catch {
    // Best-effort - leaving an orphaned blob behind is harmless, it's just
    // never read anymore.
  }
}

// ─── Legacy Google credential purge ────────────────────────────────────────
//
// The old "paste your own OAuth client ID/secret" model stored a real client
// secret and a plain refresh token in tokenJson on the device. The broker
// model (src/lib/calendarProviders/google.ts, workers/google-auth) stores only
// a refresh token sealed by the broker, marked `v: 2`.
//
// This decides by CONTENT, on every boot, rather than once per device behind
// a flag. The first version was a one-shot, but the old paste-a-secret UI was
// still shipping after it ran - so a family who reconnected afterwards got a
// fresh plaintext secret stored and never purged. Checking the shape is
// idempotent and can never touch a broker-model credential.
function isBrokerToken(tokenJson: string): boolean {
  try {
    const td = JSON.parse(tokenJson) as { v?: unknown; sealedRefresh?: unknown };
    return td.v === 2 && typeof td.sealedRefresh === 'string';
  } catch {
    return false;
  }
}

export async function purgeLegacyGoogleCredentials(): Promise<void> {
  try {
    const db = await getDB();
    const legacy = (await db.getAll('calendarSources'))
      .filter((s) => s.type === 'google' && s.tokenJson && !isBrokerToken(s.tokenJson));
    if (legacy.length === 0) return;
    const tx = db.transaction('calendarSources', 'readwrite');
    await Promise.all([
      ...legacy.map((s) => tx.store.put({ ...s, tokenJson: undefined, needsReconnect: true })),
      tx.done,
    ]);
  } catch {
    // Best-effort - the credential stays until the next boot tries again, and
    // google.ts refuses to use a non-broker token in the meantime anyway.
  }
}
