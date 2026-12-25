/**
 * Create or edit a routine, and choose which chores are in it.
 *
 * Ordering uses up/down buttons rather than drag-and-drop. Touch DnD with no
 * library is a trap on a kiosk - it fights the scroll container, and a parent
 * who cannot make it work has no other way to set the order.
 */
import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { FormErrorNotice, SaveErrorNotice } from './SaveErrorNotice';
import { IconPicker } from './IconPicker';
import { SettingToggle } from '../settings';
import type { Chore, Routine } from '../../types';
import { generateId } from '../../lib/utils';
import { hasWindow, isValidHm, normaliseBringItems, MAX_BRING_ITEMS } from '../../lib/routineSchedule';
import { useModalDialog } from '../../hooks/useModalDialog';

export function RoutineEditor({
  routine, allChores, nextOrder, parentId, onSave, onCancel,
}: {
  routine: Routine | null;
  /** Every chore a grown-up manages - system rows already excluded. */
  allChores: Chore[];
  /** Order to give a brand-new routine, so it lands at the end. */
  nextOrder: number;
  parentId: string;
  onSave: (routine: Routine, memberIds: string[]) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(routine?.title ?? '');
  const [icon, setIcon]   = useState(routine?.icon ?? '📋');
  const [active, setActive] = useState(routine?.active ?? true);
  const [error, setError] = useState('');
  const [timed, setTimed] = useState(routine ? hasWindow(routine) : false);
  const [startTime, setStartTime] = useState(isValidHm(routine?.startTime) ? routine.startTime : '06:30');
  const [endTime, setEndTime] = useState(isValidHm(routine?.endTime) ? routine.endTime : '08:30');
  const [bringText, setBringText] = useState(normaliseBringItems(routine?.bringItems).join('\n'));

  // Members, in their current order. Chores already in this routine come
  // first (by routineOrder), so the list reads as the routine itself.
  const [memberIds, setMemberIds] = useState<string[]>(() =>
    allChores
      .filter((c) => routine && c.routineId === routine.id)
      .sort((a, b) => (a.routineOrder ?? 0) - (b.routineOrder ?? 0))
      .map((c) => c.id)
  );

  const available = allChores.filter((c) => !memberIds.includes(c.id) && !c.bonus);

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= memberIds.length) return;
    const next = [...memberIds];
    [next[index], next[target]] = [next[target], next[index]];
    setMemberIds(next);
  }

  const { saving, saveError, runSave } = useSaveAction();

  function handleSave() {
    const trimmed = title.trim();
    if (!trimmed) { setError('Give the routine a name.'); return; }
    if (timed && !(isValidHm(startTime) && isValidHm(endTime) && startTime < endTime)) {
      setError('The routine has to end after it starts, on the same day.');
      return;
    }
    void runSave(() => onSave(
      {
        id:        routine?.id ?? generateId('routine'),
        title:     trimmed,
        icon:      icon.trim() || undefined,
        order:     routine?.order ?? nextOrder,
        active,
        startTime: timed ? startTime : undefined,
        endTime:   timed ? endTime : undefined,
        bringItems: normaliseBringItems(bringText.split('\n')),
        createdBy: routine?.createdBy ?? parentId,
        updatedAt: new Date().toISOString(),
      },
      memberIds
    ));
  }

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      <header
        className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0"
        style={{ borderColor: 'var(--th-border)', paddingTop: 'max(1rem, var(--sat))' }}
      >
        <button
          onClick={onCancel}
          className="rounded-2xl px-5 font-semibold text-lg active:opacity-70"
          style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
        >
          Cancel
        </button>
        <h1 id={titleId} className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
          {routine ? 'Edit routine' : 'New routine'}
        </h1>
        <button
          onClick={handleSave}
          disabled={saving}
          className="rounded-2xl px-5 font-semibold text-lg text-white active:opacity-80"
          style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
        >
          Save
        </button>
      </header>
      <FormErrorNotice message={error} />
      <SaveErrorNotice message={saveError} />

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Name</label>
          <input
            value={title}
            onChange={(e) => { setTitle(e.target.value); setError(''); }}
            placeholder="e.g. Morning routine"
            maxLength={60}
            autoFocus
            className="rounded-2xl px-5 py-4 text-xl focus:outline-none placeholder:opacity-30"
            style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
          />
        </div>

        <IconPicker value={icon} onChange={setIcon} />

        <SettingToggle
          label="Active"
          description="Turn this off to pause the grouping without deleting it. The chores keep working."
          checked={active}
          onToggle={() => setActive((p) => !p)}
        />

        <SettingToggle
          label="Show at a set time"
          description="While it's on, the child's screen leads with the next step and how long is left."
          checked={timed}
          onToggle={() => { setTimed((p) => !p); setError(''); }}
        />
        {timed && (
          <div className="flex flex-wrap gap-3" data-testid="routine-window">
            <label className="flex-1 flex flex-col gap-1 text-base" style={{ color: 'var(--th-text-secondary)' }}>
              Starts
              <input type="time" value={startTime} onChange={(e) => { setStartTime(e.target.value); setError(''); }}
                className="rounded-2xl px-4 text-xl" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)', colorScheme: 'dark' }} />
            </label>
            <label className="flex-1 flex flex-col gap-1 text-base" style={{ color: 'var(--th-text-secondary)' }}>
              Ends
              <input type="time" value={endTime} onChange={(e) => { setEndTime(e.target.value); setError(''); }}
                className="rounded-2xl px-4 text-xl" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)', colorScheme: 'dark' }} />
            </label>
          </div>
        )}

        <label className="flex flex-col gap-2 text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
          <span>Bring with you <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}>(one per line, up to {MAX_BRING_ITEMS})</span></span>
          <textarea
            value={bringText}
            onChange={(e) => setBringText(e.target.value)}
            rows={3}
            placeholder={'Water bottle\nLunch'}
            className="rounded-2xl px-5 py-3 text-lg focus:outline-none placeholder:opacity-30"
            style={{ backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
          />
        </label>

        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
            Steps <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}>(in order)</span>
          </label>

          {memberIds.length === 0 && (
            <p className="text-base py-2" style={{ color: 'var(--th-text-muted)' }}>
              No chores in this routine yet - add some below.
            </p>
          )}

          {memberIds.map((id, i) => {
            const chore = allChores.find((c) => c.id === id);
            if (!chore) return null;
            return (
              <div
                key={id}
                className="flex items-center gap-2 rounded-2xl px-4"
                style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface)' }}
              >
                <span className="text-2xl flex-shrink-0">{chore.icon || '✅'}</span>
                <span className="flex-1 text-lg truncate" style={{ color: 'var(--th-text-primary)' }}>
                  {chore.title}
                </span>
                <button
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="rounded-xl text-lg active:opacity-70 disabled:opacity-30"
                  style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
                  aria-label={`Move ${chore.title} up`}
                >↑</button>
                <button
                  onClick={() => move(i, 1)}
                  disabled={i === memberIds.length - 1}
                  className="rounded-xl text-lg active:opacity-70 disabled:opacity-30"
                  style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
                  aria-label={`Move ${chore.title} down`}
                >↓</button>
                <button
                  onClick={() => setMemberIds((p) => p.filter((x) => x !== id))}
                  className="rounded-xl text-lg active:opacity-70"
                  style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-muted)' }}
                  aria-label={`Remove ${chore.title} from this routine`}
                >✕</button>
              </div>
            );
          })}
        </div>

        {available.length > 0 && (
          <div className="flex flex-col gap-2">
            <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Add a chore</label>
            {available.map((chore) => (
              <button
                key={chore.id}
                onClick={() => setMemberIds((p) => [...p, chore.id])}
                className="w-full flex items-center gap-3 rounded-2xl px-4 border border-dashed active:opacity-70"
                style={{ minHeight: 64, borderColor: 'var(--th-border-strong)' }}
              >
                <span className="text-xl">{chore.icon || '✅'}</span>
                <span className="text-lg truncate" style={{ color: 'var(--th-text-secondary)' }}>
                  {chore.title}
                </span>
                {chore.routineId && chore.routineId !== routine?.id && (
                  <span className="ml-auto text-sm" style={{ color: 'var(--th-text-muted)' }}>
                    moves from another routine
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
