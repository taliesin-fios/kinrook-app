# KinRook Troubleshooting & Packaging Notes

Living document. Add an entry whenever a shipped bug is diagnosed, so fixes
and their reasoning survive between sessions.

---

## Black screen on launch (Windows desktop app) — FIXED 2026-08-28

**Symptom:** KinRook.exe opens a fullscreen window that stays black (the app
background is `#0e1118`, so "black" = the HTML shell loaded but React never
painted — or the GPU never composited). Seen on the Surface Pro 6 (Windows 11,
Intel UHD 620). Previously only "documented around" in the Transfer Guide PDF
("wait 5 seconds, close and reopen").

**Root causes found (all four were real; all fixed in `electron/main.cjs`,
`src/App.tsx`, `src/main.tsx`, `index.html` on 2026-08-28):**

1. **GPU compositing** — Electron 42 + older Intel iGPUs (UHD 620) can render
   a permanently black window with hardware acceleration on. Fix:
   `app.disableHardwareAcceleration()` at the top of `electron/main.cjs`
   (kiosk UI; software rendering is unnoticeable) plus
   `backgroundColor: '#0e1118'` on the BrowserWindow.
2. **Port 4173 hijack** — main.cjs served `dist` on fixed port 4173 and
   treated `EADDRINUSE` as *success*, then loaded whatever process owned the
   port (an old KINROOK_SETUP.md flow auto-started `npm run preview` — also
   4173 — at login on the Surface Pro). Fix: `EADDRINUSE` now shows an error
   dialog and quits; `app.requestSingleInstanceLock()` prevents KinRook
   racing itself. **Port 4173 must stay fixed**: IndexedDB/localStorage are
   scoped to `http://localhost:4173` — changing the port orphans family data.
3. **Stale service worker** — the PWA service worker also installed inside
   Electron; after an app update its precached `index.html` requested asset
   hashes that no longer existed, and the SPA fallback served HTML as
   `text/html` for those `.js` URLs → module MIME rejection → empty page,
   persisting across relaunches. Fix: Electron's server now 404s `/sw.js`,
   serves a no-op `/registerSW.js`, and clears `serviceworkers` +
   `cachestorage` at startup (never `indexeddb`/`localstorage` — family
   data). The SPA fallback only applies to extensionless navigation paths;
   missing assets now 404 loudly.
4. **Unrecoverable boot** — `boot().catch(console.error)` in `src/App.tsx`
   with the run-once guard set before any `await`: any IndexedDB failure left
   "Loading KinRook…" forever. Fix: boot errors now render a visible error
   screen with a **Try again** button; a top-level ErrorBoundary in
   `src/main.tsx` catches render crashes; `index.html` carries static
   fallback text that reveals itself after 8 s if the bundle never runs.

**External suspect — antivirus:** KinRook.exe is a large **unsigned**
Electron binary; AV heuristics sometimes quarantine it or its support files
(false positives like `Wacatac`/`Generic.*` are common for unsigned Electron
apps). The app now checks `resources/dist/index.html` exists at startup and
shows a dialog naming the missing path if AV removed files. Every silent
failure path now produces a **named error dialog** instead of a black
window — if a black screen ever recurs, the dialog text identifies the cause.

