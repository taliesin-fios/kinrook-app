/**
 * Keeps a render crash inside the part of the screen that crashed
 * (CODE_HEALTH_AUDIT.md C25). The root boundary in main.tsx used to be the
 * only one, so a bug in one Admin section replaced the whole kiosk with the
 * error screen and a Reload button.
 *
 * Used around each Admin section (via SettingsSection), around Admin as a
 * whole, and around each child tab. `onClose` is where "Close" goes - back to
 * the family screen, normally; without it only "Try again" is offered.
 */
import { Component, type ReactNode } from 'react';
import { KinRookLogo } from './KinRookLogo';

interface Props {
  /** What the family would call this part of the screen: "Settings", "Chores". */
  label: string;
  onClose?: () => void;
  /** For something that covers the whole screen (Admin): the fallback does too. */
  fullScreen?: boolean;
  children: ReactNode;
}

export class SectionErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`${this.props.label} crashed:`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { label, onClose, fullScreen } = this.props;
    const card = (
      <div
        role="alert"
        className="flex flex-col items-center gap-3 rounded-2xl px-5 py-6 text-center"
        style={{ backgroundColor: 'var(--th-bg-surface)', color: 'var(--th-text-primary)' }}
      >
        <KinRookLogo size={44} />
        <p className="text-lg font-medium">KinRook couldn&apos;t show {label} just now.</p>
        <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>
          Your family&apos;s data is safe. Try again, or close this and carry on.
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-xl px-5 font-semibold active:opacity-80"
            style={{ minHeight: 56, backgroundColor: 'var(--th-accent)', color: 'var(--th-text-primary)' }}
          >
            Try again
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-5 font-semibold active:opacity-80"
              style={{ minHeight: 56, backgroundColor: 'var(--th-bg-surface-raised)', color: 'var(--th-text-primary)' }}
            >
              Close
            </button>
          )}
        </div>
      </div>
    );
    if (!fullScreen) return card;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-6" style={{ backgroundColor: 'var(--th-bg-page)' }}>
        {card}
      </div>
    );
  }
}
