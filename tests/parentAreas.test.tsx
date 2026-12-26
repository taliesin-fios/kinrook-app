/**
 * Product Checkpoint 2: Family Settings is split into four parent areas
 * (Family, Routines, Calendar, Device & Data) behind the existing parent gate.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminScreen } from '../src/screens/Admin/AdminScreen';
import { FamilyDashboard } from '../src/screens/Dashboard/FamilyDashboard';
import { useFamilyStore } from '../src/store/familyStore';
import { markWelcomeSeen } from '../src/lib/welcome';
import { setPinWithRecovery } from '../src/lib/pinSecurity';
import {
  ADMIN_TAB_KEY, loadAdminTab, saveAdminTab, DEFAULT_ADMIN_TAB,
} from '../src/lib/adminSectionState';
import { A, PARENT, boot, chore, completeToday, freshDb, seed } from './audit/harness';

vi.mock('../src/components/shared/Clock', () => ({ Clock: () => null }));

const PARENT_MEMBER = { id: PARENT, name: 'Pat', role: 'parent' as const, color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' };
const CHILD_MEMBER  = { id: A, name: 'Ada', role: 'child' as const, color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' };

/** Section titles each area must show, and a title from another area it must not. */
const AREAS = [
  { tab: 'Family', shows: ['Family Overview', 'Family'], hides: 'Data & Advanced' },
  { tab: /Routines/, shows: ['Chores & Rewards', 'Game Time'], hides: 'Calendars' },
  { tab: /Calendar/, shows: ['Events', 'Calendars'], hides: 'Chores & Rewards' },
  { tab: /Device & Data/, shows: ['Appearance', 'Behavior', 'Security & Privacy', 'Data & Advanced'], hides: 'Family Overview' },
];

beforeEach(async () => {
  localStorage.clear();
  await freshDb();
  useFamilyStore.setState({ members: [PARENT_MEMBER, CHILD_MEMBER] });
});
afterEach(() => cleanup());

async function openAdmin() {
  render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole('tablist', { name: 'Settings areas' })).toBeInTheDocument());
}

describe('the four parent areas', () => {
  it('opens on Family by default, with four tabs in order', async () => {
    await openAdmin();
    const tabs = screen.getAllByRole('tab');
    // The icons are aria-hidden, so each tab is named by its label alone.
    expect(tabs.map((t) => t.textContent?.replace(/^\P{L}+/u, '').trim())).toEqual([
      'Family', 'Routines', 'Calendar', 'Device & Data',
    ]);
    for (const name of ['Family', 'Routines', 'Calendar', 'Device & Data']) {
      expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    }
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0].id);
  });

  it.each(AREAS)('each area shows its own sections and no others ($tab)', async ({ tab, shows, hides }) => {
    const user = userEvent.setup();
    await openAdmin();
    await user.click(screen.getByRole('tab', { name: tab }));
    const panel = screen.getByRole('tabpanel');
    for (const title of shows) expect(within(panel).getAllByText(title).length).toBeGreaterThan(0);
    expect(within(panel).queryByText(hides)).toBeNull();
  });

  it('remembers the chosen area on this device', async () => {
    const user = userEvent.setup();
    await openAdmin();
    await user.click(screen.getByRole('tab', { name: /Calendar/ }));
    expect(localStorage.getItem(ADMIN_TAB_KEY)).toBe('calendar');
    cleanup();
    await openAdmin();
    expect(screen.getByRole('tab', { name: /Calendar/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('ignores a stored value that is not an area', () => {
    localStorage.setItem(ADMIN_TAB_KEY, 'pro');
    expect(loadAdminTab()).toBe(DEFAULT_ADMIN_TAB);
    saveAdminTab('device');
    expect(loadAdminTab()).toBe('device');
  });

  it('moves between areas with the arrow, Home and End keys', async () => {
    const user = userEvent.setup();
    await openAdmin();
    screen.getAllByRole('tab')[0].focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /Routines/ })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Routines/ }));
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: /Device & Data/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}');
    expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowLeft}{Home}');
    expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true');
    // Only the selected tab is in the Tab order.
    expect(screen.getAllByRole('tab').filter((t) => t.tabIndex === 0)).toHaveLength(1);
  });

  it('keeps Pending Approvals above the areas, whichever area is open', async () => {
    const user = userEvent.setup();
    await seed([chore('c1', { requiresApproval: true })]);
    await boot();
    await completeToday(A, 'c1');
    await openAdmin();
    for (const tab of [/Calendar/, /Device & Data/, /Routines/]) {
      await user.click(screen.getByRole('tab', { name: tab }));
      expect(screen.getByText('Pending Approvals')).toBeInTheDocument();
      expect(within(screen.getByRole('tabpanel')).queryByText('Pending Approvals')).toBeNull();
    }
  });
});

describe('the parent gate still guards every area', () => {
  it('shows no settings until the right PIN is entered', async () => {
    const user = userEvent.setup();
    await setPinWithRecovery('2468');
    await markWelcomeSeen();
    localStorage.setItem(ADMIN_TAB_KEY, 'device'); // even a remembered area stays locked
    render(<FamilyDashboard onSelectChild={() => {}} />);

    await user.click(await screen.findByRole('button', { name: 'Family settings' }));
    await screen.findByText(/family pin/i);
    expect(screen.queryByRole('tablist', { name: 'Settings areas' })).toBeNull();

    for (const d of '1111') await user.click(screen.getByRole('button', { name: d }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).not.toBe(''));
    expect(screen.queryByRole('tablist', { name: 'Settings areas' })).toBeNull();
    expect(screen.queryByText('Data & Advanced')).toBeNull();

    for (const d of '2468') await user.click(screen.getByRole('button', { name: d }));
    await screen.findByRole('tablist', { name: 'Settings areas' }, { timeout: 5000 });
    expect(screen.getByRole('tab', { name: /Device & Data/ })).toHaveAttribute('aria-selected', 'true');
  });
});
