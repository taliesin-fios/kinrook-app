/**
 * KinRook - root application shell.
 *
 * Boot sequence:
 * 1. Initialise IndexedDB schema (seedDatabase - no-op data write)
 * 2. Load all stores from IndexedDB
 * 3. If no family members exist → show onboarding wizard
 *    Otherwise → show shared FamilyDashboard ('display' phase)
 * 4. Detect Google OAuth callback (?code= in URL) and complete token exchange
 *
 * Phase state machine:
 *   loading    → onboarding (first launch, no members)
 *   loading    → display    (returning launch, members exist)
 *   onboarding → display    (wizard complete)
 *   display    → home       (tap a child card)
 *   home       → display    (switch-user, or 5-min inactivity timer)
 *
 * If activeChildId becomes null while in 'home' (e.g. active child deleted in
 * AdminScreen), the app returns to 'display' automatically.
 */
import { useEffect, useState, useRef, useCallback, Suspense } from 'react';
import { seedDatabase } from './db/seeds';
import { cleanupLegacyZustandSnapshots, purgeLegacyGoogleCredentials, onDatabaseUpgradeBlocked, onDatabaseErasedElsewhere } from './db/indexedDB';
import { useFamilyStore } from './store/familyStore';
import { useChoreStore } from './store/choreStore';
import { useCalendarStore } from './store/calendarStore';
import { loadAndApplyZoom } from './lib/zoom';
import { loadAndApplyTheme } from './lib/theme';
import { maybeAutoBackup } from './lib/backup';
import { prunePhotos } from './lib/photoPrefs';
import { requestPersistentStorage } from './lib/storageDurability';
import { useEggStore } from './store/eggStore';
import { useGameTimeStore } from './store/gameTimeStore';
import { EasterEggOverlay } from './components/shared/EasterEggOverlay';
import { LiveAnnouncer } from './components/shared/LiveAnnouncer';
import { initCapacitor } from './lib/capacitorInit';
import { completeGoogleOAuth } from './lib/calendarProviders/google';
import { FamilyDashboard } from './screens/Dashboard/FamilyDashboard';
import { HomeScreen } from './screens/Home/HomeScreen';
import { lazyScreen } from './lib/lazyScreen';
// Runs once per install: loaded on demand rather than with every boot.
const OnboardingScreen = lazyScreen(() => import('./screens/Onboarding/OnboardingScreen').then((m) => m.OnboardingScreen));
import { IdleWarning } from './components/shared/IdleWarning';
import { useIdleTimeout } from './hooks/useIdleTimeout';
import { useCalendarAutoSync } from './hooks/useCalendarAutoSync';
import { useDayRollover } from './hooks/useDayRollover';
import { useServiceWorkerUpdates } from './hooks/useServiceWorkerUpdates';
import { reloadIdleTimeoutMinutes, IDLE_WARN_MS } from './lib/idleTimeout';
import { useIdleTimeoutMinutes } from './hooks/useIdleTimeoutMinutes';
import { getChildSession, isChildSessionExpired, touchChildSession } from './store/familyStore';
import { TICK_MS } from './lib/gameTime/session';
import { KinRookLogo } from './components/shared/KinRookLogo';

type AppPhase = 'loading' | 'onboarding' | 'display' | 'home';

