# Privacy claims review (internal)

**Date:** 2026-12-11. **Code reviewed:** `master`, plus the free-release and brand changes, merged locally. Nothing was pushed. This was a read-only review of the code. It is not a legal opinion and no network traffic was captured.

## Verdicts

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| 1 | No analytics, telemetry or outside scripts | **True** for the app's code (see the caveats below) | No analytics or telemetry packages. Runtime dependencies are only Capacitor, `@capgo/capacitor-social-login`, `ical.js`, `idb`, React and zustand (`package.json`). `index.html` loads one same-origin script. CSS imports only Tailwind (`src/index.css`). The service worker precaches same-origin files only (`vite.config.ts` workbox). Electron's CSP is `script-src 'self'` (`electron/main.cjs:77-89`). |
| 2a | The parent PIN never leaves the device | **True** | Saved as `parentPinHash` in IndexedDB `appConfig` (`src/store/familyStore.ts:7,30-33`). Not in `BACKUP_CONFIG_KEYS` (`src/lib/backup.ts`), so not in backups. The recovery code is stored only as a hash and is not backed up either (`src/lib/pinSecurity.ts`). No network code reads either value. |
| 2b | The PIN is stored securely or encrypted | **False. Don't claim it.** | Unsalted SHA-256 (`familyStore.ts:10-21`). A 4-digit PIN has 10,000 values, so anyone who can read the device's storage recovers it instantly. It is a child lock for a shared screen, which is how `pinSecurity.ts` describes it. |
| 3 | Family data stays only in browser or desktop storage | **Partly true** | Chores, points, rewards, routines, photos and settings live only in IndexedDB and localStorage (`src/db/indexedDB.ts`). Desktop backups go to `userData/backups` (`electron/main.cjs:149-160`). Manual backups are files the parent saves (`AdminScreen.tsx` export). No code sends this data anywhere. **Exceptions are all calendar-related:** iCal feed addresses go to the feed host, or through the relay when one is configured. Google sign-in codes and a sealed refresh token pass through the KinRook sign-in broker (which stores nothing). Calendar events come *in* from those sources. |

## Every network call besides the iCal relay and Google sign-in

| Call | Where | When |
|---|---|---|
| Loading the web app and its service-worker update checks | Cloudflare Pages (`kinrook.pages.dev`) | Each web start. The host sees IP address and user agent, as for any site. |
| Direct iCal feed download | the feed's own host | Each calendar sync, when no relay is used, or on Electron through `net.fetch` (`src/lib/calendarProviders/ical.ts:195-210`, `electron/main.cjs:174-230`) |
| Google Calendar events read | `www.googleapis.com/calendar/v3` with the user's access token (`google.ts:38,371`) | Each sync of a connected Google calendar |
| Google sign-in page | `accounts.google.com` (redirect on the web, system browser in Electron, native SDK on Android through `@capgo/capacitor-social-login`, which uses Google Play services) | Only when a parent connects Google |
| KinRook auth broker | `VITE_GOOGLE_AUTH_URL` (`workers/google-auth`) | Connecting Google and refreshing its token |
| iCal relay (named for completeness) | `VITE_ICAL_RELAY_URL` (`workers/ical-relay`) | Each sync, on web builds that set it |

Both workers set `[observability] enabled = false` and log only a one-word outcome. They write nothing to KV, R2, D1 or similar storage, and never log URLs or tokens (`workers/*/src/index.ts`, `workers/*/wrangler.toml`).

## Caveats the repo cannot settle

1. **Cloudflare dashboard settings.** Cloudflare Web Analytics, or anything else Cloudflare can inject into a Pages site, is switched on in the dashboard, not in code. **Decision 2026-12-11: the landing page counts visits.** That is fine for the privacy note as now worded, *only if* the counter is on the landing page and not on the app. *Owner:* (a) keep Web Analytics **off** for the `kinrook` Pages project (the app) and both Workers; if the landing page is served from the same Pages project, put the counter's snippet only in the landing page's HTML rather than turning on automatic injection, which would also count the app; (b) fill in the `[VISIT COUNTER …]` placeholder in `PRIVACY.md` with the tool's name and what it records.
2. **Relay in the public build.** Whether `kinrook.pages.dev` was built with `VITE_ICAL_RELAY_URL` set is a Pages environment setting. The privacy note is worded to be true either way.
3. **Platform behaviour.** I did not check:
   - whether Chromium inside Electron makes background requests of its own (for example spell-check dictionaries);
   - what Google Play services does around native sign-in on Android;
   - Android WebView updates.

   None of these involve KinRook code.
4. **Images.** Electron's CSP allows `img-src https:`. No KinRook code puts a remote URL in an `<img>`; photo proof is shown from local data.

## A sentence the marketing page can safely use

> The KinRook app has no accounts, ads or analytics. Your family's chores, points, photos and PIN are saved only on your own device, and the app goes online only to load and to read the calendars you choose to connect.

Avoid these wordings:

- "encrypted", "secure PIN" (claim 2b is false);
- "never connects to the internet" (calendars do);
- "COPPA/GDPR compliant" (that is a legal judgement nobody has made).
