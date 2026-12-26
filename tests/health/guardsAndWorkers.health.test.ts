/**
 * Code health audit (Oct 2026), Part C4/C5/C3: URL guard gaps, the Google
 * auth broker's error mapping, and themes on restore (C9, now moot: every
 * theme is free).
 *
 * `it.fails` = confirmed defect, asserting the correct behaviour (see
 * tests/audit/harness.ts). C-numbers match CODE_HEALTH_AUDIT.md.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import { assertPublicHttpUrl } from '../../src/lib/urlGuardRules';
import { __resetDbSingleton, configGet, configSet } from '../../src/db/indexedDB';
import { restoreBackupConfig } from '../../src/lib/backup';
import { loadAndApplyTheme, THEME_CONFIG_KEY } from '../../src/lib/theme';
import worker, { seal, type Env } from '../../workers/google-auth/src/index';

// Untyped CommonJS: the real module electron/main.cjs requires, as in tests/urlGuardParity.test.ts.
// @ts-expect-error no type declarations for a plain .cjs Electron module
import * as urlGuardMirror from '../../electron/urlGuard.cjs';

const cjsGuard = urlGuardMirror as { assertPublicHttpUrl: (u: string) => URL };

/**
 * Hosts that reach this machine or a non-public network but get past the
 * guard today. The same rules run in the renderer, the Electron main process
 * (desktop feed fetch) and the iCal relay Worker, so each gap is in all three.
 */
const BYPASSES: [string, string][] = [
  ['http://[::ffff:127.0.0.1]/feed.ics', 'IPv4-mapped IPv6 loopback'],
  ['http://[::ffff:192.168.1.10]/feed.ics', 'IPv4-mapped IPv6 private LAN'],
  ['http://[::]/feed.ics', 'IPv6 unspecified address'],
  ['http://localhost./feed.ics', 'localhost with a trailing dot'],
  ['http://printer.localhost/feed.ics', '*.localhost (RFC 6761, resolves to loopback)'],
  ['http://100.64.0.1/feed.ics', 'carrier-grade NAT 100.64/10 (also Tailscale)'],
  ['http://0.1.2.3/feed.ics', '0.0.0.0/8 "this network"'],
];

describe('C7: URL guard (renderer copy, src/lib/urlGuardRules.ts)', () => {
  for (const [url, why] of BYPASSES) {
    it(`rejects ${why}: ${url} (C7)`, () => {
      expect(() => assertPublicHttpUrl(url)).toThrow();
    });
  }

  it('control: the classic private forms are already rejected', () => {
    for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://10.0.0.1/', 'http://192.168.0.1/',
      'http://169.254.169.254/', 'http://localhost/', 'http://2130706433/', 'http://0x7f000001/']) {
      expect(() => assertPublicHttpUrl(url), url).toThrow();
    }
  });
});

describe('C7: the Electron main-process copy has the same gaps', () => {
  it('rejects every bypass in electron/urlGuard.cjs too (C7)', () => {
    const leaked = BYPASSES.filter(([url]) => { try { cjsGuard.assertPublicHttpUrl(url); return true; } catch { return false; } });
    expect(leaked.map(([, why]) => why)).toEqual([]);
  });
});

describe('C8: google-auth broker treats a Google outage as a revoked grant', () => {
  const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
  const env: Env = {
    ALLOWED_ORIGINS: 'https://kinrook.example',
    GOOGLE_WEB_CLIENT_ID: 'web-id.apps.googleusercontent.com',
    GOOGLE_WEB_CLIENT_SECRET: 'GOCSPX-web-secret',
    TOKEN_SEAL_KEY: KEY,
  } as Env;
  const refresh = (blob: string) => new Request('https://auth.example.com/google/refresh', {
    method: 'POST', headers: { 'content-type': 'application/json', Origin: 'https://kinrook.example' },
    body: JSON.stringify({ sealedRefresh: blob }),
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  for (const status of [500, 503, 429]) {
    it(`a ${status} from Google is "try again later", not "reconnect" (C8)`, async () => {
      const blob = await seal(env, { kind: 'web', refreshToken: 'rt' });
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'backendError' }), { status })));
      const resp = await worker.fetch(refresh(blob), env);
      const body = await resp.json() as { reconnect?: boolean };
      // Once `reconnect` reaches the app, the source is parked as
      // needsReconnect and syncAll skips it until a parent signs in again.
      expect(body.reconnect).not.toBe(true);
    });
  }

  it('control: invalid_grant (revoked) still asks for a reconnect', async () => {
    const blob = await seal(env, { kind: 'web', refreshToken: 'rt' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })));
    const body = await (await worker.fetch(refresh(blob), env)).json() as { reconnect?: boolean };
    expect(body.reconnect).toBe(true);
  });
});

describe('C9 retired: every theme is free, whatever the device stored about Pro', () => {
  beforeEach(async () => { __resetDbSingleton(); await deleteDB('kinrook'); });

  it('a restored backup brings its theme back, including the formerly premium ones', async () => {
    await restoreBackupConfig({ themeId: 'woad-iron' });
    expect((await loadAndApplyTheme()).id).toBe('woad-iron');
    await restoreBackupConfig({ themeId: 'norse-fjord' });
    expect((await loadAndApplyTheme()).id).toBe('norse-fjord');
  });

  it.each([['true'], ['false'], ['garbage']])(
    'a leftover proUnlocked=%s row from the paid era changes nothing',
    async (legacy) => {
      await configSet('proUnlocked', legacy);
      await restoreBackupConfig({ themeId: 'woad-iron' });
      expect((await loadAndApplyTheme()).id).toBe('woad-iron');
      expect(await configGet(THEME_CONFIG_KEY)).toBe('woad-iron');
      // Left in place, unread: old databases load as they are.
      expect(await configGet('proUnlocked')).toBe(legacy);
    },
  );
});
