import { useEffect, useState } from 'react';
import { subscribeAnnouncements } from '../../lib/announce';

/** Always-mounted polite live region; see lib/announce.ts. */
export function LiveAnnouncer() {
  const [message, setMessage] = useState('');
  useEffect(() => subscribeAnnouncements(setMessage), []);
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="live-announcer">
      {message}
    </div>
  );
}
