/**
 * Family PIN protection (deep audit H8): lockout after wrong guesses, a
 * recovery code for a forgotten PIN, no PIN creation from a child's screen,
 * and keyboard entry (audit C13).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { deleteDB } from 'idb';
import { __resetDbSingleton, configGet } from '../src/db/indexedDB';
import { savePin, verifyPin } from '../src/store/familyStore';
import {
  lockoutDelayMs, recordPinFailure, pinLockRemainingMs, clearPinFailures,
  generateRecoveryCode, formatRecoveryCode, checkRecoveryCode, setPinWithRecovery, hasRecoveryCode,
  RECOVERY_CODE_LENGTH, LOCKOUT_FREE_TRIES,
} from '../src/lib/pinSecurity';
import { ParentGate } from '../src/components/parents/ParentGate';

beforeEach(async () => {
  __resetDbSingleton();
  await deleteDB('kinrook');
  __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function tap(user: ReturnType<typeof userEvent.setup>, digits: string) {
  for (const d of digits) await user.click(screen.getByRole('button', { name: d }));
}

describe('lockout', () => {
  it('the first few wrong guesses are free, then the wait doubles up to 15 minutes', () => {
    expect([1, 2, 3, 4].map(lockoutDelayMs)).toEqual([0, 0, 0, 0]);
    expect(lockoutDelayMs(LOCKOUT_FREE_TRIES)).toBe(30_000);
    expect(lockoutDelayMs(6)).toBe(60_000);
    expect(lockoutDelayMs(7)).toBe(120_000);
    expect(lockoutDelayMs(50)).toBe(15 * 60_000);
  });

  it('is remembered across a reload and cleared by a correct PIN', async () => {
    for (let i = 0; i < LOCKOUT_FREE_TRIES; i++) await recordPinFailure(1_000_000);
    expect(await pinLockRemainingMs(1_000_000)).toBe(30_000);
    expect(await pinLockRemainingMs(1_000_000 + 30_000)).toBe(0);
    await clearPinFailures();
    expect(await configGet('pinFailures')).toBeUndefined();
  });

  it('a child mashing the pad is locked out at the fifth wrong PIN', async () => {
    await setPinWithRecovery('2468');
    const user = userEvent.setup();
    render(<ParentGate onUnlock={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());
    for (let i = 0; i < LOCKOUT_FREE_TRIES; i++) {
      await tap(user, '1111');
      await waitFor(() => expect(screen.getByRole('alert').textContent).not.toBe(''));
    }
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/too many tries/i));
    expect(screen.getByRole('button', { name: '2' })).toBeDisabled();
  });
});

describe('PIN pad timers', () => {
  it('clears the wrong-PIN shake timer when the pad closes, so nothing fires after unmount', async () => {
    await setPinWithRecovery('2468');
    const user = userEvent.setup();
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { unmount } = render(<ParentGate onUnlock={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());
    await tap(user, '1111');
    await waitFor(() => expect(screen.getByRole('alert').textContent).not.toBe(''));
    const shakeIdx = setSpy.mock.calls.findIndex((c) => c[1] === 500);
    expect(shakeIdx).toBeGreaterThanOrEqual(0);
    const shakeId = setSpy.mock.results[shakeIdx].value;
    unmount();
    expect(clearSpy.mock.calls.some((c) => c[0] === shakeId)).toBe(true);
    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});

describe('recovery code', () => {
  it('is 10 characters with no look-alikes, shown in groups', () => {
    const code = generateRecoveryCode();
    expect(code).toHaveLength(RECOVERY_CODE_LENGTH);
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]+$/);
    expect(formatRecoveryCode('K7QF2MXP9R')).toBe('K7QF-2MXP-9R');
  });

  it('accepts the code however it is typed, and only the right code', async () => {
    await setPinWithRecovery('2468', 'K7QF2MXP9R');
    expect(await checkRecoveryCode('k7qf-2mxp-9r')).toBe(true);
    expect(await checkRecoveryCode('K7QF 2MXP 9R')).toBe(true);
    expect(await checkRecoveryCode('K7QF2MXP9S')).toBe(false);
  });

  it('with the code, "Forgot PIN?" lets a grown-up choose a new PIN and get a new code', async () => {
    await setPinWithRecovery('2468', 'K7QF2MXP9R');
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    render(<ParentGate onUnlock={onUnlock} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /forgot pin/i }));
    await user.type(screen.getByRole('textbox', { name: /recovery code/i }), 'k7qf-2mxp-9r');
    await user.click(screen.getByRole('button', { name: /reset the pin/i }));

    await waitFor(() => expect(screen.getByText(/create pin/i)).toBeInTheDocument());
    await tap(user, '1357');
    await waitFor(() => expect(screen.getByText(/confirm pin/i)).toBeInTheDocument());
    await tap(user, '1357');
    await waitFor(() => expect(screen.getByText(/your recovery code/i)).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /written it down/i }));

    expect(onUnlock).toHaveBeenCalledTimes(1);
    expect(await verifyPin('1357')).toBe(true);
    expect(await checkRecoveryCode('K7QF2MXP9R')).toBe(false); // the old code is spent
  });

  it('a PIN set before recovery codes existed gets one at the next unlock', async () => {
    await savePin('2468');                         // the old way: no code
    expect(await hasRecoveryCode()).toBe(false);
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    render(<ParentGate onUnlock={onUnlock} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());
    await tap(user, '2468');
    await waitFor(() => expect(screen.getByText(/your recovery code/i)).toBeInTheDocument());
    expect(await hasRecoveryCode()).toBe(true);
    await user.click(screen.getByRole('button', { name: /written it down/i }));
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });
});

describe('who may create the PIN', () => {
  it("a child's screen explains that a grown-up sets it from the family screen", async () => {
    render(<ParentGate onUnlock={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/no family pin yet/i)).toBeInTheDocument());
    expect(screen.queryByText(/create pin/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument();
  });
});

describe('keyboard entry (Windows desktop)', () => {
  it('typing the digits on a keyboard unlocks', async () => {
    await setPinWithRecovery('2468');
    const onUnlock = vi.fn();
    render(<ParentGate onUnlock={onUnlock} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());
    for (const key of ['2', '4', '6', '8']) {
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key })); });
    }
    // The unlock runs several IndexedDB calls; a busy CI runner once took
    // longer than waitFor's 1 s default here, so allow a few seconds.
    await waitFor(() => expect(onUnlock).toHaveBeenCalledTimes(1), { timeout: 5000 });
  });
});
