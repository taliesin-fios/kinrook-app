/**
 * M03 (independent QA review): after an import, Settings kept showing the
 * previous household's values.
 *
 * AdminScreen loads several settings into local state once, when it opens.
 * An import rewrites all of them underneath it, so the screen went on showing
 * - and on the next tap, re-saving - the old timeout, allowance and so on
 * until it was closed and reopened.
 *
 * Also covered here: the confirm step warns about photos that will not come
 * across (M02), before the parent agrees to replace anything.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminScreen } from '../src/screens/Admin/AdminScreen';
import { useFamilyStore } from '../src/store/familyStore';
import { configSet } from '../src/db/indexedDB';
import { IDLE_TIMEOUT_KEY } from '../src/lib/idleTimeout';
import { ADMIN_TAB_KEY } from '../src/lib/adminSectionState';
import { BACKUP_VERSION } from '../src/lib/backup';
import { freshDb } from './audit/harness';

vi.mock('../src/components/shared/Clock', () => ({ Clock: () => null }));

const member = {
  id: 'm2', name: 'Bo', color: '#22c55e', icon: '🐻',
  role: 'child', createdAt: '2026-02-01T00:00:00.000Z',
};

function backupFile(extra: Record<string, unknown> = {}): File {
  const payload = {
    version: BACKUP_VERSION,
    familyMembers: [member],
    config: { idleTimeoutMinutes: '1' },
    ...extra,
  };
  return new File([JSON.stringify(payload)], 'kinrook-backup.json', { type: 'application/json' });
}

beforeEach(async () => {
  localStorage.clear();
  await freshDb();
  await configSet(IDLE_TIMEOUT_KEY, '30');
  localStorage.setItem(ADMIN_TAB_KEY, 'device');
  useFamilyStore.setState({ members: [], isParentUnlocked: true });
});
afterEach(() => cleanup());

async function openDeviceTab() {
  render(<AdminScreen onClose={vi.fn()} onViewAsChild={vi.fn()} />);
  await screen.findByRole('tablist', { name: 'Settings areas' });
  const user = userEvent.setup();
  // Both sections start collapsed; their contents are not rendered until open.
  await user.click(screen.getByRole('button', { name: /Behavior/ }));
  await user.click(screen.getByRole('button', { name: /Data & Advanced/ }));
  return user;
}

function selectedTimeout(): string | null {
  const group = screen.getByRole('radiogroup', { name: 'Return to the family screen after' });
  return within(group).getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')?.textContent ?? null;
}

describe('M03: Settings shows the restored values straight after an import', () => {
  it('the inactivity timeout shows the imported value, not the previous household\'s', async () => {
    const user = await openDeviceTab();
    await waitFor(() => expect(selectedTimeout()).toBe('30 min'));

    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    await user.upload(input, backupFile());
    await user.click(await screen.findByRole('button', { name: 'Import' }));
    await screen.findByText(/Import complete/);

    expect(selectedTimeout()).toBe('1 min');
  });
});

describe('M02: the confirm step names photos that will not come across', () => {
  it('warns before the parent agrees to replace anything', async () => {
    const user = await openDeviceTab();
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    await user.upload(input, backupFile({
      photos: [{ id: 'ci-1', mime: 'image/jpeg', data: '%%%', createdAt: '2026-02-02T09:00:00.000Z' }],
    }));
    expect(await screen.findByRole('note')).toHaveTextContent(/1 photo in this file could not be read/);
  });
});
