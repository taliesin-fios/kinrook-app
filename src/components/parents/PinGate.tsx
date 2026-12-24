/**
 * PinGate - 4-digit PIN overlay for parent mode.
 * PIN is stored as SHA-256 hash in IndexedDB. See PinGateProps.initialMode
 * below for the three ways this can be shown.
 *
 * Wrong guesses lock the pad for a while, and a forgotten PIN is reset with
 * the recovery code shown whenever a PIN is set - see src/lib/pinSecurity.ts.
 * The physical keyboard types digits too, for the Windows desktop app.
 */
import { useState, useCallback, useEffect, useRef } from 'react';
import { useFocusTrap } from '../../hooks/useModalDialog';
import { useFamilyStore, verifyPin } from '../../store/familyStore';
import {
  checkRecoveryCode, clearPinFailures, formatRecoveryCode, generateRecoveryCode,
  hasRecoveryCode, pinLockRemainingMs, recordPinFailure, saveRecoveryCode, setPinWithRecovery,
} from '../../lib/pinSecurity';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'] as const;
const PIN_LENGTH = 4;

type InternalMode = 'verify' | 'create' | 'confirm' | 'recover' | 'code';

interface PinGateProps {
  /**
   * 'verify' - default; check entered PIN against stored hash.
   * 'change'  - create-then-confirm for an ALREADY-unlocked parent replacing
   *             their existing PIN (AdminScreen → Security → Change Parent PIN).
   *             Does not call unlockParent() - the parent is already in.
   * 'setup'   - create-then-confirm for a parent who has NEVER set a PIN yet
   *             (they skipped it during onboarding). Functions like a
   *             successful 'verify': calls unlockParent() and onUnlock, since
   *             there is nothing to "confirm against" - creating the PIN IS
   *             the proof of intent to enter parent mode.
   */
  initialMode?: 'verify' | 'change' | 'setup';
  onUnlock?: () => void;
  onPinChanged?: () => void;
  onCancel?: () => void;
}

