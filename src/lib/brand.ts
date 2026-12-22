/**
 * KinRook brand palette (see BRAND.md). The logo and the static, pre-JS
 * colours use these: the PWA manifest, index.html's theme-color, the
 * Capacitor splash and status bar, and the Android launcher background.
 *
 * `ink` must stay equal to STONE_FOG.bgPage (src/lib/theme.ts): it is what
 * paints before the saved theme loads, and a mismatch shows as a seam on the
 * splash. tests/brand.test.tsx holds the two together.
 */
export const BRAND = {
  /** Night-sky ink: splash, default page background. */
  ink: '#21252f',
  /** Mustard: the logo tile, the Android launcher background. */
  mustard: '#e4a53a',
  /** Raven: the bird in the logo. */
  raven: '#2b2521',
  /** Cream: the raven's wing, eye and outline. */
  cream: '#f3e3c7',
  /** Parchment: highlights and light surfaces. */
  parchment: '#e4e0d8',
  /** Brass: rewards and stars. */
  brass: '#a88b36',
  /** Rook red: primary action colour (Stone & Fog's accent). */
  rookRed: '#6a2424',
  /** Paper: light backgrounds for print. */
  paper: '#f4f1ea',
} as const;
