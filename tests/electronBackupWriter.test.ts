/**
 * The Electron auto-backup writer (electron/backupWriter.cjs) - audit C18.
 * Driven with an in-memory fs so it runs without Electron or a real disk.
 */
import { describe, it, expect } from 'vitest';
// @ts-expect-error no type declarations for a plain .cjs Electron module
import * as writer from '../electron/backupWriter.cjs';

const { writeBackupFile, MAX_BACKUP_BYTES, SAFETY_COPIES_KEPT } = writer as {
  writeBackupFile: (dir: string, json: unknown, opts?: Record<string, unknown>) => Promise<string>;
  MAX_BACKUP_BYTES: number;
  SAFETY_COPIES_KEPT: number;
};

/** Just enough of fs.promises, with a hook to fail a step. */
function fakeFs(failOn?: 'writeFile' | 'rename') {
  const files = new Map<string, string>();
  const base = (p: string) => p.split(/[\\/]/).pop()!;
  const fsp = {
    files,
    async mkdir() {},
    async writeFile(p: string, data: string) {
      if (failOn === 'writeFile') { files.set(p, data.slice(0, 3)); throw new Error('disk full'); }
      files.set(p, data);
    },
    async rename(from: string, to: string) {
      if (failOn === 'rename') throw new Error('locked');
      files.set(to, files.get(from)!); files.delete(from);
    },
    async readdir() { return [...files.keys()].map(base); },
    async unlink(p: string) {
      for (const k of files.keys()) if (k === p || base(k) === base(p)) files.delete(k);
    },
  };
  return fsp;
}

const names = (fsp: ReturnType<typeof fakeFs>) => [...fsp.files.keys()].map((k) => k.split(/[\\/]/).pop()).sort();
const day = (d: string) => new Date(`${d}T09:00:00.000Z`);

