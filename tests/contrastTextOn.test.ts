/**
 * White text on a child's chosen colour failed for yellow, lime and cyan
 * (under 2.5:1, found by an axe scan). textOn picks a readable text colour.
 */
import { describe, it, expect } from 'vitest';
import { contrastRatio, textColorFor, textOn } from '../src/lib/contrast';
import { PRESET_COLORS } from '../src/components/parents/pickerConstants';

describe('textOn', () => {
  it.each(PRESET_COLORS)('gives readable text on the palette colour %s', (bg) => {
    const ratio = contrastRatio(textOn(bg), bg)!;
    // 3:1 is the bar for the large, bold labels these buttons use; most pass 4.5.
    expect(ratio).toBeGreaterThanOrEqual(3);
  });

  it('keeps white where white already reads well, and goes dark on yellow', () => {
    expect(textOn('#6366f1')).toBe('#ffffff');
    expect(textOn('#eab308')).not.toBe('#ffffff');
  });

  it('falls back to white for colours it cannot measure', () => {
    expect(textOn('var(--th-accent)')).toBe('#ffffff');
    expect(textOn('red')).toBe('#ffffff');
    expect(contrastRatio('red', '#000000')).toBeNull();
  });
});

describe('textColorFor', () => {
  const RAISED = '#333b4a';
  it.each(PRESET_COLORS)('makes the palette colour %s readable as text on dark cards', (c) => {
    expect(contrastRatio(textColorFor(c), RAISED)!).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves colours that already read well alone, and lightens blue', () => {
    expect(textColorFor('#f5f5f5')).toBe('#f5f5f5');
    const blue = textColorFor('#3b82f6');
    expect(blue).not.toBe('#3b82f6');
    expect(contrastRatio(blue, RAISED)!).toBeGreaterThanOrEqual(4.5);
  });

  it('passes through colours it cannot measure', () => {
    expect(textColorFor('var(--th-accent)')).toBe('var(--th-accent)');
  });
});
