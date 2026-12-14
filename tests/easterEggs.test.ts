/**
 * Tests for the hidden-surprise (easter egg) system.
 *
 * The rules that matter, and why they are pinned:
 *
 * - Breadcrumb triggers must fire on their exact condition and NOT on the
 *   near-miss beside it. A breadcrumb that fires loosely stops being a secret
 *   worth hunting; one that fires too strictly is indistinguishable from being
 *   broken, and a kid has no way to tell which.
 * - The random roll must be deterministic under an injected rng, and capped at
 *   one per child per day, so a lucky run cannot turn the chore list into
 *   fireworks.
 * - Turning the feature off must silence it completely.
 * - Eggs must never touch points. There is deliberately no ledger assertion
 *   here because there is deliberately no ledger code path to assert on.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  choreEggsTriggered, rollRandomEgg, emojiFor, eggById,
  BREADCRUMB_EGGS, RANDOM_EGGS, RANDOM_EGG_CHANCE,
} from '../src/lib/easterEggs';
import { useEggStore, __resetEggCooldowns } from '../src/store/eggStore';
import { parseFoundMap } from '../src/lib/eggPrefs';
import type { ChoreInstance } from '../src/types';

const CHILD = 'child-1';

function inst(id: string, status: ChoreInstance['status'], completedAt?: string): ChoreInstance {
  return { id, choreId: `c-${id}`, assigneeId: CHILD, dueDate: '2026-01-01', status, completedAt };
}

/** A Date at a given local hour on a fixed day. */
function at(hour: number): Date {
  return new Date(2026, 0, 1, hour, 30, 0);
}

describe('choreEggsTriggered - triple-crown', () => {
  const base = {
    completed: inst('a', 'done'),
    todayInstances: [inst('a', 'done'), inst('b', 'pending')],
    now: at(12),
  };

  it('fires on three completions inside a minute', () => {
    const t = 1_700_000_000_000;
    const hits = choreEggsTriggered({ ...base, recentCompletionsMs: [t, t + 20_000, t + 50_000] });
    expect(hits).toContain('triple-crown');
  });

  it('does not fire when the third completion is just outside the window', () => {
    const t = 1_700_000_000_000;
    const hits = choreEggsTriggered({ ...base, recentCompletionsMs: [t, t + 20_000, t + 61_000] });
    expect(hits).not.toContain('triple-crown');
  });

  it('does not fire on only two completions', () => {
    const t = 1_700_000_000_000;
    expect(choreEggsTriggered({ ...base, recentCompletionsMs: [t, t + 1000] }))
      .not.toContain('triple-crown');
  });

  it('uses only the last three, so a slow earlier run does not block a fast one', () => {
    const t = 1_700_000_000_000;
    const hits = choreEggsTriggered({
      ...base,
      recentCompletionsMs: [t, t + 300_000, t + 305_000, t + 310_000],
    });
    expect(hits).toContain('triple-crown');
  });
});

describe('choreEggsTriggered - time of day', () => {
  const ctx = (now: Date) => ({
    completed: inst('a', 'done'),
    todayInstances: [inst('a', 'done')],
    recentCompletionsMs: [Date.now()],
    now,
  });

  it('fires first-light before 07:00', () => {
    expect(choreEggsTriggered(ctx(at(6)))).toContain('first-light');
  });

  it('does not fire first-light at 07:00 exactly', () => {
    expect(choreEggsTriggered(ctx(at(7)))).not.toContain('first-light');
  });

  it('fires last-light after 20:00 once everything is done', () => {
    expect(choreEggsTriggered(ctx(at(21)))).toContain('last-light');
  });

  it('does not fire last-light while a chore is still outstanding', () => {
    const hits = choreEggsTriggered({
      completed: inst('a', 'done'),
      todayInstances: [inst('a', 'done'), inst('b', 'pending')],
      recentCompletionsMs: [Date.now()],
      now: at(21),
    });
    expect(hits).not.toContain('last-light');
  });

  it('ignores dismissed chores when deciding the day is finished', () => {
    const hits = choreEggsTriggered({
      completed: inst('a', 'done'),
      todayInstances: [inst('a', 'done'), inst('b', 'dismissed')],
      recentCompletionsMs: [Date.now()],
      now: at(21),
    });
    expect(hits).toContain('last-light');
  });
});

describe('choreEggsTriggered - clean-sweep', () => {
  const done = (id: string, iso: string) => inst(id, 'done', iso);

  it('fires when three or more chores are completed top to bottom', () => {
    const hits = choreEggsTriggered({
      completed: done('c', '2026-01-01T12:02:00.000Z'),
      todayInstances: [
        done('a', '2026-01-01T12:00:00.000Z'),
        done('b', '2026-01-01T12:01:00.000Z'),
        done('c', '2026-01-01T12:02:00.000Z'),
      ],
      recentCompletionsMs: [],
      now: at(12),
    });
    expect(hits).toContain('clean-sweep');
  });

  it('does not fire when they were completed out of listed order', () => {
    const hits = choreEggsTriggered({
      completed: done('b', '2026-01-01T12:00:00.000Z'),
      todayInstances: [
        done('a', '2026-01-01T12:01:00.000Z'),
        done('b', '2026-01-01T12:00:00.000Z'), // done before the one above it
        done('c', '2026-01-01T12:02:00.000Z'),
      ],
      recentCompletionsMs: [],
      now: at(12),
    });
    expect(hits).not.toContain('clean-sweep');
  });

  it('does not treat a two-chore day as a sweep', () => {
    const hits = choreEggsTriggered({
      completed: done('b', '2026-01-01T12:01:00.000Z'),
      todayInstances: [
        done('a', '2026-01-01T12:00:00.000Z'),
        done('b', '2026-01-01T12:01:00.000Z'),
      ],
      recentCompletionsMs: [],
      now: at(12),
    });
    expect(hits).not.toContain('clean-sweep');
  });
});

