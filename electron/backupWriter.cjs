'use strict';

/**
 * KinRook - the weekly auto-backup writer (audit C18).
 *
 * The renderer sends the whole export as one JSON string over IPC. Before
 * this module, main.cjs wrote it with synchronous fs calls on the main
 * thread, with no size limit, straight over the day's file. With photo proof
 * free (audit P8) a backup can be tens of MB, so:
 *
 * - Async writes (fs.promises): a big backup no longer freezes the window.
 * - A size cap: a runaway or hostile payload cannot fill the disk.
 * - Temp file, then rename: a crash or power cut mid-write leaves the
 *   previous good backup in place instead of a truncated file. rename()
 *   replaces the target atomically on the same volume, Windows included.
 *
 * Kept free of Electron imports so tests/electronBackupWriter.test.ts can
 * drive it with a fake fs.
 */
const path = require('path');

const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_BACKUPS = 8;
/**
 * Pre-import safety copies kept, counted apart from the weekly backups: a run
 * of imports must not push out the weekly history, and a weekly backup must
 * not push out the copy that holds the family as it was before an import.
 */
const SAFETY_COPIES_KEPT = 5;
const PREFIX = 'kinrook-backup-';
const SUFFIX = '.json';
const TMP_MARK = '.tmp-';
/**
 * Labels a caller may add to a file name. A fixed list, not a pattern: the
 * label comes from the renderer, which this module does not trust.
 * 'before-import' is the safety copy taken just before an import replaces
 * the family, named apart (with its time) so neither the next weekly backup
 * nor a second import the same day can overwrite it.
 */
const LABELS = new Set(['before-import']);

/**
 * Write one backup into `dir` and prune old ones. Resolves to the file path.
 *
 * @param {string} dir
 * @param {unknown} json   the renderer's payload; must be a non-empty JSON object string
 * @param {{ now?: Date, maxBytes?: number, maxBackups?: number, fsp?: any, label?: unknown }} [opts]
 */
async function writeBackupFile(dir, json, opts = {}) {
  const now = opts.now ?? new Date();
  const maxBytes = opts.maxBytes ?? MAX_BACKUP_BYTES;
  const maxBackups = opts.maxBackups ?? DEFAULT_MAX_BACKUPS;
  const fsp = opts.fsp ?? require('fs').promises;

  if (typeof json !== 'string' || json.length === 0 || json.trimStart()[0] !== '{') {
    throw new Error('Invalid backup payload');
  }
  if (opts.label !== undefined && !LABELS.has(opts.label)) {
    throw new Error('Invalid backup label');
  }
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > maxBytes) {
    throw new Error(`Backup is too large (${Math.round(bytes / 1048576)} MB). Export it by hand without photos, or keep photos for less time.`);
  }

  await fsp.mkdir(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 10); // YYYY-MM-DD
  // A labelled copy also carries the UTC time (HHMMSSmmm): two imports on one
  // day must each keep their own safety copy, not overwrite the first.
  const tag = opts.label === undefined
    ? ''
    : `-${now.toISOString().slice(11, 23).replace(/[:.]/g, '')}-${opts.label}`;
  const file = path.join(dir, `${PREFIX}${stamp}${tag}${SUFFIX}`);
  const tmp = `${file}${TMP_MARK}${process.pid}-${now.getTime()}`;
  try {
    await fsp.writeFile(tmp, json, 'utf8');
    await fsp.rename(tmp, file);
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }

  // Prune: weekly backups beyond maxBackups and safety copies beyond
  // SAFETY_COPIES_KEPT, each set on its own (names sort by date and time),
  // and any temp file a crash left behind.
  const names = await fsp.readdir(dir);
  const finished = names.filter((f) => f.startsWith(PREFIX) && f.endsWith(SUFFIX) && !f.includes(TMP_MARK));
  const isLabelled = (f) => [...LABELS].some((l) => f.endsWith(`-${l}${SUFFIX}`));
  const weekly = finished.filter((f) => !isLabelled(f)).sort();
  const copies = finished.filter(isLabelled).sort();
  const stale = names.filter((f) => f.startsWith(PREFIX) && f.includes(TMP_MARK));
  const oldest = (list, keep) => list.slice(0, Math.max(0, list.length - keep));
  const doomed = [...stale, ...oldest(weekly, maxBackups), ...oldest(copies, SAFETY_COPIES_KEPT)];
  for (const f of doomed) await fsp.unlink(path.join(dir, f)).catch(() => {});

  return file;
}

module.exports = { writeBackupFile, MAX_BACKUP_BYTES, DEFAULT_MAX_BACKUPS, SAFETY_COPIES_KEPT };
