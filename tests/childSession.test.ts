/**
 * Tests for child session persistence via localStorage.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { getChildSession, setChildSession, clearChildSession } from '../src/store/familyStore';

describe('child session (localStorage)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns null when no session is set', () => {
    expect(getChildSession()).toBeNull();
  });

  it('persists a session with the correct memberId', () => {
    setChildSession('member-kid-1');
    const session = getChildSession();
    expect(session).not.toBeNull();
    expect(session!.memberId).toBe('member-kid-1');
  });

  it('session includes a valid ISO startedAt timestamp', () => {
    setChildSession('member-kid-2');
    const session = getChildSession();
    expect(session!.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(new Date(session!.startedAt).getTime()).not.toBeNaN();
  });

  it('overwrites a previous session', () => {
    setChildSession('member-kid-1');
    setChildSession('member-kid-3');
    expect(getChildSession()!.memberId).toBe('member-kid-3');
  });

  it('clearChildSession removes the session', () => {
    setChildSession('member-kid-1');
    clearChildSession();
    expect(getChildSession()).toBeNull();
  });
});
