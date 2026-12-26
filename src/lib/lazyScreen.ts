/**
 * lazyScreen - React.lazy for a screen that is not needed at startup, with
 * one safety net.
 *
 * Splitting Admin, Calendar and Onboarding out of the startup bundle means
 * they load as separate files the first time they open. After a deploy, the
 * service worker drops the previous build's files, so a page still running
 * the old build can ask for a file that no longer exists - and the screen
 * would crash instead of opening. That page is out of date anyway, so reload
 * it once onto the new build. A second failure in the same session is a real
 * error and goes to the error boundary.
 */
import { lazy, type ComponentType } from 'react';

const RELOAD_FLAG = 'kinrook:stale-chunk-reload';

export function lazyScreen<P extends object>(
  load: () => Promise<ComponentType<P>>,
  reload: () => void = () => window.location.reload(),
) {
  return lazy(async () => {
    try {
      const Component = await load();
      try { sessionStorage.removeItem(RELOAD_FLAG); } catch { /* storage blocked */ }
      return { default: Component };
    } catch (err) {
      let alreadyReloaded = false;
      try {
        alreadyReloaded = sessionStorage.getItem(RELOAD_FLAG) === '1';
        sessionStorage.setItem(RELOAD_FLAG, '1');
      } catch { /* storage blocked: treat as already tried */ alreadyReloaded = true; }
      if (alreadyReloaded) throw err;
      reload();
      // Never settles: the page is going away.
      return new Promise<never>(() => {});
    }
  });
}
