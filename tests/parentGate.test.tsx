/**
 * Regression test for the P0 "first-run PIN lockout" bug: a parent who skips
 * PIN setup during onboarding must be able to set one from ParentGate instead
 * of being permanently stuck on a 'verify' screen that can never succeed.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ParentGate } from '../src/components/parents/ParentGate';

const store = new Map<string, string>();

vi.mock('../src/db/indexedDB', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db/indexedDB')>();
  return {
    ...actual,
    configGet: vi.fn(async (key: string) => store.get(key)),
    configSet: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    configDelete: vi.fn(async (key: string) => { store.delete(key); }),
  };
});

async function enterPin(user: ReturnType<typeof userEvent.setup>, digits: string) {
  for (const d of digits) {
    await user.click(screen.getByRole('button', { name: d }));
  }
}

describe('ParentGate', () => {
  beforeEach(() => {
    store.clear();
  });

  it('opens in create mode (not verify) when no PIN has ever been set, and calling onUnlock does not require verifyPin to somehow return true', async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    // The family screen offers setup (allowSetup); a child's screen does not.
    render(<ParentGate allowSetup onUnlock={onUnlock} onCancel={vi.fn()} />);

    // Wait past the async hasPinSet() check
    await waitFor(() => expect(screen.getByText(/create pin/i)).toBeInTheDocument());

    // Create + confirm a PIN - this is the flow a parent who skipped onboarding
    // PIN setup must be able to complete from here.
    await enterPin(user, '1234');
    await waitFor(() => expect(screen.getByText(/confirm pin/i)).toBeInTheDocument());
    await enterPin(user, '1234');

    // The recovery code is shown once before settings open.
    await waitFor(() => expect(screen.getByText(/your recovery code/i)).toBeInTheDocument());
    expect(onUnlock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /written it down/i }));
    await waitFor(() => expect(onUnlock).toHaveBeenCalledTimes(1));
    // The PIN must actually be persisted, not just cosmetically "unlocked".
    expect(store.get('parentPinHash')).toBeTruthy();
  });

  it('opens in verify mode when a PIN already exists', async () => {
    store.set('parentPinHash', 'deadbeef'); // any non-empty value - presence is what matters
    render(<ParentGate onUnlock={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());
    expect(screen.queryByText(/create pin/i)).not.toBeInTheDocument();
  });

  it('a wrong PIN in verify mode does not call onUnlock', async () => {
    store.set('parentPinHash', 'deadbeef');
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    render(<ParentGate onUnlock={onUnlock} onCancel={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/family pin/i)).toBeInTheDocument());
    await enterPin(user, '0000');

    await waitFor(() => expect(screen.getByText(/incorrect pin/i)).toBeInTheDocument());
    expect(onUnlock).not.toHaveBeenCalled();
  });
});
