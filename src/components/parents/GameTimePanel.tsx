/**
 * The grown-up's Game Time view: one child, everything about them.
 *
 * This is where the accounting lives. The child's own screen shows a number
 * and a button; this shows where that number came from and gives a parent
 * every lever - bonus points, deductions, bonus minutes, corrections, and
 * control of a running session.
 *
 * It is a reading surface first. Most of the time a parent opens it to answer
 * a question ("didn't he already buy game time?"), not to change anything.
 */
import { useMemo, useState } from 'react';
import { useChoreStore } from '../../store/choreStore';
import { useFamilyStore } from '../../store/familyStore';
import { useGameTimeStore } from '../../store/gameTimeStore';
import { useNowTick } from '../../hooks/useNowTick';
import { walletFor } from '../../lib/gameTime/wallet';
import { advance, formatRemaining } from '../../lib/gameTime/session';
import { gameTimeReport, weekStartStr, pointsEarnedBetween, pointsSpentBetween } from '../../lib/gameTimeReports';
import { buildHistory, historyIcon, isCredit, isMinutes } from '../../lib/history';
import { localDateStr, formatPoints } from '../../lib/utils';
import { GAME_TIME_ADJUST_MAX } from '../../lib/gameTime/prefs';
import { availableProviders, GAME_TIME_PROVIDERS } from '../../lib/gameTime/providers';
import type { FamilyMember } from '../../types';
import { textColorFor } from '../../lib/contrast';
import { useModalDialog } from '../../hooks/useModalDialog';

interface Props {
  child: FamilyMember;
  /** The grown-up making the change, recorded on everything they do. */
  parentId?: string;
  onClose: () => void;
}

/** How many recent rows to show before it stops being readable. */
const RECENT_LIMIT = 25;

