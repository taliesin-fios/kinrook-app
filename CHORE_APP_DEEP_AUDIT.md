# KinRook chore app: deep audit

**Date:** 2026-10-08
**Commit audited:** `5deec6a` (master, same as origin/master)
**Scope:** chores, scheduling, weekly rollover, rewards and points, parent/child permissions, data integrity, UX

**How to read this:** every finding is labelled with how it was established.

- **Confirmed (test):** reproduced by a test in `tests/audit/` that was run.
- **Confirmed (browser):** reproduced by driving the real app in a browser (dev server, sample family, isolated browser storage).
- **Code review:** read in the code but not executed. Treat these as strong suspicions.

The H-numbers match the test names in `tests/audit/`, so `npx vitest run --dir tests/audit -t "H2"` finds the evidence for H2.

No production code was changed. The only new files are `tests/audit/*` and this report. Nothing was committed, pushed or deployed. Real family data was not touched: tests use fake-indexeddb, and the browser runs used the browser pane's own storage.

**Status (2026-10-08, branch `chore/code-health-2026-10-08`, not merged):** fixed, with `.fails` removed from all 28 reproduction tests: H1-H9, H12, H13, H16, H18, H19, H21-H23, H25 (H2 by retiring chores, H13 with an on-by-default setting, H8 with lockout plus a recovery code, all as decided with the owner). H11 fixed 2026-12-26 with a "Who's here?" picker in Family Settings when there are several grown-ups (nobody is credited until one picks). Still open: the code-review items H10, H14, H15, H17, H20, H24. See CODE_HEALTH_AUDIT.md "Implementation status".

---

## 0. Summary

KinRook's core is in better shape than most chore apps:

- Points are derived rather than stored.
- Reward approval and game-time transitions are transactional.
- Completed chores keep a snapshot of their value.
- The 693 existing tests all pass.
- Every week-boundary mechanic I tried held up: Sat to Sun to Mon, double midnight ticks, multi-week jumps, a clock moving backwards, and the spring-forward DST week.

The real problems sit at the edges of that design, where a grown-up changes something that already has history:

1. **Deleting a reward that a child has asked for locks the child's points away for good.** The request disappears from the Admin queue, but the dashboard keeps saying "1 reward request needs your attention" forever, and the points stay reserved. *(P1, H16)*
2. **Deleting a chore deletes every point a child ever earned from it.** If those points were already spent, the child is left with a hidden debt that silently eats their next earnings. The confirmation only says `Delete "X"? Can't undo.` *(P1, H2)*
3. **A chore added or edited in Admin doesn't reach the child until midnight or a reload.** A kiosk is never reloaded, so "Feed the dog" added at 4 pm first appears tomorrow. *(P1, H1)*
4. **Editing a chore never updates the copies already handed out.** Raising the points, turning the chore off, moving it to another child or changing its day all leave the old copy behind. *(P2, H3)*
5. **A second tab or window can silently erase a finished chore.** Nothing syncs between tabs, so the other tab's midnight sweep writes its stale "not done" copy over it. *(P2, H5)*

16 findings were confirmed (by 28 failing reproduction tests plus browser runs), and a further 8 come from code review.

---

## 1. Feature inventory

**Roles**
- **Grown-up (parent role):** one shared 4-digit family PIN unlocks Admin. There is no per-parent login, and `caregiverLabel` is display-only.
- **Child:** picks their own card on the shared "Who's home?" screen, with no authentication. The UI adapts by age group: little (3-5), kid (6-9) and big (10+).

**Screens**
- Family Dashboard (kiosk home)
- Child Home
- Chores
- Rewards
- Calendar
- Admin (10 collapsible sections)
- Onboarding
- Overlays: PIN pad, welcome screen, easter eggs, idle warning

**Chore model**
- A `Chore` is the template. A `ChoreInstance` is one occurrence for one child on one date, with status `pending`, `done`, `overdue` or `dismissed`.
- Frequencies: daily; weekly, on one or more weekdays; one-time; and `custom`, which is reachable only through backup import.
- Optional settings: rotation (round-robin), needs-approval, routines (grouping), and bonus "extra jobs" (claimed, never scheduled).
- Free-form extras: a child describes the work, and a grown-up decides its value.
- System rows `chore-freeform`, `chore-penalty` and `chore-bonus` carry adjustments.

**Instance generation** (`choreStore.generateInstances`) runs at boot, after onboarding, and when the date changes (a once-a-minute check plus `visibilitychange`). It generates:
- daily chores for today only;
- weekly chores for every selected weekday in the current Sunday-to-Saturday week, so days earlier in the week arrive already `overdue`;
- one-time chores once per assignee.

It also marks past `pending` instances as `overdue`. It never generates for days that have already passed.

