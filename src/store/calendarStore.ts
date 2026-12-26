import { create } from 'zustand';
import { dbGetAll, dbPut, dbDelete, dbReplaceEvents, dbApplySourceSync, dbRemoveSource, dbForgetCalendarMember } from '../db/indexedDB';
import type { CalendarState, CalendarSource, Event } from '../types';
import { fetchGoogleEvents, disconnectGoogle, GoogleReconnectError } from '../lib/calendarProviders/google';
import { fetchICalEvents } from '../lib/calendarProviders/ical';

interface CalendarActions {
  loadAll: () => Promise<void>;

  // Sources
  addSource: (source: CalendarSource) => Promise<void>;
  updateSource: (source: CalendarSource) => Promise<void>;
  removeSource: (id: string) => Promise<void>;
  /** A family member is being deleted: drop their calendars and attendance. */
  forgetMember: (memberId: string) => Promise<void>;

  // Events
  addEvent: (event: Event) => Promise<void>;
  updateEvent: (event: Event) => Promise<void>;
  removeEvent: (id: string) => Promise<void>;

  /** Replace all events belonging to a given source (used after sync) */
  replaceSourceEvents: (sourceId: string, events: Event[]) => Promise<void>;

  /** Return events for a given date range, optionally filtered by memberIds */
  getEventsInRange: (start: Date, end: Date, memberIds?: string[]) => Event[];

  markSynced: () => void;

  /** Sync a single source; updates lastSyncedAt / lastSyncError on the source */
  syncSource: (source: CalendarSource) => Promise<void>;

  /** Sync all sources sequentially */
  syncAll: () => Promise<void>;
}

// Not Zustand-persisted - see the comment above useChoreStore in choreStore.ts
// for why. `lastSyncedAt` here is a global "any source ever synced" flag with
// no UI reader (per-source src.lastSyncedAt on CalendarSource IS durable via
// dbPut and is what Admin actually displays), so it's fine as plain in-memory
// state that resets to null on reload.
/**
 * Events overlapping [start, end), optionally only those attended by one of
 * `memberIds`. Pure, so a component can run it over the `events` it
 * subscribes to (see useEventsInRange) rather than through the store getter.
 */
export function eventsInRange(events: Event[], start: Date, end: Date, memberIds?: string[]): Event[] {
  return events.filter((e) => {
    // All-day events store date-only strings (e.g. "2026-05-08").
    // A bare date string parses as UTC midnight, which in negative-offset
    // timezones falls on the *previous* calendar day.  Appending T00:00:00
    // forces local-midnight parsing so range checks are timezone-correct.
    const localise = (s: string) =>
      e.allDay && s.length === 10 ? s + 'T00:00:00' : s;
    const eventStart = new Date(localise(e.start));
    const eventEnd   = new Date(localise(e.end));
    const inRange    = eventStart < end && eventEnd > start;
    if (!inRange) return false;
    if (memberIds && memberIds.length > 0) {
      return e.memberIds.some((id) => memberIds.includes(id));
    }
    return true;
  });
}

/** The syncAll run in progress, if any - see syncAll. */
let syncAllInFlight: Promise<void> | null = null;

