/**
 * useEventsInRange - the calendar store's getEventsInRange, rebuilt whenever
 * the events change.
 *
 * Selecting `s.getEventsInRange` from the store returns the same function
 * forever, so a screen that read events only through it never re-rendered
 * when a sync or an edit changed them. CalendarScreen and HomeScreen stayed
 * current only because App happened to re-render the whole tree on every
 * sync. Subscribing to `events` here makes each screen re-render on its own,
 * and memos keyed on the returned function recompute exactly when they should.
 */
import { useCallback } from 'react';
import { useCalendarStore, eventsInRange } from '../store/calendarStore';
import type { Event } from '../types';

export function useEventsInRange(): (start: Date, end: Date, memberIds?: string[]) => Event[] {
  const events = useCalendarStore((s) => s.events);
  return useCallback((start, end, memberIds) => eventsInRange(events, start, end, memberIds), [events]);
}
