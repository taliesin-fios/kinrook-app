/**
 * Calendar links (iCal) come first; Google sign-in is offered but marked
 * limited until Google verifies KinRook's app (decision 2026-12-10).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarSourceEditor } from '../src/components/parents/CalendarSourceEditor';

afterEach(() => cleanup());

function typeButtons(): string[] {
  return screen.getAllByRole('button')
    .map((b) => b.textContent ?? '')
    .filter((t) => /Calendar link|Google Calendar|Outlook|CalDAV/.test(t));
}

describe('adding a calendar', () => {
  it('lists the calendar link first and selects it by default', () => {
    render(<CalendarSourceEditor source={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    const order = typeButtons();
    expect(order[0]).toMatch(/Calendar link \(iCal\)/);
    expect(order[1]).toMatch(/Google Calendar/);
    // The link field is showing, and the Google panel is not.
    expect(screen.getByText('Calendar link (iCal or webcal)')).toBeTruthy();
    expect(screen.queryByTestId('google-limited-note')).toBeNull();
  });

  it('labels Google as limited and explains why when chosen', async () => {
    const user = userEvent.setup();
    render(<CalendarSourceEditor source={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('Limited for now')).toBeTruthy();
    await user.click(screen.getByText('Google Calendar'));
    const note = screen.getByTestId('google-limited-note');
    expect(note.textContent).toMatch(/Google has not reviewed KinRook yet/);
    expect(note.textContent).toMatch(/Calendar link \(iCal\)/);
  });
});
