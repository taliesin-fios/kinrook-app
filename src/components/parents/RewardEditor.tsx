/**
 * RewardEditor - add or edit a reward in the Admin panel.
 */
import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { SaveErrorNotice } from './SaveErrorNotice';
import { IconPicker } from './IconPicker';
import { useFamilyStore } from '../../store/familyStore';
import { REWARD_CATEGORIES } from '../../types';
import type { Reward, RewardCategory, RewardKind } from '../../types';
import { GAME_MINUTES_MIN, GAME_MINUTES_MAX, GAME_MINUTES_STEP } from '../../lib/gameTime/prefs';
import { generateId, formatPoints } from '../../lib/utils';
import { textColorFor } from '../../lib/contrast';
import { useModalDialog } from '../../hooks/useModalDialog';

interface RewardEditorProps {
  reward: Reward | null;
  onSave: (reward: Reward) => void | Promise<void>;
  onCancel: () => void;
}

export function RewardEditor({ reward, onSave, onCancel }: RewardEditorProps) {
  const members = useFamilyStore((s) => s.members);
  const children = members.filter((m) => m.role === 'child');

  const [title, setTitle] = useState(reward?.title ?? '');
  const [icon, setIcon] = useState(reward?.icon ?? '🎁');
  const [pointCost, setPointCost] = useState(reward?.pointCost ?? 5);
  const [active, setActive] = useState(reward?.active ?? true);
  const [category, setCategory] = useState<RewardCategory | undefined>(reward?.category);
  const [kind, setKind] = useState<RewardKind>(reward?.kind ?? 'standard');
  const [gameMinutes, setGameMinutes] = useState(reward?.gameMinutes ?? 30);
  const [description, setDescription] = useState(reward?.description ?? '');
  // undefined/empty = everyone, matching Reward.memberIds semantics.
  const [memberIds, setMemberIds] = useState<string[] | undefined>(
    reward?.memberIds && reward.memberIds.length > 0 ? reward.memberIds : undefined
  );
  const [titleError, setTitleError] = useState('');
  const [showIconPicker, setShowIconPicker] = useState(false);

  function toggleChild(id: string) {
    setMemberIds((prev) => {
      const current = prev ?? [];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      return next.length === 0 ? undefined : next;
    });
  }

  const { saving, saveError, runSave } = useSaveAction();

  function handleSave() {
    const trimmed = title.trim();
    if (!trimmed) { setTitleError('Title is required.'); return; }
    const trimmedDescription = description.trim();
    void runSave(() => onSave({
      id: reward?.id ?? generateId('reward'),
      title: trimmed,
      icon,
      pointCost,
      active,
      category,
      memberIds,
      kind,
      // Only meaningful on a game-time reward. Cleared on a standard one so a
      // reward switched back does not keep a stale minute value that would
      // quietly start granting game time again if it were ever switched over.
      gameMinutes: kind === 'game-time' ? gameMinutes : undefined,
      description: trimmedDescription || undefined,
    }));
  }

  const { titleId, dialogProps } = useModalDialog();
  return (
    <div {...dialogProps} className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: 'var(--th-bg-page)' }}>
      <header className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0" style={{ borderColor: 'var(--th-border)' }}>
        <button
          onClick={onCancel}
          className="text-xl rounded-xl px-3 active:opacity-70"
          style={{ minHeight: 64, minWidth: 64, color: 'var(--th-text-secondary)' }}
          aria-label="Close"
        >✕</button>
        <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{reward ? 'Edit Reward' : 'New Reward'}</h2>
        <button
          onClick={handleSave}
          disabled={saving}
          className="font-bold text-lg rounded-2xl px-5 text-white active:opacity-70"
          style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
        >Save</button>
      </header>
      <SaveErrorNotice message={saveError} />

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {/* Preview */}
        <div className="flex items-center gap-4 rounded-2xl px-5 py-4" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
          <button
            onClick={() => setShowIconPicker((p) => !p)}
            className="text-5xl leading-none active:scale-90 transition-transform rounded-xl"
            style={{ minWidth: 72, minHeight: 72 }}
            aria-label="Change icon"
          >
            {icon}
          </button>
          <div>
            <p className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
              {title || <span className="italic font-normal text-lg" style={{ color: 'var(--th-text-muted)' }}>No title yet</span>}
            </p>
            <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
              {formatPoints(pointCost)} to claim
              {kind === 'game-time' && ` · ${gameMinutes} min of game time`}
            </p>
          </div>
        </div>

        {/* Icon picker (collapsible) */}
        {showIconPicker && (
          <div className="rounded-2xl p-4" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
            <IconPicker value={icon} onChange={(v) => { setIcon(v); setShowIconPicker(false); }} />
          </div>
        )}

        {/* Title */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Reward name</label>
          <input
            type="text"
            value={title}
            onChange={(e) => { setTitle(e.target.value); setTitleError(''); }}
            placeholder="e.g. Extra screen time"
            maxLength={60}
            className="rounded-2xl px-5 py-4 text-xl focus:outline-none placeholder:opacity-30"
            style={{
              minHeight: 72,
              backgroundColor: 'var(--th-bg-input)',
              color: 'var(--th-text-primary)',
            }}
          />
          {titleError && <p className="text-red-400 text-sm">{titleError}</p>}
        </div>

        {/* What they get */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>What they get</label>
          <div className="flex flex-wrap gap-2">
            {([
              { value: 'standard',  label: 'Something from you', icon: '\u{1F381}' },
              { value: 'game-time', label: 'Game time',          icon: '\u{1F3AE}' },
            ] as const).map((opt) => {
              const selected = kind === opt.value;
              return (
                <button
                  key={opt.value}
                  onClick={() => setKind(opt.value)}
                  className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface)',
                    color: selected ? 'var(--th-accent-text)' : 'var(--th-text-muted)',
                    boxShadow: selected ? '0 0 0 2px var(--th-accent)' : undefined,
                  }}
                  aria-pressed={selected}
                >
                  <span aria-hidden="true">{opt.icon}</span>
                  {opt.label}
                </button>
              );
            })}
          </div>
          <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
            {kind === 'game-time'
              ? 'Approving this adds minutes to their Game Time. Playing them never costs points again.'
              : 'You hand this over yourself once you approve it.'}
          </p>
        </div>

        {/* Minutes granted - game-time rewards only */}
        {kind === 'game-time' && (
          <div className="flex flex-col gap-2">
            <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Minutes of game time</label>
            <div className="flex items-center gap-4">
              <button
                onClick={() => setGameMinutes((m) => Math.max(GAME_MINUTES_MIN, m - GAME_MINUTES_STEP))}
                className="rounded-2xl text-3xl font-bold active:opacity-70"
                style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
                aria-label="Fewer minutes"
              >−</button>
              <span className="text-4xl font-bold flex-1 text-center tabular-nums" style={{ color: 'var(--th-text-primary)' }}>
                {gameMinutes}
              </span>
              <button
                onClick={() => setGameMinutes((m) => Math.min(GAME_MINUTES_MAX, m + GAME_MINUTES_STEP))}
                className="rounded-2xl text-3xl font-bold active:opacity-70"
                style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
                aria-label="More minutes"
              >+</button>
            </div>
          </div>
        )}

        {/* Point cost */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Point cost</label>
          <div className="flex items-center gap-4">
            <button
              onClick={() => setPointCost((p) => Math.max(1, p - 1))}
              className="rounded-2xl text-3xl font-bold active:opacity-70"
              style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
              aria-label="Lower point cost"
            >−</button>
            <span className="text-4xl font-bold flex-1 text-center tabular-nums" style={{ color: 'var(--th-text-primary)' }}>{pointCost}</span>
            <button
              onClick={() => setPointCost((p) => p + 1)}
              className="rounded-2xl text-3xl font-bold active:opacity-70"
              style={{ minWidth: 72, minHeight: 72, backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
              aria-label="Higher point cost"
            >+</button>
          </div>
        </div>

        {/* Category */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Category</label>
          <div className="flex flex-wrap gap-2">
            {REWARD_CATEGORIES.map((c) => {
              const selected = category === c.value;
              return (
                <button
                  key={c.value}
                  onClick={() => setCategory(selected ? undefined : c.value)}
                  className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface)',
                    color: selected ? 'var(--th-accent-text)' : 'var(--th-text-muted)',
                    boxShadow: selected ? '0 0 0 2px var(--th-accent)' : undefined,
                  }}
                >
                  <span>{c.icon}</span>
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Description */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>
            Description <span style={{ color: 'var(--th-text-muted)' }}>(optional)</span>
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Weekends only, and not before homework"
            maxLength={120}
            className="rounded-2xl px-5 py-4 text-lg focus:outline-none placeholder:opacity-30"
            style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
          />
        </div>

        {/* Who can redeem this */}
        <div className="flex flex-col gap-2">
          <label className="text-base font-medium" style={{ color: 'var(--th-text-secondary)' }}>Who can redeem this</label>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setMemberIds(undefined)}
              className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
              style={{
                minHeight: 64,
                backgroundColor: !memberIds ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface)',
                color: !memberIds ? 'var(--th-accent-text)' : 'var(--th-text-muted)',
                boxShadow: !memberIds ? '0 0 0 2px var(--th-accent)' : undefined,
              }}
            >
              Everyone
            </button>
            {children.map((child) => {
              const selected = !!memberIds?.includes(child.id);
              return (
                <button
                  key={child.id}
                  onClick={() => toggleChild(child.id)}
                  className="flex items-center gap-2 rounded-2xl px-4 font-semibold text-lg transition-all active:scale-95"
                  style={{
                    minHeight: 64,
                    backgroundColor: selected ? `${child.color}33` : 'var(--th-bg-surface)',
                    color: selected ? textColorFor(child.color) : 'var(--th-text-muted)',
                    boxShadow: selected ? `0 0 0 2px ${child.color}` : undefined,
                  }}
                >
                  <span>{child.icon}</span>
                  {child.name}
                </button>
              );
            })}
          </div>
          {children.length === 0 && (
            <p className="text-base" style={{ color: 'var(--th-text-muted)' }}>No kids added yet.</p>
          )}
        </div>

        {/* Active toggle */}
        <div className="flex items-center justify-between rounded-2xl px-5" style={{ minHeight: 72, backgroundColor: 'var(--th-bg-surface)' }}>
          <p className="text-lg font-medium" style={{ color: 'var(--th-text-primary)' }}>Show to kids</p>
          <button
            onClick={() => setActive((p) => !p)}
            className="rounded-full transition-colors flex-shrink-0"
            style={{ width: 56, height: 32, backgroundColor: active ? 'var(--th-accent)' : 'var(--th-bg-surface-raised)', position: 'relative' }}
            role="switch"
            aria-checked={active}
          >
            <span
              className="absolute top-1 rounded-full bg-white transition-all duration-200"
              style={{ width: 24, height: 24, left: active ? 28 : 4 }}
            />
          </button>
        </div>
      </div>
    </div>
  );
}
