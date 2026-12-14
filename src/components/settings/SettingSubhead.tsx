/**
 * The small grey label that separates clusters of controls inside one section
 * ("Zoom level", "Event reminders", ...). Replaces six ad-hoc <p> tags that had
 * already drifted on their top margin - the first in a section carried no
 * `mt`, the rest carried `mt-5`. `first` reproduces that.
 */
export function SettingSubhead({ children, first = false }: {
  children: React.ReactNode;
  /** First subhead in its section - drops the top margin. */
  first?: boolean;
}) {
  return (
    <p
      className={`text-base px-1 mb-2 ${first ? '' : 'mt-5'}`}
      style={{ color: 'var(--th-text-secondary)' }}
    >
      {children}
    </p>
  );
}
