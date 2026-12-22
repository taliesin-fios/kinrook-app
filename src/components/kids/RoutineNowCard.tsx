/**
 * The top of a child's chore screen while a routine's time window is open:
 * what is happening, what to do next, how long is left, what to bring, and
 * the next event (Checkpoint 3).
 *
 * All three ages read one RoutineNow (lib/routineSchedule.ts); only the
 * drawing differs:
 * - Little (3-5): picture first, "First … then …", read-aloud, no numbers.
 * - Kid (6-9): short label, stars, one obvious Done button, minutes left.
 * - Big (10+): the remaining agenda with points, and time cues.
 *
 * "Done" calls the screen's own tap handler with the chore instance, so a
 * routine step is the same single completion as tapping the chore card.
 */
import { useEffect, useRef, useState } from 'react';
import type { AgeGroup, Chore, ChoreInstance } from '../../types';
import { formatMinutes, type RoutineNow } from '../../lib/routineSchedule';
import { speak } from '../../lib/speech';
import { describeInstance } from '../../lib/choreStatus';
import { textOn } from '../../lib/contrast';

interface Props {
  now: RoutineNow;
  ageGroup: AgeGroup;
  chores: Chore[];
  color: string;
  onDo: (inst: ChoreInstance) => void;
}

function choreOf(chores: Chore[], inst: ChoreInstance | null): Chore | undefined {
  return inst ? chores.find((c) => c.id === inst.choreId) : undefined;
}

function titleOf(chores: Chore[], inst: ChoreInstance | null): string {
  return inst?.choreTitle ?? choreOf(chores, inst)?.title ?? 'Next step';
}

/**
 * After a tap the button stays where it is and now points at the next step,
 * so a quick second tap (or a small child's double tap) would complete that
 * step too, and the undo toast would only offer the second. Hold it briefly.
 */
export const ROUTINE_TAP_COOLDOWN_MS = 1500;

