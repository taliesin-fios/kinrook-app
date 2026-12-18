'use strict';

/**
 * KinRook - Electron main process.
 *
 * Starts a lightweight HTTP server that serves the Vite-built `dist/` folder,
 * then opens a fullscreen BrowserWindow at http://localhost:4173.
 *
 * The local server (not file://) is what makes IndexedDB and absolute asset
 * paths work.  The port MUST stay 4173: IndexedDB/localStorage are scoped to
 * the origin, so changing the port would orphan a family's existing data.
 *
 * Service workers are deliberately disabled in Electron (see /sw.js handling
 * below and clearStorageData at startup) - a stale Workbox precache from an
 * older build once caused a permanent black screen on launch.
 */

const { app, BrowserWindow, dialog, ipcMain, net, session, shell } = require('electron');
const path = require('path');
const http = require('http');
const fs   = require('fs');
const crypto = require('crypto');
const { normalizeFeedUrl, assertPublicHttpUrl, resolveRedirect } = require('./urlGuard.cjs');
const { writeBackupFile } = require('./backupWriter.cjs');

const MAX_BACKUPS = 8; // keep roughly two months of weekly backups

const PORT = 4173;

// Electron keeps IndexedDB, localStorage and our backups/theme files under
// userData, which defaults to %APPDATA%\<package.json name>. electron-builder
// ships `name` as is (`productName` sits under `build`, which it drops), and
// the package was named "famcal" until it became "kinrook". So an existing
// install keeps its family in %APPDATA%\famcal: when that folder exists it
// stays the userData folder, or the rename would open an empty database and
// show onboarding. New installs use the default (%APPDATA%\kinrook). Set
// before anything reads userData and before the app is ready, or Chromium
// opens the default. Like PORT above, never remove this.
const LEGACY_USER_DATA_DIR = path.join(app.getPath('appData'), 'famcal');
if (fs.existsSync(LEGACY_USER_DATA_DIR)) app.setPath('userData', LEGACY_USER_DATA_DIR);

// Software rendering: Electron 42 on older Intel iGPUs (e.g. Surface Pro 6's
// UHD 620) can compose a permanently black window with GPU acceleration on.
// The UI is a kiosk calendar; software rendering costs nothing noticeable.
app.disableHardwareAcceleration();

// When packaged, extraResources land in <exe-dir>/resources/dist.
// In dev (electron .), dist is in the project root.
const DIST_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'dist')
  : path.join(__dirname, '..', 'dist');

const MIME = {
  '.html':        'text/html; charset=utf-8',
  '.js':          'application/javascript',
  '.css':         'text/css',
  '.json':        'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png':         'image/png',
  '.jpg':         'image/jpeg',
  '.jpeg':        'image/jpeg',
  '.svg':         'image/svg+xml',
  '.webp':        'image/webp',
  '.ico':         'image/x-icon',
  '.woff':        'font/woff',
  '.woff2':       'font/woff2',
  '.txt':         'text/plain',
};

function fatalError(title, message) {
  dialog.showErrorBox(title, message);
  app.quit();
}

