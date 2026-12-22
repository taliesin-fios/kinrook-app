# KinRook code health, performance and coverage-gap audit

**Date:** 2026-10-08
**Commit audited:** `5deec6a` (master, same as origin/master), with the uncommitted `tests/audit/` from the correctness audit in place
**Companion to:** `CHORE_APP_DEEP_AUDIT.md` (H1 to H25). Nothing here re-reports an H finding; where the two overlap, the H number is cited.

**Labels used on every finding**

- **Measured:** a number taken from a command or the browser. The command is given.
- **Confirmed (test):** reproduced by a test in `tests/health/` that was run. Defect tests are `it.fails` (they assert the correct behaviour, pass while the bug exists, and start failing once it is fixed; then drop `.fails`). Each one was also run once without `.fails` to check it fails for the stated reason; the failure messages are quoted.
- **Confirmed (browser):** reproduced in the built-in browser against the dev server, with the sample family from `resetDatabase()` and PIN `0000`, in the pane's own storage.
- **Code review only:** read in the code, not executed.

**What changed in the repo:** no production code. New files only: this report, `tests/health/*` (6 files), and `scripts/audit/bundle-breakdown.mjs` and `scripts/audit/unused-exports.mjs`. A throwaway git worktree in the scratchpad was used for the code-splitting experiment and has been removed; the local launch configuration was given two temporary entries and restored byte for byte. Nothing was installed, committed, pushed or deployed. `dist/` and `release/` were not touched (all builds went to scratch directories).

---

## Implementation status (updated 2026-10-08, branch `chore/code-health-2026-10-08`)

Phases 0 to 4 of section 7 are done, plus every remaining C finding with a test and most of the deep audit's H findings. One concern per commit, each through the full gate (typecheck, lint, all tests, build to a scratch folder). Not merged, pushed or deployed.

| Area | Done |
|---|---|
| 0. Hygiene | Comments moved or corrected; dead redemption writers, CalDAV/Outlook stubs and unused helpers removed; shared `parseBydays`, `memberIcons`, `generateId`, `actingParentId`; `formatPoints` everywhere; `"strict": true` stated; lint ignores; README |
| 1. Test-backed fixes | C1, C2, C5, C6, C7, C8, C10, C11 |
| 2. Kiosk freshness | C19 calendar re-sync, C20 daily auto-backup check, C21 service-worker updates, C22 IndexedDB version-change handlers |
| Remaining C findings | C3 member delete cascades to calendars, C4 zones for feeds without VTIMEZONE (built from Intl), C9 premium theme needs Pro (moot since 2026-12-09: Pro removed, every theme free) |
| 3. Bundle and kiosk | Admin, Calendar, Onboarding and ical.js load on demand (first-load JS 586 -> 385 kB raw, 156 -> 114 kB gzip; no >500 kB warning) with a stale-chunk reload; kiosk runs `npm run kiosk` (production build on port 5173, H25) |
| 4. Render hygiene | Screens subscribe to their own data (`useEventsInRange`; `void sources` removed); dashboard idle tick no longer re-derives balances (P4, H19); ChoresScreen cards no longer remount (P11) |
| Deep audit (H) | H1, H3, H4 (save reaches the child, edits reconcile copies, `scheduledFrom`), H5 (generation written in one transaction from disk), H6, H7, H9, H16 (+ boot repair of stranded requests), H18, H21, H22, H23 (+ a source-scanning backup-coverage test) |
| Storage durability and failed saves (2026-10-21) | **C23 fixed:** `navigator.storage.persist()` is requested at boot (family exists), after onboarding and after each manual export; a manual export now records `lastManualBackupAt`; Admin shows "Last backup: N days ago" and whether the browser agreed to keep the data, plus a "Back up now" banner past 14 days (web, iPad, Android; not Electron, which backs itself up). **C24 fixed:** a root `SaveFailureToast` says "That didn't save" in plain words (a storage-full message for `QuotaExceededError`), with "Try again" where the action can be redone; ChoresScreen's tap reports a failed write, removes the sparkle and shows no undo toast; Member, Chore, Reward and Routine editors await `onSave` and keep the form open with an inline message; a global `unhandledrejection` listener reports any storage error nobody caught (not unrelated failures such as a calendar fetch). **C25 fixed:** `SectionErrorBoundary` around every Admin section (through `SettingsSection`), around Admin as a whole (full screen, Close returns to the family or child screen) and around each child tab (Close returns to the family screen). Tests: `tests/saveDurability.test.tsx`. Not done from C24's suggestion: the type-aware promise lint rules |
| Decided with the owner | H2 chores are retired, not deleted (Restore available; no-history chores still removed). H13 "Count days the screen was off" setting, on by default: missed days recorded (max 7) and break streaks, hidden from the child's list. H12 "↩ Send back" with a note the child sees. H8 PIN: lockout after 5 wrong tries (30 s doubling to 15 min), one-time recovery code (Forgot PIN?), no PIN creation from a child's screen; C13 keyboard entry; C12 onboarding saves the PIN only with the family |

**Suite now:** 875 passed (859 before the 2026-10-21 C23 to C25 work, plus 16 in `tests/saveDurability.test.tsx`), no expected failures: every reproduction test from both audits now asserts fixed behaviour.

Fixed along the way: a 1-in-64 flaky Google broker test, and five test fixtures that seeded state only in memory (a state the app cannot reach now that more writes decide from disk). Four audit "controls" that documented a bug were rewritten to assert the fix.

**Not done:** H11 per-parent identity ("approved by" is still the first parent); code-review-only items H10, H14, H15, H17, H20, H24; Phases 5 to 9 (structural splits, remaining write discipline, photo storage, the rest of accessibility and i18n, platform hardening).

**Still to deploy for any of this to reach families:** the web build, the Windows build, the `google-auth` Worker (C8), and on each kiosk a re-import of `kiosk/DevServer-Task.xml` (H25, see README).

## 1. Summary: top 5 wins by value against risk

| # | Win | Why it matters | Risk | Evidence |
|---|---|---|---|---|
| 1 | **Re-sync calendars on a timer** (for example every 30 minutes and on `visibilitychange`), the same way `App.checkDay` already re-runs chore generation | A wall kiosk never reloads, and today calendars sync only at boot or when a parent presses Sync. External events go stale for weeks; once the boot sync is 90 days old the look-ahead window is empty (C19) | Low: one interval in `App.tsx`, `syncAll` already skips sources that need reconnecting | Code review only (every `syncAll` caller listed) |
| 2 | **Stop a Google outage from disconnecting a calendar** (C8) and **stop a finished sync from resurrecting a deleted feed** (C1) | One 500/503/429 from Google parks the source as "Reconnect required" until a parent signs in again; deleting a feed mid-sync brings it back after a reload | Low: two small, local changes, both with `it.fails` tests ready | Confirmed (test) |
| 3 | **Fix the EventEditor end date** (C10) | Adding an event for any future day fails with "End must be after start" unless the parent also changes the end date. This is the most common thing a parent does in that editor | Very low: move the end date with the start date | Confirmed (test) |
| 4 | **Lazy-load Admin, Calendar, Onboarding and ical.js** | First-load JS drops from 586 kB to 379 kB raw (156 to 112 kB gzip, -29%) and the >500 kB build warning goes away. Matters most for a first web visit on a slow tablet, not for the local kiosk | Low: the spike needed 15 changed lines in 4 files and type-checked clean | Measured (spike build) |
| 5 | **Turn on type-aware lint for promises** (`no-floating-promises`, `no-misused-promises`) and add a minimal CI | 34 floating promises and 81 promise-returning event handlers today, which is where "the save failed and nobody was told" lives (C24). There is no CI at all | Low for the rules (warn first), none for CI | Measured |

Honourable mentions: the kiosk should not run the Vite dev server (it ships 3.9 MB of unminified JS in 107 requests, against 586 kB in 4; H25); photos should move out of the instance rows before a family has a year of them (47.9 MB of IndexedDB for two years at one photo per child per day, Measured).

**Things that turned out fine** (details in section 8): no timer or listener leaks over a simulated 72 hours; the store stays fast at five years of history; the "ineffective dynamic import" warning no longer appears; TypeScript strict mode is already on (TS 6 default).

---

## 2. Baseline measurements

Machine: Windows 11, Node 24.14.1, 16 logical CPUs. Scratch builds went to the session scratchpad, written below as `<scratch>`.

### 2.1 Gates

