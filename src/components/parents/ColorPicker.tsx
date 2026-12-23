/**
 * ColorPicker - palette of preset colors with an optional hex free-form input.
 * Touch target: each swatch is 56×56px.
 */
import { useId, useState } from 'react';
import { PRESET_COLORS, PRESET_COLOR_NAMES } from './pickerConstants';

interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
}

export function ColorPicker({ value, onChange }: ColorPickerProps) {
  const [hexInput, setHexInput] = useState('');
  const [hexError, setHexError] = useState(false);
  const hexErrorId = useId();

  function handleHexCommit(raw: string) {
    const cleaned = raw.trim().replace(/^#?/, '#');
    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
      onChange(cleaned.toLowerCase());
      setHexInput('');
      setHexError(false);
    } else {
      setHexError(true);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Preset swatches - 4 across on phones, 6 on larger screens */}
      <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
        {PRESET_COLORS.map((color) => (
          <button
            key={color}
            onClick={() => onChange(color)}
            className="rounded-xl transition-transform active:scale-90 focus:outline-none aspect-square w-full"
            style={{
              backgroundColor: color,
              minHeight: 56,
              boxShadow:
                value.toLowerCase() === color
                  ? `0 0 0 3px white, 0 0 0 5px ${color}`
                  : undefined,
              transform: value.toLowerCase() === color ? 'scale(1.1)' : undefined,
            }}
            aria-label={PRESET_COLOR_NAMES[color] ?? color}
            aria-pressed={value.toLowerCase() === color}
          />
        ))}
      </div>

      {/* Current color preview + hex input */}
      <div className="flex items-center gap-3 mt-1">
        <div
          className="rounded-xl flex-shrink-0"
          style={{ width: 40, height: 40, backgroundColor: value }}
        />
        <input
          type="text"
          placeholder="Custom hex, e.g. #a3e635"
          aria-label="Custom colour as a hex code"
          aria-invalid={hexError || undefined}
          aria-describedby={hexError ? hexErrorId : undefined}
          value={hexInput}
          onChange={(e) => {
            setHexInput(e.target.value);
            setHexError(false);
          }}
          onBlur={(e) => { if (e.target.value) handleHexCommit(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') handleHexCommit(hexInput); }}
          className="flex-1 rounded-xl px-4 py-3 text-lg focus:outline-none font-mono"
          style={{
            minHeight: 56,
            backgroundColor: 'var(--th-bg-input)',
            color: 'var(--th-text-primary)',
            border: hexError ? '2px solid #ef4444' : '1px solid var(--th-border)',
          }}
        />
      </div>
      {hexError && (
        <p id={hexErrorId} role="alert" className="text-red-400 text-sm">Enter a valid 6-digit hex color (e.g. #a3e635)</p>
      )}
    </div>
  );
}
