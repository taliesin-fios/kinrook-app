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
import { configSet, dbPut, dbGetAll } from '../src/db/indexedDB';
import { IDLE_TIMEOUT_KEY } from '../src/lib/idleTimeout';
import { ADMIN_TAB_KEY } from '../src/lib/adminSectionState';
import { BACKUP_VERSION } from '../src/lib/backup';
import { localDateStr } from '../src/lib/utils';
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

describe('today\'s chores appear straight after importing an older backup', () => {
  it('hands out today\'s chores and marks the old unfinished one missed', async () => {
    const user = await openDeviceTab();
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    await user.upload(input, backupFile({
      chores: [{
        id: 'c2', title: 'Water plants', assigneeIds: ['m2'], frequency: 'daily', points: 5,
        requiresApproval: false, active: true, createdBy: 'm2', updatedAt: '2026-02-01T00:00:00.000Z',
      }],
      choreInstances: [{
        id: 'ci-c2-m2-2026-02-02', choreId: 'c2', assigneeId: 'm2', dueDate: '2026-02-02', status: 'pending',
      }],
    }));
    await user.click(await screen.findByRole('button', { name: 'Import' }));
    await screen.findByText(/Import complete/);

    const rows = await dbGetAll('choreInstances');
    expect(rows.find((i) => i.dueDate === localDateStr())?.status).toBe('pending');
    expect(rows.find((i) => i.dueDate === '2026-02-02')?.status).toBe('overdue');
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

/**
 * Safety copy (QA review, fix 1: "a recovery backup before importing").
 *
 * The restore is all-or-nothing now, but a SUCCESSFUL import of the wrong
 * file still replaces the family for good. The import first saves the family
 * it is about to replace - and refuses to go ahead if that copy fails.
 */
describe('an import first saves the family it replaces', () => {
  const current = { ...member, id: 'm1', name: 'Ada' };

  beforeEach(async () => {
    await dbPut('familyMembers', current as never);
    useFamilyStore.setState({ members: [current as never] });
  });
  afterEach(() => { delete window.kinrookBackup; });

  async function startImport() {
    const user = await openDeviceTab();
    const input = document.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
    await user.upload(input, backupFile());
    return user;
  }

  it('desktop: writes the current family as a before-import backup, then imports', async () => {
    const save = vi.fn().mockResolvedValue('/backups/x.json');
    window.kinrookBackup = { save };
    const user = await startImport();
    await user.click(await screen.findByRole('button', { name: 'Import' }));
    await screen.findByText(/saved with your backups/);

    expect(save).toHaveBeenCalledTimes(1);
    const [json, label] = save.mock.calls[0];
    expect(label).toBe('before-import');
    // The copy holds the family as it was BEFORE the import.
    expect(JSON.parse(json).familyMembers.map((m: { id: string }) => m.id)).toEqual(['m1']);
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m2']);
  });

  it('desktop: if the copy cannot be saved, nothing is imported and the choice stays open', async () => {
    window.kinrookBackup = { save: vi.fn().mockRejectedValue(new Error('disk full')) };
    const user = await startImport();
    await user.click(await screen.findByRole('button', { name: 'Import' }));

    await screen.findByText(/Could not save a copy of the current family, so nothing was imported/);
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m1']);
    expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled();
  });

  it('unticking "Save a copy first" imports without one', async () => {
    const save = vi.fn().mockResolvedValue('/backups/x.json');
    window.kinrookBackup = { save };
    const user = await startImport();
    await user.click(screen.getByRole('checkbox', { name: /Save a copy first/ }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Import complete/);

    expect(save).not.toHaveBeenCalled();
    expect((await dbGetAll('familyMembers')).map((m) => m.id)).toEqual(['m2']);
  });

  it('web: downloads the copy as a before-import file', async () => {
    const createObjectURL = vi.fn(() => 'blob:copy');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const downloads: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
    try {
      const user = await startImport();
      await user.click(await screen.findByRole('button', { name: 'Import' }));
      await screen.findByText(/downloaded as a "before-import" backup file/);
      expect(downloads).toHaveLength(1);
      expect(downloads[0]).toMatch(/^kinrook-backup-\d{4}-\d{2}-\d{2}-before-import\.json$/);
    } finally {
      click.mockRestore();
    }
  });
});
