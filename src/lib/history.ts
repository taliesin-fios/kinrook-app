/**
 * One child's story, in plain language.
 *
 * This is the projection behind both the child's Points History sheet and the
 * grown-up's activity list. It exists as a tested module rather than a useMemo
 * inside a screen because it is the only thing that can answer the questions a
 * parent actually asks:
 *
 *   "Why does she have 120 points?"
 *   "Didn't he already buy game time?"
 *   "Where did these 30 minutes come from?"
 *   "Did I already approve this?"
 *
 * Nothing here is stored. Every row is derived from the same records the two
 * balances are derived from, so history and balance cannot disagree - there is
 * no second copy to fall out of step.
 *
 * Ids are deliberately absent from the output. The linkage exists in the data
 * so the rows can be built at all; a family reading their week should never be
 * shown `gt-redeem-redemption-1757...`.
 */
import { resolveInstanceValue } from '../store/choreStore';
import { BONUS_CHORE_ID } from './systemChores';
import type { Chore, ChoreInstance, Reward, RewardRedemption } from '../types';
import type { GameSession, GameTimeEntry } from './gameTime/types';

export type HistoryKind =
  /** A chore done and credited. */
  | 'earned'
  /** A chore done, waiting on a grown-up before it counts. */
  | 'waiting'
  /** Points a grown-up gave for something not on the list. */
  | 'bonus'
  /** Points a grown-up took away. */
  | 'penalty'
  /** Points spent on an approved reward. */
  | 'spent'
  /** A reward a grown-up reversed - the points came back. */
  | 'refunded'
  /** Minutes bought with points. */
  | 'minutes-bought'
  /** Minutes a grown-up gave. */
  | 'minutes-given'
  /** Minutes a grown-up took back or corrected. */
  | 'minutes-removed'
  /** Minutes actually played. */
  | 'minutes-played';

export interface HistoryEntry {
  kind: HistoryKind;
  /** What it was - the chore's name, the reward's name, the reason given. */
  title: string;
  /** ISO 8601 instant, newest first in the returned list. */
  at: string;
  /** Points moved. Always positive; the direction is implied by `kind`. */
  points?: number;
  /** Minutes moved. Always positive; the direction is implied by `kind`. */
  minutes?: number;
  /** What a chore was worth before a grown-up changed the award. */
  wasPoints?: number;
  /** A second line of plain-language context, when there is one worth giving. */
  detail?: string;
}

export interface HistoryInput {
  memberId: string;
  chores: Chore[];
  instances: ChoreInstance[];
  redemptions: RewardRedemption[];
  rewards: Reward[];
  /** Optional so the points-only history can be built without them. */
  entries?: GameTimeEntry[];
  sessions?: GameSession[];
}

/** Kinds that ADD to a balance, for colouring and the +/- sign. */
export function isCredit(kind: HistoryKind): boolean {
  return kind === 'earned' || kind === 'bonus' || kind === 'refunded'
      || kind === 'minutes-bought' || kind === 'minutes-given';
}

/** Kinds that move minutes rather than points. */
export function isMinutes(kind: HistoryKind): boolean {
  return kind.startsWith('minutes-');
}

const ICONS: Record<HistoryKind, string> = {
  'earned':          '✅',
  'waiting':         '⏳',
  'bonus':           '🎁',
  'penalty':         '🚫',
  'spent':           '🏆',
  'refunded':        '↩️',
  'minutes-bought':  '🎮',
  'minutes-given':   '🎮',
  'minutes-removed': '⏱️',
  'minutes-played':  '🕹️',
};

export function historyIcon(kind: HistoryKind): string {
  return ICONS[kind];
}

/**
 * Build a child's whole history, newest first.
 *
 * Points rows and minute rows are interleaved on purpose: "bought 30 minutes"
 * and "played 22 minutes" only make sense next to the chores that paid for
 * them.
 */
export function buildHistory(input: HistoryInput): HistoryEntry[] {
  const { memberId, chores, instances, redemptions, rewards } = input;
  const entries = input.entries ?? [];
  const sessions = input.sessions ?? [];
  const out: HistoryEntry[] = [];

  // ── Chores, bonuses and deductions ──────────────────────────────────────
  for (const inst of instances) {
    if (inst.assigneeId !== memberId || inst.status !== 'done' || !inst.completedAt) continue;

    // Prefer the snapshot taken when the instance was created, so editing a
    // chore's points later cannot rewrite what a child already saw.
    const value = resolveInstanceValue(inst, chores);
    if (!value) continue;

    const title = inst.choreTitle
      ?? chores.find((c) => c.id === inst.choreId)?.title
      ?? 'Chore';

    const kind: HistoryKind =
      value.points < 0                            ? 'penalty'
      : inst.choreId === BONUS_CHORE_ID           ? 'bonus'
      : value.requiresApproval && !inst.approvedAt ? 'waiting'
      :                                              'earned';

    out.push({
      kind,
      title,
      at: inst.completedAt,
      points: Math.abs(value.points),
      wasPoints: inst.awardedBasePoints,
      detail: kind === 'penalty' ? 'Points taken off' : undefined,
    });
  }

  // ── Rewards ─────────────────────────────────────────────────────────────
  for (const r of redemptions) {
    if (r.memberId !== memberId) continue;
    const reward = rewards.find((rw) => rw.id === r.rewardId);
    const title = reward ? `${reward.icon} ${reward.title}` : 'Reward';

    if (r.status === 'approved' && r.resolvedAt) {
      out.push({ kind: 'spent', title, at: r.resolvedAt, points: r.pointsSpent });
    }

    // A refund keeps BOTH rows. Dropping the original would leave a balance
    // that went up with nothing on screen to explain it - the same surprise
    // awardedBasePoints exists to prevent for chores.
    if (r.status === 'refunded') {
      if (r.resolvedAt) {
        out.push({ kind: 'spent', title, at: r.resolvedAt, points: r.pointsSpent });
      }
      if (r.refundedAt) {
        out.push({
          kind: 'refunded', title, at: r.refundedAt, points: r.pointsSpent,
          detail: 'Given back by a grown-up',
        });
      }
    }
  }

  // ── Minutes ─────────────────────────────────────────────────────────────
  for (const e of entries) {
    if (e.memberId !== memberId) continue;
    const minutes = Math.abs(e.minutes);
    if (minutes === 0) continue;

    if (e.kind === 'purchase') {
      out.push({
        kind: 'minutes-bought', title: e.reason ?? 'Game time', at: e.at, minutes,
        detail: 'Bought with points',
      });
    } else if (e.kind === 'consumption') {
      const session = sessions.find((s) => s.id === e.sessionId);
      out.push({
        kind: 'minutes-played', title: 'Game time played', at: e.at, minutes,
        detail: describeEnding(session),
      });
    } else if (e.minutes > 0) {
      out.push({
        kind: 'minutes-given', title: e.reason ?? 'Extra game time', at: e.at, minutes,
        detail: 'Given by a grown-up',
      });
    } else {
      out.push({
        kind: 'minutes-removed', title: e.reason ?? 'Game time correction', at: e.at, minutes,
        detail: 'Taken off by a grown-up',
      });
    }
  }

  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** Why a session stopped, said the way a family would say it. */
function describeEnding(session: GameSession | undefined): string | undefined {
  if (!session) return undefined;
  switch (session.endedReason) {
    case 'finished':    return 'Time ran out';
    case 'ended-early': return 'Stopped early';
    case 'abandoned':   return 'Left paused, so it was closed off';
    default:            return undefined;
  }
}
