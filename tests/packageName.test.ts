/**
 * The package is named "kinrook" (it was "famcal"), and the rename must not
 * move a Windows family's data.
 *
 * Electron stores IndexedDB, localStorage, auto-backups and the boot theme
 * file under userData, which defaults to %APPDATA%\<package.json name>, and
 * electron-builder ships package.json's `name` unchanged (its `productName`
 * lives under `build`, which the packaged copy drops). Without the check in
 * electron/main.cjs, an existing install would open an empty
 * %APPDATA%\kinrook and show onboarding.
 */
import { describe, it, expect } from 'vitest';

const raw = import.meta.glob(['../package.json', '../package-lock.json', '../electron/main.cjs'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

describe('package rename', () => {
  it('package.json and the lockfile both say kinrook', () => {
    const pkg = JSON.parse(raw['../package.json']);
    const lock = JSON.parse(raw['../package-lock.json']);
    expect(pkg.name).toBe('kinrook');
    expect(lock.name).toBe('kinrook');
    expect(lock.packages[''].name).toBe('kinrook');
  });

  it('Electron keeps using an existing famcal userData folder, chosen before anything reads it', () => {
    const main = raw['../electron/main.cjs'];
    expect(main).toContain("const LEGACY_USER_DATA_DIR = path.join(app.getPath('appData'), 'famcal');");
    const pin = main.indexOf("if (fs.existsSync(LEGACY_USER_DATA_DIR)) app.setPath('userData', LEGACY_USER_DATA_DIR);");
    expect(pin).toBeGreaterThan(-1);

    expect(main.indexOf("app.getPath('userData')")).toBeGreaterThan(pin);
    // Before the app is ready: Chromium fixes its storage path at startup.
    expect(main.indexOf('whenReady')).toBeGreaterThan(pin);
  });
});