| Command | Result |
|---|---|
| `npm run typecheck` | Pass, 6.2 s |
| `npm run lint` | Pass, 0 problems, 10.1 s |
| `npx vitest run --dir tests` (before this audit) | 64 files, **708 passed, 28 expected fail**. Wall 14 to 16 s. Vitest phase totals: transform 8.7 s, setup 22.6 s, import 13.4 s, tests 6.9 s, **environment 126 to 148 s** |
| `npx vitest run --dir tests` (after adding `tests/health/`) | 70 files, **719 passed, 53 expected fail** (28 original + 25 new). Wall 17.1 s |
| `npx vitest run --dir tests/audit` | 15 passed, 28 expected fail: unchanged |
| `npx vite build --outDir <scratch>/build-base --sourcemap` | Pass, 0.9 s build. >500 kB chunk warning. Browserslist warns caniuse-lite is 6 months old (1.0.30001787, published 2026-04-08). PWA: **precache 25 entries, 764.04 KiB** |

### 2.2 Bundle (Measured: `node scripts/audit/bundle-breakdown.mjs <scratch>/build-base 40`)

Main chunk `index-*.js`: **591.4 kB minified, 158.2 kB gzip**. Attributed bytes:

| Share | Module group |
|---|---|
| 174.3 kB (30.2%) | react-dom |
| **75.8 kB (13.1%)** | **ical.js** (only needed when a feed syncs) |
| **60.4 kB (10.5%)** | `components/parents` (editors, GameTimePanel 10.1 kB) |
| **45.3 kB (7.8%)** | `screens/Admin/AdminScreen.tsx` |
| 29.3 kB | screens/Chores |
| 23.6 kB | screens/Dashboard |
| 22.4 kB | lib |
| 19.7 kB | store |
| 17.5 kB | screens/Home |
| 16.6 kB | screens/Rewards |
| **14.9 kB** | **screens/Onboarding** (runs once per install) |
| 12.6 kB | db (of which `seeds.ts` 6.6 kB, sample family and starter data) |
| 9.2 kB | screens/Calendar |

Other chunks: `@capgo/capacitor-social-login` web and TikTok provider code (**40.1 + 13.3 + 8.7 kB**) and `@capacitor/core` (7.8 kB). The social-login chunks are only reached on native, but Workbox precaches them on the web anyway.

First-load JS (entry plus everything `index.html` preloads), Measured with a small gzip script over the build output: **586.3 kB raw, 156.4 kB gzip**.

### 2.3 Store timings (Measured: `npx vitest run tests/health/scale.health.test.ts --reporter=verbose`, isolated run, jsdom + fake-indexeddb, so relative figures)

| History | Rows | loadAll | generate | one tap (`updateInstance`) | dashboard derive (3 kids) | backup | backup size |
|---|---|---|---|---|---|---|---|
| 2 years | 21,900 | 61 to 64 ms | 14 to 17 ms | 1 to 2 ms | 19 to 20 ms | 64 to 66 ms | **4.5 MB** |
| 5 years | 54,750 | 157 to 170 ms | 31 to 39 ms | 2 to 3 ms | 24 to 30 ms | 161 to 168 ms | **11.4 MB** |
| 2 years + 1 photo/child/day | 21,900 (2,190 photos) | 85 ms | 22 to 27 ms | 1 ms | 8 to 14 ms | 81 to 85 ms | **60.2 MB** |

The same in **real Chromium IndexedDB** (Measured, browser pane, sample family of 3 children and 6 chores, two years = 13,140 rows):

| | IndexedDB usage | `getAll(choreInstances)` | `loadAll` | JS heap after load |
|---|---|---|---|---|
| No photos | 5.1 MB | 68 ms | | |
| + 2,190 photos at 18 KB each | **47.9 MB** | 191 ms | 236 ms | 112 MB |

Real photo sizes from `compressImage` (Measured, browser, synthetic 4032x3024 sources): busy noise 23.3 KB data URL, photo-like 18.5 KB, smooth gradient 3.2 KB, 20 to 146 ms each. The 320 px / 0.7 settings already keep each photo small; the problem is volume and where they live, not per-photo size.

### 2.4 Render counts (Measured: `npx vitest run tests/health/dashboardRenders.health.test.tsx --reporter=verbose`, development React in jsdom, 21,900 instances, Clock mocked out)

| Window | Commits | Render time | `getLedger` / `getPendingPoints` / `getStreak` calls |
|---|---|---|---|
| Mount | 2 | 92 to 104 ms | 6 / 6 / 6 |
| Idle 1 minute | 1 | 10 to 12 ms | 3 / 3 / 3 |
| Idle 60 minutes | 60 | 566 ms | 180 / 180 / 180 |
| 5 chore taps | 5 | 55 ms | 15 / 15 / 15 |
| Parent re-render, no data changed | 1 | 13 ms | 3 / 3 / 3 |
| Calendar source added | 0 | 0 | 0 |

### 2.5 Kiosk soak (Measured: `npx vitest run tests/health/kioskSoak.health.test.tsx --reporter=verbose`)

72 simulated hours on the family screen in 5-minute steps, with midnight regeneration, a child finishing chores each day at 17:00, and 4 timed events a day:

| | t+0 | t+24h | t+48h | t+72h |
|---|---|---|---|---|
| Fake timers pending | 2 | 2 | 2 | 2 (peak 4) |
| window / document listeners | 0 / 1 | 0 / 1 | 0 / 1 | 0 / 1 |
| Toasts on screen | 0 | 0 | 0 | 0 |
| "Already chimed" ids in sessionStorage | 0 | 4 | 8 | 12 |
| Instances in memory | 30 | 60 | 90 | 120 |

### 2.6 Kiosk dev server against a production build (Measured, browser pane plus `Get-Process`)

| | Dev server (`npm run dev`, what `kiosk/` runs) | `vite preview` of the base build | Spike build (lazy screens) |
|---|---|---|---|
| JS requests on first load | **107** | 4 | 9 |
| JS decoded | **3,938 kB** (unminified, dev React) | 586 kB | 379 kB |
| Transferred | 29 kB (cache-warm) | 168 kB | 124 kB |
| DOMContentLoaded (localhost) | 105 ms (warm) | 121 ms | 139 ms |
| Server process working set | **169 MB** (212 MB private), 4.2 s CPU | 101 MB | 102 MB |

On localhost the load times are within noise; the difference is in code shipped, memory, and the dev-only code paths (HMR client, the "Unlock Pro (dev)" toggle, React dev checks).

### 2.7 Test-suite speed experiments (Measured: same suite, CLI flags only, no config edits, two runs each)

| Variant | Vitest duration | Result |
|---|---|---|
| Default (`forks`, isolated) | 16.2 to 16.8 s | Green |
| `--pool=threads` | 15.1 to 15.4 s | **1 failure:** the H21 timezone test, because `process.env.TZ` cannot be changed per worker thread |
| `--no-isolate` | **10.2 s** | Green |
| `--pool=threads --no-isolate` | 9.7 s | Same H21 failure |
| 20 pure-logic files alone, jsdom | 4.5 s (environment 35 s cumulative) | Green |
| Same 20 files, `--environment node` | **1.45 s** | 7 failures, all in `icalRelay.test.ts`, which needs `window` |
| 11 IndexedDB-only files, jsdom vs node | 2.8 s vs **1.24 s** | Green under node |

### 2.8 Dependencies (Measured: `npm audit --json`, `npm audit --omit=dev --json`, `npm outdated --json`, `npm ls vite vite-plugin-pwa`)

- `npm audit`: 36 total (4 critical, 21 high, 10 moderate, 1 low).
- `npm audit --omit=dev`: **2 critical, both `@capacitor/android` / `@capacitor/ios` 8.4.1** (remote content at the app origin through the proxy path, GHSA-rvm3-566m-v7fv, fixed in 8.4.3).
- `npm ls` reports `vite@8.0.7 invalid` against `vite-plugin-pwa@1.2.0`'s peer range (`^3 ... ^7`). **`vite-plugin-pwa@1.3.0` and `2.0.0` both declare `^8.0.0`**, so a minor bump removes the clash and the need for `--legacy-peer-deps`.

---

## 3. Cleanup findings (Part A)

### 3.1 Oversized files: proposed seams and the smallest safe first cut

