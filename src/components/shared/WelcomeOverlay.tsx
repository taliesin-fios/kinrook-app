import { useEscapeKey } from '../../hooks/useEscapeKey';
import { KinRookLogo } from './KinRookLogo';

interface Props {
  onDismiss: () => void;
}

const TIPS: { icon: string; text: string }[] = [
  { icon: '👆', text: 'Tap a child card to see their chores and rewards.' },
  { icon: '🔒', text: 'Tap the lock (top-right) and enter your PIN to open family settings.' },
  { icon: '➕', text: 'Add or edit chores, rewards, and family members anytime.' },
];

export function WelcomeOverlay({ onDismiss }: Props) {
  useEscapeKey(onDismiss);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center px-6"
      style={{ backgroundColor: 'rgba(0,0,0,0.7)' }}
      onClick={onDismiss}
    >
      <div
        className="rounded-3xl shadow-2xl w-full max-w-md overflow-hidden"
        style={{ backgroundColor: 'var(--th-bg-surface)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 pt-6 pb-4 text-center">
          <KinRookLogo size={60} className="inline-block" />
          <h2 className="text-2xl font-bold mt-3" style={{ color: 'var(--th-text-primary)' }}>
            You're all set!
          </h2>
          <p className="text-base mt-1" style={{ color: 'var(--th-text-secondary)' }}>
            Here's how to get around KinRook.
          </p>
        </div>

        {/* Tips */}
        <div className="px-6 pb-4 space-y-2">
          {TIPS.map((tip) => (
            <div
              key={tip.text}
              className="flex items-center gap-3 rounded-2xl px-4 py-3"
              style={{ backgroundColor: 'var(--th-bg-surface-raised)' }}
            >
              <span className="text-2xl flex-shrink-0">{tip.icon}</span>
              <p className="text-base" style={{ color: 'var(--th-text-primary)' }}>{tip.text}</p>
            </div>
          ))}
        </div>

        {/* Action */}
        <div className="px-6 pb-6">
          <button
            onClick={onDismiss}
            className="w-full rounded-2xl text-white text-lg font-bold active:opacity-80"
            style={{ minHeight: 64, backgroundColor: 'var(--th-accent)' }}
          >
            Got it!
          </button>
        </div>
      </div>
    </div>
  );
}
