/**
 * The two URL-guard implementations must agree, rule for rule and word for
 * word.
 *
 * src/lib/urlGuardRules.ts is canonical and is imported directly by the
 * browser build and by the Cloudflare relay. electron/urlGuard.cjs is a
 * hand-kept CommonJS mirror, because package.json ships `electron/**` raw and
 * main.cjs therefore cannot import ESM TypeScript.
 *
 * Two implementations of one rule set drift unless both are pinned - and
 * these already had: the renderer said "That doesn't look like a valid URL."
 * while Electron said "That does not". Harmless in itself, but it is evidence
 * that nothing was comparing them, which is how a real rule goes missing from
 * one side.
 *
 * This runs one shared table of vectors through both and compares the
 * outcome AND the message.
 */
import { describe, it, expect } from 'vitest';
import {
  assertPublicHttpUrl, normalizeFeedUrl, resolveRedirect, URL_GUARD_MESSAGES,
} from '../src/lib/urlGuardRules';
import { GUARD_VECTORS, REDIRECT_VECTORS, REDIRECT_BASE } from './urlGuardVectors';
// Untyped CommonJS - the real module the Electron main process requires.
// Importing the actual file rather than a copy is the entire point.
// @ts-expect-error no type declarations for a plain .cjs Electron module
import * as urlGuardMirror from '../electron/urlGuard.cjs';

const mirror = urlGuardMirror as {
  normalizeFeedUrl: (raw: string) => string;
  assertPublicHttpUrl: (raw: string) => URL;
  resolveRedirect: (location: string | null, currentUrl: string) => string;
  MESSAGES: Record<string, string>;
};

/** Run a guard and report what happened, so both sides can be compared. */
function outcomeOf(fn: () => unknown): { ok: boolean; message?: string } {
  try {
    fn();
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

describe('URL guard parity: canonical rules vs the Electron mirror', () => {
  it('exports the same message table', () => {
    expect(mirror.MESSAGES).toEqual({ ...URL_GUARD_MESSAGES });
  });

  it.each(GUARD_VECTORS)('agrees on $label', ({ url, reject }) => {
    const canonical = outcomeOf(() => assertPublicHttpUrl(url));
    const electron = outcomeOf(() => mirror.assertPublicHttpUrl(url));

    // Both sides must do the same thing...
    expect(electron).toEqual(canonical);
    // ...and it must be the thing the vector asked for, so the two agreeing
    // on a wrong answer still fails.
    expect(canonical.ok).toBe(reject === undefined);
    if (reject) expect(canonical.message).toBe(URL_GUARD_MESSAGES[reject]);
  });

  it.each(REDIRECT_VECTORS)('agrees on a redirect to $label', ({ url, reject }) => {
    const canonical = outcomeOf(() => resolveRedirect(url, REDIRECT_BASE));
    const electron = outcomeOf(() => mirror.resolveRedirect(url, REDIRECT_BASE));

    expect(electron).toEqual(canonical);
    expect(canonical.ok).toBe(reject === undefined);
    if (reject) expect(canonical.message).toBe(URL_GUARD_MESSAGES[reject]);
  });

  it('agrees that a redirect with no Location is an error', () => {
    const canonical = outcomeOf(() => resolveRedirect(null, REDIRECT_BASE));
    const electron = outcomeOf(() => mirror.resolveRedirect(null, REDIRECT_BASE));
    expect(electron).toEqual(canonical);
    expect(canonical.message).toBe(URL_GUARD_MESSAGES.redirectNoLocation);
  });

  it('normalises webcal identically', () => {
    for (const raw of [
      'webcal://p47-caldav.icloud.com/published/2/ABC',
      'WEBCAL://example.com/f.ics',
      'https://example.com/f.ics',
      'http://example.com/webcal://not-a-scheme',
    ]) {
      expect(mirror.normalizeFeedUrl(raw)).toBe(normalizeFeedUrl(raw));
    }
  });

  it('exposes the same function surface, so a rule cannot be added to only one side', () => {
    for (const name of ['normalizeFeedUrl', 'assertPublicHttpUrl', 'resolveRedirect']) {
      expect(typeof mirror[name as keyof typeof mirror], `${name} missing from the mirror`)
        .toBe('function');
    }
  });
});
