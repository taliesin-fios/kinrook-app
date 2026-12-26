/**
 * Running game sessions, shown on the shared family display.
 *
 * This is not a duplicate of the child's card - it is the only place the
 * countdown is visible for most of its life. The kiosk returns to the family
 * screen after a few minutes of no interaction, and a child playing on a
 * console generates no interaction at all, so by the time anyone looks up the
 * child's own screen is long gone.
 *
 * It shows every child with a session running, so a grown-up walking past can
 * see at a glance who is playing and how long they have left.
 */
import { useMemo } from 'react';
import { useGameTimeStore } from '../../store/gameTimeStore';
import { useNowTick } from '../../hooks/useNowTick';
import { advance, formatRemaining, isLive } from '../../lib/gameTime/session';
import type { FamilyMember } from '../../types';
import { textColorFor } from '../../lib/contrast';

export function ActiveSessionBanner({ members }: { members: FamilyMember[] }) {
  const sessions = useGameTimeStore((s) => s.sessions);
  const gameTimeEnabled = useGameTimeStore((s) => s.gameTimeEnabled);

  const liveSessions = useMemo(() => sessions.filter(isLive), [sessions]);
  const anyRunning = liveSessions.some((s) => s.status === 'active');
  const now = useNowTick(anyRunning);

  if (!gameTimeEnabled || liveSessions.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-3">
      {liveSessions.map((session) => {
        const member = members.find((m) => m.id === session.memberId);
        if (!member) return null;
        // Recomputed from the stored stamps every render; `now` only decides
        // how often that happens.
        const shown = now ? advance(session, now) : session;
        const paused = shown.status === 'paused';

        return (
          <div
            key={session.id}
            className="flex items-center gap-3 rounded-2xl px-4 py-3"
            style={{
              backgroundColor: `${member.color}1f`,
              boxShadow: `0 0 0 2px ${member.color}55`,
              opacity: paused ? 0.6 : 1,
            }}
          >
            <span className="text-2xl leading-none" aria-hidden="true">{member.icon}</span>
            <div className="flex flex-col">
              <span className="text-sm font-semibold" style={{ color: 'var(--th-text-secondary)' }}>
                {member.name} · {paused ? 'paused' : 'game time'}
              </span>
              <span
                className="text-2xl font-bold tabular-nums leading-none"
                style={{ color: textColorFor(member.color) }}
                aria-label={`${member.name} has ${formatRemaining(shown)} of game time left`}
              >
                {formatRemaining(shown)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
