/// <reference types="vite/client" />

/** package.json "version", injected by vite.config.ts `define`. */
declare const __APP_VERSION__: string;
/** Short git commit of the build, or "unknown". Injected by vite.config.ts. */
declare const __APP_COMMIT__: string;

/**
 * Build-time configuration. Vite only exposes variables prefixed `VITE_`, so
 * every entry here is opt-in by construction: a build that sets nothing gets
 * `undefined` and the code paths that depend on it never run.
 */
interface ImportMetaEnv {
  /**
   * Base URL of the iCal relay (workers/ical-relay), e.g.
   * https://relay.example.com. Absent means no relay: the web build falls
   * back to a direct fetch only, which is how it behaved before the relay
   * existed. See src/lib/calendarProviders/ical.ts.
   */
  readonly VITE_ICAL_RELAY_URL?: string;
  /**
   * Google Calendar sign-in (see src/lib/calendarProviders/google.ts and
   * .env.example). The broker URL plus public client IDs only - the client
   * secrets live on the broker, never in a build. Absent means the build does
   * not offer Google at all.
   */
  readonly VITE_GOOGLE_AUTH_URL?: string;
  readonly VITE_GOOGLE_WEB_CLIENT_ID?: string;
  readonly VITE_GOOGLE_DESKTOP_CLIENT_ID?: string;
  readonly VITE_GOOGLE_IOS_CLIENT_ID?: string;
  readonly VITE_GOOGLE_REDIRECT_URI?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
