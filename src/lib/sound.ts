/**
 * sound - tiny Web Audio chime for kiosk notifications.
 *
 * No audio assets are bundled; the chime is synthesised with an oscillator so
 * it works fully offline.  The AudioContext is created lazily and resumed on
 * demand (browsers gate audio until the first user gesture - on the kiosk the
 * first tap unlocks it).
 */
let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  // Recreate if the previous context was closed (iOS Safari can close it when
  // the page is backgrounded/restored) - a closed context can't be resumed.
  if (!ctx || ctx.state === 'closed') ctx = new AC();
  return ctx;
}

/** Shared oscillator playback - see playChime/playFanfare below. */
function playNotes(
  notes: { freq: number; start: number; dur: number }[],
  peak = 0.22
): void {
  try {
    const ac = getCtx();
    if (!ac) return;
    if (ac.state === 'suspended') void ac.resume();

    const now = ac.currentTime;
    for (const n of notes) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = n.freq;
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(peak, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain).connect(ac.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    /* audio unavailable - ignore */
  }
}

/** Play a soft two-note "ding-dong" chime. Safe to call anytime - never throws. */
export function playChime(): void {
  playNotes([
    { freq: 880, start: 0,    dur: 0.32 }, // A5
    { freq: 659, start: 0.18, dur: 0.40 }, // E5
  ]);
}

/**
 * Rising four-note flourish for a discovered easter egg. Deliberately distinct
 * from playChime so a surprise never sounds like an ordinary event reminder,
 * and a touch quieter so it delights rather than startles.
 */
export function playFanfare(): void {
  playNotes([
    { freq: 523, start: 0,    dur: 0.20 }, // C5
    { freq: 659, start: 0.10, dur: 0.20 }, // E5
    { freq: 784, start: 0.20, dur: 0.24 }, // G5
    { freq: 1047, start: 0.32, dur: 0.46 }, // C6
  ], 0.18);
}
