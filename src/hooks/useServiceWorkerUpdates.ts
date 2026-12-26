/**
 * useServiceWorkerUpdates - get a new web build onto a kiosk that never
 * reloads.
 *
 * The browser checks for a new service worker only on navigation, and a wall
 * display never navigates, so a deployed fix used to sit unseen until someone
 * restarted the browser. This asks for an update every hour. The worker uses
 * skipWaiting + clientsClaim (vite-plugin-pwa autoUpdate), so a new version
 * takes control as soon as it is found - but this page is still running the
 * old JS, so it reloads, and only when that cannot interrupt anyone: on the
 * family screen, after a couple of minutes with no touch or key press.
 *
 * Electron serves no service worker (main.cjs stubs registerSW.js), so there
 * this finds no registration and does nothing; the desktop app updates by
 * reinstalling.
 */
import { useEffect, useRef } from 'react';

export const SW_UPDATE_CHECK_MS = 60 * 60_000;
export const RELOAD_AFTER_IDLE_MS = 2 * 60_000;
const RELOAD_CHECK_MS = 30_000;

export function useServiceWorkerUpdates(canReload: boolean, reload: () => void = () => window.location.reload()): void {
  const canReloadRef = useRef(canReload);
  const reloadRef = useRef(reload);
  useEffect(() => {
    canReloadRef.current = canReload;
    reloadRef.current = reload;
  });

  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!sw) return;

    // The very first install also fires controllerchange (clientsClaim) and
    // is not an update, so only a page that was already controlled counts.
    let controlled = !!sw.controller;
    let updateReady = false;
    const onControllerChange = () => {
      if (controlled) updateReady = true;
      controlled = true;
    };
    sw.addEventListener('controllerchange', onControllerChange);

    const checkForUpdate = () => {
      sw.getRegistration().then((reg) => reg?.update()).catch(() => { /* offline: try next hour */ });
    };
    const checkId = setInterval(checkForUpdate, SW_UPDATE_CHECK_MS);

    let lastInteraction = Date.now();
    const onInteract = () => { lastInteraction = Date.now(); };
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, onInteract, { passive: true });

    const reloadId = setInterval(() => {
      if (updateReady && canReloadRef.current && Date.now() - lastInteraction >= RELOAD_AFTER_IDLE_MS) {
        updateReady = false;
        reloadRef.current();
      }
    }, RELOAD_CHECK_MS);

    return () => {
      clearInterval(checkId);
      clearInterval(reloadId);
      sw.removeEventListener('controllerchange', onControllerChange);
      for (const e of events) window.removeEventListener(e, onInteract);
    };
  }, []);
}