| File | Lines | Seams (by responsibility) | Smallest safe first cut |
|---|---|---|---|
| `src/screens/Admin/AdminScreen.tsx` | 1,817 (one 1,510-line component, about 48 store selectors and 40 `useState`) | (a) the 4 trailing components `Banner` 1595, `ApprovalRow` 1610-1735, `ItemRow` 1737, `MemberList` 1766; (b) one component per section: Pending Approvals 711-766, Overview 772-890, Family 894-919, Chores and Rewards 922-1201 (280 lines, 7 sub-heads), Events 1204-1244, Calendars 1249-1329, Game Time 1333-1379, Appearance 1381-1427, Behavior 1430-1468, Security 1471-1473, Pro 1476-1538, Data 1541-1584; (c) the handlers 257-595 into hooks (`useApprovalActions`, `useMemberActions`, `useCalendarActions`) | Move (a) to `src/screens/Admin/parts/*.tsx` unchanged. Zero behaviour change, and each section component can then select only its own store slices, which also stops all 11 sections re-rendering on every `instances` change |
| `src/screens/Chores/ChoresScreen.tsx` | 1,310 | `LittleChoresView` 849-1040 and `KidChoresView` 1045-1310 are already separate; the **big layout is inline** (567-841); `ExtrasEntry` 345, `PastChoreCard` 390 and `ChoreCard` 411 are **defined inside the render body**, so React sees a new component type on every render and remounts them (state and animation reset, wasted work); tap/undo/photo/skip logic is shared by all three layouts | Hoist the three inner components to module level, passing what they close over as props. Not a pure refactor in the strict sense (it stops remounts), so ship it alone with a render-count test |
| `src/store/choreStore.ts` | 1,252 | (a) generation 1143-1250 plus helpers `parseBydays` 228, `resolveWeekDays` 249, `weekDayDate` 263, `assigneesForOccurrence` 440; (b) rewards and redemptions 799-1080; (c) adjustments (`applyPenalty`, `grantBonusPoints`, `claimBonusChore`, `submitFreeformExtra`) 690-795; (d) settings toggles 600-673; (e) derived getters (the ledger itself already lives in `lib/ledger.ts`) | Extract the **decision** part of `generateInstances` into a pure `planGeneration(chores, instances, today, approvalDefault) -> { toAdd, toUpdate }` in `lib/generation.ts`. Pure move, easy to test, and it is exactly what H5's transactional fix needs: the same function can then run inside a `dbTransition*` callback |
| `src/screens/Dashboard/FamilyDashboard.tsx` | 1,158 | Main component 49-538; `FamilyWeekCalendar` 589-777, `ParentActionBanner` 781, `NextUpCard` 812, `ChildCard` 866-1040, `FamilyCoopMeter` 1044, `WeeklyLeaderboard` 1084, `RewardsReminder` 1121; data derivation 177-312 | Move the 7 sub-components to `screens/Dashboard/parts/`, then lift 177-312 into a `useDashboardData()` hook (which is where the memo fixes in 4.2 belong) |

### 3.2 Duplication (Code review only, all confirmed by search)

| Duplicate | Locations | Proposed change | Risk |
|---|---|---|---|
| `parseBydays` | `choreStore.ts:228`, `ChoreEditor.tsx:38` (identical) | Export once from `lib/` | None |
| Pending chore approvals filter (`status !== 'done' \|\| approvedAt`, then `describeInstance(...).requiresApproval`) | `AdminScreen.tsx:323-326`, `FamilyDashboard.tsx:253-256`; a near variant in `choreStore.getPendingPoints:1094` | `selectPendingChoreApprovals(instances, chores)` in `lib/choreStatus.ts`; a test that the banner count equals the Admin queue length | Low. Note H16: the two places already disagree about orphaned redemptions |
| Pending redemptions | `AdminScreen.tsx:328`, `FamilyDashboard.tsx:248`, `HomeScreen.tsx:217` | Same selector module | Low |
| `members.find((m) => m.role === 'parent')?.id` | `AdminScreen.tsx` 334, 347, 372, 389, 397, 612, 624, 873; `ChoreEditor.tsx:56` | `actingParentId(members)` helper. It is also the H11 "always the first parent" bug, so the helper is where the fix will land | None |
| Member icon string | `FamilyDashboard.tsx:577` `memberIcons`, `NotificationCenter.tsx:45` `memberIcons`, `CalendarScreen.tsx:~49` `attendeeIcons` | One `memberIcons` in `lib/` | None |
| `generateId` | `lib/utils.ts:5`, local copy `RoutineEditor.tsx:13` | Use the shared one | None |
| `localDateStr` with a different signature | `EventEditor.tsx:22` (takes an ISO string) vs `lib/utils.ts:19` (takes a Date) | Rename the local one `isoToLocalDate` | None |
| Hand-rolled "pt/pts" | `AdminScreen.tsx` 730, 949, 1019; `ChoresScreen.tsx:482`; `HomeScreen.tsx` 544, 634 | `formatPoints` (exists in `lib/utils.ts:30`) | None |
| Card logic across age layouts | Chores: three layouts each render card state, overdue styling and tap handling; Rewards: three layouts each compute affordability and pending state | A `useChoreCardModel(inst)` and `useRewardModel(reward)` that return labels/flags; layouts keep their own markup | Medium: touches every child screen; do after the screens have render tests |

### 3.3 Dead or misplaced code

`node scripts/audit/unused-exports.mjs` (TypeScript compiler API over `tsconfig.app.json`, 397 exports scanned, 2.4 s) Measured:

| Finding | Detail | Proposal |
|---|---|---|
| 8 exports with no reference anywhere | `caldav.ts` `fetchCalDAVEvents`, `pushCalDAVEvent`; `outlook.ts` `fetchOutlookEvents`, `pushOutlookEvent`; `gameTime/providers.ts` `providerById`; `history.ts` `describeSession`, `isAdjustmentRow`; `speech.ts` `stopSpeaking` | Delete the CalDAV/Outlook stubs (the handoff rule is not to advertise unavailable providers) or keep them behind a clear "not built" comment; delete the other four or use `stopSpeaking` on unmount where `speak` is used |
| 30 exports used only by tests | Mostly legitimate test seams (`__resetDbSingleton`, `dbClear`, `BACKUP_CONFIG_KEYS`). **`clearPin`** is test-only: keep it, it is the primitive H8's PIN recovery needs | Keep; prefix true test seams with `__` |
| 62 exports used only in their own file | e.g. all `seed*` arrays in `seeds.ts`, many `*_KEY` constants, `isPrivateHost` | Drop the `export` keyword where nothing outside should depend on it; low value, do opportunistically |
| `addRedemption` / `updateRedemption` | Store methods (`choreStore.ts:73-74`, impl 1070/1075), **no caller in src or tests**; they bypass the transactional redemption path | Delete. Leaving a non-transactional write path next to the transactional one invites the H5 class of bug back |
| `void sources` in `App.tsx:296-297` | Looks dead, **but is load-bearing.** `App` subscribes to calendar `sources`; every sync ends with `updateSource`, which re-renders `App`, which re-renders `HomeScreen`, which re-renders `CalendarScreen`. `CalendarScreen` subscribes only to the stable `getEventsInRange` function, and on its own **does not re-render when an event is added**: Confirmed (test) `[health-render] CalendarScreen standalone: commitsAfterAddEvent=0 newEventShown=false` | First make `CalendarScreen` subscribe to `events` (as `FamilyDashboard` already does at 63-65), then delete `sources`/`void sources`. Removing it first would make the child Calendar tab stale after a sync |
| Same stable-getter pattern in `RewardsScreen` | Balance via `getTotalPoints`, no `instances` subscription. Standalone, a completion moves the balance 21915 to 21916 with **0 re-renders**: Confirmed (test). Masked in the app because the parent `HomeScreen` subscribes to `instances` | Subscribe to `instances` in `RewardsScreen` so it does not depend on its parent |
| Pro "dev toggle" | `AdminScreen.tsx:1507-1537`, gated by `import.meta.env.DEV`, guarded by `scripts/release.mjs` (`FORBIDDEN_IN_BUNDLE`) and `tests/proDevGate.test.tsx`. Fine in a production build. **Visible on the kiosk**, which runs the dev server (H25) | Remove before store submission. The real blocker is the production purchase stub (`ProUpgradeModal.tsx:23-24`, "Stub: directly unlocks"), already on the June 30 commercialization list. **Done 2026-12-09:** Pro, the toggle and the stub are all removed (KinRook is free); the release grep stays |
| `restorePurchase` | `proStore.ts:28-31` has the same body as `loadProStatus` | Will be replaced by the IAP restore; until then, alias it |
| `ineffective dynamic import` of `indexedDB.ts` | **No longer reported** by `vite build` (Measured). The only dynamic import is inside the `DEV` branch, which production removes | Delete the dynamic import with the dev toggle; no other action |

**Misplaced or wrong doc comments** (Code review only):

| Location | Problem |
|---|---|
| `choreStore.ts:283-315` | The doc blocks for `assigneesForOccurrence` (defined at 440) and `resolveInstanceValue` (re-exported at 438) sit above `randomSuffix` at 316 |
| `choreStore.ts:76-80` | The `getLedger` doc sits above `requestReward`'s doc in the interface; `getLedger` itself (117) has none |
| `AdminScreen.tsx:353-370` | Two doc blocks for `approveAllRedemptions`; the first is an older version of the second |
| `AdminScreen.tsx:158` | "Which child a deduction is being written for" sits above `editingRoutine`; it belongs to `penaltyFor` at 161 |
| `AdminScreen.tsx:1331` | An "Appearance" divider directly above the Game Time section |
| `AdminScreen.tsx:1432` | "Event notifications" above the idle-timeout sub-head |
| `AdminScreen.tsx:3` | The header's section list no longer matches the 11 sections |
| `indexedDB.ts:42` | Orphan doc line above another doc block |
| `ical.ts:63` | Says "±90 days"; the code is 30 back, 90 ahead |
| `tests/setup.ts:5` | Still tells you to `npm install -D fake-indexeddb` |
| `ChoresScreen.tsx:847` | A stray `import type` in the middle of the file |

