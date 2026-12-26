import { create } from 'zustand';
import { dbGetAll, dbPut, dbDelete, configGet, configSet, configDelete } from '../db/indexedDB';
import type { FamilyMember, FamilyState, ChildSession } from '../types';

// ─── PIN helpers (Web Crypto) ──────────────────────────────────────────────────

const PIN_CONFIG_KEY = 'parentPinHash';
const CHILD_SESSION_KEY = 'kinrook:childSession';

export async function hashPin(pin: string): Promise<string> {
  // crypto.subtle only exists in secure contexts (HTTPS or localhost) -
  // without this check a plain-HTTP LAN deployment silently bricks the PIN pad
  if (!globalThis.crypto?.subtle) {
    throw new Error('The PIN needs a secure connection (HTTPS or localhost) to work.');
  }
  const encoder = new TextEncoder();
  const data = encoder.encode(pin);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await configGet(PIN_CONFIG_KEY);
  if (!stored) return false;
  const candidate = await hashPin(pin);
  return candidate === stored;
}

export async function savePin(pin: string): Promise<void> {
  const hash = await hashPin(pin);
  await configSet(PIN_CONFIG_KEY, hash);
}

export async function clearPin(): Promise<void> {
  await configDelete(PIN_CONFIG_KEY);
}

export async function hasPinSet(): Promise<boolean> {
  const val = await configGet(PIN_CONFIG_KEY);
  return !!val;
}

// ─── Child session helpers (localStorage) ─────────────────────────────────────

export function getChildSession(): ChildSession | null {
  try {
    const raw = localStorage.getItem(CHILD_SESSION_KEY);
    return raw ? (JSON.parse(raw) as ChildSession) : null;
  } catch {
    return null;
  }
}

export function setChildSession(memberId: string): void {
  const now = new Date().toISOString();
  const session: ChildSession = { memberId, startedAt: now, lastActiveAt: now };
  localStorage.setItem(CHILD_SESSION_KEY, JSON.stringify(session));
}

export function clearChildSession(): void {
  localStorage.removeItem(CHILD_SESSION_KEY);
}

/** Minimum gap between lastActiveAt writes. */
const TOUCH_THROTTLE_MS = 30_000;
let lastTouchAt = 0;

/**
 * Record that the child is still using the kiosk.
 *
 * Called from the idle timer's activity handler, which fires on every tap,
 * keypress and scroll - so it is throttled hard. Without that, a child
 * scrolling a chore list would serialise and write JSON to localStorage on
 * every wheel event, on the main thread, during a scroll.
 *
 * The throttle costs nothing in accuracy: its 30s granularity is far below
 * the smallest selectable timeout (1 minute).
 */
export function touchChildSession(now: number = Date.now()): void {
  if (now - lastTouchAt < TOUCH_THROTTLE_MS) return;
  lastTouchAt = now;
  const session = getChildSession();
  if (!session) return;
  localStorage.setItem(
    CHILD_SESSION_KEY,
    JSON.stringify({ ...session, lastActiveAt: new Date(now).toISOString() })
  );
}

/** Test seam - reset the touch throttle between cases. */
export function __resetTouchThrottle(): void {
  lastTouchAt = 0;
}

/**
 * Has this session been idle past the configured timeout?
 *
 * This is the half of the timeout no in-memory timer can cover: the tablet
 * was switched off, the tab was closed, or the page was reloaded. Checked once
 * at boot, before deciding which screen to show.
 *
 * Falls back to `startedAt` when `lastActiveAt` is missing - see ChildSession.
 */
export function isChildSessionExpired(
  session: ChildSession | null,
  timeoutMinutes: number,
  now: number = Date.now()
): boolean {
  if (!session) return false;
  if (timeoutMinutes <= 0) return false;   // "Never"
  const stamp = Date.parse(session.lastActiveAt ?? session.startedAt);
  // An unparseable timestamp is corrupt data, not a fresh session. Expiring is
  // the safe reading: the worst case is one extra tap on a child's card.
  if (Number.isNaN(stamp)) return true;
  return now - stamp >= timeoutMinutes * 60_000;
}

// ─── Store ────────────────────────────────────────────────────────────────────

interface FamilyActions {
  /** Load all members from IndexedDB into the store */
  loadMembers: () => Promise<void>;
  addMember: (member: FamilyMember) => Promise<void>;
  updateMember: (member: FamilyMember) => Promise<void>;
  removeMember: (id: string) => Promise<void>;
  /** Set the currently active child (also persists to localStorage) */
  setActiveChild: (memberId: string | null) => void;
  /** Unlock parent mode after PIN verification */
  unlockParent: () => void;
  lockParent: () => void;
  /**
   * Which grown-up is at the settings screen, when the family has more than
   * one (audit H11). Held only while settings are unlocked: locking clears it,
   * so the next person to type the PIN is asked again.
   */
  setActingParent: (memberId: string | null) => void;
}

// Not Zustand-persisted - see the comment above useChoreStore in choreStore.ts
// for the general rationale. `members` comes exclusively from the
// `familyMembers` IndexedDB table via loadMembers(). `activeChildId` has its
// own dedicated, already-correct persistence: it's read synchronously from
// localStorage at store creation (below) and written straight through on every
// setActiveChild() call via setChildSession()/clearChildSession() - that was
// always the authoritative copy. The old persist() wrapper additionally cached
// activeChildId a SECOND time inside its IndexedDB snapshot; persist's async
// rehydration could then race the synchronous localStorage read below and
// clobber it with a stale child ID after boot. Dropping persist() removes that
// second, redundant, race-prone copy - localStorage remains the single source
// of truth for "who's the active child" exactly as it always should have been.
export const useFamilyStore = create<FamilyState & FamilyActions>()(
  (set, get) => ({
      // State
      members: [],
      activeChildId: getChildSession()?.memberId ?? null,
      isParentUnlocked: false,
      actingParentId: null,

      // Actions
      loadMembers: async () => {
        const members = await dbGetAll('familyMembers');
        set({ members });
      },

      addMember: async (member) => {
        await dbPut('familyMembers', member);
        set((s) => ({ members: [...s.members, member] }));
      },

      updateMember: async (member) => {
        await dbPut('familyMembers', member);
        set((s) => ({
          members: s.members.map((m) => (m.id === member.id ? member : m)),
        }));
      },

      removeMember: async (id) => {
        await dbDelete('familyMembers', id);
        set((s) => {
          // If the deleted member is the active child, clear the session so
          // the app doesn't boot with a dangling activeChildId reference.
          const wasActive = s.activeChildId === id;
          if (wasActive) clearChildSession();
          return {
            members: s.members.filter((m) => m.id !== id),
            ...(wasActive ? { activeChildId: null } : {}),
          };
        });
      },

      setActiveChild: (memberId) => {
        if (memberId) {
          setChildSession(memberId);
        } else {
          clearChildSession();
        }
        set({ activeChildId: memberId });
      },

      unlockParent: () => set({ isParentUnlocked: true }),
      lockParent: () => {
        // Re-check active child from localStorage so the kiosk
        // returns to the correct child view after parent locks
        const session = getChildSession();
        set({ isParentUnlocked: false, actingParentId: null, activeChildId: session?.memberId ?? get().activeChildId });
      },

      setActingParent: (memberId) => set({ actingParentId: memberId }),
    })
);