export function RoutineNowCard({ now, ageGroup, chores, color, onDo }: Props) {
  const [cooling, setCooling] = useState(false);
  const coolTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (coolTimer.current) clearTimeout(coolTimer.current); }, []);
  function tap(inst: ChoreInstance) {
    if (cooling) return;
    setCooling(true);
    if (coolTimer.current) clearTimeout(coolTimer.current);
    coolTimer.current = setTimeout(() => { coolTimer.current = null; setCooling(false); }, ROUTINE_TAP_COOLDOWN_MS);
    onDo(inst);
  }

  const { routine, next, then, doneCount, totalCount, minutesLeft, bringItems, upcoming } = now;
  const nextTitle = titleOf(chores, next);
  const nextIcon = choreOf(chores, next)?.icon || '✅';
  const thenTitle = then ? titleOf(chores, then) : null;
  const allDone = next === null;
  const nextPoints = next ? describeInstance(next, chores).points : 0;

  const heading = (
    <div className="flex items-center gap-3">
      <span className="text-4xl" aria-hidden="true">{routine.icon || '📋'}</span>
      <div className="flex-1 min-w-0">
        <h2 className="text-xl font-bold truncate" style={{ color: 'var(--th-text-primary)' }}>
          {routine.title}
        </h2>
        {ageGroup !== 'little' && (
          <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }} data-testid="routine-time-left">
            {allDone ? 'All done' : `${formatMinutes(minutesLeft)} left`}
            {' · '}{doneCount} of {totalCount} done
          </p>
        )}
      </div>
    </div>
  );

  const bring = bringItems.length > 0 && (
    <div data-testid="routine-bring">
      <p className="text-sm font-semibold" style={{ color: 'var(--th-text-secondary)' }}>
        <span aria-hidden="true">🎒 </span>Bring with you
      </p>
      <ul className="flex flex-wrap gap-2 mt-1">
        {bringItems.map((item) => (
          <li key={item} className="rounded-full px-3 py-1 text-base"
            style={{ backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );

  const event = upcoming && (
    <p className="text-base" style={{ color: 'var(--th-text-secondary)' }} data-testid="routine-next-event">
      <span aria-hidden="true">📅 </span>{upcoming.event.title}{ageGroup === 'little' ? ' soon' : ` in ${formatMinutes(upcoming.minutesUntil)}`}
    </p>
  );

  const doneButton = (label: string) => next && (
    <button
      type="button"
      onClick={() => tap(next)}
      disabled={cooling}
      className={`rounded-2xl px-6 font-bold active:opacity-80 disabled:opacity-60 ${ageGroup === 'little' ? 'flex-1 text-2xl' : 'flex-shrink-0 text-lg'}`}
      style={{ minHeight: ageGroup === 'little' ? 88 : 64, minWidth: 88, backgroundColor: color, color: textOn(color) }}
      aria-label={`${label}: ${nextTitle}`}
    >
      {label}
    </button>
  );

  return (
    <section
      aria-label={`${routine.title} routine`}
      data-testid="routine-now"
      data-age={ageGroup}
      className="rounded-3xl p-4 space-y-3"
      style={{ backgroundColor: `${color}18`, border: `2px solid ${color}55` }}
    >
      {heading}

      {allDone ? (
        <p className="text-lg font-semibold" style={{ color }} data-testid="routine-all-done">
          <span aria-hidden="true">🎉 </span>{routine.title} done!
        </p>
      ) : ageGroup === 'little' ? (
        <div className="space-y-3">
          <div className="flex items-center gap-4">
            <span className="text-7xl" aria-hidden="true">{nextIcon}</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold uppercase tracking-wide" style={{ color: 'var(--th-text-muted)' }}>First</p>
              <p className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{nextTitle}</p>
              {thenTitle && (
                <p className="text-lg" style={{ color: 'var(--th-text-secondary)' }} data-testid="routine-then">
                  Then: {thenTitle}
                </p>
              )}
            </div>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => speak(thenTitle ? `First, ${nextTitle}. Then, ${thenTitle}.` : `Now, ${nextTitle}.`)}
              className="rounded-2xl text-3xl active:opacity-70"
              style={{ minWidth: 88, minHeight: 88, backgroundColor: 'var(--th-bg-surface-raised)' }}
              aria-label={`Read aloud: ${nextTitle}`}
            >🔊</button>
            <div className="flex-1 flex">{doneButton('I did it!')}</div>
          </div>
        </div>
      ) : ageGroup === 'kid' ? (
        <div className="flex items-center gap-3">
          <span className="text-5xl" aria-hidden="true">{nextIcon}</span>
          <div className="flex-1 min-w-0">
            <p className="text-sm" style={{ color: 'var(--th-text-muted)' }}>Next</p>
            {/* Wraps rather than truncates: "Get dre…" is no use to a 7-year-old. */}
            <p className="text-xl font-bold break-words leading-tight" style={{ color: 'var(--th-text-primary)' }}>{nextTitle}</p>
            <p className="text-base">
              <span aria-hidden="true">{'⭐'.repeat(Math.min(5, Math.max(1, nextPoints)))}</span>
              <span className="sr-only">{`${nextPoints} ${nextPoints === 1 ? 'star' : 'stars'}`}</span>
            </p>
          </div>
          {doneButton('Done')}
        </div>
      ) : (
        <div className="space-y-2">
          <ol className="space-y-1" data-testid="routine-agenda">
            {now.steps.map((inst) => {
              const view = describeInstance(inst, chores);
              const finished = view.bucket !== 'todo';
              return (
                <li key={inst.id} className="flex items-center gap-2 text-base"
                  style={{ color: finished ? 'var(--th-text-muted)' : 'var(--th-text-primary)' }}>
                  <span aria-hidden="true">{finished ? '✓' : inst === next ? '▶' : '•'}</span>
                  <span className={finished ? 'line-through' : inst === next ? 'font-bold' : ''}>
                    {titleOf(chores, inst)}
                  </span>
                  <span className="ml-auto tabular-nums text-sm" style={{ color: 'var(--th-text-muted)' }}>
                    {view.points} pt{view.points === 1 ? '' : 's'}
                  </span>
                  {finished && <span className="sr-only">(done)</span>}
                </li>
              );
            })}
          </ol>
          <div className="flex justify-end">{doneButton('Done')}</div>
        </div>
      )}

      {event}
      {bring}
    </section>
  );
}
