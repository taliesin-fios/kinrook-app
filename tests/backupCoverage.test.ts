/**
 * Every appConfig setting is either in the backup or deliberately left out
 * (deep audit H23). The allowance payout log was missed for months, so a
 * restored family was told it owed every past allowance again. This reads
 * the source for appConfig key constants, so a new setting fails here until
 * someone decides which list it belongs on.
 */
import { describe, it, expect } from 'vitest';
import { BACKUP_CONFIG_KEYS } from '../src/lib/backup';

/** appConfig keys that stay with the device, and why. */
const DEVICE_ONLY: Record<string, string> = {
  parentPinHash: 'security: never exported, the restoring family sets its own PIN',
  // proUnlocked: retired with the Pro tier. Old databases may still hold the
  // row; nothing reads it, and it was never part of a backup.
  welcomeSeen: 'whether this screen has shown its welcome',
  lastAutoBackupAt: 'when this device last wrote its own backup',
  lastManualBackupAt: 'when a parent last exported a backup from this device',
  uiZoom: 'fits one screen (kiosk vs phone)',
  lastGeneratedOn: 'the last day THIS screen ran - what counts as missed is per device',
  pinFailures: "this device's lockout after wrong PIN guesses",
  pinRecoveryHash: 'part of the PIN lock, like the PIN hash itself',
};

const sources = import.meta.glob('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function appConfigKeys(): Set<string> {
  const keys = new Set<string>();
  const decl = /const\s+[A-Z_]*KEY\s*(?::\s*string)?\s*=\s*'([^']+)'/g;
  for (const text of Object.values(sources)) {
    for (const m of text.matchAll(decl)) {
      // `kinrook:`-prefixed keys live in localStorage/sessionStorage, not appConfig.
      if (!m[1].startsWith('kinrook:')) keys.add(m[1]);
    }
  }
  return keys;
}

describe('backup coverage of appConfig', () => {
  it('finds the keys it is meant to police', () => {
    const keys = appConfigKeys();
    expect(keys.has('allowancePayouts')).toBe(true);
    expect(keys.has('parentPinHash')).toBe(true);
    expect(keys.size).toBeGreaterThan(15);
  });

  it('every appConfig key is backed up or listed as device-only', () => {
    const backedUp = new Set(BACKUP_CONFIG_KEYS.map((k) => k.configKey as string));
    const unaccounted = [...appConfigKeys()].filter((k) => !backedUp.has(k) && !(k in DEVICE_ONLY));
    expect(unaccounted).toEqual([]);
  });

  it('nothing is both backed up and device-only', () => {
    const both = BACKUP_CONFIG_KEYS.map((k) => k.configKey as string).filter((k) => k in DEVICE_ONLY);
    expect(both).toEqual([]);
  });
});
