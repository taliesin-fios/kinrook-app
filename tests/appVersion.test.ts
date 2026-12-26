import { APP_VERSION, APP_COMMIT, versionLabel } from '../src/lib/appVersion';
import pkgRaw from '../package.json?raw';
import lockRaw from '../package-lock.json?raw';
import gradle from '../android/app/build.gradle?raw';

const pkg = JSON.parse(pkgRaw) as { version: string };
const lock = JSON.parse(lockRaw) as {
  version: string;
  packages: Record<string, { version?: string }>;
};

describe('one version for every platform', () => {
  it('the app reports package.json "version"', () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(versionLabel()).toContain(`KinRook ${pkg.version}`);
    expect(APP_COMMIT.length).toBeGreaterThan(0);
  });

  it('is a plain major.minor.patch with minor and patch under 100 (Android versionCode)', () => {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(pkg.version);
    expect(m).not.toBeNull();
    expect(Number(m![2])).toBeLessThan(100);
    expect(Number(m![3])).toBeLessThan(100);
  });

  it('package-lock.json agrees with package.json', () => {
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages[''].version).toBe(pkg.version);
  });

  it('Android reads its version from package.json instead of hard-coding one', () => {
    expect(gradle).toMatch(/JsonSlurper\(\)\.parse\(file\('\.\.\/\.\.\/package\.json'\)\)/);
    expect(gradle).toMatch(/versionName appVersionName/);
    expect(gradle).toMatch(/versionCode appVersionCode/);
    expect(gradle).not.toMatch(/versionName\s+"/);
    expect(gradle).not.toMatch(/versionCode\s+\d/);
  });
});
