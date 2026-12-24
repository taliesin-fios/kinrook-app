/**
 * EventEditor - create or edit a local (non-synced) calendar event.
 * Full-screen overlay, accessible from Admin → Events.
 */
import { useState } from 'react';
import { useFamilyStore } from '../../store/familyStore';
import type { Event } from '../../types';
import { generateId } from '../../lib/utils';
import { useModalDialog } from '../../hooks/useModalDialog';

interface Props {
  event: Event | null;
  onSave: (event: Event) => Promise<void>;
  onCancel: () => void;
}

/** Convert a local YYYY-MM-DD + HH:MM to ISO 8601 string */
function toISO(dateStr: string, timeStr: string): string {
  return new Date(`${dateStr}T${timeStr}`).toISOString();
}

/** Extract YYYY-MM-DD from an ISO string in local time */
function isoToLocalDate(iso: string): string {
  const d = new Date(iso);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

/** Extract HH:MM from an ISO string in local time */
function localTimeStr(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function todayStr(): string {
  return isoToLocalDate(new Date().toISOString());
}

/**
 * Move a local date + time by whole days and minutes on the wall clock.
 * setDate/setMinutes do the arithmetic in local time, so an event moved
 * across a DST change keeps its clock times.
 */
function shiftWall(dateStr: string, timeStr: string, days: number, minutes: number): [string, string] {
  const d = new Date(`${dateStr}T${timeStr || '00:00'}`);
  d.setDate(d.getDate() + days);
  d.setMinutes(d.getMinutes() + minutes);
  const iso = d.toISOString();
  return [isoToLocalDate(iso), localTimeStr(iso)];
}

/** Whole calendar days from one YYYY-MM-DD to another. */
function daysBetween(from: string, to: string): number {
  const utc = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** Minutes from one HH:MM to another on the same day. */
function minutesBetween(from: string, to: string): number {
  const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  return mins(to) - mins(from);
}

export function EventEditor({ event, onSave, onCancel }: Props) {
  const members = useFamilyStore((s) => s.members);

  const [title,      setTitle]      = useState(event?.title ?? '');
  const [allDay,     setAllDay]     = useState(event?.allDay ?? false);
  const [startDate,  setStartDate]  = useState(event ? isoToLocalDate(event.start) : todayStr());
  const [startTime,  setStartTime]  = useState(event && !event.allDay ? localTimeStr(event.start) : '09:00');
  const [endDate,    setEndDate]    = useState(event ? isoToLocalDate(event.end) : todayStr());
  const [endTime,    setEndTime]    = useState(event && !event.allDay ? localTimeStr(event.end) : '10:00');
  const [notes,      setNotes]      = useState(event?.notes ?? '');
  const [memberIds,  setMemberIds]  = useState<string[]>(event?.memberIds ?? []);
  const [error,      setError]      = useState('');
  const [saving,     setSaving]     = useState(false);

  // Moving the start carries the end with it, keeping the event's length -
  // otherwise picking next Tuesday left the end on today and the save was
  // refused with "End must be after start".
  function changeStartDate(next: string) {
    if (startDate && endDate && next) {
      const [d, t] = shiftWall(endDate, endTime, daysBetween(startDate, next), 0);
      setEndDate(d);
      if (endTime) setEndTime(t);
    }
    setStartDate(next);
    setError('');
  }

  function changeStartTime(next: string) {
    if (startTime && endDate && endTime && next) {
      const [d, t] = shiftWall(endDate, endTime, 0, minutesBetween(startTime, next));
      setEndDate(d);
      setEndTime(t);
    }
    setStartTime(next);
  }

  function toggleMember(id: string) {
    setMemberIds((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]
    );
  }

  function validate(): string {
    if (!title.trim())    return 'Title is required.';
    if (!startDate)       return 'Start date is required.';
    if (!allDay && !startTime) return 'Start time is required.';
    if (memberIds.length === 0) return 'Select at least one attendee.';
    return '';
  }

  async function handleSave() {
    const err = validate();
    if (err) { setError(err); return; }
    setSaving(true);
    try {
      const effectiveEndDate = endDate || startDate;
      const effectiveEndTime = endTime || startTime;
      // All-day boundaries are LOCAL midnight - appending Z would pin them to
      // UTC and bleed the event onto the previous day in negative-offset zones.
      const start = allDay ? `${startDate}T00:00:00` : toISO(startDate, startTime);
      const end   = allDay ? `${effectiveEndDate}T23:59:59.999` : toISO(effectiveEndDate, effectiveEndTime);

      if (new Date(end).getTime() < new Date(start).getTime()) {
        setError('End must be after start.');
        setSaving(false);
        return;
      }

      const saved: Event = {
        id:        event?.id ?? generateId('evt'),
        title:     title.trim(),
        start,
        end,
        allDay,
        memberIds,
        notes:     notes.trim() || undefined,
        updatedAt: new Date().toISOString(),
      };
      await onSave(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.');
      setSaving(false);
    }
  }

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        <button
          onClick={onCancel}
          className="text-xl rounded-xl px-3 active:opacity-70"
          style={{ minHeight: 64, minWidth: 64, color: 'var(--th-text-secondary)' }}
          aria-label="Close"
        >✕</button>
        <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{event ? 'Edit Event' : 'Add Event'}</h2>
        <button
          onClick={handleSave}
          disabled={saving}
          className="font-bold text-lg rounded-2xl px-5 text-white active:opacity-70 disabled:opacity-50"
          style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
        >Save</button>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">

        {/* Title */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Event title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => { setTitle(e.target.value); setError(''); }}
            placeholder="e.g. Soccer practice"
            maxLength={80}
            className="rounded-2xl px-5 py-4 text-xl focus:outline-none placeholder:opacity-30"
            style={{
              minHeight: 72,
              backgroundColor: 'var(--th-bg-input)',
              color: 'var(--th-text-primary)',
            }}
          />
        </div>

        {/* All-day toggle */}
        <div className="flex items-center justify-between rounded-2xl px-5" style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface)' }}>
          <span className="text-xl font-medium" style={{ color: 'var(--th-text-primary)' }}>All day</span>
          <button
            onClick={() => setAllDay((v) => !v)}
            className="relative flex-shrink-0 transition-colors rounded-full"
            style={{ width: 56, height: 32, backgroundColor: allDay ? 'var(--th-accent)' : 'var(--th-bg-surface-raised)' }}
            aria-label="Toggle all day"
          >
            <span
              className="absolute top-1 transition-all rounded-full bg-white"
              style={{ width: 24, height: 24, left: allDay ? 28 : 4 }}
            />
          </button>
        </div>

        {/* Start */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Start</label>
          <div className="flex gap-3">
            <input
              type="date"
              value={startDate}
              onChange={(e) => changeStartDate(e.target.value)}
              className="flex-1 rounded-2xl px-5 py-4 text-xl focus:outline-none"
              style={{
                minHeight: 72,
                backgroundColor: 'var(--th-bg-input)',
                color: 'var(--th-text-primary)',
                colorScheme: 'dark',
              }}
            />
            {!allDay && (
              <input
                type="time"
                value={startTime}
                onChange={(e) => changeStartTime(e.target.value)}
                className="rounded-2xl px-4 py-4 text-xl focus:outline-none"
                style={{
                  minHeight: 72,
                  backgroundColor: 'var(--th-bg-input)',
                  color: 'var(--th-text-primary)',
                }}
              />
            )}
          </div>
        </div>

        {/* End */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>End</label>
          <div className="flex gap-3">
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => { setEndDate(e.target.value); setError(''); }}
              className="flex-1 rounded-2xl px-5 py-4 text-xl focus:outline-none"
              style={{
                minHeight: 72,
                backgroundColor: 'var(--th-bg-input)',
                color: 'var(--th-text-primary)',
                colorScheme: 'dark',
              }}
            />
            {!allDay && (
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="rounded-2xl px-4 py-4 text-xl focus:outline-none"
                style={{
                  minHeight: 72,
                  backgroundColor: 'var(--th-bg-input)',
                  color: 'var(--th-text-primary)',
                }}
              />
            )}
          </div>
        </div>

        {/* Attendees */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Who's going?</label>
          <div className="flex flex-wrap gap-2">
            {members.map((m) => {
              const selected = memberIds.includes(m.id);
              return (
                <button
                  key={m.id}
                  onClick={() => { toggleMember(m.id); setError(''); }}
                  className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? `${m.color}33` : 'var(--th-bg-surface)',
                    color:           selected ? m.color : 'var(--th-text-muted)',
                    boxShadow:       selected ? `0 0 0 2px ${m.color}` : undefined,
                  }}
                >
                  <span>{m.icon}</span>
                  {m.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Notes */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Notes (optional)</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Any details…"
            rows={3}
            className="rounded-2xl px-5 py-4 text-lg focus:outline-none placeholder:opacity-30 resize-none"
            style={{
              backgroundColor: 'var(--th-bg-input)',
              color: 'var(--th-text-primary)',
            }}
          />
        </div>

        {error && (
          <p className="text-red-400 text-base font-medium text-center">{error}</p>
        )}
      </div>
    </div>
  );
}
