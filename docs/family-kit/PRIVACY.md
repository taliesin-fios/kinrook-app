# KinRook privacy note

*Draft for families. Last reviewed 2026-12-11 against the app's code. Not legal advice; have it checked before using it as a formal privacy policy (Google's app verification needs one).*

**In short:** the KinRook app has no accounts, no ads and no analytics. Your family's information is saved on your own device. The app goes online only to load and to read calendars you choose to connect. The KinRook website (the page that describes the app) counts visits; see below.

## What KinRook stores, and where

Everything you enter stays in this device's storage:

- your family's names, chores, points, rewards and routines
- photo proof
- settings and your parent PIN

On the web, that storage is the browser's own storage. In the Windows app, it is the app's folder on the computer. On Android, it is the app's own storage. Nothing is copied to a KinRook server, because KinRook doesn't have one for family data.

There is no sync between devices. If you want your family on a second device, export a backup on the first and import it on the second.

## Your parent PIN

The PIN is saved on this device only as a scrambled code (a hash), never as the digits themselves. It is not part of backups and is never sent anywhere. The recovery code is handled the same way.

The PIN keeps children out of the parent settings on a shared screen. It is a child lock, not strong security: someone with full access to the device and technical knowledge could get past it.

## When KinRook uses the internet

- **Loading the app (web version).** The app is served from Cloudflare Pages. Like any website host, Cloudflare receives standard request information, such as your IP address, when the page loads. KinRook adds no tracking of its own.
- **Calendar links (iCal) you add.** KinRook downloads the calendar from the address you gave it. Some copies of KinRook pass these downloads through a small KinRook relay so browsers can read them. The relay passes the calendar straight back to your device and does not log or store the address or the calendar. The app says so when you add a calendar link, and you can tick **Never send this link through the relay** for any calendar you would rather keep off it. The desktop app never uses the relay.
- **Google Calendar, if you connect it.** You sign in on Google's own page. A small KinRook sign-in service completes the connection. It stores nothing: your sign-in key is locked, returned to your device and kept there. After that, KinRook reads your calendar directly from Google, and can only read, never change it. Google Calendar is limited for now (see the getting-started guide).

The app loads no outside scripts, fonts, ads, analytics or tracking.

## The KinRook website

The page that describes KinRook and links to the app counts how many people visit it, so we know whether families are finding it. [VISIT COUNTER — name the tool and what it records, e.g. page views and country, no cookies]. This happens only on that page. The app itself, where your family's information lives, counts nothing and sends nothing about how you use it.

## Backups

A backup is a file holding your family's data, and photos unless you leave them out. You can save one yourself, and the Windows app also saves them automatically on the same computer. It never includes the PIN, the recovery code, Google sign-in keys or private calendar addresses. Keep backup files somewhere private, because they contain your children's names and chore history.

## Children

KinRook is made for families to use together at home. Children's information is whatever a parent enters, and it stays on the family's device as described above. KinRook does not collect it.

## Deleting your data

- **Family Settings → Device & Data → Data & Advanced → Erase all data on this device** removes everything KinRook stored in the app on that device. It does not delete backup files, including the Windows app's automatic ones (see below). It asks for the PIN and for the word ERASE first.
- **Family Settings → Device & Data → Data & Advanced → Photo proof** sets how long photos are kept.
- Backup files are yours to delete. The Windows app also saves backups by itself, every week and before an import, in the `backups` folder inside its data folder (`%APPDATA%\kinrook\backups`, or `%APPDATA%\famcal\backups` on older installs). Delete those files too if you want nothing left.
- To remove Google's access, delete the Google calendar in KinRook, or remove KinRook from your Google account's security settings.

## Questions

Ask on [KinRook's GitHub issues page](https://github.com/taliesin-fios/kinrook-app/issues). You need a free GitHub account, and anything you post there is public, so leave out names, photos and calendar links.