**README.md** (Code review only): tech stack says React 18 (`:5-11`; it is 19) and omits the Workers; "Project structure" (`:210-248`) describes Phase 0 and calls `google.ts` a stub; "Phase roadmap" (`:252-259`) ticks only Phase 0. Replace both sections with a short, current map, or point to `PROJECT_CONTEXT.md`.

### 3.4 Comment density

The "why" comments are the best thing about this codebase and most should stay: the transaction rules in `indexedDB.ts`, the boot-guard in `App.tsx`, the `navigateFallback: null` note in `vite.config.ts`, and the rollover notes in `FamilyDashboard.tsx:186-192` all guard decisions someone would otherwise undo.

Candidates to move to git history or `KINROOK_TROUBLESHOOTING.md` (Code review only), because they narrate a past bug rather than explain the current code:
- `CalendarScreen.tsx` around 358: a paragraph about "an earlier version of this file" and a removed `!`.
- `choreStore.ts:1106-1110` is borderline and worth keeping (it explains why adjustments are excluded); compare it with the CalendarScreen paragraph, which explains code that is no longer there.
- `NotificationCenter.tsx:63-65`: explains how the effect satisfies the lint rule rather than what it does.

Rule of thumb for the cleanup: keep a comment when deleting the line it guards would reintroduce a bug; move it when it describes a version of the code that no longer exists.

### 3.5 Type safety

| Finding | Label | Detail | Proposal |
|---|---|---|---|
| Strict mode | Measured | Neither tsconfig sets `"strict"`, but **TypeScript 6 defaults it on**: `tsc -p tsconfig.app.json --noEmit --strict` adds **0** errors in `src/`. Not a gap | Set `"strict": true` explicitly anyway so a downgrade or a copy of the config cannot silently drop it |
| `noUncheckedIndexedAccess` | Measured | Would add **32 errors in `src/`** (235 including tests) | Worth it later; do it per directory, `lib/` first |
| `indexedDB.ts` per-store overloads | Code review only | Each of `dbGetAll/dbGet/dbPut/dbPutMany/dbDelete/dbClear` lists 10 overloads and an implementation that casts `store as 'familyMembers'` (247, 262, 277, 292, 294, 311, 678), plus `os.put(row as never)` at 732. The Sept 14 lesson is that a union of store names cannot call these | One generic per function over the existing `KinRookDB` schema: `function dbPut<S extends StoreName>(store: S, value: StoreValue<S>)`, where `StoreName = StoreNames<KinRookDB>` and `StoreValue<S> = StoreValue<KinRookDB, S>` from `idb`. Same safety, accepts unions, removes about 60 lines. Proven by `npm run typecheck` alone |
| `gameTimeStore.ts:347` | Code review only | `settleSession({ id } as GameSession, now)` passes a 1-field object typed as a full session | Change `settleSession` to take an id |
| JSON at module boundaries | Code review only | `familyStore.ts:49` (`ChildSession` from localStorage), `google.ts:310` (`GooglePendingSource`), `google.ts:180-186` (`Grant`), `google.ts:388-407` (7 casts on the Google API response), `backup.ts:152` (after partial checks) | Small type guards at each parse site; the backup one matters most because the file comes from outside |
| `!` after lookups | Code review only | `ChoresScreen.tsx` 201, 221, 228, 242 and `RewardsScreen.tsx` 52, 64, 67 (`activeChild!` inside closures after an early return: safe today, brittle); `choreStore.ts:1120,1127`, `FamilyDashboard.tsx:221` (`map.get()!` on a map just filled: safe) | Capture a non-null local before the closures |
| `any` | Code review only | 9 uses: 8 in `ical.ts` (jCal shapes), 1 in `platform.ts:26` (`window.Capacitor`) | ical.js 2 ships types; try removing the `@ts-ignore` at `ical.ts:52-54` and typing with `ICAL.Component` / `ICAL.Event`. `platform.ts` can use `Capacitor.isNativePlatform()` from `@capacitor/core`, which is already in the main chunk |

### 3.6 Consistency: how each store action persists (Code review only)

| Pattern | Actions | Safe? |
|---|---|---|
| **Decide and write inside one IndexedDB transaction** | `requestReward` (`dbCreateRedemption`), `approveRedemption` / `refundRedemption` (`dbTransitionRedemption`), `rejectRedemption` (`dbTransitionRedemptionRow`); `startSession` (`dbStartSession`), `pause` / `resume` / `end` / `settleSession` (`dbTransitionSession`), `extendSession` (`dbTransitionSessionWithWallet`); `replaceSourceEvents` (`dbReplaceEvents`); backup import (`dbReplaceFamilyData`) | Yes |
| **Write the caller's object, then update memory** (new ids or whole-object replace) | `addChore`, `updateChore`, `addInstance`, `updateInstance`, `addReward`, `updateReward`, `addRoutine`, `updateRoutine`, `addMember`, `updateMember`, `addSource`, `updateSource`, `addEvent`, `updateEvent`, `adjustMinutes`, `addRedemption`, `updateRedemption` | Fine for new ids. For updates, last writer wins, and memory is replaced by id: acceptable for single-editor objects (chores, members), **not** for objects two flows touch (instances: H5; sources: C1) |
| **Read memory, await, write** (decision made from a snapshot) | `generateInstances` (H5), `approveInstance` (H9), `setRequireApprovalDefault`, `claimBonusChore` (H6), `applyPenalty`, `grantBonusPoints`, `submitFreeformExtra`, `syncSource` (C1), `replaceSourceEvents`' memory merge (C2) | No: every confirmed integrity bug in both audits is in this row |
| **Read memory, then several separate transactions** | `removeChore` (H2), `removeRoutine`, `purgeMember` (H15, and C3), `removeSource`, `gameTimeStore.forgetMember` | No: partial failure leaves orphans |

**Target pattern** (not implemented): any action whose result depends on existing rows calls a `dbTransition*` helper whose `decide(rowsFromDisk)` callback is synchronous and returns the rows to write; the helper returns the authoritative rows, and the store **upserts them by id** into memory (never `[...kept, ...incoming]` from a snapshot). Cascading deletes run in one transaction over every affected store. Plain `put` stays only for brand-new ids. `planGeneration` from 3.1 is the first consumer.

---

## 4. Performance findings (Part B)

