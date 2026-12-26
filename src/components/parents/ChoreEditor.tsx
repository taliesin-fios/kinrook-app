/**
 * ChoreEditor - add or edit a chore in the Admin panel.
 * Covers: title, frequency, day-of-week (weekly), due date (once),
 *         point value, approval requirement, active toggle, assignees.
 */
import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { FormErrorNotice, SaveErrorNotice } from './SaveErrorNotice';
import { useFamilyStore } from '../../store/familyStore';
import { useChoreStore } from '../../store/choreStore';
import type { Chore, ChoreFrequency } from '../../types';
import { actingParentId, generateId, localDateStr, parseBydays } from '../../lib/utils';
import { SettingToggle } from '../settings';
import { textColorFor } from '../../lib/contrast';
import { useModalDialog } from '../../hooks/useModalDialog';

interface ChoreEditorProps {
  chore: Chore | null;
  onSave: (chore: Chore) => void | Promise<void>;
  onCancel: () => void;
}

const FREQ_OPTIONS: { value: ChoreFrequency; label: string; icon: string }[] = [
  { value: 'daily',  label: 'Daily',    icon: '📆' },
  { value: 'weekly', label: 'Weekly',   icon: '🗓️' },
  { value: 'once',   label: 'One-time', icon: '1️⃣' },
];

