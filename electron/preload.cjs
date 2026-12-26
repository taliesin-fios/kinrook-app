'use strict';

/**
 * KinRook - Electron preload script.
 *
 * Exposes a minimal, safe bridge to the renderer: the silent weekly
 * auto-backup, CORS-free calendar-feed fetching, and mirroring the active
 * theme color for next-launch boot.
 * contextIsolation stays on; the renderer never gets direct Node/Electron
 * access - only these functions.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kinrookBackup', {
  /**
   * Persist a backup JSON string to disk (userData/backups).
   * `label` is optional ('before-import' for the safety copy an import takes);
   * the main process accepts only labels on its own list.
   * Resolves with the absolute file path written.
   */
  save: (json, label) => ipcRenderer.invoke('kinrook:save-backup', json, label),
});

contextBridge.exposeInMainWorld('kinrookICal', {
  /**
   * Fetch a calendar feed from the main process, which is not a web origin and
   * so is not subject to CORS. Lets the desktop app subscribe to feeds the
   * browser refuses to read (Apple iCloud among them).
   * Resolves with { ok, status, statusText, text }.
   */
  fetch: (url) => ipcRenderer.invoke('kinrook:fetch-ical', url),
});

contextBridge.exposeInMainWorld('kinrookGoogle', {
  /**
   * Run Google sign-in in the system browser and resolve with the one-time
   * code, its PKCE verifier and the loopback redirect it was issued for. The
   * renderer exchanges it through KinRook's auth broker; this bridge never
   * sees a client secret or a token.
   */
  authorize: (clientId, scope) => ipcRenderer.invoke('kinrook:google-desktop-auth', clientId, scope),
});

contextBridge.exposeInMainWorld('kinrookTheme', {
  /**
   * Persist the active theme's bgPage hex so the next launch's
   * BrowserWindow can be created with the right background color.
   */
  save: (bgPage) => ipcRenderer.invoke('kinrook:save-theme-color', bgPage),
});
