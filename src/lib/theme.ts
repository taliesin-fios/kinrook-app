/**
 * KinRook - mythic theme system.
 * Four Celtic/Norse/pagan-inspired themes, each expressed as a set of
 * design tokens that map to CSS custom properties on <html>.
 *
 * Usage:
 *   applyTheme(THEMES[0])          // immediate, synchronous
 *   await loadAndApplyTheme()      // reads persisted choice from IndexedDB
 *   await saveTheme('grove')       // persists + applies
 */
import { configGet, configSet } from '../db/indexedDB';

declare global {
  interface Window {
    /** Injected by electron/preload.cjs - absent in a plain browser */
    kinrookTheme?: {
      save: (bgPage: string) => Promise<void>;
    };
  }
}

export const THEME_CONFIG_KEY = 'uiTheme';
export const DEFAULT_THEME_ID = 'stone-fog';

// Synchronous mirror of the active theme's bgPage, so boot-time paints (the
// index.html inline script, Electron's BrowserWindow) can use the real color
// before the async IndexedDB load resolves. IndexedDB stays canonical.
const BOOT_COLOR_KEY = 'kinrook:ui-theme-color';

// ─── Token interface ──────────────────────────────────────────────────────────

export interface ThemeTokens {
  id: string;
  name: string;
  description: string;
  // Backgrounds
  bgPage: string;
  bgSurface: string;
  bgSurfaceRaised: string;
  bgInput: string;
  bgNav: string;
  // Text
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  // Borders
  border: string;
  borderStrong: string;
  // Primary accent
  accent: string;
  accentHover: string;
  accentSubtle: string;
  /**
   * The accent as TEXT. `accent` is tuned as a fill for buttons and toggles
   * with white text on top; used as a text colour on these dark backgrounds
   * it measured as low as 1.38:1 (Stone & Fog), so "today" in the 7-day strip
   * was all but invisible. This is the same hue, lightened to at least 4.5:1
   * on bgPage, bgSurface and bgSurfaceRaised - tests/themeContrast.test.ts
   * holds it there.
   */
  accentText: string;
  // Alt accent
  accentAlt: string;
  accentAltSubtle: string;
  // Semantic
  success: string;
  danger: string;
}

// ─── CSS variable mapping ─────────────────────────────────────────────────────

const CSS_VARS: Record<keyof Omit<ThemeTokens, 'id' | 'name' | 'description'>, string> = {
  bgPage:           '--th-bg-page',
  bgSurface:        '--th-bg-surface',
  bgSurfaceRaised:  '--th-bg-surface-raised',
  bgInput:          '--th-bg-input',
  bgNav:            '--th-bg-nav',
  textPrimary:      '--th-text-primary',
  textSecondary:    '--th-text-secondary',
  textMuted:        '--th-text-muted',
  border:           '--th-border',
  borderStrong:     '--th-border-strong',
  accent:           '--th-accent',
  accentHover:      '--th-accent-hover',
  accentSubtle:     '--th-accent-subtle',
  accentText:       '--th-accent-text',
  accentAlt:        '--th-accent-alt',
  accentAltSubtle:  '--th-accent-alt-subtle',
  success:          '--th-success',
  danger:           '--th-danger',
};

// ─── Theme definitions ────────────────────────────────────────────────────────

/** Stone & Fog - warm mid-grey mist, subdued crimson. The default. */
export const STONE_FOG: ThemeTokens = {
  id: 'stone-fog',
  name: 'Stone & Fog',
  description: 'Warm grey mist, subdued crimson',
  bgPage:          '#21252f',
  bgSurface:       '#2a303c',
  bgSurfaceRaised: '#333b4a',
  bgInput:         '#1e2330',
  bgNav:           '#1a1e28',
  textPrimary:     '#e4e0d8',
  textSecondary:   '#acb3c3',
  textMuted:       '#9ea6b6',
  border:          '#383f50',
  borderStrong:    '#454d60',
  accent:          '#6a2424',
  accentHover:     '#7a2a2a',
  accentSubtle:    'rgba(106,36,36,0.15)',
  accentText:      '#e49595',
  accentAlt:       '#6a5820',
  accentAltSubtle: 'rgba(106,88,32,0.15)',
  success:         '#2d6a4f',
  danger:          '#7a1515',
};

