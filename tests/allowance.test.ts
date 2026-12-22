/**
 * Tests for the allowance conversion/formatting helpers and the payout-owed
 * calculation. Allowance is tracking only - no real money moves - and is
 * deliberately independent of the rewards-spendable ledger (see the comment
 * on pointsOwed in src/lib/allowance.ts).
 */
import { describe, it, expect } from 'vitest';
import { pointsToMoney, formatMoney, pointsOwed } from '../src/lib/allowance';
import type { AllowancePayout } from '../src/lib/allowance';

describe('pointsToMoney', () => {
  it('converts points to a currency amount using the configured rate', () => {
    expect(pointsToMoney(100, 10)).toBe(10);
    expect(pointsToMoney(25, 10)).toBe(2.5);
    expect(pointsToMoney(0, 10)).toBe(0);
  });
});

describe('formatMoney', () => {
  it('formats with the given symbol and two decimal places', () => {
    expect(formatMoney(10, '$')).toBe('$10.00');
    expect(formatMoney(2.5, '$')).toBe('$2.50');
    expect(formatMoney(0, '£')).toBe('£0.00');
  });
});

describe('pointsOwed', () => {
  function payout(memberId: string, points: number): AllowancePayout {
    return { id: `p-${Math.random()}`, memberId, points, amount: points / 10, paidAt: '2026-01-01T00:00:00.000Z' };
  }

  it('equals total earned when nothing has been paid out yet', () => {
    expect(pointsOwed(50, [], 'child-1')).toBe(50);
  });

  it('subtracts points already settled by past payouts for that child', () => {
    const payouts = [payout('child-1', 20)];
    expect(pointsOwed(50, payouts, 'child-1')).toBe(30);
  });

  it('sums multiple payouts for the same child', () => {
    const payouts = [payout('child-1', 10), payout('child-1', 15)];
    expect(pointsOwed(50, payouts, 'child-1')).toBe(25);
  });

  it('ignores payouts belonging to a different child', () => {
    const payouts = [payout('child-2', 40)];
    expect(pointsOwed(50, payouts, 'child-1')).toBe(50);
  });

  it('never goes negative', () => {
    const payouts = [payout('child-1', 100)];
    expect(pointsOwed(50, payouts, 'child-1')).toBe(0);
  });
});
