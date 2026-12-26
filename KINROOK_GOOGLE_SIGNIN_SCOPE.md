# Scope: Consumer Google Sign-In for App Store / Play Store Distribution

Date: 2026-07-30

> **Superseded 2026-09-28.** The flow is now built: see
> `KINROOK_GOOGLE_CLOUD_SETUP.md` and `workers/google-auth/`. Two claims below
> turned out to be wrong when checked against Google's documentation:
>
> - **Section D ("does this need a backend? Not strictly") is wrong for the web
>   and mobile builds.** A browser-only app gets hour-long access tokens and
>   no refresh token, and Google's native sign-in returns a server auth code
>   that must be exchanged with the Web client's secret. Both need a server,
>   so KinRook uses a small auth broker Worker. Only the desktop client type
>   could have gone without one.
> - **Testing-mode apps are not a "works indefinitely" option.** Google
>   expires refresh tokens after 7 days for apps in Testing that request
>   calendar access.

## Current state (verified against the code)

`src/lib/calendarProviders/google.ts` implements Authorization Code + PKCE, but layered
**on top of** a confidential client secret, not instead of one:

- Every parent pastes their own Google Cloud OAuth Client ID and Client Secret into a plain
  text/password field in `CalendarSourceEditor.tsx`, and that raw secret is written to
  IndexedDB (`CalendarSource.tokenJson`) before the OAuth redirect even happens.
- The token exchange (`completeGoogleOAuth`, and every `refreshToken` call) does a direct
  `fetch()` from the browser to Google's token endpoint with `client_secret` in the POST
  body, in plaintext, from client-side JS.
- `redirect_uri` is just `window.location.origin` - whatever origin the page happens to be
  running on right now.
- Refresh tokens are stored unencrypted in IndexedDB and never rotated.
- No Capacitor-specific redirect handling exists anywhere - `window.location.origin` under
  a native Capacitor webview is not a real, internet-reachable HTTP address, so this flow
  cannot work on iOS/Android as written.
- No privacy policy or terms of service exists anywhere in the repo or hosted.

This is a reasonable shape for "developer pastes their own test credentials into a
self-hosted tool." It is not workable for a shipped consumer app, for both security and
practical-UX reasons: no ordinary parent has or wants a Google Cloud Console account.

**Note:** an earlier session already sketched a `GoogleCalendarAuthAdapter` interface with
per-platform auth strategies (web / Electron / Android / iOS) as part of a larger deferred
audit, but never implemented it. That design is compatible with everything below.

## The actual goal

Replace "paste your own client ID and secret" with a single **"Connect Google Calendar"**
button that works out of the box, using credentials KinRook itself owns and ships.

## What's required, in four groups

### A. Business/account setup (non-technical, must be done by you - blocks everything else)

1. **A Google Cloud project you control**, with the Calendar API enabled.
2. **OAuth consent screen configured and submitted for Google verification.** This needs:
   - A real, reachable **privacy policy URL** and **terms of service URL** (none exist
     today - this alone is new work).
   - An app homepage.
   - A support email.
   - App logo.
   - A short demo video showing exactly how the requested Calendar scope is used, if you
     end up requesting more than the read-only scope.
   - Google's review for a sensitive scope (calendar) can take **days to a few weeks**, and
     until it's approved, every user sees an "unverified app" interstitial warning before
     connecting - workable for a beta, not acceptable for a store launch.
   - Above a certain user count, Google may additionally require a paid third-party
     **CASA security assessment** (Cloud Application Security Assessment) before fully
     removing the unverified warning. Worth checking Google's current threshold before
     committing to a timeline.
3. **Apple Developer Program** ($99/yr) and **Google Play Console** ($25 one-time) - already
   flagged in earlier scoping, restated here because they gate store submission regardless
   of the OAuth work.
4. **Apple's Sign in with Apple rule (guideline 4.8) - needs a judgment call, not a given.**
   It requires Sign in with Apple as an alternative whenever a third-party login is used to
   *authenticate the user's account in the app*. KinRook doesn't have accounts at all - the
   PIN gates local admin access, and Google is used purely to pull calendar data, not to log
   into anything. Apple's own guidance carves out exactly this "connect a data source"
   case. My read is this likely does **not** apply, but it's a reviewer judgment call, not
   a certainty - confirm during App Store Connect submission rather than assuming either way.

