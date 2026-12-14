/**
 * NotificationCenter - ambient kiosk reminders.
 *
 * Watches the family's events and, when a timed event is about to start
 * (within NOTIFICATION_LEAD_MS), plays a chime and shows a dismissible toast
 * in the top-right corner.  Each event fires at most once per browser session.
 *
 * Rendered only when notifications are enabled (Admin → Display toggle).
 */
import { useEffect, useRef, useState } from 'react';
import type { Event, FamilyMember } from '../../types';
import { playChime } from '../../lib/sound';
import { NOTIFICATION_LEAD_MS } from '../../lib/notificationPrefs';
import { memberIcons } from '../../lib/utils';

const NOTIFIED_SESSION_KEY = 'kinrook:notified-events';

/** Read the persisted set of already-notified event IDs from sessionStorage. */
function loadNotifiedSet(): Set<string> {
  try {
    const raw = sessionStorage.getItem(NOTIFIED_SESSION_KEY);
    return raw ? new Set<string>(JSON.parse(raw) as string[]) : new Set();
  } catch {
    return new Set();
  }
}

/** Persist a newly-notified event ID so remounts don't re-fire it. */
function persistNotified(id: string): void {
  try {
    const set = loadNotifiedSet();
    set.add(id);
    sessionStorage.setItem(NOTIFIED_SESSION_KEY, JSON.stringify([...set]));
  } catch {
    // sessionStorage may be unavailable in some kiosk / private-browsing configs
  }
}

interface Toast {
  id: string;
  title: string;
  mins: number;
  icons: string;
}

export function NotificationCenter({ events, members }: { events: Event[]; members: FamilyMember[] }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  // Seed from sessionStorage so remounts (e.g. parent opened admin and came back)
  // don't re-fire chimes for events that already notified this session.
  const notified = useRef<Set<string>>(loadNotifiedSet());

  // Track auto-dismiss timers so we can clear them on unmount and avoid
  // setState-after-unmount warnings.
  const dismissTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Clear all pending dismiss timers on unmount.
  // Capture the Map ref value in a local variable so the cleanup closure
  // refers to a stable object (satisfies react-hooks/exhaustive-deps).
  useEffect(() => {
    const timers = dismissTimers.current;
    return () => {
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    function scan() {
      const now  = Date.now();
      const soon = now + NOTIFICATION_LEAD_MS;
      for (const ev of events) {
        if (ev.allDay) continue;
        const t = new Date(ev.start).getTime();
        if (t >= now && t <= soon && !notified.current.has(ev.id)) {
          notified.current.add(ev.id);
          persistNotified(ev.id);
          const mins = Math.max(1, Math.round((t - now) / 60_000));
          const toast: Toast = { id: ev.id, title: ev.title, mins, icons: memberIcons(ev.memberIds, members) };
          // Cap visible toasts - a bulk calendar import can put many events in
          // the reminder window at once; keep only the most recent few.
          setToasts((prev) => [...prev, toast].slice(-4));
          playChime();
          // Auto-dismiss after 12 s - store the timer ID so it can be cleared on unmount
          const timerId = setTimeout(() => {
            setToasts((prev) => prev.filter((x) => x.id !== ev.id));
            dismissTimers.current.delete(ev.id);
          }, 12_000);
          dismissTimers.current.set(ev.id, timerId);
        }
      }
    }

    scan(); // immediate pass
    const id = setInterval(scan, 30_000);
    return () => clearInterval(id);
  }, [events, members]);

  function dismiss(id: string) {
    // Cancel the pending auto-dismiss timer for this toast
    const timerId = dismissTimers.current.get(id);
    if (timerId !== undefined) {
      clearTimeout(timerId);
      dismissTimers.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  if (toasts.length === 0) return null;

  return (
    <div className="fixed z-[60] flex flex-col gap-2 max-w-xs w-full pointer-events-none" style={{ top: 'max(1rem, env(safe-area-inset-top, 1rem))', right: 'max(1rem, env(safe-area-inset-right, 1rem))' }}>
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className="pointer-events-auto w-full text-left rounded-2xl px-4 py-3 shadow-lg flex items-start gap-3 active:opacity-80"
          style={{
            backgroundColor: 'var(--th-bg-surface-raised)',
            border: '1px solid var(--th-accent)',
            animation: 'badge-pop 0.3s ease-out',
          }}
          aria-label={`${t.title} starting soon`}
        >
          <span className="text-2xl flex-shrink-0">🔔</span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--th-accent-text)' }}>
              Starting in {t.mins} min{t.mins !== 1 ? 's' : ''}
            </p>
            <p className="text-base font-semibold leading-tight truncate" style={{ color: 'var(--th-text-primary)' }}>
              {t.title}
            </p>
            {t.icons && <p className="text-sm mt-0.5">{t.icons}</p>}
          </div>
        </button>
      ))}
    </div>
  );
}
