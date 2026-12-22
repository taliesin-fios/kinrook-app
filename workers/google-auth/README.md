# KinRook Google auth broker

A Cloudflare Worker that holds KinRook's Google OAuth client secrets, so no
build of the app and no device ever has one. Setup, end to end, is in
[`KINROOK_GOOGLE_CLOUD_SETUP.md`](../../KINROOK_GOOGLE_CLOUD_SETUP.md).

## Endpoints

All take `POST` with a JSON body, and all answer `cache-control: no-store`.

| Path | Body | Returns |
|---|---|---|
| `/google/exchange` | `{ kind: 'web' \| 'native' \| 'desktop', code, codeVerifier?, redirectUri? }` | `{ accessToken, expiresAt, sealedRefresh }` |
| `/google/refresh` | `{ sealedRefresh }` | `{ accessToken, expiresAt }` |
| `/google/revoke` | `{ sealedRefresh }` | `{ ok: true }` |

A `400` carrying `reconnect: true` means the grant is gone (revoked, expired
or sealed under a different key), and only connecting again will help.

## What each kind means

- `web`: the browser build's redirect flow. Uses the Web client and its
  secret, and the redirect must be in `ALLOWED_REDIRECT_URIS` when that is set.
- `native`: an Android/iOS server auth code. Google issues these to the
  **Web** client, with no redirect URI.
- `desktop`: the Windows app's loopback flow. Uses the Desktop client, and
  the redirect must be `http://127.0.0.1:<port>`.

## Sealing

The refresh token is encrypted with AES-GCM under `TOKEN_SEAL_KEY` (32 bytes,
base64) and returned as an opaque `v1.` blob. The client kind travels inside
the seal, so a refresh always uses the client that issued the token. The
Worker stores nothing. Rotating `TOKEN_SEAL_KEY` invalidates every sealed
token, so every family has to reconnect.

## Rules

The same as the iCal relay, and for the same reason: codes and tokens are
credentials. Never log them, never persist them, and keep `[observability]`
and Logpush off. `log()` takes an outcome code and nothing else, and
`tests/googleAuthWorker.test.ts` enforces that nothing sensitive reaches the
console.

## Run and deploy

```
npm run google-auth:dev      # local, wrangler dev
npm run google-auth:deploy   # deploys to YOUR Cloudflare account
```
