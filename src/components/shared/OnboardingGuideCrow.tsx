interface Props {
  message: string;
  onDismiss: () => void;
}

/**
 * A small, friendly, dismissible tip that "flies in" during onboarding to
 * point out something useful (currently: icon/color pickers can be tapped
 * and changed anytime). Rendered inline in normal document flow rather than
 * absolutely positioned, so it can never clip or overlap a control on a
 * narrow phone screen -- it just pushes the layout down slightly.
 */
export function OnboardingGuideCrow({ message, onDismiss }: Props) {
  return (
    <div
      className="crow-guide-enter flex items-center gap-3 rounded-2xl px-4 py-3"
      style={{ backgroundColor: 'var(--th-accent-subtle)', border: '1px solid var(--th-accent)' }}
    >
      <span
        className="crow-guide-idle text-4xl flex-shrink-0 select-none"
        style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.25))' }}
        aria-hidden="true"
      >
        🐦‍⬛
      </span>
      <p className="flex-1 text-sm font-medium" style={{ color: 'var(--th-text-primary)' }}>
        {message}
      </p>
      <button
        onClick={onDismiss}
        className="flex-shrink-0 flex items-center justify-center rounded-full text-sm active:opacity-60"
        style={{ width: 32, height: 32, minWidth: 32, minHeight: 32, color: 'var(--th-text-muted)' }}
        aria-label="Dismiss tip"
      >
        ✕
      </button>
    </div>
  );
}
