/**
 * Screen-reader announcements and reduced motion (accessibility slice).
 * - One persistent polite live region speaks chore done / skip / undo.
 * - Repeating the same message is still announced (region cleared first).
 * - Script-driven smooth scrolling honours prefers-reduced-motion, and the
 *   CSS catch-all for reduced motion is present.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { LiveAnnouncer } from '../src/components/shared/LiveAnnouncer';
import { announce, choreAnnouncement, ANNOUNCE_DELAY_MS } from '../src/lib/announce';
import { prefersReducedMotion, scrollBehavior } from '../src/lib/motion';
import { useFamilyStore } from '../src/store/familyStore';
import { A, PARENT, S, chore, freshDb, seed } from './audit/harness';

// Vitest stubs CSS imports to '', so read the file itself. The app's tsconfig
// has no Node types, hence the expect-error (as in the Electron tests).
// @ts-expect-error no Node type declarations in this project
import { readFileSync } from 'node:fs';
const indexCss: string = readFileSync('src/index.css', 'utf8');

async function flush() {
  await act(async () => { await new Promise((r) => setTimeout(r, ANNOUNCE_DELAY_MS + 10)); });
}

describe('LiveAnnouncer', () => {
  afterEach(() => cleanup());

  it('is a polite, atomic status region that is always in the page, empty at first', () => {
    render(<LiveAnnouncer />);
    const region = screen.getByTestId('live-announcer');
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveAttribute('aria-atomic', 'true');
    expect(region).toHaveClass('sr-only');
    expect(region).toHaveTextContent('');
  });

  it('speaks a message, and the same message again after clearing', async () => {
    render(<LiveAnnouncer />);
    const region = screen.getByTestId('live-announcer');
    act(() => announce('Wash dishes done'));
    expect(region).toHaveTextContent('');
    await flush();
    expect(region).toHaveTextContent('Wash dishes done');
    act(() => announce('Wash dishes done'));
    expect(region).toHaveTextContent('');   // cleared, so the repeat is a change
    await flush();
    expect(region).toHaveTextContent('Wash dishes done');
  });

  it('ignores empty messages and keeps only the last of a quick burst', async () => {
    render(<LiveAnnouncer />);
    const region = screen.getByTestId('live-announcer');
    act(() => { announce('one'); announce('two'); announce('   '); });
    await flush();
    expect(region).toHaveTextContent('two');
  });
});

describe('Chore actions are announced', () => {
  beforeEach(async () => {
    await freshDb();
    await seed([chore('dishes', { title: 'Wash dishes' })]);
    useFamilyStore.setState({
      members: [
        { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      activeChildId: A,
    });
    await S().loadAll();
    await S().generateInstances();
  });
  afterEach(() => cleanup());

  it('announces done, then undo', async () => {
    render(<><ChoresScreen /><LiveAnnouncer /></>);
    const region = screen.getByTestId('live-announcer');
    // Wait for the result rather than a fixed delay: the save is async and
    // can take longer than the announce delay when the whole suite is running.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Wash dishes - pending/ })); });
    await waitFor(() => expect(region).toHaveTextContent(choreAnnouncement('done', 'Wash dishes')));

    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Undo' })); });
    await waitFor(() => expect(region).toHaveTextContent(choreAnnouncement('undo-done', 'Wash dishes')));
  });

  it('has wording for every action', () => {
    expect(choreAnnouncement('done', 'Bed')).toMatch(/^Bed done\. Undo/);
    expect(choreAnnouncement('skip', 'Bed')).toMatch(/^Bed skipped\. Undo/);
    expect(choreAnnouncement('undo-done', 'Bed')).toBe('Bed marked not done.');
    expect(choreAnnouncement('undo-skip', 'Bed')).toBe('Bed is back on the list.');
  });
});

describe('Reduced motion', () => {
  const original = window.matchMedia;
  afterEach(() => { window.matchMedia = original; });

  function mockReduce(matches: boolean) {
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: matches && q.includes('reduce'), media: q,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }

  it('scrolls instantly when the OS asks for reduced motion, smoothly otherwise', () => {
    mockReduce(true);
    expect(prefersReducedMotion()).toBe(true);
    expect(scrollBehavior()).toBe('auto');
    mockReduce(false);
    expect(scrollBehavior()).toBe('smooth');
  });

  it('treats a missing matchMedia as no preference', () => {
    // @ts-expect-error simulating an environment without matchMedia
    window.matchMedia = undefined;
    expect(prefersReducedMotion()).toBe(false);
  });

  it('the stylesheet stops all animations and transitions under prefers-reduced-motion', () => {
    const css = indexCss;
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation-duration:\s*0\.01ms !important/);
    expect(block).toMatch(/transition-duration:\s*0\.01ms !important/);
  });
});
