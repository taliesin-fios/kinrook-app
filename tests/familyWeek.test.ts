/**
 * One family week, lived through on a moving clock.
 *
 * tests/weekSimulation.test.ts drives chores only, and hands generateInstances
 * a reference date while the system clock stays on the real today - so every
 * `new Date()` inside the stores (streaks, bonus claims, extras, approvals,
 * redemptions, game-time sessions) still thinks it is the day the suite ran.
 *
 * This one fakes Date itself and walks the clock through each day the way a
 * kitchen tablet sees it: a midnight tick, a morning boot that reloads every
 * store from IndexedDB, kids doing chores after school, a grown-up approving
 * in the evening, rewards, game time, calendar events, penalties and extras,
 * settings flipped mid-week, one night the tablet slept through midnight, and
 * a backup/restore at the end. It runs twice: an ordinary June week, and the
 * week US clocks fall back (Sun 2026-11-01), since date-key and timezone bugs
 * are this app's historical weak spot.
 *
 * Only `Date` is faked. fake-indexeddb schedules its callbacks on real timers,
 * so faking those as well would deadlock every await.
 *
 * Checks use expect.soft so one run reports every problem it finds, each
 * labelled with the day and hour it first appeared.
 */
// Node re-reads TZ when it is assigned, so this takes effect for every Date
// built below. Reached through globalThis because the tests tsconfig carries
// no Node types.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/Los_Angeles';

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { deleteDB } from 'idb';
import { useChoreStore, resolveInstanceValue } from '../src/store/choreStore';
import { useGameTimeStore } from '../src/store/gameTimeStore';
import { useCalendarStore } from '../src/store/calendarStore';
import { __resetDbSingleton, dbPut } from '../src/db/indexedDB';
import { buildBackupPayload, assertValidBackup, restoreBackupPayload } from '../src/lib/backup';
import { describeInstance } from '../src/lib/choreStatus';
import { carryOverCutoff } from '../src/lib/carryOver';
import { weeklyEarnedPoints } from '../src/lib/leaderboard';
import { isLive } from '../src/lib/gameTime/session';
import { localDateStr } from '../src/lib/utils';
import { PENALTY_CHORE_ID } from '../src/lib/penaltyPrefs';
import type { Chore, ChoreInstance, Reward, Event, Routine } from '../src/types';

const TEEN = 'kid-teen';   // does everything, except one whole missed day
const MID = 'kid-mid';     // does everything, every day
const YOUNG = 'kid-young'; // only ever does their first chore
const KIDS = [TEEN, MID, YOUNG];
const PARENT = 'parent-1';

const chores = () => useChoreStore.getState();
const games = () => useGameTimeStore.getState();
const cal = () => useCalendarStore.getState();

function chore(id: string, points: number, over: Partial<Chore> = {}): Chore {
  return {
    id, title: `Chore ${id}`, assigneeIds: [TEEN], frequency: 'daily', points,
    requiresApproval: false, active: true, createdBy: PARENT,
    updatedAt: '2026-01-01T00:00:00.000Z', ...over,
  };
}

const ROUTINE: Routine = {
  id: 'rt-morning', title: 'Morning', icon: '🌅', order: 0, active: true,
  createdBy: PARENT, updatedAt: '2026-01-01T00:00:00.000Z',
};

const CHORES: Chore[] = [
  chore('teeth', 2, { assigneeIds: KIDS, routineId: ROUTINE.id }),
  chore('dishes', 5, { assigneeIds: [TEEN], requiresApproval: true }),
  chore('feed-cat', 3, { assigneeIds: [MID, YOUNG] }),
  chore('vacuum', 4, { assigneeIds: [TEEN, MID], rotate: true }),
  chore('room', 8, { frequency: 'weekly', weekDay: 3, assigneeIds: [TEEN, MID] }),
  // Mon/Wed/Fri, taking turns between two kids.
  chore('bins', 3, { frequency: 'weekly', weekDays: [1, 3, 5], assigneeIds: [TEEN, MID], rotate: true }),
  // An offered job, claimable once a day.
  chore('wash-car', 6, { frequency: 'once', bonus: true, assigneeIds: [], bonusLimitPerDay: 1 }),
];

