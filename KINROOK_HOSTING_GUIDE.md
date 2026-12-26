# Hosting KinRook: two options

KinRook is a normal web page (the same `dist/` folder / `KinRook-Web.zip` from
before). "Hosting" just means: something needs to hand that folder to a
browser over `http://`. A browser opening the files directly (double-clicking
`index.html`) does **not** work properly - some of the app's features
(offline caching, the PWA install prompt) require a real web address, even a
local one.

Pick whichever of these two fits how your family actually uses it:

| | **Option A: On the Surface Pro itself** | **Option B: A private server on your network** |
|---|---|---|
| Best for | One device, or the Surface Pro is the main kiosk | Multiple devices (tablet, kitchen display, phones) all sharing one KinRook |
| Works when Surface Pro is off/asleep | No | Yes, if the server stays on |
| Setup effort | Low | Medium (needs a spare always-on device) |
| Data | Lives only on the Surface Pro | Lives only on whichever device's *browser* is open (see note below) |

**Important either way:** hosting the files somewhere does not create shared
data. Every browser/device still keeps its own separate family data in its
own local storage, exactly as today - hosting only solves "how does a
browser get the app," not "how do two devices see the same chores." (Shared
live data across devices would need a real backend, which is explicitly out
of scope right now - see the product direction doc.)

---

## Option A: Run it directly on the Surface Pro

This makes the Surface Pro serve the app to itself. No other device involved,
no internet needed after setup.

### Step 1: Get the files onto the Surface Pro

If you're reading this on the Surface Pro already, skip this - you have the
`KinRook-Web.zip` I sent you. Otherwise, copy it over (USB drive, email to
yourself, OneDrive, whatever's easiest) and unzip it into a folder you'll
remember, e.g. `C:\KinRook`.

### Step 2: Install Node.js (one-time, if not already installed)

1. Go to [nodejs.org](https://nodejs.org) and download the "LTS" version
2. Run the installer, click Next through the defaults

### Step 3: Serve the folder

1. Open the Start menu, type `PowerShell`, open it
2. Type this (replace the path if you unzipped somewhere else), then press
   Enter:
   ```powershell
   npx serve "C:\KinRook" -l 5000
   ```
3. The first time, it'll ask to install a small package - type `y` and press
   Enter
4. Leave this window open - it needs to keep running. You'll see it says
   something like `Accepting connections at http://localhost:5000`

### Step 4: Open it

On the Surface Pro, open a browser and go to:
```
http://localhost:5000
```
That's KinRook, hosted properly. You can now use "Add to Home Screen" /
"Install app" from the browser menu to make it feel like a real app.

### Step 5 (optional): Make it start automatically

So you don't have to repeat Step 3 every time:

1. Create a text file on the Desktop named `Start KinRook.bat`
2. Right-click it, **Edit**, and paste this in (adjust the path if needed):
   ```bat
   cd /d C:\KinRook
   npx serve . -l 5000
   ```
3. Save it. Double-clicking this file from now on starts the server in one
   step.
4. If you want it to launch automatically at Windows startup: press
   `Win + R`, type `shell:startup`, press Enter - this opens a folder. Drag
   a shortcut to `Start KinRook.bat` into that folder.

---

## Option B: A private server on your home network

Use this if you want the tablet, a kitchen display, and phones to all be
able to open the same KinRook address, without needing the Surface Pro to be
on.

You need one device that can stay on most of the time - an old laptop, a
mini PC, a Raspberry Pi, or a NAS box all work. Below assumes a spare Windows
or Mac/Linux computer, since that's the most common case.

### Step 1: Get the files onto that device

Same as Option A, Step 1 - copy `KinRook-Web.zip` over and unzip it.

### Step 2: Install Node.js and serve it

Same as Option A, Steps 2-3, but run it **on the server device**, not the
Surface Pro. On Mac/Linux, the command is the same (`npx serve . -l 5000`),
just run from a Terminal instead of PowerShell.

### Step 3: Find that device's network address

Still on the server device:
- **Windows**: open PowerShell and type `ipconfig`, look for "IPv4 Address"
  (something like `192.168.1.42`)
- **Mac**: System Settings > Wi-Fi > Details, or `ifconfig` in Terminal
- **Linux**: `ip addr` or `hostname -I`

Write that number down.

### Step 4: Give it a fixed address (strongly recommended)

By default, that IP address can change any time the device reconnects to
Wi-Fi, which would silently break the link on every screen you've set up.
Fix it once in your router's settings: log into your router (usually
`192.168.1.1` or `192.168.0.1` in a browser, credentials are on a sticker on
the router itself) and look for **DHCP reservation** or **static IP
assignment**, then pin that device's IP permanently. Every router's menu
names this slightly differently - tell me your router's brand/model and I
can give you exact menu steps.

### Step 5: Open it from any device on the same Wi-Fi

On the Surface Pro, phones, or any other screen, open a browser and go to:
```
http://<the-IP-address>:5000
```
e.g. `http://192.168.1.42:5000`. "Add to Home Screen" there too, on each
device, for the same app-like feel.

> **⚠️ Important limitation of plain `http://` on a LAN address:** browsers
> only enable their security APIs on HTTPS or `localhost`. On a plain-HTTP
> IP address like the one above:
>
> - **The parent PIN cannot be set or verified** (the app now shows a clear
>   error instead of silently ignoring taps, but it still won't work),
> - **Google Calendar sign-in will not work**,
> - **"Add to Home Screen" / "Install app" will not be offered** (no service
>   worker on insecure origins).
>
> Day-to-day calendar/chore use works fine. If you need the PIN or Google
> sync on other devices, use Option A on each device (`localhost` is exempt),
> or ask me to set up HTTPS on the LAN server (e.g. Caddy with a local
> certificate) - it's about 15 extra minutes.

### Step 6 (optional): Keep the server running permanently

- **Windows server device**: same `Start KinRook.bat` + Startup folder trick
  as Option A, Step 5
- **Mac/Linux**: I can set this up as a proper background service
  (`launchd` on Mac, `systemd` on Linux) so it survives reboots without a
  visible terminal window - tell me which OS the server device runs and
  I'll write the exact steps

---

## Which one should you pick?

If it's just the Surface Pro for now, **Option A** is simpler and gets you
running in a few minutes. If you already know you want a kitchen display or
multiple devices sharing this, it's worth setting up **Option B** once so you
don't have to redo it later - tell me what spare device you have in mind and
I'll tailor Step 2 onward to it exactly.
