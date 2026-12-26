/**
 * HomeScreen - kiosk shell for the active child.
 * Hosts the bottom tab navigation and renders the active screen panel.
 * Tabs: Home · Calendar · Chores · Rewards
 * Adapts to landscape orientation with a 2-column home grid.
 */
import { useState, useMemo, useEffect, useRef, Suspense } from 'react';
import { lazyScreen } from '../../lib/lazyScreen';
import type { Chore, ChoreInstance, RewardRedemption } from '../../types';
import { useFamilyStore } from '../../store/familyStore';
import { useGameTimeStore } from '../../store/gameTimeStore';
import { buildHistory, historyIcon, isCredit, isMinutes } from '../../lib/history';
import { walletFor } from '../../lib/gameTime/wallet';
import { formatRemaining, advance } from '../../lib/gameTime/session';
import { useNowTick } from '../../hooks/useNowTick';
import { GameTimeCard } from '../../components/kids/GameTimeCard';
import type { GameTimeEntry, GameSession } from '../../lib/gameTime/types';
import { useChoreStore, resolveInstanceValue } from '../../store/choreStore';
import { isChoreWork } from '../../lib/choreStatus';
import { useEventsInRange } from '../../hooks/useEventsInRange';
import { useOrientation } from '../../hooks/useOrientation';
import { useAgeGroup } from '../../hooks/useAgeGroup';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { localDateStr, eventWhen, formatPoints } from '../../lib/utils';
import { nextRewardFor } from '../../lib/rewards';
import {
  loadAllowanceEnabled, loadPointsPerUnit, loadCurrencySymbol,
  pointsToMoney, formatMoney,
  DEFAULT_POINTS_PER_UNIT, DEFAULT_CURRENCY_SYMBOL,
} from '../../lib/allowance';
import { Clock } from '../../components/shared/Clock';
import { EggHint } from '../../components/shared/EggHint';
import { useEggStore } from '../../store/eggStore';
import { ParentGate } from '../../components/parents/ParentGate';
// Not needed until a grown-up unlocks settings: loaded on demand (lazyScreen).
const AdminScreen = lazyScreen(() => import('../Admin/AdminScreen').then((m) => m.AdminScreen));
import { ChoresScreen } from '../Chores/ChoresScreen';
import { SectionErrorBoundary } from '../../components/shared/SectionErrorBoundary';
import { RewardsScreen } from '../Rewards/RewardsScreen';
import { textOn, textColorFor } from '../../lib/contrast';
const CalendarScreen = lazyScreen(() => import('../Calendar/CalendarScreen').then((m) => m.CalendarScreen));

type Tab = 'home' | 'calendar' | 'chores' | 'rewards';

/** Tabs per age group */
const TABS_BIG: { id: Tab; icon: string; label: string }[] = [
  { id: 'home',     icon: '🏠', label: 'Home' },
  { id: 'calendar', icon: '📅', label: 'Calendar' },
  { id: 'chores',   icon: '✅', label: 'Chores' },
  { id: 'rewards',  icon: '🏆', label: 'Rewards' },
];
const TABS_KID: { id: Tab; icon: string; label: string }[] = [
  { id: 'home',    icon: '🏠', label: 'Home' },
  { id: 'chores',  icon: '✅', label: 'Chores' },
  { id: 'rewards', icon: '🏆', label: 'Prizes' },
];
const TABS_LITTLE: { id: Tab; icon: string; label: string }[] = [
  { id: 'chores',  icon: '✅', label: 'My Jobs' },
  { id: 'rewards', icon: '🏆', label: 'Prizes' },
];

const ROOK_POKES_TO_WAKE = 5;

