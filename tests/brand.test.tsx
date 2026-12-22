/**
 * KinRook's brand assets: one mark, one palette, every icon the platforms need.
 *
 * The app used the 🪺 emoji as its logo on every screen, Android shipped
 * Capacitor's placeholder launcher, and the maskable PWA icon was the rounded
 * tile (its corners showed as dark wedges once a launcher cut a circle).
 * These pin the replacement in place.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { KinRookLogo } from '../src/components/shared/KinRookLogo';
import { BRAND } from '../src/lib/brand';
import { THEMES } from '../src/lib/theme';

const text = import.meta.glob(
  [
    '../index.html', '../vite.config.ts', '../capacitor.config.ts',
    '../build/logo/*.svg', '../public/*.svg',
    '../android/app/src/main/res/values/ic_launcher_background.xml',
    '../src/**/*.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

const binary = import.meta.glob(
  ['../public/*.png', '../build/icon.png', '../build/icon.ico', '../build/logo/*.png', '../android/app/src/main/res/**/*.png'],
  { query: '?url', import: 'default', eager: true },
) as Record<string, string>;

describe('brand palette', () => {
  it('brand ink is the default theme background, so nothing seams before the theme loads', () => {
    expect(THEMES.find((t) => t.id === 'stone-fog')!.bgPage).toBe(BRAND.ink);
  });

  it('every static, pre-JS colour is the brand ink', () => {
    const ink = BRAND.ink.toLowerCase();
    expect(text['../index.html']).toContain(`<meta name="theme-color" content="${ink}"`);
    expect(text['../vite.config.ts']).toContain(`theme_color: '${ink}'`);
    expect(text['../vite.config.ts']).toContain(`background_color: '${ink}'`);
    expect(text['../capacitor.config.ts'].match(/backgroundColor: '([^']+)'/g)).toEqual([
      `backgroundColor: '${ink}'`, `backgroundColor: '${ink}'`,
    ]);
  });

  it('the Android adaptive launcher sits on the logo mustard', () => {
    expect(text['../android/app/src/main/res/values/ic_launcher_background.xml'].toLowerCase())
      .toContain(`>${BRAND.mustard}</color>`);
  });
});

describe('logo files', () => {
  it('the web vector icons are copies of the flat traces, drawn in brand colours', () => {
    const tile = text['../build/logo/mark-tile.svg'];
    expect(text['../public/icon-192.svg']).toBe(tile);
    expect(text['../public/favicon.svg']).toBe(text['../build/logo/mark-tile-small.svg']);
    for (const c of [BRAND.mustard, BRAND.raven, BRAND.cream]) expect(tile).toContain(c);
  });

  it('the in-app logo draws the same raven as mark-glyph.svg', () => {
    const glyph = text['../build/logo/mark-glyph.svg'];
    const paths = [...glyph.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    expect(paths).toHaveLength(2);
    const { container } = render(<KinRookLogo />);
    for (const d of paths) expect(container.querySelector(`path[d="${d}"]`)).not.toBeNull();
  });

  it('keeps the textured linocut art the large icons are made from', () => {
    expect(binary['../build/logo/raven-tile.png']).toBeTruthy();
    expect(binary['../build/logo/raven-bird.png']).toBeTruthy();
  });
});

describe('icon set', () => {
  const need = [
    '../public/icon-192.png', '../public/icon-512.png', '../public/icon-maskable-512.png',
    '../public/apple-touch-icon.png', '../build/icon.png', '../build/icon.ico',
    ...['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'].flatMap((d) => [
      `../android/app/src/main/res/mipmap-${d}/ic_launcher.png`,
      `../android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`,
      `../android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`,
    ]),
  ];
  it.each(need)('%s exists', (path) => { expect(binary[path]).toBeTruthy(); });

  it('the manifest lists a separate full-bleed maskable icon and no maskable rounded tile', () => {
    const cfg = text['../vite.config.ts'];
    expect(cfg).toMatch(/src: 'icon-maskable-512\.png',[\s\S]*?purpose: 'maskable'/);
    expect(cfg).not.toContain("purpose: 'any maskable'");
  });
});

describe('in-app logo', () => {
  it('is decorative beside the word KinRook, and named when it stands alone', () => {
    const { container, rerender } = render(<KinRookLogo />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    rerender(<KinRookLogo title="KinRook" />);
    expect(screen.getByRole('img', { name: 'KinRook' })).toBeInTheDocument();
  });

  it('no screen uses the nest emoji as the logo any more', () => {
    const offenders = Object.entries(text)
      .filter(([p, src]) => p.startsWith('../src/') && src.includes('🪺'))
      // BetaGate is deleted outright by the free release.
      .filter(([p]) => !p.endsWith('/BetaGate.tsx'))
      .map(([p]) => p);
    expect(offenders).toEqual([]);
    expect(text['../index.html']).not.toContain('🪺');
  });

  it('the boot fallback in index.html shows the raven tile', () => {
    const tile = text['../build/logo/mark-tile.svg'];
    const inner = tile.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    expect(inner.length).toBeGreaterThan(1000);
    expect(text['../index.html']).toContain(inner);
    expect(text['../index.html']).not.toContain('#cac5bb');
  });
});
