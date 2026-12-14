/**
 * Session timing.
 *
 * The whole feature rests on one claim: elapsed game time is reconstructed
 * from persisted wall-clock stamps, never from a JavaScript timer. So a
 * refresh, a closed lid, a kitchen power cut and a child who found the clock
 * settings must all produce the right number. These tests drive every one of
 * those by passing `now` in, with no fake timers anywhere.
 */
import { describe, it, expect } from 'vitest';
import {
  advance, reconcile, pause, resume, complete, isSpent,
  remainingSec, remainingMin, consumedMin, capSec, formatRemaining,
  PAUSE_ABANDON_MS,
} from '../src/lib/gameTime/session';
import type { GameSession } from '../src/lib/gameTime/types';

const T0 = Date.parse('2026-09-13T18:00:00.000Z');
const MIN = 60_000;

function session(over: Partial<GameSession> = {}): GameSession {
  return {
    id: 'gs-1',
    memberId: 'child-1',
    startedAt: new Date(T0).toISOString(),
    day: '2026-09-13',
    allottedMin: 30,
    consumedSec: 0,
    tickedAt: new Date(T0).toISOString(),
    status: 'active',
    providerId: 'manual',
    ...over,
  };
}

describe('advance', () => {
  it('accumulates real elapsed time while active', () => {
    const s = advance(session(), T0 + 10 * MIN);
    expect(s.consumedSec).toBe(600);
    expect(remainingMin(s)).toBe(20);
  });

  it('is the same whether it ticks once or many times - no drift, no double count', () => {
    const once = advance(session(), T0 + 12 * MIN);

    let many = session();
    for (let i = 1; i <= 12; i++) many = advance(many, T0 + i * MIN);

    expect(many.consumedSec).toBe(once.consumedSec);
  });

  it('RELOAD: a session reconstructed from storage resumes at the right number', () => {
    // Simulates the page being closed at T0 and reopened 7 minutes later:
    // nothing ticked in between, the stored row is untouched.
    const stored = session();
    const reopened = advance(stored, T0 + 7 * MIN);
    expect(consumedMin(reopened)).toBe(7);
    expect(remainingMin(reopened)).toBe(23);
  });

  it('a clock rolled BACKWARDS accumulates nothing and refunds nothing', () => {
    const played = advance(session(), T0 + 10 * MIN);
    const tampered = advance(played, T0 - 60 * MIN);
    expect(tampered.consumedSec).toBe(played.consumedSec);
  });

  it('keeps the high-water mark, so restoring the clock does not bill the gap', () => {
    const played = advance(session(), T0 + 10 * MIN);       // ticked at T0+10
    const tampered = advance(played, T0 - 60 * MIN);         // ignored
    // Clock put back to just after the real high-water mark.
    const restored = advance(tampered, T0 + 11 * MIN);
    expect(consumedMin(restored)).toBe(11);                  // not 71
  });

  it('never bills more than the allotment, however long the app was away', () => {
    // The kitchen power cut: gone for three days mid-session.
    const s = advance(session({ allottedMin: 30 }), T0 + 3 * 24 * 60 * MIN);
    expect(s.consumedSec).toBe(capSec(s));
    expect(s.consumedSec).toBe(1800);
    expect(remainingSec(s)).toBe(0);
  });

  it('accumulates nothing at all while paused', () => {
    const paused = pause(advance(session(), T0 + 5 * MIN), T0 + 5 * MIN);
    const later = advance(paused, T0 + 5 * 60 * MIN);
    expect(consumedMin(later)).toBe(5);
  });

  it('accumulates nothing once completed', () => {
    const done = complete(advance(session(), T0 + 5 * MIN), T0 + 5 * MIN, 'ended-early');
    const later = advance(done, T0 + 90 * MIN);
    expect(consumedMin(later)).toBe(5);
  });
});

