# KinRook — Setup & Transfer Guide

> **Surface Pro / Windows tablet?** Use the installer instead of this guide. See `KINROOK_SURFACE_PRO.md` for the install steps and test checklist. The steps below run KinRook from the project folder in a browser, which is the web/developer route.


A guide for getting KinRook running on any computer. **No coding or editing required.**

---

## What You Need

- A computer with an internet connection (for setup only — app works offline after install)
- Node.js installed on the new computer
- A copy of the KinRook project folder (the whole `FamCal` folder)

---

## Part 1 — Install Node.js (one-time, on each computer)

1. Go to **https://nodejs.org**
2. Click the big green **"LTS"** download button (Long Term Support)
3. Run the installer — click Next/Accept/Install through all the steps
4. When done, restart the computer

To confirm it worked, open a Command Prompt (Windows key → type `cmd` → Enter) and type:
```
node --version
```
It should print a version number like `v22.x.x`.

---

## Part 2 — Copy the App to the New Computer

You have two options:

### Option A — USB Drive / Direct Copy
1. Copy the entire `FamCal` folder to a USB drive
2. Plug the USB into the new computer
3. Copy the `FamCal` folder to somewhere easy to find, like `C:\KinRook\FamCal`

### Option B — Shared Folder / Cloud Drive
1. Put the `FamCal` folder in a shared location (Google Drive, OneDrive, a network share)
2. Download/sync it to the new computer

> **Note:** The `dist` folder (inside FamCal) contains the built app and should be included in the copy. If it's missing, see Part 3 Step 2 below.

---

## Part 3 — Run the App

### Step 1 — Open a Command Prompt in the FamCal folder

1. Open **File Explorer** and navigate to the `FamCal` folder
2. Click in the address bar at the top (where it shows the path)
3. Type `cmd` and press **Enter** — a Command Prompt opens already in that folder

### Step 2 — Install packages (first time only on each computer)

In the Command Prompt, type this and press Enter:
```
npm install
```
This downloads the app's dependencies. It takes about 1–2 minutes and only needs to be done once per computer.

### Step 3 — Build the app (only needed if `dist` folder is missing)

```
npm run build
```
This compiles the app. Takes about 30 seconds. Skip this if the `dist` folder already exists inside `FamCal`.

### Step 4 — Start the app

```
npm run preview
```

You'll see output like:
```
  ➜  Local:   http://localhost:4173/
```

### Step 5 — Open in the browser

Open your web browser (Chrome works best) and go to:
```
http://localhost:4173
```

The KinRook kiosk screen will load.

---

## Part 4 — Install as a Full-Screen App (Recommended for Kiosk Use)

For a wall tablet or always-on screen, install KinRook as a PWA so it runs full-screen without any browser bars.

**In Chrome:**
1. With the app open at `http://localhost:4173`, look for the **install icon** (⊕) in the browser's address bar on the right side
2. Click it and choose **"Install"**
3. KinRook will open as its own app in landscape full-screen mode
4. It will appear in your taskbar / Start menu like any other app

> **Tip:** Pin it to the taskbar so it's easy to open after a restart.

---

## Part 5 — Transfer Your Family Data

Your family data (members, chores, points, events) is stored locally in the browser on the **original computer**. Use the built-in Export/Import feature to move it.

### On the original computer:

1. Open KinRook → click the **🔒 lock button** → enter your parent PIN
2. In Family Settings, scroll down to **"Backup & Transfer"**
3. Click **"Export family data"**
4. A `.json` file will download — save it somewhere you can access from the new computer (USB drive, email to yourself, etc.)

### On the new computer:

1. Open KinRook at `http://localhost:4173`
2. Click the **🔒 lock button** — since no PIN is set yet, you are asked to create one and given a recovery code
3. In Family Settings → **"Backup & Transfer"** → click **"Import from backup"**
4. Select the `.json` file you exported
5. The app will reload with all your family data restored

> **Important:** Your parent PIN is **not** included in the export for security reasons. You'll need to set a new PIN on the new computer (the first launch asks you to create one and shows a recovery code; write it down).

---

## Part 6 — Keep It Running

The app needs the Command Prompt window to stay open while running. If you close the window, the app stops.

### To keep it running automatically after a restart:

1. Create a shortcut to a batch file. Create a new text file, name it `StartKinRook.bat`, and put this inside it:
   ```
   cd /d "C:\KinRook\FamCal"
   npm run preview
   ```
   (Adjust the path to wherever your FamCal folder is)
2. Double-click `StartKinRook.bat` whenever you want to start the app
3. Then open the browser to `http://localhost:4173` (or the PWA icon if you installed it)

### Or use Windows Task Scheduler to auto-start on login:
- Open Task Scheduler → Create Basic Task
- Set it to run at log on
- Action: Start a program → point to your `StartKinRook.bat` file

---

## Quick Reference Card

| Task | Command (in FamCal folder) |
|---|---|
| First-time setup | `npm install` |
| Rebuild the app | `npm run build` |
| **Start the app** | **`npm run preview`** |
| App address | `http://localhost:4173` |

| Setting | Default |
|---|---|
| Parent PIN | Chosen at first launch (a recovery code is shown once) |
| Port | 4173 |

---

## Troubleshooting

**"npm is not recognized"**
→ Node.js isn't installed, or the computer needs a restart after installing it.

**Page won't load / browser says "site can't be reached"**
→ The `npm run preview` command isn't running. Go back to Part 3 Step 4.

**App loads but family data is missing**
→ Use the Export/Import steps in Part 5 to transfer your data from the old computer.

**App looks zoomed in or cut off**
→ Inside the app: lock button → Family Settings → Display → adjust the Zoom level. Try 80% or 90%.

**Calendar events don't show on the new computer**
→ Calendar events linked to Google Calendar are not included in the JSON export (tokens are excluded for security). You'll need to reconnect Google Calendar via Family Settings → Calendars on the new computer.

---

## Notes on Privacy & Data

- All family data is stored **only on this computer** — nothing is sent to any server
- The app works completely offline once loaded
- Calendar sync (Google/iCal) requires an internet connection but only when syncing
- To wipe all data and start fresh: clear the browser's site data for `localhost` in browser settings