**On-device diagnosis (2 minutes):**
1. AV quarantine: Windows Security → Protection history (or the installed
   AV's quarantine). Restore any KinRook files; add an exclusion for
   `C:\KinRook\`.
2. Run `KinRook-Diagnose.bat` — kept in `release/`, **no longer shipped in
   the ZIP** (2026-09-05). Copy it next to `KinRook.exe` by hand when needed:
   checks files, port 4173, Mark-of-the-Web, and launches with console output
   visible.
3. GPU sanity check (should no longer matter, but conclusive):
   `KinRook.exe --disable-gpu` from cmd.

**Long-term fix for AV/SmartScreen friction:** a code-signing certificate.

---

## Blank page on the web version (Cloudflare Pages)

Since 2026-11-03 the web version deploys itself: Cloudflare Pages project
`kinrook` (https://kinrook.pages.dev) is connected to the project's GitHub
repository and builds every push to `master` (`npm run build` → `dist`, `NODE_VERSION=24`).
If it is blank, check that deploy's build log in the Cloudflare dashboard
(Workers & Pages → kinrook → Deployments) before anything else.

If you ever fall back to a manual Direct Upload: drag the **unzipped folder**
(with `assets/` subdir intact) — NOT the zip and NOT individual files. Missing
assets + `_redirects` SPA rewrite = index.html served for JS/CSS URLs = blank
page.

Also fixed 2026-08-28: the service worker precached `index.html`
**cache-first** (the intended NetworkFirst rule was dead code because
vite-plugin-pwa's default `navigateFallback` route was registered first), so
after each deploy a device could load a stale shell referencing deleted asset
hashes. `vite.config.ts` now sets `workbox.navigateFallback: null`; verify
after any PWA-config change that built `dist/sw.js` contains `NetworkFirst`
and **no** `createHandlerBoundToURL`/`NavigationRoute`.

---

## PIN pad does nothing (web, LAN hosting)

`crypto.subtle` (PIN hashing) only exists on HTTPS or `localhost`. On a
plain-HTTP LAN address (KINROOK_HOSTING_GUIDE.md Option B) the PIN pad used
to silently eat taps; it now shows "The PIN needs a secure connection…".
Google sign-in and Add-to-Home-Screen are also unavailable there. Fix
properly with HTTPS (local Caddy cert) or use `localhost` per device.

---

## Windows packaging rules (recap)

> **Corrected 2026-09-05.** The old rule here said the winCodeSign symlink
> failure was expected and should not be debugged. **That was wrong, and it
> was the direct cause of the Avast `IDP.Generic` quarantine** — see
> "Avast IDP.Generic quarantine" below. Do not reinstate it.

1. `npm run electron:build` now runs to completion and emits both artifacts.
   If it ever fails again at `winCodeSign` extraction ("Cannot create
   symbolic link"), **fix it — do not ship past it.** See the fix below.
2. Artifacts are produced by electron-builder; **there is no manual zip step
   any more.** `release/KinRook-Windows.zip` (unzip-and-run) and
   `release/KinRook-Windows.exe` (NSIS installer) both come out of the build.
3. `KinRook-Diagnose.bat` is **no longer shipped** inside the ZIP. A .bat that
   invokes PowerShell and then launches an unsigned .exe is a recognisable
   malware shape and raised the archive's heuristic score; `electron/main.cjs`
   already reports the same conditions through real dialogs. The file stays in
   `release/` — copy it to a specific machine by hand if one misbehaves.
4. Never ship the old root `kinrook-dist.zip` (deleted 2026-08-28 — it was a
   stale June build tracked in git by mistake).
5. Never re-enable the `portable` win target. electron-builder's `portable`
   is a self-extracting stub that unpacks to `%TEMP%` and executes from there
   — the strongest AV heuristic trigger it can produce.
6. Transfer guide PDF: regenerate with `python build/make_pdf.py` after
   changing its content.

## Icon pipeline (2026-09-05)

**Sources of truth (see `BRAND.md`):** `build/logo/raven-tile.png` (the
textured linocut tile, used at 64 px and up) and the flat trace
`build/logo/mark-tile.svg` / `mark-tile-small.svg` (used below 64 px, the
small one at 32 px and under), with `mark-glyph.svg` as the bird alone.
To change the logo, replace those files and run:

```bash
python scripts/gen-icons.py
```

That regenerates every derived asset:

- **Web:** `public/favicon.svg`, `public/icon-192.svg`, `apple-touch-icon.png`
  (180, full-bleed), `icon-192.png`, `icon-512.png` and `icon-maskable-512.png`.
- **Windows:** `build/icon.png` (1024) and `build/icon.ico`.
- **Android:** every launcher icon (`ic_launcher`, `_round`, `_foreground`)
  and `splash.png`.

Then rebuild. It finds Edge, Chrome or Chromium on Windows, macOS or Linux;
set `KINROOK_CHROME` to choose one.

Notes on why it is built this way:

- **`build/icon.ico` is multi-resolution** (16/24/32/48/64/128/256) and
  `build.win.icon` points at it. Windows picks per-context artwork instead of
  downscaling one PNG, which is what made the 32 px taskbar icon weak before.
- **No `sharp`.** The npm tree has a pre-existing peer conflict --
  `vite-plugin-pwa@1.2.0` declares `vite ^3-^7`, the project is on `vite@8` --
  so `npm i <anything>` fails without `--legacy-peer-deps`. The generator
  rasterises with headless Edge/Chrome instead and downsamples with Pillow.
- **Chromium cannot make windows smaller than roughly 100 px** and hangs if
  asked, so the SVG is rendered once at 1024 and every smaller size is a
  Lanczos downsample. Do not try to rasterise 16 px directly.
- The old `scripts/gen-icons.mjs` produced cropped PWA icons (the mark bled
  off all four edges, losing the rounded card). Replaced, not patched.

## Avast IDP.Generic quarantine (fixed 2026-09-05)

**Symptom:** Avast quarantined `KinRook.exe` as `IDP.Generic` on first run on
a Surface Pro.

**Root cause:** `app-builder.exe rcedit` — the step logged as *"updating asar
integrity executable resource"* — needs the winCodeSign vendor bundle on
Windows. Extracting that bundle creates two macOS `.dylib` **symlinks**, which
needs `SeCreateSymbolicLinkPrivilege`. Without Developer Mode or elevation the
extraction fails, so **rcedit never runs and the build aborts**. The shipped
binary therefore kept vanilla Electron identity:

| Field | Was | Now |
|---|---|---|
| `CompanyName` | `GitHub, Inc.` | `KinRook` |
| `ProductName` | `Electron` | `KinRook` |
| `FileDescription` | `Electron` | `KinRook` |
| `FileVersion` | `42.3.2` | `1.0.0` |
| `OriginalFilename` | `electron.exe` | *(cleared)* |
| Icon | not embedded | embedded |

`IDP` = *Identity Protection*. An unsigned, zero-reputation binary **named
one thing while internally claiming to be another**, which then binds a TCP
listener and opens a fullscreen window, is precisely what that detector
targets. The identity mismatch was the dominant input.

**The fix (no admin, no Developer Mode):** seed the cache with a complete
extraction so app-builder skips the symlink step entirely.

```bash
CACHE="$LOCALAPPDATA/electron-builder/Cache/winCodeSign"
cp -r "$CACHE/<any-existing-numeric-dir>" "$CACHE/winCodeSign-2.6.0"
```

The numeric directories are abandoned extraction attempts; they contain every
Windows tool (`rcedit-x64.exe`, `signtool.exe`) and are missing only the two
macOS `.dylib` symlinks, which Windows never uses. If none exist, run one
build to create one, or enable Developer Mode / run one elevated build.

**Also required** — `package.json` must carry `description` and `author`.
Without `author`, rcedit leaves `CompanyName` as `GitHub, Inc.` even when the
step succeeds; electron-builder only warns ("author is missed").

**Verify after any build:**

```bash
powershell -Command "(Get-Item release\win-unpacked\KinRook.exe).VersionInfo | Select-Object CompanyName,ProductName,FileVersion"
```

Must report `KinRook` / `KinRook` / `1.0.0`. If it says `GitHub, Inc.` /
`Electron` / `42.3.2`, rcedit did not run — **do not ship that build.**

**Still outstanding:** the binary remains **unsigned**. Signing is the
remaining fix for SmartScreen and for residual AV friction — see
Known-deferred.

## Apple iCloud calendar "failed to sync" (fixed 2026-09-07)

**Symptom.** Adding an Apple iCloud calendar (made public and shared) as an
iCal source fails with `Failed to fetch iCal feed: Failed to fetch`. Google
Calendar feeds added the same way work fine.

**Cause: CORS, not a bad URL.** A calendar feed is a cross-origin request, so
the browser only hands the response to the app if the provider sends an
`Access-Control-Allow-Origin` header.

Measured against the live endpoints on 2026-09-07:

| Feed | `ACAO` header | Works in a browser? |
|---|---|---|
| `p##-caldav.icloud.com/published/...` (Apple) | none | ❌ |
| `calendar.google.com/calendar/ical/.../basic.ics` | none | ❌ |
| `www.officeholidays.com/ics/...` | none | ❌ |
| `ics.calendarlabs.com/...` | `*` | ✅ |

So **both** providers families actually use are blocked. An earlier comment in
`ical.ts` claimed Google worked in the browser; it does not, and the first
version of this fix repeated that mistake in the user-facing error message.
Only the minority of hosts that send `ACAO` work on the web. The rejection
surfaces as a bare `TypeError: Failed to fetch`, byte-identical to being
offline — hence the useless original message.

The Electron app was **not** exempt: it loads the UI from
`http://localhost:4173` with `webSecurity: true`, so it is a web origin and
gets blocked exactly like a browser tab.

**Fix (desktop).** `electron/main.cjs` now exposes a `kinrook:fetch-ical` IPC
handler that fetches the feed with `net.fetch` from the **main process**, which
is not a web origin and has no CORS restriction. `src/lib/calendarProviders/ical.ts`
prefers this bridge (`window.kinrookICal`) and falls back to `fetch` on the web.

The main process is a trust boundary, so it re-applies the scheme and
private-host checks itself rather than trusting the renderer's
`validateFeedUrl` — including on **every redirect hop**, since a public host is
free to 302 into `127.0.0.1`. Redirects are capped at 5, the request times out
at 20 s, and the body is capped at 5 MB.

**Platform parity — deliberate exception.** The standing rule is that the
Windows and web builds stay at the same fix level. This one cannot be ported:
a browser has no way around CORS, and the only workaround would be relaying
every family's calendar URL — which is secret-bearing, it *is* the credential —
through another server. A web build made with `VITE_ICAL_RELAY_URL` does exactly
that, through the relay in `workers/ical-relay`, and says so where the link is
entered. A web build without it gets an error naming the real cause and
pointing at the desktop app; there, treat any iCal success as a bonus from a
provider that happens to send CORS headers. Everything else about iCal
sync is identical on both.

**Verified 2026-09-07** with an Electron harness driving the real
`kinrook:fetch-ical` path: Google's holiday ICS fetched 200 with 317 VEVENTs;
the same URL as `webcal://` fetched identically; `p47-caldav.icloud.com` with a
dummy calendar id returned a real **HTTP 400 from Apple's server** — i.e. the
main process reached Apple and got an answer, where the browser gets no status
at all. Loopback and LAN URLs were refused by the guard. Still untested: a
*real* iCloud published-calendar id, which needs a live share link.

**Also fixed alongside it:** a mistyped or expired share link usually answers
HTTP 200 with an HTML login page, which previously surfaced as a raw ical.js
parser error; calendar URLs are now validated when the source is *saved*
rather than only at sync time; and the error line in Admin no longer
`truncate`s the explanation to one clipped line.

## "KinRook could not start" / object store not found (fixed 2026-09-08)

**Symptom.** Boot fails with `NotFoundError: Failed to execute 'transaction' on
'IDBDatabase': One of the specified object stores was not found`, and the
**"Try again" button never helps** — it re-runs the identical failing path, so
the app is bricked until local data is wiped.

**Cause.** IndexedDB only runs the `upgrade` callback when the *version number*
changes. The store-creation block was gated on `oldVersion < 1`, so a database
stamped v1 but missing its stores was a permanent dead end.

That state is reachable in practice:

- `indexedDB.open('kinrook')` **with no version** — from a devtools console,
  another tab, or an extension — creates the database at v1 with **zero
  stores** if it does not already exist. The app then opens it, sees exactly
  the version it expects, and skips the upgrade. (This is how it was found:
  running raw IndexedDB commands in the console against the running app.)
- An interrupted upgrade or a storage eviction lands in the same place.

**Fix.** `getDB()` now verifies the schema after opening and self-heals by
reopening at `version + 1`, which gives it a versionchange transaction in which
to create only what is absent. **Non-destructive** — existing stores and their
contents are untouched, so a family's data survives a partial loss. Attempted
once; if it does not take, the error reaches the boot screen rather than
looping. Covered by `tests/dbSelfHeal.test.ts`, verified to fail without the
repair.

**Also fixed alongside it: downgrades.** A database stamped *newer* than the
running build (an older desktop build installed over a newer one, or a stale
service worker serving old JS — see the black-screen entry above) made
`openDB` throw `VersionError`, a hard boot failure on a machine whose data was
perfectly intact. The app now adopts the newer database and relies on the
schema check to confirm the stores it needs exist.

**If you hit this anyway:** open devtools → Application → IndexedDB, delete the
`kinrook` database, and reopen the app. That is destructive — restore from a
backup afterwards (Family Settings → Import).

**Don't do this:** never run raw `indexedDB.open(...)` against a running
KinRook to inspect data. Use the app's own layer from the console instead —
`const db = await import('/src/db/indexedDB.ts')`, then `db.dbGetAll('chores')`
or `db.configSet(...)` — which respects the schema and cannot create a
malformed database.

## Audit fixes (2026-09-25)

**Recurring calendar events missing.** "Soccer every Tuesday" showed
nothing. An iCal feed sends a series as one VEVENT with an RRULE, and each
moved occurrence as another VEVENT with the same UID. `ical.ts` turned each
VEVENT into one event and never expanded the RRULE. So a series whose first
occurrence was more than 30 days ago was dropped completely, and only a moved
occurrence (if any) appeared. Fixed: series are now expanded across the sync
window with the ical.js iterator, and moved occurrences, EXDATE, COUNT and
UNTIL are all honoured. Covered by `tests/icalRecurrence.test.ts`, which fails
without the fix. It was also checked in the browser, where every Tuesday shows
and a moved week shows on its new day.

**Google all-day events on two days.** They were stored as UTC midnight,
which is the previous evening anywhere west of UTC. They are now stored as
local midnight (`tests/googleAllDay.test.ts`).

**A bad backup file could wipe the family.** Import cleared every table and
then wrote the file's rows in separate transactions. So a row without an `id`
failed after the wipe had already committed. Now `dbReplaceFamilyData` does it
in one transaction and aborts explicitly on a synchronous `put` error, and
`assertValidBackup` rejects bad tables before the confirm step
(`tests/backupRestoreAtomic.test.ts`). This was also checked against Chrome's
real IndexedDB: a bad file leaves every table count unchanged.

**New day's chores not appearing until reload.** Midnight generation was a
single self-rescheduling `setTimeout`. One failed run stopped it for good, and
a display asleep over midnight never caught up. It now checks the date once a
minute and whenever the page becomes visible again.

## Family-week fixes (2026-09-27)

Found by `tests/familyWeek.test.ts`. That test lives through seven days on a
faked clock, reloading every store on each boot, and also runs across the US
DST change.

**"Next 7 Days" strip stuck on an old day.** On a kiosk that never reloads,
the dashboard strip kept the days it computed at startup. It fell a day
further behind each midnight, and after a week today was no longer on it.
Fixed: the strip is now keyed on today's date. Checked in the browser by
moving the page clock forward a day.

**Points vanishing after a big deduction.** Taking 50 points from a child who
had 19 recorded −50. The screen showed 0, but the next 31 points the child
earned silently paid off the hidden debt. Now a deduction stops at the
child's balance, and the Admin screen shows that limit. With nothing to take,
nothing is recorded. Old deductions already stored are left as they were.

**Leaderboard showing a minus total.** After a deduction the weekly total
could go negative. It is now floored at 0.

**Same child twice in a row on a Mon/Wed/Fri chore.** Rotation counted weeks
from a Thursday (1970-01-01), so a week changed between Wednesday and Friday.
Turns now strictly alternate. Single-day weekly chores and daily chores keep
their exact old order.

## Google sign-in rebuilt without a client secret on the device (2026-09-28)

**Problem:** parents pasted their own Google Cloud client ID and secret into
the calendar editor. The secret was stored in IndexedDB and sent from browser
JS on every refresh. The one-time purge of these credentials had run once
while the paste-a-secret UI kept shipping, so a later reconnect stored a new
plaintext secret that was never purged.

**Fix:** a small auth broker Worker (`workers/google-auth`) holds the only
secrets. Each platform gets a one-time code in its own way:
- Windows: system browser plus a loopback port, in `electron/main.cjs`.
- Android/iOS: native sign-in in offline mode, via
  `@capgo/capacitor-social-login`.
- Web: a PKCE redirect.

The broker swaps the code and returns the refresh token sealed with
AES-GCM. Devices store only `{ v: 2, sealedRefresh, accessToken, expiresAt }`.
The boot purge now decides by the token's shape on every boot. A withdrawn
grant marks the source "Reconnect required" instead of failing each sync, and
deleting a Google calendar revokes KinRook's access at Google. Setup is in
`KINROOK_GOOGLE_CLOUD_SETUP.md`.

**Things that will bite you:**
- A build without `VITE_GOOGLE_AUTH_URL` and the client IDs hides Google on
  purpose.
- An app left in Google's **Testing** status gets refresh tokens that expire
  after **7 days**. Publish it to production.
- Changing `TOKEN_SEAL_KEY` disconnects every family.
- Not yet run against a real Google project. The Android build was not
  compiled on the dev machine either, because it has no JDK/SDK.

## Everyday-screen UX pass (2026-09-28)

Found by walking the screens in the browser, and measured on the page:

- **Kid Home cards overlapped in landscape.** The 2-column grid is also the
  scroll container, and the browser sized its rows as equal thirds of the
  screen. So "This Week" ran under "Next Up" and hid the sparkline. Fixed
  with `auto-rows-max`. If a card ever overlaps again, check
  `getComputedStyle(grid).gridTemplateRows` first.
- **Phone dashboard clipped each child's points** (three cards abreast at
  about 100px each). Three children now go two-up below `sm`.
