/**
 * ParentGate - wraps PinGate with the "no PIN set yet" case handled correctly.
 *
 * Bug this fixes: onboarding lets a parent skip PIN setup. Every call site that
 * showed <PinGate> unconditionally defaulted to 'verify' mode, and verifyPin()
 * always returns false when no PIN is stored - so a parent who skipped setup
 * could never unlock Admin again. ParentGate checks hasPinSet() first and opens
 * PinGate in 'change' (create-then-confirm) mode when none exists, then treats
 * a freshly-created PIN the same as a successful unlock.
 *
 * Only where `allowSetup` is set - the family screen. From a child's own
 * screen a missing PIN is explained, not offered: otherwise whichever child
 * tapped the lock first would choose the PIN and own the settings (deep
 * audit H8).
 */
import { useEffect, useRef, useState } from 'react';
import { useFocusTrap } from '../../hooks/useModalDialog';
import { PinGate } from './PinGate';
import { hasPinSet } from '../../store/familyStore';

interface Props {
  onUnlock: () => void;
  onCancel: () => void;
  /** Offer to create a PIN when none exists. The family screen only. */
  allowSetup?: boolean;
}

export function ParentGate({ onUnlock, onCancel, allowSetup = false }: Props) {
  const [checking, setChecking] = useState(true);
  const [pinExists, setPinExists] = useState(true);
  const noPinRef = useRef<HTMLDivElement>(null);
  useFocusTrap(noPinRef, !checking && !pinExists && !allowSetup);

  useEffect(() => {
    let cancelled = false;
    hasPinSet()
      .then((exists) => {
        if (!cancelled) { setPinExists(exists); setChecking(false); }
      })
      .catch((err) => {
        // IndexedDB/crypto unavailable - fail safe to 'verify' mode rather than
        // silently granting access; the user can retry or cancel.
        console.warn('hasPinSet() check failed, defaulting to verify mode:', err);
        if (!cancelled) { setPinExists(true); setChecking(false); }
      });
    return () => { cancelled = true; };
  }, []);

  if (checking) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
        <p className="text-lg" style={{ color: 'var(--th-text-secondary)' }}>Checking…</p>
      </div>
    );
  }

  if (!pinExists && !allowSetup) {
    return (
      <div ref={noPinRef} tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="No family PIN yet">
        <div className="w-full max-w-xs mx-4 flex flex-col items-center gap-5 text-center">
          <div className="text-4xl">🔒</div>
          <h2 className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>No family PIN yet</h2>
          <p className="text-lg" style={{ color: 'var(--th-text-secondary)' }}>
            A grown-up can set one from the family screen: go back to &quot;Who&apos;s home?&quot; and tap the lock there.
          </p>
          <button
            onClick={onCancel}
            className="text-lg py-3 px-6 rounded-xl active:opacity-70"
            style={{ minHeight: 64, color: 'var(--th-text-secondary)' }}
          >
            OK
          </button>
        </div>
      </div>
    );
  }

  if (!pinExists) {
    // First-time setup: create + confirm, then unlock - same effect as a
    // successful verify, and correctly shows "Create PIN" rather than the
    // "New PIN" copy used when an already-unlocked parent replaces an
    // existing PIN (AdminScreen's Change Parent PIN flow uses 'change').
    return (
      <PinGate
        initialMode="setup"
        onUnlock={onUnlock}
        onCancel={onCancel}
      />
    );
  }

  return (
    <PinGate
      initialMode="verify"
      onUnlock={onUnlock}
      onCancel={onCancel}
    />
  );
}