export function HomeScreen() {
  const members        = useFamilyStore((s) => s.members);
  const activeChildId  = useFamilyStore((s) => s.activeChildId);
  const setActiveChild = useFamilyStore((s) => s.setActiveChild);
  const isParentUnlocked = useFamilyStore((s) => s.isParentUnlocked);

  const gameEntries     = useGameTimeStore((s) => s.entries);
  const gameSessions    = useGameTimeStore((s) => s.sessions);
  const gameTimeEnabled = useGameTimeStore((s) => s.gameTimeEnabled);
  // The header chip needs its own tick, or it sits on the number the store
  // last banked - up to fifteen seconds behind the countdown on the card
  // directly below it. Two different times for the same session on one screen
  // reads as a bug whichever of them is right.
  const gameNow = useNowTick(gameSessions.some((g) => g.status === 'active'));

  const instances      = useChoreStore((s) => s.instances);
  const chores         = useChoreStore((s) => s.chores);
  const getTotalPoints   = useChoreStore((s) => s.getTotalPoints);
  const getPendingPoints = useChoreStore((s) => s.getPendingPoints);
  const getStreak        = useChoreStore((s) => s.getStreak);
  const rewards        = useChoreStore((s) => s.rewards);
  const redemptions    = useChoreStore((s) => s.redemptions);

  const getEventsInRange = useEventsInRange();
  const ageGroup = useAgeGroup();

  const orientation = useOrientation();
  const isLandscape = orientation === 'landscape';

  // Default tab depends on age group: little kids land straight on chores
  const [rawTab, setTab] = useState<Tab>(() => ageGroup === 'little' ? 'chores' : 'home');
  const [rookPokes, setRookPokes]         = useState(0);
  const rookPokesRef = useRef(0);
  const fireEgg = useEggStore((s) => s.fire);
  const [showPinGate, setShowPinGate]     = useState(false);
  const [showAdmin, setShowAdmin]         = useState(false);
  const [showSwitchConfirm, setShowSwitchConfirm] = useState(false);
  const [showHistory, setShowHistory]     = useState(false);

  // ── Allowance preference (money-equivalent display, tracking only) ─────────
  const [allowanceEnabled, setAllowanceEnabled] = useState(false);
  const [pointsPerUnit, setPointsPerUnit]       = useState(DEFAULT_POINTS_PER_UNIT);
  const [currencySymbol, setCurrencySymbol]     = useState(DEFAULT_CURRENCY_SYMBOL);
  useEffect(() => {
    loadAllowanceEnabled().then(setAllowanceEnabled);
    loadPointsPerUnit().then(setPointsPerUnit);
    loadCurrencySymbol().then(setCurrencySymbol);
  }, []);
  // Reload after the parent closes settings, in case they just changed it.
  useEffect(() => {
    if (!showAdmin) {
      loadAllowanceEnabled().then(setAllowanceEnabled);
      loadPointsPerUnit().then(setPointsPerUnit);
      loadCurrencySymbol().then(setCurrencySymbol);
    }
  }, [showAdmin]);

  // Escape closes the dismissible overlays. Not wired to ParentGate: a keypress
  // should not dismiss a security gate.
  useEscapeKey(() => setShowSwitchConfirm(false), showSwitchConfirm);
  useEscapeKey(() => setShowHistory(false), showHistory);

  /**
   * Five pokes wakes the rook. Resets whenever it fires.
   *
   * The count lives in a ref and the egg fires OUTSIDE any state updater:
   * updaters must be pure, and React double-invokes them in StrictMode, which
   * would fire the egg twice per poke (and double-write the found set).
   */
  function handleRookPoke() {
    rookPokesRef.current += 1;
    if (rookPokesRef.current >= ROOK_POKES_TO_WAKE && activeChildId) {
      rookPokesRef.current = 0;
      fireEgg('rooks-rest', activeChildId);
    }
    setRookPokes(rookPokesRef.current); // purely so the glyph brightens
  }

  const activeChild = members.find((m) => m.id === activeChildId) ?? null;
  if (!activeChild) return null;

  // ── Derived data for home tab ──────────────────────────────────────────────
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const todayEnd   = new Date(); todayEnd.setHours(23, 59, 59, 999);
  const nextEnd    = new Date(todayEnd); nextEnd.setDate(nextEnd.getDate() + 2);
  const todayStr   = localDateStr(todayStart);

  const todayEvents    = getEventsInRange(todayStart, todayEnd, [activeChild.id]);
  const upcomingEvents = getEventsInRange(todayEnd, nextEnd, [activeChild.id]);

  const todayInstances = instances.filter((i) => i.assigneeId === activeChild.id && i.dueDate === todayStr && isChoreWork(i));
  const pendingChores  = todayInstances.filter((i) => i.status === 'pending' || i.status === 'overdue');
  const doneChores     = todayInstances.filter((i) => i.status === 'done');

  // Game time. Subscribed here rather than read through a selector on the
  // other store, because the wallet is a pure function of BOTH stores' records
  // and a cross-store selector would not re-render when only one changed.
  const gameWallet   = walletFor(activeChild.id, gameEntries, gameSessions);
  const liveSession  = gameSessions.find((s) => s.id === gameWallet.reservedBySessionId);
  // Recomputed from the stored stamps, exactly as GameTimeCard does, so the
  // chip and the card always agree.
  const liveShown    = liveSession && gameNow ? advance(liveSession, gameNow) : liveSession;

  const points        = getTotalPoints(activeChild.id);
  const pendingPoints = getPendingPoints(activeChild.id);
  const streak        = getStreak(activeChild.id);
  const nextReward = nextRewardFor(rewards, activeChild.id, points);

  // ── Weekly summary ────────────────────────────────────────────────────────
  const weekStart = new Date(todayStart);
  weekStart.setDate(todayStart.getDate() - todayStart.getDay()); // back to Sunday
  const weekStartStr = localDateStr(weekStart);

  const weekInst     = instances.filter(
    (i) => i.assigneeId === activeChild.id && i.dueDate >= weekStartStr && i.dueDate <= todayStr
  );
  // Counts describe chores, so deductions are excluded - being docked should
  // not read as having done another chore. The point SUMS below deliberately
  // keep them, since a deduction really does change what the week was worth.
  const weekChores   = weekInst.filter(isChoreWork);
  const weekDone     = weekChores.filter((i) => i.status === 'done').length;
  const weekTotal    = weekChores.filter((i) => i.status !== 'dismissed').length;
  const weekEarned   = weekInst
    .filter((i) => i.status === 'done')
    .reduce((s, i) => s + (resolveInstanceValue(i, chores)?.points ?? 0), 0);
  // "Possible" is what the week's chores were worth, so a deduction has no
  // place in the target - it would lower the goal as a side effect of the
  // punishment.
  const weekPossible = weekChores
    .filter((i) => i.status !== 'dismissed')
    .reduce((s, i) => s + (resolveInstanceValue(i, chores)?.points ?? 0), 0);
  const weekGoal     = weekPossible > 0 ? Math.ceil(weekPossible * 0.8) : 0;
  const weekProgress = weekGoal > 0 ? Math.min(1, weekEarned / weekGoal) : 0;

  // ── 7-day sparkline ───────────────────────────────────────────────────────
  const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const sparkDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    const dateStr = localDateStr(d);
    const pts = instances
      .filter((inst) => inst.assigneeId === activeChild.id && inst.dueDate === dateStr && inst.status === 'done')
      // Snapshot-first, like the week totals above and the ledger - reading
      // chore.points here made the sparkline disagree with the balance as soon
      // as a grown-up edited a chore's value.
      .reduce((s, inst) => s + (resolveInstanceValue(inst, chores)?.points ?? 0), 0);
    return { label: DAY_LABELS[i], pts, isToday: dateStr === todayStr, isFuture: dateStr > todayStr };
  });
  const sparkMax = Math.max(...sparkDays.map((d) => d.pts), 1);

  // ── Points to go + earn rate ──────────────────────────────────────────────
  const ptsToGo      = nextReward ? nextReward.pointCost - points : 0;
  const daysElapsed  = todayStart.getDay() + 1; // Sun=1 … Sat=7
  const avgDailyEarn = weekEarned > 0 ? weekEarned / daysElapsed : 0;
  const daysToReward = avgDailyEarn > 0 && ptsToGo > 0 ? Math.ceil(ptsToGo / avgDailyEarn) : null;

  const pendingCount            = pendingChores.length;
  const pendingRedemptionsCount = redemptions.filter(
    (r) => r.memberId === activeChild.id && r.status === 'pending'
  ).length;

  // Age-specific tab list
  const tabs = ageGroup === 'little' ? TABS_LITTLE : ageGroup === 'kid' ? TABS_KID : TABS_BIG;

  // Clamp the tab during render: if the age group changed while mounted
  // (parent edited it in Admin), the stored tab may not exist in the new tab
  // set - e.g. 'home' isn't in TABS_LITTLE.  Fall back to the first tab so the
  // child is never stranded on a screen with no nav button.
  const tab: Tab = tabs.some((t) => t.id === rawTab) ? rawTab : tabs[0].id;

  function formatTime(iso: string) {
    return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      {/* Overlays */}
      {/* Both overlays are gated on there still being a session. When the idle
          timeout fires it clears activeChildId, and these have to go with it -
          otherwise the settings panel stays visibly open over the splash
          screen, which is the one place the timeout matters most. Derived
          rather than reset in an effect, so there is no frame where the panel
          is still painted over a signed-out kiosk. */}
      {showPinGate && activeChildId && (
        <ParentGate
          onUnlock={() => { setShowPinGate(false); setShowAdmin(true); }}
          onCancel={() => setShowPinGate(false)}
        />
      )}
      {showAdmin && activeChildId && (
        <Suspense fallback={null}>
          <SectionErrorBoundary label="Settings" fullScreen onClose={() => setShowAdmin(false)}>
            <AdminScreen onClose={() => setShowAdmin(false)} />
          </SectionErrorBoundary>
        </Suspense>
      )}

      {/* Points history */}
      {showHistory && (
        <PointsHistory
          memberId={activeChild.id}
          memberColor={activeChild.color}
          chores={chores}
          instances={instances}
          redemptions={redemptions}
          rewards={rewards}
          entries={gameEntries}
          sessions={gameSessions}
          onClose={() => setShowHistory(false)}
        />
      )}

      {/* Switch-user confirm */}
      {showSwitchConfirm && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 pb-8">
          <div className="w-full max-w-sm mx-4 rounded-3xl p-6 flex flex-col gap-4" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
            <p className="text-2xl font-bold text-center" style={{ color: 'var(--th-text-primary)' }}>Switch user?</p>
            <p className="text-lg text-center" style={{ color: 'var(--th-text-secondary)' }}>Go back to the Who's home screen.</p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowSwitchConfirm(false)}
                className="flex-1 rounded-2xl text-xl font-semibold active:opacity-70"
                style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
              >Stay</button>
              <button
                onClick={() => { setShowSwitchConfirm(false); setActiveChild(null); }}
                className="flex-1 rounded-2xl text-xl font-bold active:opacity-80"
                style={{ minHeight: 72, backgroundColor: activeChild.color, color: textOn(activeChild.color) }}
              >Switch</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      {/* flex-wrap so the header folds onto a second row on a phone. The
          kiosk and tablet this is really built for keep it on one line, but
          the game-time chip pushed the row past 375px and clipped itself
          against the edge. */}
      <header className="flex flex-wrap items-center justify-between px-4 py-3 border-b flex-shrink-0 gap-2" style={{ borderColor: 'var(--th-border)', paddingTop: 'max(0.75rem, var(--sat))' }}>
        {/* Avatar - tap to switch user */}
        <button
          onClick={() => setShowSwitchConfirm(true)}
          className="flex items-center gap-2 rounded-2xl px-2 py-1 transition-colors active:opacity-70"
          style={{ minHeight: 64 }}
        >
          {/* Named by its visible text plus a hidden hint, not an aria-label
              that hides the child's name from voice control users. */}
          <span className="text-4xl" aria-hidden="true">{activeChild.icon}</span>
          <div className="leading-tight">
            <p className="text-xl font-bold" style={{ color: textColorFor(activeChild.color) }}>{activeChild.name}</p>
            {streak > 0
              ? <p className="text-xs font-semibold" style={{ color: 'var(--th-text-muted)' }}>🔥 {streak} day streak</p>
              : <p className="text-sm"    style={{ color: 'var(--th-text-secondary)' }}>Hey!</p>
            }
          </div>
          <span className="sr-only">, switch user</span>
        </button>

        {/* Hidden surprise: the rook stirs if you keep poking it. A plain span,
            not a button - index.css forces a 64px minimum on every button and
            [role="button"], which would put a large invisible target in the
            middle of the header. Decorative and aria-hidden by design: it is a
            secret, not a control, and nothing is lost by not exposing it. */}
        <span
          onClick={handleRookPoke}
          aria-hidden="true"
          className="select-none text-lg px-1"
          style={{ cursor: 'default', opacity: rookPokes > 0 ? 0.5 : 0.22 }}
        >
          <EggHint eggId="rooks-rest" memberId={activeChild.id} />
        </span>

        {/* Clock */}
        <Clock />

        <div className="flex items-center gap-2">
          {/* Points - tap to see history */}
          <button
            onClick={() => setShowHistory(true)}
            className="flex flex-col items-center px-3 py-1.5 rounded-2xl active:opacity-70"
            style={{ backgroundColor: `${activeChild.color}22`, minHeight: 48 }}
          >
            {/* Named by what it shows ("12 points…") so voice control users can
                say what they see; an aria-label used to replace the number. */}
            <span className="flex items-center gap-1.5">
              <span className="text-xl" aria-hidden="true">⭐</span>
              <span className="text-lg font-bold tabular-nums" style={{ color: textColorFor(activeChild.color) }}>{points}</span>
              <span className="sr-only"> points, see history</span>
            </span>
            {allowanceEnabled && (
              <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--th-text-muted)' }}>
                {formatMoney(pointsToMoney(points, pointsPerUnit), currencySymbol)}
              </span>
            )}
            {pendingPoints > 0 && (
              <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--th-text-muted)' }}>
                ⏳ +{pendingPoints} waiting
              </span>
            )}
          </button>

          {/* Game time chip. Deliberately in the header rather than only on
              the Home tab: the little (3-5) layout has no Home tab at all, and
              a child mid-session should be able to see the clock from
              wherever they are. */}
          {gameTimeEnabled && (gameWallet.available > 0 || liveShown) && (
            <button
              onClick={() => setShowHistory(true)}
              className="flex flex-col items-center px-3 py-1.5 rounded-2xl active:opacity-70"
              style={{ backgroundColor: `${activeChild.color}22`, minHeight: 48 }}
            >
              <span className="sr-only">Game time </span>
              <span className="flex items-center gap-1.5">
                <span className="text-xl" aria-hidden="true">🎮</span>
                <span className="text-lg font-bold tabular-nums" style={{ color: textColorFor(activeChild.color) }}>
                  {liveShown ? formatRemaining(liveShown) : `${gameWallet.available}m`}
                </span>
              </span>
              {liveShown && (
                <span className="text-xs font-semibold" style={{ color: 'var(--th-text-muted)' }}>
                  {liveShown.status === 'paused' ? 'paused' : 'playing'}
                </span>
              )}
            </button>
          )}
          {/* Lock */}
          <button
            onClick={() => setShowPinGate(true)}
            className="flex items-center justify-center rounded-2xl text-2xl active:opacity-70"
            style={{ minWidth: 64, minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
            aria-label="Family settings"
          >
            {isParentUnlocked ? '🔓' : '🔒'}
          </button>
        </div>
      </header>

      {/* ── Tab content ─────────────────────────────────────────────────────── */}
      <main className="flex-1 overflow-hidden">
        {/* One boundary per tab (keyed, so another tab starts clean): a crash
            in one tab no longer takes the whole kiosk down, and Close goes
            back to the family screen (CODE_HEALTH_AUDIT.md C25). */}
        <SectionErrorBoundary
          key={tab}
          label={tabs.find((t) => t.id === tab)?.label ?? 'this screen'}
          onClose={() => setActiveChild(null)}
        >
        {/* HOME. In landscape, auto-rows-max is load-bearing: this grid is
            also the scroll container, and without it the browser squeezed
            the rows into equal thirds of the screen, so a tall card (This
            Week) ran underneath the one below it and hid the sparkline. */}
        {tab === 'home' && (
          <div className={`h-full overflow-y-auto px-4 py-4 ${isLandscape ? 'grid grid-cols-2 auto-rows-max gap-4 items-start content-start' : 'space-y-4'}`}>
            {/* Game Time sits first, and spans both landscape columns when a
                session is live: a running countdown is the most urgent thing
                on this screen and should not be a card in a corner. */}
            {gameTimeEnabled && (
              <div className={isLandscape && liveShown ? 'col-span-2' : undefined}>
                <GameTimeCard memberId={activeChild.id} color={activeChild.color} ageGroup={ageGroup} />
              </div>
            )}

            {/* This Week - hidden for 'kid' mode (too abstract) */}
            {weekTotal > 0 && ageGroup === 'big' && (
              <Section title="This Week" icon="📊" color={activeChild.color}>
                {/* Stat tiles */}
                <div className="flex gap-3">
                  <div className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3" style={{ backgroundColor: `${activeChild.color}12` }}>
                    <p className="text-sm font-medium" style={{ color: 'var(--th-text-secondary)' }}>Points earned</p>
                    <p className="text-2xl font-bold" style={{ color: textColorFor(activeChild.color) }}>⭐ {weekEarned}</p>
                  </div>
                  <div className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3" style={{ backgroundColor: `${activeChild.color}12` }}>
                    <p className="text-sm font-medium" style={{ color: 'var(--th-text-secondary)' }}>Chores done</p>
                    <p className="text-2xl font-bold" style={{ color: textColorFor(activeChild.color) }}>{weekDone}/{weekTotal}</p>
                  </div>
                  {streak > 0 && (
                    <div className="flex flex-col items-center gap-1 rounded-2xl py-3 px-4" style={{ backgroundColor: '#f97316' + '22' }}>
                      <p className="text-sm font-medium" style={{ color: 'var(--th-text-secondary)' }}>Streak</p>
                      <p className="text-2xl font-bold" style={{ color: '#f97316' }}>🔥 {streak}</p>
                    </div>
                  )}
                </div>
                {/* Weekly goal progress bar */}
                {weekGoal > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium" style={{ color: 'var(--th-text-secondary)' }}>Weekly goal</p>
                      <p className="text-sm font-semibold tabular-nums" style={{ color: textColorFor(activeChild.color) }}>{weekEarned} / {weekGoal} pts</p>
                    </div>
                    <div className="h-3 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${weekProgress * 100}%`, backgroundColor: activeChild.color }}
                      />
                    </div>
                  </div>
                )}
                {/* 7-day sparkline */}
                <div className="flex items-end gap-1" style={{ height: 52 }}>
                  {sparkDays.map((day, i) => {
                    const barFrac  = day.pts > 0 ? Math.max(4 / 36, day.pts / sparkMax) : 0;
                    const barColor = day.isFuture
                      ? 'transparent'
                      : day.isToday
                      ? activeChild.color
                      : `${activeChild.color}66`;
                    return (
                      <div key={i} className="flex-1 flex flex-col items-center justify-end" style={{ height: 52, gap: 0 }}>
                        <div style={{ width: '100%', height: 36, display: 'flex', alignItems: 'flex-end' }}>
                          {day.pts > 0 && (
                            <div
                              className="w-full rounded-t-sm transition-all duration-500"
                              style={{ height: `${barFrac * 100}%`, minHeight: 4, backgroundColor: barColor }}
                            />
                          )}
                        </div>
                        <span
                          className="text-xs font-medium"
                          style={{ lineHeight: '16px', color: day.isToday ? textColorFor(activeChild.color) : 'var(--th-text-muted)' }}
                        >
                          {day.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Section>
            )}

            {/* Today */}
            <Section title="Today" icon="📅" color={activeChild.color}>
              {todayEvents.length === 0
                ? <Empty text="Nothing on the calendar today" />
                : todayEvents.map((ev) => (
                    <EventCard key={ev.id} title={ev.title} time={ev.allDay ? 'All day' : formatTime(ev.start)} color={activeChild.color} />
                  ))
              }
            </Section>

            {/* Next Up */}
            <Section title="Next Up" icon="🔜" color={activeChild.color}>
              {upcomingEvents.length === 0
                ? <Empty text="Nothing coming up soon" />
                : upcomingEvents.map((ev) => (
                    // Upcoming events can be days away, so they say which day.
                    <EventCard key={ev.id} title={ev.title} time={eventWhen(ev)} color={activeChild.color} />
                  ))
              }
            </Section>

            {/* Chores summary */}
            <Section title={ageGroup === 'kid' ? "Today's Jobs" : "Chores Due Today"} icon="✅" color={activeChild.color}>
              {pendingChores.length === 0 && doneChores.length === 0
                ? <Empty text="No chores today. Enjoy!" />
                : <>
                    {[...pendingChores, ...doneChores].slice(0, 4).map((inst) => {
                      const chore = chores.find((c) => c.id === inst.choreId);
                      return chore
                        ? <ChoreRow key={inst.id} title={inst.choreTitle ?? chore.title} points={resolveInstanceValue(inst, chores)?.points ?? 0} status={inst.status} color={activeChild.color} ageGroup={ageGroup} onTap={() => setTab('chores')} />
                        : null;
                    })}
                    {todayInstances.length > 4 && (
                      <button
                        onClick={() => setTab('chores')}
                        className="w-full text-center text-lg font-medium py-2 rounded-2xl active:opacity-70"
                        style={{ color: textColorFor(activeChild.color) }}
                      >
                        See all {todayInstances.length} {ageGroup === 'kid' ? 'jobs' : 'chores'} →
                      </button>
                    )}
                  </>
              }
            </Section>

            {/* Rewards progress */}
            <Section title={ageGroup === 'kid' ? 'Your Prizes' : 'Rewards'} icon="🏆" color={activeChild.color}>
              {nextReward ? (
                <button
                  onClick={() => setTab('rewards')}
                  className="w-full rounded-2xl p-4 text-left active:opacity-80"
                  style={{ backgroundColor: `${activeChild.color}11` }}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <span className="text-3xl">{nextReward.icon}</span>
                      <span className="text-xl font-semibold" style={{ color: 'var(--th-text-primary)' }}>{nextReward.title}</span>
                    </div>
                    <span className="text-lg" style={{ color: 'var(--th-text-secondary)' }}>
                      {ageGroup === 'kid' ? `⭐ ${points} / ${nextReward.pointCost}` : `${points} / ${nextReward.pointCost} pts`}
                    </span>
                  </div>
                  <div className="h-4 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, (points / nextReward.pointCost) * 100)}%`, backgroundColor: activeChild.color }}
                    />
                  </div>
                  <div className="mt-2 flex flex-col gap-0.5">
                    <p className="text-sm font-semibold" style={{ color: textColorFor(activeChild.color) }}>
                      {ageGroup === 'kid'
                        ? `⭐ ${ptsToGo} more star${ptsToGo !== 1 ? 's' : ''} to go`
                        : `${formatPoints(ptsToGo)} to go`
                      }
                    </p>
                    {daysToReward !== null && streak > 0 && ageGroup === 'big' && (
                      <p className="text-xs" style={{ color: 'var(--th-text-muted)' }}>
                        ~ {daysToReward} day{daysToReward !== 1 ? 's' : ''} at your current pace
                      </p>
                    )}
                  </div>
                </button>
              ) : (
                <Empty text="All rewards unlocked! Ask a grown-up to add more." />
              )}
            </Section>
          </div>
        )}

        {/* CALENDAR */}
        {tab === 'calendar' && <Suspense fallback={null}><CalendarScreen /></Suspense>}

        {/* CHORES */}
        {tab === 'chores' && <ChoresScreen />}

        {/* REWARDS */}
        {tab === 'rewards' && <RewardsScreen />}
        </SectionErrorBoundary>
      </main>

      {/* ── Bottom nav ──────────────────────────────────────────────────────── */}
      <nav className="flex-shrink-0 flex border-t" style={{ borderColor: 'var(--th-border)', backgroundColor: 'var(--th-bg-nav)' }}>
        {tabs.map((t) => {
          const active   = tab === t.id;
          const badge    = t.id === 'chores' ? pendingCount : t.id === 'rewards' ? pendingRedemptionsCount : 0;
          const navHeight = ageGroup === 'little' ? 80 : 64;
          const iconSize  = ageGroup === 'little' ? 'text-4xl' : 'text-2xl';
          const labelSize = ageGroup === 'little' ? 'text-base font-bold' : 'text-sm font-medium';
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex-1 flex flex-col items-center gap-1 py-2 rounded-xl relative transition-colors focus:outline-none active:opacity-70`}
              style={{ minHeight: navHeight, color: active ? textColorFor(activeChild.color) : 'var(--th-text-muted)' }}
            >
              <span className={`${iconSize} leading-none`} aria-hidden="true">{t.icon}</span>
              <span className={labelSize}>{t.label}</span>
              {badge > 0 && !active && (
                <span className="absolute top-1.5 right-1/4 w-5 h-5 rounded-full text-white text-xs font-bold flex items-center justify-center" style={{ backgroundColor: 'var(--th-accent)' }}>
                  {badge}<span className="sr-only"> waiting</span>
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

// ─── Home-tab sub-components ──────────────────────────────────────────────────

function Section({ title, icon, color, children }: { title: string; icon: string; color: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
      <div className="flex items-center gap-3 px-5 py-3 border-b" style={{ borderColor: 'var(--th-border)', borderLeftWidth: 4, borderLeftColor: color }}>
        <span className="text-xl">{icon}</span>
        <h2 className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{title}</h2>
      </div>
      <div className="p-4 space-y-3">{children}</div>
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-lg text-center py-2" style={{ color: 'var(--th-text-muted)' }}>{text}</p>;
}

function EventCard({ title, time, color }: { title: string; time: string; color: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl px-4 py-3" style={{ backgroundColor: `${color}15` }}>
      <span className="text-lg font-semibold min-w-[80px] tabular-nums whitespace-nowrap flex-shrink-0" style={{ color }}>{time}</span>
      <span className="text-lg font-medium" style={{ color: 'var(--th-text-primary)' }}>{title}</span>
    </div>
  );
}

function ChoreRow({ title, points, status, color, ageGroup, onTap }: { title: string; points: number; status: string; color: string; ageGroup?: string; onTap: () => void }) {
  const isDone    = status === 'done';
  const isOverdue = status === 'overdue';
  // Kid-friendly language
  const overdueLabel = ageGroup === 'kid' ? 'Not yet' : 'Overdue';
  const pointsLabel  = ageGroup === 'kid' ? `⭐ ${points}` : `+${formatPoints(points)}`;
  return (
    <button
      onClick={onTap}
      className="w-full flex items-center justify-between rounded-2xl px-4 py-3 active:opacity-80"
      style={{ backgroundColor: isDone ? '#16a34a20' : isOverdue ? '#dc262620' : `${color}15`, minHeight: 64 }}
    >
      <div className="flex items-center gap-3">
        <span className="text-2xl">{isDone ? '✅' : isOverdue ? '⚠️' : '⬜'}</span>
        <span
          className="text-lg font-medium"
          style={{ color: isDone ? '#86efac' : isOverdue ? '#fca5a5' : 'var(--th-text-primary)', textDecoration: isDone ? 'line-through' : undefined }}
        >{title}</span>
      </div>
      <span
        className="text-base font-bold px-3 py-1 rounded-full flex-shrink-0"
        style={isDone ? { color: '#16a34a', backgroundColor: '#16a34a22' } : isOverdue ? { color: '#ef4444', backgroundColor: '#ef444422' } : { color: textColorFor(color), backgroundColor: `${color}22` }}
      >
        {isDone ? '✓ Done' : isOverdue ? overdueLabel : pointsLabel}
      </span>
    </button>
  );
}

// ─── Points history modal ─────────────────────────────────────────────────────

function PointsHistory({
  memberId, memberColor, chores, instances, redemptions, rewards, entries, sessions, onClose,
}: {
  memberId: string;
  memberColor: string;
  chores: Chore[];
  instances: ChoreInstance[];
  redemptions: RewardRedemption[];
  rewards: import('../../types').Reward[];
  entries: GameTimeEntry[];
  sessions: GameSession[];
  onClose: () => void;
}) {
  // The projection itself lives in lib/history.ts, shared with the grown-up's
  // activity list, so the two can never tell a family different stories about
  // the same week.
  const members = useFamilyStore((s) => s.members);
  const history = useMemo(
    () => buildHistory({ memberId, chores, instances, redemptions, rewards, entries, sessions, members }),
    [memberId, chores, instances, redemptions, rewards, entries, sessions, members]
  );

  function fmtDate(iso: string) {
    const d = new Date(iso);
    const today = new Date();
    const isToday = d.toDateString() === today.toDateString();
    if (isToday) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/70">
      <div className="mt-auto w-full max-h-[80vh] rounded-t-3xl flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--th-bg-page)' }}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
          <h2 className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>Your History</h2>
          <button
            onClick={onClose}
            className="text-2xl rounded-xl px-3 active:opacity-70"
            style={{ minHeight: 56, minWidth: 56, color: 'var(--th-text-secondary)' }}
            aria-label="Close history"
          >✕</button>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {history.length === 0 && (
            <p className="text-lg text-center py-8" style={{ color: 'var(--th-text-muted)' }}>No activity yet</p>
          )}
          {history.map((entry, i) => {
            const credit = isCredit(entry.kind);
            const amount = isMinutes(entry.kind)
              ? `${credit ? '+' : '-'}${entry.minutes} min`
              : `${credit ? '+' : '-'}${entry.points}`;
            return (
              <div key={i} className="flex items-center gap-4 rounded-2xl px-4 py-3" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
                <span className="text-2xl flex-shrink-0" aria-hidden="true">{historyIcon(entry.kind)}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-base font-medium truncate" style={{ color: 'var(--th-text-primary)' }}>{entry.title}</p>
                  <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                    {entry.kind === 'waiting' ? 'Waiting for approval' : fmtDate(entry.at)}
                    {entry.detail && ` · ${entry.detail}`}
                    {entry.wasPoints !== undefined && ` · adjusted from ${entry.wasPoints}`}
                  </p>
                </div>
                <span
                  className="text-lg font-bold flex-shrink-0 tabular-nums"
                  style={{
                    color: entry.kind === 'waiting' ? 'var(--th-text-muted)'
                         : credit ? memberColor
                         : '#f87171',
                  }}
                >
                  {amount}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
