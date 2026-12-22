/**
 * Game Time providers - the seam where KinRook could one day talk to a real
 * console or parental-control system.
 *
 * The core feature must work with none of these, and does: `manual` is a
 * complete implementation where the grown-up and the child are the
 * enforcement. Everything else is declared, unavailable, and does nothing.
 *
 * Two rules this file exists to keep:
 *
 * 1. No faked integrations. An unimplemented provider reports
 *    `available: false` and the UI must never offer it as a working choice -
 *    the repository rule is that unavailable providers are marked plainly or
 *    omitted, never shown as if they worked.
 * 2. No credentials in the browser. When a provider is eventually built, its
 *    token belongs behind the Electron main process (the same boundary the
 *    iCloud iCal fetch had to move behind), never in a bundle a child's
 *    tablet loads.
 */

export type GameTimeProviderId =
  | 'manual'
  | 'home-assistant-nintendo'
  | 'home-assistant-xbox'
  | 'apple-screen-time'
  | 'android-usage'
  | 'microsoft-family-safety'
  | 'other';

/** Which child, on which device, a provider call is about. */
export interface ProviderChildRef {
  memberId: string;
  /** Provider-specific account/device handle, configured by a parent. */
  externalId?: string;
  deviceId?: string;
}

/** What a provider reports back about real device usage. */
export interface ProviderUsage {
  usedMin: number;
  remainingMin: number;
}

/**
 * Every method is optional. A provider implements only what its platform can
 * actually do, and callers must treat a missing method as "this system cannot
 * do that" rather than as an error.
 */
export interface GameTimeProvider {
  id: GameTimeProviderId;
  name: string;
  /** False means declared-but-not-built. Callers must not invoke it. */
  available: boolean;
  /** One line the parent UI shows for an unavailable provider. */
  note: string;
  /** Push a game-time grant out to the device. */
  grantMinutes?(ref: ProviderChildRef, minutes: number): Promise<void>;
  /** Pull real usage back in, to reconcile against KinRook's own count. */
  readUsage?(ref: ProviderChildRef): Promise<ProviderUsage | null>;
  /** Stop play at the device when permitted time runs out. */
  endSession?(ref: ProviderChildRef): Promise<void>;
}

/**
 * The only working provider: KinRook counts the minutes and the family
 * enforces them. It implements no methods at all, because there is no device
 * to call - which is exactly what "manual" means.
 */
export const MANUAL_PROVIDER: GameTimeProvider = {
  id: 'manual',
  name: 'Manual',
  available: true,
  note: 'KinRook keeps the time. Nobody is switching a console off for you.',
};

/**
 * Declared futures. Each note says what the integration would actually do, so
 * the design intent survives even if it is never built.
 *
 * Nintendo Switch: Home Assistant ships an official Nintendo Switch Parental
 * Controls integration exposing used, remaining and maximum screen time, plus
 * an action granting bonus time in 5-30 minute increments. The intended chain
 * is: child redeems 30 minutes -> KinRook debits points -> KinRook credits 30
 * game minutes -> grantMinutes hands Home Assistant the matching bonus ->
 * readUsage syncs real console usage back into the session.
 *
 * Xbox: Home Assistant's official Xbox integration covers console status,
 * the running game, launching apps and remote power - enough for readUsage to
 * confirm real play and for endSession to return the console Home. Screen-time
 * LIMITS are a separate product (Microsoft Family Safety) with no stable public
 * API; the two must not be conflated.
 *
 * Apple: FamilyControls, DeviceActivity and ManagedSettings can do real
 * enforcement, but only from a native app holding Apple's entitlements. A web
 * or PWA build cannot reach them, so this waits on a native companion.
 *
 * Android: UsageStatsManager can report per-app usage once the user grants
 * the special access permission. Also native-only.
 */
export const FUTURE_PROVIDERS: GameTimeProvider[] = [
  {
    id: 'home-assistant-nintendo',
    name: 'Nintendo Switch (Home Assistant)',
    available: false,
    note: 'Would grant bonus console time and read usage back. Needs a Home Assistant connection.',
  },
  {
    id: 'home-assistant-xbox',
    name: 'Xbox (Home Assistant)',
    available: false,
    note: 'Would confirm real play and power the console down. Needs a Home Assistant connection.',
  },
  {
    id: 'microsoft-family-safety',
    name: 'Microsoft Family Safety',
    available: false,
    note: 'Xbox and Windows screen-time limits. No stable public API today.',
  },
  {
    id: 'apple-screen-time',
    name: 'Apple Screen Time',
    available: false,
    note: 'Real enforcement on iPhone and iPad. Needs a native app with Apple entitlements.',
  },
  {
    id: 'android-usage',
    name: 'Android usage',
    available: false,
    note: 'Per-app usage statistics. Needs a native app with usage-access permission.',
  },
];

export const GAME_TIME_PROVIDERS: GameTimeProvider[] = [MANUAL_PROVIDER, ...FUTURE_PROVIDERS];

export const DEFAULT_PROVIDER_ID: GameTimeProviderId = 'manual';

export function providerById(id: GameTimeProviderId): GameTimeProvider {
  return GAME_TIME_PROVIDERS.find((p) => p.id === id) ?? MANUAL_PROVIDER;
}

/** Providers a parent may actually pick. Today: exactly one. */
export function availableProviders(): GameTimeProvider[] {
  return GAME_TIME_PROVIDERS.filter((p) => p.available);
}