**Child actions**
- Tap a chore to mark it done.
- Undo within 3 seconds (6 seconds in little mode).
- Add a note, or a photo (Pro).
- Skip a past chore, if the family allows it.
- Claim an extra job, or submit a free-form extra.
- Request a reward.
- Start a game-time session.

**Grown-up actions**
- CRUD for members, chores, routines, rewards, events and calendars.
- Approve a chore (optionally adjusting its award), or dismiss it. Dismiss is the only way to reject.
- Bulk-approve chores and rewards.
- Approve, reject or refund reward requests.
- Deductions and bonus points, game-time grants, and marking allowance as paid.
- Settings: approval default, carry-over window, kid skip, extras, penalties, leaderboard, idle timeout, theme and zoom.
- Backup export and import, and reset to the sample family.

**Points**
- Each child's balance is `computeLedger`: done instances (approved, where approval is required), minus approved spend, minus pending reservations (oldest first), floored at 0.
- Derived figures: streak (`getStreak`), weekly leaderboard (`weeklyEarnedPoints`) and allowance owed (`pointsOwed`). None of them is stored.

**Persistence**
- IndexedDB v3 is the only source of truth, loaded into Zustand stores on boot.
- There is no cross-tab synchronisation and no backend.
- Backup is a JSON file: tables plus a fixed list of config keys.

---

## 2. Test execution summary

### Baseline (before any audit work)

| Command | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run lint` | Pass, 0 problems |
| `npx vitest run --dir tests` | **59 files, 693 tests passed** |
| `npx vite build --outDir <scratchpad>` | Pass. Long-standing >500 kB chunk warning. Built outside `dist/` so the deploy folder was left untouched. |
| `npm audit --omit=dev` / `npm audit` | 2 critical (production deps); 36 overall (4 critical, 21 high). See §5. |

### Audit tests added (`tests/audit/`)

| File | Tests | Expected-fail (confirmed defects) | Passing (controls / verified OK) |
|---|---|---|---|
| `choreLifecycle.audit.test.ts` | 17 | 13 (H1, H2, H3, H9, H16) | 4 |
| `weeklyRollover.audit.test.ts` | 11 | 6 (H4, H13, H21) | 5 |
| `concurrency.audit.test.ts` | 7 | 5 (H5, H6) | 2 |
| `rewardsIntegrity.audit.test.ts` | 7 | 4 (H7, H18, H23) | 3 |
| `scale.audit.test.ts` | 1 | 0 | 1 (timings) |
| **Total** | **43** | **28** | **15** |

**After adding them:** `npx vitest run --dir tests` reports **64 files, 708 passed, 28 expected fail**. Typecheck and lint are still clean.

Each defect test is `it.fails`. It asserts the **correct** behaviour, so it passes while the bug exists and starts failing once the bug is fixed; at that point, drop `.fails`. Every one was also run once without `.fails` to confirm it fails for the stated reason. The assertion messages are quoted in the bug register.

### Browser runs

Setup:
- Built-in browser pane, `npm run dev` on port 5173 (checked free first; stopped afterwards).
- Sample family seeded with `resetDatabase()` in the pane's own storage, and PIN `0000`.
- Viewports: 1280×800, 375×812 (phone) and 768×1024 (tablet).

| Scenario | Outcome |
|---|---|
| Add a daily chore for Edgar in Admin, then open Edgar's chores without reloading | Card stayed **1/3**; the chore was missing from the list. After a reload: **1/4**, and the chore was listed. **H1 confirmed.** |
| Edgar completes the chore (⭐1 → ⭐2), then a parent deletes it | Confirm text: `Delete "Audit test chore"? Can't undo.` Edgar went **⭐2 → ⭐1**. **H2 confirmed.** |
| Double-tap a once-a-day extra job | **2 claims** on disk and 2 on screen. **H6 confirmed.** |
| 25 wrong PINs in a row | 25 rejections in **8.6 s**; no lockout, delay or change of message. **H8 confirmed.** |
| Parent dismisses Edgar's job with a note | The note is stored on the dismissed row, but appears on no child screen (chore tabs, Home, Rewards, Calendar, points history). The job just vanishes. **H12 confirmed.** |
| Lenore requests a 1-pt reward, then a parent deletes the reward | The Admin queue went 1 → 0 rows under an empty "Pending Approvals" heading. After a reload the dashboard still shows **"1 reward request need your attention"**, and Lenore's point stays reserved. **H16 confirmed.** |
| Complete a chore in tab B, then look at tab A | Disk 3/3; tab A still showed **2/3**. **No cross-tab sync** (feeds H5). |
| Tap a chore and fire `location.reload()` in the same task | Persisted (`done`, with `completedAt`). Verified OK. |
| Layout at phone, tablet and desktop sizes | No horizontal scroll, and no interactive target under 44×44 px on the dashboard, Home, Chores, Rewards or Admin. Verified OK. |
| 187-character chore title on a phone | The card grew to **514 px tall** and filled the screen, because the title has no length limit. **H22.** |

