/**
 * CalendarScreen - two view modes:
 *   • List: 7-day event list for the active child (original)
 *   • Month: grid of the current month with event dots; tap a day to see details
 *
 * ListView and MonthView are defined at module scope (not inside CalendarScreen)
 * so React sees a stable component type across parent re-renders.  Defining them
 * inside the parent would create a new function reference every render, causing
 * React to unmount+remount the child on every tick (resetting scroll, re-running
 * useSwipe, etc.).
 */
import { useState } from 'react';
import { useFamilyStore } from '../../store/familyStore';
import { useEventsInRange } from '../../hooks/useEventsInRange';
import { useSwipe } from '../../hooks/useSwipe';
import { localDateStr, memberIcons } from '../../lib/utils';
import type { FamilyMember, Event } from '../../types';
import { textOn, textColorFor } from '../../lib/contrast';

type CalView = 'list' | 'month';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

// ─── Shared helpers (pure functions, no hooks) ────────────────────────────────

function eventsForDay(
  dateStr: string,
  getEventsInRange: (s: Date, e: Date, ids?: string[]) => Event[],
  activeChildId: string,
): Event[] {
  const d   = new Date(dateStr + 'T00:00:00');
  const end = new Date(dateStr + 'T23:59:59.999');
  return getEventsInRange(d, end, [activeChildId]).sort((a, b) => {
    if (a.allDay && !b.allDay) return -1;
    if (!a.allDay && b.allDay) return 1;
    return new Date(a.start).getTime() - new Date(b.start).getTime();
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function eventColor(memberIds: string[], activeChild: FamilyMember, members: FamilyMember[]): string {
  if (memberIds.includes(activeChild.id)) return activeChild.color;
  const first = members.find((m) => memberIds.includes(m.id));
  return first?.color ?? '#64748b';
}

// ─── List view ────────────────────────────────────────────────────────────────

interface ListViewProps {
  weekOffset: number;
  setWeekOffset: React.Dispatch<React.SetStateAction<number>>;
  activeChild: FamilyMember;
  activeChildId: string;
  members: FamilyMember[];
  getEventsInRange: (s: Date, e: Date, ids?: string[]) => Event[];
}

function ListView({ weekOffset, setWeekOffset, activeChild, activeChildId, members, getEventsInRange }: ListViewProps) {
  const swipe = useSwipe({
    onSwipeLeft:  () => setWeekOffset((o) => o + 1),
    onSwipeRight: () => setWeekOffset((o) => o - 1),
  });

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + weekOffset * 7 + i);
    d.setHours(0, 0, 0, 0);
    return d;
  });

  function dayLabel(d: Date, index: number) {
    if (weekOffset === 0 && index === 0) return 'Today';
    if (weekOffset === 0 && index === 1) return 'Tomorrow';
    return d.toLocaleDateString([], { weekday: 'long' });
  }

  const hasAnyEvents = days.some((d) => {
    const end = new Date(d); end.setHours(23, 59, 59, 999);
    return getEventsInRange(d, end, [activeChildId]).length > 0;
  });

  const rangeLabel = `${days[0].toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${days[6].toLocaleDateString([], { month: 'short', day: 'numeric' })}`;

  return (
    <div
      className="flex flex-col h-full overflow-y-auto px-4 py-3 space-y-4"
      {...swipe}
      style={swipe.style}
    >
      {/* Week pager */}
      <div className="flex items-center justify-between flex-shrink-0">
        <button
          onClick={() => setWeekOffset((o) => o - 1)}
          className="flex items-center justify-center rounded-2xl text-2xl active:opacity-70"
          style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
          aria-label="Previous week"
        >‹</button>
        <div className="flex flex-col items-center gap-1">
          <span className="text-base font-bold" style={{ color: 'var(--th-text-primary)' }}>
            {weekOffset === 0 ? 'This Week' : weekOffset === 1 ? 'Next Week' : weekOffset === -1 ? 'Last Week' : rangeLabel}
          </span>
          {weekOffset !== 0 && (
            <button
              onClick={() => setWeekOffset(0)}
              className="text-xs font-semibold px-3 py-1 rounded-full active:opacity-70"
              style={{ backgroundColor: `${activeChild.color}25`, color: textColorFor(activeChild.color) }}
            >
              Today
            </button>
          )}
        </div>
        <button
          onClick={() => setWeekOffset((o) => o + 1)}
          className="flex items-center justify-center rounded-2xl text-2xl active:opacity-70"
          style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
          aria-label="Next week"
        >›</button>
      </div>

      {!hasAnyEvents && (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <span className="text-5xl">📅</span>
          <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>Nothing on the calendar this week</p>
        </div>
      )}
      {days.map((day, idx) => {
        const dateStr = localDateStr(day);
        const isToday = dateStr === localDateStr();
        const dayEvts = eventsForDay(dateStr, getEventsInRange, activeChildId);
        if (dayEvts.length === 0) return null;
        return (
          <div key={dateStr} className="rounded-3xl overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
            <div
              className="flex items-center justify-between px-5 py-3 border-b"
              style={{
                borderColor: 'var(--th-border)',
                ...(isToday ? { borderLeftWidth: 4, borderLeftColor: activeChild.color } : {}),
              }}
            >
              <span className="text-xl font-bold" style={{ color: isToday ? textColorFor(activeChild.color) : 'var(--th-text-primary)' }}>
                {dayLabel(day, idx)}
              </span>
              <span className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
                {day.toLocaleDateString([], { month: 'short', day: 'numeric' })}
              </span>
            </div>
            <div className="p-3 space-y-2">
              {dayEvts.map((ev) => {
                const color = eventColor(ev.memberIds, activeChild, members);
                return (
                  <div key={ev.id} className="flex items-start gap-3 rounded-2xl px-4 py-3" style={{ backgroundColor: `${color}18` }}>
                    <span className="text-base font-semibold min-w-[70px] tabular-nums pt-0.5 flex-shrink-0" style={{ color }}>
                      {ev.allDay ? 'All day' : formatTime(ev.start)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-lg font-medium leading-tight" style={{ color: 'var(--th-text-primary)' }}>{ev.title}</p>
                      {ev.notes && <p className="text-sm mt-0.5 leading-snug" style={{ color: 'var(--th-text-secondary)' }}>{ev.notes}</p>}
                      <p className="text-sm mt-1" style={{ color: 'var(--th-text-muted)' }}>{memberIcons(ev.memberIds, members)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Month view ───────────────────────────────────────────────────────────────

interface MonthViewProps {
  monthOffset: number;
  setMonthOffset: React.Dispatch<React.SetStateAction<number>>;
  selectedDay: string | null;
  setSelectedDay: React.Dispatch<React.SetStateAction<string | null>>;
  activeChild: FamilyMember;
  activeChildId: string;
  members: FamilyMember[];
  getEventsInRange: (s: Date, e: Date, ids?: string[]) => Event[];
}

function MonthView({ monthOffset, setMonthOffset, selectedDay, setSelectedDay, activeChild, activeChildId, members, getEventsInRange }: MonthViewProps) {
  const swipe = useSwipe({
    onSwipeLeft:  () => { setMonthOffset((o) => o + 1); setSelectedDay(null); },
    onSwipeRight: () => { setMonthOffset((o) => o - 1); setSelectedDay(null); },
  });
  const now       = new Date();
  const todayStr  = localDateStr(now);
  const viewDate  = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const year      = viewDate.getFullYear();
  const month     = viewDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDow    = new Date(year, month, 1).getDay();

  const cells: (string | null)[] = [
    ...Array(firstDow).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) =>
      `${year}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`
    ),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const monthLabel = viewDate.toLocaleDateString([], { month: 'long', year: 'numeric' });

  const selectedEvents = selectedDay ? eventsForDay(selectedDay, getEventsInRange, activeChildId) : [];
  const selectedLabel  = selectedDay
    ? new Date(selectedDay + 'T12:00:00').toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
    : '';

  return (
    <div
      className="flex flex-col h-full overflow-hidden"
      {...swipe}
      style={swipe.style}
    >
      {/* Month header */}
      <div className="flex items-center justify-between px-4 py-3 flex-shrink-0">
        <button
          onClick={() => { setMonthOffset((o) => o - 1); setSelectedDay(null); }}
          aria-label="Previous month"
          className="flex items-center justify-center rounded-2xl text-2xl active:opacity-70"
          style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
        >‹</button>

        <div className="flex flex-col items-center gap-1">
          <span className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{monthLabel}</span>
          {monthOffset !== 0 && (
            <button
              onClick={() => { setMonthOffset(0); setSelectedDay(todayStr); }}
              className="text-xs font-semibold px-3 py-1 rounded-full active:opacity-70"
              style={{ backgroundColor: `${activeChild.color}25`, color: textColorFor(activeChild.color) }}
            >
              Today
            </button>
          )}
        </div>

        <button
          onClick={() => { setMonthOffset((o) => o + 1); setSelectedDay(null); }}
          aria-label="Next month"
          className="flex items-center justify-center rounded-2xl text-2xl active:opacity-70"
          style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
        >›</button>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 px-2 flex-shrink-0">
        {WEEKDAYS.map((wd) => (
          <div key={wd} className="text-center text-sm font-semibold py-1" style={{ color: 'var(--th-text-muted)' }}>{wd}</div>
        ))}
      </div>

      {/* Day grid */}
      <div className="grid grid-cols-7 px-2 flex-shrink-0 gap-y-1">
        {cells.map((dateStr, idx) => {
          if (!dateStr) return <div key={`pad-${idx}`} />;
          const dayEvts    = eventsForDay(dateStr, getEventsInRange, activeChildId);
          const isToday    = dateStr === todayStr;
          const isSelected = dateStr === selectedDay;
          const dayNum     = parseInt(dateStr.slice(8), 10);
          const dots       = dayEvts.slice(0, 3);
          return (
            <button
              key={dateStr}
              onClick={() => setSelectedDay(dateStr === selectedDay ? null : dateStr)}
              className="flex flex-col items-center gap-0.5 py-1 rounded-2xl transition-all active:scale-95 focus:outline-none"
              style={{
                backgroundColor: isSelected ? `${activeChild.color}33`
                  : isToday ? `${activeChild.color}18`
                  : undefined,
              }}
            >
              <span
                className="text-base font-bold w-9 h-9 flex items-center justify-center rounded-full"
                style={{
                  backgroundColor: isToday ? activeChild.color : undefined,
                  color: isToday ? textOn(activeChild.color) : isSelected ? textColorFor(activeChild.color) : 'var(--th-text-primary)',
                }}
              >
                {dayNum}
              </span>
              <div className="flex gap-0.5 h-2">
                {dots.map((ev, i) => (
                  <span
                    key={i}
                    className="rounded-full"
                    style={{ width: 6, height: 6, backgroundColor: eventColor(ev.memberIds, activeChild, members) }}
                  />
                ))}
                {dayEvts.length > 3 && (
                  <span style={{ fontSize: 8, lineHeight: '8px', color: 'var(--th-text-muted)' }}>+{dayEvts.length - 3}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected day event list */}
      <div className="flex-1 overflow-y-auto mt-2 px-4">
        {selectedDay ? (
          selectedEvents.length === 0 ? (
            <div className="text-center py-8">
              <p className="text-lg" style={{ color: 'var(--th-text-secondary)' }}>{selectedLabel}</p>
              <p className="text-base mt-1" style={{ color: 'var(--th-text-muted)' }}>No events</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-base font-medium px-1" style={{ color: 'var(--th-text-secondary)' }}>{selectedLabel}</p>
              {selectedEvents.map((ev) => {
                const color = eventColor(ev.memberIds, activeChild, members);
                return (
                  <div key={ev.id} className="flex items-start gap-3 rounded-2xl px-4 py-3" style={{ backgroundColor: `${color}18` }}>
                    <span className="text-base font-semibold min-w-[70px] tabular-nums pt-0.5 flex-shrink-0" style={{ color }}>
                      {ev.allDay ? 'All day' : formatTime(ev.start)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-lg font-medium leading-tight" style={{ color: 'var(--th-text-primary)' }}>{ev.title}</p>
                      {ev.notes && <p className="text-sm mt-0.5" style={{ color: 'var(--th-text-secondary)' }}>{ev.notes}</p>}
                      <p className="text-sm mt-1" style={{ color: 'var(--th-text-muted)' }}>{memberIcons(ev.memberIds, members)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <p className="text-base text-center py-6" style={{ color: 'var(--th-text-muted)' }}>Tap a day to see events</p>
        )}
      </div>
    </div>
  );
}

// ─── CalendarScreen shell ─────────────────────────────────────────────────────

export function CalendarScreen() {
  const members          = useFamilyStore((s) => s.members);
  const activeChildId    = useFamilyStore((s) => s.activeChildId);
  const getEventsInRange = useEventsInRange();

  const [calView,      setCalView]      = useState<CalView>('list');
  const [monthOffset,  setMonthOffset]  = useState(0);
  const [weekOffset,   setWeekOffset]   = useState(0);
  const [selectedDay,  setSelectedDay]  = useState<string | null>(null);

  // find() can miss (the member was deleted mid-session), so guard it rather
  // than assert it: with `!` the compiler would stop enforcing this check.
  const activeChild = members.find((m) => m.id === activeChildId);
  if (!activeChild) return null;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* View toggle */}
      <div className="flex gap-2 px-4 pt-3 pb-1 flex-shrink-0">
        {(['list', 'month'] as CalView[]).map((v) => (
          <button
            key={v}
            onClick={() => setCalView(v)}
            className="flex-1 rounded-2xl text-base font-semibold transition-all active:opacity-70"
            style={{
              minHeight: 48,
              backgroundColor: calView === v ? activeChild.color : 'var(--th-bg-surface)',
              color:           calView === v ? textOn(activeChild.color) : 'var(--th-text-muted)',
            }}
          >
            {v === 'list' ? '📋 7 Days' : '🗓 Month'}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-hidden">
        {calView === 'list' ? (
          <ListView
            weekOffset={weekOffset}
            setWeekOffset={setWeekOffset}
            activeChild={activeChild}
            activeChildId={activeChildId!}
            members={members}
            getEventsInRange={getEventsInRange}
          />
        ) : (
          <MonthView
            monthOffset={monthOffset}
            setMonthOffset={setMonthOffset}
            selectedDay={selectedDay}
            setSelectedDay={setSelectedDay}
            activeChild={activeChild}
            activeChildId={activeChildId!}
            members={members}
            getEventsInRange={getEventsInRange}
          />
        )}
      </div>
    </div>
  );
}
