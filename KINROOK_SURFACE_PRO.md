# KinRook on the Surface Pro: install and test guide

Build under test: Windows installer from branch `chore/surface-pro-readiness` (Electron 42.11.13).
This replaces the old "run it from the FamCal folder" steps in `KINROOK_SETUP.md` for the Surface Pro.
The installed app needs no Node.js, no Command Prompt and no `npm`.

---

## Part 1. Before you start (on the main PC)

- [ ] Open the old KinRook on any machine that has family data. Lock button, PIN, **Data & Advanced**, **Export**. Keep the `.json` file.
- [ ] Copy `release\KinRook-Windows.exe` (105 MB) to a USB drive or shared folder.
- [ ] Copy `release\KinRook-Diagnose.bat` too. It is only for troubleshooting.

## Part 2. Install

1. Double-click `KinRook-Windows.exe`.
2. If Windows SmartScreen says "Windows protected your PC", choose **More info**, then **Run anyway**. Write down whether this appeared.
3. Pick the install folder (the default is fine). It installs for the current user only, so no admin prompt is expected.
4. Finish. A desktop shortcut is created. Launch **KinRook**.
5. Expect a fullscreen window within about 5 seconds. A black screen that stays black is the known Intel UHD 620 issue; see Part 6.

Data lives in the app's own storage (origin `http://localhost:4173`). **The port never changes**, or the data would look empty. Weekly automatic backups go to `backups` inside the app's data folder (the newest 8 are kept). That folder is `%APPDATA%\famcal` on an install made before the package was renamed, and `%APPDATA%\kinrook` on a new one; the app keeps using `famcal` when it exists so the rename cannot hide a family's data.

### Start at login (optional, for a wall screen)

1. Press Win+R, type `shell:startup`, press Enter.
2. Drag a copy of the KinRook desktop shortcut into that folder.

If KinRook ever shows "port 4173 is already in use", another program holds the port. Restart the Surface Pro, then open KinRook again.

## Part 3. Restore the family (or start fresh)

- Restoring: lock button, set a PIN when asked, **Data & Advanced**, **Import from backup**, pick the `.json`. Calendar sign-ins are not in the backup; reconnect them under **Calendars**.
- Starting fresh: the welcome flow walks through the family, chores and PIN. **Write down the recovery code it shows.** It is the only way back in if the PIN is forgotten.

---

## Part 4. Test script (about 30 minutes)

Mark each line P (pass) or F (fail) and note what you saw. Device: Surface Pro 6, Windows 11. Display scaling used: ____ %

### A. Launch and display (5 min)

- [ ] A1. App opens fullscreen and paints within 10 s. Time: ____ s
- [ ] A2. Close it (see "Exiting", Part 5) and reopen 3 times. Painted every time.
- [ ] A3. Landscape: nothing is cut off at the edges, text is readable at arm's length.
- [ ] A4. Rotate to portrait: the layout switches and nothing overlaps.
- [ ] A5. At 150% and 200% Windows scaling, buttons stay finger-sized and nothing is clipped.
- [ ] A6. No access-code screen: first launch goes straight to setup (or to the family screen if data exists).

### B. First run on a clean install (5 min)

- [ ] B1. Welcome flow completes with two children and one parent.
- [ ] B2. A recovery code is shown for the PIN. Copy it down: ____________
- [ ] B3. Add a chore for each child, repeating daily. It appears on the child's screen without a restart.
- [ ] B4. Add an event for later today. A dashboard "Next up" card shows it.
- [ ] B5. Empty states (a child with no chores, no rewards) show a hint, not a blank area.

### C. Touch and the child's view (5 min)

- [ ] C1. Tap a child, mark a chore done. The card changes state at once.
- [ ] C2. The chore goes to "Waiting" for approval (or is auto-approved, per your setting).
- [ ] C3. Swipe left and right on the month calendar to change months.
- [ ] C4. Take a photo proof (the camera opens, or a file picker appears if there is no camera). Submit it.
- [ ] C5. Redeem a reward with enough points; try one without enough. The second says so clearly.
- [ ] C6. Press-and-hold or double-tap does not open any browser menu or zoom the page.

