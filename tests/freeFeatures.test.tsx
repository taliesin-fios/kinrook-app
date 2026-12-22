/**
 * KinRook is free: the four features that used to sit behind KinRook Pro -
 * premium themes, photo proof, Google Calendar sync and streak badges - are
 * available to every family, and nothing offers an upgrade or a purchase.
 *
 * The `proUnlocked` appConfig row a paid-era device may still carry is left
 * alone and unread, so those databases load unchanged (see also the C9 tests
 * in tests/health/guardsAndWorkers.health.test.ts).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminScreen } from '../src/screens/Admin/AdminScreen';
import { CalendarSourceEditor } from '../src/components/parents/CalendarSourceEditor';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { useFamilyStore } from '../src/store/familyStore';
import { configGet, configSet } from '../src/db/indexedDB';
import { THEME_CONFIG_KEY } from '../src/lib/theme';
import { buildBackupPayload } from '../src/lib/backup';
import { A, PARENT, S, chore, freshDb, seed } from './audit/harness';

const PARENT_MEMBER = { id: PARENT, name: 'Pat', role: 'parent' as const, color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' };
const CHILD_MEMBER  = { id: A, name: 'Ada', role: 'child' as const, color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' };

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('Admin has no Pro tier', () => {
  beforeEach(async () => {
    localStorage.clear();
    await freshDb();
    useFamilyStore.setState({ members: [PARENT_MEMBER, CHILD_MEMBER] });
  });

  it.each([[true], [false]])('shows no Pro section, upgrade or dev unlock (DEV=%s)', async (dev) => {
    vi.stubEnv('DEV', dev);
    // These settings live in the Device & Data area (Checkpoint 2).
    localStorage.setItem('kinrook:adminTab', 'device');
    render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Appearance')).toBeInTheDocument());

    expect(screen.queryByText('KinRook Pro')).toBeNull();
    expect(screen.queryByText(/upgrade to pro/i)).toBeNull();
    expect(screen.queryByText(/restore purchase/i)).toBeNull();
    expect(screen.queryByText(/unlock pro/i)).toBeNull();
  });

  it('every theme can be chosen, including the formerly premium ones', async () => {
    const user = userEvent.setup();
    // These settings live in the Device & Data area (Checkpoint 2).
    localStorage.setItem('kinrook:adminTab', 'device');
    render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Appearance')).toBeInTheDocument());
    await user.click(screen.getByText('Appearance'));

    await waitFor(() => expect(screen.getByText('Woad & Iron')).toBeInTheDocument());
    expect(screen.queryByText(/\(Pro\)/)).toBeNull();
    expect(screen.queryByText('🔒')).toBeNull();

    await user.click(screen.getByText('Woad & Iron'));
    await waitFor(async () => expect(await configGet(THEME_CONFIG_KEY)).toBe('woad-iron'));
    expect(screen.queryByText(/upgrade/i)).toBeNull();
  });
});

describe('Google Calendar is offered to everyone', () => {
  beforeEach(() => { useFamilyStore.setState({ members: [PARENT_MEMBER, CHILD_MEMBER] }); });

  it('the Google option is selectable with no lock or upgrade prompt', async () => {
    const user = userEvent.setup();
    render(<CalendarSourceEditor source={null} onSave={vi.fn()} onCancel={vi.fn()} />);

    const google = screen.getByText('Google Calendar').closest('button')!;
    expect(google).not.toBeDisabled();
    expect(screen.queryByText(/\(Pro\)/)).toBeNull();
    await user.click(screen.getByText('Calendar link (iCal)'));
    await user.click(google);
    expect(screen.queryByText(/upgrade/i)).toBeNull();
  });
});

describe('Photo proof is offered to everyone', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 8, 9, 0));
    await freshDb();
    await seed([chore('dishes', { title: 'Wash dishes' })]);
    useFamilyStore.setState({ members: [PARENT_MEMBER, CHILD_MEMBER], activeChildId: A });
    await S().loadAll();
    await S().generateInstances();
  });

  it('ticking a chore offers "Add photo proof" on a device that never bought Pro', async () => {
    render(<ChoresScreen />);
    await act(async () => { fireEvent.click(screen.getByText('Wash dishes')); });
    await waitFor(() => expect(screen.getByTitle('Add photo proof')).toBeInTheDocument());
  });
});

describe('legacy proUnlocked row', () => {
  beforeEach(async () => { await freshDb(); });

  it('is never written into a backup', async () => {
    await configSet('proUnlocked', 'true');
    const backup = await buildBackupPayload();
    expect(JSON.stringify(backup)).not.toContain('proUnlocked');
  });
});
