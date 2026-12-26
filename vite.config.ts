import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// package.json "version" is the one version number for every platform:
// Electron reads it directly, android/app/build.gradle parses it, and the app
// shows it in Admin via these defines (see src/lib/appVersion.ts).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// Short commit so a tester's "which build are you on?" has an exact answer.
// Cloudflare Pages exposes CF_PAGES_COMMIT_SHA; local builds ask git. Neither
// is fatal - a build from a tarball just says "unknown".
function buildCommit(): string {
  const fromEnv = process.env.CF_PAGES_COMMIT_SHA ?? process.env.GITHUB_SHA;
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(buildCommit()),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',

      // Cache all build assets + any fonts/images for full offline support
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff,woff2}'],
        // Network-first for the HTML shell so updates are picked up quickly.
        // navigateFallback must be null: its precache-bound NavigationRoute
        // would be registered FIRST and swallow every navigation cache-first,
        // making the NetworkFirst rule below dead code (stale-shell bug).
        navigateFallback: null,
        navigationPreload: true,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.destination === 'document',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'html-cache',
              networkTimeoutSeconds: 3,
            },
          },
        ],
      },

      manifest: {
        name: 'KinRook',
        short_name: 'KinRook',
        description: 'Family calendar & chore kiosk',
        // Brand ink (src/lib/brand.ts). Keep in step with STONE_FOG.bgPage
        // (src/lib/theme.ts) and the splash background in
        // scripts/gen-icons.py, or the Android splash shows a seam. Static and build-time: the OS
        // reads this manifest before any page loads, so it can't follow the
        // family's chosen theme the way index.html's inline script and
        // Electron's BrowserWindow background do.
        theme_color: '#21252f',
        background_color: '#21252f',
        display: 'fullscreen',
        orientation: 'landscape',
        start_url: '/',
        icons: [
          // PNG icons first — broadest support (iOS uses the apple-touch-icon
          // <link> in index.html; Android/Chrome use these manifest entries).
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          // Full-bleed: launchers that cut their own shape (circle, squircle)
          // crop this one, never the rounded tile above, whose corners would
          // otherwise show as dark wedges. The mark sits in the 80% safe zone.
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'apple-touch-icon.png',
            sizes: '180x180',
            type: 'image/png',
            purpose: 'any',
          },
          // SVG fallbacks for any consumer that prefers vector.
          {
            src: 'icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: 'favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
    }),
  ],

  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    globals: true,
  },
});