/** Grove - deep forest green, moss accent. */
const GROVE: ThemeTokens = {
  id: 'grove',
  name: 'Grove',
  description: 'Deep forest, moss green',
  bgPage:          '#101a12',
  bgSurface:       '#182018',
  bgSurfaceRaised: '#1e2a1e',
  bgInput:         '#121a12',
  bgNav:           '#0c1410',
  textPrimary:     '#dcefd2',
  textSecondary:   '#9ab092',
  textMuted:       '#7d9575',
  border:          '#243424',
  borderStrong:    '#2e422e',
  accent:          '#527f25',
  accentHover:     '#476f20',
  accentSubtle:    'rgba(82,127,37,0.15)',
  accentText:      '#6ba136',
  accentAlt:       '#8a7020',
  accentAltSubtle: 'rgba(138,112,32,0.15)',
  success:         '#2d6a4f',
  danger:          '#7a1515',
};

/** Woad & Iron - Hallstatt Celtic earth tones, woad blue accent. */
const WOAD_IRON: ThemeTokens = {
  id: 'woad-iron',
  name: 'Woad & Iron',
  description: 'Hallstatt earth, woad blue',
  bgPage:          '#13100a',
  bgSurface:       '#1e1a10',
  bgSurfaceRaised: '#2a2416',
  bgInput:         '#100e08',
  bgNav:           '#0e0c07',
  textPrimary:     '#f0dfb0',
  textSecondary:   '#bfa87a',
  textMuted:       '#9b8b61',
  border:          '#332a18',
  borderStrong:    '#44381e',
  accent:          '#2d5a8c',
  accentHover:     '#3870a8',
  accentSubtle:    'rgba(45,90,140,0.15)',
  accentText:      '#5d93d0',
  accentAlt:       '#8a4a20',
  accentAltSubtle: 'rgba(138,74,32,0.15)',
  success:         '#4a6a2a',
  danger:          '#8a2424',
};

/** Norse Fjord - Viking Age wool and winter sky, lichen purple accent. */
const NORSE_FJORD: ThemeTokens = {
  id: 'norse-fjord',
  name: 'Norse Fjord',
  description: 'Winter wool, lichen purple',
  bgPage:          '#141820',
  bgSurface:       '#1c2030',
  bgSurfaceRaised: '#242840',
  bgInput:         '#10141c',
  bgNav:           '#0e1218',
  textPrimary:     '#eae6d8',
  textSecondary:   '#a0aec0',
  textMuted:       '#8891a1',
  border:          '#2a3048',
  borderStrong:    '#363c58',
  accent:          '#7050a0',
  accentHover:     '#8060b8',
  accentSubtle:    'rgba(112,80,160,0.15)',
  accentText:      '#a789d2',
  accentAlt:       '#6a8050',
  accentAltSubtle: 'rgba(106,128,80,0.15)',
  success:         '#3d6a50',
  danger:          '#8a2020',
};

export const THEMES: ThemeTokens[] = [STONE_FOG, GROVE, WOAD_IRON, NORSE_FJORD];

// ─── Apply / load / save ──────────────────────────────────────────────────────

export function applyTheme(theme: ThemeTokens): void {
  const root = document.documentElement;
  for (const [key, cssVar] of Object.entries(CSS_VARS) as [keyof typeof CSS_VARS, string][]) {
    root.style.setProperty(cssVar, theme[key]);
  }
  try { localStorage.setItem(BOOT_COLOR_KEY, theme.bgPage); } catch { /* private browsing */ }
}

export async function loadAndApplyTheme(): Promise<ThemeTokens> {
  // Every theme is free. A device may still carry the retired `proUnlocked`
  // appConfig row from the paid era; nothing reads it any more.
  const saved = await configGet(THEME_CONFIG_KEY);
  const theme = THEMES.find((t) => t.id === saved) ?? STONE_FOG;
  applyTheme(theme);
  return theme;
}

export async function saveTheme(id: string): Promise<void> {
  const theme = THEMES.find((t) => t.id === id) ?? STONE_FOG;
  applyTheme(theme);
  await configSet(THEME_CONFIG_KEY, id);
  // Electron only - lets main.cjs paint the right BrowserWindow background
  // on next launch, before any renderer JS runs. No-op on web/Capacitor.
  try { await window.kinrookTheme?.save(theme.bgPage); } catch { /* main process unreachable */ }
}
