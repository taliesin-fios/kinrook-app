/**
 * The OS "reduce motion" setting, for motion started from script (CSS can't
 * override scrollIntoView({behavior: 'smooth'}) or JS timers).
 */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 'auto' (instant) when reduced motion is on, otherwise 'smooth'. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}