// Content-Security-Policy for the static server. Inline scripts stay allowed
// because index.html carries the boot/dead-end guard; everything else is
// locked to this origin. connect-src is open because the iCal relay, the
// Google broker and Google APIs are user-configured https hosts.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https: http://127.0.0.1:* http://localhost:*",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-src 'none'",
  "form-action 'self'",
].join('; ');

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let urlPath = (req.url || '/').split('?')[0];
      try {
        urlPath = decodeURIComponent(urlPath);
      } catch {
        res.writeHead(400); res.end('Bad request'); return;
      }
      if (urlPath === '/') urlPath = '/index.html';

      // No service worker inside Electron: its cache would outlive app
      // updates and serve a stale shell whose asset hashes no longer exist.
      if (urlPath === '/sw.js') {
        res.writeHead(404); res.end('Not found'); return;
      }
      if (urlPath === '/registerSW.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end('/* service worker disabled in the desktop app */');
        return;
      }

      // Resolve and confine to DIST_PATH - rejects "../" traversal attempts
      // (the server is localhost-only, but any local process can reach it)
      const filePath = path.resolve(DIST_PATH, '.' + path.posix.normalize('/' + urlPath));
      if (!filePath.startsWith(DIST_PATH + path.sep) && filePath !== DIST_PATH) {
        res.writeHead(403); res.end('Forbidden'); return;
      }

      fs.readFile(filePath, (err, data) => {
        if (err) {
          // SPA fallback - but only for navigation-style paths.  A missing
          // real file (an asset with an extension) must 404: serving HTML as
          // a module script poisons the loader and blanks the whole app.
          if (path.extname(urlPath) !== '') {
            res.writeHead(404); res.end('Not found'); return;
          }
          fs.readFile(path.join(DIST_PATH, 'index.html'), (e2, html) => {
            if (e2) { res.writeHead(404); res.end('Not found'); return; }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP });
            res.end(html);
          });
          return;
        }
        const ext  = path.extname(filePath).toLowerCase();
        const type = MIME[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type, 'Content-Security-Policy': CSP });
        res.end(data);
      });
    });

    server.listen(PORT, '127.0.0.1', () => resolve(server));
    server.on('error', (err) => reject(err));
  });
}

// ── Silent weekly auto-backup ───────────────────────────────────────────────
// The renderer (src/lib/backup.ts) sends the full export JSON once a week;
// we write it to userData/backups and prune old files.  Files are the same
// format as the manual Export, so they restore through the normal Import flow.
// The write itself (async, size-capped, temp file then rename) lives in
// backupWriter.cjs so it can be tested without Electron - see audit C18.
// An optional label names the file apart - the safety copy taken before an
// import ('before-import'). backupWriter accepts only labels on its own list.
ipcMain.handle('kinrook:save-backup', async (_event, json, label) =>
  writeBackupFile(path.join(app.getPath('userData'), 'backups'), json, { maxBackups: MAX_BACKUPS, label })
);

// ── iCal feed fetch (main process, so no CORS) ──────────────────────────────
// The renderer runs at http://localhost:4173 with webSecurity on, so a direct
// fetch() of a calendar feed is a cross-origin request. Providers that send no
// Access-Control-Allow-Origin - Apple iCloud's published-calendar endpoint
// among them - are therefore blocked by the browser before the response is
// readable, surfacing as a bare "Failed to fetch". The main process is not a
// web origin and has no such restriction, so desktop can subscribe to any
// feed. (Web/PWA cannot; it gets an explanatory error instead. See
// src/lib/calendarProviders/ical.ts.)
//
// This is a trust boundary: the renderer's validateFeedUrl is a UX
// convenience, not a guarantee, so every rule is re-applied here - on the
// original URL AND on every redirect target, since a public host can 302 to
// a private one.
// Mirrored from ICAL_* in src/lib/urlGuardRules.ts, which the Cloudflare
// relay imports directly. Same reason urlGuard.cjs is a copy: this file is
// shipped raw and cannot import ESM TypeScript. Keep the numbers equal - a
// feed that is too large on the desktop should be too large through the relay
// too, or the same calendar behaves differently depending on which build a
// family happens to be using.
const ICAL_MAX_REDIRECTS = 5;
const ICAL_TIMEOUT_MS    = 20_000;
const ICAL_MAX_BYTES     = 5 * 1024 * 1024;

ipcMain.handle('kinrook:fetch-ical', async (_event, rawUrl) => {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) {
    throw new Error('Invalid calendar URL.');
  }

  // webcal:// is what Apple and others hand out; it is plain https underneath.
  let target = assertPublicHttpUrl(normalizeFeedUrl(rawUrl)).toString();

  for (let hop = 0; hop <= ICAL_MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ICAL_TIMEOUT_MS);
    let resp;
    try {
      resp = await net.fetch(target, {
        redirect: 'manual',       // so each hop can be re-validated
        cache: 'no-cache',
        signal: controller.signal,
      });
    } catch (err) {
      throw new Error(
        err && err.name === 'AbortError'
          ? 'The calendar server did not respond in time.'
          : `Could not reach the calendar server: ${err && err.message ? err.message : err}`
      );
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      // Re-validate: a public host is allowed to redirect anywhere, including
      // into this machine's own network.
      target = resolveRedirect(resp.headers.get('location'), target);
      continue;
    }

    if (!resp.ok) {
      return { ok: false, status: resp.status, statusText: resp.statusText, text: '' };
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > ICAL_MAX_BYTES) {
      throw new Error('That calendar feed is too large to load.');
    }
    return { ok: true, status: resp.status, statusText: resp.statusText, text: buf.toString('utf8') };
  }

  throw new Error('That calendar URL redirected too many times.');
});