const REWARDS: Reward[] = [
  { id: 'rw-treat', title: 'Treat', pointCost: 10, icon: '🍦', active: true },
  { id: 'rw-movie', title: 'Movie night pick', pointCost: 500, icon: '🎬', active: true },
  { id: 'rw-game', title: '30 min game time', pointCost: 15, icon: '🎮', active: true, kind: 'game-time', gameMinutes: 30 },
];

interface Scenario { name: string; start: [number, number, number] }

const SCENARIOS: Scenario[] = [
  { name: 'ordinary week (Mon 2026-06-01)', start: [2026, 5, 1] },
  { name: 'DST fall-back week (Thu 2026-10-29)', start: [2026, 9, 29] },
];

/** Findings the run records for the report, beyond hard assertions. */
const notes: string[] = [];

describe.each(SCENARIOS)('a family week: $name', ({ name, start }) => {
  const days = Array.from({ length: 7 }, (_, i) => new Date(start[0], start[1], start[2] + i));
  const dayStr = (i: number) => localDateStr(days[i]);
  let label = '';

  function at(dayIdx: number, h: number, m = 0) {
    const d = days[dayIdx];
    vi.setSystemTime(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m));
    label = `[${name}] day ${dayIdx + 1} ${dayStr(dayIdx)} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  /** A cold start: in-memory state gone, everything reloaded from IndexedDB. */
  async function boot() {
    useChoreStore.setState({ chores: [], instances: [], rewards: [], redemptions: [], routines: [] });
    useGameTimeStore.setState({ entries: [], sessions: [], loaded: false });
    useCalendarStore.setState({ events: [], sources: [] });
    await chores().loadAll();
    await games().loadAll();
    await cal().loadAll();
    await chores().generateInstances();
  }

  /** What App.tsx's midnight interval does - no reload, just regenerate. */
  async function midnightTick() {
    await chores().generateInstances();
  }

  const todays = (memberId: string) =>
    chores().instances.filter(
      (i) => i.assigneeId === memberId && i.dueDate === localDateStr() && i.id.startsWith('ci-')
    );

  async function completeAll(memberId: string, onlyFirst = false) {
    const list = todays(memberId).filter((i) => i.status === 'pending');
    for (const inst of onlyFirst ? list.slice(0, 1) : list) {
      await chores().updateInstance({ ...inst, status: 'done', completedAt: new Date().toISOString() });
    }
  }

  async function approveWaiting() {
    const { instances, chores: cs } = chores();
    for (const inst of instances) {
      const v = resolveInstanceValue(inst, cs);
      if (inst.status === 'done' && v?.requiresApproval && !inst.approvedAt && inst.pointValue !== 0) {
        await chores().approveInstance(inst.id, { approvedBy: PARENT });
      }
    }
  }

  function check() {
    const { instances, chores: cs } = chores();
    const today = localDateStr();

    const ids = instances.map((i) => i.id);
    expect.soft(new Set(ids).size, `${label}: duplicate instance ids`).toBe(ids.length);
    const scheduled = instances.filter((i) => i.id.startsWith('ci-'));
    const keys = scheduled.map((i) => `${i.choreId}|${i.assigneeId}|${i.dueDate}`);
    expect.soft(new Set(keys).size, `${label}: same chore twice for one kid on one day`).toBe(keys.length);

    for (const inst of instances) {
      if (inst.status === 'pending') {
        expect.soft(inst.dueDate >= today, `${label}: ${inst.id} still pending after its day`).toBe(true);
      }
      if (inst.status === 'overdue') {
        expect.soft(inst.dueDate < today, `${label}: ${inst.id} overdue before its day`).toBe(true);
      }
      const { bucket } = describeInstance(inst, cs);
      if (inst.status === 'pending' || inst.status === 'overdue') {
        expect.soft(bucket, `${label}: unfinished ${inst.id} not in To Do`).toBe('todo');
      }
    }

    for (const kid of KIDS) {
      const l = chores().getLedger(kid);
      expect.soft(l.available, `${label}: ${kid} negative balance`).toBeGreaterThanOrEqual(0);
      expect.soft(l.available, `${label}: ${kid} ledger arithmetic`)
        .toBe(Math.max(0, l.earned - l.approvedSpend - l.reservedSpend));

      const w = games().getWallet(kid);
      expect.soft(w.available, `${label}: ${kid} negative minutes`).toBeGreaterThanOrEqual(0);
      expect.soft(w.available, `${label}: ${kid} wallet arithmetic`)
        .toBe(Math.max(0, w.credited - w.consumed - w.reserved));
      const live = games().sessions.filter((s) => s.memberId === kid && isLive(s));
      expect.soft(live.length, `${label}: ${kid} has two live sessions`).toBeLessThanOrEqual(1);
      for (const s of games().sessions.filter((x) => x.memberId === kid)) {
        expect.soft(s.consumedSec, `${label}: session ${s.id} played past its allotment`)
          .toBeLessThanOrEqual(s.allottedMin * 60);
      }

      const streak = chores().getStreak(kid);
      expect.soft(streak, `${label}: ${kid} impossible streak`).toBeLessThanOrEqual(7);
    }
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    __resetDbSingleton();
    await deleteDB('kinrook');
    __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
    at(0, 6, 0);
    for (const c of CHORES) await dbPut('chores', c);
    for (const r of REWARDS) await dbPut('rewards', r);
    await dbPut('routines', ROUTINE);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('lives through seven days with every invariant intact', async () => {
    // Guard: the DST scenario means nothing unless the clocks really change.
    expect(new Date(2026, 9, 31, 12).getTimezoneOffset()).toBe(420);
    expect(new Date(2026, 10, 2, 12).getTimezoneOffset()).toBe(480);

    // ── Setup on day 1, before the first boot ─────────────────────────────────
    await boot();
    await games().setGameTimeEnabled(true);
    await chores().setExtrasEnabled(true);
    await chores().setFreeformExtrasEnabled(true);
    await chores().setPenaltiesEnabled(true);
    await chores().setCarryOverDays(7);

    // A school play on day 3 (all day) and a sleepover spanning day 5 -> 6.
    const allDay: Event = {
      id: 'ev-play', title: 'School play', start: dayStr(2), end: dayStr(3),
      allDay: true, memberIds: [MID], updatedAt: new Date().toISOString(),
    };
    const d5 = days[4];
    const sleepover: Event = {
      id: 'ev-sleepover', title: 'Sleepover',
      start: new Date(d5.getFullYear(), d5.getMonth(), d5.getDate(), 20, 0).toISOString(),
      end: new Date(d5.getFullYear(), d5.getMonth(), d5.getDate() + 1, 10, 0).toISOString(),
      allDay: false, memberIds: [TEEN], updatedAt: new Date().toISOString(),
    };
    await cal().addEvent(allDay);
    await cal().addEvent(sleepover);

    const streaks: Record<string, number[]> = { [TEEN]: [], [MID]: [], [YOUNG]: [] };

    for (let d = 0; d < 7; d++) {
      // ── 00:01 midnight tick (not on day 1, and not on day 5: the tablet
      //    slept from 21:00 on day 4 until 08:00 on day 5) ─────────────────────
      if (d > 0 && d !== 4) {
        at(d, 0, 1);
        await midnightTick();
        check();
      }

      // ── Morning boot (the tablet is reopened), twice for good measure ───────
      at(d, d === 4 ? 8 : 7, 0);
      await boot();
      await boot();
      check();

      // Every kid has today's teeth, whatever happened overnight.
      for (const kid of KIDS) {
        expect.soft(
          todays(kid).some((i) => i.choreId === 'teeth'),
          `${label}: ${kid} has no chores for today after boot`
        ).toBe(true);
      }

      // ── After school ───────────────────────────────────────────────────────
      at(d, 16, 0);
      if (d !== 3) await completeAll(TEEN);            // teen misses day 4 entirely
      await completeAll(MID);
      await completeAll(YOUNG, true);

      // Extras: mid claims the car wash on day 3, then tries again the same day.
      if (d === 2) {
        const first = await chores().claimBonusChore('wash-car', MID);
        const second = await chores().claimBonusChore('wash-car', MID);
        expect.soft(first, `${label}: bonus claim refused`).not.toBeNull();
        expect.soft(second, `${label}: bonus claimed twice in one day`).toBeNull();
        if (first) await chores().updateInstance({ ...first, status: 'done', completedAt: new Date().toISOString() });
      }
      // Young reports something nobody listed.
      if (d === 4) {
        const extra = await chores().submitFreeformExtra(YOUNG, 'Helped carry groceries');
        expect.soft(extra, `${label}: free-form extra refused`).not.toBeNull();
        if (extra) await chores().approveInstance(extra.id, { points: 4, approvedBy: PARENT });
      }

      // Rewards.
      if (d === 2) {
        const req = await chores().requestReward('rw-treat', TEEN);
        expect.soft(req, `${label}: affordable reward refused`).not.toBeNull();
        if (req) expect.soft(await chores().approveRedemption(req.id, PARENT)).toBe('ok');
        const tooMuch = await chores().requestReward('rw-movie', MID);
        expect.soft(tooMuch, `${label}: unaffordable reward accepted`).toBeNull();
      }
      if (d === 3) {
        const req = await chores().requestReward('rw-treat', MID);
        if (req) await chores().rejectRedemption(req.id, PARENT);
      }

      // ── Evening ────────────────────────────────────────────────────────────
      at(d, 20, 0);
      // The grown-up forgets to approve on day 2 and catches up on day 3.
      if (d !== 1) await approveWaiting();

      // Settings flipped mid-week.
      if (d === 2) await chores().setRequireApprovalDefault(true);
      if (d === 4) await chores().setRequireApprovalDefault(false);
      if (d === 5) await chores().setCarryOverDays(1);

      // Penalty on day 5 for the youngest - bigger than it sounds.
      if (d === 4) {
        const before = chores().getLedger(YOUNG).available;
        await chores().applyPenalty(YOUNG, 50, 'Drew on the wall', PARENT);
        const after = chores().getLedger(YOUNG);
        expect.soft(after.available, `${label}: penalty did not stop at zero`).toBe(0);
        expect.soft(after.earned, `${label}: penalty left a hidden debt`).toBe(0);
        notes.push(`${label}: YOUNG balance ${before} -> ${chores().getLedger(YOUNG).available} after a 50-point penalty`);
      }
      if (d === 6) await chores().grantBonusPoints(YOUNG, 5, 'Great week', PARENT);

      // Game time: teen buys 30 min on day 6, plays 20 with a pause, then
      // starts the rest at 23:55 and the tablet is closed.
      if (d === 5) {
        const req = await chores().requestReward('rw-game', TEEN);
        expect.soft(req, `${label}: game-time reward refused`).not.toBeNull();
        if (req) expect.soft(await chores().approveRedemption(req.id, PARENT)).toBe('ok');
        expect.soft(games().getWallet(TEEN).available, `${label}: minutes not granted`).toBe(30);

        const s = await games().startSession(TEEN, { minutes: 20 });
        expect.soft(s, `${label}: session refused`).not.toBeNull();
        if (s) {
          at(d, 20, 10); await games().pauseSession(s.id);
          at(d, 20, 40); await games().resumeSession(s.id);
          at(d, 20, 55); await games().endSession(s.id);
          const played = games().sessions.find((x) => x.id === s.id)!;
          expect.soft(Math.round(played.consumedSec / 60), `${label}: pause not honoured`).toBe(20);
        }
        check();
        at(d, 23, 55);
        const late = await games().startSession(TEEN);
        expect.soft(late?.allottedMin, `${label}: remaining minutes wrong`).toBe(10);
      }

      at(d, 23, 59);
      check();
      for (const kid of KIDS) streaks[kid].push(chores().getStreak(kid));
    }

    // ── Day 8 morning: reconcile the session left running over midnight ───────
    const day8 = new Date(days[6].getFullYear(), days[6].getMonth(), days[6].getDate() + 1, 8, 0);
    vi.setSystemTime(day8);
    label = `[${name}] day 8 08:00`;
    await boot();
    check();
    const w = games().getWallet(TEEN);
    expect.soft(w.credited, `${label}: credited minutes`).toBe(30);
    expect.soft(w.consumed, `${label}: consumed minutes`).toBe(30);
    expect.soft(w.available, `${label}: leftover minutes`).toBe(0);
    expect.soft(games().sessions.some(isLive), `${label}: session never settled`).toBe(false);

    // ── Streaks, day by day ───────────────────────────────────────────────────
    notes.push(`[${name}] streaks by night: ` +
      KIDS.map((k) => `${k}=${streaks[k].join(',')}`).join(' '));
    expect.soft(streaks[MID], `[${name}] MID did every chore every day`).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // On the night of the missed day the streak still shows 3: an unfinished
    // TODAY never breaks it. It resets the next morning once the day is past.
    expect.soft(streaks[TEEN], `[${name}] TEEN missed day 4`).toEqual([1, 2, 3, 3, 1, 2, 3]);
    expect.soft(streaks[YOUNG].every((s) => s === 0), `[${name}] YOUNG never finished a day`).toBe(true);

    // YOUNG's points after the day-5 penalty (two days of teeth plus a bonus)
    // are theirs to spend, not swallowed by the deduction.
    expect.soft(chores().getLedger(YOUNG).available, `[${name}] YOUNG's later points vanished`).toBeGreaterThan(0);

    // ── Weekly chores and rotation ────────────────────────────────────────────
    const inWeek = (i: ChoreInstance) => i.dueDate >= dayStr(0) && i.dueDate <= dayStr(6);
    const all = chores().instances;

    const vac = all.filter((i) => i.choreId === 'vacuum' && inWeek(i)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    expect.soft(vac.length, `[${name}] vacuum occurrences`).toBe(7);
    for (let i = 1; i < vac.length; i++) {
      expect.soft(vac[i].assigneeId, `[${name}] vacuum same kid ${vac[i - 1].dueDate} and ${vac[i].dueDate}`)
        .not.toBe(vac[i - 1].assigneeId);
    }

    const bins = all.filter((i) => i.choreId === 'bins').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    notes.push(`[${name}] bins rotation: ` + bins.map((b) => `${b.dueDate}=${b.assigneeId}`).join(' '));
    for (let i = 1; i < bins.length; i++) {
      expect.soft(bins[i].assigneeId,
        `[${name}] rotating Mon/Wed/Fri bins went to the same kid twice running (${bins[i - 1].dueDate}, ${bins[i].dueDate})`)
        .not.toBe(bins[i - 1].assigneeId);
    }

    const room = all.filter((i) => i.choreId === 'room' && inWeek(i));
    for (const r of room) {
      expect.soft(new Date(r.dueDate + 'T12:00:00').getDay(), `[${name}] weekly room off its weekday`).toBe(3);
    }

    // ── Teen's missed day shows up in the carry-over window correctly ────────
    // Still day 8 - the clock never runs backwards.
    const missed = all.filter((i) => i.assigneeId === TEEN && i.dueDate === dayStr(3) && i.id.startsWith('ci-'));
    expect.soft(missed.length, `[${name}] teen had chores on the missed day`).toBeGreaterThan(0);
    expect.soft(missed.every((i) => i.status === 'overdue'), `[${name}] missed chores not overdue`).toBe(true);
    // Carry-over was cut to 1 day on day 6, so day 4's chores are in Catch up on day 7.
    const cutoff = carryOverCutoff(dayStr(6), 1);
    expect.soft(missed.every((i) => i.dueDate < cutoff), `[${name}] missed chores still inline`).toBe(true);

    // ── Leaderboard for the calendar week containing the last day ─────────────
    const last = days[6];
    const sunday = new Date(last.getFullYear(), last.getMonth(), last.getDate() - last.getDay());
    for (const kid of KIDS) {
      const pts = weeklyEarnedPoints(kid, chores().instances, chores().chores, localDateStr(sunday), dayStr(6));
      notes.push(`[${name}] leaderboard ${kid}: ${pts}`);
      expect.soft(pts, `[${name}] ${kid} negative leaderboard total`).toBeGreaterThanOrEqual(0);
    }

    // ── Calendar: events land on the right days ───────────────────────────────
    const dayRange = (i: number) => [
      new Date(days[i].getFullYear(), days[i].getMonth(), days[i].getDate()),
      new Date(days[i].getFullYear(), days[i].getMonth(), days[i].getDate() + 1),
    ] as const;
    for (let i = 0; i < 7; i++) {
      const titles = cal().getEventsInRange(...dayRange(i)).map((e) => e.id);
      expect.soft(titles.includes('ev-play'), `[${name}] all-day play on day ${i + 1}`).toBe(i === 2);
      expect.soft(titles.includes('ev-sleepover'), `[${name}] sleepover on day ${i + 1}`).toBe(i === 4 || i === 5);
    }

    // ── Backup -> wipe -> restore gives back the same family ──────────────────
    const before = {
      ledgers: KIDS.map((k) => chores().getLedger(k)),
      wallets: KIDS.map((k) => games().getWallet(k)),
      instances: chores().instances.length,
      events: cal().events.length,
    };
    const onDisk = JSON.stringify(await buildBackupPayload());
    __resetDbSingleton();
    await deleteDB('kinrook');
    __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
    await restoreBackupPayload(assertValidBackup(JSON.parse(onDisk)));
    await boot();
    expect.soft(KIDS.map((k) => chores().getLedger(k)), `[${name}] ledgers changed by restore`).toEqual(before.ledgers);
    expect.soft(KIDS.map((k) => games().getWallet(k)), `[${name}] wallets changed by restore`).toEqual(before.wallets);
    expect.soft(chores().instances.length, `[${name}] instances changed by restore`).toBe(before.instances);
    expect.soft(cal().events.length, `[${name}] events changed by restore`).toBe(before.events);
    check();

    notes.push(`[${name}] final: ` + KIDS.map((k) => {
      const l = chores().getLedger(k);
      return `${k} earned=${l.earned} available=${l.available} pending=${chores().getPendingPoints(k)}`;
    }).join(' | '));
  });
});

