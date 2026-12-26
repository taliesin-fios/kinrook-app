/**
 * Build the Windows installer and the web zip from ONE dist/, then prove it.
 *
 * The drift this exists to stop: release/KinRook-Web.zip was produced by hand,
 * so nothing connected it to the dist/ that electron-builder embedded. Two
 * artifacts, one claimed provenance, no verification - the rule that Windows
 * and web stay at the same level was enforced by memory alone. On the last
 * release the zip's timestamp was over an hour later than the installer's,
 * which is a separate build, and it happened to match only by luck.
 *
 * So: build once, derive both, then re-hash both against a manifest of that
 * one build. Construction makes them identical; step 8 proves the
 * construction held rather than assuming it.
 *
 * Usage: npm run release
 */
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const RELEASE = join(ROOT, 'release');
const WEB_ZIP = join(RELEASE, 'KinRook-Web.zip');
const MANIFEST = join(RELEASE, 'build-manifest.json');

/**
 * Strings that must never reach a shipped bundle.
 *
 * The Pro dev-unlock shipped in production for months behind nothing but a
 * comment saying to remove it. Pro and the beta passcode gate are both gone
 * now (KinRook is free for any family); their strings stay listed so neither
 * can quietly come back. Any future dev-only control should be wrapped in
 * import.meta.env.DEV (which Vite folds away) and its label added here: this
 * is the check that the fold actually happened, which a unit test cannot make
 * because it never sees a built bundle.
 */
const FORBIDDEN_IN_BUNDLE = ['Unlock Pro (dev)', 'kinrook:beta-auth'];

function step(n, msg) {
  console.log(`\n[${n}/9] ${msg}`);
}

function run(cmd, args) {
  execFileSync(cmd, args, { stdio: 'inherit', shell: true, cwd: ROOT });
}

/** Every file under `dir`, as paths relative to it, with forward slashes. */
function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, base));
    else out.push(relative(base, full).split(sep).join('/'));
  }
  return out;
}

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function hashTree(dir) {
  const hashes = {};
  for (const rel of walk(dir)) hashes[rel] = hashFile(join(dir, rel));
  return hashes;
}

function fail(msg) {
  console.error(`\nRELEASE FAILED: ${msg}`);
  process.exit(1);
}

// ── 1-3: gates, then exactly one build ───────────────────────────────────────
step(1, 'Typecheck');
run('npm', ['run', 'typecheck']);

step(2, 'Tests');
run('npm', ['test']);

step(3, 'Build dist/ (once - everything below derives from this)');
run('npm', ['run', 'build']);

// ── 4: nothing dev-only may have survived ────────────────────────────────────
step(4, 'Scan the bundle for dev-only strings');
const bundleFiles = walk(DIST).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
for (const forbidden of FORBIDDEN_IN_BUNDLE) {
  for (const rel of bundleFiles) {
    if (readFileSync(join(DIST, rel), 'utf8').includes(forbidden)) {
      fail(`"${forbidden}" is present in dist/${rel}. A dev-only affordance is about to ship.`);
    }
  }
}
console.log(`  clean - checked ${bundleFiles.length} files for ${FORBIDDEN_IN_BUNDLE.length} strings`);

// ── 5: record what this one build produced ───────────────────────────────────
step(5, 'Hash dist/');
const distHashes = hashTree(DIST);
const commit = execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim();
const dirty = execSync('git status --porcelain', { cwd: ROOT }).toString().trim().length > 0;
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const manifest = {
  version,
  commit,
  dirty,
  builtAt: new Date().toISOString(),
  // Recorded because it is baked into the bundle at build time, so "which
  // relay was this built against" is not answerable from the artifact alone.
  icalRelayUrl: process.env.VITE_ICAL_RELAY_URL ?? null,
  // Same reason: which Google sign-in broker, if any, this build talks to.
  googleAuthUrl: process.env.VITE_GOOGLE_AUTH_URL ?? null,
  fileCount: Object.keys(distHashes).length,
  files: distHashes,
};
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
console.log(`  ${manifest.fileCount} files, version ${version}, commit ${commit.slice(0, 7)}${dirty ? ' (working tree dirty)' : ''}`);

