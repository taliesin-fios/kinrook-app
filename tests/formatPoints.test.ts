/**
 * formatPoints - "1 pt", never "1 pts". The Rewards balance read "1 pts".
 */
import { describe, it, expect } from 'vitest';
import { formatPoints } from '../src/lib/utils';

describe('formatPoints', () => {
  it('is singular for exactly one point', () => {
    expect(formatPoints(1)).toBe('1 pt');
  });

  it('is plural for zero and for many', () => {
    expect(formatPoints(0)).toBe('0 pts');
    expect(formatPoints(2)).toBe('2 pts');
    expect(formatPoints(250)).toBe('250 pts');
  });

  it('treats a single deducted point as singular too', () => {
    expect(formatPoints(-1)).toBe('-1 pt');
    expect(formatPoints(-3)).toBe('-3 pts');
  });
});