const WEEK_DAYS: { value: 0 | 1 | 2 | 3 | 4 | 5 | 6; label: string; short: string }[] = [
  { value: 0, label: 'Sunday',    short: 'Sun' },
  { value: 1, label: 'Monday',    short: 'Mon' },
  { value: 2, label: 'Tuesday',   short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' },
  { value: 4, label: 'Thursday',  short: 'Thu' },
  { value: 5, label: 'Friday',    short: 'Fri' },
  { value: 6, label: 'Saturday',  short: 'Sat' },
];

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

export function ChoreEditor({ chore, onSave, onCancel }: ChoreEditorProps) {
  const members = useFamilyStore((s) => s.members);
  const activeChildId = useFamilyStore((s) => s.activeChildId);

  const children = members.filter((m) => m.role === 'child');
  const chosenParentId = useFamilyStore((s) => s.actingParentId);
  const parentId = actingParentId(members, chosenParentId) ?? 'unknown';

  const [choreIcon, setChoreIcon]       = useState(chore?.icon ?? '');
  const [title, setTitle]               = useState(chore?.title ?? '');
  const [frequency, setFrequency]       = useState<ChoreFrequency>(chore?.frequency ?? 'daily');
  // Priority: explicit multi-day weekDays -> legacy single weekDay -> BYDAY(s)
  // parsed from an imported rrule -> Monday as the default for a brand-new chore.
  const [weekDays, setWeekDays]         = useState<(0|1|2|3|4|5|6)[]>(() => {
    if (chore?.weekDays && chore.weekDays.length > 0) return chore.weekDays;
    if (chore?.weekDay !== undefined) return [chore.weekDay];
    const fromRrule = parseBydays(chore?.rrule);
    return fromRrule.length > 0 ? fromRrule : [1];
  });
  const [dueDate, setDueDate]           = useState<string>(
    chore?.dueDate ?? localDateStr()
  );
  const [points, setPoints]             = useState(chore?.points ?? 1);
  const requireApprovalDefault = useChoreStore((s) => s.requireApprovalDefault);
  // New chores start at whatever the family-wide default currently is, so a
  // parent who turned approval on everywhere doesn't have to re-tick it.
  const [requiresApproval, setRequiresApproval] = useState(
    chore?.requiresApproval ?? requireApprovalDefault
  );
  const [active, setActive]             = useState(chore?.active ?? true);
  const [rotate, setRotate]             = useState(chore?.rotate ?? false);
  const [bonus, setBonus]               = useState(chore?.bonus ?? false);
  const [bonusLimit, setBonusLimit]     = useState(chore?.bonusLimitPerDay ?? 1);
  const [assigneeIds, setAssigneeIds]   = useState<string[]>(
    chore?.assigneeIds ?? (activeChildId ? [activeChildId] : [])
  );
  const [error, setError] = useState('');

  function toggleAssignee(id: string) {
    setError('');
    setAssigneeIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleWeekDay(day: 0 | 1 | 2 | 3 | 4 | 5 | 6) {
    setWeekDays((prev) => {
      if (prev.includes(day)) {
        // Always keep at least one day selected.
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  }

  const { saving, saveError, runSave } = useSaveAction();

  function handleSave() {
    const trimmed = title.trim();
    if (!trimmed) { setError('Title is required.'); return; }
    // An extra job with nobody named is offered to the whole family, which is
    // a normal way to set one up - so the assignee rule applies only to chores
    // that are actually being handed to someone.
    if (!bonus && assigneeIds.length === 0) { setError('Assign to at least one kid.'); return; }
    if (!bonus && frequency === 'weekly' && weekDays.length === 0) { setError('Pick at least one day.'); return; }

    void runSave(() => onSave({
      id:              chore?.id ?? generateId('chore'),
      title:           trimmed,
      assigneeIds,
      // An extra job is never scheduled, so every scheduling field is cleared
      // rather than left over from whatever the chore used to be. It keeps
      // frequency 'once' only because the generator's guard is `!c.bonus` and
      // the value is then never read.
      frequency:       bonus ? 'once' : frequency,
      rrule:           !bonus && frequency === 'weekly'
                         ? `FREQ=WEEKLY;BYDAY=${weekDays.map((d) => DAY_CODES[d]).join(',')}`
                         : undefined,
      dueDate:         !bonus && frequency === 'once' ? dueDate : undefined,
      icon:            choreIcon.trim() || undefined,
      // Keep the legacy single-day field in sync (first selected day) for any
      // code that still reads it directly; weekDays is the source of truth.
      weekDay:         !bonus && frequency === 'weekly' ? weekDays[0] : undefined,
      weekDays:        !bonus && frequency === 'weekly' ? weekDays : undefined,
      points:          Math.min(999, Math.max(1, Math.round(points) || 1)),
      requiresApproval,
      active,
      rotate:          !bonus && frequency !== 'once' && assigneeIds.length > 1 ? rotate : undefined,
      bonus:           bonus || undefined,
      bonusLimitPerDay: bonus ? Math.min(9, Math.max(1, Math.round(bonusLimit) || 1)) : undefined,
      createdBy:       chore?.createdBy ?? parentId,
      updatedAt:       new Date().toISOString(),
    }));
  }

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        <button
          onClick={onCancel}
          className="text-xl rounded-xl px-3 active:opacity-70"
          style={{ minHeight: 64, minWidth: 64, color: 'var(--th-text-secondary)' }}
          aria-label="Close"
        >✕</button>
        <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
          {chore ? 'Edit Chore' : 'New Chore'}
        </h2>
        <button
          onClick={handleSave}
          disabled={saving}
          className="font-bold text-lg rounded-2xl px-5 text-white active:opacity-70"
          style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
        >Save</button>
      </header>
      <FormErrorNotice message={error} />
      <SaveErrorNotice message={saveError} />

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">

        {/* Chore icon - helps young children identify their chores by picture */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
            Chore picture <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}>(optional, helps younger kids)</span>
          </label>
          <div className="flex items-center gap-3">
            <span
              className="flex items-center justify-center rounded-2xl flex-shrink-0 text-5xl select-none"
              style={{ width: 80, height: 80, backgroundColor: 'var(--th-bg-surface)', border: choreIcon ? `2px solid var(--th-accent)` : '2px dashed var(--th-border)' }}
            >
              {choreIcon || '?'}
            </span>
            <div className="flex-1 min-w-0 flex flex-col gap-2">
              <input
                type="text"
                value={choreIcon}
                onChange={(e) => {
                  // Keep only the first grapheme cluster (= one emoji)
                  const raw = e.target.value;
                  try {
                    const segs = [...new Intl.Segmenter().segment(raw)];
                    setChoreIcon(segs.length > 0 ? segs[0].segment : '');
                  } catch {
                    setChoreIcon(raw.slice(0, 2));
                  }
                }}
                placeholder="Paste emoji  e.g. 🍽️"
                className="w-full rounded-2xl px-4 py-3 text-2xl focus:outline-none placeholder:opacity-30 placeholder:text-sm"
                style={{ backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
              />
              {choreIcon && (
                <button
                  onClick={() => setChoreIcon('')}
                  className="text-sm text-left active:opacity-70"
                  style={{ color: 'var(--th-text-muted)', minHeight: 32 }}
                >
                  Remove picture
                </button>
              )}
            </div>
          </div>
          {/* Quick-pick row */}
          <div className="flex gap-2 flex-wrap pt-1">
            {['🛏️','🍽️','🗑️','🧹','🌀','👕','🐕','📚','🪥','🚿','🌿','🛒'].map((em) => (
              <button
                key={em}
                onClick={() => setChoreIcon(em)}
                className="text-2xl rounded-xl active:scale-90 transition-transform"
                style={{
                  width: 52, height: 52,
                  backgroundColor: choreIcon === em ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface)',
                  border: choreIcon === em ? '2px solid var(--th-accent)' : '1px solid var(--th-border)',
                }}
                aria-label={em}
              >
                {em}
              </button>
            ))}
          </div>
        </div>

        {/* Title */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Chore title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => { setTitle(e.target.value); setError(''); }}
            placeholder="e.g. Set the table for dinner"
            maxLength={60}
            autoFocus
            className="rounded-2xl px-5 py-4 text-xl focus:outline-none placeholder:opacity-30"
            style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
          />
        </div>

        {/* Extra job. First, because turning it on removes the scheduling
            fields entirely - an extra job is offered, not assigned. */}
        <SettingToggle
          label="🎁 Extra job"
          description="Not scheduled. Kids can pick it up from Extra jobs when they want to earn more."
          checked={bonus}
          onToggle={() => { setBonus((p) => !p); setError(''); }}
        />

        {bonus && (
          <div className="flex items-center gap-4 rounded-2xl px-5 py-3" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
            <span className="text-lg flex-1" style={{ color: 'var(--th-text-primary)' }}>Times a day each kid can take it</span>
            <button
              onClick={() => setBonusLimit((p) => Math.max(1, p - 1))}
              className="rounded-xl text-xl font-bold active:opacity-70"
              style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
              aria-label="Fewer times a day"
            >−</button>
            <span className="text-xl font-bold tabular-nums" style={{ color: 'var(--th-text-primary)', minWidth: 32, textAlign: 'center' }}>
              {bonusLimit}
            </span>
            <button
              onClick={() => setBonusLimit((p) => Math.min(9, p + 1))}
              className="rounded-xl text-xl font-bold active:opacity-70"
              style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
              aria-label="More times a day"
            >+</button>
          </div>
        )}

        {/* Frequency */}
        {!bonus && (
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Frequency</label>
          <div className="flex gap-2">
            {FREQ_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setFrequency(opt.value)}
                className="flex-1 flex flex-col items-center gap-1 rounded-2xl text-base font-semibold transition-all active:scale-95"
                style={{
                  minHeight: 72,
                  backgroundColor: frequency === opt.value ? 'var(--th-accent)' : 'var(--th-bg-surface)',
                  color: frequency === opt.value ? '#fff' : 'var(--th-text-secondary)',
                }}
              >
                <span className="text-2xl">{opt.icon}</span>
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        )}

        {/* Days of week - only for weekly, multi-select */}
        {!bonus && frequency === 'weekly' && (
          <div className="flex flex-col gap-2">
            <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
              Due on <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}>(tap all that apply)</span>
            </label>
            <div className="grid grid-cols-7 gap-1">
              {WEEK_DAYS.map((wd) => {
                const sel = weekDays.includes(wd.value);
                return (
                  <button
                    key={wd.value}
                    onClick={() => toggleWeekDay(wd.value)}
                    className="flex flex-col items-center gap-1 rounded-xl py-2 text-xs font-bold transition-all active:scale-95"
                    style={{
                      backgroundColor: sel ? 'var(--th-accent)' : 'var(--th-bg-surface)',
                      color: sel ? '#fff' : 'var(--th-text-muted)',
                    }}
                  >
                    {wd.short}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Due date - only for once */}
        {frequency === 'once' && (
          <div className="flex flex-col gap-2">
            <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Due date</label>
            <input
              type="date"
              value={dueDate}
              min={localDateStr()}
              onChange={(e) => setDueDate(e.target.value)}
              className="rounded-2xl px-5 py-4 text-xl focus:outline-none"
              style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
            />
          </div>
        )}

        {/* Points */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Points earned</label>
          <div className="flex items-center gap-4">
            <button
              onClick={() => setPoints((p) => Math.max(1, p - 1))}
              className="rounded-2xl text-3xl font-bold active:opacity-70"
              style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
              aria-label="Fewer points"
            >−</button>
            <span className="text-4xl font-bold flex-1 text-center tabular-nums" style={{ color: 'var(--th-text-primary)' }}>{points}</span>
            <button
              onClick={() => setPoints((p) => Math.min(999, p + 1))}
              className="rounded-2xl text-3xl font-bold active:opacity-70"
              style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
              aria-label="More points"
            >+</button>
          </div>
        </div>

        {/* Requires approval - the family-wide default in Settings overrides
            this, so show it locked on rather than letting a parent set a value
            here that silently has no effect. */}
        <SettingToggle
          label="Requires approval"
          description={
            requireApprovalDefault
              ? 'Every chore needs approval right now - change that in Family Settings → Routines → Chores & Rewards'
              : 'A grown-up has to approve it before points are given'
          }
          checked={requiresApproval || requireApprovalDefault}
          disabled={requireApprovalDefault}
          onToggle={() => setRequiresApproval((p) => !p)}
        />
        <p className="text-sm px-1 -mt-2" style={{ color: 'var(--th-text-muted)' }} data-testid="approval-explainer">
          {requiresApproval || requireApprovalDefault
            ? 'When a child taps done, the chore waits in Pending Approvals at the top of Family Settings. Points are added when you approve it; "Send back" asks them to have another go.'
            : 'Points are added as soon as a child taps done. They can undo it for a few seconds.'}
        </p>

        {/* Active */}
        <SettingToggle
          label="Active"
          description="Turn this off to pause the chore without deleting it"
          checked={active}
          onToggle={() => setActive((p) => !p)}
        />

        {/* Assignees */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
            {bonus ? 'Offered to' : 'Assigned to'}
            {bonus && (
              <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}> (leave empty for anyone)</span>
            )}
          </label>
          <div className="flex flex-wrap gap-2">
            {children.map((child) => {
              const selected = assigneeIds.includes(child.id);
              return (
                <button
                  key={child.id}
                  onClick={() => toggleAssignee(child.id)}
                  className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? `${child.color}33` : 'var(--th-bg-surface)',
                    color: selected ? textColorFor(child.color) : 'var(--th-text-muted)',
                    boxShadow: selected ? `0 0 0 2px ${child.color}` : undefined,
                  }}
                >
                  <span>{child.icon}</span>
                  {child.name}
                </button>
              );
            })}
          </div>
          {children.length === 0 && (
            <p className="text-base" style={{ color: 'var(--th-text-muted)' }}>No kids added yet.</p>
          )}
        </div>

        {/* Rotation - only meaningful with 2+ kids on a repeating chore */}
        {!bonus && frequency !== 'once' && assigneeIds.length > 1 && (
          <SettingToggle
            label="Rotate between kids"
            description={
              frequency === 'weekly'
                ? `One kid per day it's due, taking turns through all ${assigneeIds.length} of them`
                : `One kid per day, taking turns through all ${assigneeIds.length} of them`
            }
            checked={rotate}
            onToggle={() => setRotate((p) => !p)}
          />
        )}
      </div>
    </div>
  );
}
