/**
 * Onboarding, "Who are the kids?" (product Checkpoint 2):
 * - age mode is asked before icon and color, since it decides the child's screen;
 * - a short list of default avatars, with the full picker behind "More icons…".
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingScreen } from '../src/screens/Onboarding/OnboardingScreen';
import { DEFAULT_AVATARS, PRESET_ICONS } from '../src/components/parents/pickerConstants';
import { freshDb } from './audit/harness';

beforeEach(async () => { localStorage.clear(); await freshDb(); });
afterEach(() => cleanup());

async function toKidsStep() {
  const user = userEvent.setup();
  render(<OnboardingScreen onComplete={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: /get started/i }));
  await user.type(screen.getAllByPlaceholderText('Name…')[0], 'Pat');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(screen.getByRole('button', { name: /set one up later/i }));
  await screen.findByText('Who are the kids?');
  return user;
}

/** The first child's card: the element holding its name field. */
function firstChildCard(): HTMLElement {
  const name = screen.getAllByPlaceholderText('Name…')[0];
  return name.closest('.rounded-3xl') as HTMLElement;
}

describe('adding a child during setup', () => {
  it('asks the age before icon and color', async () => {
    await toKidsStep();
    const card = firstChildCard();
    const age = within(card).getByTestId('age-mode');
    const icon = within(card).getByText('Icon');
    const color = within(card).getByText('Color');
    // DOCUMENT_POSITION_FOLLOWING (4): the second node comes after the first.
    expect(age.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(icon.compareDocumentPosition(color) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(age).getByText(/how old is this child/i)).toBeInTheDocument();
  });

  it('offers eight default avatars first, and the full picker behind "More icons…"', async () => {
    const user = await toKidsStep();
    const card = firstChildCard();
    const avatars = within(card).getByRole('group', { name: 'Avatar' });
    expect(within(avatars).getAllByRole('button')).toHaveLength(DEFAULT_AVATARS.length);
    expect(DEFAULT_AVATARS).toHaveLength(8);
    // Not the whole set yet.
    expect(within(card).queryAllByRole('button', { name: PRESET_ICONS[PRESET_ICONS.length - 1] })).toHaveLength(0);

    await user.click(within(card).getByRole('button', { name: 'More icons…' }));
    expect(within(card).queryByRole('group', { name: 'Avatar' })).toBeNull();
    expect(within(card).getAllByRole('button', { name: PRESET_ICONS[PRESET_ICONS.length - 1] }).length).toBeGreaterThan(0);
  });

  it('picks an avatar from the short list, and keeps an icon chosen outside it visible', async () => {
    const user = await toKidsStep();
    const card = firstChildCard();
    // A child starts with an icon from the full set (🧒), which is not in the
    // short list: it is shown first, selected, so the choice is never hidden.
    const avatars = within(card).getByRole('group', { name: 'Avatar' });
    const first = within(avatars).getAllByRole('button')[0];
    expect(DEFAULT_AVATARS).not.toContain(first.textContent);
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(within(avatars).getAllByRole('button')).toHaveLength(8);

    await user.click(within(card).getByRole('button', { name: '🐼' }));
    expect(within(card).getByRole('button', { name: '🐼' })).toHaveAttribute('aria-pressed', 'true');
    // Once a short-list avatar is chosen, the list is the eight defaults again.
    expect(within(within(card).getByRole('group', { name: 'Avatar' })).getAllByRole('button').map((b) => b.textContent))
      .toEqual(DEFAULT_AVATARS);
  });

  it('gives each new child a child face or an animal by default, never an adult face', async () => {
    const user = await toKidsStep();
    for (let i = 0; i < 4; i++) {
      await user.click(screen.getByRole('button', { name: /add another child/i }));
    }
    const icons = screen.getAllByPlaceholderText('Name…').map((name) => {
      const card = name.closest('.rounded-3xl') as HTMLElement;
      const pressed = within(within(card).getByRole('group', { name: 'Avatar' }))
        .getAllByRole('button')
        .find((b) => b.getAttribute('aria-pressed') === 'true');
      return pressed?.textContent;
    });
    expect(icons).toEqual(['🧒', '👧', '👦', DEFAULT_AVATARS[0], DEFAULT_AVATARS[1]]);
    for (const adult of ['👩', '👨', '🧑', '👴', '👵']) expect(icons).not.toContain(adult);
  });

  it('still records the chosen age mode', async () => {
    const user = await toKidsStep();
    const card = firstChildCard();
    const little = within(within(card).getByTestId('age-mode')).getByText('Little').closest('button')!;
    await user.click(little);
    expect(within(card).getByText(/big pictures, no numbers/i)).toBeInTheDocument();
  });
});
