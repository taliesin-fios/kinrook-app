/**
 * RewardsScreen - reward catalogue with confirmation bottom sheet before redeeming.
 * Pending redemptions are shown until a parent approves or rejects them.
 */
import { useRef, useState } from 'react';
import { useFamilyStore } from '../../store/familyStore';
import { useChoreStore } from '../../store/choreStore';
import { useAgeGroup } from '../../hooks/useAgeGroup';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap, useModalDialog } from '../../hooks/useModalDialog';
import { speak } from '../../lib/speech';
import { rewardsForChild } from '../../lib/rewards';
import { formatPoints } from '../../lib/utils';
import { useEggStore } from '../../store/eggStore';
import { REWARD_CATEGORIES } from '../../types';
import type { RewardCategory } from '../../types';
import { textOn, textColorFor } from '../../lib/contrast';

type PendingClaim = { rewardId: string; pointCost: number };

export function RewardsScreen() {
  const members       = useFamilyStore((s) => s.members);
  const activeChildId = useFamilyStore((s) => s.activeChildId);

  const rewards          = useChoreStore((s) => s.rewards);
  const redemptions      = useChoreStore((s) => s.redemptions);
  const getTotalPoints   = useChoreStore((s) => s.getTotalPoints);
  const getPendingPoints = useChoreStore((s) => s.getPendingPoints);
  const requestReward    = useChoreStore((s) => s.requestReward);
  // The balance comes from getTotalPoints/getPendingPoints, getters that never
  // change identity. Subscribing to what they read is what re-renders this
  // screen when a chore is finished or approved, instead of relying on the
  // parent screen happening to re-render.
  useChoreStore((s) => s.instances);
  useChoreStore((s) => s.chores);

  const [pendingClaim, setPendingClaim] = useState<PendingClaim | null>(null);
  const [submitting, setSubmitting]     = useState(false);
  // Category filter chips - only shown in the "big" (10+) layout; the little
  // and kid layouts stay simplified with no filter UI.
  const [categoryFilter, setCategoryFilter] = useState<RewardCategory | null>(null);
  const ageGroup = useAgeGroup();
  // Must sit with the other hooks, above the early return below.
  const fireEgg = useEggStore((s) => s.fire);

  // Escape closes the confirm sheet in every age mode (the sheet markup differs
  // per mode but the state lives here). Disabled mid-submit so a keypress can't
  // dismiss an in-flight request. Must run before the early return below.
  useEscapeKey(() => setPendingClaim(null), !!pendingClaim && !submitting);
  // Keeps Tab inside the confirm sheet while it is open. Also above the early return.
  const claimSheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(claimSheetRef, !!pendingClaim);

  const activeChild = members.find((m) => m.id === activeChildId);
  if (!activeChild) return null;

  const points        = getTotalPoints(activeChild.id);
  const pendingPoints = getPendingPoints(activeChild.id);
  const activeRewards = rewardsForChild(rewards, activeChild.id);

  function getPendingRedemption(rewardId: string) {
    return redemptions.find(
      (r) => r.rewardId === rewardId && r.memberId === activeChild!.id && r.status === 'pending'
    );
  }

  async function handleConfirmClaim() {
    if (!pendingClaim || submitting) return;
    setSubmitting(true);
    try {
      // Affordability, "is this reward even for you" and the guard against a
      // double tap all live in the store now. Re-checking them here as well
      // would only mean two places to keep in step - and the screen's copy was
      // always the one that could be got around.
      const created = await requestReward(pendingClaim.rewardId, activeChild!.id);
      // Hidden surprise: spending your balance down to exactly zero. Fired
      // after the request is saved so nothing can delay or block it.
      if (created && points === pendingClaim.pointCost) fireEgg('exact-change', activeChild!.id);
    } finally {
      setSubmitting(false);
      setPendingClaim(null);
    }
  }

  const confirmReward = pendingClaim ? rewards.find((r) => r.id === pendingClaim.rewardId) : null;

  // ── Little (3-5) layout: big pictures, no numbers, locked/unlocked ─────────
  if (ageGroup === 'little') {
    const nextAffordable = activeRewards.find((r) => points >= r.pointCost && !getPendingRedemption(r.id));
    return (
      <div className="flex flex-col h-full">
        {/* Star count - visual only, no numbers */}
        <div
          className="px-5 py-5 border-b flex-shrink-0 flex flex-col items-center gap-2"
          style={{ backgroundColor: `${activeChild.color}15`, borderColor: 'var(--th-border)' }}
        >
          <div className="flex items-center gap-1.5 text-4xl">
            {Array.from({ length: Math.min(points, 5) }).map((_, i) => <span key={i}>⭐</span>)}
            {Array.from({ length: Math.max(0, 5 - points) }).map((_, i) => <span key={i} style={{ opacity: 0.2 }}>⭐</span>)}
            {points > 5 && <span className="text-xl font-bold ml-1" style={{ color: textColorFor(activeChild.color) }}>+{points - 5}</span>}
          </div>
          {nextAffordable && (
            <p className="text-xl font-bold text-center" style={{ color: textColorFor(activeChild.color) }}>
              ✨ You can get one!
            </p>
          )}
        </div>

        {/* Reward cards - single column, tall, picture-led */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {activeRewards.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full gap-4">
              <span className="text-6xl">🏆</span>
              <p className="text-2xl font-bold text-center" style={{ color: textColorFor(activeChild.color) }}>Ask a grown-up to add prizes!</p>
            </div>
          )}
          {activeRewards.map((reward) => {
            const canAfford = points >= reward.pointCost;
            const pending   = getPendingRedemption(reward.id);
            return (
              <div key={reward.id} className="relative">
              <button
                onClick={() => {
                  speak(reward.title);
                  if (!canAfford || pending) return;
                  setPendingClaim({ rewardId: reward.id, pointCost: reward.pointCost });
                }}
                disabled={!!pending}
                className="w-full flex items-center gap-5 rounded-3xl p-5 pr-20 text-left transition-all active:scale-95 disabled:active:scale-100 focus:outline-none"
                style={{
                  backgroundColor: canAfford ? `${activeChild.color}20` : 'var(--th-bg-surface)',
                  boxShadow: canAfford && !pending ? `0 0 0 3px ${activeChild.color}60` : undefined,
                  minHeight: 120,
                }}
              >
                {/* Big reward icon */}
                <span className="text-7xl leading-none flex-shrink-0 select-none" aria-hidden="true" style={{ opacity: !canAfford && !pending ? 0.5 : 1 }}>{reward.icon}</span>

                {/* Status */}
                <div className="flex-1 flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-bold leading-tight" style={{ color: 'var(--th-text-primary)' }}>
                      {reward.title}
                    </span>
                  </div>
                  {reward.kind === 'game-time' && (
                    <span className="text-lg font-bold" style={{ color: textColorFor(activeChild.color) }}>
                      🎮 {reward.gameMinutes} min
                    </span>
                  )}
                  {pending ? (
                    <span className="text-xl font-bold" style={{ color: '#f59e0b' }}>⏳ Asking…</span>
                  ) : canAfford ? (
                    <span className="text-xl font-bold" style={{ color: textColorFor(activeChild.color) }}>✨ Go ask!</span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-2xl">🔒</span>
                      <span className="text-lg font-semibold" style={{ color: 'var(--th-text-muted)' }}>Keep going!</span>
                    </div>
                  )}
                  {/* Progress bar (no numbers) */}
                  {!canAfford && !pending && (
                    <div className="h-3 rounded-full overflow-hidden w-full" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${Math.min(100, (points / reward.pointCost) * 100)}%`, backgroundColor: activeChild.color }}
                      />
                    </div>
                  )}
                </div>
              </button>
              {/* Read-aloud is a real button laid over the card's corner, not a
                  control nested inside the card's button: screen readers can't
                  reach a nested one, and it stopped working on a pending card. */}
              <button
                type="button"
                onClick={() => speak(reward.title)}
                className="absolute top-3 right-3 rounded-xl text-xl active:opacity-70 inline-flex items-center justify-center"
                style={{ color: textColorFor(activeChild.color), backgroundColor: `${activeChild.color}18`, minWidth: 64, minHeight: 64 }}
                aria-label={`Hear: ${reward.title}`}
              >
                <span aria-hidden="true">🔊</span>
              </button>
              </div>
            );
          })}
        </div>

        {/* Confirm sheet */}
        {pendingClaim && confirmReward && (
          <LittleConfirmSheet
            reward={confirmReward}
            color={activeChild.color}
            submitting={submitting}
            onCancel={() => setPendingClaim(null)}
            onConfirm={handleConfirmClaim}
          />
        )}
      </div>
    );
  }

  // ── Kid (6-9) layout: star counts, simpler language, speak ──────────────────
  if (ageGroup === 'kid') {
    return (
      <div className="flex flex-col h-full">
        {/* Star balance header */}
        <div
          className="px-5 py-4 border-b flex-shrink-0 flex items-center justify-between"
          style={{ backgroundColor: `${activeChild.color}10`, borderColor: 'var(--th-border)' }}
        >
          <div>
            <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>Your stars</p>
            <p className="text-3xl font-bold" style={{ color: textColorFor(activeChild.color) }}>⭐ {points}</p>
            {pendingPoints > 0 && (
              <p className="text-sm font-semibold" style={{ color: 'var(--th-text-muted)' }}>
                ⏳ +{pendingPoints} once it's OK'd
              </p>
            )}
          </div>
          <p className="text-base text-right" style={{ color: 'var(--th-text-secondary)' }}>
            Finish jobs<br />to earn more!
          </p>
        </div>

        {/* Reward grid */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="grid grid-cols-2 gap-3">
            {activeRewards.map((reward) => {
              const canAfford = points >= reward.pointCost;
              const pending   = getPendingRedemption(reward.id);
              const progress  = Math.min(1, points / reward.pointCost);
              const need      = reward.pointCost - points;
              return (
                <div key={reward.id} className="relative">
                <button
                  onClick={() => {
                    speak(reward.title);
                    if (!canAfford || pending) return;
                    setPendingClaim({ rewardId: reward.id, pointCost: reward.pointCost });
                  }}
                  // Only disable while a request is pending, so a locked card
                  // still reads its name aloud when tapped.
                  disabled={!!pending}
                  className="w-full h-full flex flex-col items-center gap-2 rounded-3xl p-4 pt-16 text-center transition-all active:scale-95 disabled:active:scale-100 focus:outline-none"
                  style={{
                    backgroundColor: canAfford ? `${activeChild.color}20` : 'var(--th-bg-surface)',
                    boxShadow: canAfford && !pending ? `0 0 0 2px ${activeChild.color}60` : undefined,
                    minHeight: 175,
                  }}
                >
                  <div className="flex items-center gap-1">
                    <span className="text-5xl leading-none" aria-hidden="true" style={{ opacity: !canAfford && !pending ? 0.5 : 1 }}>{reward.icon}</span>
                  </div>
                  <span className="font-semibold text-base leading-tight" style={{ color: 'var(--th-text-primary)' }}>
                    {reward.title}
                  </span>
                  {reward.kind === 'game-time' && (
                    <span className="text-sm font-bold" style={{ color: textColorFor(activeChild.color) }}>
                      🎮 {reward.gameMinutes} min
                    </span>
                  )}
                  {pending ? (
                    <span className="text-yellow-400 text-sm font-bold bg-yellow-400/15 px-3 py-1 rounded-full">⏳ Asking…</span>
                  ) : canAfford ? (
                    <span className="text-sm font-bold px-3 py-1 rounded-full" style={{ color: textColorFor(activeChild.color), backgroundColor: `${activeChild.color}25` }}>
                      ✨ Get it! ⭐ {reward.pointCost}
                    </span>
                  ) : (
                    <div className="w-full flex flex-col items-center gap-1">
                      <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${progress * 100}%`, backgroundColor: activeChild.color }} />
                      </div>
                      <span className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                        ⭐ {need} more to go
                      </span>
                    </div>
                  )}
                </button>
                {/* Read-aloud is a real button laid over the card's corner, not a
                    control nested inside the card's button: screen readers can't
                    reach a nested one, and it stopped working on a pending card. */}
                <button
                  type="button"
                  onClick={() => speak(reward.title)}
                  className="absolute top-1 right-1 rounded-xl text-xl active:opacity-70 inline-flex items-center justify-center"
                  style={{ color: textColorFor(activeChild.color), backgroundColor: `${activeChild.color}18`, minWidth: 64, minHeight: 64 }}
                  aria-label={`Hear: ${reward.title}`}
                >
                  <span aria-hidden="true">🔊</span>
                </button>
                </div>
              );
            })}
          </div>
          {activeRewards.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full gap-3 py-10">
              <span className="text-5xl">🏆</span>
              <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>No prizes yet. Ask a grown-up!</p>
            </div>
          )}
        </div>

        {/* Confirm sheet */}
        {pendingClaim && confirmReward && (
          <KidConfirmSheet
            reward={confirmReward}
            points={points}
            color={activeChild.color}
            submitting={submitting}
            onCancel={() => setPendingClaim(null)}
            onConfirm={handleConfirmClaim}
          />
        )}
      </div>
    );
  }

  // ── Big (10+) layout ─────────────────────────────────────────────────────
  // Only offer filter chips for categories that actually appear in this
  // child's reward list, so it never shows an empty-result filter.
  const categoriesPresent = REWARD_CATEGORIES.filter((c) =>
    activeRewards.some((r) => r.category === c.value)
  );
  const filteredRewards = categoryFilter
    ? activeRewards.filter((r) => r.category === categoryFilter)
    : activeRewards;

  return (
    <div className="flex flex-col h-full">
      {/* Points header */}
      <div
        className="px-5 py-4 border-b flex-shrink-0 flex items-center justify-between"
        style={{ backgroundColor: `${activeChild.color}10`, borderColor: 'var(--th-border)' }}
      >
        <div>
          <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>Your balance</p>
          <p className="text-3xl font-bold" style={{ color: textColorFor(activeChild.color) }}>
            ⭐ {formatPoints(points)}
          </p>
          {pendingPoints > 0 && (
            <p className="text-sm font-semibold" style={{ color: 'var(--th-text-muted)' }}>
              ⏳ +{formatPoints(pendingPoints)} awaiting approval
            </p>
          )}
        </div>
        <p className="text-base text-right" style={{ color: 'var(--th-text-secondary)' }}>
          Complete chores<br />to earn more
        </p>
      </div>

      {/* Category filter chips */}
      {categoriesPresent.length > 1 && (
        <div className="flex gap-2 px-4 pt-3 overflow-x-auto flex-shrink-0">
          <button
            onClick={() => setCategoryFilter(null)}
            className="flex items-center gap-1 rounded-2xl px-4 font-semibold text-sm flex-shrink-0 transition-all active:scale-95"
            style={{
              minHeight: 44,
              backgroundColor: !categoryFilter ? `${activeChild.color}25` : 'var(--th-bg-surface)',
              color: !categoryFilter ? textColorFor(activeChild.color) : 'var(--th-text-muted)',
            }}
          >
            All
          </button>
          {categoriesPresent.map((c) => (
            <button
              key={c.value}
              onClick={() => setCategoryFilter((prev) => (prev === c.value ? null : c.value))}
              className="flex items-center gap-1 rounded-2xl px-4 font-semibold text-sm flex-shrink-0 transition-all active:scale-95"
              style={{
                minHeight: 44,
                backgroundColor: categoryFilter === c.value ? `${activeChild.color}25` : 'var(--th-bg-surface)',
                color: categoryFilter === c.value ? textColorFor(activeChild.color) : 'var(--th-text-muted)',
              }}
            >
              {c.icon} {c.label}
            </button>
          ))}
        </div>
      )}

      {/* Reward grid */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="grid grid-cols-2 gap-3">
          {filteredRewards.map((reward) => {
            const canAfford = points >= reward.pointCost;
            const pending   = getPendingRedemption(reward.id);
            const progress  = Math.min(1, points / reward.pointCost);

            return (
              <button
                key={reward.id}
                onClick={() => {
                  if (!canAfford || pending) return;
                  setPendingClaim({ rewardId: reward.id, pointCost: reward.pointCost });
                }}
                disabled={!canAfford || !!pending}
                className="flex flex-col items-center gap-2 rounded-3xl p-4 text-center transition-all active:scale-95 disabled:active:scale-100 focus:outline-none"
                style={{
                  backgroundColor: canAfford ? `${activeChild.color}20` : 'var(--th-bg-surface)',
                  boxShadow: canAfford && !pending ? `0 0 0 2px ${activeChild.color}60` : undefined,
                  minHeight: 160,
                }}
              >
                <span className="text-5xl leading-none" aria-hidden="true" style={{ opacity: !canAfford && !pending ? 0.5 : 1 }}>{reward.icon}</span>
                <span className="font-semibold text-base leading-tight" style={{ color: 'var(--th-text-primary)' }}>
                  {reward.title}
                </span>
                {reward.kind === 'game-time' ? (
                  <span
                    className="text-sm font-bold px-3 py-0.5 rounded-full"
                    style={{ color: textColorFor(activeChild.color), backgroundColor: `${activeChild.color}1a` }}
                  >
                    🎮 {reward.gameMinutes} min
                  </span>
                ) : reward.category && (
                  <span className="text-xs font-medium" style={{ color: 'var(--th-text-muted)' }}>
                    {REWARD_CATEGORIES.find((c) => c.value === reward.category)?.icon}{' '}
                    {REWARD_CATEGORIES.find((c) => c.value === reward.category)?.label}
                  </span>
                )}
                {pending ? (
                  <span className="text-yellow-400 text-sm font-bold bg-yellow-400/15 px-3 py-1 rounded-full">⏳ Waiting</span>
                ) : canAfford ? (
                  <span className="text-sm font-bold px-3 py-1 rounded-full" style={{ color: textColorFor(activeChild.color), backgroundColor: `${activeChild.color}25` }}>
                    Claim! {formatPoints(reward.pointCost)}
                  </span>
                ) : (
                  <div className="w-full flex flex-col items-center gap-1">
                    <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
                      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${progress * 100}%`, backgroundColor: activeChild.color }} />
                    </div>
                    <span className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
                      {points} / {reward.pointCost} pts
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {activeRewards.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 py-10">
            <span className="text-5xl">🏆</span>
            <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>
              No rewards set up yet.{'\n'}Ask a grown-up to add some!
            </p>
          </div>
        )}
        {activeRewards.length > 0 && filteredRewards.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 py-10">
            <span className="text-5xl">🔍</span>
            <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>
              No rewards in this category yet.
            </p>
          </div>
        )}
      </div>

      {/* Confirm claim bottom sheet */}
      {pendingClaim && confirmReward && (
        <div
          className="fixed inset-0 z-50 flex items-end"
          style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}
          onClick={() => setPendingClaim(null)}
        >
          <div
            ref={claimSheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`Get ${confirmReward.title}?`}
            className="w-full rounded-t-3xl px-6 pt-6 pb-8 space-y-5"
            style={{ backgroundColor: 'var(--th-bg-surface)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Reward identity */}
            <div className="flex flex-col items-center gap-2">
              <span style={{ fontSize: 56, lineHeight: 1 }}>{confirmReward.icon}</span>
              <p className="text-2xl font-bold text-center" style={{ color: 'var(--th-text-primary)' }}>
                {confirmReward.title}
              </p>
              {confirmReward.kind === 'game-time' && (
                <p className="text-lg font-semibold" style={{ color: textColorFor(activeChild.color) }}>
                  🎮 {confirmReward.gameMinutes} minutes of game time
                </p>
              )}
              {confirmReward.description && (
                <p className="text-base text-center" style={{ color: 'var(--th-text-muted)' }}>
                  {confirmReward.description}
                </p>
              )}
            </div>

            {/* Cost vs balance */}
            <div className="flex gap-3">
              <div
                className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3"
                style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}
              >
                <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>Cost</p>
                <p className="text-2xl font-bold" style={{ color: textColorFor(activeChild.color) }}>⭐ {confirmReward.pointCost}</p>
              </div>
              <div
                className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3"
                style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}
              >
                <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>Balance</p>
                <p className="text-2xl font-bold" style={{ color: textColorFor(activeChild.color) }}>⭐ {points}</p>
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex gap-3">
              <button
                onClick={() => setPendingClaim(null)}
                className="flex-1 flex items-center justify-center rounded-2xl text-xl font-semibold active:opacity-70"
                style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmClaim}
                disabled={submitting}
                className="flex-1 flex items-center justify-center rounded-2xl text-xl font-bold text-white active:opacity-80 disabled:opacity-60"
                style={{ minHeight: 72, backgroundColor: 'var(--th-accent)' }}
              >
                {submitting ? '…' : 'Confirm Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Confirm sheets ───────────────────────────────────────────────────────────

import type { Reward } from '../../types';

function LittleConfirmSheet({ reward, color, submitting, onCancel, onConfirm }: {
  reward: Reward; color: string; submitting: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const { titleId, dialogProps } = useModalDialog();
  return (
    <div className="fixed inset-0 z-50 flex items-end" style={{ backgroundColor: 'rgba(0,0,0,0.7)' }} onClick={onCancel}>
      <div {...dialogProps} className="w-full rounded-t-3xl px-6 pt-6 pb-10 flex flex-col items-center gap-6" style={{ backgroundColor: 'var(--th-bg-surface)' }} onClick={(e) => e.stopPropagation()}>
        <span aria-hidden="true" style={{ fontSize: 96, lineHeight: 1 }}>{reward.icon}</span>
        <p id={titleId} className="text-3xl font-bold text-center" style={{ color: 'var(--th-text-primary)' }}>{reward.title}</p>
        <p className="text-xl text-center" style={{ color: 'var(--th-text-secondary)' }}>Go ask if it's OK!</p>
        <div className="flex gap-4 w-full">
          <button onClick={onCancel} className="flex-1 rounded-2xl text-xl font-semibold active:opacity-70" style={{ minHeight: 80, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}>
            ✕ Not now
          </button>
          <button onClick={onConfirm} disabled={submitting} className="flex-1 rounded-2xl text-2xl font-bold active:opacity-80 disabled:opacity-60" style={{ minHeight: 80, backgroundColor: color, color: textOn(color) }}>
            {submitting ? '…' : '✓ Yes please!'}
          </button>
        </div>
      </div>
    </div>
  );
}

function KidConfirmSheet({ reward, points, color, submitting, onCancel, onConfirm }: {
  reward: Reward; points: number; color: string; submitting: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const { titleId, dialogProps } = useModalDialog();
  return (
    <div className="fixed inset-0 z-50 flex items-end" style={{ backgroundColor: 'rgba(0,0,0,0.65)' }} onClick={onCancel}>
      <div {...dialogProps} className="w-full rounded-t-3xl px-6 pt-6 pb-8 space-y-5" style={{ backgroundColor: 'var(--th-bg-surface)' }} onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col items-center gap-2">
          <span aria-hidden="true" style={{ fontSize: 72, lineHeight: 1 }}>{reward.icon}</span>
          <p id={titleId} className="text-2xl font-bold text-center" style={{ color: 'var(--th-text-primary)' }}>{reward.title}</p>
        </div>
        <div className="flex gap-3">
          <div className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
            <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>Costs</p>
            <p className="text-2xl font-bold" style={{ color }}>⭐ {reward.pointCost}</p>
          </div>
          <div className="flex-1 flex flex-col items-center gap-1 rounded-2xl py-3" style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}>
            <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>You have</p>
            <p className="text-2xl font-bold" style={{ color }}>⭐ {points}</p>
          </div>
        </div>
        <div className="flex gap-3">
          <button onClick={onCancel} className="flex-1 flex items-center justify-center rounded-2xl text-xl font-semibold active:opacity-70" style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}>
            Not now
          </button>
          <button onClick={onConfirm} disabled={submitting} className="flex-1 flex items-center justify-center rounded-2xl text-xl font-bold active:opacity-80 disabled:opacity-60" style={{ minHeight: 72, backgroundColor: color, color: textOn(color) }}>
            {submitting ? '…' : '⭐ Ask for it!'}
          </button>
        </div>
      </div>
    </div>
  );
}
