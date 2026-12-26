/**
 * A tappable row that leads somewhere else - "Change Family PIN ›",
 * "📤 Export family data ›". Extracted from five near-identical copies in
 * AdminScreen that differed only in the chevron's colour token (one used
 * --th-text-secondary, the rest --th-text-muted). This standardises on muted.
 *
 * Rendered as a <label> when `as="label"`, for the import row that wraps a
 * hidden <input type="file"> - a <button> cannot host one.
 */
interface SettingRowProps {
  label: string;
  onClick?: () => void;
  /** 'label' wraps `children` so a hidden file input can live inside. */
  as?: 'button' | 'label';
  /** 'muted' de-emphasises the label, for a row you would rather kids ignored
   *  (Replace family with sample data). Matches the colour that row already used. */
  tone?: 'default' | 'muted';
  children?: React.ReactNode;
}

export function SettingRow({ label, onClick, as = 'button', tone = 'default', children }: SettingRowProps) {
  const className =
    'w-full flex items-center justify-between rounded-2xl px-5 text-xl font-medium active:opacity-70';
  const style = {
    minHeight: 72,
    backgroundColor: 'var(--th-bg-surface-raised)',
    color: tone === 'muted' ? 'var(--th-text-secondary)' : 'var(--th-text-primary)',
  } as const;

  const inner = (
    <>
      <span>{label}</span>
      <span style={{ color: 'var(--th-text-muted)' }}>›</span>
      {children}
    </>
  );

  if (as === 'label') {
    return (
      <label className={`${className} cursor-pointer`} style={{ ...style, display: 'flex' }}>
        {inner}
      </label>
    );
  }

  return (
    <button type="button" onClick={onClick} className={className} style={style}>
      {inner}
    </button>
  );
}
