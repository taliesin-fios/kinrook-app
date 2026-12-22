/**
 * H04 (independent QA review): changing the inactivity timeout did not reach
 * the running timer.
 *
 * App read the timeout once at boot and AdminScreen kept its own copy, so a
 * parent who switched "Return to the family screen after" from Never to
 * 1 minute saw the new value selected while the timer that actually signs the
 * child out and re-locks settings carried on with the old one until the app
 * was restarted.
 *
 * Found alongside it: the timer only ran on a child's screen. Settings opened
 * from the family dashboard - the usual way in - never timed out at all,
 * although the setting says it "re-locks these settings".
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, act, fireEvent, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/App';
import { FamilyDashboard } from '../src/screens/Dashboard/FamilyDashboard';
import { __resetDbSingleton, configSet, dbPutMany } from '../src/db/indexedDB';
import { seedMembers } from '../src/db/seeds';
import { IDLE_TIMEOUT_KEY, saveIdleTimeoutMinutes } from '../src/lib/idleTimeout';
import { useFamilyStore } from '../src/store/familyStore';
import { markWelcomeSeen } from '../src/lib/welcome';
import { setPinWithRecovery } from '../src/lib/pinSecurity';
import { freshDb } from './audit/harness';

vi.mock('../src/components/shared/Clock', () => ({ Clock: () => null }));

beforeEach(async () => {
  localStorage.clear();
  await freshDb();
  useFamilyStore.setState({ activeChildId: null, isParentUnlocked: false });
  await dbPutMany('familyMembers', seedMembers);
  await markWelcomeSeen();
  await configSet(IDLE_TIMEOUT_KEY, '0'); // "Never" at boot
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

async function bootToDashboard(): Promise<void> {
  render(<App />);
  await screen.findByText("Who's home?", undefined, { timeout: 5000 });
}

describe('H04: a changed timeout reaches the running timer without a restart', () => {
  it('THE BUG: Never -> 1 min on a child\'s screen signs the child out after a minute', async () => {
    await bootToDashboard();
    fireEvent.click(screen.getAllByText('Edgar')[0]);
    await waitFor(() => expect(useFamilyStore.getState().activeChildId).toBe('member-kid-1'));
    await waitFor(() => expect(screen.queryByText("Who's home?")).toBeNull());

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // Exactly what AdminScreen's Behavior setting calls.
    await act(async () => { await saveIdleTimeoutMinutes(1); });
    act(() => { vi.advanceTimersByTime(61_000); });

    expect(useFamilyStore.getState().activeChildId).toBeNull();
  });

  it('a shorter timeout takes effect immediately, not after the old one runs out', async () => {
    await configSet(IDLE_TIMEOUT_KEY, '30');
    await bootToDashboard();
    fireEvent.click(screen.getAllByText('Edgar')[0]);
    await waitFor(() => expect(useFamilyStore.getState().activeChildId).toBe('member-kid-1'));

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { await saveIdleTimeoutMinutes(1); });
    act(() => { vi.advanceTimersByTime(61_000); });

    expect(useFamilyStore.getState().activeChildId).toBeNull();
  });

  it('a start that failed and was retried runs on the stored timeout, not the default', async () => {
    __resetDbSingleton();
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new DOMException('nope', 'AbortError'); });
    render(<App />);
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 });
    open.mockRestore();
    __resetDbSingleton();
    fireEvent.click(retry);
    await screen.findByText("Who's home?", undefined, { timeout: 5000 });
    fireEvent.click(screen.getAllByText('Edgar')[0]);
    await waitFor(() => expect(screen.queryByText("Who's home?")).toBeNull());

    // Stored as Never: the 5-minute default must not sign the child out.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.pointerDown(document.body);
    act(() => { vi.advanceTimersByTime(6 * 60_000); });
    expect(useFamilyStore.getState().activeChildId).toBe('member-kid-1');
  });

  it('settings unlocked from the family dashboard re-lock after the timeout', async () => {
    await bootToDashboard();
    act(() => { useFamilyStore.getState().unlockParent(); });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { await saveIdleTimeoutMinutes(1); });
    act(() => { vi.advanceTimersByTime(61_000); });

    expect(useFamilyStore.getState().isParentUnlocked).toBe(false);
  });

  it('Never really means never on the dashboard too', async () => {
    await bootToDashboard();
    act(() => { useFamilyStore.getState().unlockParent(); });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    act(() => { vi.advanceTimersByTime(60 * 60_000); });

    expect(useFamilyStore.getState().isParentUnlocked).toBe(true);
  });
});

describe('the dashboard closes settings when the parent lock re-engages', () => {
  it('locking hides the settings screen instead of leaving it open', async () => {
    const user = userEvent.setup();
    await setPinWithRecovery('2468');
    render(<FamilyDashboard onSelectChild={() => {}} />);

    await user.click(await screen.findByRole('button', { name: 'Family settings' }));
    for (const d of '2468') await user.click(screen.getByRole('button', { name: d }));
    await screen.findByRole('tablist', { name: 'Settings areas' }, { timeout: 5000 });

    act(() => { useFamilyStore.getState().lockParent(); });

    await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Settings areas' })).toBeNull());
  });
});
