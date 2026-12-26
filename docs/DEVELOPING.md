# Developing KinRook

A touch-first family calendar and chore system built for a Windows 11 kiosk running Microsoft Edge.

## Tech stack

- React 19 + TypeScript 6 + Vite 8, Tailwind CSS v4 (custom components, no component library)
- Zustand 5 stores loaded from IndexedDB (via `idb`); IndexedDB is the only source of truth
- `ical.js` for iCal feeds; `vite-plugin-pwa` for the installable web build
- Electron (Windows desktop) and Capacitor (Android/iOS) wrappers around the same `dist/`
- Vitest + Testing Library + fake-indexeddb
- No hosted backend. All family data stays on the device. Two optional Cloudflare
  Workers exist for calendars only: `workers/ical-relay` (CORS relay for feeds a
  browser cannot read) and `workers/google-auth` (Google token broker)

---

## Development setup

### Prerequisites

- **Node.js 20 LTS or later** — download from https://nodejs.org
- **npm** (bundled with Node)

### Install and run

```bat
cd C:\KinRook
npm install
npm run dev
```

The app will be available at `http://localhost:5173`.

### Run tests

```bat
npm test
```

### Typecheck

```bat
npm run typecheck
```

`npm test` does **not** typecheck, so a green suite says nothing about TypeScript errors. This is the cheap gate; `npm run build` also runs it.

### Production build

```bat
npm run build
```

Output lands in `dist/`. The kiosk does not use `dist/`: `npm run kiosk` builds into `kiosk-dist/` and serves it on port 5173 (see Kiosk setup).

### Release build (Windows + web together)

```bat
npm run release
```

Builds `dist/` **once** and derives both the Windows installer and
`release/KinRook-Web.zip` from it, then re-hashes both artifacts against a
manifest to prove they carry identical bytes. Use this rather than running
`electron:build` and zipping `dist/` by hand — that was how the two platforms
drifted, since nothing connected the zip to the `dist/` the installer embedded.

It also fails the release if a dev-only affordance survives into the bundle.

---

## Android build

Scope today is a **debug APK** — enough to prove the project compiles and the
app runs on a device. Release signing and Play submission are not set up.

### Prerequisites (Android Studio not required)

1. **JDK 21.** `android/app/capacitor.build.gradle` pins Java 21 and is a
   generated file, so match the toolchain rather than editing it:
   ```bat
   winget install EclipseAdoptium.Temurin.21.JDK
   ```
   Then set `JAVA_HOME` to the install directory and add `%JAVA_HOME%\bin` to
   `PATH`. Confirm with `java -version`.

2. **Android SDK via command-line tools.** Download `commandlinetools-win-*.zip`
   and extract so the path is exactly:
   ```
   %LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat
   ```
   The `latest` directory level is mandatory — extracting to `cmdline-tools\bin`
   produces a confusing "Could not determine SDK root" failure.

3. Set **both** `ANDROID_HOME` and `ANDROID_SDK_ROOT` to
   `%LOCALAPPDATA%\Android\Sdk` — different tools in this chain read different
   variables.

4. Accept licences and install the platform matching
   `compileSdkVersion` in `android/variables.gradle`:
   ```bat
   sdkmanager --licenses
   sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"
   ```

There is deliberately **no `android/local.properties`** in the repo. It is
per-machine and gitignored, and Gradle falls back to `ANDROID_HOME`, so there is
one thing to configure instead of two. "SDK location not found" means that
variable is missing *in that shell* — fix the environment rather than papering
over it with a file.

### Build and install

```bat
npm run android:build
npm run android:install
```

`android:build` runs `cap:build` first, and that is **not optional**:
`android/app/src/main/assets/public/` — the entire web app — is gitignored.
Running Gradle on its own produces an APK that installs, launches, and shows a
**blank white screen with no build error at all**.

The artifact is `android/app/build/outputs/apk/debug/app-debug.apk`, signed with
the auto-generated debug keystore.

### Verifying it actually works

An APK that builds is not an APK that runs. The most useful smoke test is free:
**the splash screen must disappear.** `capacitor.config.ts` sets
`launchAutoHide: false`, so the only thing that hides it is `SplashScreen.hide()`
in `src/lib/capacitorInit.ts` — a stuck splash means the native bridge never
came up. After that: no white screen; a chore survives a force-stop (IndexedDB
works); the back button exits at the root; landscape holds; and
`adb logcat -s Capacitor:* chromium:*` is clean.

---

## Known platform gaps

Windows and web are kept at the same fix and feature level. These are the
remaining differences, all tracked deliberately:

| Capability | Windows | Web | Android |
|---|---|---|---|
| Calendar feeds that block CORS (iCloud, Google ICS) | ✅ via the Electron main process | ✅ **only with a relay deployed** — see `workers/ical-relay` | same as web |
| Automatic weekly backup to disk | ✅ | ❌ manual export only | ❌ manual export only |
| Self-update | ❌ manual reinstall | ✅ service worker | ❌ |
| Native splash, status bar, back button | — | — | ✅ |

