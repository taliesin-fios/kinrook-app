/**
 * A routine, collapsed into one card with its progress.
 *
 * The point is that a morning with five steps reads as one thing to get
 * through rather than five separate demands. A finished routine folds itself
 * away, which is what makes the list visibly shrink as the morning goes on -
 * so the default is expanded while there is work left, collapsed once there
 * is not.
 *
 * Owns only the header, the progress and the collapse. The member chores come
 * in as `children`, because the big and kid views draw genuinely different
 * cards and neither should be forced into the other's markup.
 */
import { useState } from 'react';
import type { Routine } from '../../types';
import { textColorFor } from '../../lib/contrast';

export function RoutineCard({
  routine, doneCount, totalCount, color, children,
}: {
  routine: Routine;
  doneCount: number;
  totalCount: number;
  /** The active child's colour, matching the rest of their screen. */
  color: string;
  children: React.ReactNode;
}) {
  const complete = totalCount > 0 && doneCount === totalCount;
  const [open, setOpen] = useState(!complete);

  return (
    <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: `${color}10` }}>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 text-left active:opacity-70"
        style={{ minHeight: 80 }}
      >
        <span className="text-3xl flex-shrink-0">{complete ? '🎉' : (routine.icon || '📋')}</span>

        <div className="flex-1 min-w-0">
          <p
            className="text-xl font-semibold truncate"
            style={{ color: complete ? '#86efac' : 'var(--th-text-primary)' }}
          >
            {routine.title}
          </p>
          {/* Dot strip - the same at-a-glance progress the day header uses. */}
          <div className="flex items-center gap-1 mt-1">
            {Array.from({ length: Math.min(totalCount, 8) }).map((_, i) => (
              <span
                key={i}
                className="rounded-full"
                style={{
                  width: 10, height: 10,
                  backgroundColor: i < doneCount ? color : 'var(--th-bg-surface-raised)',
                }}
              />
            ))}
          </div>
        </div>

        <span
          className="text-base font-bold px-3 py-1 rounded-full flex-shrink-0 tabular-nums"
          style={
            complete
              ? { color: '#16a34a', backgroundColor: '#16a34a22' }
              : { color: textColorFor(color), backgroundColor: `${color}22` }
          }
        >
          {doneCount}/{totalCount}
        </span>

        <span
          className="text-lg transition-transform duration-200 flex-shrink-0"
          style={{ color: 'var(--th-text-muted)', transform: open ? 'rotate(90deg)' : 'none' }}
          aria-hidden="true"
        >
          ›
        </span>
      </button>

      {open && <div className="px-2 pb-2 space-y-2">{children}</div>}
    </div>
  );
}