export function GameTimePanel({ child, parentId, onClose }: Props) {
  const chores      = useChoreStore((s) => s.chores);
  const instances   = useChoreStore((s) => s.instances);
  const rewards     = useChoreStore((s) => s.rewards);
  const redemptions = useChoreStore((s) => s.redemptions);
  const getTotalPoints    = useChoreStore((s) => s.getTotalPoints);
  const applyPenalty      = useChoreStore((s) => s.applyPenalty);
  const grantBonusPoints  = useChoreStore((s) => s.grantBonusPoints);
  const refundRedemption  = useChoreStore((s) => s.refundRedemption);

  const entries       = useGameTimeStore((s) => s.entries);
  const sessions      = useGameTimeStore((s) => s.sessions);
  const adjustMinutes = useGameTimeStore((s) => s.adjustMinutes);
  const startSession  = useGameTimeStore((s) => s.startSession);
  const endSession    = useGameTimeStore((s) => s.endSession);
  const pauseSession  = useGameTimeStore((s) => s.pauseSession);
  const resumeSession = useGameTimeStore((s) => s.resumeSession);
  const extendSession = useGameTimeStore((s) => s.extendSession);

  const [notice, setNotice] = useState<string | null>(null);
  const [adjustKind, setAdjustKind] = useState<'points' | 'minutes' | null>(null);
  const [adjustAmount, setAdjustAmount] = useState(15);
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustSign, setAdjustSign] = useState<1 | -1>(1);

  const todayStr = localDateStr();
  const points   = getTotalPoints(child.id);
  const wallet   = useMemo(() => walletFor(child.id, entries, sessions), [child.id, entries, sessions]);
  const live     = sessions.find((s) => s.id === wallet.reservedBySessionId);
  const now      = useNowTick(live?.status === 'active');
  const shown    = live && now ? advance(live, now) : live;

  const report = useMemo(() => gameTimeReport(child.id, entries, todayStr), [child.id, entries, todayStr]);
  const weekFrom = weekStartStr(todayStr);
  const earnedThisWeek = pointsEarnedBetween(child.id, instances, chores, weekFrom, todayStr);
  const spentThisWeek  = pointsSpentBetween(child.id, redemptions, weekFrom, todayStr);

  const members = useFamilyStore((s) => s.members);
  const history = useMemo(
    () => buildHistory({ memberId: child.id, chores, instances, redemptions, rewards, entries, sessions, members })
      .slice(0, RECENT_LIMIT),
    [child.id, chores, instances, redemptions, rewards, entries, sessions, members]
  );

  const refundable = useMemo(
    () => redemptions
      .filter((r) => r.memberId === child.id && r.status === 'approved')
      .sort((a, b) => (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? ''))
      .slice(0, 5),
    [redemptions, child.id]
  );

  function flash(message: string) {
    setNotice(message);
    setTimeout(() => setNotice(null), 4000);
  }

  async function submitAdjustment() {
    const amount = adjustAmount * adjustSign;
    if (adjustKind === 'points') {
      if (adjustSign > 0) {
        const done = await grantBonusPoints(child.id, adjustAmount, adjustReason, parentId);
        flash(done ? 'Done.' : 'Say what it is for first.');
      } else {
        // A deduction stops at zero - see applyPenalty - so say when it did.
        const done = await applyPenalty(child.id, adjustAmount, adjustReason, parentId);
        const taken = done ? -(done.pointValue ?? 0) : 0;
        flash(
          done ? (taken < adjustAmount ? `Took ${taken} - that was all ${child.name} had.` : 'Done.')
          : !adjustReason.trim() ? 'Say what it is for first.'
          : `${child.name} has no points to take.`
        );
      }
    } else if (adjustKind === 'minutes') {
      const done = await adjustMinutes(child.id, amount, adjustReason, parentId);
      flash(done ? 'Done.' : 'Say what it is for first.');
    }
    setAdjustReason('');
    setAdjustKind(null);
  }

  async function handleRefund(id: string) {
    const result = await refundRedemption(id, parentId);
    flash(
      result === 'ok' ? 'Refunded.'
      : result === 'minutes-spent' ? 'Those minutes have already been played, so the points stay spent.'
      : 'Already dealt with.'
    );
  }

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        <button
          onClick={onClose}
          className="text-xl rounded-xl px-3 active:opacity-70"
          style={{ minHeight: 64, minWidth: 64, color: 'var(--th-text-secondary)' }}
          aria-label="Close"
        >✕</button>
        <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
          {child.icon} {child.name}
        </h2>
        <span style={{ minWidth: 64 }} />
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {notice && (
          <div className="rounded-2xl px-5 py-3 text-base" style={{ backgroundColor: 'var(--th-accent-subtle)', color: 'var(--th-accent-text)' }}>
            {notice}
          </div>
        )}

        {/* ── At a glance ──────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Points" value={String(points)} color={child.color} />
          <Stat label="Game time" value={`${wallet.available} min`} color={child.color} />
          <Stat label="Played today" value={`${report.today} min`} />
          <Stat label="Played this week" value={`${report.thisWeek} min`} />
          <Stat label="Points earned this week" value={String(earnedThisWeek)} />
          <Stat label="Points spent this week" value={String(spentThisWeek)} />
        </div>
        <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
          {report.thisMonth} minutes played this month.
          {wallet.reservedBySessionId && ' Their balance excludes the minutes held by the session below.'}
        </p>

        {/* ── Running session ──────────────────────────────────────────── */}
        <section className="space-y-3">
          <h3 className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>Session</h3>
          {shown ? (
            <div className="rounded-2xl px-5 py-4 space-y-4" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
              <div className="flex items-baseline gap-3">
                <span className="text-4xl font-bold tabular-nums" style={{ color: textColorFor(child.color) }}>
                  {formatRemaining(shown)}
                </span>
                <span className="text-base" style={{ color: 'var(--th-text-muted)' }}>
                  left of {shown.allottedMin} min{shown.status === 'paused' ? ' · paused' : ''}
                </span>
              </div>
              <div className="flex flex-wrap gap-3">
                <PanelButton
                  label={shown.status === 'paused' ? '▶ Resume' : '⏸ Pause'}
                  onClick={() => (shown.status === 'paused' ? resumeSession(shown.id) : pauseSession(shown.id))}
                />
                <PanelButton label="+5 min" onClick={() => extendSession(shown.id, 5, parentId)} />
                <PanelButton label="+15 min" onClick={() => extendSession(shown.id, 15, parentId)} />
                <PanelButton label="■ End now" primary color={child.color} onClick={() => endSession(shown.id, parentId)} />
              </div>
              <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                Ending now keeps whatever they have not played.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl px-5 py-4 space-y-3" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
              <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
                {wallet.available > 0
                  ? `Nothing running. ${wallet.available} minutes ready to use.`
                  : 'Nothing running, and no minutes saved up.'}
              </p>
              {wallet.available > 0 && (
                <PanelButton
                  label="▶ Start game time"
                  primary
                  color={child.color}
                  onClick={() => startSession(child.id)}
                />
              )}
            </div>
          )}
        </section>

        {/* ── Adjustments ──────────────────────────────────────────────── */}
        <section className="space-y-3">
          <h3 className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>Add or correct</h3>
          <div className="flex flex-wrap gap-3">
            <PanelButton label="🎁 Bonus points"  onClick={() => { setAdjustKind('points');  setAdjustSign(1);  setAdjustAmount(10); }} />
            <PanelButton label="🚫 Take points"   onClick={() => { setAdjustKind('points');  setAdjustSign(-1); setAdjustAmount(5);  }} />
            <PanelButton label="🎮 Bonus minutes" onClick={() => { setAdjustKind('minutes'); setAdjustSign(1);  setAdjustAmount(15); }} />
            <PanelButton label="⏱️ Take minutes"  onClick={() => { setAdjustKind('minutes'); setAdjustSign(-1); setAdjustAmount(10); }} />
          </div>

          {adjustKind && (
            <div className="rounded-2xl px-5 py-4 space-y-4" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
              <p className="text-base font-semibold" style={{ color: 'var(--th-text-primary)' }}>
                {adjustSign > 0 ? 'Give' : 'Take away'} {adjustKind === 'points' ? 'points' : 'minutes'}
              </p>
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setAdjustAmount((a) => Math.max(1, a - 5))}
                  className="rounded-2xl text-3xl font-bold active:opacity-70"
                  style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
                  aria-label="Less"
                >−</button>
                <span className="text-4xl font-bold flex-1 text-center tabular-nums" style={{ color: 'var(--th-text-primary)' }}>
                  {adjustAmount}
                </span>
                <button
                  onClick={() => setAdjustAmount((a) => Math.min(GAME_TIME_ADJUST_MAX, a + 5))}
                  className="rounded-2xl text-3xl font-bold active:opacity-70"
                  style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
                  aria-label="More"
                >+</button>
              </div>
              <input
                type="text"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="What is this for? They will see it."
                maxLength={80}
                className="w-full rounded-2xl px-5 py-4 text-lg focus:outline-none placeholder:opacity-30"
                style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
              />
              <div className="flex gap-3">
                <PanelButton label="Cancel" onClick={() => { setAdjustKind(null); setAdjustReason(''); }} />
                <PanelButton
                  label="Save"
                  primary
                  color={child.color}
                  disabled={!adjustReason.trim()}
                  onClick={submitAdjustment}
                />
              </div>
            </div>
          )}
        </section>

        {/* ── Recent purchases ─────────────────────────────────────────── */}
        {refundable.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>Recent rewards</h3>
            {refundable.map((r) => {
              const reward = rewards.find((rw) => rw.id === r.rewardId);
              return (
                <div key={r.id} className="flex items-center gap-3 rounded-2xl px-4 py-3" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
                  <span className="text-2xl" aria-hidden="true">{reward?.icon ?? '🏆'}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-base font-medium truncate" style={{ color: 'var(--th-text-primary)' }}>
                      {reward?.title ?? 'Reward'}
                    </p>
                    <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                      {formatPoints(r.pointsSpent)}
                      {r.minutesGranted ? ` · ${r.minutesGranted} min` : ''}
                      {r.resolvedAt ? ` · ${new Date(r.resolvedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}
                    </p>
                  </div>
                  <PanelButton label="Undo" onClick={() => handleRefund(r.id)} />
                </div>
              );
            })}
          </section>
        )}

        {/* ── History ──────────────────────────────────────────────────── */}
        <section className="space-y-3">
          <h3 className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>What happened</h3>
          {history.length === 0 && (
            <p className="text-base" style={{ color: 'var(--th-text-muted)' }}>Nothing yet.</p>
          )}
          {history.map((entry, i) => {
            const credit = isCredit(entry.kind);
            const amount = isMinutes(entry.kind)
              ? `${credit ? '+' : '-'}${entry.minutes} min`
              : `${credit ? '+' : '-'}${entry.points}`;
            return (
              <div key={i} className="flex items-center gap-3 rounded-2xl px-4 py-3" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
                <span className="text-xl" aria-hidden="true">{historyIcon(entry.kind)}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-base truncate" style={{ color: 'var(--th-text-primary)' }}>{entry.title}</p>
                  <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                    {new Date(entry.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    {entry.detail && ` · ${entry.detail}`}
                    {entry.wasPoints !== undefined && ` · adjusted from ${entry.wasPoints}`}
                  </p>
                </div>
                <span
                  className="text-base font-bold tabular-nums flex-shrink-0"
                  style={{ color: entry.kind === 'waiting' ? 'var(--th-text-muted)' : credit ? textColorFor(child.color) : '#f87171' }}
                >
                  {amount}
                </span>
              </div>
            );
          })}
        </section>

        {/* ── Devices ──────────────────────────────────────────────────── */}
        <section className="space-y-2">
          <h3 className="text-lg font-bold" style={{ color: 'var(--th-text-primary)' }}>Devices</h3>
          <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
            KinRook keeps the time itself. It does not switch a console on or off - that is still
            up to you.
          </p>
          <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
            Available now: {availableProviders().map((p) => p.name).join(', ')}. Not built yet:{' '}
            {GAME_TIME_PROVIDERS.filter((p) => !p.available).map((p) => p.name).join(', ')}.
          </p>
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-2xl px-4 py-3 flex flex-col gap-1" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
      <span className="text-sm" style={{ color: 'var(--th-text-muted)' }}>{label}</span>
      <span className="text-2xl font-bold tabular-nums" style={{ color: color ?? 'var(--th-text-primary)' }}>
        {value}
      </span>
    </div>
  );
}

function PanelButton({ label, onClick, primary, color, disabled }: {
  label: string;
  onClick: () => void;
  primary?: boolean;
  color?: string;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-2xl px-5 font-semibold text-base active:opacity-70 disabled:opacity-40"
      style={{
        minHeight: 64,
        backgroundColor: primary ? (color ?? 'var(--th-accent)') : 'var(--th-bg-surface-raised)',
        color: primary ? '#fff' : 'var(--th-text-secondary)',
      }}
    >
      {label}
    </button>
  );
}