### B. Google Cloud Console technical setup

Google OAuth client IDs are platform-typed, and the type determines whether a "secret"
exists and what it means:

| Platform | Client type | Needs a real secret? | Redirect mechanism |
|---|---|---|---|
| Web/PWA | Web application | Yes, but only if a backend holds it | HTTPS redirect to your known production origin |
| Electron | Desktop app | No (Google treats desktop secrets as non-confidential) | Loopback (`http://127.0.0.1:<port>`) or custom scheme |
| Android | Android | No - keyed to package name + SHA-1 signing cert | Custom scheme / App Links via Chrome Custom Tabs |
| iOS | iOS | No - keyed to bundle ID | Custom scheme / Universal Links via `ASWebAuthenticationSession` |

You'd register **one client ID per platform** inside the same Cloud project, not one
shared "Web application" client reused everywhere (today's model, and the reason a secret
ends up embedded in browser JS at all).

### C. App architecture changes, per platform

- **Web/PWA**: switch to Google Identity Services' client-side flow, or keep Authorization
  Code + PKCE but drop the client_secret entirely (Web clients *can* omit it for public
  clients, or a tiny backend can hold it - see below). No parent-facing credential fields;
  `redirect_uri` becomes a fixed, known production domain instead of
  `window.location.origin`.
- **Electron**: PKCE against the Desktop-app client type, loopback HTTP server on a random
  local port for the redirect (Google's standard recommended pattern for installed apps),
  opened in the system browser rather than the app's own window - already closer to what
  `electron/main.cjs` does for the app shell, but new for OAuth specifically.
- **Capacitor iOS/Android**: use `@capacitor/browser` (not installed yet) to open the OAuth
  URL in the system browser/ASWebAuthenticationSession, and a custom URL scheme
  (`kinrook://oauth/callback`) registered in both the native project and Google Cloud
  Console for the redirect back into the app. Alternatively, native Google Sign-In SDKs
  (`@capgo/capacitor-social-login` or similar) can handle this more idiomatically per
  platform and manage refresh internally - worth a build-vs-integrate comparison once this
  phase starts.
- **Token storage**: move off plaintext IndexedDB JSON to platform-secure storage -
  Electron's `safeStorage`, iOS Keychain, Android Keystore (via a Capacitor secure-storage
  plugin, also not yet installed).

### D. Does this need a backend?

Not strictly. Google's PKCE flow is designed so public clients (desktop/mobile/SPA) don't
need a confidential secret at all - the code_verifier *is* the proof of legitimacy. The
current code's mistake is using a "Web application" client type (which assumes a
confidential secret) for everything, rather than the secret-free platform-specific types.
Switching client types removes the need for a backend for the OAuth handshake itself.

A backend becomes worth considering only if you later want: server-side token refresh
(so a family's calendar can sync even when no device is open), removing per-device Google
API quota limits, or centralizing rate-limit/quota management across all users - none of
which are required just to ship a working consumer sign-in.

## Rough sequencing

1. **Google Cloud project + privacy policy/terms pages + consent screen submitted for
   verification** - start this first, since Google's review is the longest lead time and
   blocks nothing else while it's in flight.
2. **Web/PWA flow rework** - drop the parent-facing credential UI, switch redirect_uri to a
   fixed production origin, remove client_secret from the browser fetch. Smallest platform
   surface, validates the new flow before touching native code.
3. **Electron loopback flow** - reuses most of step 2's logic with a local HTTP server
   swapped in for the redirect.
4. **Capacitor iOS/Android** - needs `@capacitor/browser` + a secure-storage plugin, plus
   real device testing (Android needs a keystore's SHA-1 registered in Cloud Console; iOS
   needs an Xcode project, which still requires a Mac per earlier scoping).

## What I can and can't do

I can implement all of the code changes in groups B-D once you have a Google Cloud project
to point them at. I cannot create the Google Cloud project, submit it for verification, buy
the developer accounts, or make Apple's review-guideline judgment call - those are yours to
do, and steps 2-4 are blocked on having real client IDs to configure against.
