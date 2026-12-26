/**
 * Shared constant arrays for ColorPicker and IconPicker.
 * Kept in a separate file so the picker component files only export React
 * components - required by react-refresh/only-export-components.
 */

export const PRESET_COLORS = [
  '#f97316', // orange
  '#ec4899', // pink
  '#22c55e', // green
  '#3b82f6', // blue
  '#8b5cf6', // purple
  '#ef4444', // red
  '#eab308', // yellow
  '#06b6d4', // cyan
  '#6366f1', // indigo
  '#84cc16', // lime
  '#f43f5e', // rose
  '#14b8a6', // teal
];

/** Spoken names for the preset swatches, so a screen reader says "Orange"
 *  rather than reading out a hex code. */
export const PRESET_COLOR_NAMES: Record<string, string> = {
  '#f97316': 'Orange',
  '#ec4899': 'Pink',
  '#22c55e': 'Green',
  '#3b82f6': 'Blue',
  '#8b5cf6': 'Purple',
  '#ef4444': 'Red',
  '#eab308': 'Yellow',
  '#06b6d4': 'Cyan',
  '#6366f1': 'Indigo',
  '#84cc16': 'Lime',
  '#f43f5e': 'Rose',
  '#14b8a6': 'Teal',
};

export const PRESET_ICONS = [
  // People
  '👧', '👦', '🧒', '👩', '👨', '🧑', '👴', '👵',
  // Animals
  '🦊', '🐢', '🦋', '🐶', '🐱', '🐼', '🦁', '🐯',
  '🐸', '🦄', '🐙', '🐳', '🦈', '🦅', '🐧', '🦉',
  '🐺', '🦖', '🐉', '🐦‍⬛', '🧜', '🐬', '🦜', '🐝',
  // Fantasy & characters
  '👽', '🤖', '🥷', '🧙', '🦸', '🧝', '🧛', '🧟',
  // Fun / objects
  '🌟', '🚀', '🎮', '⚽', '🎸', '🎨', '🌈', '🍕',
];

/**
 * The few avatars onboarding offers first (product Checkpoint 2: "a small set
 * of sensible default avatars, full picker behind a secondary action"). Kept
 * to friendly, neutral picks that read well at a distance on a wall screen.
 */
export const DEFAULT_AVATARS = ['🦊', '🐢', '🦋', '🐶', '🐱', '🐼', '🦁', '🦄'];