- **Upcoming events had no day.** Tomorrow's 4 PM read as "4:00 PM". They now
  use `eventWhen` ("Tomorrow · 4:00 PM").
- **The accent colour was used as text** at 1.38:1 in the default theme, so
  "today" in the 7-day strip was invisible. The new `accentText` token (at
  least 4.5:1) is used for text, and `tests/themeContrast.test.ts` guards
  every theme.
- **The 7-day strip used 9-10px text.** It is now 12-13px with two-line
  titles.
- **"1 pts".** Counts now go through `formatPoints`.

Dev-server note: hot-reloading `src/lib/utils.ts` can leave the stores empty
until a full reload (a kid screen then says "No chores today"). That is an
HMR artifact, not a bug.

## Known-deferred

- **Android/Capacitor bundle is stale** (assets synced 2026-06-19, ~2 months
  behind; missing the safe-area CSS added later the same day). Run
  `npm run cap:build` before any Android work.
- **Google OAuth inside the Electron app** likely fails with Google's
  `disallowed_useragent` policy (embedded browser). Needs a system-browser
  flow; works on the web build.
- Code signing (fixes SmartScreen warnings and residual AV false positives).
  The `IDP.Generic` hit itself was caused by missing **branding**, not missing
  signing, and is fixed — see above. Cheapest credible route is Azure Trusted
  Signing (~$10/month, no hardware token).