describe('choreEggsTriggered - safety', () => {
  it('fires nothing when the instance is not actually done', () => {
    const hits = choreEggsTriggered({
      completed: inst('a', 'pending'),
      todayInstances: [inst('a', 'pending')],
      recentCompletionsMs: [1, 2, 3],
      now: at(6),
    });
    expect(hits).toEqual([]);
  });

  it('fires nothing on an empty day', () => {
    const hits = choreEggsTriggered({
      completed: inst('a', 'done'),
      todayInstances: [],
      recentCompletionsMs: [],
      now: at(21),
    });
    expect(hits).toEqual([]);
  });
});

describe('rollRandomEgg', () => {
  it('returns nothing when the roll misses', () => {
    expect(rollRandomEgg(() => 0.99)).toBeNull();
  });

  it('returns a random egg when the roll hits', () => {
    const id = rollRandomEgg(() => 0);
    expect(RANDOM_EGGS.map((e) => e.id)).toContain(id);
  });

  it('never returns a breadcrumb - those must be earned, not rolled', () => {
    const breadcrumbIds = BREADCRUMB_EGGS.map((e) => e.id);
    for (let i = 0; i < 100; i++) {
      const id = rollRandomEgg(() => (i % 50) / 1000); // always inside the chance
      if (id) expect(breadcrumbIds).not.toContain(id);
    }
  });

  it('stays a rare event', () => {
    expect(RANDOM_EGG_CHANCE).toBeLessThanOrEqual(0.1);
  });
});

describe('eggStore', () => {
  beforeEach(() => {
    __resetEggCooldowns();
    useEggStore.setState({ enabled: true, found: {}, active: null, loaded: true });
  });

  it('fires an egg and records it as found', () => {
    expect(useEggStore.getState().fire('first-light', CHILD)).toBe(true);
    expect(useEggStore.getState().active?.egg.id).toBe('first-light');
    expect(useEggStore.getState().hasFound(CHILD, 'first-light')).toBe(true);
  });

  it('fires nothing at all when the parent has switched surprises off', () => {
    useEggStore.setState({ enabled: false });
    expect(useEggStore.getState().fire('first-light', CHILD)).toBe(false);
    expect(useEggStore.getState().active).toBeNull();
    expect(useEggStore.getState().hasFound(CHILD, 'first-light')).toBe(false);
  });

  it('ignores an unknown egg id', () => {
    expect(useEggStore.getState().fire('not-an-egg', CHILD)).toBe(false);
  });

  it('refuses a second egg inside the cooldown', () => {
    expect(useEggStore.getState().fire('first-light', CHILD)).toBe(true);
    expect(useEggStore.getState().fire('last-light', CHILD)).toBe(false);
    expect(useEggStore.getState().active?.egg.id).toBe('first-light');
  });

  it('keeps discoveries separate per child', () => {
    useEggStore.getState().fire('first-light', CHILD);
    expect(useEggStore.getState().hasFound('child-2', 'first-light')).toBe(false);
  });

  it('allows at most one random egg per child per day', () => {
    const always = () => 0;
    expect(useEggStore.getState().tryRandom(CHILD, always)).not.toBeNull();

    // Clear ONLY the back-to-back guard, so a refusal here can only be the
    // per-day allowance and not the 30 s cooldown standing in for it.
    __resetEggCooldowns({ keepDailyCounts: true });
    expect(useEggStore.getState().tryRandom(CHILD, always)).toBeNull();
  });

  it('caps randoms per child, not globally - a sibling still gets theirs', () => {
    const always = () => 0;
    expect(useEggStore.getState().tryRandom(CHILD, always)).not.toBeNull();

    __resetEggCooldowns({ keepDailyCounts: true });
    expect(useEggStore.getState().tryRandom('child-2', always)).not.toBeNull();
  });

  it('rolls nothing when surprises are off', () => {
    useEggStore.setState({ enabled: false });
    expect(useEggStore.getState().tryRandom(CHILD, () => 0)).toBeNull();
  });

  it('dismiss clears the screen', () => {
    useEggStore.getState().fire('first-light', CHILD);
    useEggStore.getState().dismiss();
    expect(useEggStore.getState().active).toBeNull();
  });
});

describe('parseFoundMap', () => {
  it('degrades to empty rather than throwing on junk', () => {
    expect(parseFoundMap('not json')).toEqual({});
    expect(parseFoundMap(null)).toEqual({});
    expect(parseFoundMap('[1,2,3]')).toEqual({});
    expect(parseFoundMap('"a string"')).toEqual({});
  });

  it('keeps well-formed entries and drops malformed ones', () => {
    expect(parseFoundMap('{"c1":["first-light",7],"c2":"nope","c3":["x"]}'))
      .toEqual({ c1: ['first-light'], c3: ['x'] });
  });
});

describe('emojiFor', () => {
  it('leads with the breadcrumb glyph so the animation echoes the hint', () => {
    const egg = eggById('clean-sweep')!;
    expect(emojiFor(egg, 'grove')[0]).toBe('🧹');
  });

  it('varies by theme', () => {
    const egg = eggById('shooting-star')!;
    expect(emojiFor(egg, 'grove')).not.toEqual(emojiFor(egg, 'norse-fjord'));
  });

  it('falls back to a default set for an unknown theme', () => {
    const egg = eggById('shooting-star')!;
    expect(emojiFor(egg, 'no-such-theme').length).toBeGreaterThan(0);
  });
});