### D. Parent side (5 min)

- [ ] D1. Lock button opens the PIN pad. Both finger taps and a physical keyboard work.
- [ ] D2. Approve the waiting chore. Points move on the child's card.
- [ ] D3. Send a different chore back with a note. The child sees the note.
- [ ] D4. Five wrong PINs: the pad locks (30 s). It does not let you in early.
- [ ] D5. **Forgot PIN?** with the recovery code from B2 resets the PIN. Set it back to a known value.
- [ ] D6. Retire a chore that has history. It disappears from the child but can be restored.
- [ ] D7. Behavior section: the "Count days the screen was off" setting is visible. Leave it on (default).

### E. Offline and recovery (5 min)

- [ ] E1. Turn Wi-Fi off. The app keeps working: tap chores, approve, open the calendar.
- [ ] E2. Turn Wi-Fi back on. Calendar sync (if a feed is added) resumes by itself within a few minutes.
- [ ] E3. Add an iCal feed (a public one, then an iCloud one). Events appear. Note which failed: ____________
- [ ] E4. Export a backup. Delete a chore. Import the backup. The chore returns.
- [ ] E5. Check `%APPDATA%\famcal\backups` (or `%APPDATA%\kinrook\backups` on a fresh install) exists after the app has run a while (it may take a day or a week to appear; note the result).

### F. Day rollover and sleep (5 min, can be done over a day)

- [ ] F1. Leave the app on past midnight. In the morning the day's chores have regenerated without a restart.
- [ ] F2. Put the Surface Pro to sleep for 10 minutes, then wake it. The clock is right, the app responds, and nothing is stuck.
- [ ] F3. Reboot with the startup shortcut in place. KinRook opens by itself and paints.
- [ ] F4. If the screen was off for a full day, missed days are not shown to the child (they only affect streaks).

### G. Security hardening check (2 min)

- [ ] G1. Nothing in the app can open a second window or a web page. Tapping any link keeps you inside KinRook.
- [ ] G2. The camera and photo picker still work (C4). If the camera prompt is silently refused, note it: the new permission rule allows only fullscreen.

---

## Part 5. Exiting and resetting

- **Exit the fullscreen app:** press **Alt+F4**. (A touch-only Surface needs the Type Cover for this; otherwise use Task Manager, or press the Windows button and swipe the app away.)
- **Wipe all data and start over:** Admin → Data & Advanced → Erase all data on this device (asks for the PIN, then for `ERASE`). Automatic backups in the data folder's `backups` are kept; delete them by hand if wanted.
- **Move data to another device:** Export, copy the `.json`, Import.

## Part 6. If something is wrong

1. **Black screen that stays black.** Run `KinRook-Diagnose.bat` from the folder that contains `KinRook.exe` (inside the install folder). Read what it prints. Software rendering is already forced for this GPU, so a new black screen is a regression: report the Diagnose output.
2. **"Port 4173 is already in use."** Restart the machine. Do not change the port.
3. **A white or blank page after the first paint.** This is the new content-security rule. Report it with a photo; it is the most likely thing to break after hardening.
4. **Data looks missing after install.** The install folder is not the data folder. Check that the app is the same one used before (same port). Import the last backup.
5. **A crash dialog says "display process ended".** Check antivirus quarantine, then reopen.

## Part 7. What to send back

For each failed line: the line number, what you expected, what happened, and a photo of the screen. Also send:

- Windows build number (Settings, System, About): ____________
- Whether SmartScreen appeared (Part 2 step 2).
- The `KinRook-Diagnose.bat` output if there was any launch problem.

## Known limits of this build

- Google Calendar sign-in has only been tested against a simulated service. Treat a real sign-in as a test item (it needs the broker Worker deployed and a Google account set up in testing mode; tokens expire after 7 days in that mode).
- Android and iOS are not part of this test.
- Pro purchases are stubbed.
- There is no cloud sync. Each device keeps its own data.
