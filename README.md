# KinRook

**A free family calendar and chore chart for the shared screen at home:** a kitchen tablet, a wall display or the family computer.

> Created by **[Taliesin Fios](https://github.com/taliesin-fios)** (taliesin-fios) · Source-available under [PolyForm Shield 1.0.0](LICENSE), not an OSI-approved open-source license.

KinRook answers the question children ask every morning: *what's happening today, and what do I do next?* Children tap their picture to see today's plan. Grown-ups set things up behind a parent PIN.

## What it does

- **One calendar for the whole family.** Add school, club and sports calendars by link, plus your own events.
- **Chores and rewards.** Children tick off chores, earn points and save up for rewards you choose. A chore can ask for a photo or a grown-up's OK before it counts.
- **Routines.** Morning, After school, Bedtime and Leaving home templates walk a child through their steps one at a time, with a countdown and what to bring. You choose the steps, days and times before anything is created.
- **Made for each age.** Little ones (3–5) get big pictures and "first, then". Kids (6–9) get short steps and stars. Older children (10+) get an agenda and points history.
- **Rooklet, the family's rook.** A friendly bird on the family screen who cheers as the whole family's jobs for the day get done. It never sulks or punishes.
- **Free, with no accounts, ads or tracking.** There is no paid tier.

## Install it

You need a parent to set it up once (about 10 minutes). [Getting started](docs/family-kit/GETTING_STARTED.md) walks you through it.

| Where | How |
|---|---|
| **Any phone, tablet or computer** | Open **<https://kinrook.pages.dev>** in Chrome, Edge or Safari. To keep it like an app, choose **Add to Home Screen** (phone or tablet) or the browser's **Install** option (computer). |
| **Windows desktop app** | A ready-made installer isn't published yet. You can build one yourself on Windows with `npm run release` (see [Developing KinRook](docs/DEVELOPING.md)). It suits a computer that stays on as a family display. |
| **Android** | Only a test build exists so far, for developers ([Developing KinRook](docs/DEVELOPING.md#android-build)). Use the web version on Android for now. |

## Your family's privacy, in plain words

- **Your family's information stays on your device.** Names, chores, points, routines and photos are saved in this device's own storage. KinRook has no server holding family data, and no accounts.
- **Nothing is counted or tracked inside the app.** No analytics, no ads. (The web page that hosts the app is served by Cloudflare, which sees normal web traffic, like any website.)
- **The app goes online only to load itself and to read the calendars you add.** It only reads your calendars. It never changes them. Some copies fetch calendar links through a small KinRook relay so browsers can read them. The relay passes the calendar straight back and stores nothing.
- **The parent PIN is a child lock.** It's stored scrambled, never sent anywhere and never put in backups. It keeps children out of the settings on a shared screen. It isn't strong security against an adult with the device.
- **Back up now and then.** Because everything lives on the device, clearing the browser or resetting the device would lose it. Use **Export family data** in the parent area. KinRook reminds you.

Full details: [Privacy note](docs/family-kit/PRIVACY.md).

## Calendars

Calendar links (iCal) are the recommended way to add calendars, and they work for school, club, Google and iCloud calendars. Signing in with Google is limited for now, because Google hasn't reviewed KinRook yet: you'll see a warning, and only a few accounts can connect.

## Help

- [Getting started](docs/family-kit/GETTING_STARTED.md)
- [Report a problem](docs/family-kit/REPORT_A_PROBLEM.md)
- Questions about the license? [Open a discussion](https://github.com/taliesin-fios/kinrook-app/discussions).

## License

**Source-available under the [PolyForm Shield License 1.0.0](LICENSE).** This is not an OSI-approved open-source license. You may use, copy and change KinRook for any purpose, except to provide a product that competes with KinRook, such as selling it or selling hosted access to it. The license states that a competing product counts as competing even when it's offered free. Read the [full license](LICENSE), which governs use, distribution and changes. This README is only a summary.

**Credit.** KinRook was created by [Taliesin Fios](https://github.com/taliesin-fios) (GitHub: taliesin-fios). Copies and forks must keep the license and the `Required Notice:` lines in [LICENSE](LICENSE) and [NOTICE](NOTICE).

**Name and logo.** The KinRook name and raven logo aren't covered by the license. A fork must use its own name and logo; saying it is "based on KinRook" is fine. See [NOTICE](NOTICE).

## For developers

React, TypeScript and Vite, with IndexedDB on the device as the only store. Electron and Capacitor wrap the same build for Windows and Android. Build, test and kiosk instructions are in [Developing KinRook](docs/DEVELOPING.md). Before sending a change, run:

```sh
npm install
npm run typecheck && npm run lint && npm test && npm run build
```
