/**
 * Conversions between the photo formats KinRook meets:
 *
 * - a data-URL (`data:image/jpeg;base64,...`): what compressImage produces,
 *   what an <img> shows, and how backups v1 to v3 stored photos inline;
 * - raw bytes: how database v4 stores them (PhotoRecord), a quarter smaller;
 * - bare base64: how backup v4 carries them, since JSON cannot hold bytes.
 *
 * No DB or DOM imports, so the upgrade code in indexedDB.ts can use it.
 */
import type { PhotoRecord } from '../types';

const DATA_URL = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]*)$/i;

export function base64ToBytes(b64: string): ArrayBuffer {
  const bin = atob(b64.replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function bytesToBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let bin = '';
  // Chunked: String.fromCharCode(...view) overflows the stack on large input.
  for (let i = 0; i < view.length; i += 0x8000) {
    bin += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** A PhotoRecord from a base64 data-URL, or null if it is not one. */
export function photoFromDataUrl(id: string, dataUrl: string, createdAt: string): PhotoRecord | null {
  const m = DATA_URL.exec(dataUrl);
  if (!m) return null;
  try {
    return { id, mime: m[1].toLowerCase(), bytes: base64ToBytes(m[2]), createdAt };
  } catch {
    return null;
  }
}

/** The data-URL an <img> can show for a stored photo. */
export function photoToDataUrl(photo: Pick<PhotoRecord, 'mime' | 'bytes'>): string {
  return `data:${photo.mime};base64,${bytesToBase64(photo.bytes)}`;
}