| # | Finding | Label | Before | Expected after | Proposal |
|---|---|---|---|---|---|
| P1 | No code splitting; one 591 kB chunk | Measured (spike) | First-load JS **586.3 kB raw / 156.4 kB gzip**, 1 big chunk, build warning | **378.8 kB raw / 111.7 kB gzip (-35% / -29%)**, no warning. Admin 110 kB, ical.js 77 kB, Onboarding 16 kB, Calendar 9.6 kB become on-demand chunks | `React.lazy` + `Suspense` for `AdminScreen` (from `HomeScreen` and `FamilyDashboard`), `CalendarScreen`, `OnboardingScreen`; `await import('ical.js')` inside `fetchICalEvents`. The spike diff was 15 lines in 4 files and type-checked clean. Editors and `GameTimePanel` ride along inside the Admin chunk automatically |
| P2 | PWA precache does not shrink with P1 | Measured | 764.04 KiB, 25 entries | 768.62 KiB, 35 entries (every chunk is still precached, which is what keeps offline working) | Leave as is for offline; optionally add `globIgnores` for the native-only `@capgo` chunks (about 62 kB) on the web build |
| P3 | Kiosk on the dev server (H25) | Measured | 107 JS requests, 3.9 MB unminified JS, 169 MB server working set | 4 to 9 requests, 379 to 586 kB, 101 MB server | Kiosk task builds once, then runs `npx vite preview --port 5173 --strictPort` against that build. **The port must stay 5173**: IndexedDB is per origin, so moving the kiosk to 4173 would strand every kiosk family's data (the same rule as the Electron 4173 port) |
| P4 | FamilyDashboard re-derives every child card every minute and on any parent re-render | Measured | Each idle minute: 1 commit, 10 to 12 ms (jsdom dev), 3x ledger + pending + streak + 4x event filter; 60 per hour = 566 ms/hour. A parent re-render with no data change costs the same | 0 commits per idle minute for the cards (only "starts in" text needs the tick) | `children` is a new array every render (149) and `todayStart`/`nextEnd` are new `Date`s (177-179), so `childData`, `leaderboardData` and `rewardInsight` memos always recompute. Memo `children` on `members`, key the memos on `todayStr` strings, and move the countdown tick into `NextUpCard`. **Honest scale:** about 1% of one core in jsdom dev, far less in production React. Worth doing because it is easy, not because the kiosk is slow |
| P5 | `getStreak` and `getLedger` scan all instances per child per render | Measured | 5 years: dashboard derive 24 to 30 ms (3 kids) | Unchanged until it matters | Not needed now. At 5 years the derive is still under a frame. Revisit at 10+ years or 6+ children |
| P6 | `updateInstance` maps the whole array; `generateInstances` runs `instances.some` per chore per assignee | Measured | Tap: 1 to 3 ms at 5 years; generate: 31 to 39 ms at 5 years | No change needed | Not worth changing. A `Map` index would help only past ~100k rows |
| P7 | `loadAll` reads whole tables | Measured | 157 to 170 ms at 5 years (jsdom); 236 ms in Chromium at 2 years with photos | Unchanged without photos; see P8 | No indexes or archiving needed for chore history alone. **Photos are the only thing that makes `loadAll` grow quickly** |
| P8 | Photo proof inline in instance rows and backups | Measured | 2 years at 1 photo/child/day: IndexedDB 5.1 MB -> **47.9 MB**, backup 4.5 MB -> **60.2 MB**, heap after load **112 MB**, every photo held in memory forever | Photos loaded only when a card or approval shows them; backups optionally without photos | DB v4: a `photos` store keyed by instance id holding a `Blob` (no base64, about -25% size), loaded on demand. Migration: v3 -> v4 upgrade moves `photoDataUrl` into the new store and deletes the field. Backup v4 carries photos in a separate top-level array (base64), and import still accepts v1 to v3 with inline `photoDataUrl`. Add a retention setting (for example "keep photos 30 days", default on) and an "include photos" checkbox on export. Pro-gated feature, so only Pro families are affected. **Since 2026-12-09 photo proof is free, so this now affects every family that uses it.** **2026-12-11: implemented on the photos and family-kit PR (stacked on #7):** DB v4 photos store with raw bytes, upgrade move, on-demand `ProofPhoto`, backup v4 with an "include photos" toggle, and retention (default Forever, pending owner decision). Checked in headless Chromium on 2026-12-11: with an old v3 tab holding a live connection and the new service worker active, a new tab upgraded to v4 without blocking, the photo moved as bytes, and the old tab ran the new build after its reload |
| P9 | Game-time 15 s tick | Code review only | `reconcileSessions` -> `dbLiveSessions()` does `getAll('gameSessions')` and filters, every 15 s, even with nothing running | One indexed read | The Sept 14 rule ("the tick must read one row, not whole tables") holds for the per-session transition but not for finding live sessions. Small today (sessions grow about 2,000/year for 3 kids). Add a `status` index in the next DB bump, or keep a persisted list of live session ids |
| P10 | Long-running kiosk memory | Measured | No leaked timers (2, peak 4) or listeners over 72 h; toasts clear | | Fine. The only unbounded state is `kinrook:notified-events` in sessionStorage (+1 id per chimed occurrence, about 1,500 per year at 4 a day), rewritten in full on every chime. Prune ids older than a day |
| P11 | ChoresScreen inner components remount every render | Code review only | `ExtrasEntry`, `PastChoreCard`, `ChoreCard` are new component types each render | No remounts | See 3.1 |

---

## 5. Coverage-gap bug register (Part C)

C-numbers match the test names: `npx vitest run --dir tests/health -t "C7"` finds the evidence for C7.

### 5.1 Confirmed

| # | Priority | Issue | Location | Reproduction | Impact | Fix | Label |
|---|---|---|---|---|---|---|---|
| C19 | **P1** | Calendars never re-sync on a running kiosk | `App.tsx:144` (boot) and `AdminScreen.tsx:476,486` (manual) are the only `syncAll`/`syncSource` callers | Leave the kiosk on for a week | New or moved external events never appear; the iCal window is fixed at boot (30 days back, 90 ahead), so after 90 days the future is empty; Google access tokens are refreshed only during a sync | Interval sync (30 min) plus on `visibilitychange`, with a single in-flight guard (which also prevents C2) | Code review only |
| C8 | **P2** | A Google 5xx or 429 permanently disconnects the calendar | `workers/google-auth/src/index.ts:324-329` | `guardsAndWorkers.health.test.ts` C8 x3: "expected true not to be true" | One bad minute at Google parks the source as `needsReconnect`; `syncAll` then skips it until a parent signs in again | Return `reconnect: true` only for `invalid_grant` (400/401); map 5xx/429 to a 502 "try again" | Confirmed (test) |
| C10 | **P2** | New event for a future day fails to save | `EventEditor.tsx:46-48` (end date defaults to today), 81-84 | `editorsA11y.health.test.tsx` C10: "expected vi.fn() to be called 1 times, but got 0 times" | "End must be after start" on the most common flow; the `min` attribute is only a hint | When the start date (or time) changes, move the end by the same amount if it is now before the start | Confirmed (test) |
| C1 | **P2** | Deleting a calendar while it syncs brings it back | `calendarStore.ts:139-185` writes `{...source}` back from its snapshot on success and error | `calendarSync.health.test.ts` C1: "expected [ 's1' ] to deeply equal []" | A parent deletes a feed and it is back after the next reload, syncing again (and its token with it) | Write back only if the source still exists (check and put in one transaction), and merge only the sync fields into the current row | Confirmed (test) |
| C3 | **P2** | Deleting a member leaves their calendars and events | `choreStore.ts:816-862` (`purgeMember`) and `familyStore.removeMember` never touch `calendarSources.ownerId` or `events.memberIds`. Deferred since July | `calendarSync.health.test.ts` C3: "expected [ 's1' ] to deeply equal []" | The departed member's feed keeps syncing to an invisible owner; the Google grant is never revoked; Admin shows a blank owner | Cascade inside the same transaction as the rest of `purgeMember` (see 3.6); revoke a Google source first | Confirmed (test) |
| C4 | **P2** | A feed that names a TZID without a VTIMEZONE block shows the wrong times | `ical.ts` (ical.js resolves TZIDs only from VTIMEZONE blocks in the feed) | `calendarSync.health.test.ts` C4: "expected '2026-10-10T17:00:00.000Z' to be '2026-10-10T14:00:00.000Z'" (10:00 New York read as 10:00 Los Angeles); the control with VTIMEZONE passes | Events off by the zone difference. Feeds from Google, iCloud and Outlook include VTIMEZONE; some school and club systems do not | Register IANA zones with ical.js (`ICAL.TimezoneService`) built from `Intl` for any TZID the feed references but does not define | Confirmed (test) |
| C2 | P3 | Two syncs, or a sync and a local add, overwrite each other in memory | `calendarStore.ts:104-112` | `calendarSync.health.test.ts` C2: "expected [ 'e2' ] to deeply equal [ 'e1', 'e2' ]" and "expected [ 'e1' ] to deeply equal [ 'e1', 'local-1' ]"; control: disk has both | Events vanish until the next reload. Boot `syncAll` plus a manual Sync is enough | Merge by `sourceId` against current state inside `set((s) => ...)`, not against the pre-await snapshot | Confirmed (test) |
| C5 | P3 | The relay's reason for refusing a feed is lost | `ical.ts:169-171` throws `TypeError('Relay returned HTTP …')` without reading the body | `calendarSync.health.test.ts` C5: got "This calendar could not be loaded. Th…" instead of "not allowed" | Parents get "the relay could not reach the provider" for "host not allowed", "too large" and "private network" | Read the relay's JSON `error` and show it | Confirmed (test) |
| C6 | P3 | No size cap on the web fetch path | `ical.ts:200` (`resp.text()`) | `calendarSync.health.test.ts` C6: a 6 MB feed "resolved … instead of rejecting" | The same feed is "too large" on desktop and through the relay but parsed in full in a browser | Check `Content-Length` and the text length against `ICAL_MAX_BYTES` | Confirmed (test) |
| C7 | P3 | URL guard misses 7 local or non-public host forms | `src/lib/urlGuardRules.ts:72-86` and its mirror `electron/urlGuard.cjs` (and so the relay Worker) | `guardsAndWorkers.health.test.ts` C7 x8: `[::ffff:127.0.0.1]`, `[::ffff:192.168.1.10]`, `[::]`, `localhost.`, `*.localhost`, `100.64.0.1`, `0.1.2.3` all pass the guard | Mainly the **desktop** app: a public feed can redirect the main-process fetch to a service on the family's own machine or LAN, and its response is parsed as a calendar. Limited (only VEVENT text surfaces) but real | Normalise IPv4-mapped IPv6 back to IPv4 before matching; add `::`, a trailing-dot strip, `.localhost`, 100.64/10 and 0/8; add the vectors to `tests/urlGuardVectors.ts` so the parity test covers both copies | Confirmed (test) |
| C9 | P3 | A premium theme survives on a free install | `theme.ts:207-212` (`loadAndApplyTheme` has no Pro check); `backup.ts:56` restores `themeId`; `proUnlocked` is not a backup key | `guardsAndWorkers.health.test.ts` C9: "expected true to be false" | Restoring a Pro family's backup, or a Pro lapse, keeps the paid theme | Fall back to the default theme when `!isPro && isThemePremium(saved)`, once IAP is real | Confirmed (test). **Moot 2026-12-09:** Pro removed; the C9 tests now assert every theme applies |
| C11 | P3 | Icon-only editor buttons have no spoken name | ✕ close in `EventEditor`, `ChoreEditor`, `RewardEditor`, `MemberEditor`, `CalendarSourceEditor`; − / + steppers in `ChoreEditor` and `RewardEditor` | `editorsA11y.health.test.tsx` C11 x5: e.g. `expected [ '✕', '−', '+' ] to deeply equal []`. Emoji pickers pass (readers speak the emoji name) | Screen-reader users hear "button" or "multiplication x" | `aria-label="Close"`, "Fewer points", "More points"; keep the test as the guard for new editors | Confirmed (test) |
| C12 | P3 | Onboarding saves the PIN before the family exists | `OnboardingScreen.tsx:368` (`savePin` at step 3; members are committed at the end) | Browser: after confirming PIN 1234 at step 3, `pinSaved: true`, `members: 0`; a reload restarts the wizard at step 1 with the PIN still stored | A family that abandons and restarts setup, then picks "Set one up later", still has the first PIN. `savePin(...).then(...)` also has no `.catch`, so on an insecure origin the keypad just fills and stops | Hold the PIN hash in wizard state and save it in `commitAndFinish` | Confirmed (browser) |
| C13 | P3 | The PIN pad ignores the physical keyboard | `PinGate.tsx` (no key handler) | Browser: typed "0000" on the keyboard, all four dots stayed empty | Windows desktop users with a keyboard must click digits | Handle digit, Backspace and Enter keys while the gate is open | Confirmed (browser) |
| C14 | P3 | Overlays do not trap focus; the screen behind stays in the tab order | All overlays (no `aria-modal`, `inert` or focus trap anywhere) | Browser: with the PIN gate open, 16 x Tab moved focus to the "12" day cell of the calendar behind it | Keyboard and switch users can operate the hidden screen behind a modal | `role="dialog"` + `aria-modal="true"`, `inert` on the app root while an overlay is open, initial focus into the overlay | Confirmed (browser) |
| C15 | P3 | Dashboard child cards read as one run-on string | `FamilyDashboard.tsx` `ChildCard` | Browser: accessible name "🦊EliPoints⭐1Chores today1/3📱 30 min extra screen time1/5📅Tomorrow · 4:00 PMEli's Soccer" | A screen reader user gets everything at once | `aria-label={`${name}, ${points} points, ${done} of ${total} chores done`}` | Confirmed (browser) |

### 5.2 Code review only (strong suspicions, not executed)

| # | Priority | Area | Issue | Location | Fix |
|---|---|---|---|---|---|
| C16 | P2 | Electron (N/A for web) | No `will-navigate`, `setWindowOpenHandler` or `setPermissionRequestHandler`, and no CSP. Any navigation away from `localhost:4173` hands that page the 4 preload bridges; `window.open` would create a second window with default preferences | `electron/main.cjs:395-405` | Deny navigation off-origin, deny `window.open` (open external links with `shell.openExternal` after an allow-list), add a CSP header in the static server |
| C17 | P3 | Electron (N/A for web) | `fetch-ical`: the 20 s timer is cleared before `resp.arrayBuffer()`, so a slow body has no timeout; the 5 MB cap is checked after buffering the whole body; `Content-Length` is not checked first | `electron/main.cjs:176-209` | Keep the abort signal through the body read and stream with a running byte count, as the relay already does (`workers/ical-relay/src/index.ts:160-182`) |
| C18 | P3 | Electron (N/A for web) | `save-backup` accepts any non-empty string with no size cap and writes it with synchronous fs calls on the main thread; same-day backups overwrite | `electron/main.cjs:121-141` | Cap (for example 200 MB, see P8), `fs.promises.writeFile`, write to a temp file and rename **Done 2026-12-11** (photos and family-kit PR): `electron/backupWriter.cjs`, async, 200 MB cap, temp file then rename, sweeps stale temp files; `tests/electronBackupWriter.test.ts` |
| C20 | P2 | Backup | Auto-backup (Electron only) runs only at boot, weekly; a kiosk that never restarts never backs up. Web and Android never auto-back up and nothing records the last manual export | `App.tsx:147`, `backup.ts:288` | Run `maybeAutoBackup` from the same once-a-minute `checkDay`; record `lastBackupAt` on manual export; see C23 |
| C21 | P2 | PWA | No update check or prompt. `registerType: 'autoUpdate'` installs a new service worker, but a kiosk tab that never navigates keeps running the old JS indefinitely | `vite.config.ts:11`; nothing in `src/` uses `virtual:pwa-register` | `registerSW({ onNeedRefresh })` with a periodic `registration.update()`, and reload at the next idle moment on the family screen (never mid-task) |
| C22 | P2 | IndexedDB | No `blocked`, `blocking` or `terminated` callbacks. When a future build bumps `DB_VERSION`, an old tab or the old kiosk window holding a connection blocks the upgrade indefinitely, and the new tab sits on "Loading" | `indexedDB.ts:102-175` | `blocking: () => db.close()` plus a "KinRook was updated, reloading" in old tabs; `blocked:` shows "Close other KinRook windows" |
| C23 (fixed 2026-10-21) | P2 | Storage durability (web) | Nothing calls `navigator.storage.persist()` and nothing nudges a parent to back up. Measured in the pane: `persisted() = false`, and `persist()` on a non-installed localhost origin returns `false` | `src/` (no `navigator.storage` anywhere) | See the platform table below. Call `persist()` after onboarding and after the first manual export (Chromium grants silently by engagement or install; Safari grants based on heuristics such as running as a Home Screen app). Show "Last backup: 23 days ago" in Admin and a gentle banner past 14 days on web/iPad |
| C24 (fixed 2026-10-21) | P2 | Error handling | Store writes are not caught at call sites. Example: `ChoresScreen.handleTap` (237-256) plays the sparkle, then `await updateInstance` can reject, leaving the chore undone with no message. `MemberEditor:53`, `ChoreEditor:113`, `RewardEditor:49` call `onSave` without awaiting it. No `unhandledrejection` handler. No `QuotaExceededError` handling anywhere. Only `EventEditor` and `CalendarSourceEditor` can say "Save failed". Type-aware lint finds 34 floating promises and 81 promise-returning handlers (Measured, 4.3) | as listed | A small `useSaveStatus()` / toast for failed writes; a global `unhandledrejection` logger that shows a non-blocking "Something didn't save" on the kiosk; turn on the lint rules in warn mode |
| C25 (fixed 2026-10-21) | P3 | Error handling | One error boundary in `main.tsx`; a render crash anywhere (for example in an Admin section) replaces the whole kiosk with the error screen | `main.tsx:8-42` | Section-level boundaries in Admin and around each child tab, with "Close" back to the family screen |
| C26 | P3 | Accessibility | No `aria-live` or `role="status"` anywhere: undo toasts (`ChoresScreen.tsx` 790, 998, 1280), event toasts, Admin banners and the PIN error are not announced | as listed | `role="status"` on toasts and banners; `role="alert"` on the PIN error |
| C27 | P3 | Accessibility | `prefers-reduced-motion` covers only the easter-egg, celebration and crow animations (`index.css:155-174`); not `crow-guide-enter`, the toast `badge-pop`, the PIN wiggle or Tailwind transitions | `index.css`, `NotificationCenter.tsx:127`, `PinGate.tsx` | One global reduced-motion block that zeroes animation and transition durations |
| C28 | P3 | Accessibility | Little mode marks overdue chores with colour only (`ChoresScreen.tsx:912-926`). Noted Sept 28 and in the deep audit's UX list; still open | | ⏰ icon plus a spoken "late" in the read-aloud text |
| C29 | P3 | Notifications | An event edited to a new time after it chimed never chimes again that session; chimes play only on the family screen, not while a child is on Home; the ids list grows (P10) | `NotificationCenter.tsx:81`, `FamilyDashboard.tsx:343` | Key the "already chimed" set by `id + start`; mount `NotificationCenter` at the `App` level |
| C30 | P3 | Workers | ical-relay: empty `ALLOWED_ORIGINS` means any origin; requests with no `Origin` header skip the check (`:204`); no rate limiting unless a `RATE_LIMITER` binding is added; the 4 KB body check counts characters, after reading the whole body. google-auth: one seal key with no key id, so rotation disconnects everyone; a sealed blob works as a bearer token for `/refresh` and `/revoke` for anyone who can reach the Worker | `workers/*/src/index.ts`, `wrangler.toml` | Ship non-empty allow-lists in the deploy docs; reject missing `Origin` for browser routes; enable the rate-limit binding by default; add a `kid` byte to the seal format (`v2.<kid>.<…>`) and accept the previous key for a grace period |
| C31 | P3 | Onboarding | `commitAndFinish` adds members one at a time with no catch; a failure part-way, then a retry, duplicates members with new ids; Skip is not disabled while finishing | `OnboardingScreen.tsx:298-353, 627-631` | One `dbReplaceFamilyData`-style transaction for the whole commit |
| C32 | P3 | Calendar | Google fetch stops at `MAX_EVENT_PAGES = 20` silently; ical.js `RANGE=THISANDFUTURE` exceptions are not applied; multi-day timed events show the day-1 start time on every day | `google.ts:46`, `ical.ts`, `CalendarScreen.tsx:163,325` | Surface truncation in `lastSyncError`; the other two are cosmetic |
| C33 | P3 | i18n | Week start hard-coded to Sunday (`CalendarScreen.tsx:21,205`, `HomeScreen.tsx:170,195`, `FamilyDashboard.tsx:183`, `gameTimeReports.ts:22-28`, "Resets every Sunday" copy in `AdminScreen.tsx:1464` and `OnboardingScreen.tsx:730`); 12/24-hour follows the device locale with no override; `formatMoney` is always `${symbol}${amount.toFixed(2)}` (prefix only, 2 decimals, wrong for JPY and for suffix currencies; negatives cannot occur because `pointsOwed` floors at 0); read-aloud defaults to `en-US` (`speech.ts:30`); "needs {gap} more pts" never pluralises (`FamilyDashboard.tsx:1141`, seen in the browser as "needs 3 more pts", so "1 more pts" is reachable) | as listed | A `weekStartsOn` setting (0 or 1) consumed by one `startOfWeek()` helper (H-audit noted leaderboard and rotation also count weeks from Sunday, so this touches rotation maths: needs the family-week tests); `Intl.NumberFormat(undefined, { style: 'currency', currency })` with a currency code instead of a symbol; `formatPoints` everywhere |
| C34 | P2 | Dependencies (Electron, N/A for web) | Electron 42.3.2 advisories mapped to what `main.cjs` uses: **Buffer byte-length (critical, GHSA-q6m5)**: `fetch-ical` uses `Buffer.from(arrayBuffer)` and `toString`: **affected**. **Popups dropping sandbox (2 x high, GHSA-hq2x, GHSA-gr2m)**: reachable because nothing denies `window.open` (C16). **File/HTTP protocol cross-origin reads (GHSA-j84w)**: no `protocol.handle` used: not affected. **`<webview>` Node in workers (GHSA-9qh4)**: no `webviewTag`: not affected. **ProtocolResponse.url session cache (GHSA-r4w5)**: not affected | `package.json` | Upgrade to `electron@42.11.x` (same major, `npm outdated` "wanted") before the next Windows build |

**Storage durability by platform (C23).** Verified against vendor documentation where noted; the rest is reasoning, marked as such.

| Platform | What can evict a family's data | Source |
|---|---|---|
| Web tab in Safari (iPad/Mac) | WebKit deletes all script-writable storage, IndexedDB included, after 7 days of Safari use without the user interacting with the site | WebKit, [Updates to Storage Policy](https://webkit.org/?p=14403) and the [7-day cap discussion](https://mjtsai.com/blog/2020/03/26/safari-13-1-third-party-cookie-blocking-and-7-day-script-writeable-storage/) |
| Safari Home Screen web app | Has its own day counter that only counts days the app is used, so a daily-use kiosk resets it; `persist()` is granted by heuristics that include running as a Home Screen app | Same WebKit page |
| Chrome / Edge tab or installed PWA | Best-effort storage is evicted least-recently-used under storage pressure; `persist()` is granted or denied silently by engagement, install or bookmark, and notification permission. Measured here: denied for a non-installed localhost origin | [web.dev, Persistent storage](https://web.dev/articles/persistent-storage) |
| Electron (Windows) | Lives in the app's `userData` profile; not subject to Safari's cap. Chromium quota eviction under disk pressure is possible in principle (reasoning, not verified) | Reasoning |
| Capacitor Android | App-private WebView storage, cleared by "Clear data" or uninstall (reasoning, not verified) | Reasoning |
| Capacitor iOS (WKWebView) | Whether WebKit's 7-day policy applies inside an app's WKWebView was not verified | Not verified |

---

## 6. Tooling recommendations (Part D)

### 6.1 Minimal CI (proposal; no `.github/` was created)

```yaml
# .github/workflows/ci.yml
name: ci
on: [push, pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci        # add --legacy-peer-deps until vite-plugin-pwa >= 1.3.0
      - run: npm run typecheck
      - run: npm run lint
      - run: npx vitest run --dir tests
      - run: npx vite build --outDir ci-dist
      - run: npm audit --omit=dev --audit-level=critical
```

Cost estimate (from 2.1): typecheck 6 s + lint 10 s + tests 17 s + build 5 s, plus about 60 to 90 s for `npm ci` with cache, so **about 2 to 3 minutes per push** on Linux. Free for a public repository; on a private repository on GitHub's Free plan, the 2,000 included minutes cover several hundred pushes a month (verify against the account's current plan). Use `ubuntu-latest`, not Windows (Windows minutes count double). The suite does not depend on Windows; H21 sets `TZ` itself.

### 6.2 Test speed

The whole suite is 17 s, so this is low value. If wanted, in order:
1. `test.projects` in `vite.config.ts`: a `node` project for the ~30 files that need neither DOM nor `window` (the 20 pure files minus `icalRelay`, plus the IndexedDB-only files) and a `jsdom` project for the rest. Measured: those groups run about 3x and 2x faster under `node`.
2. Do **not** switch to `pool: 'threads'`: it breaks the H21 timezone test (Measured).
3. `isolate: false` cut wall time 16.5 s to 10.2 s with everything green (Measured), but the stores are module singletons, so a future test that forgets to reset state would leak into the next file. Only with a shared `beforeEach` reset.

### 6.3 Dependency hygiene and upgrade order (no upgrades were made)

**Ships to users:** `@capacitor/android`/`ios` (critical, fixed 8.4.3), `electron` (critical/high, Windows build only), `react`, `react-dom`, `zustand`, `idb`, `ical.js`, `@capgo/capacitor-social-login`. **Build or dev only:** `vite` (high; also reaches users through the kiosk while it runs the dev server, H25), `vitest`, `@vitest/mocker`, `electron-builder` and its tree (`tar`, `app-builder-lib`, `@xmldom/xmldom`), `workbox-build`, `babel`, `postcss`, `browserslist`.

Proposed order, each a separate commit with the full gate:
1. `vite-plugin-pwa` 1.2.0 -> 1.3.0 (removes the peer clash; check the generated `sw.js` still has NetworkFirst and no `createHandlerBoundToURL`, per the Aug 28 notes).
2. `npx update-browserslist-db@latest` (lockfile only).
3. `@capacitor/*` 8.4.x -> 8.5.3 (fixes the 2 production criticals; run `npm run cap:sync` before any Android build).
4. `electron` 42.3.2 -> 42.11.x and `electron-builder` 26.8 -> 26.15 (Windows build; re-check AV behaviour per the Sept 5 notes).
5. `vite` 8.0.7 -> 8.3.x and `vitest` 4.1.3 -> 4.1.11.
6. Patch/minor bumps of React 19.3, `idb`, `zustand`, Tailwind 4.3, typescript-eslint.
7. Majors later and one at a time: ESLint 10, TypeScript 7, `vite-plugin-pwa` 2, Vitest 5, Electron 44.

### 6.4 Lint rules

| Rule | Measured today | Recommendation |
|---|---|---|
| `@typescript-eslint/no-floating-promises` | **34** (FamilyDashboard 14, AdminScreen 10, HomeScreen 6) | Add as `warn` with type-aware linting (`parserOptions.projectService: true`) on `src/`; the throwaway config ran in 8 s |
| `@typescript-eslint/no-misused-promises` | **81** (AdminScreen 45, ChoresScreen 15, GameTimePanel 7); almost all `onClick={async () => …}` | Add with `checksVoidReturn: { attributes: false }` to skip JSX handlers, then fix handlers one screen at a time |
| `@typescript-eslint/no-unnecessary-type-assertion` | 3 | Add as `error` |
| `react-hooks/exhaustive-deps` suppressions | 3 | See below |

Existing suppressions and whether each is still justified (Code review only):

| Location | Rule | Still justified? |
|---|---|---|
| `App.tsx:175` | exhaustive-deps (boot effect, `[phase, bootAttempt]`) | **Yes**: ref-guarded one-time boot, documented |
| `FamilyDashboard.tsx:204` | exhaustive-deps (`events` listed but not read) | **Workaround**: needed only because `getEventsInRange` is a stable getter. Filtering `events` directly removes the need |
| `FamilyDashboard.tsx:274` | exhaustive-deps (`childData`) | **No**: omits `chores`, `getTotalPoints`, `getPendingPoints` and `now` (H19) and includes unstable deps that defeat the memo (P4) |
| `ical.ts:52` | ban-ts-comment (`@ts-ignore` on the ical.js import) | Probably obsolete; ical.js 2 ships types. Try removing |
| `ical.ts:225-326` (7) | no-explicit-any | Partly; replace with ical.js types |
| `platform.ts:25` | no-explicit-any | No; use `Capacitor.isNativePlatform()` |

Also: `eslint.config.js` ignores only `dist`; add `release`, `android`, `build` and local worktree folders.

---

## 7. Phased plan

Each phase ships on its own, in order of risk. The gate for every commit is `npm run typecheck && npm run lint && npx vitest run --dir tests && npm run build` (build to a scratch `--outDir`). "Proof" names the tests that show behaviour did not change, or the `it.fails` tests whose `.fails` comes off.

| Phase | Contents | Risk | Proof |
|---|---|---|---|
| **0. Hygiene, no behaviour change** | Fix the misplaced doc comments, stale comments and README; delete `addRedemption`/`updateRedemption` and the 8 unused exports (keep `clearPin`); export `parseBydays` once; `memberIcons`, `generateId`, `actingParentId` helpers; `"strict": true` written explicitly; eslint ignores | Very low | Suite stays at its current count with no change in expected-fails; `node scripts/audit/unused-exports.mjs` shows the 8 gone |
| **1. Small correctness fixes with tests ready** | C10 (event end date), C8 (Google 5xx), C1 (deleted source resurrected), C2 (merge by sourceId), C5 (relay reason), C6 (web size cap), C7 (URL guard vectors in both copies), C11 (labels) | Low | Drop `.fails` on C1, C2, C5 to C8, C10, C11 (22 tests); `urlGuardParity.test.ts` stays green |
| **2. Kiosk freshness** | C19 interval calendar sync with an in-flight guard; C20 auto-backup on the minute check; C21 SW update check plus idle reload; C22 IndexedDB `blocking`/`blocked` handlers | Low to medium (timers on a kiosk) | Extend `kioskSoak.health.test.tsx` with an App-level mount: timers stay bounded, `syncAll` called on schedule, no sync overlaps |
| **3. Bundle** | P1 lazy screens and ical.js (the spike diff); kiosk task to `vite preview --port 5173` (P3, keeps the origin) | Low | Same suite; `bundle-breakdown.mjs` shows the main chunk under 300 kB and no warning; browser check that Admin, Calendar and Onboarding open, including offline after the SW has installed |
| **4. Render hygiene** | P4 dashboard memos and countdown tick in `NextUpCard`; `CalendarScreen` and `RewardsScreen` subscribe to `events`/`instances`, then delete `void sources`; hoist ChoresScreen inner components (P11) | Low to medium | `dashboardRenders.health.test.tsx`: idle minute goes from 1 dashboard commit to 0 card re-derives; "CalendarScreen standalone" shows the new event; "RewardsScreen standalone" re-renders |
| **5. Structural splits (pure refactors)** | AdminScreen parts and section components; FamilyDashboard parts and `useDashboardData`; `planGeneration` extracted from `generateInstances`; generic `indexedDB.ts` typing | Medium (large diffs, no behaviour change) | Whole suite with no count change; `familyWeek` and `weekSimulation` especially for `planGeneration`; typecheck proves the generic DB typing |
| **6. Write discipline** | Move chore writes, `purgeMember` (with C3) and `removeSource` onto `dbTransition*` per 3.6; this is also where the deep audit's H5, H9, H15 land | Medium to high | Drop `.fails` on C3 and the relevant H tests; `gameTimeConcurrency` stays green |
| **7. Storage** | C23 `persist()` plus the last-backup nudge; P8 photos to a `photos` store (DB v4, backup v4, import of v1 to v3 kept) with retention | Medium (DB version bump) | New migration test from a v3 database with inline photos; `backupVersion`, `backupRoundTrip` and `dbSelfHeal` stay green; real-Chrome check of the upgrade with an old tab open (C22 must ship first) |
| **8. Accessibility and i18n** | C13 to C15, C26, C27, C28, C33 (`weekStartsOn`, currency via `Intl`, `formatPoints` everywhere) | Medium (`weekStartsOn` touches rotation maths) | `editorsA11y.health.test.tsx` extended to overlays; `familyWeek`, `choreRotation` and `weeklyRollover.audit` green with both week starts |
| **9. Platform hardening** | C16 to C18 Electron guards and CSP (N/A for web); C30 Worker defaults and seal key id; dependency upgrades per 6.3; type-aware lint rules on | Medium | Electron smoke run of the packaged app; `googleAuthWorker` and `icalRelayWorker` tests extended for missing `Origin` and key rotation |

---

## 8. Looked at and found fine (do not redo)

- **No timer, listener or toast leaks** over 72 simulated hours on the family screen, with midnight regeneration and daily chime cycles (Measured, `kioskSoak.health.test.tsx`). `Clock`, `useNowTick`, `useIdleTimeout`, `NotificationCenter` and the App intervals all clean up (Code review only).
- **Store performance at 5 years** (54,750 instances): load under 200 ms, a tap 2 to 3 ms, generation under 40 ms (Measured). No indexes or archiving needed for chore history; only photos change that.
- **Photo compression** settings (320 px, quality 0.7) produce 3 to 23 KB per photo (Measured). Keep them.
- **`ineffective dynamic import` warning** is gone from production builds (Measured); the remaining dynamic import is DEV-only.
- **TypeScript strict mode** is on by default in TS 6; `--strict` adds 0 errors in `src/` (Measured).
- **No inline-derived Zustand selectors** returning fresh arrays or objects; the only computed selector (`EggHint.tsx:24`) returns a primitive (Code review only). The stale-data risk is the opposite one: stable getter functions (section 3.3).
- **Child screens' labelling**: dashboard, Home, Chores, Rewards and Calendar list view have no unnamed buttons; Admin has 49 aria-labels across 141 buttons with every section open (Confirmed (browser)). The gaps are the editors (C11), the month-view arrows, and overlays (C14).
- **`playChime`** reuses one `AudioContext` and recreates it only when closed (Code review only).
- **`pointsOwed`** floors at 0, so `formatMoney` never renders a negative amount today (Code review only).
- **Electron basics**: `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, sandbox on by Electron's default, single-instance lock, static server confined to `dist/` (backslash traversal is caught by the `startsWith(DIST_PATH + sep)` check), Google desktop flow uses PKCE S256 with `state`, a pinned read-only scope and a loopback redirect (Code review only).
- **Workers**: relay streams with a correct 5 MB cap and re-validates every redirect hop; google-auth seals with AES-256-GCM, a random 12-byte IV and AAD; neither logs URLs or tokens (Code review only).
- **Backup redaction**: calendar `tokenJson` and iCal URLs are removed from exports and the PIN hash is not exported (re-checked from the deep audit).
- **Kiosk origin**: moving the kiosk off the dev server must keep port 5173 (section 4, P3), for the same reason Electron must keep 4173.

---

## Appendix: new tests and scripts

| File | Kind | Tests |
|---|---|---|
| `tests/health/scale.health.test.ts` | Measurement | 3 (2 y, 5 y, 2 y + photos) |
| `tests/health/dashboardRenders.health.test.tsx` | Measurement | 3 (dashboard windows, CalendarScreen and RewardsScreen standalone) |
| `tests/health/kioskSoak.health.test.tsx` | Measurement | 1 (72 h) |
| `tests/health/calendarSync.health.test.ts` | `it.fails` C1 to C6 + 2 controls | 9 (7 expected fail) |
| `tests/health/guardsAndWorkers.health.test.ts` | `it.fails` C7 to C9 + 2 controls | 14 (12 expected fail) |
| `tests/health/editorsA11y.health.test.tsx` | `it.fails` C10, C11 | 6 (6 expected fail) |
| `scripts/audit/bundle-breakdown.mjs` | Sourcemap byte attribution, no dependencies | `node scripts/audit/bundle-breakdown.mjs <buildDir> [topN]` |
| `scripts/audit/unused-exports.mjs` | Unused-export finder on the TypeScript compiler API | `node scripts/audit/unused-exports.mjs` |

**Suite after this audit:** 70 files, 719 passed, 53 expected fail (28 deep-audit + 25 health). Before each release, the expected-fail count should only go down; a `.fails` test that starts passing reports as a failure, which is the signal to remove `.fails`.
