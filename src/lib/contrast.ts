/**
 * Readable text on a family member's own colour.
 *
 * Children pick their colour from a palette that includes yellow, lime and
 * cyan, where white text measures under 2.5:1. Anything drawn with white text
 * on a member's colour asks this for the text colour instead: white where it
 * passes, near-black otherwise.
 */
const DARK_TEXT = '#14161c';

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** Relative luminance of a #rrggbb colour, or null for anything else. */
export function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on `background`. */
export function textOn(background: string): string {
  const white = contrastRatio('#ffffff', background);
  const dark = contrastRatio(DARK_TEXT, background);
  if (white === null || dark === null) return '#ffffff';
  return white >= 4.5 || white >= dark ? '#ffffff' : DARK_TEXT;
}

/** Lightest dark background in any theme (Stone & Fog's raised card). */
const REFERENCE_DARK = '#333b4a';

function toHex(n: number): string {
  return Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
}

function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (p: number, s: number) => (p >> s) & 255;
  return '#' + [16, 8, 0].map((s) => toHex(ch(pa, s) * (1 - t) + ch(pb, s) * t)).join('');
}

const textColorCache = new Map<string, string>();

/**
 * A member's colour as text on the app's dark cards. Blue, purple and indigo
 * measure about 3:1 there, and less on a card tinted with that same colour.
 * This lightens the colour just enough to reach 4.5:1 on the lightest card
 * and on a 20% tint of the colour over it, keeping its hue. Anything that
 * isn't #rrggbb is returned unchanged.
 */
export function textColorFor(color: string): string {
  const hit = textColorCache.get(color);
  if (hit) return hit;
  let out = color;
  if (luminance(color) !== null) {
    const base = color.trim().toLowerCase();
    const tint = mix(REFERENCE_DARK, base, 0.2);
    const ok = (c: string) => (contrastRatio(c, REFERENCE_DARK) ?? 0) >= 4.5 && (contrastRatio(c, tint) ?? 0) >= 4.5;
    out = base;
    for (let t = 0.05; !ok(out) && t <= 1; t += 0.05) out = mix(base, '#ffffff', t);
  }
  textColorCache.set(color, out);
  return out;
}
