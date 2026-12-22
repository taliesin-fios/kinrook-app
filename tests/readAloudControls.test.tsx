/**
 * The 🔊 read-aloud controls on chore and reward cards.
 *
 * They used to be a <span role="button"> nested inside the card's own
 * <button>. Screen readers flatten a button's contents, so the control was
 * unreachable for them; Space on it also reached the card (a chore could be
 * marked done by asking to hear it); and on a pending reward card, whose
 * button is disabled, it could not be used at all. An axe scan flagged it as
 * nested-interactive. Each is now a real button beside the card.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { RewardsScreen } from '../src/screens/Rewards/RewardsScreen';
import { useFamilyStore } from '../src/store/familyStore';
import type { AgeGroup } from '../src/types';
import { A, PARENT, S, chore, freshDb, reward, seed, todayOf } from './audit/harness';

const speakSpy = vi.fn();
vi.mock('../src/lib/speech', async (orig) => ({
  ...(await orig<typeof import('../src/lib/speech')>()),
  speak: (text: string) => speakSpy(text),
}));

async function setup(ageGroup: AgeGroup) {
  await freshDb();
  await seed([chore('dishes', { title: 'Wash dishes' })], [reward('r1', 500, { title: 'Movie night' })]);
  useFamilyStore.setState({
    members: [
      { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', ageGroup, createdAt: '2026-01-01T00:00:00.000Z' },
    ],
    activeChildId: A,
  });
  await S().loadAll();
  await S().generateInstances();
  speakSpy.mockClear();
}

function expectNotNested(el: HTMLElement) {
  expect(el.tagName).toBe('BUTTON');
  expect(el.parentElement?.closest('button')).toBeNull();
}

describe('read-aloud on a Kid chore card', () => {
  beforeEach(() => setup('kid'));
  afterEach(() => cleanup());

  it('is a real button outside the card, and hearing a chore never marks it done', async () => {
    render(<ChoresScreen />);
    const hear = screen.getByRole('button', { name: 'Hear: Wash dishes' });
    expectNotNested(hear);
    await act(async () => {
      fireEvent.keyDown(hear, { key: ' ' });
      fireEvent.keyUp(hear, { key: ' ' });
      fireEvent.click(hear);
    });
    expect(speakSpy).toHaveBeenCalledWith('Wash dishes');
    expect(todayOf(A, 'dishes').map((i) => i.status)).toEqual(['pending']);
  });
});

describe.each(['little', 'kid'] as const)('read-aloud on a %s reward card', (age) => {
  beforeEach(() => setup(age));
  afterEach(() => cleanup());

  it('is a real button outside the card and reads the reward', () => {
    render(<RewardsScreen />);
    const hear = screen.getByRole('button', { name: 'Hear: Movie night' });
    expectNotNested(hear);
    fireEvent.click(hear);
    expect(speakSpy).toHaveBeenCalledWith('Movie night');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