### Scale measurement (`scale.audit.test.ts`)

The test seeded 21,900 instances: 2 years × 3 kids × 10 daily chores. Timings in jsdom with fake-indexeddb, so read them as relative figures:

| Operation | Time |
|---|---|
| `loadAll` | 69 ms |
| `generateInstances` | 17 ms |
| `getLedger` ×3 | 4 ms |
| `getStreak` ×3 | 16 ms |
| `buildHistory` | 5 ms |
| One dashboard derive | 11 ms |
| Backup | 99 ms, **4.5 MB** of JSON |

Performance is not a concern at this size. Backup size is the first thing to grow, especially with photo proof, since photos are stored inline.

---

## 3. Confirmed bug register

| # | Priority | Issue | Location | Reproduction | Impact | Recommended fix |
|---|---|---|---|---|---|---|
| H16 | **P1** | Deleting a reward that a child has requested strands the request | `choreStore.ts:809` (`removeReward`), `AdminScreen.tsx:751`, `FamilyDashboard.tsx:248`, `AdminScreen.tsx:371` | Child requests a reward, then a parent deletes the reward | Points reserved forever; the request can't be seen or rejected; the dashboard nags indefinitely; "✓ All rewards" would approve it and spend points on nothing | When deleting a reward, reject its pending requests (or block the delete while any exist), and render orphaned rows instead of `return null` |
| H2 | **P1** | Deleting a chore erases all its history and earned points | `choreStore.ts:525-537`, `AdminScreen.tsx:956` | Earn 10, spend 10, delete the chore, earn 5 | Balance drops; spent points become a hidden debt; the next 5 earned show as 0; history rows vanish; allowance "owed" shifts | Archive instead of delete (`active:false` plus "Retired"), or cascade only unfinished instances; warn with the points at stake |
| H1 | **P1** | A new or edited chore doesn't reach the child until midnight or a reload | `AdminScreen.tsx:421-426`, `App.tsx:98,281,349` | Add a daily chore at 16:00 and open the child's list | The child never sees today's new chore on a kiosk; the parent thinks it was assigned | Call `generateInstances()` after add/update; a reconcile pass also covers H3 |
| H5 | **P2** | Instance generation writes stale snapshots. A second tab's midnight sweep erases a completion; overlapping calls duplicate rows in memory | `choreStore.ts:1143-1250` | See tests H5 (×3) | A finished chore silently reverts to overdue with its points lost; duplicate cards and double-counted points until a reload | Decide the overdue sweep inside one IndexedDB transaction from disk state (as `dbTransitionSession` does); de-duplicate by id in `set`; add a BroadcastChannel reload |
| H3 | **P2** | Editing a chore never reconciles its unfinished instances | `choreStore.ts:520-523` | Raise points / turn off / reassign / move the day | Today's chore is worth the old value; turned-off chores follow the child as overdue; the old child keeps a reassigned chore; a moved weekly chore appears twice | On update, rewrite or remove `pending`/`overdue` instances, forward-only, the same pattern `setRequireApprovalDefault` already uses |
| H4 | **P2** | A weekly chore created mid-week back-fills earlier days as overdue | `choreStore.ts:1192-1210` | Add a Mon/Wed/Fri chore on Wednesday | The child starts with a chore that is already late; their earned streak drops from 3 to 1 | Don't generate occurrences dated before the chore's creation or last edit |
| H8 | **P2** | The PIN has no attempt limit, no recovery and no salt; with no PIN set, anyone who taps the lock sets it | `PinGate.tsx:63-71`, `familyStore.ts:10-42`, `ParentGate.tsx` | 25 wrong PINs in 8.6 s | A child can script or guess their way into Admin; a forgotten PIN means no Admin at all (`clearPin` is unused); a child can claim the PIN first on a family that skipped it | Escalating delay after 5 misses; a recovery path (backup-file or reset-question proof); refuse to show "Create PIN" from a child's session |
| H23 | **P2** | Allowance payout history isn't in the backup | `backup.ts:56-93` (`BACKUP_CONFIG_KEYS`), `allowance.ts` | Mark $1 paid, back up, restore on a fresh device | Restored family shows the $1 as owed again, so the parent may pay twice. Allowance settings, leaderboard, notification, zoom and calendar-position prefs are also lost | Add `allowancePayouts` and the allowance and display keys to `BACKUP_CONFIG_KEYS` |
| H6 | **P2** | No in-flight guard on claiming an extra job or sending a free-form extra | `choreStore.ts:731-795`, `ExtrasSheet.tsx:74,143` | Double-tap a once-a-day extra | `bonusLimitPerDay` is beaten; duplicate items in the parent's queue | Same synchronous `Set` guard `requestReward` uses, plus a busy state on the buttons |
| H12 | **P2 (UX)** | A rejected chore vanishes, and the parent's note is never shown to the child | `AdminScreen.tsx:338-342`, `ChoresScreen.tsx:457` (shows `parentNote` only when done), `history.ts` (ignores dismissed) | Dismiss with a note | The child doesn't know it was turned down or why; there is no "please redo it" option | Add a "Send back" action that returns it to To Do with the note; show dismissed-with-note in history |
| H13 | **P2 (design gap)** | Days the display was off leave no record, and streaks survive the gap | `generateInstances` (today and the current week only), `getStreak` | App off Tue to Thu | Missed days are invisible to parents; streaks reward days nobody did anything; a weekly chore whose whole week passed is lost | On boot, back-fill skipped days (capped, e.g. 7) as `overdue`, or record "missed" days; have the streak treat back-filled gaps as breaks |
| H7 | **P2** | The weekly leaderboard disagrees with the points ledger | `leaderboard.ts:41-48` | Done-but-unapproved chore; catch-up work | Unapproved work ranks a child up; late work counts toward the wrong week | Apply the ledger's approval rule; bucket by `completedAt` |
| H9 | **P3** | `approveInstance` doesn't check status | `choreStore.ts:566-598` | Approve a pending instance, or approve twice | A stale screen can pre-approve unfinished work; a second approval erases the "5 → 3" adjustment record | Guard on `status==='done' && !approvedAt` (inside a transaction) |
| H18 | **P3** | A day whose chores were all rejected still keeps a streak alive | `choreStore.ts:1101-1139` | Reject Tuesday's only chore | The streak runs Mon to Wed as if Tuesday counted | Treat a day with only dismissed-by-parent work as incomplete |
| H21 | **P3** | Changing the device timezone and back marks today's chore overdue | `generateInstances` overdue sweep | Wed 20:00 LA → London (Thu) → back | Today's chore shows as late on its own day | When sweeping, only mark overdue if `dueDate < today`, and revert `overdue` to `pending` when `dueDate >= today` |
| H22 | **P3** | Chore title (and member name in MemberEditor) has no length limit | `ChoreEditor.tsx` (no `maxLength`), `MemberEditor.tsx` | 187-character title | One chore fills a phone screen | `maxLength` (about 60) plus `line-clamp` on cards |

