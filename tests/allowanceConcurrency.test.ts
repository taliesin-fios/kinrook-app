/**
 * H03 (independent QA review): simultaneous allowance payouts lost records.
 *
 * recordPayout read the payout log, appended, and wrote the whole log back as
 * three separate steps. Two payouts in flight together - two children paid in
 * quick succession - both read the same starting log, and whichever wrote last
 * erased the other. The child whose record vanished then showed as owed again,
 * which is how a family pays twice.
 *
 * The same read-then-write shape let a double-tap on "Mark as paid" record the
 * full owed amount twice, because the amount was computed from the screen's
 * copy of the log rather than the stored one.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { deleteDB } from 'idb';
import { __resetDbSingleton } from '../src/db/indexedDB';
import {
  recordPayout, payOutOwed, loadPayouts, removeMemberPayouts, pointsOwed,
} from '../src/lib/allowance';

beforeEach(async () => {
  __resetDbSingleton();
  await deleteDB('kinrook');
  __resetDbSingleton();
});

describe('allowance payouts are recorded atomically', () => {
  it('THE BUG: two children paid at the same time both keep their records', async () => {
    await Promise.all([
      recordPayout('ann', 10, 10),
      recordPayout('ben', 10, 10),
    ]);
    const payouts = await loadPayouts();
    expect(payouts.map((p) => p.memberId).sort()).toEqual(['ann', 'ben']);
    expect(payouts.reduce((s, p) => s + p.points, 0)).toBe(20);
  });

  it('many concurrent payouts all survive', async () => {
    const kids = Array.from({ length: 8 }, (_, i) => `kid-${i}`);
    await Promise.all(kids.map((k) => recordPayout(k, 5, 10)));
    expect((await loadPayouts()).map((p) => p.memberId).sort()).toEqual([...kids].sort());
  });

  it('removing one member\'s payouts does not erase a payout recorded alongside it', async () => {
    await recordPayout('ann', 10, 10);
    await Promise.all([removeMemberPayouts('ann'), recordPayout('ben', 7, 10)]);
    const payouts = await loadPayouts();
    expect(payouts.map((p) => p.memberId)).toEqual(['ben']);
  });
});

describe('payOutOwed settles against the stored log, not the screen\'s copy', () => {
  it('a double-tap records the owed amount once', async () => {
    const [first, second] = await Promise.all([
      payOutOwed('ann', 30, 10),
      payOutOwed('ann', 30, 10),
    ]);
    const payouts = await loadPayouts();
    expect(payouts).toHaveLength(1);
    expect(payouts[0].points).toBe(30);
    expect(payouts[0].amount).toBe(3);
    // Exactly one of the two calls recorded something.
    expect([first.recorded, second.recorded].filter(Boolean)).toHaveLength(1);
    // Both callers get the up-to-date log back.
    expect(second.payouts).toHaveLength(1);
  });

  it('pays only what is still owed after an earlier payout', async () => {
    await payOutOwed('ann', 30, 10);
    const later = await payOutOwed('ann', 45, 10);
    expect(later.recorded?.points).toBe(15);
    const payouts = await loadPayouts();
    expect(pointsOwed(45, payouts, 'ann')).toBe(0);
  });

  it('records nothing when nothing is owed', async () => {
    await payOutOwed('ann', 30, 10);
    const again = await payOutOwed('ann', 30, 10);
    expect(again.recorded).toBeNull();
    expect(await loadPayouts()).toHaveLength(1);
  });
});