describe('auto-backup writer', () => {
  it('writes the day\'s file through a temp file and leaves no temp behind', async () => {
    const fsp = fakeFs();
    const file = await writeBackupFile('/b', '{"version":4}', { fsp, now: day('2026-12-11') });
    expect(file.endsWith('kinrook-backup-2026-12-11.json')).toBe(true);
    expect(names(fsp)).toEqual(['kinrook-backup-2026-12-11.json']);
    expect(fsp.files.get(file)).toBe('{"version":4}');
  });

  it('keeps the previous good backup when the write fails part-way', async () => {
    const ok = fakeFs();
    await writeBackupFile('/b', '{"good":true}', { fsp: ok, now: day('2026-12-11') });
    const failing = fakeFs('writeFile');
    Object.assign(failing, { files: ok.files });
    await expect(writeBackupFile('/b', '{"newer":true}', { fsp: failing, now: day('2026-12-11') }))
      .rejects.toThrow('disk full');
    expect(names(failing)).toEqual(['kinrook-backup-2026-12-11.json']);
    expect([...failing.files.values()]).toEqual(['{"good":true}']);
  });

  it('removes its temp file when the rename fails', async () => {
    const fsp = fakeFs('rename');
    await expect(writeBackupFile('/b', '{}', { fsp, now: day('2026-12-11') })).rejects.toThrow('locked');
    expect(names(fsp)).toEqual([]);
  });

  it('refuses a payload over the size cap, and anything that is not a JSON object', async () => {
    expect(MAX_BACKUP_BYTES).toBe(200 * 1024 * 1024);
    const fsp = fakeFs();
    await expect(writeBackupFile('/b', `{"x":"${'a'.repeat(100)}"}`, { fsp, maxBytes: 50 }))
      .rejects.toThrow(/too large/);
    for (const bad of ['', 42, null, 'not json', '[1,2]']) {
      await expect(writeBackupFile('/b', bad, { fsp })).rejects.toThrow('Invalid backup payload');
    }
    expect(names(fsp)).toEqual([]);
  });

  it('keeps the newest backups and sweeps temp files a crash left behind', async () => {
    const fsp = fakeFs();
    fsp.files.set('/b/kinrook-backup-2026-12-01.json.tmp-99-1', '{');
    fsp.files.set('/b/unrelated.txt', 'keep me');
    for (const d of ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22']) {
      await writeBackupFile('/b', '{}', { fsp, now: day(d), maxBackups: 3 });
    }
    expect(names(fsp)).toEqual([
      'kinrook-backup-2026-11-08.json', 'kinrook-backup-2026-11-15.json',
      'kinrook-backup-2026-11-22.json', 'unrelated.txt',
    ]);
  });

  it('names the pre-import safety copy apart, so the day\'s weekly backup cannot overwrite it', async () => {
    const fsp = fakeFs();
    await writeBackupFile('/b', '{"family":"old"}', { fsp, now: day('2026-12-15'), label: 'before-import' });
    await writeBackupFile('/b', '{"family":"new"}', { fsp, now: day('2026-12-15') });
    expect(names(fsp)).toEqual([
      'kinrook-backup-2026-12-15-090000000-before-import.json', 'kinrook-backup-2026-12-15.json',
    ]);
    expect(fsp.files.get('/b/kinrook-backup-2026-12-15-090000000-before-import.json')).toBe('{"family":"old"}');
  });

  it('keeps every safety copy from the same day - a second import must not overwrite the first copy', async () => {
    // A parent imports the wrong file, then the right one: the first safety
    // copy is the only one that still holds their original family.
    const fsp = fakeFs();
    const first = await writeBackupFile('/b', '{"family":"original"}', {
      fsp, now: new Date('2026-12-15T09:00:00.000Z'), label: 'before-import',
    });
    const second = await writeBackupFile('/b', '{"family":"wrong-import"}', {
      fsp, now: new Date('2026-12-15T09:05:30.250Z'), label: 'before-import',
    });
    expect(first).not.toBe(second);
    expect(fsp.files.get(first)).toBe('{"family":"original"}');
    expect(fsp.files.get(second)).toBe('{"family":"wrong-import"}');
  });

  it('keeps weekly backups and safety copies under separate limits, so imports cannot push out weekly backups', async () => {
    const fsp = fakeFs();
    for (const d of ['2026-11-01', '2026-11-08', '2026-11-15']) {
      await writeBackupFile('/b', '{"weekly":true}', { fsp, now: day(d), maxBackups: 3 });
    }
    // Several imports in a row on one day, each with its safety copy.
    for (let i = 0; i < 6; i++) {
      await writeBackupFile('/b', `{"copy":${i}}`, {
        fsp, now: new Date(`2026-11-20T10:0${i}:00.000Z`), maxBackups: 3, label: 'before-import',
      });
    }
    const all = names(fsp);
    // Every weekly backup survives.
    expect(all.filter((n) => !n!.includes('before-import'))).toEqual([
      'kinrook-backup-2026-11-01.json', 'kinrook-backup-2026-11-08.json', 'kinrook-backup-2026-11-15.json',
    ]);
    // The newest safety copies are kept, up to their own limit.
    const copies = all.filter((n) => n!.includes('before-import'));
    expect(copies).toHaveLength(SAFETY_COPIES_KEPT);
    expect(copies.at(-1)).toBe('kinrook-backup-2026-11-20-100500000-before-import.json');
  });

  it('a weekly backup never prunes a safety copy', async () => {
    const fsp = fakeFs();
    await writeBackupFile('/b', '{"copy":1}', { fsp, now: day('2026-10-01'), maxBackups: 2, label: 'before-import' });
    for (const d of ['2026-11-01', '2026-11-08', '2026-11-15']) {
      await writeBackupFile('/b', '{}', { fsp, now: day(d), maxBackups: 2 });
    }
    expect(names(fsp)).toEqual([
      'kinrook-backup-2026-10-01-090000000-before-import.json',
      'kinrook-backup-2026-11-08.json', 'kinrook-backup-2026-11-15.json',
    ]);
  });

  it('refuses any label not on its list - the renderer is not trusted to name files', async () => {
    const fsp = fakeFs();
    for (const label of ['../../evil', 'before-import/../x', '', 'BEFORE-IMPORT', 42]) {
      await expect(writeBackupFile('/b', '{}', { fsp, label })).rejects.toThrow('Invalid backup label');
    }
    expect(names(fsp)).toEqual([]);
  });
});
