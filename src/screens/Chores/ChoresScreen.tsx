/**
 * ChoresScreen - full tappable chore list for the active child.
 * Tap a pending/overdue chore to mark it done (optimistic update).
 *
 * Features:
 * - Filter tabs: All | To Do | Waiting | Done (see src/lib/choreStatus.ts for
 *   why the stored 'pending' status is NOT shown to families as "Pending")
 * - Undo toast (3 s window, pauseable) after marking a chore done
 * - Completion note: child can add a note via the toast before it dismisses
 * - Shows completion note + parent feedback on done chore cards
 * - Today's instances first, then overdue from past 7 days
 */
import { ProofPhoto } from '../../components/shared/ProofPhoto';
import { useState, useEffect, useRef, Fragment } from 'react';
import { useFocusTrap } from '../../hooks/useModalDialog';
import { useFamilyStore } from '../../store/familyStore';
import { useChoreStore } from '../../store/choreStore';
import { localDateStr, formatPoints } from '../../lib/utils';
import { useAgeGroup } from '../../hooks/useAgeGroup';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { speak } from '../../lib/speech';
import { playChime } from '../../lib/sound';
import { compressImage, savePhotoForInstance, removePhotoForInstance } from '../../lib/photo';
import { describeInstance, anyNeedsApproval, isChoreWork } from '../../lib/choreStatus';
import { carryOverCutoff, catchUpFloor } from '../../lib/carryOver';
import { ExtrasSheet } from './ExtrasSheet';
import { RoutineCard } from '../../components/kids/RoutineCard';
import { groupByRoutine, sortByRoutineOrder } from '../../lib/routineGrouping';
import type { RoutineGroup } from '../../lib/routineGrouping';
import type { ChoreBucket } from '../../lib/choreStatus';
import { useEggStore } from '../../store/eggStore';
import { choreEggsTriggered } from '../../lib/easterEggs';
import { EggHint } from '../../components/shared/EggHint';
import { reportSaveFailure } from '../../lib/saveStatus';
import type { ChoreInstance, FamilyMember, Chore } from '../../types';
import { announce, choreAnnouncement } from '../../lib/announce';
import { RoutineNowCard } from '../../components/kids/RoutineNowCard';
import { routineNow } from '../../lib/routineSchedule';
import { useNowTick } from '../../hooks/useNowTick';
import { useCalendarStore } from '../../store/calendarStore';
import { textOn, textColorFor } from '../../lib/contrast';

type ChoreFilter = 'all' | ChoreBucket;
type UndoToast = {
  instId: string; choreName: string; timerId: ReturnType<typeof setTimeout>;
  /** What the toast is offering to undo - a completion or a skip. */
  kind: 'done' | 'skip';
};

const FILTERS: { key: ChoreFilter; label: string }[] = [
  { key: 'all',     label: 'All' },
  { key: 'todo',    label: 'To Do' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'done',    label: 'Done' },
];

/**
 * The breadcrumbs. Each glyph appears only while its egg is actually
 * achievable - the sun before 07:00, the moon after 20:00, the broom only once
 * there is a list long enough to sweep. That timing is the clue: a kid who
 * notices the moon is only ever there at night has most of the answer.
 * EggHint itself hides anything already discovered.
 */
function ChoreEggHints({ memberId, choreCount }: { memberId: string; choreCount: number }) {
  const hour = new Date().getHours();
  return (
    <span className="flex items-center gap-1.5">
      {hour < 7  && <EggHint eggId="first-light"  memberId={memberId} />}
      {hour >= 20 && <EggHint eggId="last-light"  memberId={memberId} />}
      {choreCount >= 3 && <EggHint eggId="clean-sweep"  memberId={memberId} />}
      {choreCount >= 3 && <EggHint eggId="triple-crown" memberId={memberId} />}
    </span>
  );
}