/**
 * Bugs the week run found (fixed 2026-09-27), each reduced to its smallest
 * reproduction so it cannot quietly come back.
 */
describe('bugs found by the family week', () => {
  beforeAll(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterAll(() => vi.useRealTimers());

  const kid = 'kid-x';
  const ci = (id: string, dueDate: string, points: number): ChoreInstance => ({
    id, choreId: 'c', dueDate, assigneeId: kid, status: 'done',
    completedAt: `${dueDate}T16:00:00.000Z`, pointValue: points, approvalRequired: false,
  });

  it('a Mon/Wed/Fri rotating chore alternates between two kids, turn after turn', async () => {
    // Rotation used to cycle on floor(dayIndex / 7), and day 0 of that index
    // (1970-01-01) was a Thursday - so the "week" flipped between Wed and Fri
    // and the same kid got two turns in a row.
    useChoreStore.setState({
      chores: [chore('bins', 3, { frequency: 'weekly', weekDays: [1, 3, 5], assigneeIds: ['a', 'b'], rotate: true })],
      instances: [],
    });
    for (let d = 1; d <= 14; d++) {
      vi.setSystemTime(new Date(2026, 5, d, 7));
      await useChoreStore.getState().generateInstances();
    }
    const turns = useChoreStore.getState().instances
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .map((i) => i.assigneeId);
    for (let i = 1; i < turns.length; i++) expect(turns[i]).not.toBe(turns[i - 1]);
  });

  it('a penalty larger than the balance stops at zero and never swallows later points', async () => {
    __resetDbSingleton();
    await deleteDB('kinrook');
    __resetDbSingleton(); // a leftover open that saw the delete would refuse use, as after an erase
    vi.setSystemTime(new Date(2026, 5, 9, 20));
    useChoreStore.setState({ chores: [], redemptions: [], instances: [ci('ci-1', '2026-06-08', 19)] });
    await dbPut('choreInstances', ci('ci-1', '2026-06-08', 19)); // the cap reads the stored balance

    const taken = await useChoreStore.getState().applyPenalty(kid, 50, 'Drew on the wall', 'p');
    // It used to record -50 and leave a hidden 31-point debt behind a 0.
    expect(taken?.pointValue).toBe(-19);
    expect(useChoreStore.getState().getLedger(kid).available).toBe(0);

    // Nothing left to take: refused, nothing recorded.
    expect(await useChoreStore.getState().applyPenalty(kid, 5, 'Again', 'p')).toBeNull();

    // Points earned afterwards are the child's to spend.
    useChoreStore.setState((st) => ({ instances: [...st.instances, ci('ci-2', '2026-06-10', 11)] }));
    expect(useChoreStore.getState().getLedger(kid).available).toBe(11);
  });

  it('the weekly leaderboard never shows a child a negative total', () => {
    const instances = [
      ci('ci-1', '2026-06-08', 5),
      { ...ci('cp-1', '2026-06-09', -30), choreId: PENALTY_CHORE_ID, approvedAt: '2026-06-09T20:00:00.000Z' },
    ];
    expect(weeklyEarnedPoints(kid, instances, [], '2026-06-07', '2026-06-13')).toBeGreaterThanOrEqual(0);
  });
});

afterAll(() => {
  // Printed so the week's numbers can be read, not just pass/fail.
  console.log('\n── family week notes ──\n' + notes.join('\n'));
});