### Evidence, root cause and regression test per finding

**H16: stranded reward request (P1)** *Confirmed (test + browser)*
- **Expected:** deleting a reward releases or rejects any request for it.
- **Actual:** `removeReward` deletes only the reward row. The pending redemption stays and still reserves points in `computeLedger`. The Admin queue renders nothing for it (`if (!reward || !member) return null`), while `FamilyDashboard` counts every pending row for its banner.
- **Test:** `releases the points that request was holding (H16)` fails with "expected +0 to be 10".
- **Control:** `a request for a deleted reward can still be approved, spending points on nothing` passes. Because `pendingRedemptions` includes the hidden row, "✓ All rewards (N)" would approve it.
- **Browser:** Lenore ⭐ stayed at 1; the banner showed "1 reward request need your attention"; the queue had 0 rows.
- **Regression test:** delete a requested reward, then expect `available` back to its full value, an empty banner count, and the redemption `rejected`.

**H2: chore delete erases earned points (P1)** *Confirmed (test + browser)*
- **Root cause:** `removeChore` cascades to **every** instance of the chore, including done and approved ones. Points are derived from instances, so history and balance go with them.
- **Tests:**
  - earned 10 → 0 ("expected +0 to be 10");
  - on-disk done rows 2 → 0;
  - history earned rows 2 → 0;
  - next 5 earned shows as 0 available ("expected +0 to be 5"). This is the "hidden debt" the Sept 27 penalty fix set out to prevent.
- **Browser:** Edgar ⭐2 → ⭐1.
- **Note:** deactivating a chore (`active:false`) is the safe path, but nothing points parents to it.
- **Regression test:** delete a chore with completed history, then expect `earned` unchanged and history intact.

**H1: chores reach the child only after midnight or a reload (P1)** *Confirmed (test + browser)*
- **Root cause:** `handleSaveChore` only persists the chore. `generateInstances` is called solely at boot, on onboarding completion and on date change. The Sept 25 fix made the date check robust, but did not cover edits.
- **Tests:**
  - new chore: `expected [] to have a length of 1 but got +0`;
  - reassigned chore: same message.
- **Browser:** Edgar 1/3 before reload, 1/4 after.
- **Regression test:** add a chore, then expect today's instance without a reload.

