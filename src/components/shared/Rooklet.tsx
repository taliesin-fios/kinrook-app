/**
 * The Rooklet sprite. Steps through one row of public/rooklet/rooklet.webp
 * with a CSS `steps()` animation, so no timers run in JavaScript.
 *
 * Reduced motion: the `.rooklet-sprite` rule in index.css stops the
 * animation and shows the first frame; the mood is still in the label.
 */
import type { CSSProperties } from 'react';
import { ROOKLET_SPRITE, type RookletMood } from '../../lib/rooklet';

const LABELS: Record<RookletMood, string> = {
  resting: 'Rooklet the rook, resting',
  waiting: 'Rooklet the rook, waiting to help',
  cheering: 'Rooklet the rook, cheering the family on',
  celebrating: 'Rooklet the rook, jumping for joy',
};

export function Rooklet({ mood, size = 96 }: { mood: RookletMood; size?: number }) {
  const { cellWidth, cellHeight, columns, rows, src } = ROOKLET_SPRITE;
  const { row, frames, seconds } = rows[mood];
  const scale = size / cellWidth;
  const style = {
    width: size,
    height: Math.round(cellHeight * scale),
    backgroundImage: `url(${src})`,
    backgroundRepeat: 'no-repeat',
    backgroundSize: `${columns * cellWidth * scale}px auto`,
    backgroundPositionY: `${-row * cellHeight * scale}px`,
    '--rooklet-frames': frames,
    '--rooklet-end': `${-frames * cellWidth * scale}px`,
    animationDuration: `${seconds}s`,
    animationTimingFunction: `steps(${frames})`,
  } as CSSProperties;
  return (
    <div
      role="img"
      aria-label={LABELS[mood]}
      data-mood={mood}
      data-testid="rooklet"
      className="rooklet-sprite flex-shrink-0"
      style={style}
    />
  );
}
