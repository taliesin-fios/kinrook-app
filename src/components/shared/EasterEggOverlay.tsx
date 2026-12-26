/**
 * EasterEggOverlay - plays the hidden-surprise animation, screen-wide.
 *
 * Mounted once at the app root (App.tsx) rather than per-screen, so an egg
 * triggered on the chores list still plays if the child navigates, and so only
 * one can ever be on screen at a time.
 *
 * z-index 75 slots it between the notification toasts (60) and the streak
 * milestone overlay (70) below it, and the welcome overlay (80) above - a
 * first-run welcome must never be buried under fireworks.
 *
 * The whole thing is decorative: `aria-hidden`, no focus trap, and a tap
 * anywhere skips it. Motion lives in src/index.css, which also carries the
 * prefers-reduced-motion fallback.
 */
import { useEffect, useRef, useState } from 'react';
import { useEggStore } from '../../store/eggStore';
import { emojiFor } from '../../lib/easterEggs';
import { playFanfare } from '../../lib/sound';
import { loadNotificationsEnabled } from '../../lib/notificationPrefs';
import { THEME_CONFIG_KEY, DEFAULT_THEME_ID } from '../../lib/theme';
import { configGet } from '../../db/indexedDB';

/** How long an egg stays on screen before dismissing itself. */
const EGG_DURATION_MS = 2600;
const PARTICLE_COUNT  = 14;

export function EasterEggOverlay() {
  const active  = useEggStore((s) => s.active);
  const dismiss = useEggStore((s) => s.dismiss);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The active theme decides which particles fly, so an egg feels like it
  // belongs to the family's world. Re-read whenever an egg fires rather than
  // once at mount, so switching theme takes effect without a reload.
  const [themeId, setThemeId] = useState(DEFAULT_THEME_ID);

  useEffect(() => {
    if (!active) return;

    void configGet(THEME_CONFIG_KEY).then((id) => { if (id) setThemeId(id); });

    // The chime is a notification too - respect the same parent switch.
    void loadNotificationsEnabled().then((on) => { if (on) playFanfare(); });

    timerRef.current = setTimeout(dismiss, EGG_DURATION_MS);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [active, dismiss]);

  if (!active) return null;

  const { egg, key } = active;
  const emoji = emojiFor(egg, themeId);

  return (
    <div
      key={key}
      onClick={dismiss}
      aria-hidden="true"
      className="fixed inset-0 flex flex-col items-center justify-center overflow-hidden"
      style={{ zIndex: 75, cursor: 'pointer' }}
    >
      {egg.effect === 'ripple' ? (
        // Rings pulse from the centre; the emoji sits still inside them.
        Array.from({ length: 4 }).map((_, i) => (
          <span
            key={i}
            className="egg-particle egg-ripple rounded-full"
            style={{
              width: 160, height: 160,
              border: '3px solid var(--th-accent)',
              animationDelay: `${i * 0.22}s`,
            }}
          />
        ))
      ) : (
        Array.from({ length: PARTICLE_COUNT }).map((_, i) => {
          const glyph = emoji[i % emoji.length];
          const spread = (i / PARTICLE_COUNT) * 2 - 1; // -1 … 1

          if (egg.effect === 'emoji-rain') {
            return (
              <span
                key={i}
                className="egg-particle egg-rain"
                style={{
                  top: 0,
                  left: `${(i / PARTICLE_COUNT) * 100}%`,
                  fontSize: '2rem',
                  animationDelay: `${(i % 5) * 0.18}s`,
                }}
              >{glyph}</span>
            );
          }

          if (egg.effect === 'orbit') {
            return (
              <span
                key={i}
                className="egg-particle egg-orbit"
                style={{
                  fontSize: '1.75rem',
                  ['--radius' as string]: `${70 + (i % 3) * 34}px`,
                  animationDelay: `${i * 0.06}s`,
                }}
              >{glyph}</span>
            );
          }

          // sparkle-burst
          return (
            <span
              key={i}
              className="egg-particle egg-burst"
              style={{
                fontSize: '2rem',
                ['--sx' as string]: `${spread * 190}px`,
                ['--sy' as string]: `${-90 - (i % 4) * 55}px`,
                animationDelay: `${i * 0.05}s`,
              }}
            >{glyph}</span>
          );
        })
      )}

      <p
        className="egg-title text-3xl font-bold text-center px-6 py-3 rounded-2xl"
        style={{
          color: 'var(--th-text-primary)',
          backgroundColor: 'var(--th-bg-surface-raised)',
          border: '2px solid var(--th-accent)',
          maxWidth: '90vw',
        }}
      >
        {egg.hint ? `${egg.hint} ` : ''}{egg.title}
      </p>
    </div>
  );
}
