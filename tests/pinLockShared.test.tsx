/**
 * The PIN lockout must hold across every open PIN pad, not just the one that
 * tripped it.
 *
 * Found while sweeping for the QA review's H03 class (read-then-write on a
 * stored value):
 *
 * - recordPinFailure read the failure count and wrote count + 1 in separate
 *   transactions, so wrong guesses made together - two tabs, two windows -
 *   could overwrite each other and the lockout escalated more slowly.
 * - Each pad read the lock once, when it opened. A pad already open in a
 *   second tab kept checking guesses while the device was locked, so a
 *   child could keep trying PINs there for the whole lockout.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { deleteDB } from 'idb';
import { __resetDbSingleton, configGet } from '../src/db/indexedDB';
import {
  recordPinFailure, pinLockRemainingMs, setPinWithRecovery,
  LOCKOUT_FREE_TRIES, PIN_FAILURES_KEY,
} from '../src/lib/pinSecurity';
import { ParentGate } from '../src/components/parents/ParentGate';
import { useFamilyStore } from '../src/store/familyStore';

beforeEach(async () => {
  __resetDbSingleton();
  await deleteDB('kinrook');
  __resetDbSingleton();
  useFamilyStore.setState({ isParentUnlocked: false });
});
afterEach(() => cleanup());

async function storedCount(): Promise<number> {
  return (JSON.parse((await configGet(PIN_FAILURES_KEY)) ?? '{}') as { count?: number }).count ?? 0;
}

async function tap(user: ReturnType<typeof userEvent.setup>, digits: string) {
  for (const d of digits) await user.click(screen.getByRole('button', { name: d }));
}

describe('wrong guesses are all counted', () => {
  it('failures recorded at the same moment are each counted, and the lock engages', async () => {
    await Promise.all(Array.from({ length: LOCKOUT_FREE_TRIES }, () => recordPinFailure()));
    expect(await storedCount()).toBe(LOCKOUT_FREE_TRIES);
    expect(await pinLockRemainingMs()).toBeGreaterThan(0);
  });
});

describe('a pad that was already open honours a lock set elsewhere', () => {
  it('THE BUG: refuses even the right PIN while the device is locked', async () => {
    await setPinWithRecovery('2468', 'K7QF2MXP9R');
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    render(<ParentGate onUnlock={onUnlock} onCancel={vi.fn()} />);
    await screen.findByText(/family pin/i);

    // Another tab burns through the free tries and locks the device.
    for (let i = 0; i < LOCKOUT_FREE_TRIES; i++) await recordPinFailure();
    expect(await pinLockRemainingMs()).toBeGreaterThan(0);

    await tap(user, '2468');

    await waitFor(() => expect(screen.getAllByText(/too many tries/i).length).toBeGreaterThan(0));
    expect(onUnlock).not.toHaveBeenCalled();
    expect(useFamilyStore.getState().isParentUnlocked).toBe(false);
  });

  it('refuses a recovery code too while the device is locked', async () => {
    await setPinWithRecovery('2468', 'K7QF2MXP9R');
    const user = userEvent.setup();
    render(<ParentGate onUnlock={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText(/family pin/i);
    await user.click(screen.getByRole('button', { name: /forgot pin/i }));

    for (let i = 0; i < LOCKOUT_FREE_TRIES; i++) await recordPinFailure();

    await user.type(screen.getByRole('textbox', { name: /recovery code/i }), 'K7QF2MXP9R');
    await user.click(screen.getByRole('button', { name: /reset the pin/i }));

    await waitFor(() => expect(screen.getAllByText(/too many tries/i).length).toBeGreaterThan(0));
    expect(screen.queryByText(/create pin/i)).toBeNull();
  });

  it('still accepts the right PIN when nothing is locked', async () => {
    await setPinWithRecovery('2468', 'K7QF2MXP9R');
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    render(<ParentGate onUnlock={onUnlock} onCancel={vi.fn()} />);
    await screen.findByText(/family pin/i);
    await tap(user, '2468');
    await waitFor(() => expect(onUnlock).toHaveBeenCalledTimes(1));
  });
});
