/**
 * The game-time wallet.
 *
 * Minutes are a second balance that must never touch the point balance. The
 * rule these tests pin down: buying game time costs points ONCE, and playing
 * those minutes costs minutes only - never points again.
 *
 * The reservation shape is copied from getLedger deliberately. A live session
 * holds its WHOLE allotment, not the part it has yet to play, because the
 * minutes already played are not billed until the session ends - so a
 * shrinking reservation would show them as spendable twice.
 */
import { describe, it, expect } from 'vitest';
import { walletFor, liveSessionFor, sessionAllowance } from '../src/lib/gameTime/wallet';
import type { GameTimeEntry, GameSession } from '../src/lib/gameTime/types';

const KID = 'child-1';
const OTHER = 'child-2';

function entry(over: Partial<GameTimeEntry> = {}): GameTimeEntry {
  return {
    id: 'gt-1', memberId: KID, minutes: 30, kind: 'purchase',
    at: '2026-09-13T18:00:00.000Z', day: '2026-09-13',
    ...over,
  };
}

function session(over: Partial<GameSession> = {}): GameSession {
  return {
    id: 'gs-1', memberId: KID,
    startedAt: '2026-09-13T18:00:00.000Z', day: '2026-09-13',
    allottedMin: 30, consumedSec: 0,
    tickedAt: '2026-09-13T18:00:00.000Z',
    status: 'active', providerId: 'manual',
    ...over,
  };
}

describe('walletFor', () => {
  it('starts empty', () => {
    const w = walletFor(KID, [], []);
    expect(w).toMatchObject({ credited: 0, consumed: 0, reserved: 0, available: 0 });
  });

  it('credits minutes bought with points', () => {
    const w = walletFor(KID, [entry({ minutes: 30 })], []);
    expect(w.credited).toBe(30);
    expect(w.available).toBe(30);
  });

  it('adds up purchases and parent bonuses together', () => {
    const w = walletFor(KID, [
      entry({ id: 'a', minutes: 30, kind: 'purchase' }),
      entry({ id: 'b', minutes: 15, kind: 'adjustment', reason: 'Helped with the shopping' }),
    ], []);
    expect(w.available).toBe(45);
  });

  it('subtracts minutes played and parent corrections', () => {
    const w = walletFor(KID, [
      entry({ id: 'a', minutes: 60 }),
      entry({ id: 'b', minutes: -20, kind: 'consumption', sessionId: 'gs-1' }),
      entry({ id: 'c', minutes: -10, kind: 'adjustment', reason: 'Counted twice by mistake' }),
    ], []);
    expect(w.credited).toBe(60);
    expect(w.consumed).toBe(30);
    expect(w.available).toBe(30);
  });

  it('never reports a negative balance, however deep a correction goes', () => {
    const w = walletFor(KID, [
      entry({ id: 'a', minutes: 10 }),
      entry({ id: 'b', minutes: -45, kind: 'adjustment', reason: 'Correction' }),
    ], []);
    expect(w.available).toBe(0);
  });

  it('a live session reserves its WHOLE allotment, so nothing is spendable twice', () => {
    const w = walletFor(KID, [entry({ minutes: 30 })], [session({ allottedMin: 30 })]);
    expect(w.reserved).toBe(30);
    expect(w.available).toBe(0);
    expect(w.reservedBySessionId).toBe('gs-1');
  });

  it('THE BUG: minutes already played mid-session are not also spendable', () => {
    // Ten minutes into a thirty-minute session. Those ten minutes are played
    // but not yet billed - a reservation that shrank to 20 would report them
    // as 10 spendable minutes the child does not have.
    const halfway = session({ allottedMin: 30, consumedSec: 600 });
    const w = walletFor(KID, [entry({ minutes: 30 })], [halfway]);
    expect(w.available).toBe(0);
  });

  it('ending early returns the unused minutes and only the unused minutes', () => {
    const ended = session({ status: 'completed', consumedSec: 600, endedReason: 'ended-early' });
    const w = walletFor(KID, [
      entry({ id: 'a', minutes: 30 }),
      entry({ id: 'b', minutes: -10, kind: 'consumption', sessionId: 'gs-1' }),
    ], [ended]);
    expect(w.reserved).toBe(0);
    expect(w.available).toBe(20);
  });

  it('a paused session still reserves - the child has not finished with it', () => {
    const w = walletFor(KID, [entry({ minutes: 30 })], [session({ status: 'paused', consumedSec: 300 })]);
    expect(w.reserved).toBe(30);
    expect(w.available).toBe(0);
  });

  it("one child's minutes and sessions never touch another's", () => {
    const entries = [entry({ id: 'a', minutes: 30, memberId: KID }),
                     entry({ id: 'b', minutes: 999, memberId: OTHER })];
    const sessions = [session({ id: 'gs-other', memberId: OTHER, allottedMin: 999 })];
    const w = walletFor(KID, entries, sessions);
    expect(w.credited).toBe(30);
    expect(w.reserved).toBe(0);
    expect(w.available).toBe(30);
  });
});

describe('liveSessionFor', () => {
  it('ignores completed sessions', () => {
    expect(liveSessionFor(KID, [session({ status: 'completed' })])).toBeUndefined();
  });

  it('finds active and paused sessions', () => {
    expect(liveSessionFor(KID, [session({ status: 'active' })])?.id).toBe('gs-1');
    expect(liveSessionFor(KID, [session({ status: 'paused' })])?.id).toBe('gs-1');
  });

  it('picks the OLDEST if data ever carries two, so the wallet stays deterministic', () => {
    const sessions = [
      session({ id: 'newer', startedAt: '2026-09-13T19:00:00.000Z' }),
      session({ id: 'older', startedAt: '2026-09-13T18:00:00.000Z' }),
    ];
    expect(liveSessionFor(KID, sessions)?.id).toBe('older');
  });
});

describe('sessionAllowance', () => {
  it('is the whole balance today - the single seam for every future limit', () => {
    expect(sessionAllowance(walletFor(KID, [entry({ minutes: 45 })], []))).toBe(45);
  });
});