export function ChoresScreen() {
  const members        = useFamilyStore((s) => s.members);
  const activeChildId  = useFamilyStore((s) => s.activeChildId);
  const chores         = useChoreStore((s) => s.chores);
  const instances      = useChoreStore((s) => s.instances);
  const completeInstance = useChoreStore((s) => s.completeInstance);
  const skipInstance     = useChoreStore((s) => s.skipInstance);
  const carryOverDays  = useChoreStore((s) => s.carryOverDays);
  const kidCanSkip     = useChoreStore((s) => s.kidCanSkip);
  const routines       = useChoreStore((s) => s.routines);
  const extrasEnabled  = useChoreStore((s) => s.extrasEnabled);
  const freeformEnabled = useChoreStore((s) => s.freeformExtrasEnabled);
  const claimBonusChore = useChoreStore((s) => s.claimBonusChore);
  const submitFreeform  = useChoreStore((s) => s.submitFreeformExtra);
  const undoInstance    = useChoreStore((s) => s.undoInstance);
  const setCompletionNote = useChoreStore((s) => s.setCompletionNote);
  const setCompletionPhoto = useChoreStore((s) => s.setCompletionPhoto);
  const isParentUnlocked = useFamilyStore((s) => s.isParentUnlocked);
  const ageGroup       = useAgeGroup();
  const fireEgg        = useEggStore((s) => s.fire);
  const tryRandomEgg   = useEggStore((s) => s.tryRandom);
  const hasFoundEgg    = useEggStore((s) => s.hasFound);

  // Little kids get a longer undo/photo window - 3 s is too quick at that age
  const undoDismissMs = ageGroup === 'little' ? 6000 : 3000;

  const [flashing,      setFlashing]      = useState<Set<string>>(new Set());
  const [undoToast,     setUndoToast]     = useState<UndoToast | null>(null);
  const [noteSheetOpen, setNoteSheetOpen] = useState(false);
  const [noteText,      setNoteText]      = useState('');
  // Escape closes the note sheet like Skip, but keeps the undo toast: a
  // keyboard user may still want to take the tick back.
  useEscapeKey(() => setNoteSheetOpen(false), noteSheetOpen);
  const noteSheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(noteSheetRef, noteSheetOpen && !!undoToast);
  const [photoSaving,   setPhotoSaving]   = useState(false);
  // Catch up starts closed on every visit: a clean list each morning is the
  // entire point, and persisting it open would undo that.
  const [catchUpOpen,   setCatchUpOpen]   = useState(false);
  const [extrasOpen,    setExtrasOpen]    = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  // Routine "now" card: re-checked every 30 s so the countdown and the
  // window opening or closing show up without a reload.
  const nowMs  = useNowTick(true, 30_000);
  const events = useCalendarStore((s) => s.events);
  // Completion timestamps from this session, for the "three in a row" egg.
  // A ref, not state: it must survive re-renders without causing one, and it
  // is intentionally not persisted - the streak is a moment, not a record.
  const completionTimesRef = useRef<number[]>([]);

  /** Called when the user picks an image from the file picker. */
  async function handlePhotoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !undoToast) return;
    // Capture toast values before async work - undoToast may be null by the
    // time compressImage resolves if the user tapped Undo concurrently.
    const instId     = undoToast.instId;
    const choreName  = undoToast.choreName;
    setPhotoSaving(true);
    try {
      const dataUrl = await compressImage(file);
      const takenAt = new Date().toISOString();
      await savePhotoForInstance(instId, dataUrl, takenAt);
      // Flags the saved chore only; writing the screen's copy back could
      // erase a grown-up's approval made while the photo was compressing.
      if (!(await setCompletionPhoto(instId, takenAt))) await removePhotoForInstance(instId);
    } catch {
      // silently ignore - photo is optional
    } finally {
      setPhotoSaving(false);
      // Reset input so the same file can be reselected
      if (photoInputRef.current) photoInputRef.current.value = '';
      // Restart the dismiss window now that the photo has been saved
      // (the previous timer was cleared when the 📷 button was tapped).
      const newTimerId = setTimeout(() => { setUndoToast(null); setNoteSheetOpen(false); }, undoDismissMs);
      setUndoToast({ instId, choreName, timerId: newTimerId, kind: 'done' });
    }
  }

  // ── Filter tab - default to 'todo' if the child has anything left to do ───
  // Must be declared before any early return to satisfy the Rules of Hooks.
  const [filter, setFilter] = useState<ChoreFilter>(() => {
    const hasTodo = instances.some(
      (i) => i.assigneeId === activeChildId && (i.status === 'pending' || i.status === 'overdue')
    );
    return hasTodo ? 'todo' : 'all';
  });

  // Cleanup toast timer on unmount
  useEffect(() => () => { if (undoToast) clearTimeout(undoToast.timerId); }, [undoToast]);

  const activeChild = members.find((m) => m.id === activeChildId);
  if (!activeChild) return null;

  const childColor = activeChild.color;
  const todayStr   = localDateStr();

  // ── Today's instances (unfiltered - used for progress dots) ──────────────
  const todayInstances = instances
    .filter((i) => i.assigneeId === activeChildId && i.dueDate === todayStr && isChoreWork(i))
    .sort((a, b) => {
      const order = { overdue: 0, pending: 1, done: 2, dismissed: 3 };
      return order[a.status] - order[b.status];
    });

  // ── The routine on right now, if its window is open ──────────────────────
  const current = routineNow({
    routines, chores, todayInstances, events,
    childId: activeChild.id, now: new Date(nowMs),
  });
  const nowCard = current && (
    <RoutineNowCard now={current} ageGroup={ageGroup} chores={chores} color={childColor} onDo={handleTap} />
  );

  // ── Unfinished chores from earlier ────────────────────────────────────────
  // Split at the family's carry-over window. Recent ones stay inline; anything
  // older folds into a collapsed "Catch up" section so the daily list stays
  // short WITHOUT a forgotten chore becoming unreachable - which is the whole
  // reason there are two buckets rather than one cut-off.
  const cutoffStr = carryOverCutoff(todayStr, carryOverDays);
  const floorStr  = catchUpFloor(todayStr);

  // A day recorded afterwards because the screen was off (`missed`) breaks the
  // streak and shows to parents, but is not put in front of the child: they
  // never saw that chore to do it.
  const pastOverdue = instances.filter(
    (i) => i.assigneeId === activeChildId && i.dueDate < todayStr && i.status === 'overdue' && !i.missed
  );
  const byNewestDue = (a: ChoreInstance, b: ChoreInstance) => b.dueDate.localeCompare(a.dueDate);

  const priorOverdue = pastOverdue.filter((i) => i.dueDate >= cutoffStr).sort(byNewestDue);
  const catchUp      = pastOverdue
    .filter((i) => i.dueDate < cutoffStr && i.dueDate >= floorStr)
    .sort(byNewestDue);

  // ── Filtered views ────────────────────────────────────────────────────────
  // Hide the Waiting pill for families who never use approval - a permanently
  // empty tab reads as a broken feature. If the pill disappears while it is
  // selected (the last approval chore was approved), fall back to All rather
  // than stranding the child on a tab they can no longer see or leave.
  const showWaitingPill = anyNeedsApproval([...todayInstances, ...priorOverdue, ...catchUp], chores);
  const visibleFilters  = showWaitingPill ? FILTERS : FILTERS.filter((f) => f.key !== 'waiting');
  const activeFilter: ChoreFilter = filter === 'waiting' && !showWaitingPill ? 'all' : filter;

  const filteredToday = todayInstances.filter(
    (i) => activeFilter === 'all' || describeInstance(i, chores).bucket === activeFilter
  );
  // Overdue chores are by definition not done, so they only belong under To Do.
  const filteredOverdue = activeFilter === 'all' || activeFilter === 'todo' ? priorOverdue : [];
  const filteredCatchUp = activeFilter === 'all' || activeFilter === 'todo' ? catchUp : [];

  /** Skipping is a judgement about what was actually needed, so it is a
   *  grown-up's call unless a family has explicitly handed it to the kids. */
  const canSkip = kidCanSkip || isParentUnlocked;

  // ── Extra credit ──────────────────────────────────────────────────────────
  // Bonus jobs still open to this child today. An empty assigneeIds list means
  // the job is offered to the family rather than handed to one child.
  const bonusOffers = extrasEnabled
    ? chores
        .filter((c) => c.bonus && c.active && !c.freeform)
        .filter((c) => c.assigneeIds.length === 0 || c.assigneeIds.includes(activeChildId!))
        .map((c) => {
          const takenToday = instances.filter(
            (i) => i.choreId === c.id && i.assigneeId === activeChildId &&
                   i.dueDate === todayStr && i.status !== 'dismissed'
          ).length;
          return { chore: c, remainingToday: (c.bonusLimitPerDay ?? 1) - takenToday };
        })
        .filter((o) => o.remainingToday > 0)
    : [];

  // Grouping runs on the already-filtered list, never before it - see
  // src/lib/routineGrouping.ts. That is what keeps the pills, the progress
  // counts and the celebration working untouched.
  const grouped = groupByRoutine(filteredToday, chores, routines);

  const canDescribeExtra = extrasEnabled && freeformEnabled;
  const showExtrasEntry  = extrasEnabled && (bonusOffers.length > 0 || canDescribeExtra);

  async function handleClaim(choreId: string) {
    await claimBonusChore(choreId, activeChildId!);
    setExtrasOpen(false);
    // Land on To Do, where the job the child just took on actually is.
    setFilter('todo');
  }

  async function handleDescribe(title: string) {
    await submitFreeform(activeChildId!, title);
    setExtrasOpen(false);
    setFilter('waiting');
  }

  // ── Progress counts (always unfiltered) ───────────────────────────────────
  const doneCount  = todayInstances.filter((i) => i.status === 'done').length;
  const totalCount = todayInstances.filter((i) => i.status !== 'dismissed').length;

  // ── Handlers ──────────────────────────────────────────────────────────────
  async function handleTap(inst: ChoreInstance) {
    if (inst.status === 'done' || inst.status === 'dismissed') return;
    // Captured before the await below - the child cannot change mid-tap, and
    // reading it up front keeps the egg code independent of the render closure.
    const childId = activeChild!.id;

    // Flash animation
    setFlashing((prev) => new Set(prev).add(inst.id));
    setTimeout(() => {
      setFlashing((prev) => { const next = new Set(prev); next.delete(inst.id); return next; });
    }, 600);

    // Decided from the stored chore: on a stale screen it may already be done,
    // or dismissed by a grown-up, and a tap must not overwrite that.
    const now  = new Date();
    let done: ChoreInstance | null;
    try {
      done = await completeInstance(inst.id, now.toISOString());
    } catch (err) {
      // The store writes disk before memory, so the chore is still undone on
      // screen; say so, with a retry, rather than leave the child guessing
      // (CODE_HEALTH_AUDIT.md C24). No undo toast or egg for a tick that
      // never happened.
      setFlashing((prev) => { const next = new Set(prev); next.delete(inst.id); return next; });
      reportSaveFailure(err, () => handleTap(inst));
      return;
    }
    if (!done) {
      setFlashing((prev) => { const next = new Set(prev); next.delete(inst.id); return next; });
      return;
    }
    // Replace any earlier toast only now: a refused tap leaves it running.
    if (undoToast) clearTimeout(undoToast.timerId);

    // Start the undo window (6 s for little mode, 3 s otherwise)
    const chore   = chores.find((c) => c.id === inst.choreId);
    const timerId = setTimeout(() => { setUndoToast(null); setNoteSheetOpen(false); }, undoDismissMs);
    setUndoToast({ instId: inst.id, choreName: chore?.title ?? 'Chore', timerId, kind: 'done' });
    announce(choreAnnouncement('done', chore?.title ?? 'Chore'));

    // ── Hidden surprises ────────────────────────────────────────────────────
    // Evaluated after the toast is up so an egg can never delay the feedback
    // the child is actually waiting on. Fires at most one egg per completion.
    completionTimesRef.current = [
      ...completionTimesRef.current.filter((t) => now.getTime() - t < 120_000),
      now.getTime(),
    ];
    const triggered = choreEggsTriggered({
      completed: done,
      // The just-completed instance is still 'pending' in the store snapshot
      // this render closed over, so substitute the updated copy.
      todayInstances: todayInstances.map((i) => (i.id === done.id ? done! : i)),
      recentCompletionsMs: completionTimesRef.current,
      now,
    });
    const undiscovered = triggered.find((id) => !hasFoundEgg(childId, id));
    // Prefer a first-time breadcrumb; otherwise take the random roll's chance.
    if (undiscovered) fireEgg(undiscovered, childId);
    else if (triggered.length > 0) fireEgg(triggered[0], childId);
    else tryRandomEgg(childId);
  }

  /**
   * Skip a chore that did not need doing.
   *
   * Reuses the existing 'dismissed' status rather than adding a new one, which
   * is why nothing downstream changes: describeInstance already maps dismissed
   * to no bucket, getStreak already ignores it, and the ledger never counted
   * it. pointValue is deliberately left untouched, so un-skipping later still
   * awards what the chore was always worth.
   */
  async function handleSkip(inst: ChoreInstance) {
    if (!(await skipInstance(inst.id))) return;
    if (undoToast) clearTimeout(undoToast.timerId);
    const chore = chores.find((c) => c.id === inst.choreId);
    const timerId = setTimeout(() => { setUndoToast(null); setNoteSheetOpen(false); }, undoDismissMs);
    setUndoToast({
      instId: inst.id,
      choreName: inst.choreTitle ?? chore?.title ?? 'Chore',
      timerId,
      kind: 'skip',
    });
    announce(choreAnnouncement('skip', inst.choreTitle ?? chore?.title ?? 'Chore'));
  }

  async function handleUndo() {
    if (!undoToast) return;
    clearTimeout(undoToast.timerId);
    // Decided by the store from the saved chore, so an Undo can never
    // reverse a grown-up's approval that landed inside the undo window. It
    // clears the completion (photo included) or un-skips; null means there
    // was nothing it may undo, and the chore simply stays as it is.
    const undone = await undoInstance(undoToast.instId, undoToast.kind);
    if (undone) {
      announce(choreAnnouncement(undoToast.kind === 'skip' ? 'undo-skip' : 'undo-done', undoToast.choreName));
    }
    setNoteSheetOpen(false);
    setUndoToast(null);
  }

  async function handleSaveNote() {
    if (!undoToast) return;
    // Changes the note on the saved chore and nothing else: writing the
    // screen's copy back could erase an approval made in the meantime.
    await setCompletionNote(undoToast.instId, noteText);
    setNoteSheetOpen(false);
    setUndoToast(null);
  }

  // ── Render helpers ────────────────────────────────────────────────────────
  // Plain functions called as renderX(...), not components used as <X />.
  // Declared inside this component, a component would be a NEW type on every
  // render, so React unmounted and remounted every card each time anything
  // changed - resetting animations and focus, and redoing all their DOM.

  /** Entry point into the extras sheet, shown below the day's chores. */
  function renderExtrasEntry() {
    if (!showExtrasEntry) return null;
    return (
      <button
        onClick={() => setExtrasOpen(true)}
        className="w-full flex items-center gap-3 rounded-2xl px-4 mt-3 active:opacity-70"
        style={{ minHeight: 72, backgroundColor: `${childColor}15` }}
      >
        <span className="text-2xl">🎁</span>
        <span className="text-lg font-semibold" style={{ color: textColorFor(childColor) }}>
          Extra jobs
        </span>
        {bonusOffers.length > 0 && (
          <span
            className="text-sm font-bold px-2 py-0.5 rounded-full"
            style={{ backgroundColor: `${childColor}25`, color: textColorFor(childColor) }}
          >
            {bonusOffers.length}
          </span>
        )}
        <span className="ml-auto text-lg" style={{ color: 'var(--th-text-muted)' }} aria-hidden="true">›</span>
      </button>
    );
  }

  const extrasSheet = extrasOpen && activeChild ? (
    <ExtrasSheet
      child={activeChild}
      offers={bonusOffers}
      canDescribe={canDescribeExtra}
      onClaim={handleClaim}
      onDescribe={handleDescribe}
      onClose={() => setExtrasOpen(false)}
    />
  ) : null;

  // ── Sub-components ────────────────────────────────────────────────────────

  /**
   * An unfinished chore from an earlier day, with the option to skip it.
   *
   * Skip is offered only here, never on today's untried chores - a child who
   * could dismiss this morning's list before attempting it would be skipping
   * chores, not recording that one was not needed.
   */
  function renderPastChoreCard(inst: ChoreInstance) {
    const dueLabel = new Date(inst.dueDate + 'T12:00:00').toLocaleDateString([], {
      weekday: 'short', month: 'short', day: 'numeric',
    });
    return (
      <div>
        <p className="text-xs px-1 pb-1" style={{ color: 'var(--th-text-muted)' }}>Due {dueLabel}</p>
        {renderChoreCard(inst)}
        {canSkip && (
          <button
            onClick={() => handleSkip(inst)}
            className="mt-1 ml-1 text-sm font-medium active:opacity-70"
            style={{ color: 'var(--th-text-muted)', minHeight: 44 }}
          >
            ⤫ Skip - wasn't needed
          </button>
        )}
      </div>
    );
  }

  function renderChoreCard(inst: ChoreInstance) {
    const chore     = chores.find((c) => c.id === inst.choreId);
    if (!chore) return null;

    const isDone    = inst.status === 'done';
    const isOverdue = inst.status === 'overdue';
    const isPending = inst.status === 'pending';
    const isFlash   = flashing.has(inst.id);
    // Snapshot-aware (see lib/choreStatus.ts) so the badge and the points
    // ledger always agree, even after a parent edits the chore.
    const { awaitingApproval, points } = describeInstance(inst, chores);
    const tappable  = isPending || isOverdue;

    let bgColor = `${childColor}15`;
    if (isDone)    bgColor = '#16a34a20';
    if (isOverdue) bgColor = '#dc262620';
    if (isFlash)   bgColor = `${childColor}55`;

    return (
      <button
        onClick={() => handleTap(inst)}
        disabled={!tappable}
        className="w-full flex items-center gap-4 rounded-2xl px-4 py-4 transition-all duration-200 text-left disabled:active:scale-100 focus:outline-none"
        style={{ backgroundColor: bgColor, minHeight: 80, transform: isFlash ? 'scale(0.97)' : undefined }}
        aria-label={`${inst.choreTitle ?? chore.title} - ${inst.status}`}
      >
        <span className="text-3xl flex-shrink-0 select-none">
          {isFlash ? '✨' : isDone ? '✅' : isOverdue ? '⚠️' : '⬜'}
        </span>

        {/* Title + notes column */}
        <div className="flex-1 flex flex-col gap-0.5 min-w-0">
          <span
            className="text-xl font-medium leading-tight line-clamp-2 break-words"
            style={{
              color: isDone ? '#86efac' : isOverdue ? '#fca5a5' : 'var(--th-text-primary)',
              textDecoration: isDone ? 'line-through' : undefined,
            }}
          >
            {inst.choreTitle ?? chore.title}
          </span>
          {!isDone && inst.sentBackAt && (
            <p className="text-sm font-medium" style={{ color: 'var(--th-text-secondary)' }}>
              ↩ {inst.sentBackNote ? `Sent back: "${inst.sentBackNote}"` : 'Sent back - have another go'}
            </p>
          )}
          {isDone && inst.completionNote && (
            <p className="text-sm italic" style={{ color: 'var(--th-text-muted)' }}>
              📝 "{inst.completionNote}"
            </p>
          )}
          {isDone && inst.parentNote && (
            <p className="text-sm italic" style={{ color: 'var(--th-text-muted)' }}>
              💬 "{inst.parentNote}"
            </p>
          )}
          {isDone && (
            <ProofPhoto
              instance={inst}
              alt="Photo proof"
              className="rounded-xl mt-1 object-cover"
              size={56}
            />
          )}
        </div>

        <span
          className="text-base font-bold px-3 py-1 rounded-full flex-shrink-0"
          style={
            isDone
              ? { color: '#16a34a', backgroundColor: '#16a34a22' }
              : isOverdue
              ? { color: '#ef4444', backgroundColor: '#ef444422' }
              : { color: textColorFor(childColor), backgroundColor: `${childColor}22` }
          }
        >
          {awaitingApproval ? '⏳ Waiting' : isDone ? '✓ Done' : isOverdue ? 'Overdue' : `+${formatPoints(points)}`}
        </span>
      </button>
    );
  }

  // ── Age-group dispatch ────────────────────────────────────────────────────
  if (ageGroup === 'little') {
    return (
      <>
        {/* Hidden camera input - shared with LittleChoresView via callback */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handlePhotoFile}
          aria-hidden
        />
        <LittleChoresView
          activeChild={activeChild}
          nowCard={nowCard}
          // Flattened, with no routine headers - nesting is a comprehension
          // burden at 3 to 5. Still ordered by routine, so "get dressed" comes
          // before "brush teeth" because that is the order of the morning.
          instances={sortByRoutineOrder([...filteredToday, ...filteredOverdue], chores, routines)}
          chores={chores}
          onMarkDone={handleTap}
          flashing={flashing}
          undoToast={undoToast}
          handleUndo={handleUndo}
          onOpenCamera={() => {
            if (undoToast) clearTimeout(undoToast.timerId);
            photoInputRef.current?.click();
          }}
          photoSaving={photoSaving}
        />
      </>
    );
  }

  if (ageGroup === 'kid') {
    return (
      <>
        {/* Hidden camera input - shared with KidChoresView via callback */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handlePhotoFile}
          aria-hidden
        />
        <KidChoresView
          activeChild={activeChild}
          nowCard={nowCard}
          groups={grouped.groups}
          allInstances={[...grouped.ungrouped, ...filteredOverdue]}
          catchUpInstances={filteredCatchUp}
          extrasEntry={renderExtrasEntry()}
          extrasSheet={extrasSheet}
          canSkip={canSkip}
          onSkip={handleSkip}
          chores={chores}
          doneCount={doneCount}
          totalCount={totalCount}
          onMarkDone={handleTap}
          flashing={flashing}
          undoToast={undoToast}
          noteSheetOpen={noteSheetOpen}
          noteText={noteText}
          setNoteText={setNoteText}
          setNoteSheetOpen={setNoteSheetOpen}
          handleUndo={handleUndo}
          handleSaveNote={handleSaveNote}
          onOpenCamera={() => {
            if (undoToast) clearTimeout(undoToast.timerId);
            photoInputRef.current?.click();
          }}
          photoSaving={photoSaving}
        />
      </>
    );
  }

  return (
    <div className="flex flex-col h-full" style={{ position: 'relative' }}>

      {/* Progress header */}
      <div
        className="px-5 py-4 flex items-center justify-between border-b flex-shrink-0"
        style={{ backgroundColor: `${childColor}10`, borderColor: 'var(--th-border)' }}
      >
        <div>
          <p className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
            {doneCount} / {totalCount} done
          </p>
          <p className="text-base flex items-center gap-2" style={{ color: 'var(--th-text-secondary)' }}>
            Today's chores
            <ChoreEggHints memberId={activeChild.id} choreCount={totalCount} />
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end max-w-[60%]">
          {totalCount > 0 && Array.from({ length: totalCount }).map((_, i) => (
            <div
              key={i}
              className="rounded-full transition-colors duration-300"
              style={{ width: 14, height: 14, backgroundColor: i < doneCount ? childColor : 'var(--th-bg-surface-raised)' }}
            />
          ))}
        </div>
      </div>

      {/* Filter pills */}
      <div className="flex gap-2 px-4 pt-3 pb-1 flex-shrink-0">
        {visibleFilters.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            aria-pressed={activeFilter === f.key}
            className="flex-1 flex items-center justify-center rounded-2xl font-semibold text-base transition-all active:scale-95"
            style={{
              minHeight: 48,
              backgroundColor: activeFilter === f.key ? childColor : 'var(--th-bg-surface-raised)',
              color: activeFilter === f.key ? textOn(childColor) : 'var(--th-text-secondary)',
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Chore list */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">

        {/* Empty state */}
        {/* Catch up counts here too: "All caught up!" sitting directly above a
            "Catch up (5)" row contradicts itself. */}
        {filteredToday.length === 0 && filteredOverdue.length === 0 && filteredCatchUp.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3">
            {activeFilter === 'done' && doneCount === 0 ? (
              <>
                <span className="text-5xl">⬜</span>
                <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>Nothing completed yet.</p>
              </>
            ) : activeFilter === 'waiting' ? (
              <>
                <span className="text-6xl">👍</span>
                <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>Nothing waiting on a grown-up.</p>
              </>
            ) : activeFilter === 'todo' ? (
              <>
                <span className="text-6xl">🎉</span>
                <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>All caught up!</p>
              </>
            ) : (
              <>
                <span className="text-6xl">🎉</span>
                <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>No chores today!</p>
              </>
            )}
          </div>
        )}

        {nowCard}

        {grouped.groups.map((g) => (
          <RoutineCard
            key={g.routine.id}
            routine={g.routine}
            doneCount={g.doneCount}
            totalCount={g.totalCount}
            color={childColor}
          >
            {g.instances.map((inst) => <Fragment key={inst.id}>{renderChoreCard(inst)}</Fragment>)}
          </RoutineCard>
        ))}

        {grouped.ungrouped.map((inst) => <Fragment key={inst.id}>{renderChoreCard(inst)}</Fragment>)}

        {/* All done celebration (All/To Do tabs only) */}
        {activeFilter !== 'done' && activeFilter !== 'waiting' && totalCount > 0 && doneCount === totalCount && (
          <div
            className="mx-0 rounded-2xl px-5 py-3 text-center text-lg font-bold"
            style={{ backgroundColor: `${childColor}22`, color: textColorFor(childColor) }}
          >
            🎉 All done for today!
          </div>
        )}

        {/* Prior overdue section */}
        {filteredOverdue.length > 0 && (
          <>
            <div className="pt-3 pb-1 px-1 flex items-center gap-2">
              <span className="text-base font-bold" style={{ color: '#f87171' }}>⚠️ Still due from earlier</span>
              <span
                className="text-xs font-bold px-2 py-0.5 rounded-full"
                style={{ backgroundColor: '#ef444422', color: '#f87171' }}
              >
                {filteredOverdue.length}
              </span>
            </div>
            <p className="text-sm px-1 pb-1" style={{ color: 'var(--th-text-muted)' }}>
              Tap to mark it done. It still counts!
            </p>
            {filteredOverdue.map((inst) => <Fragment key={inst.id}>{renderPastChoreCard(inst)}</Fragment>)}
          </>
        )}

        {/* Catch up - older than the family's carry-over window.
            Collapsed, but never gone: a chore the child simply forgot has to
            stay one tap away, which is the whole reason shortening the window
            is safe. */}
        {filteredCatchUp.length > 0 && (
          <>
            <button
              onClick={() => setCatchUpOpen((p) => !p)}
              className="w-full flex items-center gap-3 rounded-2xl px-4 mt-3 active:opacity-70"
              style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)' }}
              aria-expanded={catchUpOpen}
            >
              <span className="text-2xl">⏰</span>
              <span className="text-lg font-semibold" style={{ color: 'var(--th-text-secondary)' }}>
                Catch up
              </span>
              <span
                className="text-sm font-bold px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-muted)' }}
              >
                {filteredCatchUp.length}
              </span>
              <span
                className="ml-auto text-lg transition-transform duration-200"
                style={{ color: 'var(--th-text-muted)', transform: catchUpOpen ? 'rotate(90deg)' : 'none' }}
                aria-hidden="true"
              >
                ›
              </span>
            </button>
            {catchUpOpen && filteredCatchUp.map((inst) => (
              <Fragment key={inst.id}>{renderPastChoreCard(inst)}</Fragment>
            ))}
          </>
        )}

        {renderExtrasEntry()}
      </div>

      {extrasSheet}

      {/* Completion note sheet */}
      {noteSheetOpen && undoToast && (
        <div
          className="fixed inset-0 flex items-end"
          style={{ zIndex: 60, backgroundColor: 'rgba(0,0,0,0.6)' }}
          onClick={() => { setNoteSheetOpen(false); setUndoToast(null); }}
        >
          <div
            ref={noteSheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`Note for ${undoToast.choreName}`}
            className="w-full rounded-t-3xl p-5 space-y-4"
            style={{ backgroundColor: 'var(--th-bg-surface)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>
              📝 Note for {undoToast.choreName}
            </p>
            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="How did it go? (optional)"
              rows={3}
              autoFocus
              className="w-full rounded-2xl px-4 py-3 text-base resize-none focus:outline-none"
              style={{
                backgroundColor: 'var(--th-bg-surface-raised)',
                color: 'var(--th-text-primary)',
                border: '1px solid var(--th-border)',
              }}
            />
            <div className="flex gap-3">
              <button
                onClick={() => { setNoteSheetOpen(false); setUndoToast(null); }}
                className="flex-1 rounded-2xl font-semibold text-base active:opacity-70"
                style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
              >
                Skip
              </button>
              <button
                onClick={handleSaveNote}
                className="flex-1 rounded-2xl font-bold text-base active:opacity-80"
                style={{ minHeight: 64, backgroundColor: childColor, color: textOn(childColor) }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden camera/file input for photo proof */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handlePhotoFile}
        aria-hidden
      />

      {/* Undo toast */}
      {undoToast && !noteSheetOpen && (
        <div
          className="flex items-center gap-2 rounded-2xl px-4 py-3 shadow-lg"
          style={{
            position: 'absolute',
            bottom: 16,
            left: 16,
            right: 16,
            zIndex: 50,
            backgroundColor: 'var(--th-bg-surface-raised)',
          }}
        >
          <p className="text-base font-medium flex-1 min-w-0 truncate" style={{ color: 'var(--th-text-primary)' }}>
            ✅ <span className="font-semibold">{undoToast.choreName}</span> done
          </p>
          <button
            onClick={() => {
              if (undoToast) clearTimeout(undoToast.timerId);
              photoInputRef.current?.click();
            }}
            disabled={photoSaving}
            className="font-medium text-sm rounded-xl px-3 active:opacity-70 flex-shrink-0"
            style={{ minHeight: 48, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
            title="Add photo proof"
          >
            {photoSaving ? '⏳' : '📷'}
          </button>
          <button
            onClick={() => {
              if (undoToast) clearTimeout(undoToast.timerId);
              setNoteText('');
              setNoteSheetOpen(true);
            }}
            className="font-medium text-sm rounded-xl px-3 active:opacity-70 flex-shrink-0"
            style={{ minHeight: 48, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
          >
            📝 Note
          </button>
          <button
            onClick={handleUndo}
            className="font-bold text-base rounded-xl px-4 text-white active:opacity-70 flex-shrink-0"
            style={{ minHeight: 48, backgroundColor: 'var(--th-accent)' }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Little (3-5) chores view ─────────────────────────────────────────────────
// Full-width picture cards, giant touch targets, read-aloud, celebration flash.

function LittleChoresView({
  activeChild, nowCard, instances, chores, onMarkDone, flashing,
  undoToast, handleUndo, onOpenCamera, photoSaving,
}: {
  activeChild: FamilyMember;
  /** The routine on right now, drawn for this age (null outside a window). */
  nowCard: React.ReactNode;
  instances: ChoreInstance[];
  chores: Chore[];
  onMarkDone: (inst: ChoreInstance) => void;
  flashing: Set<string>;
  undoToast: { instId: string; choreName: string; timerId: ReturnType<typeof setTimeout> } | null;
  handleUndo: () => void;
  onOpenCamera?: () => void;
  photoSaving: boolean;
}) {
  const pending = instances.filter((i) => i.status === 'pending' || i.status === 'overdue');
  const done    = instances.filter((i) => i.status === 'done');
  const totalCount = instances.filter((i) => i.status !== 'dismissed').length;
  const doneCount  = done.length;
  const allDone    = totalCount > 0 && doneCount === totalCount;

  // Visual stars for progress (max 5 shown, then +N)
  const MAX_STARS = 5;
  const starsFull = Math.min(doneCount, MAX_STARS);
  const starsEmpty = Math.min(totalCount - doneCount, MAX_STARS - starsFull);
  const overflow   = doneCount > MAX_STARS ? doneCount - MAX_STARS : 0;

  return (
    <div className="flex flex-col h-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-page)', position: 'relative' }}>
      {/* Friendly header */}
      <div
        className="px-5 py-5 flex-shrink-0 flex flex-col items-center gap-3"
        style={{ backgroundColor: `${activeChild.color}15` }}
      >
        <p className="text-3xl font-bold text-center flex items-center gap-2" style={{ color: textColorFor(activeChild.color) }}>
          {allDone ? '🎉 All done!' : `Hi ${activeChild.icon}!`}
          <ChoreEggHints memberId={activeChild.id} choreCount={totalCount} />
        </p>
        {/* Star progress - visual, no numbers */}
        <div className="flex items-center gap-1.5 text-4xl">
          {Array.from({ length: starsFull }).map((_, i) => <span key={`f${i}`}>⭐</span>)}
          {Array.from({ length: starsEmpty }).map((_, i) => <span key={`e${i}`} style={{ opacity: 0.25 }}>⭐</span>)}
          {overflow > 0 && <span className="text-base font-bold ml-1" style={{ color: textColorFor(activeChild.color) }}>+{overflow}</span>}
        </div>
        {allDone && (
          <p className="text-xl font-semibold text-center" style={{ color: textColorFor(activeChild.color) }}>
            Great job! 🌟
          </p>
        )}
      </div>

      {/* Chore cards */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {nowCard}
        {totalCount === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-4">
            <span className="text-7xl">🎉</span>
            <p className="text-2xl font-bold text-center" style={{ color: textColorFor(activeChild.color) }}>Nothing to do today!</p>
          </div>
        )}

        {pending.map((inst) => {
          const chore     = chores.find((c) => c.id === inst.choreId);
          if (!chore) return null;
          const isFlash   = flashing.has(inst.id);
          const isOverdue = inst.status === 'overdue';

          return (
            <div
              key={inst.id}
              className={isFlash ? 'celebrate-card' : ''}
              style={{
                backgroundColor: isFlash ? '#16a34a33' : isOverdue ? '#dc262618' : `${activeChild.color}12`,
                borderRadius: 24,
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                minHeight: 120,
                border: `2px solid ${isFlash ? '#16a34a' : isOverdue ? '#dc2626' : activeChild.color + '44'}`,
              }}
            >
              {/* Big icon */}
              <div
                className="flex items-center justify-center flex-shrink-0 rounded-2xl select-none"
                style={{ width: 80, height: 80, backgroundColor: `${activeChild.color}22`, fontSize: 48 }}
              >
                {chore.icon || '⭐'}
              </div>

              {/* Title + speak */}
              <div className="flex-1 flex flex-col gap-2 min-w-0">
                <p className="text-2xl font-bold leading-tight line-clamp-2 break-words" style={{ color: 'var(--th-text-primary)' }}>
                  {chore.title}
                </p>
                {inst.sentBackAt && (
                  <p className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
                    ↩ {inst.sentBackNote ? `"${inst.sentBackNote}"` : 'Have another go'}
                  </p>
                )}
                <button
                  // A little one may not read the note, so "Hear it" says it too.
                  onClick={(e) => { e.stopPropagation(); speak(inst.sentBackAt ? `${chore.title}. ${inst.sentBackNote ?? 'Have another go.'}` : chore.title); }}
                  className="flex items-center gap-2 text-base font-medium rounded-xl px-3 py-1 active:opacity-70 w-fit"
                  style={{ backgroundColor: `${activeChild.color}20`, color: textColorFor(activeChild.color), minHeight: 44, minWidth: 44 }}
                  aria-label={`Read aloud: ${chore.title}`}
                >
                  🔊 Hear it
                </button>
              </div>

              {/* Giant done button - plays chime + celebrates on tap */}
              <button
                onClick={() => { playChime(); onMarkDone(inst); }}
                className="flex-shrink-0 flex items-center justify-center rounded-2xl font-bold transition-all active:scale-90"
                style={{
                  width: 80, height: 80,
                  backgroundColor: activeChild.color,
                  color: textOn(activeChild.color),
                  fontSize: 36,
                }}
                aria-label={`Mark ${chore.title} done`}
              >
                ✓
              </button>
            </div>
          );
        })}

        {/* Done chores (greyed, smaller) */}
        {done.length > 0 && pending.length > 0 && (
          <p className="text-base text-center pt-2" style={{ color: 'var(--th-text-muted)' }}>✅ Already done:</p>
        )}
        {done.map((inst) => {
          const chore = chores.find((c) => c.id === inst.choreId);
          if (!chore) return null;
          return (
            <div
              key={inst.id}
              className="flex items-center gap-4 rounded-2xl px-5 opacity-50"
              style={{ minHeight: 72, backgroundColor: '#16a34a18' }}
            >
              <span className="text-3xl flex-shrink-0">{chore.icon || '✅'}</span>
              <p className="text-xl font-medium line-clamp-2 break-words" style={{ color: '#86efac', textDecoration: 'line-through' }}>{chore.title}</p>
              <ProofPhoto
                instance={inst}
                alt="Photo"
                className="rounded-xl object-cover ml-auto flex-shrink-0"
                size={48}
              />
            </div>
          );
        })}
      </div>

      {/* Post-completion toast - picture-first: big camera + undo buttons */}
      {undoToast && (
        <div
          className="flex items-center gap-3 rounded-3xl px-5 py-4 shadow-lg"
          style={{
            position: 'absolute',
            bottom: 16,
            left: 16,
            right: 16,
            zIndex: 50,
            backgroundColor: 'var(--th-bg-surface-raised)',
            border: `2px solid ${activeChild.color}55`,
          }}
        >
          <span className="text-4xl flex-shrink-0">🌟</span>
          <p className="text-xl font-bold flex-1 min-w-0" style={{ color: 'var(--th-text-primary)' }}>
            Yay!
          </p>
          {onOpenCamera && (
            <button
              onClick={onOpenCamera}
              disabled={photoSaving}
              className="flex items-center justify-center rounded-2xl text-3xl active:opacity-70 flex-shrink-0"
              style={{ width: 72, height: 72, backgroundColor: `${activeChild.color}25` }}
              aria-label="Take a picture"
              title="Take a picture"
            >
              {photoSaving ? '⏳' : '📷'}
            </button>
          )}
          <button
            onClick={handleUndo}
            className="flex items-center justify-center rounded-2xl text-3xl active:opacity-70 flex-shrink-0"
            style={{ width: 72, height: 72, backgroundColor: 'var(--th-bg-surface)' }}
            aria-label="Undo"
            title="Undo"
          >
            ↩️
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Kid (6-9) chores view ────────────────────────────────────────────────────
// Icons + short words, star labels, no jargon, speak buttons.

function KidChoresView({
  activeChild, nowCard, groups, allInstances, catchUpInstances, extrasEntry, extrasSheet,
  chores, doneCount, totalCount,
  onMarkDone, flashing, canSkip, onSkip,
  undoToast, noteSheetOpen, noteText, setNoteText, setNoteSheetOpen,
  handleUndo, handleSaveNote, onOpenCamera, photoSaving,
}: {
  activeChild: FamilyMember;
  /** The routine on right now, drawn for this age (null outside a window). */
  nowCard: React.ReactNode;
  /** Chores that belong to a routine, already grouped and counted. */
  groups: RoutineGroup[];
  /** Everything not in a routine, plus carried-over chores. */
  allInstances: ChoreInstance[];
  /** Older than the carry-over window - folded away, but still reachable. */
  catchUpInstances: ChoreInstance[];
  /** Rendered by the parent so both age views show the identical control. */
  extrasEntry: React.ReactNode;
  extrasSheet: React.ReactNode;
  chores: Chore[];
  doneCount: number;
  totalCount: number;
  onMarkDone: (inst: ChoreInstance) => void;
  flashing: Set<string>;
  canSkip: boolean;
  onSkip: (inst: ChoreInstance) => void;
  undoToast: UndoToast | null;
  noteSheetOpen: boolean;
  noteText: string;
  setNoteText: (t: string) => void;
  setNoteSheetOpen: (v: boolean) => void;
  handleUndo: () => void;
  handleSaveNote: () => void;
  onOpenCamera?: () => void;
  photoSaving: boolean;
}) {
  const kidNoteSheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(kidNoteSheetRef, noteSheetOpen && !!undoToast);
  const childColor = activeChild.color;
  const allDone    = totalCount > 0 && doneCount === totalCount;
  const [catchUpOpen, setCatchUpOpen] = useState(false);

  /** One chore card. Extracted so the Catch up section renders the identical
   *  card rather than a second copy that could drift from this one. */
  function renderCard(inst: ChoreInstance) {

        const chore     = chores.find((c) => c.id === inst.choreId);
        if (!chore) return null;
        const isDone    = inst.status === 'done';
        const isOverdue = inst.status === 'overdue';
        const isPending = inst.status === 'pending';
        const isFlash   = flashing.has(inst.id);
        const { awaitingApproval, points } = describeInstance(inst, chores);
        const tappable  = isPending || isOverdue;

        let bgColor = `${childColor}12`;
        if (isDone)    bgColor = '#16a34a1a';
        if (isOverdue) bgColor = '#dc26261a';
        if (isFlash)   bgColor = `${childColor}44`;

    // Skip only on chores from an earlier day - never on today's untried list,
    // where it would be a way to dismiss the morning rather than to record
    // that something was not needed.
    const showSkip = canSkip && isOverdue;

    const card = (
          <button
            onClick={() => tappable && onMarkDone(inst)}
            disabled={!tappable}
            className="w-full flex items-center gap-3 rounded-2xl px-3 py-3 transition-all duration-200 text-left disabled:active:scale-100 focus:outline-none"
            style={{ backgroundColor: bgColor, minHeight: 88, transform: isFlash ? 'scale(0.97)' : undefined }}
          >
            {/* Chore picture */}
            <span className="text-4xl flex-shrink-0 select-none" style={{ minWidth: 44, textAlign: 'center' }}>
              {isFlash ? '✨' : isDone ? '✅' : (chore.icon || (isOverdue ? '⚠️' : '⬜'))}
            </span>

            {/* Title */}
            <div className="flex-1 flex flex-col gap-0.5 min-w-0">
              <span
                className="text-xl font-medium leading-tight line-clamp-2 break-words"
                style={{
                  color: isDone ? '#86efac' : isOverdue ? '#fca5a5' : 'var(--th-text-primary)',
                  textDecoration: isDone ? 'line-through' : undefined,
                }}
              >
                {chore.title}
              </span>
              {!isDone && inst.sentBackAt && (
                <p className="text-sm font-medium" style={{ color: 'var(--th-text-secondary)' }}>
                  ↩ {inst.sentBackNote ? `Sent back: "${inst.sentBackNote}"` : 'Sent back - have another go'}
                </p>
              )}
            </div>

            {/* Status badge */}
            <span
              className="text-base font-bold px-3 py-1 rounded-full flex-shrink-0"
              style={
                isDone
                  ? { color: '#16a34a', backgroundColor: '#16a34a22' }
                  : isOverdue
                  ? { color: '#f87171', backgroundColor: '#ef444422' }
                  : { color: textColorFor(childColor), backgroundColor: `${childColor}22` }
              }
            >
              {awaitingApproval
                ? '⏳ Waiting'
                : isDone
                ? '✓ Done'
                : isOverdue
                ? 'Not yet'
                : `⭐ ${points}`}
            </span>
          </button>
    );

    // Read-aloud is a real button beside the card, not a control nested
    // inside the card's button: screen readers can't reach a nested one, and
    // Space on it used to reach the card too and mark the chore done.
    // A done chore keeps the same row shape with an empty slot, so the card
    // doesn't widen (and remount, cutting off its flash) the moment it's done.
    const row = (
      <div className="flex items-stretch gap-2">
        <div className="flex-1 min-w-0">{card}</div>
        {isDone ? (
          <div aria-hidden="true" className="flex-shrink-0" style={{ width: 64 }} />
        ) : (
          <button
            type="button"
            onClick={() => speak(chore.title)}
            className="flex-shrink-0 rounded-2xl text-2xl active:opacity-70 inline-flex items-center justify-center"
            style={{ backgroundColor: `${childColor}18`, color: textColorFor(childColor), minWidth: 64, minHeight: 64 }}
            aria-label={`Hear: ${chore.title}`}
          >
            <span aria-hidden="true">🔊</span>
          </button>
        )}
      </div>
    );

    if (!showSkip) return <div key={inst.id}>{row}</div>;
    return (
      <div key={inst.id}>
        {row}
        <button
          onClick={() => onSkip(inst)}
          className="mt-1 ml-1 text-base font-medium active:opacity-70"
          style={{ color: 'var(--th-text-muted)', minHeight: 44 }}
        >
          ⤫ Skip - wasn&apos;t needed
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full" style={{ position: 'relative' }}>
      {/* Progress header - star count, no dot grid */}
      <div
        className="px-5 py-4 border-b flex-shrink-0 flex items-center justify-between"
        style={{ backgroundColor: `${childColor}10`, borderColor: 'var(--th-border)' }}
      >
        <div>
          <p className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
            {allDone ? '🎉 All done!' : `${doneCount} of ${totalCount} done`}
          </p>
          <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
            {allDone ? 'Great work today!' : "Today's jobs"}
          </p>
        </div>
        <div className="flex items-center gap-1 text-2xl">
          {Array.from({ length: Math.min(doneCount, 5) }).map((_, i) => <span key={i}>⭐</span>)}
          {doneCount > 5 && <span className="text-sm font-bold ml-1" style={{ color: textColorFor(childColor) }}>+{doneCount - 5}</span>}
        </div>
      </div>

      {/* Chore list */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
        {nowCard}
        {allInstances.length === 0 && groups.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3">
            <span className="text-6xl">🎉</span>
            <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>No jobs today!</p>
          </div>
        )}
        {groups.map((g) => (
          <RoutineCard
            key={g.routine.id}
            routine={g.routine}
            doneCount={g.doneCount}
            totalCount={g.totalCount}
            color={childColor}
          >
            {g.instances.map(renderCard)}
          </RoutineCard>
        ))}

        {allInstances.map(renderCard)}

        {/* Catch up - older than the family's window. Collapsed, never gone:
            a chore the child forgot must stay reachable. */}
        {catchUpInstances.length > 0 && (
          <>
            <button
              onClick={() => setCatchUpOpen((p) => !p)}
              className="w-full flex items-center gap-3 rounded-2xl px-4 mt-3 active:opacity-70"
              style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)' }}
              aria-expanded={catchUpOpen}
            >
              <span className="text-3xl">⏰</span>
              <span className="text-lg font-semibold" style={{ color: 'var(--th-text-secondary)' }}>
                Catch up
              </span>
              <span
                className="text-base font-bold px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-muted)' }}
              >
                {catchUpInstances.length}
              </span>
              <span
                className="ml-auto text-xl transition-transform duration-200"
                style={{ color: 'var(--th-text-muted)', transform: catchUpOpen ? 'rotate(90deg)' : 'none' }}
                aria-hidden="true"
              >
                ›
              </span>
            </button>
            {catchUpOpen && catchUpInstances.map(renderCard)}
          </>
        )}

        {extrasEntry}
      </div>

      {extrasSheet}

      {/* Note sheet */}
      {noteSheetOpen && undoToast && (
        <div className="fixed inset-0 flex items-end" style={{ zIndex: 60, backgroundColor: 'rgba(0,0,0,0.6)' }} onClick={() => { setNoteSheetOpen(false); }}>
          <div ref={kidNoteSheetRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="How did it go?" className="w-full rounded-t-3xl p-5 space-y-4" style={{ backgroundColor: 'var(--th-bg-surface)' }} onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>📝 How did it go?</p>
            <textarea aria-label="Note (optional)" value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Tell us how it went! (optional)" rows={3} autoFocus
              className="w-full rounded-2xl px-4 py-3 text-base resize-none focus:outline-none"
              style={{ backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)', border: '1px solid var(--th-border)' }} />
            <div className="flex gap-3">
              <button onClick={() => { setNoteSheetOpen(false); }} className="flex-1 rounded-2xl font-semibold active:opacity-70" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}>Skip</button>
              <button onClick={handleSaveNote} className="flex-1 rounded-2xl font-bold active:opacity-80" style={{ minHeight: 64, backgroundColor: childColor, color: textOn(childColor) }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Undo toast */}
      {undoToast && !noteSheetOpen && (
        <div className="flex items-center gap-3 rounded-2xl px-4 py-3 shadow-lg"
          style={{ position: 'absolute', bottom: 16, left: 16, right: 16, zIndex: 50, backgroundColor: 'var(--th-bg-surface-raised)' }}>
          <p className="text-base font-medium flex-1 min-w-0 truncate" style={{ color: 'var(--th-text-primary)' }}>
            ⭐ <span className="font-semibold">{undoToast.choreName}</span> done!
          </p>
          {onOpenCamera && (
            <button
              onClick={onOpenCamera}
              disabled={photoSaving}
              className="font-medium text-sm rounded-xl px-3 active:opacity-70 flex-shrink-0"
              style={{ minHeight: 48, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
              title="Add photo proof"
            >
              {photoSaving ? '⏳' : '📷'}
            </button>
          )}
          <button onClick={() => { if (undoToast) clearTimeout(undoToast.timerId); setNoteText(''); setNoteSheetOpen(true); }}
            className="font-medium text-sm rounded-xl px-3 active:opacity-70 flex-shrink-0"
            style={{ minHeight: 48, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}>
            📝 Note
          </button>
          <button onClick={handleUndo} className="font-bold text-base rounded-xl px-4 text-white active:opacity-70 flex-shrink-0"
            style={{ minHeight: 48, backgroundColor: 'var(--th-accent)' }}>
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
