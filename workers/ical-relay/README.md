# KinRook iCal relay

A small Cloudflare Worker that fetches a calendar feed on behalf of the web
build, so iCloud and Google ICS subscriptions work outside the desktop app.

**Read this first:** the relay ships with `ALLOWED_FEED_HOSTS` empty, which
means it will fetch any public host. That is a deliberate default — a
hard-coded allowlist would block the school and sports-league feeds families
actually subscribe to — but it does mean an unrestricted deployment can be used
as an open proxy billed to your account. Set `ALLOWED_FEED_HOSTS` too unless
you know you need arbitrary feeds.

`ALLOWED_ORIGINS` fails closed: left empty, the relay answers every request
with 403, and a request with no `Origin` header is always refused. List your
deployed PWA origin there (the shipped value is `https://kinrook.pages.dev`).
The Android app calls from `https://localhost`; add it only if the Android
build sets `VITE_ICAL_RELAY_URL`.

## Why it exists

Apple iCloud and Google's ICS endpoint send no `Access-Control-Allow-Origin`, so
a browser refuses to hand the response to the page. The Electron build gets
around this with an IPC bridge to its main process; web and Android had no
equivalent, which made calendar subscription a desktop-only feature.

Relaying was rejected once, on the grounds that it would route every family's
secret-bearing calendar URL through a third-party host. That objection is
answered by ownership: this Worker runs on **your** Cloudflare account. For
anyone else using your build, though, you are that third party, so the app
tells them before they paste a link.

It is also opt-in. A build without `VITE_ICAL_RELAY_URL` never calls the relay
and behaves exactly as it did before — the app tries a direct fetch and, if the
provider blocks it, explains why.

## Deploy

```bash
npx --yes wrangler@4.136.3 login
npm run relay:deploy
```

Wrangler is **not** a devDependency, and that is deliberate: it declares a peer
range on Vite that conflicts with this project's Vite 7, so installing it into
`node_modules` means either `--legacy-peer-deps` or an npm-resolved downgrade —
either of which risks perturbing the toolchain that builds the actual app, to
gain a deploy tool used a few times a year. The `relay:*` scripts pin an exact
wrangler version via `npx` instead, which gets the reproducibility without the
entanglement. Bump the version in both scripts together.

Then set the secrets and vars you want:

```bash
npx wrangler secret put RATE_LIMIT_SALT --config workers/ical-relay/wrangler.toml
```

Edit `wrangler.toml` to set `ALLOWED_ORIGINS` to your deployed PWA origin, and
`ALLOWED_FEED_HOSTS` if you are narrowing it.

Finally, point the app at it and rebuild — the URL is baked in at build time:

```
VITE_ICAL_RELAY_URL=https://relay.example.com
```

`npm run release` records the value it built with in `release/build-manifest.json`.

## Protocol

`POST /ical`, `content-type: application/json`, body `{"url": "https://..."}`.

The URL travels in the **body, not a query parameter**, and that is not
cosmetic. A feed URL is a bearer credential: Google calls it a "secret address"
and offers a reset button because anyone holding it can read that calendar
indefinitely with no authentication. A query string lands in Cloudflare's access
logs, in any intermediary's logs, and in the `Referer` of anything the page
loads next. A body lands in none of them.

The response mirrors the shape the Electron bridge already returns, so the app
has one handler for both:

```json
{ "ok": true, "status": 200, "statusText": "OK", "text": "BEGIN:VCALENDAR..." }
```

An upstream failure comes back as HTTP 200 with `ok: false` — the relay
succeeded, the calendar server is what refused.

## What it will not do

The full list is in the header of `src/index.ts`, and it is worth reading before
adding a debug line during an incident. In short: the feed URL and the response
body are never logged, never echoed, never written to KV, R2, D1, Durable
Objects, the Cache API or Analytics Engine. The client's `Cookie`,
`Authorization` and `Referer` are never forwarded upstream. `[observability]` is
off and Logpush should stay off for this route.

The only thing logged is a coarse outcome code (`ok`, `blocked_private`,
`rate_limited`, …). The `log()` helper takes an outcome and nothing else, so
there is no parameter to slip a URL into without editing its signature.

## Protections

| Layer | What it stops | What it does not |
|---|---|---|
| `ALLOWED_ORIGINS` (fails closed; missing `Origin` refused) | casual embedding in someone else's page, and scripts that send no `Origin` | **nothing against a non-browser client that forges one** — `Origin` is trivially forged. Not a security control. |
| SSRF denylist (always on) | loopback, LAN, link-local and the cloud metadata endpoint, on the initial URL **and every redirect hop** | a determined DNS-rebinding attacker, who would need a resolve-then-pin fetch |
| `ALLOWED_FEED_HOSTS` | the relay being useful to anyone as a general proxy | nothing, while it is empty |
| Rate limiting | scripted abuse | a slow distributed caller |
| Method / content-type / 4 KB body cap | trivially scripted abuse | — |
| 5 MB streamed response cap | a hostile huge response exhausting the Worker | — |

### Rate limiting

The relay uses Cloudflare's rate-limiting binding if `RATE_LIMITER` is
configured in `wrangler.toml`, keyed on a **salted SHA-256 of
`CF-Connecting-IP`** — never the raw address. Roughly 30/minute is generous for
a family syncing a handful of calendars and is hit within seconds by a scraper.

If that binding is not available on your plan, the relay skips the check
silently. **Configure a zone-level WAF rate-limiting rule on the route
instead** — otherwise this row of the table is empty.

## Local development

```bash
npm run relay:dev
```

```bash
curl -X POST localhost:8787/ical -H 'content-type: application/json' -d '{"url":"http://127.0.0.1/x.ics"}'
```

That must be refused. A real public `.ics` should come back with
`"ok":true` and a body starting `BEGIN:VCALENDAR`.

## Rules shared with the app

The URL validation is imported from `src/lib/urlGuardRules.ts`, not restated
here, so the browser, the desktop build and this Worker cannot disagree about
what a safe feed URL is. `tests/urlGuardParity.test.ts` pins the app's copy
against the Electron mirror.

The redirect loop here and the one in `electron/main.cjs` are separate code
following the same rules — `fetch` in workerd and `net.fetch` in Electron differ
subtly in redirect and abort semantics, so they are not worth forcing into one
implementation. The *rules* are shared; the loops are not.
