/**
 * photo - helpers for capturing and compressing photo-proof images.
 *
 * Images are compressed aggressively (max 320 px wide, 70 % JPEG quality)
 * so each stays well under 30 KB, then stored as bytes in the `photos` store
 * (database v4), keyed by the chore instance they prove. They are loaded only
 * when shown - see components/shared/ProofPhoto.tsx.
 *
 * Usage:
 *   const dataUrl = await compressImage(file);   // from <input type="file">
 */

import { photoPut, photoDelete } from '../db/indexedDB';
import { photoFromDataUrl } from './photoBytes';

export const PHOTO_MAX_DIM   = 320;   // px - longest edge of the stored image
export const PHOTO_QUALITY   = 0.70;  // JPEG quality (0–1)

/**
 * Compress a File/Blob from a camera or file-picker to a small JPEG
 * data-URL suitable for IndexedDB storage.  Preserves aspect ratio.
 */
export async function compressImage(
  file: File | Blob,
  maxDim  = PHOTO_MAX_DIM,
  quality = PHOTO_QUALITY,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width  * scale);
      const h = Math.round(img.height * scale);

      const canvas = document.createElement('canvas');
      canvas.width  = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('Canvas not supported')); return; }

      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image failed to load'));
    };

    img.src = url;
  });
}

// ─── Storage (database v4) ────────────────────────────────────────────────────


/**
 * Store a compressed photo for a chore instance. The caller marks the
 * instance `hasPhoto: true`. Throws if `dataUrl` is not a base64 data-URL.
 */
export async function savePhotoForInstance(instanceId: string, dataUrl: string, takenAt = new Date().toISOString()): Promise<void> {
  const photo = photoFromDataUrl(instanceId, dataUrl, takenAt);
  if (!photo) throw new Error('Not a photo.');
  await photoPut(photo);
}

/** Remove an instance's photo, if it has one. Never throws. */
export async function removePhotoForInstance(instanceId: string): Promise<void> {
  try { await photoDelete(instanceId); } catch { /* nothing to remove, or DB gone */ }
}
