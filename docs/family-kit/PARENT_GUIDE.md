# KinRook parent guide

Short answers to the four things parents ask about most: setting up, adding calendars, keeping a backup, and keeping the children out of the settings.

Everything here happens on the family's own device. KinRook has no accounts and no cloud copy of your family.

**Finding the settings:** tap the **🔒 lock** in the top-right corner and enter your family PIN. That opens **Family Settings**, which has four tabs along the top: **Family**, **Routines**, **Calendar** and **Device & Data**. Tap **Done** to close it.

---

## 1. Setting up

The first time KinRook opens, it walks you through five short steps. It takes about five minutes.

1. **Grown-ups.** Add each adult, pick an icon and a colour, and choose whether they are a Parent, Guardian or Caretaker.
2. **Family PIN.** Pick four digits you will remember, then enter them again to confirm. The PIN is what keeps children out of the settings (see [section 4](#4-keeping-children-out-of-the-settings)).
3. **Recovery code.** KinRook shows a code like `ABCD-EFGH-IJ`. **Write it down and keep it somewhere safe** (on the fridge, in your wallet). It is shown only once. It is the only way back in if the PIN is forgotten.
4. **Children.** Add each child with an icon and a colour, and pick their age:
   - **Little (3–5):** pictures, no numbers, and chores read aloud.
   - **Kid (6–9):** icons and words, with star counts.
   - **Big (10+):** the full dashboard.

   You can change this later.
5. **Finish.** KinRook opens on the **Who's home?** screen.

**Adding chores and rewards:** open **Family Settings → Routines → Chores & Rewards**. KinRook offers ready-made starter routines (morning, after school) if you would rather not start from a blank list.

**Everyday use:**
- A child taps their picture, sees today's chores, and taps each one when it is done.
- Points add up towards rewards you set.
- If you turn on **Require approval for every chore** (Routines → Chores & Rewards → Approvals), finished chores wait for a grown-up before points are given. You approve them under **Pending Approvals** on the Family tab.
- With more than one grown-up, Family Settings asks **Who's here?** at the top. Tap your name and your approvals, refunds and game-time changes show "Approved by" or "Given by" you in each child's history. It asks again after the lock. If nobody picks, nobody is named.

---

## 2. Adding calendars

KinRook shows your family's events on the home screen and in each child's view. Open **Family Settings → Calendar → Calendars → + Add Calendar**.

### Calendar links (recommended)

Choose **Calendar link (iCal)** and paste the link. KinRook checks for changes about every 30 minutes while it is open.

Where to find the link:

- **School, club or sports team:** on the calendar's web page, look for **Subscribe**, **iCal**, **ICS** or **Add to calendar**. Copy the link it gives you. A link starting `webcal://` works too.
- **Google Calendar:** on a computer, open Google Calendar → **Settings** (gear icon) → click your calendar on the left → **Integrate calendar** → copy **Secret address in iCal format**.
- **Apple iCloud:** in the Calendar app, share the calendar and turn on **Public Calendar**, then copy the link.
- **Outlook / Microsoft 365:** Outlook on the web → **Settings → Calendar → Shared calendars → Publish a calendar** → copy the **ICS** link.

**Treat a private calendar link like a password.** Anyone who has it can see that calendar. KinRook keeps it on this device only, and leaves it out of backup files.

If a calendar will not load on the web version, the calendar's provider may be blocking web browsers. It will load in the Windows app.

### Google sign-in

You can also connect Google Calendar by signing in. Until Google finishes reviewing KinRook:
- sign-in shows a warning that the app is unverified;
- only a small number of accounts can connect.

A calendar link (above) works for any Google calendar without signing in.

### Family events

To add an event that lives only in KinRook (a dentist visit, a birthday), use **Family Settings → Calendar → Events**.

---

## 3. Backups

KinRook keeps your family's data **only on this device**. If the browser's data is cleared, the device is reset, or it breaks, the data goes with it unless you have a backup.

### Making a backup

1. Open **Family Settings → Device & Data → Data & Advanced**.
2. Tap **📤 Export family data**.
3. Save the file somewhere other than this device: a USB stick, your email, or a cloud drive.

The **Backup & transfer** heading shows when you last backed up. If it has been more than two weeks, KinRook reminds you.

The **Windows app** also saves a backup by itself once a week, and keeps about the last two months of them.

### What a backup holds

- Family members, chores, rewards, points history, routines and events.
- Proof photos, unless you turn off **📷 Include photo proof in the export**. Turning it off makes the file much smaller.
- **Not** the family PIN. **Not** private calendar links: you add those again after restoring.

### Restoring, or moving to a new device

1. Set up KinRook on the new device (any PIN will do; you can change it after).
2. Open **Family Settings → Device & Data → Data & Advanced**.
3. Tap **📥 Import from backup** and choose the backup file.

Importing **replaces** what is on the device with what is in the file.

### Photo proof

Proof photos can make the device and backups fill up. Under **Family Settings → Device & Data → Data & Advanced → Photo proof** you can keep photos for 30 days, 90 days or 1 year, after which older ones are removed. The default is to keep them forever.

---

## 4. Keeping children out of the settings

### The family PIN

Children can use KinRook freely: they tick off chores, ask for rewards and look at the calendar. Anything that changes the family (chores, points, rewards, members, calendars, backups) sits behind the **family PIN**.

- **Wrong guesses:** after five wrong tries, the keypad locks for 30 seconds. Each further wrong try locks it for longer, up to 15 minutes. This stops a child working through every number.
- **Change the PIN:** Family Settings → Device & Data → **Security & Privacy → Change Family PIN**. KinRook shows a new recovery code; write that one down too.
- **Forgot the PIN?** On the keypad, tap **Forgot PIN?** and enter your recovery code. You then choose a new PIN.

Lost both the PIN and the recovery code? The settings stay locked; that is the point of the lock. The only way back in is to clear KinRook's data from the browser (or uninstall and reinstall the app), set it up again, and restore from a backup. That is one more reason to keep one.

### Returning to the family screen

If nobody touches the screen for a while, KinRook goes back to **Who's home?** and closes the settings, so a grown-up who walks away does not leave them open. A "Still there?" countdown gives a few seconds' warning first.

Choose how long it waits under **Family Settings → Device & Data → Behavior → Return to the family screen after**:
- 1, 2, 5, 10 or 30 minutes (5 is the default);
- or **Never**.

### Switching between children

To switch to another child, tap your own picture at the top of your screen and confirm. Each child sees only their own chores and points.

### Things that are always behind the PIN

- Approving chores and rewards, and adding or taking off points.
- Adding, editing or removing family members, chores, rewards and routines.
- Calendars and events.
- Export, import, and **Erase all data on this device**.

---

## Need help?

See [Report a problem](REPORT_A_PROBLEM.md).
