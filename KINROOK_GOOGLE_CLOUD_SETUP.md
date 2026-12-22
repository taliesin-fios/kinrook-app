# Setting up Google Calendar sign-in for KinRook

This is the one-time setup that makes the **Connect Google Calendar** button
work. Budget about 45 minutes. Everything happens in a web browser, plus one
deploy command at the end.

## How it fits together (read this first)

- Parents never see or type any Google credentials. They tap **Connect**, sign
  in with Google in a browser window, and approve read-only calendar access.
- KinRook's Google **client secrets** live in exactly one place: a small
  Cloudflare Worker you own, the **auth broker** (`workers/google-auth`). No
  build of the app contains a secret, and no device stores one.
- The long-lived Google refresh token is sealed by the broker before it is
  stored on a device. A copied database or backup cannot read anyone's
  calendar.

Why a server is needed at all: Google gives a browser-only app hour-long
access and no way to renew it, so a kiosk would drop off Google every hour.
Renewing needs a secret, and a secret cannot live in the app. Android and
iOS work the same way: Google's native sign-in hands back a code that is meant
to be swapped on a server.

**Don't want to do all this?** A Google calendar can still be added by its
*secret iCal address* (Google Calendar settings > your calendar > "Secret
address in iCal format"), using the "iCal / webcal" option. It needs none of
the steps below.

---

## Step 1: Create the Google Cloud project

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign
   in (a personal Gmail account is fine).
2. Project dropdown at the top > **New Project**, name it `KinRook`,
   **Create**, then select it so it is the active project.

This is free; nothing here is billable.

## Step 2: Turn on the Google Calendar API

Search the top bar for `Google Calendar API`, open it, click **Enable**.

## Step 3: Configure the consent screen

1. **APIs & Services > OAuth consent screen** (newer consoles call this
   **Google Auth Platform > Branding / Audience / Data access**).
2. User type: **External**.
3. App name `KinRook`, your support email, your developer contact email.
4. Under scopes / data access, add exactly one:
   `https://www.googleapis.com/auth/calendar.readonly`
   KinRook only reads calendars; it never asks to change them.

## Step 4: Privacy Policy and Terms of Service

Google requires a URL for each before real families can connect. A plain
page is enough, but it must be accurate. The honest short version for
KinRook: family data stays on the device; there is no KinRook account; the
only server involved is the sign-in broker, which stores nothing and only
exchanges and renews Google access; KinRook reads calendar events and never
changes them. Ask me to draft both pages.

## Step 5: Test users

Under **Audience** (or **Test users**), add your own Google account and anyone
else in the family who will connect a calendar.

## Step 6: Create the sign-in clients

**APIs & Services > Credentials > Create credentials > OAuth client ID**,
once for each of these:

| Client type | Used by | What to fill in |
|---|---|---|
| **Web application** | The web version **and** Android/iOS | Authorized redirect URI: the exact address the web version runs at, e.g. `https://kinrook.example.com` |
| **Desktop app** | The Windows app | Nothing - Desktop clients sign in through a temporary local port automatically |
| **Android** | The Android app | Package name `com.kinrook.family`, plus the SHA-1 of each signing key (debug and release; add Play App Signing's too if you use it) |
| **iOS** | An iOS build, if you make one | Bundle ID `com.kinrook.family` |

For the **Web application** and **Desktop app** clients, Google shows a
**Client secret**. Those two secrets go into the auth broker in Step 7 and
**nowhere else**: not in the app, not in `.env`, not in a message, not in git.

The Android and iOS clients have no secret. They are not referenced by the app
directly, but Google uses them to check that sign-in really comes from your
app.

## Step 7: Deploy the auth broker

From the project folder:

1. Edit `workers/google-auth/wrangler.toml`:
   - `ALLOWED_ORIGINS`: your web address, plus `http://localhost:4173`
     (Windows app), `https://localhost` (Android), `capacitor://localhost`
     (iOS).
   - `ALLOWED_REDIRECT_URIS`: the same web address you registered in Step 6.
   - `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_DESKTOP_CLIENT_ID`: the two client IDs.
   - Add a route for your own domain (see `workers/ical-relay/README.md` for
     the same pattern).
2. Set the secrets. Each command prompts for the value, so it never lands in a
   file:
   ```
   npx wrangler@4.136.3 secret put GOOGLE_WEB_CLIENT_SECRET     --config workers/google-auth/wrangler.toml
   npx wrangler@4.136.3 secret put GOOGLE_DESKTOP_CLIENT_SECRET --config workers/google-auth/wrangler.toml
   npx wrangler@4.136.3 secret put TOKEN_SEAL_KEY               --config workers/google-auth/wrangler.toml
   npx wrangler@4.136.3 secret put RATE_LIMIT_SALT              --config workers/google-auth/wrangler.toml
   ```
   For `TOKEN_SEAL_KEY`, generate 32 random bytes once and keep them:
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
   **Changing this key later disconnects every family's Google Calendar.**
3. Deploy: `npm run google-auth:deploy`.

## Step 8: Build settings

Create `.env` in the project folder (see `.env.example`) with the broker URL
and the **client IDs only**:

```
VITE_GOOGLE_AUTH_URL=https://auth.your-domain.example
VITE_GOOGLE_WEB_CLIENT_ID=...apps.googleusercontent.com
VITE_GOOGLE_DESKTOP_CLIENT_ID=...apps.googleusercontent.com
```

Rebuild (`npm run release`, and `npm run cap:build` for Android). A build
without these settings hides the Connect button and points parents to the
iCal option instead.

## Step 9: Publishing status - read before relying on it

While the app is in **Testing**, Google makes every connection **expire after
7 days** (its rule for any app requesting calendar access). A kiosk left in
Testing would need reconnecting weekly.

To avoid that, set the publishing status to **In production**:

- **Before Google verifies the app**, families see an "unverified app"
  warning they must click through, and Google caps how many accounts can
  connect. Workable for your own family and a small beta.
- **Verification** removes the warning. Google reviews the privacy policy,
  your use of the calendar scope, and domain ownership. It usually takes days
  to a few weeks, so start it well before a public launch.

## What to send me

- The **client IDs** (Web, Desktop, and Android/iOS if made). They are public
  and safe to share.
- The web address and the broker's address.
- **Never** the client secrets or the seal key.