// ── Google sign-in (desktop) ────────────────────────────────────────────────
// Google refuses to show its sign-in page inside an embedded app window
// ("disallowed_useragent"), so the desktop app uses Google's installed-app
// pattern: open the SYSTEM browser, and catch the answer on a loopback port
// that exists only for this one sign-in. The code goes back to the renderer,
// which exchanges it through KinRook's auth broker - no client secret is
// ever held by this app. See src/lib/calendarProviders/google.ts.
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
// The only scope this handler will ever ask for. The renderer names it too,
// but a compromised renderer must not be able to widen it.
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const GOOGLE_SIGNIN_TIMEOUT_MS = 5 * 60_000;

let cancelGoogleSignIn = null;

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const SIGNIN_PAGE = (message) =>
  '<!doctype html><meta charset="utf-8"><title>KinRook</title>' +
  '<body style="font-family:system-ui;background:#21252f;color:#e8e6e3;display:flex;' +
  'align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">' +
  `<div><h1>KinRook</h1><p>${message}</p></div></body>`;

ipcMain.handle('kinrook:google-desktop-auth', async (_event, clientId, scope) => {
  if (typeof clientId !== 'string' || !/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error('Google sign-in is not set up correctly in this copy of KinRook.');
  }
  if (scope !== GOOGLE_SCOPE) throw new Error('Unsupported Google permission.');

  // One sign-in at a time; a second tap abandons the first.
  if (cancelGoogleSignIn) cancelGoogleSignIn();

  const codeVerifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64url(crypto.randomBytes(24));

  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve); // port 0 = any free port
  });
  const redirectUri = `http://127.0.0.1:${server.address().port}/oauth2callback`;

  let myCancel = null;
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Google sign-in timed out. Please try again.')),
        GOOGLE_SIGNIN_TIMEOUT_MS
      );
      myCancel = () => { clearTimeout(timer); reject(new Error('Google sign-in was restarted.')); };
      cancelGoogleSignIn = myCancel;

      server.on('request', (req, res) => {
        const url = new URL(req.url || '/', redirectUri);
        if (url.pathname !== '/oauth2callback') { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });

        // Nothing from the query is echoed into the page.
        if (url.searchParams.get('state') !== state) {
          res.end(SIGNIN_PAGE('This sign-in link has expired. Please try again from KinRook.'));
          return;
        }
        clearTimeout(timer);
        const got = url.searchParams.get('code');
        if (!got) {
          res.end(SIGNIN_PAGE('Google sign-in was cancelled. You can close this tab.'));
          reject(new Error('Google sign-in was cancelled.'));
          return;
        }
        res.end(SIGNIN_PAGE('Connected. You can close this tab and go back to KinRook.'));
        resolve(got);
      });

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: GOOGLE_SCOPE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        // offline + consent is what makes Google issue a refresh token.
        access_type: 'offline',
        prompt: 'consent',
      });
      shell.openExternal(`${GOOGLE_AUTH_URL}?${params}`).catch(() => {
        clearTimeout(timer);
        reject(new Error('Could not open a web browser for Google sign-in.'));
      });
    });

    // The browser now has focus; bring the kiosk back in front of it.
    const win = BrowserWindow.getAllWindows()[0];
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }

    return { code, codeVerifier, redirectUri };
  } finally {
    // Only clear the hook if it is still ours - a newer sign-in may own it.
    if (cancelGoogleSignIn === myCancel) cancelGoogleSignIn = null;
    server.close();
  }
});

