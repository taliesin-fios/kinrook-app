/**
 * AdminScreen - parent-only management panel.
 * Sections: Pending Approvals (always open) · Family Overview · Family ·
 * Chores & Rewards · Events · Calendars · Game Time · Appearance · Behavior ·
 * Security & Privacy · Data & Advanced
 */
import { ProofPhoto } from '../../components/shared/ProofPhoto';
import { useState, useEffect, useRef, useCallback } from 'react';
import type { FamilyMember, Chore, Reward, CalendarSource, Event, Routine, ChoreInstance } from '../../types';
import { caregiverLabelOf } from '../../types';
import { useFamilyStore, clearChildSession } from '../../store/familyStore';
import { useChoreStore } from '../../store/choreStore';
import { useCalendarStore } from '../../store/calendarStore';
import { MemberEditor } from '../../components/parents/MemberEditor';
import { ChoreEditor } from '../../components/parents/ChoreEditor';
import { RewardEditor } from '../../components/parents/RewardEditor';
import { RoutineEditor } from '../../components/parents/RoutineEditor';
import { StarterRoutinePicker } from '../../components/parents/StarterRoutinePicker';
import { EventEditor } from '../../components/parents/EventEditor';
import { CalendarSourceEditor } from '../../components/parents/CalendarSourceEditor';
import { PinGate } from '../../components/parents/PinGate';
import { ParentGate } from '../../components/parents/ParentGate';
import { eraseAllDeviceData, isEraseConfirmed, ERASE_CONFIRM_WORD } from '../../lib/eraseDevice';
import { resetDatabase } from '../../db/seeds';
import { localDateStr, formatPoints, actingParentId } from '../../lib/utils';
import {
  buildBackupPayload, backupFilename, assertValidBackup, restoreBackupPayload, backupWarnings,
  downloadBackup, saveSafetyCopy,
  type BackupPayload,
} from '../../lib/backup';
import { loadSectionState, saveSectionState, isSectionOpen, loadAdminTab, saveAdminTab, adminTabId, adminPanelId, type AdminTab } from '../../lib/adminSectionState';
import { ParentAreaTabs } from '../../components/settings/ParentAreaTabs';
import {
  IDLE_TIMEOUT_OPTIONS,
  saveIdleTimeoutMinutes, reloadIdleTimeoutMinutes,
} from '../../lib/idleTimeout';
import { useIdleTimeoutMinutes } from '../../hooks/useIdleTimeoutMinutes';
import { CARRY_OVER_OPTIONS, carryOverCutoff } from '../../lib/carryOver';
import { visibleChores } from '../../store/choreStore';
import { PENALTY_REASON_MAX } from '../../lib/penaltyPrefs';
import { SettingToggle, SegmentedControl, SettingSubhead, SettingRow, SettingsSection, PhotoStorageSettings } from '../../components/settings';
import { loadNotificationsEnabled, saveNotificationsEnabled } from '../../lib/notificationPrefs';
import { describeInstance, isChoreWork } from '../../lib/choreStatus';
import { useEggStore } from '../../store/eggStore';
import { useGameTimeStore } from '../../store/gameTimeStore';
import { GameTimePanel } from '../../components/parents/GameTimePanel';
import { walletFor } from '../../lib/gameTime/wallet';
import { gameTimeReport } from '../../lib/gameTimeReports';
import {
  loadAllowanceEnabled, saveAllowanceEnabled,
  loadPointsPerUnit, savePointsPerUnit,
  loadCurrencySymbol, saveCurrencySymbol,
  loadPayouts, payOutOwed,
  pointsOwed, pointsToMoney, formatMoney,
  DEFAULT_POINTS_PER_UNIT, DEFAULT_CURRENCY_SYMBOL,
  type AllowancePayout,
} from '../../lib/allowance';
import { loadLeaderboardEnabled, saveLeaderboardEnabled } from '../../lib/leaderboard';
import { ZOOM_OPTIONS, DEFAULT_ZOOM, loadAndApplyZoom, saveZoom } from '../../lib/zoom';
import { THEMES, loadAndApplyTheme, saveTheme } from '../../lib/theme';
import {
  requestPersistentStorage, isStoragePersisted, recordManualBackup, getLastBackupAt,
  backupNudgeDays, formatBackupAge,
} from '../../lib/storageDurability';
import { versionLabel } from '../../lib/appVersion';
import {
  type CalendarPosition,
  DEFAULT_CALENDAR_POSITION,
  CALENDAR_POSITION_OPTIONS,
  loadCalendarPosition,
  saveCalendarPosition,
} from '../../lib/calendarPosition';
import { scrollBehavior } from '../../lib/motion';
import { textOn, textColorFor } from '../../lib/contrast';
import { useModalDialog } from '../../hooks/useModalDialog';

interface AdminScreenProps {
  onClose: () => void;
  /** Optional: called when the parent taps "View as" on a child card.
   *  Implementations should close admin and activate that child's session. */
  onViewAsChild?: (childId: string) => void;
  /** After "Erase all data on this device" has deleted everything. Defaults
   *  to reloading the page, so boot starts clean and opens onboarding. */
  onErased?: () => void;
}

const reloadPage = () => window.location.reload();

type AdminView =
  | 'list'
  | 'editingMember'
  | 'editingChore'
  | 'editingRoutine'
  | 'startingRoutine'
  | 'editingReward'
  | 'editingEvent'
  | 'editingCalendarSource'
  | 'changingPin';

