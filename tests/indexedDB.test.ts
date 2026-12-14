/**
 * Tests for the IndexedDB idb wrapper (dbGet, dbPut, dbGetAll, dbDelete).
 * Uses fake-indexeddb (configured in tests/setup.ts) so no real browser needed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { dbGet, dbPut, dbGetAll, dbDelete, dbClear } from '../src/db/indexedDB';
import type { FamilyMember } from '../src/types';

const alice: FamilyMember = {
  id: 'test-alice',
  name: 'Alice',
  color: '#f97316',
  icon: '🦊',
  role: 'child',
  createdAt: '2025-01-01T00:00:00Z',
};

const bob: FamilyMember = {
  id: 'test-bob',
  name: 'Bob',
  color: '#3b82f6',
  icon: '🐢',
  role: 'parent',
  createdAt: '2025-01-01T00:00:00Z',
};

describe('IndexedDB wrapper', () => {
  beforeEach(async () => {
    await dbClear('familyMembers');
  });

  it('dbGet returns undefined for a missing key', async () => {
    const result = await dbGet('familyMembers', 'no-such-id');
    expect(result).toBeUndefined();
  });

  it('dbPut stores and dbGet retrieves a record', async () => {
    await dbPut('familyMembers', alice);
    const result = await dbGet('familyMembers', alice.id);
    expect(result).toEqual(alice);
  });

  it('dbGetAll returns all stored records', async () => {
    await dbPut('familyMembers', alice);
    await dbPut('familyMembers', bob);
    const all = await dbGetAll('familyMembers');
    expect(all).toHaveLength(2);
    expect(all.map((m) => m.id).sort()).toEqual([alice.id, bob.id].sort());
  });

  it('dbPut with the same id overwrites the existing record', async () => {
    await dbPut('familyMembers', alice);
    const updated: FamilyMember = { ...alice, name: 'Alicia' };
    await dbPut('familyMembers', updated);
    const result = await dbGet('familyMembers', alice.id);
    expect(result!.name).toBe('Alicia');
  });

  it('dbDelete removes a record', async () => {
    await dbPut('familyMembers', alice);
    await dbDelete('familyMembers', alice.id);
    const result = await dbGet('familyMembers', alice.id);
    expect(result).toBeUndefined();
  });

  it('dbGetAll returns empty array when store is empty', async () => {
    const all = await dbGetAll('familyMembers');
    expect(all).toEqual([]);
  });
});
