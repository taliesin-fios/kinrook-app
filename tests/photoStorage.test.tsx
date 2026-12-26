/**
 * Photo proof in its own store (database v4, backup v4) - audit P8.
 *
 * Covers the four promises the change makes:
 *   1. Upgrading a real v3 database moves every inline photo into the photos
 *      store, as bytes, and keeps every chore row.
 *   2. Photos are loaded only when shown, and a legacy inline photo still
 *      shows.
 *   3. Backup v4 carries photos (or leaves them out on request), and v1 to v3
 *      files with inline photos still import.
 *   4. Retention removes old and orphaned photos, and by default removes
 *      nothing.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { deleteDB, openDB } from 'idb';
import {
  dbGetAll, dbPut, photoGet, photoGetAll, photoPut, photoStats,
  __resetDbSingleton, DB_VERSION,
} from '../src/db/indexedDB';
import {
  base64ToBytes, bytesToBase64, photoFromDataUrl, photoToDataUrl,
} from '../src/lib/photoBytes';
import {
  assertValidBackup, buildBackupPayload, restoreBackupPayload, BACKUP_VERSION,
  SUPPORTED_BACKUP_VERSIONS,
} from '../src/lib/backup';
import {
  prunePhotos, PHOTO_ORPHAN_GRACE_MS, retentionCutoff, savePhotoRetentionDays, loadPhotoRetentionDays,
  parsePhotoRetention, DEFAULT_PHOTO_RETENTION_DAYS,
} from '../src/lib/photoPrefs';
import { ProofPhoto } from '../src/components/shared/ProofPhoto';
import type { ChoreInstance, FamilyMember } from '../src/types';

const DB_NAME = 'kinrook';
const JPEG_A = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
const JPEG_B = 'data:image/jpeg;base64,/9j/2wBDAAgGBgcGBQ==';

function member(id: string): FamilyMember {
  return { id, name: id, role: 'child', color: '#000', icon: '🙂', createdAt: '2026-01-01T00:00:00.000Z' } as FamilyMember;
}

function instance(id: string, extra: Partial<ChoreInstance> = {}): ChoreInstance {
  return {
    id, choreId: 'c1', dueDate: '2026-11-01', assigneeId: 'm1',
    status: 'done', completedAt: '2026-11-01T17:00:00.000Z',
    pointValue: 10, approvalRequired: false, ...extra,
  } as ChoreInstance;
}

async function fresh(): Promise<void> {
  __resetDbSingleton();
  await deleteDB(DB_NAME);
}

describe('photo byte conversions', () => {
  it('round-trips a data-URL through bytes and back', () => {
    const p = photoFromDataUrl('i1', JPEG_A, '2026-11-01T00:00:00.000Z');
    expect(p).not.toBeNull();
    expect(p!.mime).toBe('image/jpeg');
    expect(photoToDataUrl(p!)).toBe(JPEG_A);
  });

  it('stores fewer bytes than the base64 text it came from', () => {
    const b64 = 'A'.repeat(4000);
    expect(base64ToBytes(b64).byteLength).toBe(3000);
    expect(bytesToBase64(base64ToBytes(b64))).toBe(b64);
  });

  it('refuses anything that is not a base64 data-URL', () => {
    expect(photoFromDataUrl('i1', 'https://example.com/a.jpg', 'x')).toBeNull();
    expect(photoFromDataUrl('i1', 'data:image/jpeg,raw', 'x')).toBeNull();
  });
});

describe('v3 -> v4 migration (photos move out of choreInstances)', () => {
  beforeEach(fresh);

  it('moves every inline photo into the photos store and keeps every row', async () => {
    expect(DB_VERSION).toBe(4);
    const V3_STORES = [
      'familyMembers', 'calendarSources', 'events', 'chores', 'choreInstances',
      'rewards', 'rewardRedemptions', 'routines', 'gameTimeEntries', 'gameSessions',
    ];
    const v3 = await openDB(DB_NAME, 3, {
      upgrade(u) {
        for (const name of V3_STORES) u.createObjectStore(name, { keyPath: 'id' });
        u.createObjectStore('appConfig');
      },
    });
    await v3.put('familyMembers', member('m1'));
    await v3.put('choreInstances', instance('with-photo', { photoDataUrl: JPEG_A }));
    await v3.put('choreInstances', instance('no-photo'));
    await v3.put('choreInstances', instance('odd-photo', { photoDataUrl: 'not-a-data-url' }));
    await v3.put('appConfig', 'grove', 'uiTheme');
    v3.close();

    __resetDbSingleton();
    const rows = await dbGetAll('choreInstances');
    expect(rows).toHaveLength(3);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));

    expect(byId['with-photo'].photoDataUrl).toBeUndefined();
    expect(byId['with-photo'].hasPhoto).toBe(true);
    expect(byId['with-photo'].pointValue).toBe(10);
    const moved = await photoGet('with-photo');
    expect(moved && photoToDataUrl(moved)).toBe(JPEG_A);
    expect(moved?.createdAt).toBe('2026-11-01T17:00:00.000Z');

    expect(byId['no-photo'].hasPhoto).toBeUndefined();
    // Not a data-URL: left inline rather than dropped.
    expect(byId['odd-photo'].photoDataUrl).toBe('not-a-data-url');
    expect(await photoGetAll()).toHaveLength(1);
    expect(await dbGetAll('familyMembers')).toHaveLength(1);
  });
});

describe('ProofPhoto loads a photo only when shown', () => {
  beforeEach(fresh);

  it('shows the stored photo for an instance with hasPhoto', async () => {
    await photoPut(photoFromDataUrl('i1', JPEG_A, '2026-11-01T00:00:00.000Z')!);
    render(<ProofPhoto instance={{ id: 'i1', hasPhoto: true }} alt="Photo proof" size={56} />);
    const img = await screen.findByTestId('proof-photo');
    expect(img.getAttribute('src')).toBe(JPEG_A);
  });

  it('shows the new photo after a retake', async () => {
    await photoPut(photoFromDataUrl('i1', JPEG_A, '2026-11-01T00:00:00.000Z')!);
    const { rerender } = render(<ProofPhoto instance={{ id: 'i1', hasPhoto: true, photoTakenAt: '2026-11-01T00:00:00.000Z' }} alt="Photo proof" size={56} />);
    expect((await screen.findByTestId('proof-photo')).getAttribute('src')).toBe(JPEG_A);

    await photoPut(photoFromDataUrl('i1', JPEG_B, '2026-11-01T00:01:00.000Z')!);
    rerender(<ProofPhoto instance={{ id: 'i1', hasPhoto: true, photoTakenAt: '2026-11-01T00:01:00.000Z' }} alt="Photo proof" size={56} />);
    await waitFor(() => expect(screen.getByTestId('proof-photo').getAttribute('src')).toBe(JPEG_B));
  });

  it('shows nothing when the photo is gone (for example, expired)', async () => {
    const { container } = render(<ProofPhoto instance={{ id: 'gone', hasPhoto: true }} alt="x" size={56} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows nothing, and reads nothing, for an instance without a photo', () => {
    const { container } = render(<ProofPhoto instance={{ id: 'i2' }} alt="x" size={56} />);
    expect(container.querySelector('img')).toBeNull();
  });

  it('still shows a legacy inline photo', () => {
    render(<ProofPhoto instance={{ id: 'i3', photoDataUrl: JPEG_B }} alt="x" size={56} />);
    expect(screen.getByTestId('proof-photo').getAttribute('src')).toBe(JPEG_B);
  });
});

describe('backup v4 and photos', () => {
  beforeEach(fresh);

  async function seed(): Promise<void> {
    await dbPut('familyMembers', member('m1'));
    await dbPut('choreInstances', instance('i1', { hasPhoto: true }));
    await dbPut('choreInstances', instance('i2'));
    await photoPut(photoFromDataUrl('i1', JPEG_A, '2026-11-01T17:00:00.000Z')!);
  }

  it('writes version 4 and can read every version back to 1', () => {
    expect(BACKUP_VERSION).toBe(4);
    expect(SUPPORTED_BACKUP_VERSIONS).toEqual([1, 2, 3, 4]);
  });

  it('carries photos as base64 and restores them as bytes', async () => {
    await seed();
    const payload = await buildBackupPayload();
    expect(payload.photosIncluded).toBe(true);
    expect(payload.photos).toEqual([
      { id: 'i1', mime: 'image/jpeg', data: JPEG_A.split(',')[1], createdAt: '2026-11-01T17:00:00.000Z' },
    ]);
    // The file is JSON: it must survive a stringify round trip intact.
    const reparsed = assertValidBackup(JSON.parse(JSON.stringify(payload)));

    await fresh();
    await restoreBackupPayload(reparsed);
    const restored = await photoGet('i1');
    expect(restored && photoToDataUrl(restored)).toBe(JPEG_A);
    expect((await dbGetAll('choreInstances')).find((i) => i.id === 'i1')?.hasPhoto).toBe(true);
  });

  it('leaves photos out on request, and clears hasPhoto so nothing looks for one', async () => {
    await seed();
    const payload = await buildBackupPayload({ includePhotos: false });
    expect(payload.photosIncluded).toBe(false);
    expect(payload.photos).toEqual([]);
    const rows = payload.choreInstances as ChoreInstance[];
    expect(rows.find((i) => i.id === 'i1')?.hasPhoto).toBeUndefined();
  });

  it('imports a v3 file with inline photos into the photos store', async () => {
    const v3File = {
      version: 3,
      familyMembers: [member('m1')],
      choreInstances: [instance('old', { photoDataUrl: JPEG_B }), instance('plain')],
    };
    await restoreBackupPayload(assertValidBackup(v3File));
    const rows = await dbGetAll('choreInstances');
    const old = rows.find((i) => i.id === 'old')!;
    expect(old.photoDataUrl).toBeUndefined();
    expect(old.hasPhoto).toBe(true);
    const photo = await photoGet('old');
    expect(photo && photoToDataUrl(photo)).toBe(JPEG_B);
  });

  it('imports a v1 file (no photos list, no newer tables)', async () => {
    await restoreBackupPayload(assertValidBackup({
      version: 1, familyMembers: [member('m1')], choreInstances: [instance('a')],
    }));
    expect(await dbGetAll('choreInstances')).toHaveLength(1);
    expect(await photoGetAll()).toEqual([]);
  });

  it("replaces the old family's photos on restore", async () => {
    await seed();
    await restoreBackupPayload(assertValidBackup({ version: 4, familyMembers: [member('m2')], photos: [] }));
    expect(await photoGetAll()).toEqual([]);
  });

  it('rejects a file whose photos list is malformed', () => {
    expect(() => assertValidBackup({ version: 4, familyMembers: [], photos: [{ id: 'x' }] }))
      .toThrow('Not a valid KinRook backup file.');
    expect(() => assertValidBackup({ version: 4, familyMembers: [], photos: 'nope' }))
      .toThrow('Not a valid KinRook backup file.');
  });

  it('carries the retention setting with the family settings', async () => {
    await savePhotoRetentionDays(90);
    const payload = await buildBackupPayload();
    expect((payload.config as Record<string, string>).photoRetentionDays).toBe('90');
  });
});

describe('photo retention', () => {
  beforeEach(fresh);

  const NOW = new Date('2026-12-11T12:00:00.000Z');

  async function seedAges(): Promise<void> {
    for (const [id, iso] of [
      ['recent', '2026-12-01T00:00:00.000Z'],
      ['old',    '2026-08-01T00:00:00.000Z'],
    ] as const) {
      await dbPut('choreInstances', instance(id, { hasPhoto: true }));
      await photoPut(photoFromDataUrl(id, JPEG_A, iso)!);
    }
    // A photo whose chore instance was deleted.
    await photoPut(photoFromDataUrl('orphan', JPEG_A, '2026-12-10T00:00:00.000Z')!);
  }

  it('keeps every photo by default, removing only orphans', async () => {
    expect(DEFAULT_PHOTO_RETENTION_DAYS).toBe(0);
    expect(await loadPhotoRetentionDays()).toBe(0);
    await seedAges();
    expect(await prunePhotos(NOW)).toBe(1);
    expect((await photoGetAll()).map((p) => p.id).sort()).toEqual(['old', 'recent']);
  });

  it('keeps a photo still waiting for approval past the retention period', async () => {
    await dbPut('choreInstances', instance('waiting', { hasPhoto: true, approvalRequired: true }));
    await photoPut(photoFromDataUrl('waiting', JPEG_A, '2026-06-01T00:00:00.000Z')!);
    await dbPut('choreInstances', instance('approved', { hasPhoto: true, approvalRequired: true, approvedAt: '2026-06-02T00:00:00.000Z' }));
    await photoPut(photoFromDataUrl('approved', JPEG_A, '2026-06-01T00:00:00.000Z')!);
    await savePhotoRetentionDays(30);
    expect(await prunePhotos(NOW)).toBe(1);
    expect((await photoGetAll()).map((p) => p.id)).toEqual(['waiting']);
  });

  it('does not treat a photo taken in the last few minutes as an orphan', async () => {
    // Saved just before its chore instance is written: no instance yet.
    const justNow = new Date(NOW.getTime() - 60_000).toISOString();
    await photoPut(photoFromDataUrl('in-flight', JPEG_A, justNow)!);
    const stale = new Date(NOW.getTime() - PHOTO_ORPHAN_GRACE_MS - 60_000).toISOString();
    await photoPut(photoFromDataUrl('true-orphan', JPEG_A, stale)!);
    expect(await prunePhotos(NOW)).toBe(1);
    expect((await photoGetAll()).map((p) => p.id)).toEqual(['in-flight']);
  });

  it('removes photos older than the chosen period and keeps the chore rows', async () => {
    await seedAges();
    await savePhotoRetentionDays(30);
    expect(await prunePhotos(NOW)).toBe(2);
    expect((await photoGetAll()).map((p) => p.id)).toEqual(['recent']);
    expect(await dbGetAll('choreInstances')).toHaveLength(2);
    expect(await photoStats()).toEqual({ count: 1, bytes: base64ToBytes(JPEG_A.split(',')[1]).byteLength });
  });

  it('reads only the offered periods, and treats anything else as the default', () => {
    expect(parsePhotoRetention('90')).toBe(90);
    expect(parsePhotoRetention('45')).toBe(0);
    expect(parsePhotoRetention('')).toBe(0);
    expect(parsePhotoRetention(undefined)).toBe(0);
    expect(retentionCutoff(0, NOW)).toBeUndefined();
    expect(retentionCutoff(30, NOW)).toBe('2026-11-11T12:00:00.000Z');
  });
});

describe('ProofPhoto waits for a slow read without flashing', () => {
  beforeEach(fresh);
  it('renders the photo once the read resolves', async () => {
    await photoPut(photoFromDataUrl('slow', JPEG_B, '2026-11-01T00:00:00.000Z')!);
    const { container } = render(<ProofPhoto instance={{ id: 'slow', hasPhoto: true }} alt="x" size={48} />);
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
  });
});

describe('Admin photo proof settings', () => {
  beforeEach(fresh);

  it('describes usage in plain words', async () => {
    const { formatPhotoUsage } = await import('../src/lib/photoPrefs');
    expect(formatPhotoUsage(0, 0)).toBe('No photos stored.');
    expect(formatPhotoUsage(1, 20_000)).toBe('1 photo stored, 20 KB.');
    expect(formatPhotoUsage(1200, 30 * 1024 * 1024)).toBe('1200 photos stored, 30.0 MB.');
  });

  it('shows what is stored and saves a new retention period', async () => {
    const { PhotoStorageSettings } = await import('../src/components/settings/PhotoStorageSettings');
    const { fireEvent } = await import('@testing-library/react');
    await photoPut(photoFromDataUrl('i1', JPEG_A, '2026-11-01T00:00:00.000Z')!);
    render(<PhotoStorageSettings />);
    await screen.findByText(/1 photo stored/);
    expect(screen.getByRole('radio', { name: 'Forever' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(async () => expect(await loadPhotoRetentionDays()).toBe(90));
    expect(screen.getByText(/Older photos are deleted/)).toBeTruthy();
  });
});