**H5: stale-snapshot writes in generation (P2)** *Confirmed (test + browser)*
- **Root cause:** `generateInstances` reads `get().instances`, awaits the writes, then `dbPutMany`s `{...staleInst, status:'overdue'}` and replaces those rows in memory. This is the read-memory, await, write-blindly pattern that the Sept 14 game-time review fixed for sessions and redemptions.
- **Tests:**
  1. A second tab with a morning snapshot runs its midnight sweep: after reload the child's earned points are "expected +0 to be 5". **The completion is lost on disk.** The window is a whole day.
  2. A completion tapped during the sweep ends `['overdue','overdue']` in memory and on disk.
  3. Two overlapping runs give 4 in-memory rows for 2 on disk.
- **Browser:** confirmed there is no cross-tab sync at all.
- **Realistic exposure:** a second tab or window on the same browser profile, such as an installed desktop PWA plus a tab, or Edge kiosk plus a parent's tab. Within one tab the window is milliseconds.
- **Regression test:** the three H5 tests.

**H3: edits don't reconcile unfinished instances (P2)** *Confirmed (test)*
- **Root cause:** snapshots (`pointValue`, `approvalRequired`, `choreTitle`) are taken at generation, and `updateChore` never touches existing rows. `setRequireApprovalDefault` already does a forward-only backfill of pending and overdue rows, which is the precedent to reuse.
- **Tests:**
  - points edit: "expected 5 to be 10";
  - turned-off chore still overdue next day: 1 row;
  - reassigned chore still on A after a reload: 1 row;
  - Friday → Thursday gives 2 occurrences this week.
- **Controls passing:** completed history is **not** re-valued, and a reassigned chore keeps A's earned points. So the snapshot design is right; it just stops at "done".

**H4: mid-week weekly chore arrives overdue (P2)** *Confirmed (test)*
- **Root cause:** weekly generation creates every selected weekday of the current week, with `status: targetStr < todayStr ? 'overdue' : 'pending'`. `getStreak` then sees an unfinished past day.
- **Tests:** a past-dated occurrence exists (1 row); streak "expected 1 to be 3".
- **Regression test:** add a chore mid-week, then expect no row before today and the streak unchanged.

**H8: PIN model (P2)** *Confirmed (browser) + code review*
- 25 wrong attempts went through in 8.6 s with no delay. The whole 4-digit space is about an hour by script, and much less for common PINs (1234, 0000, birth years).
- The hash is unsalted SHA-256 of 4 digits. Anyone who can open devtools can read it and reverse it instantly. Devtools access is already full access on a local-first app, so the salt itself matters little.
- `clearPin` has no caller. A family that forgets its PIN can only regain Admin by wiping site data, which loses everything not backed up.
- `ParentGate` shows "Create PIN" to **anyone** if none is set. That was the July 25 lockout fix, but it means the first child to tap the lock owns Admin.

**H23: allowance payouts lost on restore (P2)** *Confirmed (test)*
- `BACKUP_CONFIG_KEYS` lists theme, approval, eggs, idle, carry-over, skip, extras, penalties and game-time keys. It omits `allowancePayouts`, `allowanceEnabled`, `allowancePointsPerUnit`, `allowanceCurrencySymbol`, `leaderboardEnabled`, notifications, zoom and calendar position.
- **Test:** "expected 10 to be +0": $1.00 shows as owed again after the restore.

**H6: extras double-tap (P2)** *Confirmed (test + browser)*
- **Tests:** 2 claims and 2 free-form rows. The control (`requestReward` double-tap) passes, so the guard pattern exists and just isn't applied here.
- **Browser:** a real double-click produced ids `…-e9ewdf` and `…-l6yyou`.

**H12: rejection is invisible to the child (P2 UX)** *Confirmed (browser) + code review*
- The parent's only "no" is **✕ Dismiss**. It sets `dismissed` plus `parentNote`.
- `ChoresScreen` renders `parentNote` only when `isDone`, and `buildHistory` skips dismissed rows. The child's chore simply disappears, and the note is never shown.

**H13: inactivity gaps (P2 design gap)** *Confirmed (test)*
- **Tests:**
  - daily rows exist only for Mon and Fri: `['2026-10-05','2026-10-09']`;
  - streak "expected 3 to be 1" across a 3-day gap;
  - weekly Sat 10th never existed: `['2026-10-03','2026-10-17']`.
- **Design call for the owner:** whether a powered-off display should "count against" kids. At minimum, parents should be able to see missed days.

**H7: leaderboard disagrees with the ledger (P2)** *Confirmed (test)*
- Unapproved 10 points rank on the leaderboard: "expected 10 to be +0".
- Saturday's chore finished on Wednesday counts for last week: "expected +0 to be 10".

**H9, H18, H21 (P3)** *Confirmed (test).* Messages:
- H9: approving a pending row stamps `approvedAt`; a re-approval clears `awardedBasePoints` ("expected undefined to be 5").
- H18: "expected 2 to be 1".
- H21: "expected 'overdue' to be 'pending'".

