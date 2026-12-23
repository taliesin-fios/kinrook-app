/**
 * Found by walking the real app through setup, settings and a damaged backup:
 *  - the dashboard's first-run hint named a "Chores" area that no longer exists
 *  - "PIN updated successfully" was shown in the red error style
 *  - settings banners (a failed import, for one) were never announced to a
 *    screen reader
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminScreen } from '../src/screens/Admin/AdminScreen';
import { FamilyDashboard } from '../src/screens/Dashboard/FamilyDashboard';
import { useFamilyStore } from '../src/store/familyStore';
import { markWelcomeSeen } from '../src/lib/welcome';
import { setPinWithRecovery } from '../src/lib/pinSecurity';
import { ADMIN_TAB_KEY } from '../src/lib/adminSectionState';
import { A, PARENT, freshDb } from './audit/harness';

vi.mock('../src/components/shared/Clock', () => ({ Clock: () => null }));

const at = '2026-01-01T00:00:00.000Z';
const PARENT_MEMBER = { id: PARENT, name: 'Pat', role: 'parent' as const, color: '#888888', icon: '🧑', createdAt: at };
const CHILD_MEMBER = { id: A, name: 'Ada', role: 'child' as const, color: '#888888', icon: '🦊', createdAt: at };

beforeEach(async () => {
  localStorage.clear();
  await freshDb();
  useFamilyStore.setState({ members: [PARENT_MEMBER, CHILD_MEMBER], isParentUnlocked: true });
});
afterEach(() => cleanup());

async function openDeviceArea(section: RegExp) {
  localStorage.setItem(ADMIN_TAB_KEY, 'device');
  const user = userEvent.setup();
  render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
  await user.click(await screen.findByRole('button', { name: section }));
  return user;
}

describe('the first-run hint', () => {
  it('names the settings area and section that hold Add Chore', async () => {
    await markWelcomeSeen();
    render(<FamilyDashboard onSelectChild={() => {}} />);
    const hint = await screen.findByText(/No chores yet\. Tap the/);
    expect(hint).toHaveTextContent('Routines → Chores & Rewards → Add Chore');

    // The names in the hint are the ones settings really uses.
    cleanup();
    const user = userEvent.setup();
    render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
    await user.click(await screen.findByRole('tab', { name: /Routines/ }));
    await user.click(screen.getByRole('button', { name: /Chores & Rewards/ }));
    expect(screen.getByRole('button', { name: /Add Chore/ })).toBeInTheDocument();
  });
});

describe('settings banners', () => {
  it('announces a failed import as an alert', async () => {
    const user = await openDeviceArea(/Data & Advanced/);
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    await user.upload(input, new File(['not a backup'], 'x.json', { type: 'application/json' }));
    const message = await screen.findByText(/^Import failed:/);
    expect(message).toHaveAttribute('role', 'alert');
  });

  it('shows a changed PIN as a success, not an error', async () => {
    await setPinWithRecovery('2468');
    const user = await openDeviceArea(/Security & Privacy/);
    await user.click(await screen.findByRole('button', { name: /Change Family PIN/ }));
    for (const pin of ['1357', '1357']) {
      for (const d of pin) await user.click(screen.getByRole('button', { name: d }));
      await new Promise((r) => setTimeout(r, 400));
    }
    const done = screen.queryByRole('button', { name: /written it down/ });
    if (done) await user.click(done);
    const message = await screen.findByText(/PIN updated successfully/);
    expect(message).toHaveAttribute('role', 'status');
    expect(message).toHaveStyle({ color: '#86efac' });
  }, 15_000);
});
