/**
 * Every theme must stay readable.
 *
 * Two contrast problems have shipped already: in July the muted and secondary
 * text colours measured 1.90:1 and 3.88:1, and in September the accent was
 * used as a text colour at 1.38:1, which made "today" in the dashboard's
 * 7-day strip all but invisible. Both were only caught by eye. This pins the
 * figures with the WCAG formula so a new theme, or a tweak to an old one,
 * cannot quietly regress them.
 *
 * December: an automated accessibility scan (axe) at phone size found muted
 * text, used for real content like step counts and hints, at 3.0:1 on raised
 * cards in the default theme. Muted and secondary text now meet the 4.5:1
 * body-text minimum on every background they sit on.
 */
import { describe, it, expect } from 'vitest';
import { THEMES } from '../src/lib/theme';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe.each(THEMES.map((t) => [t.name, t] as const))('%s', (_name, t) => {
  const backgrounds = { bgPage: t.bgPage, bgSurface: t.bgSurface, bgSurfaceRaised: t.bgSurfaceRaised };
  const textBackgrounds = { ...backgrounds, bgNav: t.bgNav, bgInput: t.bgInput };

  it.each(Object.entries(backgrounds))('accentText is readable body text on %s', (_bg, color) => {
    expect(contrast(t.accentText, color)).toBeGreaterThanOrEqual(4.5);
  });

  it('primary and secondary text are readable on the page', () => {
    expect(contrast(t.textPrimary, t.bgPage)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.textSecondary, t.bgPage)).toBeGreaterThanOrEqual(4.5);
  });

  it('white button labels are readable on the accent and its hover colour', () => {
    expect(contrast('#ffffff', t.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#ffffff', t.accentHover)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.entries(textBackgrounds))('secondary and muted text are readable body text on %s', (_bg, color) => {
    expect(contrast(t.textSecondary, color)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.textMuted, color)).toBeGreaterThanOrEqual(4.5);
  });
});