**H22 (P3)** *Confirmed (browser).*

---

## 4. Suspected risks requiring verification (code review only)

| # | Priority | Risk | Location | Why it was not executed |
|---|---|---|---|---|
| H10 | P3 | Saving a photo after tapping Undo brings the completion back. `handlePhotoFile` writes `{...inst, photoDataUrl}` from the instance captured before `await compressImage`, and Undo is not disabled while `photoSaving` | `ChoresScreen.tsx:106-128,832` | Needs Pro plus a real file picker; the timing window is the compression time |
| H11 | P3 | `approvedBy`, `resolvedBy` and `parentId` are always the **first** parent in the list, whoever unlocked. The audit trail is wrong for two caregivers | `AdminScreen.tsx:334,347,372,389,397` | A consequence of the shared PIN |
| H14 | P3 | `custom` frequency ignores FREQ and INTERVAL: a monthly or fortnightly rule becomes weekly; no BYDAY becomes every Monday | `choreStore.ts:1186-1192` | Reachable only through backup import |
| H15 | P3 | `purgeMember` spans about 8 separate transactions. A failure part-way leaves orphaned rows, for example chores still listing a deleted child | `choreStore.ts:816-862` | Needs failure injection; `removeChore` has the same shape |
| H17 | P3 | Adding, removing or reordering a rotating chore's assignees changes `ids[cycle % n]` for every future date. Mid-week this can give a child two turns in a row | `choreStore.ts:440-462` | By-design arithmetic; worth a note to parents |
| H19 | P3 | `childData` memo deps omit `chores` and `getTotalPoints`, so a card can show stale points for pre-snapshot instances after a chore edit | `FamilyDashboard.tsx:261-275` | Affects only rows created before July's snapshots |
| H24 | P3 | Changing a child to parent role (MemberEditor) keeps their chore assignments, so instances keep generating for a grown-up that no screen shows | `AdminScreen.tsx:401-409` | Edge case |
| H25 | P2 | The kiosk runs the **Vite dev server** in production (`kiosk/DevServer-Task.xml` → `npm run dev`). It ships unminified dev code with HMR, and the vite 8.0.7 advisories apply (fs.deny bypass on Windows). It binds to localhost only, so the exposure is local | `kiosk/*.xml`, `start-kiosk.bat` | Deployment choice, not exercised |

---

## 5. Security assessment

**Threat model:** a shared family device. The realistic adversary is a child who wants points, rewards or game time, or an outsider who gets a backup file. KinRook has no server, so there is no remote attack surface beyond the optional Workers.

| Area | Assessment |
|---|---|
| **Parent/child boundary** | One family PIN guards everything. No lockout (H8), no recovery, and first-tap PIN creation. Store actions have no role checks (`approveInstance`, `grantBonusPoints` and others trust the caller), which is acceptable because the PIN gate is the only entry to them in the UI. |
| **Self-awarded points** | With approval off, which is the default (`DEFAULT_REQUIRE_APPROVAL = false`), a tap on "done" credits points at once. This is an honour system by design. For kids 10+ or reward-motivated families, recommend that onboarding asks about approval. Extras always need approval (good), but the H6 double-claim lets a child queue duplicates. |
| **Session handling** | The idle timeout (5 min default) really ends the child session and locks the parent (fixed earlier, verified in code). A reload always returns to the family screen. The parent unlock is in memory only and locked again when Admin closes. |
| **Children's personal data** | All data stays on the device. Backups are **plaintext JSON** containing children's names, chores, notes and **photo-proof images** (inline data URLs). Calendar credentials are redacted (good), and the PIN hash is not exported (verified). Recommend saying this plainly on the export button. |
| **Beta gate** | Client-side, with the code in the bundle. Obscurity, not security, as already documented. (Since removed: the free release deleted the beta gate.) |
| **Optional Workers** | The iCal relay sees calendar URLs, and the Google broker holds sealed refresh tokens (Sept 28 design). Not re-audited here. |
| **Dependencies** (`npm audit`) | **Shipped runtime:** `electron 42.3.2` has 1 critical (Buffer size miscalculation) and 4 high (sandbox inheritance, cross-origin reads), fixed above 42.9.1. KinRook loads only its own local content, which limits exploitability, but upgrade before the next Windows release. `@capacitor/android`/`ios 8.4.1` has 1 critical (remote content at app origin via the proxy path), fixed in 8.4.3; the Android build is debug-only today. `vite 8.0.7` is high, and relevant because of H25. Everything else is build-time tooling (electron-builder, tar, babel, and so on). |
| **XSS / injection** | No `dangerouslySetInnerHTML` sinks were reviewed; React escapes. Not re-tested this pass; the June review found none. |