// ── Theme boot color ────────────────────────────────────────────────────────
// The renderer (src/lib/theme.ts) sends the active theme's bgPage hex
// whenever it changes; we write it to userData so the *next* launch's
// BrowserWindow can be created with the right background instead of always
// defaulting to Stone & Fog's #21252f (see readBootColor below).
const THEME_FILE = path.join(app.getPath('userData'), 'theme-boot.json');
const DEFAULT_BOOT_COLOR = '#21252f';

ipcMain.handle('kinrook:save-theme-color', async (_event, bgPage) => {
  if (typeof bgPage !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(bgPage)) {
    throw new Error('Invalid theme color');
  }
  fs.writeFileSync(THEME_FILE, JSON.stringify({ bgPage }), 'utf8');
});

function readBootColor() {
  try {
    const { bgPage } = JSON.parse(fs.readFileSync(THEME_FILE, 'utf8'));
    if (/^#[0-9a-fA-F]{6}$/.test(bgPage)) return bgPage;
  } catch { /* no file yet (first launch), or corrupt - use the default */ }
  return DEFAULT_BOOT_COLOR;
}

// Only one KinRook at a time - a second instance would fight over port 4173.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    // If antivirus quarantined part of the app, say so instead of going black.
    if (!fs.existsSync(path.join(DIST_PATH, 'index.html'))) {
      fatalError(
        'KinRook files are missing',
        `Could not find:\n${path.join(DIST_PATH, 'index.html')}\n\n` +
        'The app folder is incomplete. If you extracted the ZIP, extract it again. ' +
        'Also check your antivirus quarantine - unsigned apps are sometimes ' +
        'flagged by mistake - and restore any KinRook files it removed.'
      );
      return;
    }

    // Evict any service worker + cache left behind by an older build.
    // Deliberately NOT clearing indexeddb/localstorage - that is family data.
    await session.defaultSession.clearStorageData({
      storages: ['serviceworkers', 'cachestorage'],
    });

    try {
      await startServer();
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        fatalError(
          'KinRook could not start',
          `Port ${PORT} is already in use by another program - often a leftover ` +
          '"npm run preview" task from an earlier setup.\n\n' +
          'Close that program (or restart the computer), then open KinRook again.'
        );
      } else {
        fatalError(
          'KinRook could not start',
          `The local server failed to start:\n${err && err.message ? err.message : err}`
        );
      }
      return;
    }

    const win = new BrowserWindow({
      title: 'KinRook',
      fullscreen: true,
      show: false,
      backgroundColor: readBootColor(),
      webPreferences: {
        nodeIntegration:  false,
        contextIsolation: true,
        webSecurity:      true,
        preload:          path.join(__dirname, 'preload.cjs'),
      },
    });

    win.setMenuBarVisibility(false);

    // Lock the window to the app origin. Anything else (a stray link, a
    // window.open) is refused, so the preload bridges never reach a foreign
    // page and no second window is created with default preferences.
    const APP_ORIGIN = `http://localhost:${PORT}`;
    win.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith(APP_ORIGIN + '/') && url !== APP_ORIGIN) event.preventDefault();
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'fullscreen');
    });
    win.once('ready-to-show', () => win.show());

    // Failures must be visible - a silent one is just a black window.
    let retriedLoad = false;
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame) return;
      if (!retriedLoad) {
        retriedLoad = true;
        setTimeout(() => win.loadURL(`http://localhost:${PORT}`), 500);
        return;
      }
      win.show();
      fatalError(
        'KinRook could not load',
        `The app page failed to load (${desc || 'error'} ${code}).\n\n` +
        'A firewall or antivirus may be blocking KinRook\'s local server. ' +
        'Try allowing KinRook, then reopen it.'
      );
    });
    win.webContents.on('render-process-gone', (_e, details) => {
      win.show();
      fatalError(
        'KinRook stopped unexpectedly',
        `The display process ended (reason: ${details.reason}).\n\n` +
        'If this happens every launch, check your antivirus quarantine, ' +
        'then reopen KinRook.'
      );
    });

    win.loadURL(`http://localhost:${PORT}`);
    win.on('closed', () => app.quit());
  });
}

app.on('window-all-closed', () => app.quit());