export default function App() {
  const [phase, setPhase] = useState<AppPhase>('loading');
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [bootError, setBootError]   = useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  // Follows the setting live - a change in Settings re-arms the running
  // timer straight away instead of at the next restart (QA H04).
  const idleMinutes = useIdleTimeoutMinutes();
  const [idleWarning, setIdleWarning] = useState(false);
  // An update that changes the database waits for every other KinRook tab or
  // window to let go of it. Declared before the boot effect so it is in place
  // before boot opens the database.
  const [upgradeBlocked, setUpgradeBlocked] = useState(false);
  useEffect(() => { onDatabaseUpgradeBlocked(() => setUpgradeBlocked(true)); }, []);
  // Another KinRook window erased this device: reload into onboarding.
  useEffect(() => { onDatabaseErasedElsewhere(() => window.location.reload()); }, []);

  const loadMembers        = useFamilyStore((s) => s.loadMembers);
  const activeChildId      = useFamilyStore((s) => s.activeChildId);
  const setActiveChild     = useFamilyStore((s) => s.setActiveChild);
  const lockParent         = useFamilyStore((s) => s.lockParent);
  const isParentUnlocked   = useFamilyStore((s) => s.isParentUnlocked);
  const loadChores         = useChoreStore((s) => s.loadAll);
  const generateInstances  = useChoreStore((s) => s.generateInstances);
  const loadCalendar       = useCalendarStore((s) => s.loadAll);
  const syncAll      = useCalendarStore((s) => s.syncAll);
  const addSource    = useCalendarStore((s) => s.addSource);
  const updateSource = useCalendarStore((s) => s.updateSource);

  // Boot - runs exactly once on mount, and again only from "Try again".
  // The ref guard is essential: this effect watches `phase` and `bootAttempt`,
  // but boot() itself ends by setting the phase. Without the guard every later
  // phase change (e.g. tapping a child card) would re-run boot and immediately
  // bounce the user back to 'display'.
  const bootedRef = useRef(false);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    async function boot() {
      // Applied first, ahead of the DB/store loads below, so the in-app CSS
      // vars flip to the real theme as early in boot as possible - shortens
      // the window where a non-default theme still shows Stone & Fog's
      // colors (see index.html's inline script for the pre-paint half of
      // this fix). configGet/configSet open IndexedDB lazily themselves, so
      // this doesn't depend on seedDatabase() having run yet.
      const theme = await loadAndApplyTheme();
      await seedDatabase();
      // One-time cleanup of orphaned Zustand persist() snapshots from before
      // the dual-persistence fix - see src/db/indexedDB.ts. Runs before the
      // stores load so it never races the loads it's cleaning up after.
      await cleanupLegacyZustandSnapshots();
      // One-time purge of Google credentials saved under the old local
      // client-secret model - see purgeLegacyGoogleCredentials. Must finish
      // before loadCalendar() reads sources into the store.
      await purgeLegacyGoogleCredentials();
      await Promise.all([loadMembers(), loadChores(), loadCalendar()]);
      await generateInstances();   // auto-generate daily/weekly chore instances
      // Requests stranded by a reward deleted before removeReward turned them
      // down; each one held the child's points (deep audit H16).
      await useChoreStore.getState().releaseOrphanedRequests();
      await loadAndApplyZoom();
      await useEggStore.getState().load();   // hidden-surprise prefs + found set
      // Loads the minute ledger AND settles any session that ran out while
      // the app was closed, so no screen can render a stale countdown.
      await useGameTimeStore.getState().loadAll();
      await initCapacitor(theme.bgPage);

      // ── Google OAuth callback ─────────────────────────────────────────────
      const params = new URLSearchParams(window.location.search);
      const code   = params.get('code');
      const state  = params.get('state');

      if (code && state) {
        // Clean the URL immediately so a refresh doesn't re-trigger
        window.history.replaceState({}, '', window.location.pathname);
        try {
          const result = await completeGoogleOAuth(code, state);
          if (result) {
            await loadCalendar();
            const currentSources = useCalendarStore.getState().sources;
            const existing = currentSources.find((s) => s.id === result.pending.sourceId);
            if (existing) {
              // Clear the reconnect flag and the old error with it - otherwise
              // a reconnected source stays greyed out as "Reconnect required".
              await updateSource({
                ...existing, tokenJson: result.tokenJson,
                needsReconnect: undefined, lastSyncError: undefined,
              });
            } else {
              await addSource({
                id:        result.pending.sourceId,
                type:      'google',
                ownerId:   result.pending.ownerId,
                label:     result.pending.label,
                tokenJson: result.tokenJson,
              });
            }
          }
        } catch (err) {
          setOauthError(err instanceof Error ? err.message : 'Google sign-in failed.');
        }
      }

      // Silent background sync - don't block boot or surface errors
      syncAll().catch(() => {});

      // Photo retention sweep, then the silent weekly auto-backup (Electron
      // only; no-op in a plain browser). The sweep goes first so a backup
      // never carries photos the family's retention setting has expired.
      void prunePhotos().then(() => maybeAutoBackup());

      // Publishes the value too: if the first start failed, the running timer
      // fell back to the default, and Try again must correct it.
      const minutes = await reloadIdleTimeoutMinutes();

      // Expire a session the in-memory timer could never have seen: the tablet
      // was switched off, the tab was closed, or the page was reloaded. Without
      // this, a kiosk left overnight boots straight back into whichever child
      // last used it.
      if (isChildSessionExpired(getChildSession(), minutes)) {
        setActiveChild(null);
      }

      // First-run detection: if no members exist, show the onboarding wizard
      const { members } = useFamilyStore.getState();
      if (members.length === 0) {
        setPhase('onboarding');
      } else {
        // Ask the browser not to evict the family's data (C23). Silent on
        // Chromium and Safari, a no-op once granted, and never throws.
        void requestPersistentStorage();
        setPhase('display');
      }
    }
    boot().catch((err) => {
      // Reopen the guard so "Try again" can re-run boot, and surface the
      // failure - swallowing it left the app stuck on the loading screen.
      bootedRef.current = false;
      console.error(err);
      setBootError(err instanceof Error ? err.message : String(err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, bootAttempt]);

  // If the active child is removed while on the home screen, return to display
  useEffect(() => {
    if (phase === 'home' && activeChildId === null) {
      setPhase('display');
    }
  }, [activeChildId, phase]);

  // ── Inactivity: end the session and return to the family screen ──────────
  //
  // The previous version only called setPhase('display'). That changed which
  // screen was showing while leaving the child signed in (activeChildId and
  // the localStorage session both survived) and any unlocked parent panel
  // still unlocked - so on a shared tablet the timer looked like it worked
  // while protecting nothing. It now actually ends the session.
  //
  // Clearing activeChildId is enough to close the settings panel too: it is
  // HomeScreen-local state, and HomeScreen drops it when no child is active.
  const handleIdle = useCallback(() => {
    setIdleWarning(false);
    lockParent();
    setActiveChild(null);   // also clears the localStorage child session
    setPhase('display');
  }, [lockParent, setActiveChild]);

  // Runs on a child's screen, and on the family screen whenever a parent is
  // unlocked. Settings opened from the family screen keep the 'display'
  // phase, so with the timer tied to 'home' alone they never re-locked at
  // all - although the setting promises exactly that.
  const idleTimerOn = phase === 'home' || (phase === 'display' && isParentUnlocked);

  useIdleTimeout(
    {
      timeoutMs: idleMinutes * 60_000,
      warnMs: IDLE_WARN_MS,
      onIdle: handleIdle,
      onWarn: () => setIdleWarning(true),
      onActive: () => {
        setIdleWarning(false);
        // Persist the interaction so the session survives a reload or a
        // power-off correctly - see isChildSessionExpired.
        touchChildSession();
      },
    },
    idleTimerOn,
  );

  // Record activity on the normal path too, not only when dismissing a
  // warning. touchChildSession throttles itself to one write per 30s.
  useEffect(() => {
    if (phase !== 'home') return;
    const onAny = () => touchChildSession();
    for (const evt of ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const) {
      window.addEventListener(evt, onAny, { passive: true });
    }
    return () => {
      for (const evt of ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const) {
        window.removeEventListener(evt, onAny);
      }
    };
  }, [phase]);

  // The warning belongs to a running timer only - leaving it up after the
  // timer stops (phase change, parent re-locked) would dim a screen nobody is
  // idle on.
  useEffect(() => {
    if (!idleTimerOn) setIdleWarning(false);
  }, [idleTimerOn]);

  // ── Game sessions - keep the clock honest ────────────────────────────────
  //
  // Mounted at the root, NOT inside a child screen, and deliberately so: a
  // child playing on a console generates no kiosk interaction at all, so the
  // idle timeout returns the display to the family screen mid-session. A
  // ticker living on the child's screen would be unmounted at exactly the
  // moment it was needed.
  //
  // It only banks progress. The elapsed time itself is always recomputed from
  // persisted stamps, so missing ticks - a throttled background tab, a
  // sleeping display, a power cut - costs accuracy for a few seconds at worst
  // and nothing at all after the next reconcile.
  useEffect(() => {
    const reconcile = () => { void useGameTimeStore.getState().reconcileSessions(); };
    const id = setInterval(reconcile, TICK_MS);
    // Browsers throttle timers in a hidden tab to about one a minute, so the
    // clock is re-read the instant the display comes back rather than waiting
    // for a tick that may be a minute away.
    const onVisible = () => { if (document.visibilityState === 'visible') reconcile(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // ── New day: regenerate chores, then the weekly auto-backup check ────────
  // No page reload; see useDayRollover for why this is a once-a-minute check.
  // The backup rides along because boot was its only trigger, and a kiosk
  // that is never restarted never backed up. maybeAutoBackup is a no-op
  // outside Electron and until a week has passed, and never throws.
  const onNewDay = useCallback(async () => {
    await generateInstances();
    void prunePhotos().then(() => maybeAutoBackup());
  }, [generateInstances]);
  useDayRollover(onNewDay);

  // ── Calendars - re-sync while the display runs (boot syncs once) ─────────
  useCalendarAutoSync(phase === 'display' || phase === 'home');

  // ── New web build: pick it up on a display that never reloads ───────────
  // Only from the family screen with settings locked, so no child or parent
  // is mid-task (Admin opened from the dashboard keeps the 'display' phase).
  useServiceWorkerUpdates(phase === 'display' && !isParentUnlocked);

  function handleSelectChild(memberId: string) {
    setActiveChild(memberId);
    setPhase('home');
  }

  // ── Render ────────────────────────────────────────────────────────────────

  if (phase === 'loading') {
    if (bootError) {
      return (
        <div className="fixed inset-0 flex flex-col items-center justify-center gap-4" style={{ backgroundColor: 'var(--th-bg-page)' }}>
          <KinRookLogo size={72} />
          <p className="text-xl" style={{ color: 'var(--th-text-primary)' }}>KinRook could not start</p>
          <p className="max-w-md mx-4 text-center text-base" style={{ color: 'var(--th-text-secondary)' }}>{bootError}</p>
          <p className="max-w-md mx-4 text-center text-sm" style={{ color: 'var(--th-text-muted)' }} data-testid="boot-error-hint">
            If this device is low on storage space, free some up, then try again.
          </p>
          <button
            type="button"
            className="mt-2 rounded-2xl px-6 py-3 text-lg font-semibold"
            style={{ backgroundColor: 'var(--th-accent)', color: 'var(--th-text-primary)' }}
            onClick={() => {
              setBootError(null);
              setBootAttempt((a) => a + 1);
            }}
          >
            Try again
          </button>
        </div>
      );
    }
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-4" style={{ backgroundColor: 'var(--th-bg-page)' }}>
        <KinRookLogo size={72} className="animate-pulse" />
        <p className="text-xl" style={{ color: 'var(--th-text-secondary)' }}>Loading KinRook…</p>
        {upgradeBlocked && (
          <p className="max-w-md mx-4 text-center text-base" style={{ color: 'var(--th-text-secondary)' }}>
            Finishing an update. If KinRook is open in another window or tab, close it to continue.
          </p>
        )}
        {oauthError && (
          <div className="mt-4 max-w-sm mx-4 rounded-2xl bg-red-900/60 border border-red-700 px-5 py-4 text-red-300 text-center text-base">
            Google sign-in error: {oauthError}
          </div>
        )}
      </div>
    );
  }

  if (phase === 'onboarding') {
    return (
      <Suspense fallback={null}>
        <OnboardingScreen
          onComplete={async () => {
            await Promise.all([loadMembers(), loadChores()]);
            await generateInstances();
            void requestPersistentStorage();   // there is a family to keep now (C23)
            setPhase('display');
          }}
        />
      </Suspense>
    );
  }

  if (phase === 'display') {
    return (
      <>
        <FamilyDashboard onSelectChild={handleSelectChild} />
        <EasterEggOverlay />
        <LiveAnnouncer />
        {idleWarning && (
          <IdleWarning totalMs={IDLE_WARN_MS} onStay={() => setIdleWarning(false)} />
        )}
        {oauthError && (
          <div className="fixed bottom-8 left-1/2 -translate-x-1/2 max-w-sm w-full px-4">
            <div className="rounded-2xl bg-red-900/80 border border-red-700 px-5 py-3 text-red-300 text-center text-base">
              Google sign-in error: {oauthError}
            </div>
          </div>
        )}
      </>
    );
  }

  // The overlay is mounted per-branch rather than around the whole tree so it
  // never renders during boot or onboarding, where a surprise would land on a
  // screen the child hasn't reached yet.
  return (
    <>
      <HomeScreen />
      <EasterEggOverlay />
      <LiveAnnouncer />
      {idleWarning && (
        <IdleWarning totalMs={IDLE_WARN_MS} onStay={() => setIdleWarning(false)} />
      )}
    </>
  );
}