---

## 6. Weekly scheduling and reset assessment

**What works (Confirmed by test, `weeklyRollover.audit.test.ts`):**
- At Sat 23:59 → Sun 00:00, Saturday's chore becomes `overdue`, Sunday's daily chore appears, and the **next week's** Monday chore is generated on Sunday.
- Double midnight ticks create no duplicates.
- A rotating chore has exactly one owner per day, every day.
- Multi-week jumps (Oct 5 → Nov 30) never lose a completion or reduce earned points, and never duplicate.
- A clock jumping back a day is harmless.
- **US spring-forward (Mar 8 2026)** gives one instance per local day, and the rotation strictly alternates. Together with the existing fall-back week in `familyWeek.test.ts`, both DST directions are now covered.
- History survives every rollover. Nothing ever deletes old instances except H2 (chore delete) and member deletion (intended).

**What doesn't:**
- **Missed days are invisible (H13).** Generation covers only today and the current week. A display that is off on Tuesday never creates Tuesday, so there is no "missed" record and the streak continues across the gap. A weekly chore whose entire week passes while the app is off is never created.
- **Mid-week additions arrive late (H4)** and break streaks.
- **There is no reset job to double-fire.** "Reset" is implicit: dates move on and new rows are generated. This is a strength: there is no destructive weekly reset to run twice or miss.
- The **midnight sweep is the only status writer that isn't transactional (H5).** It is the one place left where a stale tab can destroy data.
- **Timezone moves (H21)** can mark today's work late. This is rare for a wall-mounted kiosk.

---

## 7. Parent/child permission assessment

| Question | Finding |
|---|---|
| Can a child open Admin? | Only with the PIN, but that PIN can be brute-forced (H8) or claimed first when none is set. |
| Can a child approve their own chores? | Not through the UI. All approval paths live behind Admin. |
| Can a child award themselves points? | Yes when approval is off (the default): "done" is self-reported. Extras always need approval, but H6 lets a child duplicate a claim. |
| Can a child skip chores? | Only past chores, and only if a parent enabled kid skip (off by default). A skipped day doesn't break a streak (by design). |
| Can a child act as another child? | Yes. Child selection has no authentication; it is the "Who's home?" model. A sibling could tap another child's chores done. That is acceptable for a family kiosk, but worth noting. |
| Is each child's data separated? | Yes. Verified by test: one child's chores, rewards and deletion never move another's balance. |
| Is there an audit trail of who approved? | Nominally (`approvedBy`), but it always names the first parent (H11). |
| What happens when a child is deleted? | Their instances, redemptions, payouts, eggs and game time are purged, and other children are unaffected (verified). The confirmation says "Can't undo." Not atomic (H15). |

---

## 8. Verified, not a bug

Each of these was checked this pass and behaves correctly. Don't "fix" them.

- **Completed chores keep their value when the chore's points change.** Snapshots work. *(test control)*
- **Moving a chore to another child keeps the first child's earned points**, and the new child gets it tomorrow. *(test control)*
- **A double tap on a reward request** produces one request. *(test control)*
- **On-disk generation is idempotent.** Deterministic `ci-` ids mean overlap never duplicates rows on disk; only memory is affected (H5). *(test control)*
- **A reload in the same instant as a tap persists the completion.** The store writes disk before memory, so the UI never shows an unsaved completion. *(browser)*
- **All the rollover mechanics in §6.** *(test)*
- **Two years of history performs fine.** *(test)*
- **No horizontal scroll and no tap target under 44 px** at phone, tablet or desktop sizes, on the main screens. *(browser)*
- **The PIN hash is not in backups.** *(code, re-checked)*
- Earlier false positives (June 30 and June 26 lists): Sunday-start calendar padding, HomeScreen `daysElapsed`, NotificationCenter sessionStorage. These were not re-raised.
- **Weekly chores generating the next week's occurrence on Sunday** is correct (weeks start Sunday), as recorded in September.

---

## 9. Remediation roadmap

### Top 10, in order

