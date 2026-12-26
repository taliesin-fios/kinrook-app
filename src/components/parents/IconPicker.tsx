/**
 * IconPicker - grid of preset emoji + a free-form single-emoji input.
 * Touch target: each cell is 56×56px.
 */
import { useState } from 'react';
import { PRESET_ICONS } from './pickerConstants';

interface IconPickerProps {
  value: string;
  onChange: (icon: string) => void;
}

// Returns true if the string is a single grapheme cluster (emoji or char)
function isSingleEmoji(str: string): boolean {
  const trimmed = str.trim();
  if (!trimmed) return false;
  // Segment into grapheme clusters and check there's exactly one
  try {
    const seg = new Intl.Segmenter();
    const clusters = [...seg.segment(trimmed)];
    return clusters.length === 1;
  } catch {
    return trimmed.length <= 2; // fallback for older environments
  }
}

export function IconPicker({ value, onChange }: IconPickerProps) {
  const [customInput, setCustomInput] = useState('');
  const [customError, setCustomError] = useState(false);

  function handleCustomCommit(raw: string) {
    if (isSingleEmoji(raw)) {
      onChange(raw.trim());
      setCustomInput('');
      setCustomError(false);
    } else {
      setCustomError(true);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Preset grid - 5 columns on phones so targets stay finger-sized and
          aren't packed edge-to-edge, widening to 8 on larger screens. */}
      <div className="grid grid-cols-5 sm:grid-cols-8 gap-2 sm:gap-2.5">
        {PRESET_ICONS.map((icon) => (
          <button
            key={icon}
            onClick={() => onChange(icon)}
            className="flex items-center justify-center rounded-xl text-3xl transition-all active:scale-90 focus:outline-none aspect-square w-full"
            style={{
              minHeight: 56,
              backgroundColor: value === icon ? 'var(--th-accent-subtle)' : 'var(--th-bg-surface-raised)',
              boxShadow: value === icon ? '0 0 0 2px var(--th-accent)' : undefined,
            }}
            aria-label={icon}
            aria-pressed={value === icon}
          >
            {icon}
          </button>
        ))}
      </div>

      {/* Custom emoji input */}
      <div className="flex items-center gap-3 mt-1">
        <span className="text-4xl w-12 text-center flex-shrink-0">{value}</span>
        <input
          type="text"
          placeholder="Paste any emoji…"
          value={customInput}
          onChange={(e) => {
            setCustomInput(e.target.value);
            setCustomError(false);
          }}
          onBlur={(e) => { if (e.target.value) handleCustomCommit(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') handleCustomCommit(customInput); }}
          className="flex-1 min-w-0 rounded-xl px-4 py-3 text-2xl focus:outline-none"
          style={{
            minHeight: 56,
            backgroundColor: 'var(--th-bg-input)',
            color: 'var(--th-text-primary)',
            border: customError ? '2px solid #ef4444' : '1px solid var(--th-border)',
          }}
        />
      </div>
      {customError && (
        <p className="text-red-400 text-sm">Please paste a single emoji</p>
      )}
    </div>
  );
}
