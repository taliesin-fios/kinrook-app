/**
 * Extra credit, from the child's side.
 *
 * Two ways in, both landing in the same approval queue:
 *
 * - Claim an extra job a grown-up listed and priced in advance. Once claimed
 *   it becomes an ordinary chore on today's list, so nothing downstream needs
 *   to know it started life here.
 * - Describe something nobody listed. That one is worth nothing until a
 *   grown-up puts a number on it, which is the honest way round - the child
 *   should not be naming their own price.
 *
 * A bottom sheet rather than a route: the app has no router, and every other
 * transient surface here is a sheet.
 */
import { useState } from 'react';
import type { Chore, FamilyMember } from '../../types';
import { EXTRA_TITLE_MAX } from '../../lib/extrasPrefs';
import { textOn, textColorFor } from '../../lib/contrast';
import { useModalDialog } from '../../hooks/useModalDialog';
import { useEscapeKey } from '../../hooks/useEscapeKey';

export function ExtrasSheet({
  child, offers, canDescribe, onClaim, onDescribe, onClose,
}: {
  child: FamilyMember;
  /** Bonus jobs this child may take right now - already filtered by the caller. */
  offers: { chore: Chore; remainingToday: number }[];
  canDescribe: boolean;
  onClaim: (choreId: string) => void;
  onDescribe: (title: string) => void;
  onClose: () => void;
}) {
  const [describing, setDescribing] = useState(false);
  const [text, setText] = useState('');
  const trimmed = text.trim();
  const { titleId, dialogProps } = useModalDialog();
  useEscapeKey(onClose);

  return (
    <div
      className="fixed inset-0 flex items-end"
      style={{ zIndex: 60, backgroundColor: 'rgba(0,0,0,0.6)' }}
      onClick={onClose}
    >
      <div
        {...dialogProps}
        className="w-full rounded-t-3xl p-5 space-y-3 max-h-[85vh] overflow-y-auto"
        style={{ backgroundColor: 'var(--th-bg-surface)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p id={titleId} className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>
            🎁 Extra jobs
          </p>
          <button
            onClick={onClose}
            className="rounded-2xl px-4 font-semibold active:opacity-70"
            style={{ minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
          >
            Close
          </button>
        </div>

        {!describing && (
          <>
            <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
              Want to earn a bit more? Pick one of these.
            </p>

            {offers.length === 0 && (
              <p className="text-base py-4 text-center" style={{ color: 'var(--th-text-muted)' }}>
                No extra jobs going right now.
              </p>
            )}

            {offers.map(({ chore, remainingToday }) => (
              <button
                key={chore.id}
                onClick={() => onClaim(chore.id)}
                className="w-full flex items-center gap-4 rounded-2xl px-4 py-3 text-left active:opacity-80"
                style={{ minHeight: 80, backgroundColor: `${child.color}15` }}
              >
                <span className="text-3xl flex-shrink-0">{chore.icon || '🎁'}</span>
                <div className="flex-1 min-w-0">
                  <span className="text-xl font-medium" style={{ color: 'var(--th-text-primary)' }}>
                    {chore.title}
                  </span>
                  {remainingToday > 1 && (
                    <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>
                      {remainingToday} left today
                    </p>
                  )}
                </div>
                <span
                  className="text-base font-bold px-3 py-1 rounded-full flex-shrink-0"
                  style={{ color: textColorFor(child.color), backgroundColor: `${child.color}22` }}
                >
                  ⭐ {chore.points}
                </span>
              </button>
            ))}

            {canDescribe && (
              <button
                onClick={() => setDescribing(true)}
                className="w-full flex items-center gap-3 rounded-2xl px-4 mt-2 border-2 border-dashed active:opacity-70"
                style={{ minHeight: 80, borderColor: 'var(--th-border-strong)', color: 'var(--th-text-secondary)' }}
              >
                <span className="text-3xl">✨</span>
                <span className="text-lg font-semibold text-left">
                  I did something else
                </span>
              </button>
            )}
          </>
        )}

        {describing && (
          <>
            <p className="text-base" style={{ color: 'var(--th-text-secondary)' }}>
              What did you do? A grown-up will decide what it&apos;s worth.
            </p>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, EXTRA_TITLE_MAX))}
              placeholder="e.g. I weeded the whole garden"
              rows={3}
              autoFocus
              className="w-full rounded-2xl px-4 py-3 text-lg resize-none focus:outline-none"
              style={{
                backgroundColor: 'var(--th-bg-surface-raised)',
                color: 'var(--th-text-primary)',
                border: '1px solid var(--th-border)',
              }}
            />
            <p className="text-sm text-right" style={{ color: 'var(--th-text-muted)' }}>
              {text.length}/{EXTRA_TITLE_MAX}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => { setDescribing(false); setText(''); }}
                className="flex-1 rounded-2xl font-semibold active:opacity-70"
                style={{ minHeight: 64, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-secondary)' }}
              >
                Back
              </button>
              <button
                onClick={() => onDescribe(trimmed)}
                disabled={!trimmed}
                className="flex-1 rounded-2xl font-bold active:opacity-80 disabled:opacity-40"
                style={{ minHeight: 64, backgroundColor: child.color, color: textOn(child.color) }}
              >
                Send it
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
