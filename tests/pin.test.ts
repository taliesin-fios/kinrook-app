/**
 * Tests for PIN hashing and verification logic.
 * Uses Web Crypto (available in jsdom via Node's webcrypto).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { hashPin, verifyPin, savePin, hasPinSet, clearPin } from '../src/store/familyStore';

// ── Mock the idb configGet/configSet to use an in-memory map ─────────────────

const store = new Map<string, string>();

vi.mock('../src/db/indexedDB', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db/indexedDB')>();
  return {
    ...actual,
    configGet: vi.fn(async (key: string) => store.get(key)),
    configSet: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    configDelete: vi.fn(async (key: string) => { store.delete(key); }),
  };
});

describe('hashPin', () => {
  it('returns a 64-char hex SHA-256 string', async () => {
    const hash = await hashPin('1234');
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]+$/);
  });

  it('is deterministic - same PIN always produces same hash', async () => {
    const h1 = await hashPin('5678');
    const h2 = await hashPin('5678');
    expect(h1).toBe(h2);
  });

  it('produces different hashes for different PINs', async () => {
    const h1 = await hashPin('1111');
    const h2 = await hashPin('2222');
    expect(h1).not.toBe(h2);
  });
});

describe('savePin / verifyPin / hasPinSet / clearPin', () => {
  beforeEach(() => {
    store.clear();
  });

  it('hasPinSet returns false when no PIN is stored', async () => {
    expect(await hasPinSet()).toBe(false);
  });

  it('hasPinSet returns true after saving a PIN', async () => {
    await savePin('9876');
    expect(await hasPinSet()).toBe(true);
  });

  it('verifyPin returns true for the correct PIN', async () => {
    await savePin('4321');
    expect(await verifyPin('4321')).toBe(true);
  });

  it('verifyPin returns false for an incorrect PIN', async () => {
    await savePin('4321');
    expect(await verifyPin('1234')).toBe(false);
  });

  it('verifyPin returns false when no PIN is set', async () => {
    expect(await verifyPin('0000')).toBe(false);
  });

  it('clearPin removes the stored PIN', async () => {
    await savePin('1234');
    await clearPin();
    expect(await hasPinSet()).toBe(false);
    expect(await verifyPin('1234')).toBe(false);
  });
});