function countdown(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function PinGate({ initialMode = 'verify', onUnlock, onPinChanged, onCancel }: PinGateProps) {
  const unlockParent = useFamilyStore((s) => s.unlockParent);

  const startMode: InternalMode = initialMode === 'verify' ? 'verify' : 'create';
  const [mode, setMode] = useState<InternalMode>(startMode);
  const [pin, setPin] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [lockedMs, setLockedMs] = useState(0);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [newCode, setNewCode] = useState('');
  /** Set when the code screen is shown after an ordinary unlock (first code for an older PIN). */
  const [codeIsFirst, setCodeIsFirst] = useState(false);

  const locked = lockedMs > 0;

  // Read the lock on open, and count it down once a second while it holds.
  useEffect(() => {
    let cancelled = false;
    pinLockRemainingMs().then((ms) => { if (!cancelled) setLockedMs(ms); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!locked) return;
    const id = setInterval(() => setLockedMs((ms) => Math.max(0, ms - 1000)), 1000);
    return () => clearInterval(id);
  }, [locked]);

  // The shake resets after 500 ms. The timer is cleared on unmount: a wrong
  // PIN followed by closing the pad within half a second otherwise set state
  // on an unmounted component (and, in tests, after the DOM was torn down).
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef);
  const shakeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (shakeTimer.current) clearTimeout(shakeTimer.current); }, []);

  const triggerError = useCallback((msg: string) => {
    setError(msg);
    setShake(true);
    setPin('');
    if (shakeTimer.current) clearTimeout(shakeTimer.current);
    shakeTimer.current = setTimeout(() => setShake(false), 500);
  }, []);

  /**
   * Re-read the stored lock right before checking a guess. The lock is set
   * by whichever pad saw the failures, so a pad that opened before then -
   * in another tab or window - must not go on checking guesses on the
   * strength of the state it read when it opened. Returns true when locked.
   */
  const lockedNow = useCallback(async (): Promise<boolean> => {
    const remaining = await pinLockRemainingMs();
    if (remaining <= 0) return false;
    setLockedMs(remaining);
    setPin('');
    return true;
  }, []);

  /** Count a wrong guess; returns the message to show. */
  const fail = useCallback(async (wrongMsg: string) => {
    const delay = await recordPinFailure();
    if (delay > 0) {
      setLockedMs(delay);
      return `Too many tries. The pad is locked for ${countdown(delay)}.`;
    }
    return wrongMsg;
  }, []);

  const finish = useCallback(() => {
    if (initialMode === 'change') {
      onPinChanged?.();
    } else {
      unlockParent();
      onUnlock?.();
    }
  }, [initialMode, onPinChanged, onUnlock, unlockParent]);

  const handleDigit = useCallback(
    async (digit: string) => {
      if (mode === 'recover' || mode === 'code') return;
      if (digit === '⌫') {
        setPin((p) => p.slice(0, -1));
        setError('');
        return;
      }
      if (locked || pin.length >= PIN_LENGTH) return;

      const next = pin + digit;
      setPin(next);
      setError('');

      if (next.length < PIN_LENGTH) return;

      try {
        if (mode === 'verify') {
          if (await lockedNow()) return;
          const ok = await verifyPin(next);
          if (ok) {
            await clearPinFailures();
            // A PIN set before recovery codes existed gets its code now,
            // so every family ends up with a way back in.
            if (!(await hasRecoveryCode())) {
              const code = generateRecoveryCode();
              await saveRecoveryCode(code);
              setNewCode(code);
              setCodeIsFirst(true);
              setMode('code');
              return;
            }
            unlockParent();
            onUnlock?.();
          } else {
            triggerError(await fail('Incorrect PIN. Try again.'));
          }
        } else if (mode === 'create') {
          setFirstPin(next);
          setPin('');
          setMode('confirm');
        } else if (mode === 'confirm') {
          if (next === firstPin) {
            setNewCode(await setPinWithRecovery(next));
            setCodeIsFirst(false);
            setMode('code');
          } else {
            setFirstPin('');
            setMode('create');
            triggerError("PINs didn't match. Start again.");
          }
        }
      } catch (err) {
        // e.g. crypto.subtle missing on an insecure origin, or IndexedDB
        // failure - without this the pad silently stops accepting digits
        triggerError(err instanceof Error ? err.message : 'PIN check failed. Try again.');
      }
    },
    [pin, mode, firstPin, locked, unlockParent, onUnlock, triggerError, fail, lockedNow]
  );

  // Physical keyboard: digits and Backspace, never Escape (a keypress should
  // not dismiss a security gate - see useEscapeKey).
  const digitRef = useRef(handleDigit);
  useEffect(() => { digitRef.current = handleDigit; }, [handleDigit]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); void digitRef.current(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); void digitRef.current('⌫'); }
    };
    if (mode === 'recover' || mode === 'code') return;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  async function submitRecovery() {
    if (locked || !recoveryInput.trim()) return;
    try {
      if (await lockedNow()) return;
      if (await checkRecoveryCode(recoveryInput)) {
        await clearPinFailures();
        setRecoveryInput('');
        setError('');
        setMode('create');
      } else {
        setError(await fail("That code doesn't match. Check it and try again."));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the code. Try again.');
    }
  }

  const title =
    mode === 'verify' ? 'Family PIN'
    : mode === 'recover' ? 'Forgot the PIN?'
    : mode === 'code' ? 'Your recovery code'
    : mode === 'create' ? (initialMode === 'change' ? 'New PIN' : 'Create PIN')
    : 'Confirm PIN';

  const subtitle =
    mode === 'verify' ? 'Enter your PIN to continue'
    : mode === 'recover' ? 'Enter the recovery code you wrote down when the PIN was set.'
    : mode === 'code' ? (codeIsFirst
        ? 'New: if the PIN is ever forgotten, this code resets it. Write it down and keep it somewhere safe.'
        : 'If the PIN is ever forgotten, this code resets it. Write it down and keep it somewhere safe - it will not be shown again.')
    : mode === 'create' ? 'Choose a 4-digit PIN'
    : 'Enter the PIN again to confirm';

  const lockMessage = locked ? `Too many tries. Try again in ${countdown(lockedMs)}.` : '';

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-xs mx-4 flex flex-col items-center gap-6">
        <div className="text-center">
          <div className="text-4xl mb-2">{mode === 'code' ? '🔑' : '🔒'}</div>
          <h2 className="text-2xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{title}</h2>
          <p className="text-lg mt-1" style={{ color: 'var(--th-text-secondary)' }}>{subtitle}</p>
        </div>

        {mode === 'code' ? (
          <>
            <p
              className="text-3xl font-bold tracking-widest font-mono select-all text-center rounded-2xl px-4 py-4 w-full"
              style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
              aria-label={`Recovery code ${newCode.split('').join(' ')}`}
            >
              {formatRecoveryCode(newCode)}
            </p>
            <button
              onClick={finish}
              className="w-full rounded-2xl text-lg font-semibold active:opacity-80"
              style={{ minHeight: 64, backgroundColor: 'var(--th-accent)', color: 'var(--th-text-primary)' }}
            >
              I&apos;ve written it down
            </button>
          </>
        ) : mode === 'recover' ? (
          <>
            <input
              type="text"
              value={recoveryInput}
              onChange={(e) => { setRecoveryInput(e.target.value); setError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitRecovery(); }}
              autoFocus
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXX-XXXX-XX"
              aria-label="Recovery code"
              className="w-full rounded-2xl px-5 py-4 text-2xl font-mono tracking-widest text-center focus:outline-none"
              style={{ minHeight: 72, backgroundColor: 'var(--th-bg-input)', color: 'var(--th-text-primary)' }}
            />
            <p className="text-red-400 text-base min-h-[1.5rem] text-center font-medium" role="alert">
              {lockMessage || error}
            </p>
            <button
              onClick={() => void submitRecovery()}
              disabled={locked || !recoveryInput.trim()}
              className="w-full rounded-2xl text-lg font-semibold active:opacity-80 disabled:opacity-40"
              style={{ minHeight: 64, backgroundColor: 'var(--th-accent)', color: 'var(--th-text-primary)' }}
            >
              Reset the PIN
            </button>
            <p className="text-sm text-center" style={{ color: 'var(--th-text-muted)' }}>
              Lost the code too? Reinstall KinRook (or clear its site data), set it up again, then restore your latest backup from Settings, Data & Advanced.
            </p>
            <button
              onClick={() => { setMode('verify'); setError(''); setRecoveryInput(''); }}
              className="text-lg py-3 px-6 rounded-xl active:opacity-70"
              style={{ minHeight: 64, color: 'var(--th-text-secondary)' }}
            >
              Back
            </button>
          </>
        ) : (
          <>
            {/* Dots */}
            <div className={shake ? 'flex gap-4 animate-[wiggle_0.4s_ease-in-out]' : 'flex gap-4'}>
              {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                <div
                  key={i}
                  className="w-5 h-5 rounded-full border-2 transition-colors duration-100"
                  style={{
                    backgroundColor: i < pin.length ? 'var(--th-accent)' : 'transparent',
                    borderColor: i < pin.length ? 'var(--th-accent)' : 'var(--th-text-muted)',
                  }}
                />
              ))}
            </div>

            <p className="text-red-400 text-base min-h-[1.5rem] text-center font-medium" role="alert">
              {lockMessage || error}
            </p>

            {/* Keypad */}
            <div className="grid grid-cols-3 gap-3 w-full">
              {DIGITS.map((d, i) => {
                if (d === '') return <div key={i} />;
                return (
                  <button
                    key={i}
                    onClick={() => handleDigit(d)}
                    disabled={d !== '⌫' && (locked || pin.length >= PIN_LENGTH)}
                    className="flex items-center justify-center rounded-2xl text-2xl font-semibold transition-all duration-100 active:scale-95 active:opacity-70 disabled:opacity-30 focus:outline-none focus-visible:ring-2"
                    style={{
                      minHeight: 72,
                      minWidth: 72,
                      backgroundColor: 'var(--th-bg-surface)',
                      color: 'var(--th-text-primary)',
                    }}
                    aria-label={d === '⌫' ? 'Delete' : d}
                  >
                    {d}
                  </button>
                );
              })}
            </div>

            {mode === 'verify' && (
              <button
                onClick={() => { setMode('recover'); setPin(''); setError(''); }}
                className="text-base font-medium active:opacity-70"
                style={{ minHeight: 44, color: 'var(--th-text-secondary)' }}
              >
                Forgot PIN?
              </button>
            )}
          </>
        )}

        {onCancel && mode !== 'code' && (
          <button
            onClick={onCancel}
            className="text-lg py-3 px-6 rounded-xl active:opacity-70 transition-colors"
            style={{ minHeight: 64, color: 'var(--th-text-secondary)' }}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
