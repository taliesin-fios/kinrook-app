/**
 * speech - thin wrapper around the browser's Web Speech API (SpeechSynthesis).
 *
 * Used for the read-aloud feature so younger children who can't read yet can
 * hear chore and reward names spoken aloud.  The API is entirely offline once
 * the OS voices are downloaded (which happens automatically on most platforms).
 *
 * Safe to call from any event handler - cancels any in-progress utterance first
 * so rapid taps don't queue up.
 */

export interface SpeakOptions {
  rate?: number;   // 0.1–10, default 0.85 - slightly slower for clarity
  pitch?: number;  // 0–2,   default 1.1  - slightly cheerful
  lang?: string;   // BCP 47 language tag, default 'en-US'
}

/**
 * Speak `text` using the system's text-to-speech engine.
 * No-ops gracefully if the API is unavailable.
 */
export function speak(text: string, opts?: SpeakOptions): void {
  if (typeof window === 'undefined') return;
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel(); // stop any current utterance immediately
  const utt = new SpeechSynthesisUtterance(text);
  utt.rate  = opts?.rate  ?? 0.85;
  utt.pitch = opts?.pitch ?? 1.1;
  utt.lang  = opts?.lang  ?? 'en-US';
  synth.speak(utt);
}