// ── 6: web zip, from that dist/ ──────────────────────────────────────────────
step(6, 'Package release/KinRook-Web.zip');
if (existsSync(WEB_ZIP)) rmSync(WEB_ZIP);
// Compress-Archive rather than an `archiver` dependency: this script only ever
// runs on the Windows box that cuts releases, and a new dependency in the tree
// is a worse trade than a PowerShell call.
run('powershell', [
  '-NoProfile', '-Command',
  `Compress-Archive -Path '${join(DIST, '*')}' -DestinationPath '${WEB_ZIP}' -Force`,
]);

// ── 7: Windows installer, WITHOUT rebuilding ─────────────────────────────────
step(7, 'Package the Windows installer (no rebuild)');
// Deliberately electron-builder directly, not `npm run electron:build`, which
// would run `npm run build` again. A second build is exactly how the two
// artifacts come to differ.
run('npx', ['electron-builder', '--win', '--x64']);

// ── 8: prove the two artifacts carry the same bytes ──────────────────────────
step(8, 'Verify both artifacts against the manifest');

const embedded = join(RELEASE, 'win-unpacked', 'resources', 'dist');
if (!existsSync(embedded)) fail(`expected the installer's embedded dist at ${embedded}`);
const embeddedHashes = hashTree(embedded);

const mismatches = [];
for (const [rel, hash] of Object.entries(distHashes)) {
  if (!(rel in embeddedHashes)) mismatches.push(`missing from the installer: ${rel}`);
  else if (embeddedHashes[rel] !== hash) mismatches.push(`differs in the installer: ${rel}`);
}
for (const rel of Object.keys(embeddedHashes)) {
  if (!(rel in distHashes)) mismatches.push(`extra in the installer: ${rel}`);
}

// The zip is checked by entry name and size rather than by re-hashing: reading
// it back would need a zip library, and a name-and-size match against a zip
// built moments ago from this same dist/ is enough to catch the failure this
// guards against - a stale zip left over from an earlier build.
const zipList = execSync(
  `powershell -NoProfile -Command "Add-Type -A System.IO.Compression.FileSystem; ` +
  `[IO.Compression.ZipFile]::OpenRead('${WEB_ZIP}').Entries | ` +
  `Where-Object { $_.Length -gt 0 } | ForEach-Object { $_.FullName + '|' + $_.Length }"`,
  { cwd: ROOT }
).toString().trim().split(/\r?\n/).filter(Boolean);

const zipSizes = new Map(
  zipList.map((line) => {
    const [name, size] = line.split('|');
    return [name.split('\\').join('/'), Number(size)];
  })
);
for (const rel of Object.keys(distHashes)) {
  const actual = zipSizes.get(rel);
  const expected = statSync(join(DIST, rel)).size;
  if (actual === undefined) mismatches.push(`missing from the web zip: ${rel}`);
  else if (actual !== expected) mismatches.push(`differs in the web zip: ${rel}`);
}

if (mismatches.length > 0) {
  for (const m of mismatches.slice(0, 20)) console.error(`  - ${m}`);
  if (mismatches.length > 20) console.error(`  ... and ${mismatches.length - 20} more`);
  fail('the Windows and web artifacts are NOT the same build.');
}

// ── 9 ────────────────────────────────────────────────────────────────────────
step(9, 'Done');
console.log(`
  version       ${version}
  commit        ${commit.slice(0, 7)}${dirty ? '  (working tree dirty)' : ''}
  relay         ${manifest.icalRelayUrl ?? '(none configured)'}
  dist files    ${manifest.fileCount}

  web and Windows verified identical.
`);