export const useCalendarStore = create<CalendarState & CalendarActions>()(
  (set, get) => ({
      sources: [],
      events: [],
      lastSyncedAt: null,

      loadAll: async () => {
        const [sources, events] = await Promise.all([
          dbGetAll('calendarSources'),
          dbGetAll('events'),
        ]);
        set({ sources, events });
      },

      // ── Sources ───────────────────────────────────────────────────────────

      addSource: async (source) => {
        await dbPut('calendarSources', source);
        set((s) => ({ sources: [...s.sources, source] }));
      },

      updateSource: async (source) => {
        await dbPut('calendarSources', source);
        set((s) => ({
          sources: s.sources.map((src) => (src.id === source.id ? source : src)),
        }));
      },

      removeSource: async (id) => {
        // Tell Google too, so removing the calendar actually withdraws
        // KinRook's access rather than just forgetting the token. Best effort
        // and not awaited in a way that can block the delete.
        const removed = get().sources.find((s) => s.id === id);
        if (removed?.type === 'google') void disconnectGoogle(removed);
        // The source and its events go in one transaction, chosen from disk.
        await dbRemoveSource(id);
        set((s) => ({
          sources: s.sources.filter((src) => src.id !== id),
          events:  s.events.filter((e) => e.sourceId !== id),
        }));
      },

      forgetMember: async (memberId) => {
        const removed = await dbForgetCalendarMember(memberId);
        // Withdraw Google's grant too, as removeSource does, so deleting a
        // child does not leave KinRook with access to their calendar.
        for (const src of removed) if (src.type === 'google') void disconnectGoogle(src);
        const [sources, events] = await Promise.all([dbGetAll('calendarSources'), dbGetAll('events')]);
        set({ sources, events });
      },

      // ── Events ────────────────────────────────────────────────────────────

      addEvent: async (event) => {
        await dbPut('events', event);
        set((s) => ({ events: [...s.events, event] }));
      },

      updateEvent: async (event) => {
        await dbPut('events', event);
        set((s) => ({
          events: s.events.map((e) => (e.id === event.id ? event : e)),
        }));
      },

      removeEvent: async (id) => {
        await dbDelete('events', id);
        set((s) => ({ events: s.events.filter((e) => e.id !== id) }));
      },

      replaceSourceEvents: async (sourceId, incoming) => {
        const removeIds = get().events.filter((e) => e.sourceId === sourceId).map((e) => e.id);
        // Single atomic transaction - see dbReplaceEvents for why this can't be
        // two independent Promise.all'd put/delete batches.
        await dbReplaceEvents(removeIds, incoming);
        // Merge against the state as it is NOW, not the snapshot taken before
        // the await: another source's sync, or a parent adding an event, may
        // have landed in between, and rebuilding from the snapshot erased it.
        set((s) => ({ events: [...s.events.filter((e) => e.sourceId !== sourceId), ...incoming] }));
      },

      // ── Derived ───────────────────────────────────────────────────────────

      getEventsInRange: (start, end, memberIds) => eventsInRange(get().events, start, end, memberIds),

      markSynced: () => set({ lastSyncedAt: new Date().toISOString() }),

      // ── Sync ─────────────────────────────────────────────────────────────

      syncSource: async (source) => {
        // Adopt what the transaction wrote. null means the source was deleted
        // while this sync was on the network: forget it here as well.
        const absorb = (updated: CalendarSource | null, events?: Event[]) => set((s) => updated
          ? {
              sources: s.sources.map((src) => (src.id === source.id ? updated : src)),
              ...(events ? { events: [...s.events.filter((e) => e.sourceId !== source.id), ...events] } : {}),
            }
          : {
              sources: s.sources.filter((src) => src.id !== source.id),
              events:  s.events.filter((e) => e.sourceId !== source.id),
            });

        const from = new Date();
        from.setDate(from.getDate() - 30);
        const to = new Date();
        to.setDate(to.getDate() + 90);

        const memberIds = [source.ownerId];

        try {
          let events: Event[];
          let updatedTokenJson: string | undefined;

          if (source.type === 'google') {
            const result = await fetchGoogleEvents(source, memberIds, from, to);
            events = result.events;
            updatedTokenJson = result.updatedTokenJson;
          } else if (source.type === 'ical') {
            events = await fetchICalEvents(source, memberIds);
          } else {
            throw new Error(`Sync not yet supported for source type "${source.type}".`);
          }

          // Only the sync's own fields are written, merged into the row as it
          // is now - see dbApplySourceSync for what writing `source` back did.
          const updated = await dbApplySourceSync(source.id, events, {
            lastSyncedAt:  new Date().toISOString(),
            lastSyncError: undefined,
            ...(updatedTokenJson !== undefined ? { tokenJson: updatedTokenJson } : {}),
          });
          absorb(updated, events);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const updated = await dbApplySourceSync(source.id, null, {
            lastSyncError: msg,
            // Google said the grant is gone (revoked, expired, or an old
            // pre-broker credential): only reconnecting can fix that, so say
            // so instead of retrying the same failure every sync.
            ...(err instanceof GoogleReconnectError ? { needsReconnect: true } : {}),
          });
          absorb(updated);
          throw err;
        }
      },

      syncAll: () => {
        // One run at a time. The boot sync, the periodic sync and a parent's
        // "Sync all" can all ask at once; a second caller shares the run in
        // flight instead of fetching every feed twice and racing the writes.
        if (syncAllInFlight) return syncAllInFlight;
        syncAllInFlight = (async () => {
          const { sources, syncSource } = get();
          for (const src of sources) {
            // Waiting on the family to reconnect - syncing can only fail again.
            if (src.needsReconnect) continue;
            try {
              await syncSource(src);
            } catch {
              // Continue syncing remaining sources even if one fails
            }
          }
          set({ lastSyncedAt: new Date().toISOString() });
        })().finally(() => { syncAllInFlight = null; });
        return syncAllInFlight;
      },
    })
);
