/**
 * The app's version, as shown to grown-ups in Admin.
 *
 * Source of truth is package.json "version" (injected at build time by
 * vite.config.ts). Electron, Android (android/app/build.gradle) and the
 * release manifest (scripts/release.mjs) all read the same number, so bump
 * it in one place: `npm version minor --no-git-tag-version` (or patch/major).
 */
export const APP_VERSION: string = __APP_VERSION__;
export const APP_COMMIT: string = __APP_COMMIT__;

/** "KinRook 1.1.0 (a1b2c3d)" - what a parent reads out when reporting a bug. */
export function versionLabel(): string {
  return APP_COMMIT && APP_COMMIT !== 'unknown'
    ? `KinRook ${APP_VERSION} (${APP_COMMIT})`
    : `KinRook ${APP_VERSION}`;
}