export function AdminScreen({ onClose, onViewAsChild, onErased = reloadPage }: AdminScreenProps) {
  const { titleId, dialogProps } = useModalDialog();
  // ── Family store ───────────────────────────────────────────────────────────
  const members = useFamilyStore((s) => s.members);
  const activeChildId = useFamilyStore((s) => s.activeChildId);
  const addMember = useFamilyStore((s) => s.addMember);
  const updateMember = useFamilyStore((s) => s.updateMember);
  const removeMember = useFamilyStore((s) => s.removeMember);
  const setActiveChild = useFamilyStore((s) => s.setActiveChild);
  const storeLockParent = useFamilyStore((s) => s.lockParent);
  const loadMembers = useFamilyStore((s) => s.loadMembers);
  const chosenParentId   = useFamilyStore((s) => s.actingParentId);
  const setActingParent  = useFamilyStore((s) => s.setActingParent);
  // Who gets credited for approvals, refunds and edits made here (audit H11).
  const acting = actingParentId(members, chosenParentId);

  // ── Chore store ────────────────────────────────────────────────────────────
  const chores = useChoreStore((s) => s.chores);
  const instances = useChoreStore((s) => s.instances);
  const rewards = useChoreStore((s) => s.rewards);
  const redemptions = useChoreStore((s) => s.redemptions);
  const addChore = useChoreStore((s) => s.addChore);
  const updateChore = useChoreStore((s) => s.updateChore);
  const retireChore  = useChoreStore((s) => s.retireChore);
  const restoreChore = useChoreStore((s) => s.restoreChore);
  const approveInstance = useChoreStore((s) => s.approveInstance);
  const carryOverDays     = useChoreStore((s) => s.carryOverDays);
  const setCarryOverDays  = useChoreStore((s) => s.setCarryOverDays);
  const kidCanSkip        = useChoreStore((s) => s.kidCanSkip);
  const setKidCanSkip     = useChoreStore((s) => s.setKidCanSkip);
  const countMissedDays    = useChoreStore((s) => s.countMissedDays);
  const setCountMissedDays = useChoreStore((s) => s.setCountMissedDays);
  const extrasEnabled          = useChoreStore((s) => s.extrasEnabled);
  const setExtrasEnabled       = useChoreStore((s) => s.setExtrasEnabled);
  const freeformExtrasEnabled  = useChoreStore((s) => s.freeformExtrasEnabled);
  const setFreeformExtrasEnabled = useChoreStore((s) => s.setFreeformExtrasEnabled);
  const penaltiesEnabled       = useChoreStore((s) => s.penaltiesEnabled);
  const setPenaltiesEnabled    = useChoreStore((s) => s.setPenaltiesEnabled);
  const routines               = useChoreStore((s) => s.routines);
  const addRoutine             = useChoreStore((s) => s.addRoutine);
  const addRoutineWithChores   = useChoreStore((s) => s.addRoutineWithChores);
  const updateRoutine          = useChoreStore((s) => s.updateRoutine);
  const removeRoutine          = useChoreStore((s) => s.removeRoutine);
  const applyPenalty           = useChoreStore((s) => s.applyPenalty);
  const requireApprovalDefault = useChoreStore((s) => s.requireApprovalDefault);
  const setRequireApprovalDefault = useChoreStore((s) => s.setRequireApprovalDefault);
  const eggsEnabled    = useEggStore((s) => s.enabled);
  const setEggsEnabled = useEggStore((s) => s.setEnabled);
  const addReward = useChoreStore((s) => s.addReward);
  const updateReward = useChoreStore((s) => s.updateReward);
  const removeReward = useChoreStore((s) => s.removeReward);
  const purgeMember = useChoreStore((s) => s.purgeMember);
  const unassignMember = useChoreStore((s) => s.unassignMember);
  const getTotalPoints = useChoreStore((s) => s.getTotalPoints);
  const getLedger      = useChoreStore((s) => s.getLedger);
  const approveRedemptionAction = useChoreStore((s) => s.approveRedemption);
  const rejectRedemptionAction  = useChoreStore((s) => s.rejectRedemption);

  const gameTimeEnabled    = useGameTimeStore((s) => s.gameTimeEnabled);
  const setGameTimeEnabled = useGameTimeStore((s) => s.setGameTimeEnabled);
  const gameSessions       = useGameTimeStore((s) => s.sessions);
  const gameEntries        = useGameTimeStore((s) => s.entries);
  const getStreak = useChoreStore((s) => s.getStreak);
  const loadChores = useChoreStore((s) => s.loadAll);

  // ── Calendar store ─────────────────────────────────────────────────────────
  const calEvents     = useCalendarStore((s) => s.events);
  const addEvent      = useCalendarStore((s) => s.addEvent);
  const updateEvent   = useCalendarStore((s) => s.updateEvent);
  const removeEvent   = useCalendarStore((s) => s.removeEvent);
  const sources       = useCalendarStore((s) => s.sources);
  const addSource     = useCalendarStore((s) => s.addSource);
  const updateSource  = useCalendarStore((s) => s.updateSource);
  const removeSource  = useCalendarStore((s) => s.removeSource);
  const syncSource    = useCalendarStore((s) => s.syncSource);
  const syncAll       = useCalendarStore((s) => s.syncAll);
  const loadCalendar  = useCalendarStore((s) => s.loadAll);

  // ── View state ─────────────────────────────────────────────────────────────
  const [view, setView] = useState<AdminView>('list');

  // ── Collapsible section state ─────────────────────────────────────────────
  // Read synchronously from localStorage so the first paint is already correct;
  // see src/lib/adminSectionState.ts for why this is not an appConfig setting.
  const [sectionState, setSectionState] = useState(loadSectionState);
  // Which of the four parent areas is showing (Checkpoint 2), remembered per device.
  const [tab, setTabState] = useState<AdminTab>(loadAdminTab);
  const setTab = (next: AdminTab) => { setTabState(next); saveAdminTab(next); };
  // The same live value the running timer uses, so what this screen shows
  // and what the timer does cannot disagree (QA H04).
  const idleMinutes = useIdleTimeoutMinutes();
  const [editingRoutine, setEditingRoutine] = useState<Routine | 'new' | null>(null);
  const [confirmDeleteRoutineId, setConfirmDeleteRoutineId] = useState<string | null>(null);
  /** Which child a deduction is being written for, if any. */
  const [penaltyFor, setPenaltyFor] = useState<string | null>(null);
  const [penaltyPoints, setPenaltyPoints] = useState(1);
  const [penaltyReason, setPenaltyReason] = useState('');

  /** Sections that start open. Everything else starts collapsed, which is what
   *  keeps the screen scannable as more settings are added. */
  const DEFAULT_OPEN = new Set(['overview', 'family']);

  const isOpen = (id: string) => isSectionOpen(sectionState, id, DEFAULT_OPEN.has(id));

  function toggleSection(id: string) {
    setSectionState((prev) => {
      const next = { ...prev, [id]: !isSectionOpen(prev, id, DEFAULT_OPEN.has(id)) };
      saveSectionState(next);
      return next;
    });
  }
  const [editingMember, setEditingMember]   = useState<FamilyMember | null | 'new'>(null);
  const [editingChore, setEditingChore]     = useState<Chore | null | 'new'>(null);
  const [editingReward, setEditingReward]   = useState<Reward | null | 'new'>(null);
  const [editingEvent, setEditingEvent]     = useState<Event | null | 'new'>(null);
  const [editingSource, setEditingSource]   = useState<CalendarSource | null | 'new'>(null);
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<string | null>(null);
  const [syncingIds, setSyncingIds]         = useState<Set<string>>(new Set());
  const [syncErrors, setSyncErrors]         = useState<Record<string, string>>({});
  const [syncingAll, setSyncingAll]         = useState(false);

  // ── Confirm-delete state ───────────────────────────────────────────────────
  const [confirmDeleteMemberId, setConfirmDeleteMemberId]   = useState<string | null>(null);
  const [confirmDeleteChoreId, setConfirmDeleteChoreId]     = useState<string | null>(null);
  const [confirmDeleteRewardId, setConfirmDeleteRewardId]   = useState<string | null>(null);
  const [confirmDeleteSourceId, setConfirmDeleteSourceId]   = useState<string | null>(null);

  // ── Banners ────────────────────────────────────────────────────────────────
  const [pinChangedBanner, setPinChangedBanner] = useState(false);
  const [resetBanner, setResetBanner] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Export with photo proof unless the parent turns it off for a smaller file.
  const [exportPhotos, setExportPhotos] = useState(true);

  // ── Erase this device: PIN, then a typed word, then delete everything ─────
  const [eraseStage, setEraseStage] = useState<'idle' | 'pin' | 'confirm' | 'erasing'>('idle');
  const [eraseTyped, setEraseTyped] = useState('');
  const [eraseError, setEraseError] = useState<string | null>(null);
  const [eraseBlocked, setEraseBlocked] = useState(false);
  const [redemptionWarning, setRedemptionWarning] = useState<string | null>(null);
  const [gameTimeChild, setGameTimeChild] = useState<FamilyMember | null>(null);

  // ── Hide-inactive toggles ──────────────────────────────────────────────────
  const [showInactiveChores,  setShowInactiveChores]  = useState(false);
  const [showInactiveRewards, setShowInactiveRewards] = useState(false);

  // ── Export / Import ────────────────────────────────────────────────────────
  const [importError, setImportError]   = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  /** Save the current family before an import replaces it. On by default. */
  const [safetyCopy, setSafetyCopy] = useState(true);
  /** Bumped after an import, to remount panels that read settings on mount. */
  const [importCount, setImportCount] = useState(0);
  const [confirmImport, setConfirmImport] = useState<BackupPayload | null>(null);
  /** Worked out once when the file is read: it decodes every photo. */
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  // How old the last backup is, and whether the browser promised to keep the
  // data (C23). Read once on open; an export updates both.
  const [lastBackupAt, setLastBackupAt] = useState<string | undefined>();
  const [storagePersisted, setStoragePersisted] = useState<boolean | undefined>();
  useEffect(() => {
    void getLastBackupAt().then(setLastBackupAt);
    void isStoragePersisted().then(setStoragePersisted);
  }, []);
  // The Electron build backs itself up weekly, so only nudge where nothing
  // does - web, iPad, Android. The baseline is the oldest member: no nagging
  // a family on its first day.
  const familySince = members.reduce<string | undefined>(
    (min, m) => (!min || m.createdAt < min ? m.createdAt : min), undefined);
  const backupOverdueDays = window.kinrookBackup ? null : backupNudgeDays(lastBackupAt, familySince);

  // ── Zoom ───────────────────────────────────────────────────────────────────
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);

  // ── Theme ──────────────────────────────────────────────────────────────────
  const [themeId, setThemeId] = useState('stone-fog');

  // ── Calendar position ──────────────────────────────────────────────────────
  const [calendarPos, setCalendarPos] = useState<CalendarPosition>(DEFAULT_CALENDAR_POSITION);

  // ── Notifications ──────────────────────────────────────────────────────────
  const [notifsEnabled, setNotifsEnabled] = useState(true);

  // ── Allowance (tracking only, no real money movement) ──────────────────────
  const [allowanceEnabled, setAllowanceEnabled] = useState(false);
  const [pointsPerUnit, setPointsPerUnit]       = useState(DEFAULT_POINTS_PER_UNIT);
  const [currencySymbol, setCurrencySymbol]     = useState(DEFAULT_CURRENCY_SYMBOL);
  const [payouts, setPayouts]                   = useState<AllowancePayout[]>([]);

  // ── Leaderboard (off by default) ────────────────────────────────────────────
  const [leaderboardEnabled, setLeaderboardEnabled] = useState(false);

  // ── Refs ───────────────────────────────────────────────────────────────────
  const approvalSectionRef = useRef<HTMLDivElement>(null);

  /**
   * Read every setting this screen holds in local state. Run on open, and
   * again after a backup import - which rewrites all of them underneath this
   * screen, so without the second read it kept showing the previous
   * household's allowance, payouts and preferences (QA M03).
   */
  const reloadLocalSettings = useCallback(async () => {
    await Promise.all([
      loadAndApplyZoom().then(setZoom),
      loadCalendarPosition().then(setCalendarPos),
      loadNotificationsEnabled().then(setNotifsEnabled),
      loadAllowanceEnabled().then(setAllowanceEnabled),
      loadPointsPerUnit().then(setPointsPerUnit),
      loadCurrencySymbol().then(setCurrencySymbol),
      loadPayouts().then(setPayouts),
      loadLeaderboardEnabled().then(setLeaderboardEnabled),
    ]);
  }, []);

  useEffect(() => { void reloadLocalSettings(); }, [reloadLocalSettings]);

  async function handleAllowanceEnabledChange(enabled: boolean) {
    setAllowanceEnabled(enabled);
    await saveAllowanceEnabled(enabled);
  }

  async function handlePointsPerUnitChange(n: number) {
    setPointsPerUnit(n);
    await savePointsPerUnit(n);
  }

  async function handleCurrencySymbolChange(symbol: string) {
    setCurrencySymbol(symbol);
    await saveCurrencySymbol(symbol);
  }

  // Children whose payout is being saved. The button is disabled meanwhile,
  // and payOutOwed works the amount out from the stored log in the same
  // transaction it writes, so even a tap that slips through cannot pay twice
  // (QA H03).
  const [payingOut, setPayingOut] = useState<ReadonlySet<string>>(new Set());

  async function handleMarkPaidOut(memberId: string, earnedPoints: number) {
    if (payingOut.has(memberId)) return;
    setPayingOut((s) => new Set(s).add(memberId));
    try {
      const { payouts: updated } = await payOutOwed(memberId, earnedPoints, pointsPerUnit);
      setPayouts(updated);
    } finally {
      setPayingOut((s) => { const next = new Set(s); next.delete(memberId); return next; });
    }
  }

  async function handleEggsChange(enabled: boolean) {
    await setEggsEnabled(enabled);
  }

  async function handleIdleMinutesChange(minutes: number) {
    // Publishes to every subscriber, this screen's value and the running
    // timer alike.
    await saveIdleTimeoutMinutes(minutes);
  }

  async function handleApprovalDefaultChange(enabled: boolean) {
    // The store owns both the persisted flag and the backfill of unfinished
    // instances, so the UI just delegates - see choreStore.setRequireApprovalDefault.
    await setRequireApprovalDefault(enabled);
  }

  async function handleLeaderboardChange(enabled: boolean) {
    setLeaderboardEnabled(enabled);
    await saveLeaderboardEnabled(enabled);
  }

  async function handleNotifsChange(enabled: boolean) {
    setNotifsEnabled(enabled);
    await saveNotificationsEnabled(enabled);
  }

  async function handleZoomChange(val: number) {
    setZoom(val);
    await saveZoom(val);
  }

  useEffect(() => {
    loadAndApplyTheme().then((t) => setThemeId(t.id));
  }, []);

  async function handleThemeChange(id: string) {
    setThemeId(id);
    await saveTheme(id);
  }

  async function handleCalendarPosChange(pos: CalendarPosition) {
    setCalendarPos(pos);
    await saveCalendarPosition(pos);
  }

  // ── Pending approvals ─────────────────────────────────────────────────────
  // Snapshot-aware: an instance stamped approvalRequired at generation time
  // (e.g. by the family-wide default) must reach this queue even when its
  // chore's own toggle is off - and a completed instance must not silently
  // leave the queue because a parent flipped that toggle afterwards.
  const pendingChoreApprovals = instances.filter((inst) => {
    if (inst.status !== 'done' || inst.approvedAt) return false;
    return describeInstance(inst, chores).requiresApproval;
  });

  const pendingRedemptions = redemptions.filter((r) => r.status === 'pending');
  const pendingCount = pendingChoreApprovals.length + pendingRedemptions.length;

  async function approveChore(instId: string, note?: string, points?: number) {
    await approveInstance(instId, {
      note, points,
      approvedBy: acting,
    });
  }

  async function sendBackChore(instId: string, note?: string) {
    await useChoreStore.getState().sendBackInstance(instId, { note, parentId: acting });
  }

  async function dismissChore(instId: string, note?: string) {
    // Decided from the stored chore, like approve and send back: a stale queue
    // must not overturn an approval from another tab or a child's undo.
    await useChoreStore.getState().rejectInstance(instId, { note });
  }

  /** Bulk approval always awards the chore's own value - adjusting an award is
   *  a per-chore judgement, so it stays on the individual rows. */
  async function approveAllChores() {
    const parentId = acting;
    for (const inst of pendingChoreApprovals) {
      await approveInstance(inst.id, { approvedBy: parentId });
    }
  }

  /**
   * Approve pending reward requests oldest-first, skipping any the child
   * cannot actually afford.
   *
   * Sequential, not Promise.all: each approval consumes balance that the
   * next one's funding check depends on, and approving them concurrently
   * would re-introduce the overspend the reservations guard against.
   *
   * The funding rule itself lives in the store now, not here - this only
   * decides what to say about the requests it refused.
   */
  async function approveAllRedemptions() {
    const parentId = acting;
    const ordered = [...pendingRedemptions].sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

    let skipped = 0;
    for (const r of ordered) {
      if (await approveRedemptionAction(r.id, parentId) === 'unfunded') skipped++;
    }

    if (skipped > 0) {
      setRedemptionWarning(
        `${skipped} request${skipped === 1 ? '' : 's'} left pending. There aren't enough points yet. Reject ${skipped === 1 ? 'it' : 'them'} or wait for more chores to be done.`
      );
      setTimeout(() => setRedemptionWarning(null), 6000);
    }
  }

  async function approveRedemption(id: string) {
    const parentId = acting;
    if (await approveRedemptionAction(id, parentId) === 'unfunded') {
      setRedemptionWarning("They don't have enough points for this yet. It'll stay pending.");
      setTimeout(() => setRedemptionWarning(null), 6000);
    }
  }

  async function rejectRedemption(id: string) {
    await rejectRedemptionAction(id, acting);
  }

  // ── Member CRUD ────────────────────────────────────────────────────────────
  async function handleSaveMember(saved: FamilyMember) {
    if (editingMember === 'new') { await addMember(saved); }
    else {
      // A child who becomes a grown-up would otherwise keep getting chores
      // that no screen shows them (audit H24). Their history stays.
      if (editingMember?.role === 'child' && saved.role === 'parent') await unassignMember(saved.id);
      await updateMember(saved);
      if (saved.id === activeChildId && saved.role === 'parent') setActiveChild(null);
    }
    setEditingMember(null);
    setView('list');
  }

  async function handleDeleteMember(id: string) {
    // Cascade: remove this member's instances, redemptions, and assigneeId
    // references before removing the member record itself.
    await purgeMember(id);
    await removeMember(id);
    if (id === activeChildId) { clearChildSession(); setActiveChild(null); }
    setConfirmDeleteMemberId(null);
  }

  // ── Chore CRUD ─────────────────────────────────────────────────────────────
  async function handleSaveChore(saved: Chore) {
    if (editingChore === 'new') { await addChore(saved); }
    else { await updateChore(saved); }
    setEditingChore(null);
    setView('list');
  }

  async function handleRetireChore(id: string) {
    await retireChore(id);
    setConfirmDeleteChoreId(null);
  }

  // ── Reward CRUD ────────────────────────────────────────────────────────────
  async function handleSaveReward(saved: Reward) {
    if (editingReward === 'new') { await addReward(saved); }
    else { await updateReward(saved); }
    setEditingReward(null);
    setView('list');
  }

  async function handleDeleteReward(id: string) {
    await removeReward(id, acting);
    setConfirmDeleteRewardId(null);
  }

  // ── Event CRUD ────────────────────────────────────────────────────────────
  async function handleSaveEvent(saved: Event) {
    if (editingEvent === 'new') { await addEvent(saved); }
    else { await updateEvent(saved); }
    setEditingEvent(null);
    setView('list');
  }

  async function handleDeleteEvent(id: string) {
    await removeEvent(id);
    setConfirmDeleteEventId(null);
  }

  // ── Calendar Source CRUD ───────────────────────────────────────────────────
  async function handleSaveSource(saved: CalendarSource) {
    if (editingSource === 'new') { await addSource(saved); }
    else { await updateSource(saved); }
    setEditingSource(null);
    setView('list');
  }

  async function handleDeleteSource(id: string) {
    await removeSource(id);
    setConfirmDeleteSourceId(null);
  }

  async function handleSyncSource(source: CalendarSource) {
    setSyncingIds((prev) => new Set(prev).add(source.id));
    setSyncErrors((prev) => { const n = { ...prev }; delete n[source.id]; return n; });
    try {
      await syncSource(source);
    } catch (err) {
      setSyncErrors((prev) => ({ ...prev, [source.id]: err instanceof Error ? err.message : String(err) }));
    } finally {
      setSyncingIds((prev) => { const n = new Set(prev); n.delete(source.id); return n; });
    }
  }

  async function handleSyncAll() {
    setSyncingAll(true);
    try { await syncAll(); } finally { setSyncingAll(false); }
  }

  // ── Reset ──────────────────────────────────────────────────────────────────
  async function handleReset() {
    await resetDatabase();
    clearChildSession();
    setActiveChild(null);
    // The same full reload an import does: game time, found eggs and this
    // screen's payout log all belonged to the family that was just replaced.
    await reloadAfterFamilyReplaced();
    setConfirmReset(false);
    setResetBanner(true);
    setTimeout(() => setResetBanner(false), 3000);
  }

  // ── Erase all data on this device ──────────────────────────────────────────
  function cancelErase() {
    setEraseStage('idle');
    setEraseTyped('');
    setEraseError(null);
    setEraseBlocked(false);
  }

  async function handleErase() {
    if (!isEraseConfirmed(eraseTyped)) return;
    setEraseStage('erasing');
    setEraseError(null);
    try {
      await eraseAllDeviceData(() => setEraseBlocked(true));
      onErased();
    } catch (err) {
      setEraseStage('confirm');
      setEraseError(err instanceof Error ? err.message : String(err));
    }
  }

  // ── Export ─────────────────────────────────────────────────────────────────
  async function handleExport() {
    const payload = await buildBackupPayload({ includePhotos: exportPhotos });
    downloadBackup(payload, backupFilename());

    await recordManualBackup();
    setLastBackupAt(await getLastBackupAt());
    // A parent who backs up cares about this data: a good moment to ask the
    // browser to keep it too (C23).
    setStoragePersisted(await requestPersistentStorage());
  }

  /**
   * Re-read everything held in memory after the family was replaced
   * underneath it - by an import or by Replace with sample family.
   */
  async function reloadAfterFamilyReplaced() {
    await Promise.all([
      // This screen's own copies of the settings (QA M03), and the
      // inactivity timer, which must not keep the previous household's
      // timeout running.
      reloadLocalSettings(),
      reloadIdleTimeoutMinutes(),
      loadMembers(), loadChores(), loadCalendar(),
      // Egg prefs live in appConfig too, so the store must re-read them or
      // the restored family runs on the previous family's settings.
      useEggStore.getState().load(),
      // Same reason: the wallet is derived from tables this store holds in
      // memory, so without a reload the restored family shows the previous
      // family's minutes.
      useGameTimeStore.getState().loadAll(),
      // The restored theme is only a config value until it is applied -
      // without this the CSS vars keep showing the pre-import theme until
      // the next full reload.
      loadAndApplyTheme().then((t) => setThemeId(t.id)),
    ]);
    // As at boot: a backup from an earlier day holds no rows for today, so
    // without this no child had any chores until tomorrow or a restart.
    await useChoreStore.getState().generateInstances();
    await useChoreStore.getState().releaseOrphanedRequests();
  }

  // ── Import - stage 1: parse file ──────────────────────────────────────────
  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        // Validation lives in backup.ts next to the version the writer
        // stamps, so the two cannot drift the way they did when this check
        // was inline here and rejected every file the app produced.
        const payload = assertValidBackup(JSON.parse(ev.target?.result as string));
        setImportWarnings(backupWarnings(payload));
        setConfirmImport(payload);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : 'Could not read file.');
      }
    };
    reader.readAsText(file);
    // Reset input so same file can be re-selected
    e.target.value = '';
  }

  // ── Import - stage 2: write to DB ─────────────────────────────────────────
  async function handleImportConfirm() {
    if (!confirmImport || importing) return;
    setImporting(true);
    // The way back from importing the wrong file: a full copy of the family
    // this import is about to replace. If it cannot be saved, nothing is
    // imported and the confirm step stays open, so the parent can decide.
    let saved: Awaited<ReturnType<typeof saveSafetyCopy>> | null = null;
    if (safetyCopy && members.length > 0) {
      try {
        saved = await saveSafetyCopy();
      } catch (err) {
        console.warn('Safety copy before import failed:', err);
        setImportError(
          'Could not save a copy of the current family, so nothing was imported. ' +
          'Free up some space and try again, or untick "Save a copy first" to import anyway.'
        );
        setImporting(false);
        return;
      }
    }
    try {
      // The wipe, the table writes and the appConfig restore all happen in
      // backup.ts, in one transaction; what stays here is the reloading
      // below, which is a React concern and has no business in a DB module.
      const report = await restoreBackupPayload(confirmImport);
      await reloadAfterFamilyReplaced();
      setConfirmImport(null);
      setImportCount((n) => n + 1);
      const parts = [report.photosSkipped > 0
        ? `Import complete. Your data is back, except ${report.photosSkipped} photo${report.photosSkipped === 1 ? '' : 's'} that could not be read.`
        : 'Import complete. Your data is back.'];
      if (saved) {
        parts.push(saved.where === 'device'
          ? `The previous family was saved with your backups${saved.photos ? '' : ' (without photos - the file was too large)'}.`
          : 'The previous family was downloaded as a "before-import" backup file. Keep it until you are sure.');
      }
      setImportSuccess(parts.join(' '));
      setTimeout(() => setImportSuccess(null), parts.length > 1 || report.photosSkipped > 0 ? 10000 : 4000);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
      setConfirmImport(null);
    } finally {
      setImporting(false);
    }
  }

  /**
   * Save a routine and its membership together.
   *
   * Membership lives on the chores, not the routine, so this rewrites the
   * chores that joined, left or moved position - and nothing else. Touching
   * only what changed keeps a routine edit from bumping updatedAt on every
   * chore in the family.
   */
  async function handleSaveRoutine(routine: Routine, memberIds: string[]) {
    await (routines.some((r) => r.id === routine.id) ? updateRoutine(routine) : addRoutine(routine));

    for (const chore of chores) {
      const idx = memberIds.indexOf(chore.id);
      const nextRoutineId = idx >= 0 ? routine.id : (chore.routineId === routine.id ? undefined : chore.routineId);
      const nextOrder     = idx >= 0 ? idx : (chore.routineId === routine.id ? undefined : chore.routineOrder);
      if (chore.routineId === nextRoutineId && chore.routineOrder === nextOrder) continue;
      await updateChore({
        ...chore,
        routineId:    nextRoutineId,
        routineOrder: nextOrder,
        updatedAt:    new Date().toISOString(),
      });
    }
    setEditingRoutine(null);
    setView('list');
  }

  function handleClose() {
    storeLockParent();
    onClose();
  }

  // Scheduled chores and offered extras are listed separately - they behave
  // differently enough that one mixed list would misrepresent both. Declared
  // above the sub-view returns because the routine editor needs them too.
  // Retired chores are listed only with "Show inactive chores" (they are
  // inactive), and are never offered as routine steps.
  const manageableChores = visibleChores(chores);
  const scheduledChores  = manageableChores.filter((c) => !c.bonus);
  const bonusChores      = manageableChores.filter((c) => c.bonus);

  // ── Sub-view renders ───────────────────────────────────────────────────────
  if (view === 'editingMember') return <MemberEditor member={editingMember === 'new' ? null : editingMember} onSave={handleSaveMember} onCancel={() => setView('list')} />;
  if (view === 'editingChore') return <ChoreEditor chore={editingChore === 'new' ? null : editingChore} onSave={handleSaveChore} onCancel={() => setView('list')} />;
  if (view === 'startingRoutine') return (
    <StarterRoutinePicker
      kids={members.filter((m) => m.role === 'child')}
      parentId={acting ?? ''}
      nextOrder={routines.reduce((m, r) => Math.max(m, r.order + 1), 0)}
      onCreate={async (routine, newChores) => { await addRoutineWithChores(routine, newChores); setView('list'); }}
      onCancel={() => setView('list')}
    />
  );
  if (view === 'editingRoutine') return (
    <RoutineEditor
      routine={editingRoutine === 'new' ? null : editingRoutine}
      allChores={scheduledChores.filter((c) => !c.retiredAt)}
      nextOrder={routines.reduce((m, r) => Math.max(m, r.order + 1), 0)}
      parentId={acting ?? ''}
      onSave={handleSaveRoutine}
      onCancel={() => { setEditingRoutine(null); setView('list'); }}
    />
  );
  if (view === 'editingReward') return <RewardEditor reward={editingReward === 'new' ? null : editingReward} onSave={handleSaveReward} onCancel={() => setView('list')} />;
  if (view === 'editingEvent')          return <EventEditor event={editingEvent === 'new' ? null : editingEvent} onSave={handleSaveEvent} onCancel={() => setView('list')} />;
  if (view === 'editingCalendarSource') return <CalendarSourceEditor source={editingSource === 'new' ? null : editingSource} onSave={handleSaveSource} onCancel={() => setView('list')} />;
  if (gameTimeChild) {
    return (
      <GameTimePanel
        child={gameTimeChild}
        parentId={acting}
        onClose={() => setGameTimeChild(null)}
      />
    );
  }

  // The parent is already in, but erasing is the one action that cannot be
  // undone or restored without a backup, so it asks for the PIN again.
  if (eraseStage === 'pin') return <ParentGate onUnlock={() => setEraseStage('confirm')} onCancel={cancelErase} />;

  if (view === 'changingPin') return <PinGate initialMode="change" onPinChanged={() => { setPinChangedBanner(true); setView('list'); setTimeout(() => setPinChangedBanner(false), 3000); }} onCancel={() => setView('list')} />;

  // ── Main list view ─────────────────────────────────────────────────────────
  const parents  = members.filter((m) => m.role === 'parent');
  const children = members.filter((m) => m.role === 'child');

  // ── Family overview data ───────────────────────────────────────────────────
  const todayStr2    = localDateStr();
  // Same window the child's chore list uses inline, so this count and that
  // list can never disagree about what is still outstanding.
  const overdueCutoff = carryOverCutoff(todayStr2, carryOverDays);

  const childOverviews = children.map((child) => {
    const todayInst = instances.filter(
      (i) => i.assigneeId === child.id && i.dueDate === todayStr2 &&
             i.status !== 'dismissed' && isChoreWork(i)
    );
    return {
      child,
      todayDone:    todayInst.filter((i) => i.status === 'done').length,
      todayTotal:   todayInst.length,
      overdueCount: instances.filter((i) => i.assigneeId === child.id && i.status === 'overdue' && i.dueDate >= overdueCutoff).length,
      pts:          getTotalPoints(child.id),
      str:          getStreak(child.id),
      hasPending:   pendingChoreApprovals.some((i) => i.assigneeId === child.id),
    };
  });

  // ── Bulk approve action buttons ────────────────────────────────────────────
  const bulkApproveAction = (
    <>
      {pendingChoreApprovals.length > 1 && (
        <button
          onClick={approveAllChores}
          className="flex items-center justify-center rounded-xl text-sm font-semibold text-white active:opacity-80"
          style={{ minHeight: 44, paddingLeft: 12, paddingRight: 12, backgroundColor: 'var(--th-accent)' }}
        >
          ✓ All chores ({pendingChoreApprovals.length})
        </button>
      )}
      {pendingRedemptions.length > 1 && (
        <button
          onClick={approveAllRedemptions}
          className="flex items-center justify-center rounded-xl text-sm font-semibold text-white active:opacity-80"
          style={{ minHeight: 44, paddingLeft: 12, paddingRight: 12, backgroundColor: 'var(--th-accent)' }}
        >
          ✓ All rewards ({pendingRedemptions.length})
        </button>
      )}
    </>
  );

  return (
    <div {...dialogProps} className="fixed inset-0 z-40 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)', paddingTop: 'max(1rem, var(--sat))' }}>
        <h1 id={titleId} className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
          Family Settings
          {pendingCount > 0 && (
            <span className="ml-2 text-sm font-bold text-white rounded-full px-2 py-0.5" style={{ backgroundColor: 'var(--th-accent)' }}>
              {pendingCount}
            </span>
          )}
        </h1>
        <button
          onClick={handleClose}
          className="flex items-center gap-2 rounded-2xl px-5 font-semibold text-lg active:opacity-70"
          style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
        >
          Done 🔒
        </button>
      </header>

      {/* Banners */}
      {pinChangedBanner && <Banner text="PIN updated successfully ✓" green />}

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">

        {parents.length > 1 && (
          <WhoIsHere parents={parents} chosenId={acting} onChoose={setActingParent} />
        )}

        {backupOverdueDays !== null && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-2xl px-5 py-3"
            style={{ backgroundColor: 'rgba(120,53,15,0.4)', border: '1px solid #b45309' }}
          >
            {/* Wraps the button under the text on a phone instead of
                squeezing the text into a narrow column beside it. */}
            <p className="flex-1 min-w-[14rem] text-base text-amber-200">
              💾 {lastBackupAt ? `Your last backup was ${backupOverdueDays} days ago.` : 'Your family data has never been backed up.'}{' '}
              A backup file keeps everything safe if this device is reset or the browser clears its storage.
            </p>
            <button
              type="button"
              onClick={handleExport}
              className="rounded-xl px-4 font-semibold bg-amber-700 text-white active:opacity-80 flex-grow sm:flex-grow-0"
              style={{ minHeight: 56 }}
            >
              Back up now
            </button>
          </div>
        )}

        {/* Pinned first: a collapsed approvals queue is indistinguishable from
            an empty one, so this section is never hideable and always leads. */}
        <div ref={approvalSectionRef}>
          {pendingCount > 0 && (
            <SettingsSection title="Pending Approvals" icon="⏳" action={bulkApproveAction} pinned>
              {redemptionWarning && <Banner text={redemptionWarning} />}
              {pendingChoreApprovals.map((inst) => {
                const chore = chores.find((c) => c.id === inst.choreId);
                const assignee = members.find((m) => m.id === inst.assigneeId);
                if (!chore || !assignee) return null;
                // Title and points come from the instance snapshot, falling
                // back to the live chore. Reading chore.points directly here
                // meant the queue could show a value the ledger would never
                // award, if a grown-up edited the chore after the child
                // finished it - see resolveInstanceValue.
                const view  = describeInstance(inst, chores);
                const title = inst.choreTitle ?? chore.title;
                return (
                  <ApprovalRow
                    key={inst.id}
                    icon={assignee.icon}
                    color={assignee.color}
                    primary={title}
                    secondary={`${assignee.name} • +${formatPoints(view.points)}`}
                    note={inst.completionNote}
                    photoOf={inst}
                    showParentNote
                    basePoints={view.points}
                    // A free-form extra arrives worth nothing by design: the
                    // child described what they did, the grown-up prices it.
                    // Approving at 0 would quietly award nothing and file it
                    // as finished, so the button stays disabled until it has a
                    // value.
                    requirePoints={chore.freeform}
                    onApprove={({ note, points }) => approveChore(inst.id, note, points)}
                    onReject={(note) => dismissChore(inst.id, note)}
                    // A free-form extra was never a job to redo, so it can only
                    // be valued or dismissed.
                    onSendBack={chore.freeform ? undefined : (note) => sendBackChore(inst.id, note)}
                    approveLabel="✓ Approve"
                    rejectLabel="✕ Dismiss"
                  />
                );
              })}
              {pendingRedemptions.map((r) => {
                const reward = rewards.find((rw) => rw.id === r.rewardId);
                const member = members.find((m) => m.id === r.memberId);
                if (!reward || !member) return null;
                return (
                  <ApprovalRow
                    key={r.id}
                    icon={reward.icon}
                    color={member.color}
                    primary={reward.title}
                    secondary={`${member.name} wants to redeem • ${formatPoints(r.pointsSpent)}`}
                    onApprove={() => approveRedemption(r.id)}
                    onReject={() => rejectRedemption(r.id)}
                    approveLabel="✓ Grant"
                    rejectLabel="✕ Deny"
                  />
                );
              })}
            </SettingsSection>
          )}
        </div>

        {/* ── Parent areas (Checkpoint 2) ─────────────────────────────────── */}
        <ParentAreaTabs value={tab} onChange={setTab} />

        <div
          role="tabpanel"
          id={adminPanelId(tab)}
          aria-labelledby={adminTabId(tab)}
          className="space-y-6"
        >
        {tab === 'family' && (<>
        {/* ── Family Overview ─────────────────────────────────────────────── */}
        {children.length > 0 && (
          <SettingsSection title="Family Overview" icon="👨‍👩‍👧‍👦" open={isOpen('overview')} onToggleOpen={() => toggleSection('overview')}>
            <div className="space-y-2">
              {childOverviews.map(({ child, todayDone, todayTotal, overdueCount, pts, str, hasPending }) => (
                <div key={child.id}>
                <button
                  onClick={hasPending ? () => approvalSectionRef.current?.scrollIntoView({ behavior: scrollBehavior() }) : undefined}
                  className="w-full flex items-center gap-3 rounded-2xl px-4 focus:outline-none"
                  style={{
                    minHeight: 80,
                    backgroundColor: `${child.color}12`,
                    cursor: hasPending ? 'pointer' : 'default',
                  }}
                >
                  {/* Avatar */}
                  <div
                    className="flex items-center justify-center rounded-xl text-3xl flex-shrink-0"
                    style={{ width: 56, height: 56, backgroundColor: `${child.color}25` }}
                  >
                    {child.icon}
                  </div>
                  {/* Info */}
                  <div className="flex-1 min-w-0 text-left">
                    <p className="text-lg font-bold truncate" style={{ color: textColorFor(child.color) }}>
                      {child.name}{str > 0 ? ` 🔥${str}` : ''}
                    </p>
                    <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                      {todayDone}/{todayTotal} today · ⭐ {formatPoints(pts)}
                      {overdueCount > 0 && (
                        <span className="text-red-400 font-semibold"> · {overdueCount} overdue</span>
                      )}
                    </p>
                  </div>
                  {/* Pending badge */}
                  {hasPending && (
                    <span
                      className="flex-shrink-0 text-xs font-bold px-3 py-1 rounded-full"
                      style={{ backgroundColor: child.color, color: textOn(child.color) }}
                    >
                      Pending ↑
                    </span>
                  )}
                </button>

                {/* Deduction. A sibling of the row rather than inside it -
                    the row is itself a button. */}
                {penaltiesEnabled && penaltyFor !== child.id && (
                  <button
                    onClick={() => { setPenaltyFor(child.id); setPenaltyPoints(1); setPenaltyReason(''); }}
                    className="mt-1 ml-1 text-sm font-medium active:opacity-70"
                    style={{ color: 'var(--th-text-muted)', minHeight: 44 }}
                  >
                    − Take points off
                  </button>
                )}

                {penaltiesEnabled && penaltyFor === child.id && (
                  <div className="mt-1 rounded-2xl p-4 space-y-3" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                    <input
                      value={penaltyReason}
                      onChange={(e) => setPenaltyReason(e.target.value.slice(0, PENALTY_REASON_MAX))}
                      placeholder="Why? e.g. Left the bike out in the rain"
                      className="w-full rounded-2xl px-4 py-3 text-base focus:outline-none placeholder:opacity-40"
                      style={{ minHeight: 64, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
                    />
                    <div className="flex items-center gap-3">
                      <span className="text-base flex-1" style={{ color: 'var(--th-text-secondary)' }}>Points off</span>
                      <button
                        onClick={() => setPenaltyPoints((p) => Math.max(1, p - 1))}
                        className="rounded-xl text-xl font-bold active:opacity-70"
                        style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
                        aria-label="Fewer points off"
                      >−</button>
                      <span className="text-xl font-bold tabular-nums" style={{ color: 'var(--th-text-primary)', minWidth: 40, textAlign: 'center' }}>
                        {penaltyPoints}
                      </span>
                      <button
                        onClick={() => setPenaltyPoints((p) => Math.min(999, Math.max(1, getLedger(child.id).available), p + 1))}
                        className="rounded-xl text-xl font-bold active:opacity-70"
                        style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
                        aria-label="More points off"
                      >+</button>
                    </div>
                    <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                      {getLedger(child.id).available > 0
                        ? <>{child.name} has {getLedger(child.id).available} points, so that is the most you can take. </>
                        : <>{child.name} has no points to take right now. </>}
                      They will see this in their points history. It does not claw back
                      allowance already paid out.
                    </p>
                    <div className="flex gap-3">
                      <button
                        onClick={() => setPenaltyFor(null)}
                        className="flex-1 rounded-2xl font-semibold active:opacity-70"
                        style={{ minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
                      >
                        Cancel
                      </button>
                      <button
                        onClick={async () => {
                          await applyPenalty(
                            child.id, penaltyPoints, penaltyReason,
                            acting
                          );
                          setPenaltyFor(null);
                        }}
                        disabled={!penaltyReason.trim() || getLedger(child.id).available <= 0}
                        className="flex-1 rounded-2xl font-semibold text-white active:opacity-80 disabled:opacity-40"
                        style={{ minHeight: 56, backgroundColor: '#b91c1c' }}
                        title={!penaltyReason.trim() ? 'Say why first' : undefined}
                      >
                        Take {Math.min(penaltyPoints, Math.max(1, getLedger(child.id).available))} off
                      </button>
                    </div>
                  </div>
                )}
                </div>
              ))}
            </div>
          </SettingsSection>
        )}

        {/* ── Family ─────────────────────────────────────────────────────── */}
        <SettingsSection title="Family" icon="👨‍👩‍👧‍👦" count={members.length} open={isOpen('family')} onToggleOpen={() => toggleSection('family')}>
          <SettingSubhead first>Grown-ups</SettingSubhead>
          <MemberList members={parents} activeChildId={activeChildId} confirmDeleteId={confirmDeleteMemberId} onEdit={(m) => { setEditingMember(m); setView('editingMember'); }} onDeleteRequest={setConfirmDeleteMemberId} onDeleteConfirm={handleDeleteMember} onDeleteCancel={() => setConfirmDeleteMemberId(null)} />

          <SettingSubhead>Kids</SettingSubhead>
          <MemberList
            members={children}
            activeChildId={activeChildId}
            confirmDeleteId={confirmDeleteMemberId}
            onEdit={(m) => { setEditingMember(m); setView('editingMember'); }}
            onDeleteRequest={setConfirmDeleteMemberId}
            onDeleteConfirm={handleDeleteMember}
            onDeleteCancel={() => setConfirmDeleteMemberId(null)}
            onViewAs={onViewAsChild ? (id) => { onClose(); onViewAsChild(id); } : undefined}
          />

          <div className="pt-2">
            <button
              onClick={() => { setEditingMember('new'); setView('editingMember'); }}
              className="w-full flex items-center justify-center gap-3 rounded-3xl border-2 border-dashed text-xl font-semibold transition-colors active:opacity-70"
              style={{ minHeight: 80, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
            >
              + Add Family Member
            </button>
          </div>
        </SettingsSection>

        </>)}

        {tab === 'routines' && (<>
        {/* ── Chores & Rewards ───────────────────────────────────────────── */}
        <SettingsSection title="Chores & Rewards" icon="✅" open={isOpen('chores')} onToggleOpen={() => toggleSection('chores')}>
          <SettingSubhead first>Chores</SettingSubhead>
          {/* Show-inactive toggle */}
          {/* System rows (the anchor for free-form extras) are filtered out
              everywhere here: they belong to the app, not the family, and a
              delete button on one would orphan every extra ever submitted. */}
          {manageableChores.some((c) => !c.active) && (
            <button
              onClick={() => setShowInactiveChores((p) => !p)}
              className="w-full flex items-center justify-between rounded-2xl px-5 active:opacity-70"
              style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
            >
              <span className="text-base font-medium">Show inactive chores</span>
              <span
                className="text-xs font-bold px-2 py-1 rounded-full"
                style={{ backgroundColor: showInactiveChores ? 'var(--th-accent)' : 'var(--th-bg-surface)', color: showInactiveChores ? '#fff' : 'var(--th-text-muted)' }}
              >
                {showInactiveChores ? 'ON' : 'OFF'}
              </span>
            </button>
          )}
          <div className="space-y-2">
            {(showInactiveChores ? scheduledChores : scheduledChores.filter((c) => c.active)).map((chore) => (
              <ItemRow
                key={chore.id}
                icon={chore.retiredAt ? '📦' : chore.active ? '✅' : '⬜'}
                primary={chore.title}
                secondary={`${chore.frequency} • ${formatPoints(chore.points)} • ${chore.assigneeIds.map((id) => members.find((m) => m.id === id)?.icon ?? '?').join('')}${chore.rotate ? ' • 🔄 Rotates' : ''}${chore.retiredAt ? ' • Retired' : !chore.active ? ' • ⬜ Inactive' : ''}`}
                confirmDeleteId={confirmDeleteChoreId}
                itemId={chore.id}
                onEdit={() => { setEditingChore(chore); setView('editingChore'); }}
                onDeleteRequest={() => setConfirmDeleteChoreId(chore.id)}
                onDeleteConfirm={() => handleRetireChore(chore.id)}
                onDeleteCancel={() => setConfirmDeleteChoreId(null)}
                deleteLabel={`Retire "${chore.title}"? Kids stop getting it. Points already earned are kept.`}
                remove={RETIRE}
                onRestore={chore.retiredAt ? () => restoreChore(chore.id) : undefined}
              />
            ))}
            {scheduledChores.length === 0 && <p className="text-center py-3 text-lg" style={{ color: 'var(--th-text-muted)' }}>No chores yet</p>}
          </div>
          <button
            onClick={() => { setEditingChore('new'); setView('editingChore'); }}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-dashed text-lg font-medium active:opacity-70 mt-2"
            style={{ minHeight: 64, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
          >
            + Add Chore
          </button>

          <SettingSubhead>Routines</SettingSubhead>
          <p className="text-sm px-1 pb-1" style={{ color: 'var(--th-text-secondary)' }}>
            Group chores that go together, like a morning routine. They show as one
            card with a progress ring that folds away once it&apos;s finished. Give a
            routine a time and, while it&apos;s on, the child&apos;s screen leads with the
            next step, how long is left and what to bring.
          </p>
          <div className="space-y-2">
            {[...routines]
              .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
              .map((r) => {
                const stepCount = scheduledChores.filter((c) => c.routineId === r.id).length;
                return (
                  <ItemRow
                    key={r.id}
                    icon={r.icon || '📋'}
                    primary={r.title}
                    secondary={`${stepCount} step${stepCount !== 1 ? 's' : ''}${!r.active ? ' • ⬜ Inactive' : ''}`}
                    confirmDeleteId={confirmDeleteRoutineId}
                    itemId={r.id}
                    onEdit={() => { setEditingRoutine(r); setView('editingRoutine'); }}
                    onDeleteRequest={() => setConfirmDeleteRoutineId(r.id)}
                    onDeleteConfirm={async () => { await removeRoutine(r.id); setConfirmDeleteRoutineId(null); }}
                    onDeleteCancel={() => setConfirmDeleteRoutineId(null)}
                    deleteLabel={`Remove "${r.title}"? The chores in it stay.`}
                  />
                );
              })}
            {routines.length === 0 && (
              <p className="text-center py-3 text-base" style={{ color: 'var(--th-text-muted)' }}>
                No routines yet
              </p>
            )}
          </div>
          <button
            onClick={() => { setEditingRoutine('new'); setView('editingRoutine'); }}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-dashed text-lg font-medium active:opacity-70 mt-2"
            style={{ minHeight: 64, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
          >
            + Add Routine
          </button>
          <button
            onClick={() => setView('startingRoutine')}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-dashed text-lg font-medium active:opacity-70 mt-2"
            style={{ minHeight: 64, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
          >
            🌅 Start from a template (Morning, After school, Bedtime, Leaving home)
          </button>

          <SettingSubhead>Extra jobs</SettingSubhead>
          <p className="text-sm px-1 pb-1" style={{ color: 'var(--th-text-secondary)' }}>
            Never scheduled. Kids pick these up themselves when they want to earn more.
          </p>
          <div className="space-y-2">
            {(showInactiveChores ? bonusChores : bonusChores.filter((c) => c.active)).map((chore) => (
              <ItemRow
                key={chore.id}
                icon={chore.icon || '🎁'}
                primary={chore.title}
                secondary={`${formatPoints(chore.points)} • ${
                  chore.assigneeIds.length === 0
                    ? 'anyone'
                    : chore.assigneeIds.map((id) => members.find((m) => m.id === id)?.icon ?? '?').join('')
                }${(chore.bonusLimitPerDay ?? 1) > 1 ? ` • up to ${chore.bonusLimitPerDay}/day` : ''}${chore.retiredAt ? ' • Retired' : !chore.active ? ' • ⬜ Inactive' : ''}`}
                confirmDeleteId={confirmDeleteChoreId}
                itemId={chore.id}
                onEdit={() => { setEditingChore(chore); setView('editingChore'); }}
                onDeleteRequest={() => setConfirmDeleteChoreId(chore.id)}
                onDeleteConfirm={() => handleRetireChore(chore.id)}
                onDeleteCancel={() => setConfirmDeleteChoreId(null)}
                deleteLabel={`Retire "${chore.title}"? Kids stop being offered it. Points already earned are kept.`}
                remove={RETIRE}
                onRestore={chore.retiredAt ? () => restoreChore(chore.id) : undefined}
              />
            ))}
            {bonusChores.length === 0 && (
              <p className="text-center py-3 text-base" style={{ color: 'var(--th-text-muted)' }}>
                No extra jobs yet
              </p>
            )}
          </div>

          <SettingToggle
            label="🎁 Offer extra jobs to kids"
            description="Shows the Extra jobs list on the chore screen."
            checked={extrasEnabled}
            onToggle={() => setExtrasEnabled(!extrasEnabled)}
          />
          <SettingToggle
            label="✨ Let kids describe something else"
            description="Kids can send in something nobody listed. You decide what it's worth when you approve it."
            checked={freeformExtrasEnabled}
            onToggle={() => setFreeformExtrasEnabled(!freeformExtrasEnabled)}
            disabled={!extrasEnabled}
          />

          <SettingToggle
            label="🚫 Allow taking points off"
            description="Adds a Deduct button to each kid in Family Overview. Off by default."
            checked={penaltiesEnabled}
            onToggle={() => setPenaltiesEnabled(!penaltiesEnabled)}
          />

          <SettingSubhead>Rewards</SettingSubhead>
          {/* Show-inactive toggle */}
          {rewards.some((r) => !r.active) && (
            <button
              onClick={() => setShowInactiveRewards((p) => !p)}
              className="w-full flex items-center justify-between rounded-2xl px-5 active:opacity-70"
              style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
            >
              <span className="text-base font-medium">Show inactive rewards</span>
              <span
                className="text-xs font-bold px-2 py-1 rounded-full"
                style={{ backgroundColor: showInactiveRewards ? 'var(--th-accent)' : 'var(--th-bg-surface)', color: showInactiveRewards ? '#fff' : 'var(--th-text-muted)' }}
              >
                {showInactiveRewards ? 'ON' : 'OFF'}
              </span>
            </button>
          )}
          <div className="space-y-2">
            {(showInactiveRewards ? rewards : rewards.filter((r) => r.active)).map((reward) => (
              <ItemRow
                key={reward.id}
                icon={reward.icon}
                primary={reward.title}
                secondary={`${formatPoints(reward.pointCost)}${!reward.active ? ' • ⬜ Inactive' : ''}`}
                confirmDeleteId={confirmDeleteRewardId}
                itemId={reward.id}
                onEdit={() => { setEditingReward(reward); setView('editingReward'); }}
                onDeleteRequest={() => setConfirmDeleteRewardId(reward.id)}
                onDeleteConfirm={() => handleDeleteReward(reward.id)}
                onDeleteCancel={() => setConfirmDeleteRewardId(null)}
                deleteLabel={`Delete "${reward.title}"?`}
              />
            ))}
            {rewards.length === 0 && <p className="text-center py-3 text-lg" style={{ color: 'var(--th-text-muted)' }}>No rewards yet</p>}
          </div>
          <button
            onClick={() => { setEditingReward('new'); setView('editingReward'); }}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-dashed text-lg font-medium active:opacity-70 mt-2"
            style={{ minHeight: 64, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
          >
            + Add Reward
          </button>

          {/* Family-wide approval default */}
          <SettingSubhead>Approvals</SettingSubhead>
          <SettingToggle
            label="✅ Require approval for every chore"
            description="Chores wait for a grown-up before points are given. Applies from now on - chores already finished keep their points."
            checked={requireApprovalDefault}
            onToggle={() => handleApprovalDefaultChange(!requireApprovalDefault)}
          />

          <SettingSubhead>Unfinished chores</SettingSubhead>
          <SegmentedControl
            options={CARRY_OVER_OPTIONS}
            value={carryOverDays}
            onChange={setCarryOverDays}
            ariaLabel="How long unfinished chores keep showing"
          />
          <p className="text-sm px-1 pt-1" style={{ color: 'var(--th-text-muted)' }}>
            How long a missed chore keeps showing on the list. Older ones move into
            &quot;Catch up&quot; on the chore screen - still there, just folded away.
          </p>
          <SettingToggle
            label="⤫ Let kids skip a chore"
            description="For a chore that turned out not to be needed. Grown-ups can always skip; this lets kids do it too."
            checked={kidCanSkip}
            onToggle={() => setKidCanSkip(!kidCanSkip)}
          />
          <SettingToggle
            label="📴 Count days the screen was off"
            description="Days KinRook was not running are recorded as missed (up to a week back) and break streaks. Kids don't see them on their list. Turn off to skip those days entirely."
            checked={countMissedDays}
            onToggle={() => setCountMissedDays(!countMissedDays)}
          />

          <SettingSubhead>Allowance</SettingSubhead>
          <SettingToggle
            label="💵 Show a money value next to points"
            description="Tracking only - no real payments are made"
            checked={allowanceEnabled}
            onToggle={() => handleAllowanceEnabledChange(!allowanceEnabled)}
          />

          {allowanceEnabled && (
            <>
              {/* Conversion rate */}
              <div className="flex items-center gap-4 rounded-2xl px-5 py-3 mt-2" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
                <p className="flex-1 text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Points per {currencySymbol}1</p>
                <button
                  onClick={() => handlePointsPerUnitChange(Math.max(1, pointsPerUnit - 1))}
                  className="rounded-xl text-2xl font-bold active:opacity-70"
                  style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
                >−</button>
                <span className="text-2xl font-bold tabular-nums w-12 text-center" style={{ color: 'var(--th-text-primary)' }}>{pointsPerUnit}</span>
                <button
                  onClick={() => handlePointsPerUnitChange(pointsPerUnit + 1)}
                  className="rounded-xl text-2xl font-bold active:opacity-70"
                  style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
                >+</button>
              </div>

              {/* Currency symbol */}
              <div className="flex items-center gap-4 rounded-2xl px-5 py-3 mt-2" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
                <p className="flex-1 text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Currency symbol</p>
                <input
                  type="text"
                  value={currencySymbol}
                  onChange={(e) => handleCurrencySymbolChange(e.target.value.slice(0, 3))}
                  className="rounded-xl px-4 py-2 text-xl text-center focus:outline-none"
                  style={{ width: 72, minHeight: 48, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
                />
              </div>

              {/* Per-child owed + payout */}
              <div className="space-y-2 mt-3">
                {children.map((child) => {
                  const earned = getLedger(child.id).earned;
                  const owedPoints = pointsOwed(earned, payouts, child.id);
                  const owedAmount = pointsToMoney(owedPoints, pointsPerUnit);
                  return (
                    <div key={child.id} className="flex items-center gap-3 rounded-2xl px-4 py-3" style={{ backgroundColor: `${child.color}12` }}>
                      <span className="text-2xl flex-shrink-0">{child.icon}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-base font-semibold truncate" style={{ color: textColorFor(child.color) }}>{child.name}</p>
                        <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                          {formatPoints(owedPoints)} owed · {formatMoney(owedAmount, currencySymbol)}
                        </p>
                      </div>
                      <button
                        onClick={() => handleMarkPaidOut(child.id, earned)}
                        disabled={owedPoints === 0 || payingOut.has(child.id)}
                        className="flex-shrink-0 rounded-xl px-4 font-semibold text-sm active:opacity-70 disabled:opacity-40"
                        style={{ minHeight: 48, backgroundColor: 'var(--th-accent)', color: '#fff' }}
                      >
                        Mark as paid
                      </button>
                    </div>
                  );
                })}
                {children.length === 0 && (
                  <p className="text-center py-3 text-base" style={{ color: 'var(--th-text-muted)' }}>No kids added yet</p>
                )}
              </div>
            </>
          )}
        </SettingsSection>

        {/* ── Game Time ───────────────────────────────────────────────── */}
        <SettingsSection title="Game Time" icon="🎮" open={isOpen('game-time')} onToggleOpen={() => toggleSection('game-time')}>
          <SettingToggle
            label="Game Time"
            description="Let kids spend points on game minutes, and keep a timer while they play. Off until you turn it on - it changes what the app is for."
            checked={gameTimeEnabled}
            onToggle={() => setGameTimeEnabled(!gameTimeEnabled)}
          />

          {gameTimeEnabled && (
            <>
              <SettingSubhead>Each child</SettingSubhead>
              {children.length === 0 && (
                <p className="text-base px-1" style={{ color: 'var(--th-text-muted)' }}>
                  Add a child first.
                </p>
              )}
              {children.map((child) => {
                const wallet = walletFor(child.id, gameEntries, gameSessions);
                const live = gameSessions.find((x) => x.id === wallet.reservedBySessionId);
                const played = gameTimeReport(child.id, gameEntries).today;
                return (
                  <SettingRow
                    key={child.id}
                    label={`${child.icon} ${child.name}`}
                    onClick={() => setGameTimeChild(child)}
                  >
                    <span className="text-base" style={{ color: live ? textColorFor(child.color) : 'var(--th-text-muted)' }}>
                      {live
                        ? (live.status === 'paused' ? 'Paused mid-session' : 'Playing now')
                        : `${wallet.available} min saved · ${played} min today`}
                    </span>
                  </SettingRow>
                );
              })}

              <SettingSubhead>How it adds up</SettingSubhead>
              <p className="text-base px-1" style={{ color: 'var(--th-text-secondary)' }}>
                Points buy minutes once. Playing those minutes never costs points again. Ending a
                session early keeps whatever is left.
              </p>
              <p className="text-base px-1" style={{ color: 'var(--th-text-muted)' }}>
                Make a game-time reward under Chores &amp; Rewards - choose "Game time" and set how
                many minutes it grants.
              </p>
            </>
          )}
        </SettingsSection>

        </>)}

        {tab === 'calendar' && (<>
        {/* ── Calendar ───────────────────────────────────────────────────── */}
        {(() => {
          const localEvents = calEvents.filter((e) => !e.sourceId);
          return (
            <SettingsSection title="Events" icon="📅" count={localEvents.length} open={isOpen('calendar-events')} onToggleOpen={() => toggleSection('calendar-events')}>
              <div className="space-y-2">
                {localEvents
                  .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
                  .map((ev) => {
                    const attendees = ev.memberIds
                      .map((id) => members.find((m) => m.id === id)?.icon ?? '?')
                      .join('');
                    const dateLabel = new Date(ev.start).toLocaleDateString([], { month: 'short', day: 'numeric' });
                    const timeLabel = ev.allDay
                      ? 'All day'
                      : new Date(ev.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                    return (
                      <ItemRow
                        key={ev.id}
                        icon="📅"
                        primary={ev.title}
                        secondary={`${dateLabel} · ${timeLabel} · ${attendees}`}
                        confirmDeleteId={confirmDeleteEventId}
                        itemId={ev.id}
                        onEdit={() => { setEditingEvent(ev); setView('editingEvent'); }}
                        onDeleteRequest={() => setConfirmDeleteEventId(ev.id)}
                        onDeleteConfirm={() => handleDeleteEvent(ev.id)}
                        onDeleteCancel={() => setConfirmDeleteEventId(null)}
                        deleteLabel={`Delete "${ev.title}"?`}
                      />
                    );
                  })}
                {localEvents.length === 0 && (
                  <p className="text-center py-3 text-lg" style={{ color: 'var(--th-text-muted)' }}>No local events yet</p>
                )}
              </div>
              <button
                onClick={() => { setEditingEvent('new'); setView('editingEvent'); }}
                className="w-full flex items-center justify-center gap-2 rounded-2xl border border-dashed text-lg font-medium active:opacity-70 mt-2"
                style={{ minHeight: 64, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
              >+ Add Event</button>
            </SettingsSection>
          );
        })()}


        <SettingsSection title="Calendars" icon="📡" count={sources.length} open={isOpen('calendar')} onToggleOpen={() => toggleSection('calendar')}>
          <div className="space-y-2">
            {sources.map((src) => {
              const owner = members.find((m) => m.id === src.ownerId);
              const syncing = syncingIds.has(src.id);
              const syncErr = syncErrors[src.id] ?? src.lastSyncError;
              const typeIcon = src.type === 'google' ? '🗓️' : src.type === 'ical' ? '📡' : src.type === 'outlook' ? '💼' : '🌐';
              // A source restored from a backup has had its credential redacted
              // on export, so say that plainly rather than showing "Never
              // synced" and letting the parent hit a confusing error later.
              const syncLabel = src.needsReconnect
                ? 'Reconnect required'
                : src.lastSyncedAt
                ? `Synced ${new Date(src.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                : 'Never synced';
              return (
                <div key={src.id} className="rounded-2xl overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                  <div className="flex items-center gap-3 px-4 py-3">
                    <span className="text-2xl w-10 text-center flex-shrink-0">{typeIcon}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-lg font-medium truncate" style={{ color: 'var(--th-text-primary)' }}>{src.label}</p>
                      <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>{owner?.icon} {owner?.name} · {syncLabel}</p>
                      {syncErr && <p className="text-red-400 text-xs mt-0.5 break-words">{syncErr}</p>}
                    </div>
                    <button
                      onClick={() => handleSyncSource(src)}
                      disabled={syncing || !!src.needsReconnect || (src.type !== 'google' && src.type !== 'ical')}
                      className="flex items-center justify-center rounded-xl text-xl active:opacity-70 flex-shrink-0 disabled:opacity-40"
                      style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
                      aria-label={`Sync ${src.label}`}
                    >{syncing ? '⏳' : '🔄'}</button>
                    <button
                      onClick={() => { setEditingSource(src); setView('editingCalendarSource'); }}
                      className="flex items-center justify-center rounded-xl text-xl active:opacity-70 flex-shrink-0"
                      style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }}
                      aria-label={`Edit ${src.label}`}
                    >✏️</button>
                    <button
                      onClick={() => setConfirmDeleteSourceId(src.id)}
                      className="flex items-center justify-center rounded-xl text-xl active:bg-red-900/50 flex-shrink-0"
                      style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-muted)' }}
                      aria-label={`Delete ${src.label}`}
                    >🗑️</button>
                  </div>
                  {confirmDeleteSourceId === src.id && (
                    <div className="flex items-center gap-3 px-4 py-3 bg-red-950/60 border-t border-red-900/40">
                      <p className="flex-1 text-red-300 text-base font-medium">Delete "{src.label}"? Can't undo.</p>
                      <button onClick={() => setConfirmDeleteSourceId(null)} className="rounded-xl text-white px-4 font-semibold active:opacity-70" style={{ minHeight: 56, minWidth: 80, backgroundColor: 'var(--th-bg-surface-raised)' }}>Cancel</button>
                      <button onClick={() => handleDeleteSource(src.id)} className="rounded-xl bg-red-600 text-white px-4 font-semibold active:bg-red-700" style={{ minHeight: 56, minWidth: 80 }}>Delete</button>
                    </div>
                  )}
                </div>
              );
            })}
            {sources.length === 0 && <p className="text-center py-3 text-lg" style={{ color: 'var(--th-text-muted)' }}>No calendars connected yet</p>}
          </div>
          <div className="flex gap-2 mt-2">
            <button
              onClick={() => { setEditingSource('new'); setView('editingCalendarSource'); }}
              className="flex-1 flex items-center justify-center gap-2 rounded-2xl border border-dashed text-lg font-medium active:opacity-70"
              style={{ minHeight: 64, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-muted)' }}
            >+ Add Calendar</button>
            {sources.length > 0 && (
              <button
                onClick={handleSyncAll}
                disabled={syncingAll}
                className="flex items-center justify-center gap-2 rounded-2xl text-lg font-medium active:opacity-70 disabled:opacity-50 px-4"
                style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
              >{syncingAll ? '⏳ Syncing…' : '🔄 Sync All'}</button>
            )}
          </div>

          {/* Calendar position */}
          <SettingSubhead first>Calendar position on home screen</SettingSubhead>
          <SegmentedControl
            options={CALENDAR_POSITION_OPTIONS}
            value={calendarPos}
            onChange={handleCalendarPosChange}
            ariaLabel="Calendar position on home screen"
          />
        </SettingsSection>

        </>)}

        {tab === 'device' && (<>
        <SettingsSection title="Appearance" icon="🎨" open={isOpen('appearance')} onToggleOpen={() => toggleSection('appearance')}>
          {/* Zoom */}
          <SettingSubhead first>Zoom level</SettingSubhead>
          <div className="mb-5">
            <SegmentedControl
              options={ZOOM_OPTIONS}
              value={zoom}
              onChange={handleZoomChange}
              size="lg"
              ariaLabel="Zoom level"
            />
          </div>

          {/* Theme */}
          <SettingSubhead first>Theme</SettingSubhead>
          <div className="grid grid-cols-2 gap-3">
            {THEMES.map((theme) => {
              const active = themeId === theme.id;
              return (
                <button
                  key={theme.id}
                  onClick={() => handleThemeChange(theme.id)}
                  className="flex flex-col items-start gap-2 rounded-2xl px-4 py-3 text-left transition-all active:opacity-70"
                  style={{
                    minHeight: 88,
                    backgroundColor: active ? `${theme.accent}22` : 'var(--th-bg-surface)',
                    boxShadow: active ? `0 0 0 2px ${theme.accent}` : `0 0 0 1px var(--th-border)`,
                  }}
                >
                  {/* Color swatches */}
                  <div className="flex gap-1.5 items-center">
                    <span className="rounded-full" style={{ width: 14, height: 14, backgroundColor: theme.bgPage, border: '1px solid rgba(255,255,255,0.15)' }} />
                    <span className="rounded-full" style={{ width: 14, height: 14, backgroundColor: theme.accent }} />
                    <span className="rounded-full" style={{ width: 14, height: 14, backgroundColor: theme.textPrimary }} />
                  </div>
                  <p className="text-base font-bold" style={{ color: active ? theme.accent : 'var(--th-text-primary)' }}>
                    {theme.name}
                  </p>
                  <p className="text-xs leading-tight" style={{ color: 'var(--th-text-muted)' }}>{theme.description}</p>
                </button>
              );
            })}
          </div>
        </SettingsSection>

        {/* ── Behavior ───────────────────────────────────────────────────── */}
        <SettingsSection title="Behavior" icon="⚙️" open={isOpen('behavior')} onToggleOpen={() => toggleSection('behavior')}>
          <SettingSubhead first>Return to the family screen after</SettingSubhead>
          <SegmentedControl
            options={IDLE_TIMEOUT_OPTIONS}
            value={idleMinutes}
            onChange={handleIdleMinutesChange}
            ariaLabel="Return to the family screen after"
          />
          <p className="text-sm px-1 pt-1" style={{ color: 'var(--th-text-muted)' }}>
            Signs the child out and re-locks these settings. A warning appears first.
          </p>

          <SettingSubhead>Event reminders</SettingSubhead>
          <SettingToggle
            label="🔔 Chime & toast reminders"
            description="Alert on the dashboard 15 min before a timed event"
            checked={notifsEnabled}
            onToggle={() => handleNotifsChange(!notifsEnabled)}
          />

          {/* Hidden surprises - on by default */}
          <SettingSubhead>Hidden surprises</SettingSubhead>
          <SettingToggle
            label="✨ Secret animations"
            description="Rare surprises kids can discover while doing chores. No points involved."
            checked={eggsEnabled}
            onToggle={() => handleEggsChange(!eggsEnabled)}
          />

          {/* Sibling leaderboard - off by default */}
          <SettingSubhead>Sibling leaderboard</SettingSubhead>
          <SettingToggle
            label="🏁 Weekly points ranking"
            description="Shows who's earned the most this week. Resets every Sunday. Off by default."
            checked={leaderboardEnabled}
            onToggle={() => handleLeaderboardChange(!leaderboardEnabled)}
          />
        </SettingsSection>

        {/* ── Security & Privacy ─────────────────────────────────────────── */}
        <SettingsSection title="Security & Privacy" icon="🔐" open={isOpen('security')} onToggleOpen={() => toggleSection('security')}>
          <SettingRow label="Change Family PIN" onClick={() => setView('changingPin')} />
        </SettingsSection>

        {/* ── Data & Advanced ────────────────────────────────────────────── */}
        <SettingsSection title="Data & Advanced" icon="💾" open={isOpen('data')} onToggleOpen={() => toggleSection('data')}>
          <SettingSubhead first>Backup &amp; transfer</SettingSubhead>
          <p className="text-sm px-1 pb-1" style={{ color: 'var(--th-text-secondary)' }}>
            Export your family data as a JSON file to back it up or move it to another device.
            Calendar credential tokens are not included in the export.
          </p>
          <p className="text-sm px-1 pb-1" style={{ color: 'var(--th-text-secondary)' }}>
            {formatBackupAge(lastBackupAt)}
            {storagePersisted === true && " · This browser has agreed to keep KinRook's data."}
            {storagePersisted === false && " · This browser may clear KinRook's data if space runs low, so keep a recent backup."}
          </p>

          {/* Export */}
          <SettingRow label="📤 Export family data" onClick={handleExport} />
          <SettingToggle
            label="📷 Include photo proof in the export"
            description="Turn off for a much smaller file. Chores restored from it show no photo."
            checked={exportPhotos}
            onToggle={() => setExportPhotos(!exportPhotos)}
          />

          {/* Import */}
          {importSuccess && <Banner text={importSuccess} green />}
          {importError   && <Banner text={`Import failed: ${importError}`} />}

          {!confirmImport ? (
            <SettingRow label="📥 Import from backup" as="label">
              <input type="file" accept=".json" className="hidden" onChange={handleImportFile} />
            </SettingRow>
          ) : (
            <div className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'rgba(120,53,15,0.4)', border: '1px solid #b45309' }}>
              <p className="text-amber-300 text-base font-medium">
                Import will replace ALL current family data and family settings. This cannot be undone.
              </p>
              {importWarnings.map((w) => (
                <p key={w} className="text-amber-200 text-sm" role="note">{w}</p>
              ))}
              {members.length > 0 && (
                <label className="flex items-center gap-3 text-base" style={{ minHeight: 48, color: 'var(--th-text-primary)' }}>
                  <input
                    type="checkbox"
                    checked={safetyCopy}
                    onChange={(e) => setSafetyCopy(e.target.checked)}
                    disabled={importing}
                    className="h-6 w-6 flex-shrink-0"
                  />
                  <span>
                    Save a copy first
                    <span className="block text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                      {window.kinrookBackup
                        ? 'Keeps the current family with your backups, in case this is the wrong file.'
                        : 'Downloads the current family as a backup file, in case this is the wrong file.'}
                    </span>
                  </span>
                </label>
              )}
              <div className="flex gap-3">
                <button onClick={() => setConfirmImport(null)} disabled={importing} className="flex-1 rounded-2xl font-semibold active:opacity-70 disabled:opacity-40" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}>Cancel</button>
                <button onClick={handleImportConfirm} disabled={importing} className="flex-1 rounded-2xl bg-amber-700 text-white font-semibold active:opacity-80 disabled:opacity-40" style={{ minHeight: 64 }}>{importing ? 'Importing…' : 'Import'}</button>
              </div>
            </div>
          )}

          <SettingSubhead>Photo proof</SettingSubhead>
          <PhotoStorageSettings key={importCount} />

          <SettingSubhead>Sample family</SettingSubhead>
          {resetBanner && <Banner text="Sample family loaded." green />}
          {!confirmReset ? (
            <SettingRow label="Replace family with sample data" tone="muted" onClick={() => setConfirmReset(true)} />
          ) : (
            <div className="flex flex-col gap-3 rounded-2xl bg-red-950/60 border border-red-800 p-4">
              <p className="text-red-300 text-base font-medium">This replaces all family members, chores, and events with the sample Ravenwood family. Your PIN and settings are kept.</p>
              <div className="flex gap-3">
                <button onClick={() => setConfirmReset(false)} className="flex-1 rounded-2xl text-white font-semibold active:opacity-70" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)' }}>Cancel</button>
                <button onClick={handleReset} className="flex-1 rounded-2xl bg-red-600 text-white font-semibold active:bg-red-700" style={{ minHeight: 64 }}>Load sample family</button>
              </div>
            </div>
          )}

          <SettingSubhead>Erase this device</SettingSubhead>
          {eraseStage === 'idle' ? (
            <SettingRow label="🗑️ Erase all data on this device" tone="muted" onClick={() => setEraseStage('pin')} />
          ) : (
            <div className="flex flex-col gap-3 rounded-2xl bg-red-950/60 border border-red-800 p-4" role="group" aria-label="Erase all data on this device">
              <p className="text-red-300 text-base font-medium">
                This permanently deletes everything KinRook keeps on this device: every family member, chore, reward,
                point, routine, event, calendar connection and setting, and the family PIN. KinRook then starts over
                with setup. No sample family is added.
              </p>
              <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                Backup files you have already saved are not touched. To keep a copy, export one first.
              </p>
              <label className="flex flex-col gap-2 text-base" style={{ color: 'var(--th-text-primary)' }}>
                Type {ERASE_CONFIRM_WORD} to confirm
                <input
                  type="text"
                  value={eraseTyped}
                  onChange={(e) => setEraseTyped(e.target.value)}
                  disabled={eraseStage === 'erasing'}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="rounded-2xl px-4 py-3 text-lg focus:outline-none"
                  style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)', border: '2px solid #991b1b' }}
                />
              </label>
              {eraseBlocked && eraseStage === 'erasing' && (
                <p className="text-amber-300 text-sm" role="status">
                  Waiting for another KinRook window or tab to close. Close it to finish erasing. The erase has already started, so it can't be cancelled now.
                </p>
              )}
              {eraseError && <p className="text-red-300 text-sm" role="alert">Could not erase: {eraseError}</p>}
              <div className="flex gap-3">
                <button onClick={cancelErase} disabled={eraseStage === 'erasing'} className="flex-1 rounded-2xl text-white font-semibold active:opacity-70 disabled:opacity-40" style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)' }}>Cancel</button>
                <button
                  onClick={handleErase}
                  disabled={!isEraseConfirmed(eraseTyped) || eraseStage === 'erasing'}
                  className="flex-1 rounded-2xl bg-red-600 text-white font-semibold active:bg-red-700 disabled:opacity-40"
                  style={{ minHeight: 64 }}
                >
                  {eraseStage === 'erasing' ? 'Erasing…' : 'Erase everything'}
                </button>
              </div>
            </div>
          )}
        </SettingsSection>
        </>)}

        </div>

        <p className="text-sm text-center py-2 select-text" style={{ color: 'var(--th-text-muted)' }} data-testid="app-version">
          {versionLabel()}
        </p>

      </div>
    </div>
  );
}

// ─── Shared sub-components ────────────────────────────────────────────────────

function Banner({ text, green }: { text: string; green?: boolean }) {
  return (
    <div
      role={green ? 'status' : 'alert'}
      className="mx-0 mb-2 rounded-2xl px-5 py-3 text-lg font-medium text-center"
      style={
        green
          ? { backgroundColor: 'rgba(22,101,52,0.5)', border: '1px solid #16a34a', color: '#86efac' }
          : { backgroundColor: 'rgba(153,27,27,0.5)', border: '1px solid #dc2626', color: '#fca5a5' }
      }
    >
      {text}
    </div>
  );
}

function ApprovalRow({
  icon, color, primary, secondary, note, photoOf, showParentNote,
  basePoints, requirePoints,
  onApprove, onReject, onSendBack, approveLabel, rejectLabel,
}: {
  icon: string; color: string; primary: string; secondary: string;
  note?: string;
  /** The chore instance whose photo proof to show, if it has one. */
  photoOf?: ChoreInstance;
  showParentNote?: boolean;
  /** Show a stepper starting here, letting the grown-up change the award. */
  basePoints?: number;
  /** Refuse to approve at 0 - for a free-form extra nobody has valued yet,
   *  where approving at 0 would quietly award nothing and file it as done. */
  requirePoints?: boolean;
  onApprove: (opts: { note?: string; points?: number }) => void;
  onReject: (note?: string) => void;
  /** Return the work to the child to do again, with the note if one was written. */
  onSendBack?: (note?: string) => void;
  approveLabel: string; rejectLabel: string;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [parentNote, setParentNote] = useState('');
  const [points, setPoints] = useState(basePoints ?? 0);
  const adjustable = basePoints !== undefined;
  const blocked    = requirePoints === true && points <= 0;

  return (
    <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: `${color}12` }}>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="text-3xl">{icon}</span>
        <div className="flex-1 min-w-0">
          <p className="text-lg font-semibold truncate" style={{ color: 'var(--th-text-primary)' }}>{primary}</p>
          <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>{secondary}</p>
          {note && (
            <p className="text-sm italic mt-0.5" style={{ color: 'var(--th-text-muted)' }}>
              📝 "{note}"
            </p>
          )}
          {photoOf && (
            <ProofPhoto
              instance={photoOf}
              alt="Photo proof"
              className="rounded-2xl mt-2 object-cover"
              size={96}
              title="Photo submitted by child"
            />
          )}
        </div>
      </div>
      {/* Optional parent-note input */}
      {showParentNote && (
        <div className="px-4 pb-2">
          <button
            onClick={() => setNoteOpen((p) => !p)}
            className="text-sm font-medium active:opacity-70"
            style={{ color: 'var(--th-text-muted)' }}
          >
            {noteOpen ? '▲ Hide note' : '💬 Add note'}
          </button>
          {noteOpen && (
            <textarea
              className="mt-2 w-full rounded-2xl px-4 py-3 text-base resize-none focus:outline-none"
              style={{
                backgroundColor: 'var(--th-bg-surface-raised)',
                color: 'var(--th-text-primary)',
                border: '1px solid var(--th-border)',
                minHeight: 80,
              }}
              rows={3}
              placeholder="Leave feedback for the child… (optional)"
              value={parentNote}
              onChange={(e) => setParentNote(e.target.value)}
            />
          )}
        </div>
      )}
      {adjustable && (
        <div className="flex items-center gap-3 px-4 pb-2">
          <span className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>Award</span>
          <button
            onClick={() => setPoints((p) => Math.max(0, p - 1))}
            className="rounded-xl text-xl font-bold active:opacity-70"
            style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
            aria-label="One point less"
          >−</button>
          <span className="text-xl font-bold tabular-nums" style={{ color: 'var(--th-text-primary)', minWidth: 48, textAlign: 'center' }}>
            {points}
          </span>
          <button
            onClick={() => setPoints((p) => Math.min(999, p + 1))}
            className="rounded-xl text-xl font-bold active:opacity-70"
            style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
            aria-label="One point more"
          >+</button>
          <span className="text-sm" style={{ color: 'var(--th-text-muted)' }}>pts</span>
          {points !== basePoints && (
            <button
              onClick={() => setPoints(basePoints)}
              className="ml-auto text-sm font-medium active:opacity-70"
              style={{ color: 'var(--th-text-muted)' }}
            >
              ↺ {basePoints}
            </button>
          )}
        </div>
      )}
      <div className="flex gap-2 px-4 pb-3">
        <button
          onClick={() => onReject(noteOpen ? parentNote : undefined)}
          className="flex-1 rounded-xl font-semibold text-base active:opacity-70"
          style={{ minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
        >
          {rejectLabel}
        </button>
        {onSendBack && (
          <button
            onClick={() => onSendBack(noteOpen ? parentNote : undefined)}
            className="flex-1 rounded-xl font-semibold text-base active:opacity-70"
            style={{ minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
          >
            ↩ Send back
          </button>
        )}
        <button
          onClick={() => onApprove({
            note:   noteOpen ? parentNote : undefined,
            points: adjustable ? points : undefined,
          })}
          disabled={blocked}
          className="flex-1 rounded-xl font-semibold text-base text-white active:opacity-80 disabled:opacity-40"
          style={{ minHeight: 56, backgroundColor: color }}
          title={blocked ? 'Set how many points this is worth first' : undefined}
        >
          {approveLabel}
        </button>
      </div>
    </div>
  );
}

/** How a row's remove button reads. Deleting is the default; chores retire. */
interface RemoveStyle { icon: string; verb: string; permanent: boolean }
const DELETE: RemoveStyle = { icon: '🗑️', verb: 'Delete', permanent: true };
const RETIRE: RemoveStyle = { icon: '📦', verb: 'Retire', permanent: false };

function ItemRow({ icon, primary, secondary, itemId, confirmDeleteId, onEdit, onDeleteRequest, onDeleteConfirm, onDeleteCancel, deleteLabel, remove = DELETE, onRestore }: {
  icon: string; primary: string; secondary: string; itemId: string;
  confirmDeleteId: string | null; onEdit: () => void;
  onDeleteRequest: () => void; onDeleteConfirm: () => void; onDeleteCancel: () => void;
  deleteLabel: string;
  remove?: RemoveStyle;
  /** Shown instead of the remove button, for an item that can come back. */
  onRestore?: () => void;
}) {
  const pending = confirmDeleteId === itemId;
  return (
    <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="text-2xl w-10 text-center flex-shrink-0">{icon}</span>
        <div className="flex-1 min-w-0">
          <p className="text-lg font-medium truncate" style={{ color: 'var(--th-text-primary)' }}>{primary}</p>
          <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>{secondary}</p>
        </div>
        <button onClick={onEdit} className="flex items-center justify-center rounded-xl text-xl active:opacity-70 flex-shrink-0" style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }} aria-label={`Edit ${primary}`}>✏️</button>
        {onRestore ? (
          <button onClick={onRestore} className="flex items-center justify-center rounded-xl text-base font-semibold px-3 active:opacity-70 flex-shrink-0" style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-secondary)' }} aria-label={`Restore ${primary}`}>↩ Restore</button>
        ) : (
          <button onClick={onDeleteRequest} className="flex items-center justify-center rounded-xl text-xl active:bg-red-900/50 flex-shrink-0" style={{ minWidth: 56, minHeight: 56, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-muted)' }} aria-label={`${remove.verb} ${primary}`}>{remove.icon}</button>
        )}
      </div>
      {pending && (
        <div className="flex items-center gap-3 px-4 py-3 bg-red-950/60 border-t border-red-900/40">
          <p className="flex-1 text-red-300 text-base font-medium">{deleteLabel}{remove.permanent ? " Can't undo." : ''}</p>
          <button onClick={onDeleteCancel} className="rounded-xl text-white px-4 font-semibold active:opacity-70" style={{ minHeight: 56, minWidth: 80, backgroundColor: 'var(--th-bg-surface-raised)' }}>Cancel</button>
          <button onClick={onDeleteConfirm} className="rounded-xl bg-red-600 text-white px-4 font-semibold active:bg-red-700" style={{ minHeight: 56, minWidth: 80 }}>{remove.verb}</button>
        </div>
      )}
    </div>
  );
}

function MemberList({ members, activeChildId, confirmDeleteId, onEdit, onDeleteRequest, onDeleteConfirm, onDeleteCancel, onViewAs }: {
  members: FamilyMember[]; activeChildId: string | null; confirmDeleteId: string | null;
  onEdit: (m: FamilyMember) => void; onDeleteRequest: (id: string) => void;
  onDeleteConfirm: (id: string) => void; onDeleteCancel: () => void;
  /** When provided, shows a "View as" button that previews the child's UI. */
  onViewAs?: (id: string) => void;
}) {
  if (members.length === 0) return <p className="text-center py-3 text-lg" style={{ color: 'var(--th-text-muted)' }}>None yet</p>;
  return (
    <>
      {members.map((m) => {
        const pending = confirmDeleteId === m.id;
        return (
          <div key={m.id} className="rounded-2xl overflow-hidden" style={{ backgroundColor: `${m.color}12` }}>
            <div className="flex flex-wrap items-center gap-4 px-4 py-3">
              <div className="flex items-center justify-center rounded-xl text-3xl flex-shrink-0" style={{ width: 56, height: 56, backgroundColor: `${m.color}25` }}>{m.icon}</div>
              <div className="flex-1 min-w-32">
                <p className="text-xl font-bold truncate" style={{ color: textColorFor(m.color) }}>
                  {m.name}{activeChildId === m.id && <span className="ml-2 text-sm font-normal" style={{ color: 'var(--th-text-secondary)' }}>(active)</span>}
                </p>
                <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
                  {m.role === 'parent' ? caregiverLabelOf(m) : 'Child'}
                  {m.ageGroup && m.ageGroup !== 'big' && (
                    <span className="ml-2">{m.ageGroup === 'little' ? '🐣 Little' : '🌱 Kid'}</span>
                  )}
                </p>
              </div>
              {/* One group, so on a phone the buttons drop below the name together
                  instead of squeezing it out. */}
              <div className="flex gap-4 ml-auto">
                {onViewAs && (
                  <button
                    onClick={() => onViewAs(m.id)}
                    className="flex items-center justify-center rounded-xl text-xl active:opacity-70 flex-shrink-0"
                    style={{ minWidth: 64, minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
                    aria-label={`View app as ${m.name}`}
                    title={`Preview as ${m.name}`}
                  >👁</button>
                )}
                <button onClick={() => onEdit(m)} className="flex items-center justify-center rounded-xl text-xl active:opacity-70 flex-shrink-0" style={{ minWidth: 64, minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }} aria-label={`Edit ${m.name}`}>✏️</button>
                <button onClick={() => onDeleteRequest(m.id)} className="flex items-center justify-center rounded-xl text-xl active:bg-red-900/50 flex-shrink-0" style={{ minWidth: 64, minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-muted)' }} aria-label={`Remove ${m.name}`}>🗑️</button>
              </div>
            </div>
            {pending && (
              <div className="flex items-center gap-3 px-4 py-3 bg-red-950/60 border-t border-red-900/40">
                <p className="flex-1 text-red-300 text-base font-medium">Remove {m.name}? Can't undo.</p>
                <button onClick={onDeleteCancel} className="rounded-xl text-white px-4 font-semibold active:opacity-70" style={{ minHeight: 56, minWidth: 80, backgroundColor: 'var(--th-bg-surface-raised)' }}>Cancel</button>
                <button onClick={() => onDeleteConfirm(m.id)} className="rounded-xl bg-red-600 text-white px-4 font-semibold active:bg-red-700" style={{ minHeight: 56, minWidth: 80 }}>Remove</button>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

// ─── Who's here? ──────────────────────────────────────────────────────────────

/**
 * Lets a family with several grown-ups say which one is at the screen, so an
 * approval reads "approved by Dad" rather than always naming whoever was added
 * first (audit H11). One shared PIN cannot tell them apart, so this asks.
 * Optional: skipping it just means nobody is named.
 */
function WhoIsHere({ parents, chosenId, onChoose }: {
  parents: FamilyMember[];
  chosenId: string | undefined;
  onChoose: (id: string | null) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby="who-is-here-label"
      className="flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3"
      style={{ backgroundColor: 'var(--th-bg-surface)' }}
    >
      <p id="who-is-here-label" className="text-base font-semibold mr-1" style={{ color: 'var(--th-text-primary)' }}>
        Who's here?
      </p>
      {parents.map((p) => {
        const selected = p.id === chosenId;
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChoose(selected ? null : p.id)}
            className="flex items-center gap-2 rounded-xl px-3 text-base font-medium active:opacity-80"
            style={{
              minHeight: 44,
              backgroundColor: selected ? `${p.color}33` : 'var(--th-bg-surface-raised)',
              color: selected ? p.color : 'var(--th-text-secondary)',
              boxShadow: selected ? `0 0 0 2px ${p.color}` : undefined,
            }}
          >
            <span aria-hidden="true">{p.icon}</span>
            {p.name}
          </button>
        );
      })}
      <p className="basis-full text-sm" style={{ color: 'var(--th-text-muted)' }}>
        {chosenId
          ? 'Approvals and changes you make now are marked with your name.'
          : 'Pick yourself so approvals show who said yes. Asked again after the lock.'}
      </p>
    </div>
  );
}
