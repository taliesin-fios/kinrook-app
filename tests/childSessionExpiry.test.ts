/**
 * Wall-clock expiry of a child session.
 *
 * The in-memory idle timer covers a tablet that is on and awake. It cannot
 * cover the tablet being switched off, the tab being closed, or the page being
 * reloaded - and "left on the kitchen counter overnight, boots straight back
 * into Ella's screen" was the case that mattered most.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  setChildSession, getChildSession, clearChildSession,
  touchChildSession, isChildSessionExpired, __resetTouchThrottle,
} from '../src/store/familyStore';
import type { ChildSession } from '../src/types';

const MIN = 60_000;
const T0 = Date.parse('2026-09-11T10:00:00.000Z');

describe('touchChildSession', () => {
  beforeEach(() => {
    clearChildSession();
    __resetTouchThrottle();
  });

  it('updates lastActiveAt without disturbing who is signed in or when they started', () => {
    setChildSession('member-kid-1');
    const before = getChildSession()!;

    __resetTouchThrottle();
    touchChildSession(Date.parse(before.startedAt) + 5 * MIN);

    const after = getChildSession()!;
    expect(after.memberId).toBe(before.memberId);
    expect(after.startedAt).toBe(before.startedAt);
    expect(after.lastActiveAt).not.toBe(before.lastActiveAt);
  });

  it('throttles writes - the activity handler fires on every tap, keypress and wheel event', () => {
    setChildSession('member-kid-1');
    __resetTouchThrottle();

    touchChildSession(T0);
    const first = getChildSession()!.lastActiveAt;

    // Well inside the throttle window: must not write again.
    touchChildSession(T0 + 1_000);
    expect(getChildSession()!.lastActiveAt).toBe(first);

    // Past the window: writes.
    touchChildSession(T0 + 31_000);
    expect(getChildSession()!.lastActiveAt).not.toBe(first);
  });

  it('is a no-op when nobody is signed in', () => {
    __resetTouchThrottle();
    touchChildSession(T0);
    expect(getChildSession()).toBeNull();
  });
});

describe('isChildSessionExpired', () => {
  const session = (over: Partial<ChildSession> = {}): ChildSession => ({
    memberId: 'member-kid-1',
    startedAt: new Date(T0).toISOString(),
    lastActiveAt: new Date(T0).toISOString(),
    ...over,
  });

  it('is not expired inside the window, and is expired at or past it', () => {
    expect(isChildSessionExpired(session(), 5, T0 + 5 * MIN - 1)).toBe(false);
    expect(isChildSessionExpired(session(), 5, T0 + 5 * MIN)).toBe(true);
    expect(isChildSessionExpired(session(), 5, T0 + 12 * 60 * MIN)).toBe(true);
  });

  it('measures from last activity, not from when the session started - an inactivity timeout must not evict a child who has simply been using it a while', () => {
    const s = session({
      startedAt:    new Date(T0).toISOString(),
      lastActiveAt: new Date(T0 + 55 * MIN).toISOString(),
    });
    // An hour into the session, but active one minute ago.
    expect(isChildSessionExpired(s, 5, T0 + 56 * MIN)).toBe(false);
  });

  it('THE BUG: a session written before lastActiveAt existed falls back to startedAt rather than being treated as never-expiring. Skipping those would exempt every already-installed device from the feature permanently, which is exactly the tablet most likely to be left on a counter.', () => {
    const legacy = session({ lastActiveAt: undefined });
    expect(isChildSessionExpired(legacy, 5, T0 + 6 * MIN)).toBe(true);
    expect(isChildSessionExpired(legacy, 5, T0 + 1 * MIN)).toBe(false);
  });

  it('never expires when the timeout is set to Never', () => {
    expect(isChildSessionExpired(session(), 0, T0 + 365 * 24 * 60 * MIN)).toBe(false);
  });

  it('no session is not an expired session', () => {
    expect(isChildSessionExpired(null, 5, T0)).toBe(false);
  });

  it('treats an unparseable timestamp as expired - corrupt data should cost one tap, not leave a child signed in indefinitely', () => {
    expect(isChildSessionExpired(session({ lastActiveAt: 'not-a-date' }), 5, T0)).toBe(true);
  });
});
