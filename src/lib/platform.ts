/**
 * Native-shell detection.
 *
 * This file used to also export `getPlatform()` and `isNativeApp()`. Neither
 * had a single call site, and they were worse than merely unused:
 * `getPlatform` inferred "this is Electron" from the presence of
 * `window.kinrookBackup`, so renaming that bridge would have silently
 * reclassified the desktop build as a browser.
 *
 * The checks this app actually makes are capability checks, not platform
 * checks - src/lib/backup.ts asks "can I write a file", ical.ts asks "can I
 * fetch without CORS", theme.ts asks "can I persist a boot colour". Each reads
 * the bridge it needs directly, which keeps working when a bridge is added or
 * removed from one build. A platform check would keep answering, and start
 * lying. `noUnusedLocals` does not flag exported dead code, so nothing else
 * would ever have found them.
 *
 * What remains is the one genuine platform question: is this a Capacitor
 * native shell, where there are plugins to initialise.
 */

/** True inside a Capacitor native shell (Android or iOS), false on web/Electron. */
export function isCapacitor(): boolean {
  if (typeof window === 'undefined') return false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cap = (window as any).Capacitor as
    | { isNativePlatform: () => boolean }
    | undefined;
  return cap?.isNativePlatform() === true;
}
