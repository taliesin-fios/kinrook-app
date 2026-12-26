/**
 * A Family Settings group card. This is AdminScreen's old `AdminSection` plus
 * collapsing, which is what lets the settings screen keep growing without
 * turning into an unreadable single scroll.
 *
 * `pinned` opts a section out of collapsing entirely - Pending Approvals must
 * never be hideable, because a collapsed approvals queue is indistinguishable
 * from an empty one.
 *
 * Open/closed state is owned by the parent (see src/lib/adminSectionState.ts)
 * rather than held here, so it survives the section unmounting when AdminScreen
 * swaps to one of its full-screen editors.
 *
 * The body sits in its own error boundary, so a crash in one section leaves
 * the header and every other section working (CODE_HEALTH_AUDIT.md C25).
 */
import { SectionErrorBoundary } from '../shared/SectionErrorBoundary';

interface SettingsSectionProps {
  title: string;
  icon: string;
  count?: number;
  action?: React.ReactNode;
  /** Never collapsible, always rendered open. */
  pinned?: boolean;
  open?: boolean;
  onToggleOpen?: () => void;
  children: React.ReactNode;
}

export function SettingsSection({
  title, icon, count, action, pinned = false, open = true, onToggleOpen, children,
}: SettingsSectionProps) {
  const collapsible = !pinned && onToggleOpen !== undefined;
  const isOpen = pinned || open;

  const header = (
    <>
      <span className="text-xl">{icon}</span>
      <h2 className="text-xl font-bold" style={{ color: 'var(--th-text-primary)' }}>{title}</h2>
      {count !== undefined && (
        <span className="text-base" style={{ color: 'var(--th-text-muted)' }}>{count}</span>
      )}
      {collapsible && (
        <span
          className="ml-auto text-lg transition-transform duration-200"
          style={{
            color: 'var(--th-text-muted)',
            transform: isOpen ? 'rotate(90deg)' : 'none',
          }}
          aria-hidden="true"
        >
          ›
        </span>
      )}
    </>
  );

  return (
    <section className="rounded-3xl overflow-hidden" style={{ backgroundColor: 'var(--th-bg-surface)' }}>
      <div
        className="flex items-center gap-3 px-5 py-3 border-b"
        style={{ borderColor: 'var(--th-border)' }}
      >
        {collapsible ? (
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={isOpen}
            className="flex flex-1 items-center gap-3 text-left active:opacity-70"
            style={{ minHeight: 44 }}
          >
            {header}
          </button>
        ) : (
          header
        )}
        {action && <div className="flex items-center gap-2 ml-auto">{action}</div>}
      </div>
      {isOpen && (
        <div className="p-3 space-y-2">
          <SectionErrorBoundary label={title}>{children}</SectionErrorBoundary>
        </div>
      )}
    </section>
  );
}
