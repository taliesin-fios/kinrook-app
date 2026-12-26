/**
 * The one switch row used by every on/off family setting.
 *
 * Before this existed the same ~20 lines of markup were copy-pasted six times
 * (five in AdminScreen, one as ChoreEditor's local `Toggle`), which meant a
 * change to the switch had six places to miss and the copies had already
 * drifted - two carried `py-3`/`pr-3` for two-line descriptions and the others
 * did not. This component always includes the padding: with `minHeight: 72` a
 * single-line row looks identical either way, so unifying costs nothing.
 *
 * `disabled` renders the row dimmed and non-interactive, for a setting that is
 * locked on by a family-wide default and shown here only for context (see
 * ChoreEditor's "Requires approval" row).
 */
interface SettingToggleProps {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
  /** Locked on by a family-wide setting - shown, but not changeable here. */
  disabled?: boolean;
}

export function SettingToggle({
  label, description, checked, onToggle, disabled = false,
}: SettingToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      className="w-full flex items-center justify-between rounded-2xl px-5 py-3 gap-3"
      style={{
        minHeight: 72,
        backgroundColor: 'var(--th-bg-surface)',
        opacity: disabled ? 0.65 : 1,
        cursor: disabled ? 'not-allowed' : undefined,
      }}
      role="switch"
      aria-checked={checked}
    >
      <div className="text-left pr-3">
        <p className="text-lg font-medium" style={{ color: 'var(--th-text-primary)' }}>{label}</p>
        {description && (
          <p className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>{description}</p>
        )}
      </div>
      <span
        className="rounded-full transition-colors flex-shrink-0"
        style={{
          width: 56, height: 32, position: 'relative',
          backgroundColor: checked ? 'var(--th-accent)' : 'var(--th-bg-surface-raised)',
        }}
      >
        <span
          className="absolute top-1 rounded-full bg-white transition-all duration-200"
          style={{ width: 24, height: 24, left: checked ? 28 : 4 }}
        />
      </span>
    </button>
  );
}
