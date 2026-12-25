/**
 * What a parent sees when an editor refuses to save, and its on/off switches.
 *
 * Save sits in a header that never scrolls, but the reason it did nothing used
 * to be written inside the scrolling form - at the very bottom in the event and
 * calendar editors - so on a phone or a kiosk Save looked broken.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useFamilyStore } from '../src/store/familyStore';
import { EventEditor } from '../src/components/parents/EventEditor';
import { CalendarSourceEditor } from '../src/components/parents/CalendarSourceEditor';
import { ChoreEditor } from '../src/components/parents/ChoreEditor';
import { RewardEditor } from '../src/components/parents/RewardEditor';
import { MemberEditor } from '../src/components/parents/MemberEditor';
import { RoutineEditor } from '../src/components/parents/RoutineEditor';
import type { Event, FamilyMember, Reward } from '../src/types';

const KID: FamilyMember = { id: 'kid-a', name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' };
const PARENT: FamilyMember = { id: 'p1', name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' };

afterEach(cleanup);

const noop = () => {};

describe('an editor that refuses to save says why where it can be seen', () => {
  const editors: [string, string, (onSave: () => Promise<void>) => ReactElement][] = [
    ['event', 'Title is required.', (s) => <EventEditor event={null} onSave={s} onCancel={noop} />],
    ['calendar', 'Name is required.', (s) => <CalendarSourceEditor source={null} onSave={s} onCancel={noop} />],
    ['chore', 'Title is required.', (s) => <ChoreEditor chore={null} onSave={s} onCancel={noop} />],
    ['reward', 'Title is required.', (s) => <RewardEditor reward={null} onSave={s} onCancel={noop} />],
    ['member', 'Name is required.', (s) => <MemberEditor member={null} onSave={s} onCancel={noop} />],
    ['routine', 'Give the routine a name.', (s) => <RoutineEditor routine={null} allChores={[]} nextOrder={0} parentId="p1" onSave={s} onCancel={noop} />],
  ];

  it.each(editors)('%s editor', (_name, message, editor) => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    const onSave = vi.fn(async () => {});
    render(editor(onSave));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // Announced, and outside the part of the panel that scrolls.
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert.closest('.overflow-y-auto')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('clears the message once the missing field is filled in', () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    render(<EventEditor event={null} onSave={async () => {}} onCancel={noop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Soccer practice'), { target: { value: 'Swim' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('drops "assign to at least one kid" as soon as a kid is picked', () => {
  useFamilyStore.setState({ members: [PARENT, KID], activeChildId: null });
  render(<ChoreEditor chore={null} onSave={async () => {}} onCancel={noop} />);
  fireEvent.change(screen.getByPlaceholderText('e.g. Set the table for dinner'), { target: { value: 'Dishes' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Assign to at least one kid.');
  fireEvent.click(screen.getByText('Ada'));
  expect(screen.queryByRole('alert')).toBeNull();
});

describe('the on/off switches in the event and reward editors', () => {
  it('names the all-day switch, says whether it is on, and saves it', async () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    const onSave = vi.fn(async (_e: Event) => {});
    render(<EventEditor event={null} onSave={onSave} onCancel={noop} />);
    const allDay = screen.getByRole('switch', { name: 'All day' });
    expect(allDay).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(allDay);
    expect(allDay).toHaveAttribute('aria-checked', 'true');

    fireEvent.change(screen.getByPlaceholderText('e.g. Soccer practice'), { target: { value: 'Camp' } });
    fireEvent.click(screen.getByText('Ada'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].allDay).toBe(true);
  });

  it('names the date and time fields', () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    render(<EventEditor event={null} onSave={async () => {}} onCancel={noop} />);
    for (const name of ['Start date', 'Start time', 'End date', 'End time']) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
  });

  it('names the reward switch, says whether it is on, and saves it', async () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    const onSave = vi.fn(async (_r: Reward) => {});
    render(<RewardEditor reward={null} onSave={onSave} onCancel={noop} />);
    const shown = screen.getByRole('switch', { name: 'Show to kids' });
    expect(shown).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(shown);
    expect(shown).toHaveAttribute('aria-checked', 'false');

    fireEvent.change(screen.getByPlaceholderText('e.g. Extra screen time'), { target: { value: 'Movie' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].active).toBe(false);
  });
});
