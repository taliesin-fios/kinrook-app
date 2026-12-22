import { BRAND } from '../../lib/brand';
import { RAVEN_OUTLINE_PATH, RAVEN_BODY_PATH } from './kinrookLogoPaths';

interface Props {
  /** Rendered width and height in CSS pixels. */
  size?: number;
  /** Spoken name. Leave unset when the word "KinRook" is already beside it. */
  title?: string;
  className?: string;
}

/**
 * The KinRook mark: a black raven with a cream wing on a mustard tile. This
 * is the flat trace (build/logo/mark-tile.svg); the textured linocut art is
 * used for the large app icons. Drawn inline so it needs no request and works
 * offline and before the theme loads.
 */
export function KinRookLogo({ size = 48, title, className }: Props) {
  const labelled = Boolean(title);
  return (
    <svg
      viewBox="0 0 192 192"
      width={size}
      height={size}
      className={className}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? title : undefined}
      aria-hidden={labelled ? undefined : true}
      focusable="false"
      data-testid="kinrook-logo"
    >
      <rect x="2.6" y="2.6" width="186.8" height="186.8" rx="46" fill={BRAND.mustard} />
      <path fill={BRAND.cream} fillRule="evenodd" d={RAVEN_OUTLINE_PATH} />
      <path fill={BRAND.raven} fillRule="evenodd" d={RAVEN_BODY_PATH} />
    </svg>
  );
}
