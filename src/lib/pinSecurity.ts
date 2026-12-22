/**
 * Family PIN protection: lockout after wrong guesses, and a recovery code.
 *
 * The threat is a child at a shared kiosk, not a remote attacker (KinRook
 * has no server). Before this a 4-digit PIN could be tried as fast as fingers
 * allowed - 25 wrong PINs in 8.6 seconds in the deep audit (H8) - and a
 * family that forgot it had no way back into settings short of wiping the
 * app's data.
 *
 * - Lockout: the first LOCKOUT_FREE_TRIES wrong attempts are free; after that
 *   each one locks the pad for 30 s, doubling to a 15-minute ceiling. The
 *   count is in appConfig, so a reload does not reset it. Wrong recovery
 *   codes count too.
 * - Recovery code: shown once whenever a PIN is set, kept only as a hash. It
 *   is the way back in when the PIN is forgotten - the standard answer for an
 *   app with no account or server (like two-factor backup codes).
 *
 * Neither is ever in a backup: like the PIN hash itself, they belong to this
 * device's lock, not to the family's data.
 */
import { configGet, configSet, configDelete, configUpdate } from '../db/indexedDB';
import { hashPin, savePin } from '../store/familyStore';

export const PIN_FAILURES_KEY = 'pinFailures';
export const RECOVERY_HASH_KEY = 'pinRecoveryHash';

export const LOCKOUT_FREE_TRIES = 5;
const LOCKOUT_BASE_MS = 30_000;
const LOCKOUT_MAX_MS = 15 * 60_000;

/** No 0/O, 1/I/L: a code copied by hand from a fridge note must read back. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_LENGTH = 10;

interface FailureState { count: number; lockedUntil: number }

/** How long the pad locks after the `failures`-th wrong attempt. */
export function lockoutDelayMs(failures: number): number {
  if (failures < LOCKOUT_FREE_TRIES) return 0;
  return Math.min(LOCKOUT_MAX_MS, LOCKOUT_BASE_MS * 2 ** (failures - LOCKOUT_FREE_TRIES));
}

function parseFailures(raw: string | undefined): FailureState {
  try {
    const parsed = raw ? JSON.parse(raw) as Partial<FailureState> : {};
    return {
      count: Number.isFinite(parsed.count) ? Number(parsed.count) : 0,
      lockedUntil: Number.isFinite(parsed.lockedUntil) ? Number(parsed.lockedUntil) : 0,
    };
  } catch {
    return { count: 0, lockedUntil: 0 };
  }
}

async function loadFailures(): Promise<FailureState> {
  try {
    return parseFailures(await configGet(PIN_FAILURES_KEY));
  } catch {
    return { count: 0, lockedUntil: 0 };
  }
}

/** Milliseconds until the pad unlocks, or 0 when it is open. */
export async function pinLockRemainingMs(now: number = Date.now()): Promise<number> {
  const { lockedUntil } = await loadFailures();
  return Math.max(0, lockedUntil - now);
}

/**
 * Count a wrong PIN or recovery code. Returns ms until the pad unlocks (0 if not locked).
 *
 * Read and write in ONE transaction. As two steps, wrong guesses made at the
 * same moment - two tabs, two windows - each read the same count and wrote
 * the same count + 1, so five simultaneous failures were stored as one and
 * the lockout never engaged.
 */
export async function recordPinFailure(now: number = Date.now()): Promise<number> {
  let delay = 0;
  await configUpdate(PIN_FAILURES_KEY, (raw) => {
    const count = parseFailures(raw).count + 1;
    delay = lockoutDelayMs(count);
    return JSON.stringify({ count, lockedUntil: delay > 0 ? now + delay : 0 });
  });
  return delay;
}

export async function clearPinFailures(): Promise<void> {
  await configDelete(PIN_FAILURES_KEY);
}

/** A fresh recovery code, unformatted (RECOVERY_CODE_LENGTH characters). */
export function generateRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_CODE_LENGTH));
  // 256 is not a multiple of 31, so this is very slightly uneven; at 10
  // characters that costs a fraction of a bit, irrelevant against a child.
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** "K7QF2MXP9R" -> "K7QF-2MXP-9R", for reading and writing down. */
export function formatRecoveryCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

/** Upper-case, drop dashes and spaces: what the person typed, as stored. */
function normaliseCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function hasRecoveryCode(): Promise<boolean> {
  return !!(await configGet(RECOVERY_HASH_KEY));
}

/** Store a recovery code's hash, replacing any earlier one. */
export async function saveRecoveryCode(code: string): Promise<void> {
  await configSet(RECOVERY_HASH_KEY, await hashPin(`recovery:${normaliseCode(code)}`));
}

export async function checkRecoveryCode(input: string): Promise<boolean> {
  const stored = await configGet(RECOVERY_HASH_KEY);
  if (!stored) return false;
  return (await hashPin(`recovery:${normaliseCode(input)}`)) === stored;
}

/**
 * Set the family PIN and a new recovery code together, and clear any
 * lockout. Returns the code, to be shown once.
 */
export async function setPinWithRecovery(pin: string, code: string = generateRecoveryCode()): Promise<string> {
  await savePin(pin);
  await saveRecoveryCode(code);
  await clearPinFailures();
  return code;
}
