/**
 * The Windows auto-backup is asked every day now (CODE_HEALTH_AUDIT.md C20),
 * not only at boot, so its own weekly gate is what keeps it to one file a
 * week. Pin that gate.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { deleteDB } from 'idb';
import { __resetDbSingleton, dbPut, photoPut } from '../src/db/indexedDB';
import { maybeAutoBackup } from '../src/lib/backup';

describe('maybeAutoBackup', () => {
  let save: ReturnType<typeof vi.fn<(json: string) => Promise<string>>>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-08T09:00:00'));
    __resetDbSingleton();
    await deleteDB('kinrook');
    save = vi.fn<(json: string) => Promise<string>>(async () => 'C:/backups/kinrook-backup.json');
    (window as unknown as { kinrookBackup?: unknown }).kinrookBackup = { save };
  });

  afterEach(() => {
    delete (window as unknown as { kinrookBackup?: unknown }).kinrookBackup;
    vi.useRealTimers();
  });

  it('writes at most one backup a week however often it is asked', async () => {
    await dbPut('familyMembers', { id: 'p1', name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' });

    await maybeAutoBackup();
    expect(save).toHaveBeenCalledTimes(1);

    for (let day = 1; day <= 6; day++) {
      vi.setSystemTime(new Date(2026, 9, 8 + day, 0, 1)); // each midnight check
      await maybeAutoBackup();
    }
    expect(save).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(2026, 9, 15, 9, 1));
    await maybeAutoBackup();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('skips a device with no family yet', async () => {
    await maybeAutoBackup();
    expect(save).not.toHaveBeenCalled();
  });

  it('does nothing outside the desktop app', async () => {
    delete (window as unknown as { kinrookBackup?: unknown }).kinrookBackup;
    await expect(maybeAutoBackup()).resolves.toBeUndefined();
  });

  it('falls back to a backup without photos when the full one is refused', async () => {
    await dbPut('familyMembers', { id: 'p1', name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' });
    await dbPut('choreInstances', { id: 'ci1', choreId: 'c1', assigneeId: 'k1', dueDate: '2026-10-01', status: 'done', hasPhoto: true });
    await photoPut({ id: 'ci1', mime: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]).buffer, createdAt: '2026-10-01T00:00:00.000Z' });
    save.mockRejectedValueOnce(new Error('Backup is too large (250 MB).'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await maybeAutoBackup();

    expect(save).toHaveBeenCalledTimes(2);
    const first = JSON.parse(save.mock.calls[0][0]) as { photos: unknown[] };
    const second = JSON.parse(save.mock.calls[1][0]) as { photos: unknown[]; photosIncluded: boolean; familyMembers: unknown[] };
    expect(first.photos).toHaveLength(1);
    expect(second.photos).toHaveLength(0);
    expect(second.photosIncluded).toBe(false);
    expect(second.familyMembers).toHaveLength(1);

    // The slim backup counts as this week's backup.
    vi.setSystemTime(new Date(2026, 9, 9, 9, 0));
    await maybeAutoBackup();
    expect(save).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('does not retry without photos when there were none to drop', async () => {
    await dbPut('familyMembers', { id: 'p1', name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' });
    save.mockRejectedValueOnce(new Error('disk full'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await maybeAutoBackup();

    expect(save).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
