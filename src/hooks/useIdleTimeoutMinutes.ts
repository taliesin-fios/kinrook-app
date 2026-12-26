/**
 * The configured inactivity timeout, kept current.
 *
 * Reads the stored value on mount and follows every later change published
 * by saveIdleTimeoutMinutes / reloadIdleTimeoutMinutes, so a timer driven by
 * this re-arms the moment a parent changes the setting (QA H04) rather than
 * at the next restart.
 */
import { useEffect, useState } from 'react';
import {
  DEFAULT_IDLE_MINUTES, loadIdleTimeoutMinutes, onIdleTimeoutChange,
} from '../lib/idleTimeout';

export function useIdleTimeoutMinutes(): number {
  const [minutes, setMinutes] = useState(DEFAULT_IDLE_MINUTES);
  useEffect(() => {
    let changed = false;
    // Subscribed first, so a change published while the initial read is in
    // flight is not overwritten by that (older) read.
    const unsubscribe = onIdleTimeoutChange((m) => { changed = true; setMinutes(m); });
    // A database that will not open keeps the default; boot reports that
    // failure itself, so this read must not add an unhandled rejection.
    loadIdleTimeoutMinutes()
      .then((m) => { if (!changed) setMinutes(m); })
      .catch(() => {});
    return unsubscribe;
  }, []);
  return minutes;
}
