/**
 * Which Family Settings sections the user has collapsed, per device.
 *
 * Deliberately localStorage rather than the IndexedDB appConfig store every
 * other setting uses, for three reasons:
 *
 * 1. `configGet` is async. A section list hydrated in a useEffect renders every
 *    card open on the first frame and then snaps half of them shut - a visible
 *    flash on every visit to Settings. Reading synchronously in a useState
 *    initialiser renders correctly on frame one. This is the same argument
 *    familyStore already makes for `activeChildId`.
 * 2. It is device UI chrome, not family data. Restoring a backup on a new
 *    tablet should not import which cards somebody else had collapsed.
 * 3. Following from (2): it must stay OUT of the backup round-trip, so keeping
 *    it away from appConfig is what stops it drifting in there later.
 *
 * Only deviations from the default are stored, so the defaults in AdminScreen
 * can change later without stale entries fighting them.
 */
export const SECTION_STATE_KEY = 'kinrook:adminSections';

export type SectionState = Record<string, boolean>;

/** Map of sectionId -> isOpen, holding only sections that differ from default. */
export function loadSectionState(): SectionState {
  try {
    const raw = localStorage.getItem(SECTION_STATE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    // Drop anything non-boolean rather than trusting the whole blob - a
    // hand-edited or half-written value must not crash the settings screen.
    const out: SectionState = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSectionState(state: SectionState): void {
  try {
    localStorage.setItem(SECTION_STATE_KEY, JSON.stringify(state));
  } catch {
    // Private-mode or quota failure - collapsing still works for this visit.
  }
}

/** Resolve whether a section is open, given the stored deviations. */
export function isSectionOpen(state: SectionState, id: string, defaultOpen: boolean): boolean {
  return state[id] ?? defaultOpen;
}

// ─── Parent areas (Checkpoint 2) ──────────────────────────────────────────────

/**
 * The four parent areas Family Settings is split into. The last one chosen is
 * remembered per device, for the same reasons as the collapsed sections
 * above: read synchronously on the first frame, device chrome, never in a
 * backup.
 */
export const ADMIN_TABS = ['family', 'routines', 'calendar', 'device'] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];
export const ADMIN_TAB_KEY = 'kinrook:adminTab';
export const DEFAULT_ADMIN_TAB: AdminTab = 'family';

export function loadAdminTab(): AdminTab {
  try {
    const raw = localStorage.getItem(ADMIN_TAB_KEY);
    return (ADMIN_TABS as readonly string[]).includes(raw ?? '') ? raw as AdminTab : DEFAULT_ADMIN_TAB;
  } catch {
    return DEFAULT_ADMIN_TAB;
  }
}

export function saveAdminTab(tab: AdminTab): void {
  try { localStorage.setItem(ADMIN_TAB_KEY, tab); } catch { /* still switches for this visit */ }
}

export const ADMIN_TAB_LABELS: Record<AdminTab, { icon: string; label: string }> = {
  family:   { icon: '👨‍👩‍👧‍👦', label: 'Family' },
  routines: { icon: '✅', label: 'Routines' },
  calendar: { icon: '📅', label: 'Calendar' },
  device:   { icon: '💾', label: 'Device & Data' },
};

export const adminTabId = (tab: AdminTab) => `admin-tab-${tab}`;
export const adminPanelId = (tab: AdminTab) => `admin-panel-${tab}`;
