/**
 * allowance - optional points-to-money display, tracking only.
 *
 * This never moves real money and has no bank or card integration - it is a
 * currency-equivalent LABEL parents can turn on next to the existing point
 * balance, plus a lightweight "I paid this out" log so the displayed owed
 * amount can reset after a real-world payment without touching the points
 * ledger itself (LedgerSummary / getLedger stay the single source of truth
 * for spendable points; this is a presentation layer on top of "earned",
 * never a competing ledger).
 *
 * Persisted in IndexedDB appConfig, following the same pattern as
 * notificationPrefs.ts. Payout records are stored as a single JSON array
 * under one appConfig key rather than a new IndexedDB table, since the
 * volume (at most a handful of records per family per month) is well within
 * what a key-value entry handles and this avoids a DB version bump.
 */
import { configGet, configSet, configUpdate } from '../db/indexedDB';

export const ALLOWANCE_ENABLED_KEY        = 'allowanceEnabled';
export const ALLOWANCE_POINTS_PER_UNIT_KEY = 'allowancePointsPerUnit';
export const ALLOWANCE_CURRENCY_SYMBOL_KEY = 'allowanceCurrencySymbol';
export const ALLOWANCE_PAYOUTS_KEY        = 'allowancePayouts';

export const DEFAULT_ALLOWANCE_ENABLED    = false;
/** How many points equal one currency unit, e.g. 10 points = $1.00. */
export const DEFAULT_POINTS_PER_UNIT      = 10;
export const DEFAULT_CURRENCY_SYMBOL      = '$';

export interface AllowancePayout {
  id: string;
  memberId: string;
  /** Points settled by this payout. */
  points: number;
  /** Currency amount at the time of payout (points / pointsPerUnit, snapshotted). */
  amount: number;
  paidAt: string; // ISO 8601
}

// ─── Settings ─────────────────────────────────────────────────────────────────

export async function loadAllowanceEnabled(): Promise<boolean> {
  const saved = await configGet(ALLOWANCE_ENABLED_KEY);
  if (saved === null || saved === undefined) return DEFAULT_ALLOWANCE_ENABLED;
  return saved === 'true';
}

export async function saveAllowanceEnabled(enabled: boolean): Promise<void> {
  await configSet(ALLOWANCE_ENABLED_KEY, enabled ? 'true' : 'false');
}

export async function loadPointsPerUnit(): Promise<number> {
  const saved = await configGet(ALLOWANCE_POINTS_PER_UNIT_KEY);
  const n = saved ? Number(saved) : NaN;
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_POINTS_PER_UNIT;
}

export async function savePointsPerUnit(pointsPerUnit: number): Promise<void> {
  await configSet(ALLOWANCE_POINTS_PER_UNIT_KEY, String(Math.max(1, Math.round(pointsPerUnit))));
}

export async function loadCurrencySymbol(): Promise<string> {
  const saved = await configGet(ALLOWANCE_CURRENCY_SYMBOL_KEY);
  return saved && saved.trim() ? saved : DEFAULT_CURRENCY_SYMBOL;
}

export async function saveCurrencySymbol(symbol: string): Promise<void> {
  await configSet(ALLOWANCE_CURRENCY_SYMBOL_KEY, symbol.trim() || DEFAULT_CURRENCY_SYMBOL);
}

// ─── Conversion / formatting (pure) ────────────────────────────────────────────

export function pointsToMoney(points: number, pointsPerUnit: number): number {
  return points / pointsPerUnit;
}

export function formatMoney(amount: number, symbol: string): string {
  return `${symbol}${amount.toFixed(2)}`;
}

/**
 * Points still owed for allowance: total earned minus points already settled
 * by a payout. Deliberately independent of the rewards-spendable balance
 * (LedgerSummary.available) - redeeming an in-app reward and cashing out
 * allowance are two different things a family may do with the same earned
 * points, and marking a payout must not silently deduct from the rewards
 * balance a child is still building toward a reward with.
 */
export function pointsOwed(earnedPoints: number, payouts: AllowancePayout[], memberId: string): number {
  const alreadyPaid = payouts
    .filter((p) => p.memberId === memberId)
    .reduce((sum, p) => sum + p.points, 0);
  return Math.max(0, earnedPoints - alreadyPaid);
}

// ─── Payout log ─────────────────────────────────────────────────────────────
//
// Every change to the log goes through configUpdate, which reads and writes
// it in ONE transaction. The previous read-then-write shape lost records when
// two payouts overlapped - pay two children in quick succession and both
// calls read the same starting log, so the later write erased the earlier
// payout and that child showed as owed again (QA H03).

function parsePayouts(saved: string | undefined): AllowancePayout[] {
  if (!saved) return [];
  try {
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function newPayout(memberId: string, points: number, pointsPerUnit: number): AllowancePayout {
  return {
    id: `payout-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    memberId,
    points,
    amount: pointsToMoney(points, pointsPerUnit),
    paidAt: new Date().toISOString(),
  };
}

export async function loadPayouts(): Promise<AllowancePayout[]> {
  return parsePayouts(await configGet(ALLOWANCE_PAYOUTS_KEY));
}

/**
 * Drop every payout record belonging to a removed family member. Called from
 * choreStore.purgeMember, which cleans up every other member-scoped record
 * (chore instances, redemptions, chore/reward assignments) but has no reason
 * to know about the allowance module's own appConfig key otherwise.
 */
export async function removeMemberPayouts(memberId: string): Promise<void> {
  await configUpdate(ALLOWANCE_PAYOUTS_KEY, (saved) => {
    const payouts = parsePayouts(saved);
    const remaining = payouts.filter((p) => p.memberId !== memberId);
    return remaining.length === payouts.length ? null : JSON.stringify(remaining);
  });
}

/** Record a payout settling exactly `points` for `memberId`, returning the updated log. */
export async function recordPayout(
  memberId: string,
  points: number,
  pointsPerUnit: number
): Promise<AllowancePayout[]> {
  const entry = newPayout(memberId, points, pointsPerUnit);
  const stored = await configUpdate(ALLOWANCE_PAYOUTS_KEY, (saved) =>
    JSON.stringify([...parsePayouts(saved), entry]));
  return parsePayouts(stored);
}

/**
 * Settle everything `memberId` is still owed - what the "Mark as paid" button
 * means.
 *
 * The owed amount is worked out from the STORED log inside the same
 * transaction that appends to it, never from a copy the screen is holding.
 * So a double-tap, or a second tap before the first save lands,
 * finds nothing left owing and records nothing, instead of logging the full
 * amount twice and silently swallowing the child's next earnings.
 *
 * `recorded` is the new payout, or null when nothing was owed.
 */
export async function payOutOwed(
  memberId: string,
  earnedPoints: number,
  pointsPerUnit: number,
): Promise<{ recorded: AllowancePayout | null; payouts: AllowancePayout[] }> {
  let recorded: AllowancePayout | null = null;
  const stored = await configUpdate(ALLOWANCE_PAYOUTS_KEY, (saved) => {
    const payouts = parsePayouts(saved);
    const owed = pointsOwed(earnedPoints, payouts, memberId);
    if (owed <= 0) return null;
    recorded = newPayout(memberId, owed, pointsPerUnit);
    return JSON.stringify([...payouts, recorded]);
  });
  return { recorded, payouts: parsePayouts(stored) };
}
