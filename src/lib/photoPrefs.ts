/**
 * How long photo proof is kept (audit P8).
 *
 * Photos are the only part of a family's data that grows quickly: at one
 * photo per child per day the database went from 5 MB to 48 MB over two
 * years. A retention period bounds that. Old photos are removed when KinRook
 * starts; the chore history they belonged to stays.
 *
 * The default is "keep forever" so this change deletes nothing a family
 * already has. Whether to ship a shorter default (for example 90 days) is
 * left to the owner.
 */
import { configGet, configSet, dbGetAll, photoPrune } from '../db/indexedDB';
import { describeInstance } from './choreStatus';

export const PHOTO_RETENTION_KEY = 'photoRetentionDays';

/** 0 means keep forever. */
export const PHOTO_RETENTION_OPTIONS = [0, 30, 90, 365] as const;
export type PhotoRetentionDays = (typeof PHOTO_RETENTION_OPTIONS)[number];
export const DEFAULT_PHOTO_RETENTION_DAYS: PhotoRetentionDays = 0;

export function parsePhotoRetention(raw: string | undefined): PhotoRetentionDays {
  const n = Number(raw);
  return (PHOTO_RETENTION_OPTIONS as readonly number[]).includes(n) && raw?.trim() !== ''
    ? n as PhotoRetentionDays
    : DEFAULT_PHOTO_RETENTION_DAYS;
}

export async function loadPhotoRetentionDays(): Promise<PhotoRetentionDays> {
  return parsePhotoRetention(await configGet(PHOTO_RETENTION_KEY));
}

export async function savePhotoRetentionDays(days: PhotoRetentionDays): Promise<void> {
  await configSet(PHOTO_RETENTION_KEY, String(days));
}

/** The ISO time before which photos are removed, or undefined to keep all. */
export function retentionCutoff(days: number, now: Date = new Date()): string | undefined {
  if (days <= 0) return undefined;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Remove photos older than the retention period and photos whose chore
 * instance no longer exists. Returns how many were removed. Never throws:
 * a failed sweep is retried at the next start.
 */
/** A photo younger than this is never removed as an orphan (see photoPrune). */
export const PHOTO_ORPHAN_GRACE_MS = 10 * 60 * 1000;

export async function prunePhotos(now: Date = new Date()): Promise<number> {
  try {
    const days = await loadPhotoRetentionDays();
    const instances = await dbGetAll('choreInstances');
    const chores = await dbGetAll('chores');
    const live = new Set(instances.map((i) => i.id));
    // A photo a grown-up has not looked at yet is evidence, not history:
    // keep it whatever the retention period until the chore is approved.
    const awaiting = new Set(
      instances.filter((i) => describeInstance(i, chores).awaitingApproval).map((i) => i.id),
    );
    const orphanGraceIso = new Date(now.getTime() - PHOTO_ORPHAN_GRACE_MS).toISOString();
    return await photoPrune(retentionCutoff(days, now), live, { keepIds: awaiting, orphanGraceIso });
  } catch (err) {
    console.warn('Photo clean-up failed (will retry next start):', err);
    return 0;
  }
}

/** "12 photos stored, 340 KB." for the Admin photo section. */
export function formatPhotoUsage(count: number, bytes: number): string {
  if (count === 0) return 'No photos stored.';
  const size = bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${count} ${count === 1 ? 'photo' : 'photos'} stored, ${size}.`;
}
