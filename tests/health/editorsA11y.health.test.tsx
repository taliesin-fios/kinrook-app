/**
 * Code health audit (Oct 2026), Part C1/C8: parent editors.
 *
 * C10: EventEditor leaves the end date on today when the start date moves.
 * C11: icon-only buttons with no accessible name, checked the way
 * tests/themeContrast.test.ts checks colours: render each editor and test
 * every button against one rule, so a new unlabeled button fails here.
 *
 * `it.fails` = confirmed defect, asserting the correct behaviour.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useFamilyStore } from '../../src/store/familyStore';
import { EventEditor } from '../../src/components/parents/EventEditor';
import { ChoreEditor } from '../../src/components/parents/ChoreEditor';
import { RewardEditor } from '../../src/components/parents/RewardEditor';
import { MemberEditor } from '../../src/components/parents/MemberEditor';
import { CalendarSourceEditor } from '../../src/components/parents/CalendarSourceEditor';
import { localDateStr } from '../../src/lib/utils';
import type { Event, FamilyMember } from '../../src/types';

const KID: FamilyMember = { id: 'kid-a', name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' };
const PARENT: FamilyMember = { id: 'p1', name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' };

afterEach(() => { cleanup(); });

describe('C10: EventEditor end date', () => {
  it('saves an event after only the start date is moved to tomorrow (C10)', async () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    const onSave = vi.fn(async () => {});
    const { container } = render(<EventEditor event={null} onSave={onSave} onCancel={() => {}} />);

    fireEvent.change(container.querySelector('input[type="text"]')!, { target: { value: 'Swim lesson' } });
    const [startDate] = container.querySelectorAll('input[type="date"]');
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    fireEvent.change(startDate, { target: { value: localDateStr(tomorrow) } });
    fireEvent.click(screen.getByText('Ada'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it('keeps the event an hour long when the start time moves (C10)', async () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    const onSave = vi.fn(async (_e: Event) => {});
    const { container } = render(<EventEditor event={null} onSave={onSave} onCancel={() => {}} />);
    fireEvent.change(container.querySelector('input[type="text"]')!, { target: { value: 'Piano' } });
    const [startTime, endTime] = container.querySelectorAll('input[type="time"]');
    fireEvent.change(startTime, { target: { value: '15:30' } });
    expect((endTime as HTMLInputElement).value).toBe('16:30');
    fireEvent.click(screen.getByText('Ada'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0];
    expect(new Date(saved.end).getTime() - new Date(saved.start).getTime()).toBe(3_600_000);
  });

  it('carries a multi-day event\'s end along with its start (C10)', () => {
    useFamilyStore.setState({ members: [PARENT, KID] });
    const event: Event = {
      id: 'e1', title: 'Camp', allDay: true, memberIds: ['kid-a'], updatedAt: '2026-10-01T00:00:00.000Z',
      start: '2026-10-12T00:00:00', end: '2026-10-14T23:59:59.999',
    };
    const { container } = render(<EventEditor event={event} onSave={async () => {}} onCancel={() => {}} />);
    const [startDate, endDate] = container.querySelectorAll('input[type="date"]');
    fireEvent.change(startDate, { target: { value: '2026-10-19' } });
    expect((endDate as HTMLInputElement).value).toBe('2026-10-21');
  });
});

/**
 * A name a screen reader can say. Letters, digits and emoji pass (readers
 * speak an emoji's name, e.g. "bed"); bare symbols such as ✕ − + ‹ do not,
 * and are read as nothing or as "multiplication x".
 */
function unnamedButtons(): string[] {
  // Testing Library computes the accessible name the same way a screen reader does.
  const named = new Set(screen.queryAllByRole('button', { name: /[\p{L}\p{N}\p{Extended_Pictographic}]/u }));
  return screen.queryAllByRole('button')
    .filter((b) => !named.has(b))
    .map((b) => b.getAttribute('aria-label') ?? (b.textContent?.trim() || b.outerHTML.slice(0, 60)));
}

const EDITORS: [string, () => ReactElement][] = [
  ['EventEditor', () => <EventEditor event={null} onSave={async () => {}} onCancel={() => {}} />],
  ['ChoreEditor', () => <ChoreEditor chore={null} onSave={() => {}} onCancel={() => {}} />],
  ['RewardEditor', () => <RewardEditor reward={null} onSave={() => {}} onCancel={() => {}} />],
  ['MemberEditor', () => <MemberEditor member={null} onSave={() => {}} onCancel={() => {}} />],
  ['CalendarSourceEditor', () => <CalendarSourceEditor source={null} onSave={async () => {}} onCancel={() => {}} />],
];

describe('C11: every editor button has a spoken name', () => {
  for (const [name, el] of EDITORS) {
    it(`${name} has no icon-only buttons without a label (C11)`, () => {
      useFamilyStore.setState({ members: [PARENT, KID] });
      render(el());
      const bad = unnamedButtons();
      console.log(`[health-a11y] ${name}: unnamed=${JSON.stringify(bad)}`);
      expect(bad).toEqual([]);
    });
  }
});

describe('H22: titles and names have a length limit', () => {
  const CAPS: [string, () => ReactElement, string, number][] = [
    ['ChoreEditor', () => <ChoreEditor chore={null} onSave={() => {}} onCancel={() => {}} />, 'e.g. Set the table for dinner', 60],
    ['RewardEditor', () => <RewardEditor reward={null} onSave={() => {}} onCancel={() => {}} />, 'e.g. Extra screen time', 60],
    ['EventEditor', () => <EventEditor event={null} onSave={async () => {}} onCancel={() => {}} />, 'e.g. Soccer practice', 80],
    ['MemberEditor', () => <MemberEditor member={null} onSave={() => {}} onCancel={() => {}} />, 'Enter name…', 24],
  ];
  for (const [name, el, placeholder, max] of CAPS) {
    it(`${name} caps its text at ${max} characters (H22)`, () => {
      useFamilyStore.setState({ members: [PARENT, KID] });
      render(el());
      expect((screen.getByPlaceholderText(placeholder) as HTMLInputElement).maxLength).toBe(max);
    });
  }
});
