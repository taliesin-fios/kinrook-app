/**
 * FamilyDashboard - shared kiosk home screen.
 *
 * Shown on boot and whenever a child returns to the "Who's home?" level.
 * Sections (top to bottom):
 *   Header - branding, clock, parent lock
 *   Parent action banner - pending chore approvals + reward redemptions
 *   Family week calendar - 7-day ambient calendar showing all family events
 *   Next Up card - next upcoming family event with countdown
 *   Child cards grid - per-child progress (chores, points, next reward, next event)
 *   Family co-op meter - whole-family chore progress bar
 *   Rewards reminder - motivational nudge toward next reward
 */
import { useState, useMemo, useEffect, useRef, Suspense } from 'react';
import { lazyScreen } from '../../lib/lazyScreen';
import { useFamilyStore } from '../../store/familyStore';
import { useChoreStore } from '../../store/choreStore';
import { computeLedger, pendingPointsFor, streakFor } from '../../lib/ledger';
import { ActiveSessionBanner } from '../../components/shared/ActiveSessionBanner';
import { useCalendarStore } from '../../store/calendarStore';
import { useEventsInRange } from '../../hooks/useEventsInRange';
import { Clock } from '../../components/shared/Clock';
import { ParentGate } from '../../components/parents/ParentGate';
// Not needed until a grown-up unlocks settings: loaded on demand (lazyScreen).
const AdminScreen = lazyScreen(() => import('../Admin/AdminScreen').then((m) => m.AdminScreen));
import { useSwipe } from '../../hooks/useSwipe';
import { localDateStr, streakMilestone, eventWhen, memberIcons } from '../../lib/utils';
import { nextRewardFor, rewardsForChild } from '../../lib/rewards';
import type { StreakMilestone } from '../../lib/utils';
import { NotificationCenter } from '../../components/shared/NotificationCenter';
import { loadNotificationsEnabled } from '../../lib/notificationPrefs';
import { describeInstance } from '../../lib/choreStatus';
import {
  loadAllowanceEnabled, loadPointsPerUnit, loadCurrencySymbol,
  pointsToMoney, formatMoney,
  DEFAULT_POINTS_PER_UNIT, DEFAULT_CURRENCY_SYMBOL,
} from '../../lib/allowance';
import { loadLeaderboardEnabled, weeklyEarnedPoints } from '../../lib/leaderboard';
import type { FamilyMember, Event, Reward } from '../../types';
import {
  type CalendarPosition,
  DEFAULT_CALENDAR_POSITION,
  loadCalendarPosition,
} from '../../lib/calendarPosition';
import { WelcomeOverlay } from '../../components/shared/WelcomeOverlay';
import { SectionErrorBoundary } from '../../components/shared/SectionErrorBoundary';
import { hasSeenWelcome, markWelcomeSeen } from '../../lib/welcome';
import { KinRookLogo } from '../../components/shared/KinRookLogo';
import { Rooklet } from '../../components/shared/Rooklet';
import { familyProgress, familyWins, rookletMood, rookletLine, countsTowardsQuest, ROOKLET_CELEBRATION, type WinDay } from '../../lib/rooklet';
import { announce } from '../../lib/announce';
import { textColorFor } from '../../lib/contrast';

interface Props {
  onSelectChild: (memberId: string) => void;
}