| # | Fix | Finding | Size | Depends on |
|---|---|---|---|---|
| 1 | Reject (or block) pending requests when deleting a reward; render orphaned queue rows; clean up existing orphans at boot | H16 | S | none |
| 2 | Replace chore delete with archive ("Retire chore"). If hard delete stays, keep done instances and warn with the points involved | H2 | S-M | none |
| 3 | Add `reconcileChore(chore)`: generate today's and this week's rows, and forward-only rewrite or remove unfinished rows (points, approval, title, assignee, days, active). Call it from add and update | H1, H3, H4 | M | 2 (decide what happens to unfinished rows of a retired chore) |
| 4 | Make the overdue sweep transactional: decide from disk inside one transaction and de-duplicate by id in `set`. Add a BroadcastChannel "data changed" message so other tabs reload | H5 | M | none |
| 5 | Add `allowancePayouts` and the remaining prefs to `BACKUP_CONFIG_KEYS` | H23 | XS | none |
| 6 | Add in-flight guards and busy buttons on extras | H6 | XS | none |
| 7 | PIN: backoff after 5 misses (persisted), a recovery path, and no first-tap PIN creation from a child session | H8 | M | product decision on recovery |
| 8 | Add a "Send back" rejection that returns the chore to To Do with the note shown to the child; show dismissals in history | H12 | S-M | none |
| 9 | Leaderboard: apply the approval rule and bucket by `completedAt` | H7 | XS | none |
| 10 | Upgrade Electron (>42.9.1) and Capacitor (≥8.4.3) before the next release builds; move the kiosk off `npm run dev` to `vite preview` or the Electron build | §5, H25 | S | release pipeline |

**Then:** back-fill skipped days at boot, capped, plus a product decision on streaks (H13); the `approveInstance` guard (H9); streak rule for rejected days (H18); timezone sweep fix (H21); title limits (H22); real `approvedBy` (H11, needs per-parent identity or an "approved by" picker).

### Missing automated tests

- The 28 `it.fails` tests in `tests/audit/` already **are** the regression tests. Drop `.fails` as each fix lands.
- **Component-level** test that saving a chore in Admin makes it appear on the open Chores screen (H1 end to end). Only one RTL suite exists today (`parentGate.test.tsx`).
- **Cross-tab:** two store instances over one fake-indexeddb, where a completion in one survives the other's sweep (H5).
- **Backup round trip** that asserts **every** appConfig key the app writes is either in `BACKUP_CONFIG_KEYS` or deliberately excluded. Generate the list from the code so a new key can't be forgotten (H23).
- **Delete flows** for chores, rewards and members, asserting balances and pending queues.
- **Failure injection:** a write that throws mid-`purgeMember` or mid-`removeChore` (H15).

### Architectural weaknesses

1. **Two write disciplines.** Redemptions and game time decide inside IndexedDB transactions; chores still do read-memory, await, write. Every remaining integrity bug in this audit (H5, H6, H9) lives in the second style.
2. **Deletes are physical while points are derived.** Any cascade from a chore, reward or member silently rewrites the ledger. A ledger that derives everything needs **tombstones (archive)**, not deletes, for anything history points at.
3. **Generation is "now-only".** It knows today and this week, never "since I last ran". A `lastGeneratedDate` in appConfig would let one function handle catch-up, edits (H1/H3) and gaps (H13) with a single code path.
4. **No change notification.** Stores are per-tab memory caches with no invalidation. One BroadcastChannel would close a whole class of stale-tab bugs.
5. **The shared PIN as the only identity.** It limits both security (H8) and accountability (H11).

### UX improvements for parents and children

- When a parent saves a chore, show "Added. Edgar will see it now" and make that true (H1).
- In the delete dialog, say what will happen: "Edgar earned 45 pts from this chore. Retire it instead to keep them."
- Reject should become **"Send back"**, with the note shown to the child on the chore card ("Mum says: the car still has mud on it").
- Give missed days a calm, non-red "Missed" marker in a parent-only view, instead of nothing.
- Suggest turning on approval for older kids during onboarding, so "done" means done.
- In little mode, overdue chores get a red border with no explanation (noted Sept 28, still open). An icon (⏰) would help non-readers.

### Safe simplifications

- `parseBydays` is duplicated in `choreStore.ts` and `ChoreEditor.tsx`. Export it once.
- The `custom` frequency exists only for imported rules and is approximated badly (H14). Converting it to `weekly` with explicit `weekDays` on import would remove a branch.
- `approveRedemption` / `rejectRedemption` / `refundRedemption` already share a transaction pattern. `approveInstance` and the overdue sweep could reuse the same `dbTransition*` helper rather than introduce a new one.

---

## 10. Regression testing recommendations

- Keep running `tests/familyWeek.test.ts` and `tests/weekSimulation.test.ts`, and extend the family week with:
  - a chore added mid-week;
  - a chore deleted after it was spent;
  - a reward deleted while requested;
  - one tab left open overnight.

  These are the scenarios this audit found broken.
- Before each release, run `npx vitest run --dir tests/audit` and look at the **expected-fail count**. It should only ever go down. A `.fails` test that starts *passing* reports as a failure, which is the signal to remove `.fails`.
- Keep asserting **absolute** figures (the Sept 14 lesson). Every audit test checks exact balances and row counts.
- Re-run the browser checks in §2 (add chore without reload, delete chore, delete requested reward, double-tap extra, 25 wrong PINs) on the built Windows and web bundles, not just the dev server, before a release.
- Add `npm audit --omit=dev` to the pre-release checklist next to typecheck, lint, test and build.
