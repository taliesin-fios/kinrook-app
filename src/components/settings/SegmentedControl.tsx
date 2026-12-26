/**
 * A row of mutually-exclusive choices, one visibly selected.
 *
 * Extracted from the two hand-rolled copies in AdminScreen (zoom level and
 * calendar position). They differed only in label size, which is what `size`
 * preserves: 'lg' for short labels like "80%", 'md' for wordier ones like
 * "⬆️ Above profiles".
 *
 * Choices that do not fit on one line wrap, so none ends up off the edge of a
 * phone.
 *
 * `minHeight: 64` matches the rest of the kid-reachable controls in the app.
 */
interface SegmentedControlProps<T extends string | number> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Label text size. 'lg' for short labels, 'md' (default) for wordier ones. */
  size?: 'md' | 'lg';
  /** Accessible group name, e.g. "Zoom level". */
  ariaLabel?: string;
}

export function SegmentedControl<T extends string | number>({
  options, value, onChange, size = 'md', ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className={`flex-1 rounded-2xl font-semibold transition-all active:opacity-70 ${
              size === 'lg' ? 'text-lg' : 'text-base'
            }`}
            style={{
              minHeight: 64,
              backgroundColor: selected ? 'var(--th-accent)' : 'var(--th-bg-surface)',
              color: selected ? '#fff' : 'var(--th-text-secondary)',
              boxShadow: selected ? '0 0 0 2px var(--th-accent)' : undefined,
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