export function FamilyDashboard({ onSelectChild }: Props) {
  const members          = useFamilyStore((s) => s.members);
  const isParentUnlocked = useFamilyStore((s) => s.isParentUnlocked);

  const chores         = useChoreStore((s) => s.chores);
  const instances      = useChoreStore((s) => s.instances);
  const rewards        = useChoreStore((s) => s.rewards);
  const redemptions    = useChoreStore((s) => s.redemptions);

  // Rebuilt when events change (see useEventsInRange), so memos keyed on it
  // recompute after a sync or an edit.
  const getEventsInRange = useEventsInRange();
  const events = useCalendarStore((s) => s.events);

  const [showPinGate, setShowPinGate] = useState(false);
  const [showAdmin, setShowAdmin]     = useState(false);
  const [weekOffset, setWeekOffset]   = useState(0);
  const [showWelcome, setShowWelcome] = useState(false);

  // One-time welcome overlay - shown once after onboarding completes
  useEffect(() => {
    hasSeenWelcome().then((seen) => {
      if (!seen && members.length > 0) setShowWelcome(true);
    });
  }, [members.length]);

  function dismissWelcome() {
    setShowWelcome(false);
    markWelcomeSeen();
  }

  // Milestone celebration - shown briefly when a child hits a streak threshold
  const [celebration, setCelebration] = useState<{
    memberId: string;
    member: FamilyMember;
    streak: number;
    milestone: StreakMilestone;
  } | null>(null);

  // Ref for the 4-second auto-advance timer so it can be cancelled when the
  // user taps the overlay to skip, and cleaned up on unmount.
  const celebrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track which milestones have already been celebrated this session so the
  // overlay doesn't re-fire on every subsequent tap of that child card.
  const celebratedRef = useRef<Set<string>>(new Set());

  // Cancel any live celebration timer on unmount (avoids calling setState on
  // an unmounted component if the overlay is active when admin is opened).
  useEffect(() => {
    return () => {
      if (celebrationTimerRef.current !== null) clearTimeout(celebrationTimerRef.current);
    };
  }, []);

  // ── Calendar position preference ─────────────────────────────────────────
  const [calendarPos, setCalendarPos] = useState<CalendarPosition>(DEFAULT_CALENDAR_POSITION);
  useEffect(() => { loadCalendarPosition().then(setCalendarPos); }, []);

  // ── Notifications preference ──────────────────────────────────────────────
  const [notifsEnabled, setNotifsEnabled] = useState(false);
  useEffect(() => { loadNotificationsEnabled().then(setNotifsEnabled); }, []);

  // ── Allowance preference (money-equivalent display, tracking only) ─────────
  const [allowanceEnabled, setAllowanceEnabled] = useState(false);
  const [pointsPerUnit, setPointsPerUnit]       = useState(DEFAULT_POINTS_PER_UNIT);
  const [currencySymbol, setCurrencySymbol]     = useState(DEFAULT_CURRENCY_SYMBOL);
  useEffect(() => {
    loadAllowanceEnabled().then(setAllowanceEnabled);
    loadPointsPerUnit().then(setPointsPerUnit);
    loadCurrencySymbol().then(setCurrencySymbol);
  }, []);

  // ── Leaderboard preference (off by default) ─────────────────────────────────
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(false);
  useEffect(() => { loadLeaderboardEnabled().then(setLeaderboardEnabled); }, []);

  // Settings close when the parent lock re-engages - the inactivity timer, or
  // Lock in Settings. Without this, the timer flipped the lock icon while the
  // settings screen itself stayed open for anyone to use.
  useEffect(() => useFamilyStore.subscribe((state, prev) => {
    if (prev.isParentUnlocked && !state.isParentUnlocked) setShowAdmin(false);
  }), []);

  // Reload prefs each time admin closes (parent may have changed them)
  useEffect(() => {
    if (!showAdmin) {
      loadCalendarPosition().then(setCalendarPos);
      loadNotificationsEnabled().then(setNotifsEnabled);
      loadAllowanceEnabled().then(setAllowanceEnabled);
      loadPointsPerUnit().then(setPointsPerUnit);
      loadCurrencySymbol().then(setCurrencySymbol);
      loadLeaderboardEnabled().then(setLeaderboardEnabled);
    }
  }, [showAdmin]);

  // Re-render every 60 s so "starts in X" countdowns stay current
  const [, rerender] = useState(0);
  useEffect(() => {
    const id = setInterval(() => rerender((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // Memoised: a fresh array every render made every memo below that lists
  // `children` recompute on each 60-second tick.
  const children = useMemo(() => members.filter((m) => m.role === 'child'), [members]);

  /**
   * Intercept child-card taps: if the child just reached a streak milestone
   * (streak === milestone.days) and we haven't celebrated it yet this session,
   * show a 4-second celebration overlay before proceeding to the home screen.
   */
  function handleTapChild(memberId: string, streak: number, member: FamilyMember) {
    const milestone = streakMilestone(streak);
    const celebKey  = `${memberId}-${milestone?.days ?? 0}`;
    if (milestone && streak === milestone.days && !celebratedRef.current.has(celebKey)) {
      celebratedRef.current.add(celebKey);
      // Cancel any previous timer (defensive: only one celebration can be active)
      if (celebrationTimerRef.current !== null) clearTimeout(celebrationTimerRef.current);
      setCelebration({ memberId, member, streak, milestone });
      celebrationTimerRef.current = setTimeout(() => {
        celebrationTimerRef.current = null;
        setCelebration(null);
        onSelectChild(memberId);
      }, 4000);
    } else {
      onSelectChild(memberId);
    }
  }

  // ── Date anchors ─────────────────────────────────────────────────────────
  // Not memoized: the 60-second rerender tick (below) keeps these current so
  // chore counts and "today" comparisons stay accurate without a page reload.
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const todayEnd   = new Date(); todayEnd.setHours(23, 59, 59, 999);
  const nextEnd    = new Date(todayEnd); nextEnd.setDate(nextEnd.getDate() + 3);
  // From its own Date, not todayStart: todayStart is handed to other
  // functions below, so a string derived from it cannot be memoised on.
  const todayStr   = localDateStr();
  // Fixed calendar week (Sunday start), independent of the ambient calendar's
  // pageable weekOffset - used only for the "this week" leaderboard.
  // Built from todayStr rather than todayStart for the same reason as todayStr.
  const calendarWeekStartStr = useMemo(() => {
    const [y, m, d] = todayStr.split('-').map(Number);
    const sunday = new Date(y, m - 1, d);
    sunday.setDate(d - sunday.getDay());
    return localDateStr(sunday);
  }, [todayStr]);

  // ── Rolling 7-day window (today + next 6 days), pageable by week ──────────
  // A rolling window ensures upcoming events are always visible even late in
  // a calendar week.  weekOffset lets parents/kids swipe ahead or back.
  //
  // Keyed on todayStr as well as weekOffset. Keyed on weekOffset alone, a
  // kiosk that never reloads kept the window it computed on mount, so the
  // strip fell a day further behind every midnight until today dropped off it.
  const weekDays = useMemo((): Date[] => {
    const [y, m, d] = todayStr.split('-').map(Number);
    return Array.from({ length: 7 }, (_, i) => new Date(y, m - 1, d + weekOffset * 7 + i));
  }, [todayStr, weekOffset]);

  const weekEnd = useMemo(() => {
    const d = new Date(weekDays[6]); d.setHours(23, 59, 59, 999); return d;
  }, [weekDays]);

  const weekEvents = useMemo(
    () => getEventsInRange(weekDays[0], weekEnd), // no memberIds → all family events
    [weekDays, weekEnd, getEventsInRange]
  );

  const weekDayStrings = useMemo(
    () => weekDays.map((d) => localDateStr(d)),
    [weekDays]
  );

  const eventsByDay = useMemo((): Map<string, Event[]> => {
    const map = new Map<string, Event[]>(weekDayStrings.map((ds) => [ds, []]));
    for (const ev of weekEvents) {
      // all-day end strings may be date-only ("2026-05-08") - append time if needed
      const evStart = new Date(ev.allDay && ev.start.length === 10 ? ev.start + 'T00:00:00' : ev.start);
      const evEnd   = new Date(ev.allDay && ev.end.length   === 10 ? ev.end   + 'T00:00:00' : ev.end);
      for (const ds of weekDayStrings) {
        const dayStart = new Date(ds + 'T00:00:00');
        const dayEnd   = new Date(ds + 'T23:59:59.999');
        if (evStart <= dayEnd && evEnd > dayStart) map.get(ds)!.push(ev);
      }
    }
    for (const [ds, evs] of map) {
      map.set(ds, evs.sort((a, b) => {
        if (a.allDay && !b.allDay) return -1;
        if (!a.allDay && b.allDay) return 1;
        return new Date(a.start).getTime() - new Date(b.start).getTime();
      }));
    }
    return map;
  }, [weekEvents, weekDayStrings]);

  // ── Family-wide event data ────────────────────────────────────────────────
  // Next upcoming event: starts after now (or all-day today/tomorrow)
  const now = new Date();
  const nextFamilyEvent = getEventsInRange(now, nextEnd)
    .filter((ev) => ev.allDay || new Date(ev.start) > now)
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())[0] ?? null;

  // ── Family-wide chore data ────────────────────────────────────────────────
  // Skipped chores ("wasn't needed") leave the total, as on the child's own
  // screen; counting them meant a family that skipped one could never finish.
  const { done: allDoneToday, total: coopTotal } = familyProgress(instances, todayStr);
  const coopPct           = coopTotal > 0 ? allDoneToday / coopTotal : 0;
  const winDays           = useMemo(() => familyWins(instances, todayStr), [instances, todayStr]);

  // ── Pending parent actions ────────────────────────────────────────────────
  const pendingRedemptionCount = redemptions.filter((r) => r.status === 'pending').length;

  // Snapshot-aware (see lib/choreStatus.ts) so this count always matches the
  // Admin approval queue, including chores made approval-required by the
  // family-wide default rather than by their own toggle.
  const pendingChoreApprovalCount = instances.filter((inst) => {
    if (inst.status !== 'done' || inst.approvedAt) return false;
    return describeInstance(inst, chores).requiresApproval;
  }).length;

  const totalPendingActions = pendingRedemptionCount + pendingChoreApprovalCount;

  // ── Per-child card data ───────────────────────────────────────────────────
  // The expensive part - balance, pending points and streak each scan the
  // whole instance history - only changes with the data or the date, so it is
  // memoised on those. It used to list per-render Date objects as deps and so
  // recomputed for every child on every 60-second tick. It calls the pure
  // ledger functions so the deps are exactly what it reads - including
  // `chores` and `redemptions`, which the old list left out (audit H19).
  const childStats = useMemo(() => children.map((child) => {
    const todayInst  = instances.filter((i) => i.assigneeId === child.id && i.dueDate === todayStr && countsTowardsQuest(i));
    const doneToday  = todayInst.filter((i) => i.status === 'done').length;
    const totalToday = todayInst.length;
    const points     = computeLedger(child.id, { instances, redemptions, chores }).available;
    // Points from finished chores still waiting on a parent to approve. Shown on
    // the card so a completed chore never looks like it was lost.
    const pendingPoints = pendingPointsFor(child.id, instances, chores);
    const nextReward = nextRewardFor(rewards, child.id, points);
    const streak     = streakFor(child.id, instances, todayStr);
    return { child, doneToday, totalToday, points, pendingPoints, nextReward, streak };
  }), [children, instances, chores, redemptions, rewards, todayStr]);

  // "Next event" depends on the clock, so it is the one part redone each tick.
  const childData = childStats.map((stats) => {
    const upcoming  = getEventsInRange(todayStart, nextEnd, [stats.child.id]);
    const nextEvent = upcoming.filter((ev) => ev.allDay || new Date(ev.start) > now)[0] ?? null;
    return { ...stats, nextEvent };
  });

  // ── Weekly leaderboard (off by default, ranked by points earned THIS week
  //    only - not lifetime - so age gaps between siblings don't make it a
  //    foregone conclusion; resets automatically every Sunday) ───────────────
  const leaderboardData = useMemo(
    () => children
      .map((child) => ({
        child,
        weeklyPoints: weeklyEarnedPoints(child.id, instances, chores, calendarWeekStartStr, todayStr),
      }))
      .sort((a, b) => b.weeklyPoints - a.weeklyPoints),
    [children, instances, chores, calendarWeekStartStr, todayStr]
  );

  // ── Rewards insight (for reminder tile) ──────────────────────────────────
  const rewardInsight = useMemo(() => rewardInsightFor(childStats, rewards), [childStats, rewards]);

  // ── Grid columns ──────────────────────────────────────────────────────────
  // Three children go two-up on a phone: three abreast left each card about
  // 100px wide, which cut off the point total - the one number a child
  // checks.
  const gridCols = children.length <= 2
    ? 'grid-cols-2'
    : children.length === 3
      ? 'grid-cols-2 sm:grid-cols-3'
      : 'grid-cols-2 sm:grid-cols-4';

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--th-bg-page)' }}>

      {/* Overlays */}
      {showWelcome && !showAdmin && !showPinGate && <WelcomeOverlay onDismiss={dismissWelcome} />}
      {showPinGate && (
        <ParentGate
          allowSetup
          onUnlock={() => { setShowPinGate(false); setShowAdmin(true); }}
          onCancel={() => setShowPinGate(false)}
        />
      )}
      {showAdmin && (
        <Suspense fallback={null}>
          <SectionErrorBoundary label="Settings" fullScreen onClose={() => setShowAdmin(false)}>
            <AdminScreen
              onClose={() => setShowAdmin(false)}
              onViewAsChild={(childId) => { setShowAdmin(false); onSelectChild(childId); }}
            />
          </SectionErrorBoundary>
        </Suspense>
      )}

      {/* Ambient event reminders (chime + toast) */}
      {notifsEnabled && !showAdmin && <NotificationCenter events={events} members={members} />}

      {/* ── Milestone celebration overlay ────────────────────────────────── */}
      {celebration && (
        <div
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-6 cursor-pointer"
          style={{ backgroundColor: `${celebration.member.color}ee` }}
          onClick={() => {
            // Cancel the auto-advance timer so onSelectChild isn't called twice
            if (celebrationTimerRef.current !== null) {
              clearTimeout(celebrationTimerRef.current);
              celebrationTimerRef.current = null;
            }
            setCelebration(null);
            onSelectChild(celebration.memberId);
          }}
          aria-label="Tap to continue"
        >
          {/* Floating sparkle stars */}
          {['-60px', '-20px', '20px', '60px', '100px', '-100px'].map((x, i) => (
            <span
              key={i}
              className="sparkle-star"
              style={{
                ['--sx' as string]: x,
                bottom: '20%',
                left: `${20 + i * 12}%`,
                animationDelay: `${i * 0.18}s`,
                animationDuration: `${1.4 + i * 0.15}s`,
              }}
            >⭐</span>
          ))}

          {/* Big avatar */}
          <span className="text-9xl leading-none" style={{ filter: 'drop-shadow(0 4px 16px rgba(0,0,0,0.4))' }}>
            {celebration.member.icon}
          </span>

          {/* Milestone badge */}
          <div
            className="milestone-badge-pop flex flex-col items-center gap-3 rounded-3xl px-10 py-6"
            style={{ backgroundColor: 'rgba(0,0,0,0.35)' }}
          >
            <span className="text-7xl leading-none">{celebration.milestone.emoji}</span>
            <p className="text-4xl font-bold text-white text-center">
              {celebration.member.name}!
            </p>
            <p className="text-2xl font-semibold text-white text-center">
              {celebration.streak}-day streak! 🎉
            </p>
            <p className="text-xl text-white/80 text-center">
              {celebration.milestone.label}
            </p>
          </div>

          <p className="text-white/60 text-lg animate-pulse">Tap anywhere to continue →</p>
        </div>
      )}

      {/* ── Header ──────────────────────────────────────────────────────── */}
      <header
        className="flex items-center justify-between px-5 py-3 border-b flex-shrink-0"
        style={{ borderColor: 'var(--th-border)', backgroundColor: 'var(--th-bg-nav)', paddingTop: 'max(0.75rem, var(--sat))' }}
      >
        <div className="flex items-center gap-3">
          <KinRookLogo size={40} />
          <div className="leading-tight">
            <p className="text-xl font-bold tracking-tight" style={{ color: 'var(--th-text-primary)' }}>KinRook</p>
            <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>Who's home?</p>
          </div>
        </div>

        <Clock />

        <button
          onClick={() => setShowPinGate(true)}
          className="flex items-center justify-center rounded-2xl text-2xl active:opacity-70"
          style={{ minWidth: 64, minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
          aria-label="Family settings"
        >
          {isParentUnlocked ? '🔓' : '🔒'}
        </button>
      </header>

      {/* ── Parent action banner ─────────────────────────────────────────── */}
      {totalPendingActions > 0 && (
        <ParentActionBanner
          choreApprovals={pendingChoreApprovalCount}
          rewardRequests={pendingRedemptionCount}
          onTap={() => setShowPinGate(true)}
        />
      )}

      {/* ── Scrollable body ─────────────────────────────────────────────── */}
      <main className="flex-1 overflow-y-auto px-4 py-5 space-y-5">

        {/* Running game sessions. Here rather than only on the child's own
            screen because the kiosk returns to THIS screen a few minutes into
            every session - a child playing on a console touches nothing. */}
        <ActiveSessionBanner members={members} />

        {/* Calendar - rendered above profiles when setting = 'above' */}
        {calendarPos === 'above' && (
          <FamilyWeekCalendar
            weekDays={weekDays}
            eventsByDay={eventsByDay}
            members={members}
            weekOffset={weekOffset}
            onPrev={() => setWeekOffset((o) => o - 1)}
            onNext={() => setWeekOffset((o) => o + 1)}
            onReset={() => setWeekOffset(0)}
          />
        )}

        {/* Next Up - prominent single-event card with countdown */}
        {nextFamilyEvent && (
          <NextUpCard event={nextFamilyEvent} members={members} />
        )}

        {/* Child cards */}
        {children.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-4">
            <KinRookLogo size={72} />
            <p className="text-2xl text-center" style={{ color: 'var(--th-text-muted)' }}>
              No kids added yet. Open settings to set up your family.
            </p>
          </div>
        ) : (
          <div className={`grid gap-4 ${gridCols}`}>
            {childData.map(({ child, doneToday, totalToday, points, pendingPoints, nextReward, nextEvent, streak }) => (
              <ChildCard
                key={child.id}
                child={child}
                doneToday={doneToday}
                totalToday={totalToday}
                points={points}
                pendingPoints={pendingPoints}
                nextReward={nextReward}
                nextEvent={nextEvent}
                streak={streak}
                moneyLabel={allowanceEnabled ? formatMoney(pointsToMoney(points, pointsPerUnit), currencySymbol) : null}
                onTap={() => handleTapChild(child.id, streak, child)}
              />
            ))}
          </div>
        )}

        {/* Empty-state hint - children exist but no chores set up yet */}
        {children.length > 0 && chores.length === 0 && (
          <div
            className="flex items-center gap-3 rounded-3xl px-5 py-4"
            style={{ backgroundColor: 'var(--th-bg-surface)', border: '1px dashed var(--th-border-strong)' }}
          >
            <KinRookLogo size={40} className="flex-shrink-0" />
            <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
              No chores yet. Tap the 🔒 lock (top-right), enter your PIN, then go to <span className="font-semibold" style={{ color: 'var(--th-text-primary)' }}>Routines → Chores & Rewards → Add Chore</span> to get started.
            </p>
          </div>
        )}

        {/* Calendar - rendered below profiles when setting = 'below' (default) */}
        {calendarPos === 'below' && (
          <FamilyWeekCalendar
            weekDays={weekDays}
            eventsByDay={eventsByDay}
            members={members}
            weekOffset={weekOffset}
            onPrev={() => setWeekOffset((o) => o - 1)}
            onNext={() => setWeekOffset((o) => o + 1)}
            onReset={() => setWeekOffset(0)}
          />
        )}

        {/* Family co-op chore meter */}
        {coopTotal > 0 && (
          <FamilyCoopMeter done={allDoneToday} total={coopTotal} pct={coopPct} winDays={winDays} />
        )}

        {/* Weekly leaderboard - off by default, never shown unless a parent enables it */}
        {leaderboardEnabled && leaderboardData.length > 1 && (
          <WeeklyLeaderboard entries={leaderboardData} />
        )}

        {/* Rewards reminder */}
        {rewardInsight && (
          <RewardsReminder
            insight={rewardInsight}
            onSelectChild={onSelectChild}
          />
        )}

      </main>
    </div>
  );
}

// ─── Module-level helpers ─────────────────────────────────────────────────────

// ─── Rewards reminder: who is closest to (or can already afford) a reward ──────
function rewardInsightFor(
  childStats: { child: FamilyMember; points: number; nextReward: Reward | null }[],
  rewards: Reward[],
) {
  for (const { child, points } of childStats) {
    const affordable = rewardsForChild(rewards, child.id)
      .filter((r) => r.pointCost <= points)
      .sort((a, b) => b.pointCost - a.pointCost)[0];
    if (affordable) {
      return { type: 'affordable' as const, child, reward: affordable, points, gap: 0, pct: 1 };
    }
  }
  const candidates = childStats
    .filter(({ nextReward }) => nextReward !== null)
    .map(({ child, points, nextReward }) => ({
      type: 'progress' as const,
      child,
      reward: nextReward!,
      points,
      gap: nextReward!.pointCost - points,
      pct: points / nextReward!.pointCost,
    }))
    .sort((a, b) => b.pct - a.pct);
  return candidates[0] ?? null;
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "in 45m" / "in 3h" / "in 2d" / "Now" */
function startsIn(isoStart: string): string {
  const diff = new Date(isoStart).getTime() - Date.now();
  if (diff <= 0) return 'Now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `in ${hrs}h`;
  return `in ${Math.floor(hrs / 24)}d`;
}

/** "Today", "Tomorrow", or short weekday + date */
function dayLabel(isoStart: string): string {
  // All-day events store date-only strings ("2026-05-08") which parse as UTC
  // midnight - the previous local day in negative-offset timezones.  Force
  // local-midnight parsing so the label matches the calendar date.
  const d = new Date(isoStart.length === 10 ? isoStart + 'T00:00:00' : isoStart);
  const today    = new Date();
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  if (d.toDateString() === today.toDateString())    return 'Today';
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

/** Primary color for an event: first attending member's color, or neutral gray */
function memberColor(memberIds: string[], members: FamilyMember[]): string {
  const m = members.find((mem) => memberIds.includes(mem.id));
  return m?.color ?? '#64748b';
}

/** Concatenated emoji icons for all attending members */
// ─── Family week calendar ─────────────────────────────────────────────────────

const MAX_VISIBLE = 4;
const DAY_ABBR    = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function FamilyWeekCalendar({
  weekDays, eventsByDay, members, weekOffset, onPrev, onNext, onReset,
}: {
  weekDays: Date[];
  eventsByDay: Map<string, Event[]>;
  members: FamilyMember[];
  weekOffset: number;
  onPrev: () => void;
  onNext: () => void;
  onReset: () => void;
}) {
  const todayStr    = localDateStr();
  const hasAnyEvent = Array.from(eventsByDay.values()).some((evs) => evs.length > 0);
  const swipe = useSwipe({ onSwipeLeft: onNext, onSwipeRight: onPrev });

  const rangeLabel = `${weekDays[0].toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${weekDays[6].toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
  const title = weekOffset === 0 ? 'Next 7 Days'
    : weekOffset === 1 ? 'Next Week'
    : weekOffset === -1 ? 'Last Week'
    : rangeLabel;

  return (
    <div className="rounded-3xl overflow-hidden" {...swipe} style={{ backgroundColor: 'var(--th-bg-surface)', ...swipe.style }}>
      {/* Section header with week pager */}
      <div className="px-4 pt-4 pb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-lg">🗓</span>
          <h2 className="text-base font-bold truncate" style={{ color: 'var(--th-text-secondary)' }}>{title}</h2>
          {weekOffset !== 0 && (
            <button
              onClick={onReset}
              className="text-xs font-semibold px-2.5 py-0.5 rounded-full active:opacity-70 flex-shrink-0"
              style={{ backgroundColor: 'var(--th-accent-subtle)', color: 'var(--th-accent-text)' }}
            >
              Today
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={onPrev}
            className="flex items-center justify-center rounded-xl text-xl active:opacity-70"
            style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
            aria-label="Previous week"
          >‹</button>
          <button
            onClick={onNext}
            className="flex items-center justify-center rounded-xl text-xl active:opacity-70"
            style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
            aria-label="Next week"
          >›</button>
        </div>
      </div>

      {/* 7-column grid - gap-px + bg = border color creates 1 px column dividers.
          Chip text is 12-13px with two-line titles: it used to be 9-10px and
          truncated, which nobody could read on a wall-mounted kiosk. */}
      <div
        className="grid gap-px"
        style={{ gridTemplateColumns: 'repeat(7, 1fr)', backgroundColor: 'var(--th-border)' }}
      >
        {weekDays.map((day) => {
          const ds        = localDateStr(day);
          const isToday   = ds === todayStr;
          const all       = eventsByDay.get(ds) ?? [];
          const allDay    = all.filter((e) => e.allDay);
          const timed     = all.filter((e) => !e.allDay);
          const visAllDay = allDay.slice(0, MAX_VISIBLE);
          const visTimed  = timed.slice(0, Math.max(0, MAX_VISIBLE - visAllDay.length));
          const overflow  = all.length - visAllDay.length - visTimed.length;

          return (
            <div
              key={ds}
              className="flex flex-col"
              style={{
                backgroundColor: isToday ? 'var(--th-bg-surface-raised)' : 'var(--th-bg-surface)',
                minHeight: 140,
              }}
            >
              {/* Column header */}
              <div
                className="flex flex-col items-center py-2 px-1 border-b flex-shrink-0"
                style={{
                  borderColor:       isToday ? 'var(--th-accent)' : 'var(--th-border)',
                  borderBottomWidth: isToday ? 2 : 1,
                }}
              >
                <span
                  className="text-xs font-bold uppercase tracking-wide"
                  style={{ color: isToday ? 'var(--th-accent-text)' : 'var(--th-text-muted)' }}
                >
                  {DAY_ABBR[day.getDay()]}
                </span>
                <span
                  className="text-sm font-bold leading-none mt-0.5"
                  style={{ color: isToday ? 'var(--th-accent-text)' : 'var(--th-text-primary)' }}
                >
                  {day.getDate()}
                </span>
                <span className="text-xs leading-none mt-0.5" style={{ color: 'var(--th-text-muted)' }}>
                  {day.toLocaleDateString([], { month: 'short' })}
                </span>
              </div>

              {/* Event list */}
              <div className="flex flex-col gap-1 p-1 flex-1">

                {/* All-day solid bars */}
                {visAllDay.map((ev) => {
                  const color = memberColor(ev.memberIds, members);
                  return (
                    <div
                      key={ev.id}
                      className="rounded px-1 py-0.5 overflow-hidden"
                      style={{ backgroundColor: `${color}cc`, minHeight: 20 }}
                      title={ev.title}
                    >
                      <span
                        className="line-clamp-2 leading-tight block font-semibold"
                        style={{ color: '#fff', fontSize: 13 }}
                      >
                        {ev.title}
                      </span>
                    </div>
                  );
                })}

                {/* Timed event chips */}
                {visTimed.map((ev) => {
                  const color = memberColor(ev.memberIds, members);
                  const icons = memberIcons(ev.memberIds, members);
                  return (
                    <div
                      key={ev.id}
                      className="rounded-lg px-1.5 py-1 flex flex-col overflow-hidden"
                      style={{ backgroundColor: `${color}22`, borderLeft: `2px solid ${color}`, minHeight: 28 }}
                      title={ev.title}
                    >
                      <span
                        className="tabular-nums leading-none font-bold"
                        style={{ color: textColorFor(color), fontSize: 12 }}
                      >
                        {new Date(ev.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </span>
                      <span
                        className="line-clamp-2 leading-tight font-semibold mt-0.5"
                        style={{ color: 'var(--th-text-primary)', fontSize: 13 }}
                      >
                        {ev.title}
                      </span>
                      {icons && (
                        <span className="mt-0.5" style={{ fontSize: 12, lineHeight: 1.2 }}>{icons}</span>
                      )}
                    </div>
                  );
                })}

                {/* Overflow pill */}
                {overflow > 0 && (
                  <div
                    className="rounded px-1 py-0.5 text-center"
                    style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}
                  >
                    <span className="font-bold" style={{ color: 'var(--th-text-secondary)', fontSize: 13 }}>
                      +{overflow}
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Empty-week state - shown only when zero events across all 7 days */}
      {!hasAnyEvent && (
        <div className="flex flex-col items-center justify-center py-8 gap-2">
          <span className="text-4xl">📅</span>
          <p className="text-base text-center" style={{ color: 'var(--th-text-muted)' }}>
            Nothing on the calendar for the next 7 days
          </p>
        </div>
      )}

      <div className="pb-2" />
    </div>
  );
}

// ─── Parent action banner ─────────────────────────────────────────────────────

function ParentActionBanner({
  choreApprovals, rewardRequests, onTap,
}: {
  choreApprovals: number;
  rewardRequests: number;
  onTap: () => void;
}) {
  const parts: string[] = [];
  if (choreApprovals > 0) parts.push(`${choreApprovals} chore approval${choreApprovals > 1 ? 's' : ''}`);
  if (rewardRequests > 0) parts.push(`${rewardRequests} reward request${rewardRequests > 1 ? 's' : ''}`);
  const summary = parts.join(' + ');
  const icon = choreApprovals > 0 && rewardRequests > 0 ? '📋' : rewardRequests > 0 ? '🎁' : '✅';

  return (
    <button
      onClick={onTap}
      className="flex items-center gap-3 py-3 px-5 w-full active:opacity-70 flex-shrink-0 text-left"
      style={{ backgroundColor: 'var(--th-accent-subtle)', borderBottom: '1px solid var(--th-border)' }}
    >
      <span className="text-xl flex-shrink-0">{icon}</span>
      <div className="flex-1 min-w-0">
        <span className="text-base font-semibold" style={{ color: 'var(--th-accent-text)' }}>{summary}</span>
        <span className="text-sm ml-2" style={{ color: 'var(--th-text-secondary)' }}>need your attention</span>
      </div>
      <span className="text-sm flex-shrink-0" style={{ color: 'var(--th-text-muted)' }}>Tap to review →</span>
    </button>
  );
}

// ─── Next Up card ─────────────────────────────────────────────────────────────

function NextUpCard({ event, members }: { event: Event; members: FamilyMember[] }) {
  const attendees = event.memberIds
    .map((id) => members.find((m) => m.id === id))
    .filter(Boolean) as FamilyMember[];

  const primaryColor = attendees[0]?.color ?? 'var(--th-accent)';

  const timeLabel = event.allDay
    ? dayLabel(event.start)
    : `${fmtTime(event.start)} · ${dayLabel(event.start)}`;

  const countdown = event.allDay ? null : startsIn(event.start);

  return (
    <div
      className="rounded-3xl overflow-hidden"
      style={{ backgroundColor: 'var(--th-bg-surface)', borderLeft: `4px solid ${primaryColor}` }}
    >
      <div className="px-5 py-4 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-bold tracking-widest uppercase" style={{ color: 'var(--th-text-muted)' }}>
            🔜 Next Up
          </span>
          {countdown && (
            <span
              className="text-sm font-bold px-3 py-0.5 rounded-full"
              style={{ backgroundColor: `${primaryColor}20`, color: primaryColor }}
            >
              {countdown}
            </span>
          )}
        </div>
        <p className="text-2xl font-bold leading-tight" style={{ color: 'var(--th-text-primary)' }}>
          {event.title}
        </p>
        <div className="flex items-center justify-between gap-3">
          <span className="text-base" style={{ color: 'var(--th-text-secondary)' }}>{timeLabel}</span>
          {attendees.length > 0 && (
            <div className="flex items-center gap-2 flex-shrink-0">
              {attendees.map((m) => (
                <span key={m.id} className="flex items-center gap-1 text-sm font-semibold" style={{ color: textColorFor(m.color) }}>
                  {m.icon} {m.name}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Child card ───────────────────────────────────────────────────────────────

function ChildCard({
  child, doneToday, totalToday, points, pendingPoints, nextReward, nextEvent, streak, moneyLabel, onTap,
}: {
  child: FamilyMember;
  doneToday: number;
  totalToday: number;
  points: number;
  /** Points from done chores still awaiting parent approval. */
  pendingPoints: number;
  nextReward: Reward | null;
  nextEvent: Event | null;
  streak: number;
  /** Money-equivalent of `points`, formatted, or null when allowance mode is off. */
  moneyLabel: string | null;
  onTap: () => void;
}) {
  const chorePct      = totalToday > 0 ? doneToday / totalToday : 0;
  const allChoresDone = totalToday > 0 && doneToday === totalToday;
  const rewardPct     = nextReward ? Math.min(1, points / nextReward.pointCost) : 1;

  return (
    <button
      onClick={onTap}
      className="flex flex-col rounded-3xl overflow-hidden border-2 active:scale-95 transition-transform duration-100 focus:outline-none"
      style={{ borderColor: `${child.color}55`, backgroundColor: 'var(--th-bg-surface)', minHeight: 240 }}
    >
      {/* Color bar */}
      <div className="h-1.5 w-full flex-shrink-0" style={{ backgroundColor: child.color }} />

      {/* Avatar + name */}
      <div
        className="flex flex-col items-center justify-center gap-2 py-5 px-4 flex-shrink-0"
        style={{ backgroundColor: `${child.color}10` }}
      >
        <span
          className="text-6xl leading-none select-none"
          style={{ filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.5))' }}
        >
          {child.icon}
        </span>
        <div className="flex items-center gap-2 flex-wrap justify-center">
          <span className="text-2xl font-bold" style={{ color: textColorFor(child.color) }}>{child.name}</span>
          {child.ageGroup && child.ageGroup !== 'big' && (
            <span
              className="text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0"
              style={{ backgroundColor: `${child.color}20`, color: 'var(--th-text-muted)' }}
              title={child.ageGroup === 'little' ? 'Little mode (3–5)' : 'Kid mode (6–9)'}
            >
              {child.ageGroup === 'little' ? '🐣' : '🌱'}
            </span>
          )}
        </div>
        {streak > 0 && (() => {
          const milestone = streakMilestone(streak);
          if (milestone) {
            // Pop+glow when the streak has just reached a new tier
            const justReached = streak === milestone.days;
            return (
              <span
                className={`text-xs font-bold px-2.5 py-1 rounded-full flex items-center gap-1 ${justReached ? 'streak-badge' : ''}`}
                style={{ backgroundColor: `${child.color}26`, color: textColorFor(child.color), border: `1px solid ${child.color}55` }}
                title={`${milestone.label} - ${streak}-day streak`}
              >
                {milestone.emoji} {streak}d · {milestone.label}
              </span>
            );
          }
          return (
            <span
              className="text-xs font-bold px-2 py-0.5 rounded-full"
              style={{ backgroundColor: `${child.color}22`, color: textColorFor(child.color) }}
            >
              🔥 {streak} day{streak !== 1 ? 's' : ''}
            </span>
          );
        })()}
      </div>

      {/* Stats */}
      <div className="flex-1 flex flex-col gap-3 px-4 py-4">

        {/* Points */}
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium" style={{ color: 'var(--th-text-muted)' }}>Points</span>
            <span className="flex items-center gap-1 text-lg font-bold tabular-nums" style={{ color: textColorFor(child.color) }}>
              <span>⭐</span>{points}
            </span>
          </div>
          {moneyLabel && (
            <p className="text-sm text-right font-medium" style={{ color: 'var(--th-text-muted)' }}>
              {moneyLabel}
            </p>
          )}
          {/* Finished chores waiting on a parent: without this the balance can read
              as 0 right after a child completes something, as if it was lost. */}
          {pendingPoints > 0 && (
            <p className="text-sm text-right font-medium" style={{ color: 'var(--th-text-muted)' }}>
              ⏳ +{pendingPoints} waiting
            </p>
          )}
        </div>

        {/* Chore progress */}
        {totalToday > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium" style={{ color: 'var(--th-text-muted)' }}>
                {allChoresDone ? '🎉 All done!' : 'Chores today'}
              </span>
              <span
                className="text-sm font-semibold tabular-nums"
                style={{ color: allChoresDone ? '#4ade80' : 'var(--th-text-secondary)' }}
              >
                {doneToday}/{totalToday}
              </span>
            </div>
            <div className="h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(4, chorePct * 100)}%`,
                  backgroundColor: allChoresDone ? '#4ade80' : child.color,
                }}
              />
            </div>
          </div>
        )}

        {totalToday === 0 && (
          <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>No chores today 🎉</p>
        )}

        {/* Next reward progress */}
        {nextReward && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium truncate pr-2" style={{ color: 'var(--th-text-muted)' }}>
                {nextReward.icon} {nextReward.title}
              </span>
              <span className="text-xs font-semibold flex-shrink-0 tabular-nums" style={{ color: 'var(--th-text-secondary)' }}>
                {points}/{nextReward.pointCost}
              </span>
            </div>
            <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.max(4, rewardPct * 100)}%`, backgroundColor: `${child.color}88` }}
              />
            </div>
          </div>
        )}

        {/* Next event */}
        {nextEvent && (
          <div
            className="flex items-center gap-2 rounded-xl px-3 py-2 mt-auto"
            style={{ backgroundColor: `${child.color}14` }}
          >
            <span className="text-base flex-shrink-0">📅</span>
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-semibold truncate" style={{ color: textColorFor(child.color) }}>
                {eventWhen(nextEvent)}
              </span>
              <span className="text-xs truncate" style={{ color: 'var(--th-text-secondary)' }}>
                {nextEvent.title}
              </span>
            </div>
          </div>
        )}
      </div>
    </button>
  );
}

// ─── Family co-op meter ───────────────────────────────────────────────────────

function FamilyCoopMeter({ done, total, pct, winDays }: { done: number; total: number; pct: number; winDays: WinDay[] }) {
  const allDone = done === total;
  const mood = rookletMood({ done, total });
  const wins = winDays.filter((d) => d.won).length;

  // Non-visual success feedback: say it once when the family finishes, not on
  // every render, and not when the screen opens on an already-finished day.
  const wasDone = useRef<boolean | null>(null);
  useEffect(() => {
    if (wasDone.current === false && allDone) announce(ROOKLET_CELEBRATION);
    wasDone.current = allDone;
  }, [allDone]);

  return (
    <div
      className="rounded-3xl px-5 py-4 flex flex-col gap-3"
      style={{ backgroundColor: 'var(--th-bg-surface)' }}
      data-testid="family-quest"
    >
      <div className="flex items-center gap-3">
        <Rooklet mood={mood} size={72} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>
              {allDone ? 'Family quest complete!' : "Today's Family Quest"}
            </p>
            <span className="text-2xl font-bold tabular-nums" style={{ color: allDone ? '#4ade80' : 'var(--th-accent-text)' }}>
              {Math.round(pct * 100)}%
            </span>
          </div>
          <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
            {done} of {total} chores done across the family
          </p>
          <p className="text-sm mt-1" style={{ color: 'var(--th-text-primary)' }} data-testid="rooklet-line">
            {rookletLine({ done, total })}
          </p>
        </div>
      </div>
      <div className="h-4 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}
        role="progressbar" aria-label="Family quest" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{
            width: `${Math.max(2, pct * 100)}%`,
            backgroundColor: allDone ? '#4ade80' : 'var(--th-accent)',
          }}
        />
      </div>
      {/* Wins only: a day with jobs left over looks the same as a day off,
          so the strip never shows the family a row of failures. */}
      <div className="flex items-center gap-2" data-testid="family-wins">
        <span className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
          {wins === 0 ? 'Family wins this week will show here' : `${wins} family ${wins === 1 ? 'win' : 'wins'} this week`}
        </span>
        <span className="flex gap-1 ml-auto" aria-hidden="true">
          {winDays.map((d) => (
            <span key={d.date} className="text-base leading-none" title={d.date}>{d.won ? '⭐' : '·'}</span>
          ))}
        </span>
      </div>
    </div>
  );
}

// ─── Weekly leaderboard ─────────────────────────────────────────────────────────

const MEDALS = ['🥇', '🥈', '🥉'];

function WeeklyLeaderboard({ entries }: { entries: { child: FamilyMember; weeklyPoints: number }[] }) {
  const maxPoints = Math.max(1, ...entries.map((e) => e.weeklyPoints));
  return (
    <div
      className="rounded-3xl px-5 py-4 flex flex-col gap-3"
      style={{ backgroundColor: 'var(--th-bg-surface)' }}
    >
      <div className="flex items-center gap-3">
        <span className="text-2xl">🏁</span>
        <p className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>This Week's Leaders</p>
      </div>
      <div className="flex flex-col gap-2">
        {entries.map(({ child, weeklyPoints }, i) => (
          <div key={child.id} className="flex items-center gap-3">
            <span className="text-xl w-7 text-center flex-shrink-0">{MEDALS[i] ?? `${i + 1}.`}</span>
            <span className="text-2xl flex-shrink-0">{child.icon}</span>
            <span className="text-base font-semibold flex-shrink-0 w-20 truncate" style={{ color: textColorFor(child.color) }}>{child.name}</span>
            <div className="flex-1 h-3 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{ width: `${Math.max(2, (weeklyPoints / maxPoints) * 100)}%`, backgroundColor: child.color }}
              />
            </div>
            <span className="text-sm font-bold tabular-nums flex-shrink-0" style={{ color: textColorFor(child.color) }}>{weeklyPoints}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Rewards reminder ─────────────────────────────────────────────────────────

type RewardInsight =
  | { type: 'affordable'; child: FamilyMember; reward: Reward; points: number; gap: number; pct: number }
  | { type: 'progress';   child: FamilyMember; reward: Reward; points: number; gap: number; pct: number };

function RewardsReminder({
  insight, onSelectChild,
}: {
  insight: RewardInsight;
  onSelectChild: (id: string) => void;
}) {
  const { child, reward, pct, gap } = insight;

  return (
    <button
      onClick={() => onSelectChild(child.id)}
      className="w-full rounded-3xl px-5 py-4 text-left active:opacity-70 flex flex-col gap-2"
      style={{ backgroundColor: 'var(--th-bg-surface)', borderLeft: `4px solid ${child.color}` }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xl flex-shrink-0">🏆</span>
          <span className="text-base font-semibold truncate" style={{ color: 'var(--th-text-primary)' }}>
            {insight.type === 'affordable'
              ? <>{child.icon} {child.name} can redeem {reward.icon} {reward.title}!</>
              : <>{child.icon} {child.name} needs {gap} more {gap === 1 ? 'pt' : 'pts'} for {reward.icon} {reward.title}</>
            }
          </span>
        </div>
        <span className="text-sm flex-shrink-0 font-medium" style={{ color: textColorFor(child.color) }}>Tap →</span>
      </div>

      {insight.type === 'progress' && (
        <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
          <div
            className="h-full rounded-full"
            style={{ width: `${Math.max(4, pct * 100)}%`, backgroundColor: `${child.color}99` }}
          />
        </div>
      )}
    </button>
  );
}
