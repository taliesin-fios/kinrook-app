/**
 * Checkpoint 5: Rooklet, the family's shared rook.
 *
 * - Reacts to the whole family's progress today; it can only get happier.
 * - Skipped chores leave the total (the Family Quest could never finish
 *   after a skip before this), and point adjustments never count.
 * - Family wins are counted; a day with jobs left over is never drawn as a
 *   failure.
 * - Reduced motion stops the sprite; finishing is announced once.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, within, waitFor } from '@testing-library/react';
import { FamilyDashboard } from '../src/screens/Dashboard/FamilyDashboard';
import { Rooklet } from '../src/components/shared/Rooklet';
import { LiveAnnouncer } from '../src/components/shared/LiveAnnouncer';
import { useFamilyStore } from '../src/store/familyStore';
import { markWelcomeSeen } from '../src/lib/welcome';
import { localDateStr } from '../src/lib/utils';
import {
  familyProgress, rookletMood, rookletLine, familyWins, ROOKLET_SPRITE, ROOKLET_CELEBRATION,
} from '../src/lib/rooklet';
import { BONUS_CHORE_ID } from '../src/lib/systemChores';
import type { ChoreInstance } from '../src/types';
import { A, B, PARENT, S, chore, freshDb, seed } from './audit/harness';
// Vitest stubs CSS to '' and the app tsconfig has no Node types.
// @ts-expect-error no Node type declarations in this project
import { readFileSync } from 'node:fs';

vi.mock('../src/components/shared/Clock', () => ({ Clock: () => null }));

const inst = (id: string, dueDate: string, status: ChoreInstance['status'], over: Partial<ChoreInstance> = {}): ChoreInstance =>
  ({ id, choreId: 'c', dueDate, assigneeId: A, status, ...over } as ChoreInstance);

describe('family progress and mood', () => {
  it('leaves skipped chores and point adjustments out of the count', () => {
    const day = '2026-10-05';
    const p = familyProgress([
      inst('1', day, 'done'),
      inst('2', day, 'dismissed'),
      inst('3', day, 'done', { choreId: BONUS_CHORE_ID }),
      inst('4', day, 'pending', { assigneeId: B }),
      inst('5', '2026-10-04', 'pending'),
    ], day);
    expect(p).toEqual({ done: 1, total: 2 });
  });

  it('rests with nothing to do, waits, cheers, then celebrates; never anything sadder', () => {
    expect(rookletMood({ done: 0, total: 0 })).toBe('resting');
    expect(rookletMood({ done: 0, total: 4 })).toBe('waiting');
    expect(rookletMood({ done: 3, total: 4 })).toBe('cheering');
    expect(rookletMood({ done: 4, total: 4 })).toBe('celebrating');
    expect(Object.keys(ROOKLET_SPRITE.rows).sort()).toEqual(['celebrating', 'cheering', 'resting', 'waiting']);
  });

  it('talks about the family, never one child, and never scolds', () => {
    const lines = [[0, 0], [0, 4], [3, 4], [1, 4], [4, 4]].map(([done, total]) => rookletLine({ done, total }));
    expect(lines[2]).toBe('One more job and the family quest is done!');
    expect(lines[3]).toBe('3 jobs to go. Rooklet is cheering you on!');
    for (const l of lines) expect(l).not.toMatch(/sad|hungry|lost|fail|disappoint|only|behind/i);
  });
});

describe('family wins', () => {
  it('counts the last seven days, across a month boundary, oldest first', () => {
    const today = '2026-11-02';
    const days = familyWins([
      inst('a', '2026-10-30', 'done'),                       // win
      inst('b', '2026-10-31', 'done'), inst('c', '2026-10-31', 'pending'), // not a win
      inst('d', '2026-11-01', 'dismissed'),                  // nothing counted: empty
      inst('e', '2026-11-02', 'done'), inst('f', '2026-11-02', 'dismissed'), // win despite a skip
    ], today);
    expect(days.map((d) => d.date)).toEqual(['2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
    expect(days.filter((d) => d.won).map((d) => d.date)).toEqual(['2026-10-30', '2026-11-02']);
    expect(days.find((d) => d.date === '2026-10-31')).toMatchObject({ won: false, empty: false });
    expect(days.find((d) => d.date === '2026-11-01')).toMatchObject({ won: false, empty: true });
  });
});

describe('Rooklet sprite', () => {
  afterEach(() => cleanup());

  it('names its mood for screen readers and shows the right sprite row', () => {
    render(<Rooklet mood="celebrating" size={48} />);
    const img = screen.getByRole('img', { name: /jumping for joy/ });
    expect(img).toHaveAttribute('data-mood', 'celebrating');
    // Row 2 at half scale (48 / 96): 2 * 104 * 0.5 = 104 px up.
    expect(img.style.backgroundPositionY).toBe('-104px');
    expect(img.style.animationTimingFunction).toBe('steps(5)');
  });

  it('stops under reduced motion, and is cached for offline use', () => {
    const css: string = readFileSync('src/index.css', 'utf8');
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.rooklet-sprite\s*\{\s*animation:\s*none !important/);
    const vite: string = readFileSync('vite.config.ts', 'utf8');
    expect(vite).toMatch(/globPatterns:[^\n]*webp/);
    expect(() => readFileSync('public/rooklet/rooklet.webp')).not.toThrow();
  });
});

describe('Rooklet on the family dashboard', () => {
  beforeEach(async () => {
    await freshDb();
    await markWelcomeSeen();
    await seed([chore('dishes', { title: 'Wash dishes' }), chore('bed', { title: 'Make bed', assigneeIds: [B] })]);
    useFamilyStore.setState({
      members: [
        { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: B, name: 'Bo', role: 'child', color: '#888888', icon: '🐢', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      activeChildId: null,
    });
    await S().loadAll();
    await S().generateInstances();
  });
  afterEach(() => cleanup());

  const today = (choreId: string) => S().instances.find((i) => i.choreId === choreId && i.dueDate === localDateStr())!;

  it('a skipped chore no longer stops the family finishing, and Rooklet celebrates once, out loud', async () => {
    render(<><FamilyDashboard onSelectChild={() => {}} /><LiveAnnouncer /></>);
    const quest = await screen.findByTestId('family-quest');
    expect(within(quest).getByTestId('rooklet')).toHaveAttribute('data-mood', 'waiting');

    await act(async () => { await S().updateInstance({ ...today('dishes'), status: 'done', completedAt: new Date().toISOString() }); });
    expect(within(quest).getByTestId('rooklet')).toHaveAttribute('data-mood', 'cheering');
    expect(within(quest).getByTestId('rooklet-line')).toHaveTextContent('One more job');

    // Bo's chore wasn't needed today.
    await act(async () => { await S().updateInstance({ ...today('bed'), status: 'dismissed' }); });
    expect(within(quest).getByText('Family quest complete!')).toBeInTheDocument();
    expect(within(quest).getByText('1 of 1 chores done across the family')).toBeInTheDocument();
    expect(within(quest).getByTestId('rooklet')).toHaveAttribute('data-mood', 'celebrating');
    expect(within(quest).getByTestId('family-wins')).toHaveTextContent('1 family win this week');
    await waitFor(() => expect(screen.getByTestId('live-announcer')).toHaveTextContent(ROOKLET_CELEBRATION));
  });

  it('does not announce when the screen opens on a day that is already finished', async () => {
    await S().updateInstance({ ...today('dishes'), status: 'done', completedAt: new Date().toISOString() });
    await S().updateInstance({ ...today('bed'), status: 'done', completedAt: new Date().toISOString() });
    render(<><FamilyDashboard onSelectChild={() => {}} /><LiveAnnouncer /></>);
    await screen.findByText('Family quest complete!');
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByTestId('live-announcer')).toHaveTextContent('');
  });
});
