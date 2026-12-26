/**
 * The one place a failed save is shown (CODE_HEALTH_AUDIT.md C24). Mounted
 * once at the root, outside every screen, so it shows on the family screen,
 * a child's screen and Admin alike. It stays until someone answers it: a
 * message that faded on its own could be missed by the child who tapped.
 */
import { useState } from 'react';
import { useSaveStatusStore, clearSaveFailure, reportSaveFailure } from '../../lib/saveStatus';

export function SaveFailureToast() {
  const failure = useSaveStatusStore((s) => s.failure);
  const [retrying, setRetrying] = useState(false);
  if (!failure) return null;

  async function handleRetry() {
    if (!failure?.retry) return;
    setRetrying(true);
    clearSaveFailure();
    try {
      await failure.retry();
    } catch (err) {
      reportSaveFailure(err, failure.retry);
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[90] w-full max-w-md px-4">
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-2xl px-5 py-4 shadow-xl"
        style={{ backgroundColor: 'rgba(127,29,29,0.95)', border: '1px solid #dc2626', color: '#fee2e2' }}
      >
        <p className="text-lg font-medium">⚠️ {failure.message}</p>
        <div className="flex gap-3">
          {failure.retry && (
            <button
              type="button"
              onClick={handleRetry}
              disabled={retrying}
              className="flex-1 rounded-xl font-semibold active:opacity-80"
              style={{ minHeight: 56, backgroundColor: '#fee2e2', color: '#7f1d1d' }}
            >
              Try again
            </button>
          )}
          <button
            type="button"
            onClick={clearSaveFailure}
            className="flex-1 rounded-xl font-semibold active:opacity-80"
            style={{ minHeight: 56, backgroundColor: 'rgba(0,0,0,0.25)', color: '#fee2e2' }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