**Auto-backup** is the open one. It is not a port of existing code: the web
needs the File System Access API with a persisted handle (Chromium-only, and
Firefox and Safari would need a different flow entirely), and Android needs
`@capacitor/filesystem`. Both require a user gesture, so "silent weekly backup"
is not even the right model — it becomes "ask once, then write silently", which
is a different feature with different consent semantics. It deserves its own
plan rather than being squeezed in.

---

## Kiosk setup (Windows 11 + Edge)

### 1. Configure kiosk files

Open `kiosk/FamilyCalendar-Task.xml` and `kiosk/DevServer-Task.xml`. In both files, replace every instance of `CHANGE_ME\KioskUser` with the actual Windows username that will run the kiosk (e.g. `DESKTOP-ABC123\KioskUser`).

Update the `<WorkingDirectory>` and `<Command>` paths if the repo is moved from `C:\KinRook`.

### 2. Import the Task Scheduler tasks

Open an **elevated** (Run as Administrator) Command Prompt:

```bat
REM Builds KinRook and serves it on port 5173 at login (npm run kiosk)
schtasks /Create /XML "C:\KinRook\kiosk\DevServer-Task.xml" /TN "KinRook Dev Server"

REM Starts Edge once that server answers
schtasks /Create /XML "C:\KinRook\kiosk\FamilyCalendar-Task.xml" /TN "KinRook Kiosk"
```

Add `/F` to overwrite an existing task:

```bat
schtasks /Create /XML "...\DevServer-Task.xml" /TN "KinRook Dev Server" /F
```

### 3. Test manually first

Run `npm run kiosk` in a terminal, then double-click `kiosk\start-kiosk.bat` to confirm Edge opens in fullscreen kiosk mode.

### 4. Reboot

On the next login, Windows builds and serves KinRook, then launches Edge in kiosk mode once the server answers.

**Upgrading an existing kiosk** (one set up when the task ran `npm run dev`): re-import `DevServer-Task.xml` with `/F` (above) so the task runs `npm run kiosk`. The port stays 5173, so the family's data is untouched. The kiosk now runs the production build: minified, with the service worker active. On the same machine, `npm run dev` then starts on the next free port, because the kiosk holds 5173.

### Exiting kiosk mode

Press `Alt+F4` to close Edge. The task will not restart it until the next login.

---

## First-run experience

1. With no family on the device, the **onboarding wizard** runs: grown-up, family PIN (can be skipped and set later from the lock icon), children, starter chores and rewards.
2. The **family dashboard** ("Who's home?") appears. Tap a child's card to start their session.
3. The lock icon (🔒) opens the grown-up settings behind the family PIN. If no PIN was set, the first tap creates one.
4. The PIN is stored as a SHA-256 hash in IndexedDB, never in plain text.

Admin → Data & Advanced → **Replace family with sample data** loads the Ravenwood sample family instead (and sets PIN `0000` if none exists). Settings and the PIN are kept.

Admin → Data & Advanced → **Erase all data on this device** asks for the family PIN again, then for the word `ERASE` to be typed. It deletes the whole IndexedDB database (family data, settings, PIN) and every `kinrook:` localStorage/sessionStorage key, then reloads into onboarding with no sample family. Backup files already saved to disk are not touched.

**Reset the PIN:** Open DevTools (`F12`), go to Application → IndexedDB → kinrook → appConfig, delete the `parentPinHash` key. The create-PIN flow runs again on next lock-tap.

---

## Project structure

```
src/
  App.tsx, main.tsx  boot, phase routing (display / child / onboarding), error boundary
  screens/           Dashboard (kiosk home), Home (child), Chores, Rewards, Calendar,
                     Admin (grown-up settings), Onboarding
  components/
    kids/            child-facing cards (game time, routines)
    parents/         editors (member, chore, reward, routine, event, calendar source),
                     PinGate / ParentGate, GameTimePanel, pickers
    settings/        settings primitives (sections, toggles, segmented controls)
    shared/          notifications, overlays, clock
  store/             Zustand stores: family, chore, calendar, gameTime, egg
  db/                indexedDB.ts (schema, migrations, transactional helpers), seeds.ts
  lib/               domain logic: ledger, history, backup, allowance, leaderboard,
                     calendarProviders/ (ical.ts, google.ts), gameTime/, theme, URL guard
  hooks/             idle timeout, orientation, swipe, ticking clock, age group
  types/             data model
electron/            desktop main process, preload bridges, URL guard mirror
workers/             optional Cloudflare Workers: ical-relay, google-auth
kiosk/               Edge kiosk launcher + Task Scheduler XML
scripts/             release.mjs (single-dist release), audit/ (bundle and export analysis)
tests/               Vitest suites; tests/audit and tests/health hold the October audits'
                     reproduction tests (see CHORE_APP_DEEP_AUDIT.md, CODE_HEALTH_AUDIT.md)
```

---

## Status

The original phase roadmap has shipped (chores, rewards, calendar sync, admin, themes, game time, extras, routines,
photo proof, streak badges). KinRook is free: there is no paid tier, beta code or account. See `KINROOK_TROUBLESHOOTING.md` for the change log of shipped
fixes and `CODE_HEALTH_AUDIT.md` section 7 for the current improvement plan.