describe('pause and resume', () => {
  it('banks time BEFORE pausing, so the minutes played are kept', () => {
    const p = pause(session(), T0 + 8 * MIN);
    expect(consumedMin(p)).toBe(8);
    expect(p.status).toBe('paused');
    expect(p.pausedAt).toBe(new Date(T0 + 8 * MIN).toISOString());
  });

  it('THE BUG: pausing overnight must not bill the night', () => {
    const p = pause(session(), T0 + 8 * MIN);
    // Tablet switched off all night, app reopened in the morning.
    const morning = T0 + 14 * 60 * MIN;
    const r = resume(reconcile(p, morning), morning);
    expect(consumedMin(r)).toBe(8);
    expect(remainingMin(r)).toBe(22);

    // And play resumes from there, not from the pause point.
    expect(consumedMin(advance(r, morning + 2 * MIN))).toBe(10);
  });

  it('resetting tickedAt on resume survives a resume with no reconcile first', () => {
    const p = pause(session(), T0 + 8 * MIN);
    const r = resume(p, T0 + 14 * 60 * MIN);
    expect(consumedMin(advance(r, T0 + 14 * 60 * MIN + MIN))).toBe(9);
  });

  it('a pause left for over a day is abandoned rather than reserving forever', () => {
    const p = pause(session(), T0 + 8 * MIN);
    const stillPaused = reconcile(p, T0 + 8 * MIN + PAUSE_ABANDON_MS - MIN);
    expect(stillPaused.status).toBe('paused');

    const abandoned = reconcile(p, T0 + 8 * MIN + PAUSE_ABANDON_MS + MIN);
    expect(abandoned.status).toBe('completed');
    expect(abandoned.endedReason).toBe('abandoned');
    expect(consumedMin(abandoned)).toBe(8);   // billed only what was played
  });

  it('pause and resume are no-ops from the wrong state', () => {
    const done = complete(session(), T0, 'finished');
    expect(pause(done, T0 + MIN)).toBe(done);
    expect(resume(session(), T0 + MIN).status).toBe('active');
  });
});

describe('reconcile', () => {
  it('completes a session that ran out while nobody was watching', () => {
    const s = reconcile(session({ allottedMin: 15 }), T0 + 20 * MIN);
    expect(s.status).toBe('completed');
    expect(s.endedReason).toBe('finished');
    expect(consumedMin(s)).toBe(15);
  });

  it('leaves a session that is still running alone', () => {
    const s = reconcile(session({ allottedMin: 30 }), T0 + 20 * MIN);
    expect(s.status).toBe('active');
    expect(remainingMin(s)).toBe(10);
  });

  it('is idempotent once completed - a second pass cannot bill again', () => {
    const first = reconcile(session({ allottedMin: 15 }), T0 + 20 * MIN);
    const second = reconcile(first, T0 + 90 * MIN);
    expect(second.consumedSec).toBe(first.consumedSec);
    expect(second.endedAt).toBe(first.endedAt);
  });
});

describe('ending early', () => {
  it('bills only what was played, leaving the rest to spend again', () => {
    const played = advance(session({ allottedMin: 30 }), T0 + 10 * MIN);
    const ended = complete(played, T0 + 10 * MIN, 'ended-early', 'parent-1');
    expect(consumedMin(ended)).toBe(10);
    expect(ended.endedBy).toBe('parent-1');
    expect(ended.status).toBe('completed');
  });
});

describe('billing whole minutes', () => {
  it('THE BUG: ten minutes of play bills ten minutes, not eleven', () => {
    // consumedSec is accumulated as a float from wall-clock deltas, so it is
    // essentially never a round number. Rounding UP charged a whole extra
    // minute for a fraction of a second, and made the figure depend on how
    // many times the clock happened to tick.
    expect(consumedMin(session({ consumedSec: 600 }))).toBe(10);
    expect(consumedMin(session({ consumedSec: 600.001 }))).toBe(10);
    expect(consumedMin(session({ consumedSec: 600.9 }))).toBe(10);
  });

  it('is stable however finely the session was ticked', () => {
    const coarse = advance(session(), T0 + 10 * MIN);
    let fine = session();
    for (let i = 1; i <= 600; i++) fine = advance(fine, T0 + i * 1000);
    expect(consumedMin(fine)).toBe(consumedMin(coarse));
  });

  it('bills nothing for a session ended within the half-minute', () => {
    expect(consumedMin(session({ consumedSec: 20 }))).toBe(0);
    expect(consumedMin(session({ consumedSec: 40 }))).toBe(1);
  });

  it('a fully spent session bills exactly its allotment', () => {
    const spent = advance(session({ allottedMin: 30 }), T0 + 99 * 60 * MIN);
    expect(consumedMin(spent)).toBe(30);
  });
});

describe('display helpers', () => {
  it('formats the countdown as mm:ss', () => {
    expect(formatRemaining(session({ allottedMin: 30, consumedSec: 342 }))).toBe('24:18');
    expect(formatRemaining(session({ allottedMin: 1, consumedSec: 55 }))).toBe('0:05');
    expect(formatRemaining(session({ allottedMin: 1, consumedSec: 999 }))).toBe('0:00');
  });

  it('reports spentness at exactly the cap', () => {
    expect(isSpent(session({ allottedMin: 10, consumedSec: 599 }))).toBe(false);
    expect(isSpent(session({ allottedMin: 10, consumedSec: 600 }))).toBe(true);
  });
});
