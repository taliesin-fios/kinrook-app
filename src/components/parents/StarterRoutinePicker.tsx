/**
 * Start a routine from a starter pack (Checkpoint 3): pick Morning, After
 * school, Bedtime or Leaving home, preview every step, untick what doesn't
 * fit, choose the children, the days and the times, then create. Nothing
 * is saved until "Create routine".
 */
import { useRef, useState } from 'react';
import { useFocusTrap } from '../../hooks/useModalDialog';
import type { Chore, FamilyMember, Routine } from '../../types';
import {
  STARTER_PACKS, ALL_WEEK_DAYS, defaultChoice, validateChoice, buildStarterRoutine, normaliseWeekDays,
  type StarterPack, type StarterChoice,
} from '../../lib/routineStarterPacks';
import { useSaveAction } from '../../hooks/useSaveAction';
import { SaveErrorNotice } from './SaveErrorNotice';
import { textOn } from '../../lib/contrast';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_FULL_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Monday first, the way families plan a week. */
const DAY_ORDER = [...ALL_WEEK_DAYS.slice(1), ALL_WEEK_DAYS[0]];

export function StarterRoutinePicker({
  kids, parentId, nextOrder, onCreate, onCancel,
}: {
  kids: FamilyMember[];
  parentId: string;
  nextOrder: number;
  onCreate: (routine: Routine, chores: Chore[]) => Promise<void>;
  onCancel: () => void;
}) {
  const childIds = kids.map((c) => c.id);
  const [pack, setPack] = useState<StarterPack | null>(null);
  const [choice, setChoice] = useState<StarterChoice | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const { saving, saveError, runSave } = useSaveAction();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef);
  const built = useRef<{ key: string; value: ReturnType<typeof buildStarterRoutine> } | null>(null);

  function choose(p: StarterPack) {
    setPack(p);
    setChoice(defaultChoice(p, childIds));
    setErrors([]);
  }

  function update(patch: Partial<StarterChoice>) {
    setChoice((c) => (c ? { ...c, ...patch } : c));
    setErrors([]);
  }

  function toggle(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  function create() {
    if (!pack || !choice) return;
    const problems = validateChoice(choice);
    if (problems.length > 0) { setErrors(problems); return; }
    // Built once per choice: "Create routine" pressed again after a failure
    // saves the same routine and chores (same ids) instead of a second copy.
    const key = JSON.stringify([pack.key, choice]);
    if (built.current?.key !== key) {
      built.current = { key, value: buildStarterRoutine(pack, choice, { parentId, nextOrder }) };
    }
    const { routine, chores } = built.current.value;
    void runSave(() => onCreate(routine, chores));
  }

  const btn = { minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' };

  return (
    <div ref={panelRef} tabIndex={-1} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}
      role="dialog" aria-modal="true" aria-labelledby="starter-title">
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0"
        style={{ borderColor: 'var(--th-border)', paddingTop: 'max(1rem, var(--sat))' }}>
        <button onClick={pack ? () => { setPack(null); setChoice(null); } : onCancel}
          className="rounded-2xl px-5 font-semibold text-lg active:opacity-70" style={btn}>
          {pack ? 'Back' : 'Cancel'}
        </button>
        <h1 id="starter-title" className="text-xl sm:text-2xl font-bold text-center px-2 min-w-0" style={{ color: 'var(--th-text-primary)' }}>
          {pack ? <><span className="sr-only">Preview: </span>{pack.title}</> : 'Templates'}
        </h1>
        {pack ? (
          <button onClick={create} disabled={saving}
            className="rounded-2xl px-5 font-semibold text-lg text-white active:opacity-80"
            style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}>
            Create routine
          </button>
        ) : <span style={{ minWidth: 96 }} />}
      </header>
      <SaveErrorNotice message={saveError} />

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {!pack && STARTER_PACKS.map((p) => (
          <button key={p.key} onClick={() => choose(p)}
            className="w-full flex items-center gap-4 rounded-3xl px-5 py-4 text-left active:opacity-70"
            style={{ backgroundColor: 'var(--th-bg-surface)' }}>
            <span className="text-5xl" aria-hidden="true">{p.icon}</span>
            <span className="flex-1">
              <span className="block text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{p.title}</span>
              <span className="block text-base" style={{ color: 'var(--th-text-secondary)' }}>{p.blurb}</span>
              <span className="block text-sm" style={{ color: 'var(--th-text-muted)' }}>
                {p.steps.length} steps · {p.startTime}–{p.endTime} · {p.weekDays.map((d) => DAY_NAMES[d]).join(' ')}
              </span>
            </span>
          </button>
        ))}

        {pack && choice && (
          <>
            {errors.length > 0 && (
              <ul role="alert" className="text-red-400 text-base space-y-1">
                {errors.map((e) => <li key={e}>{e}</li>)}
              </ul>
            )}

            <label className="flex flex-col gap-2 text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
              Name
              <input value={choice.title} maxLength={60} onChange={(e) => update({ title: e.target.value })}
                className="rounded-2xl px-5 py-4 text-xl" style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }} />
            </label>

            <fieldset className="space-y-2">
              <legend className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
                Steps <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}>(untick any you don't want)</span>
              </legend>
              {pack.steps.map((step) => {
                const on = choice.stepKeys.includes(step.key);
                return (
                  <label key={step.key} className="flex items-center gap-3 rounded-2xl px-4"
                    style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface)', opacity: on ? 1 : 0.55 }}>
                    <input type="checkbox" checked={on} className="w-6 h-6"
                      onChange={() => update({ stepKeys: pack.steps.map((s) => s.key).filter((k) => (k === step.key ? !on : choice.stepKeys.includes(k))) })} />
                    <span className="text-2xl" aria-hidden="true">{step.icon}</span>
                    <span className="flex-1 text-lg" style={{ color: 'var(--th-text-primary)' }}>{step.title}</span>
                    <span className="text-sm" style={{ color: 'var(--th-text-muted)' }}>{step.points} pt{step.points === 1 ? '' : 's'}</span>
                  </label>
                );
              })}
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>For</legend>
              {kids.length === 0 && (
                <p className="text-base" style={{ color: 'var(--th-text-muted)' }}>Add a child first.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {kids.map((c) => {
                  const on = choice.assigneeIds.includes(c.id);
                  return (
                    <button key={c.id} type="button" aria-pressed={on}
                      onClick={() => update({ assigneeIds: toggle(choice.assigneeIds, c.id) })}
                      className="rounded-2xl px-4 text-lg font-medium active:opacity-70"
                      style={{ minHeight: 56, backgroundColor: on ? c.color : 'var(--th-bg-surface)', color: on ? textOn(c.color) : 'var(--th-text-secondary)' }}>
                      <span aria-hidden="true">{on ? '✓ ' : ''}{c.icon} </span>{c.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-wrap gap-3">
              <label className="flex-1 flex flex-col gap-1 text-base" style={{ color: 'var(--th-text-secondary)' }}>
                Starts
                <input type="time" value={choice.startTime} onChange={(e) => update({ startTime: e.target.value })}
                  className="rounded-2xl px-4 text-xl" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)', colorScheme: 'dark' }} />
              </label>
              <label className="flex-1 flex flex-col gap-1 text-base" style={{ color: 'var(--th-text-secondary)' }}>
                Ends
                <input type="time" value={choice.endTime} onChange={(e) => update({ endTime: e.target.value })}
                  className="rounded-2xl px-4 text-xl" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)', colorScheme: 'dark' }} />
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Days</legend>
              <div className="flex flex-wrap gap-2">
                {DAY_ORDER.map((d) => {
                  const on = choice.weekDays.includes(d);
                  return (
                    <button key={d} type="button" aria-pressed={on} aria-label={DAY_FULL_NAMES[d]}
                      onClick={() => update({ weekDays: normaliseWeekDays(on ? choice.weekDays.filter((x) => x !== d) : [...choice.weekDays, d]) })}
                      className="rounded-2xl px-3 text-lg font-medium active:opacity-70"
                      style={{ minHeight: 56, minWidth: 64, backgroundColor: on ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface)', color: on ? 'var(--th-text-primary)' : 'var(--th-text-secondary)', boxShadow: on ? 'inset 0 0 0 2px var(--th-accent-text)' : undefined }}>
                      <span aria-hidden="true">{on ? '✓ ' : ''}{DAY_NAMES[d]}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
              Each step becomes a chore you can edit later (days, points, approval) under Chores.
            </p>

            <label className="flex flex-col gap-2 text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
              Bring with you <span style={{ color: 'var(--th-text-muted)', fontWeight: 400 }}>(one per line)</span>
              <textarea rows={3} value={choice.bringItems.join('\n')}
                onChange={(e) => update({ bringItems: e.target.value.split('\n') })}
                className="rounded-2xl px-5 py-3 text-lg" style={{ backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }} />
            </label>
          </>
        )}
      </div>
    </div>
  );
}
