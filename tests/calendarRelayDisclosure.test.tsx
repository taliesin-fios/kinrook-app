/**
 * M04 (independent QA review): the calendar relay was explained in the README
 * but not on the screen where a parent pastes a private calendar link.
 *
 * In a web build with a relay, the editor now says what the relay is, who runs
 * it, and that the link is a credential - and lets the parent keep a link off
 * the relay. Builds that never use a relay (none configured, or the desktop
 * app) say nothing about it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarSourceEditor } from '../src/components/parents/CalendarSourceEditor';
import { useFamilyStore } from '../src/store/familyStore';
import type { CalendarSource } from '../src/types';

const PARENT = { id: 'p1', name: 'Pat', role: 'parent' as const, color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' };

beforeEach(() => { useFamilyStore.setState({ members: [PARENT] }); });
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  delete (window as { kinrookICal?: unknown }).kinrookICal;
});

describe('calendar relay disclosure', () => {
  it('names the relay host and the opt-out in a relay build', () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', 'https://relay.example.com');
    render(<CalendarSourceEditor source={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    const note = screen.getByRole('note', { name: 'About the calendar relay' });
    expect(note).toHaveTextContent('relay.example.com');
    expect(note).toHaveTextContent(/works like a password/);
    expect(screen.getByRole('checkbox', { name: /Never send this link through the relay/ })).not.toBeChecked();
    // The "desktop only" advice is wrong when a relay is there to help.
    expect(screen.queryByText(/only sync in the KinRook desktop app, because/)).toBeNull();
  });

  it('says nothing about a relay in a build without one', () => {
    render(<CalendarSourceEditor source={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole('note', { name: 'About the calendar relay' })).toBeNull();
    expect(screen.getByText(/only sync in the KinRook desktop app/)).toBeInTheDocument();
  });

  it('says nothing about a relay in the desktop app, which never uses one', () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', 'https://relay.example.com');
    (window as { kinrookICal?: unknown }).kinrookICal = { fetch: vi.fn() };
    render(<CalendarSourceEditor source={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByRole('note', { name: 'About the calendar relay' })).toBeNull();
  });

  it('saves the parent\'s choice to keep the link off the relay, and shows it when editing', async () => {
    vi.stubEnv('VITE_ICAL_RELAY_URL', 'https://relay.example.com');
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CalendarSourceEditor source={null} onSave={onSave} onCancel={vi.fn()} />);

    await user.type(screen.getByPlaceholderText(/School Calendar/), 'School');
    await user.type(screen.getByPlaceholderText(/basic\.ics/), 'https://example.com/school.ics');
    await user.click(screen.getByRole('checkbox', { name: /Never send this link through the relay/ }));
    await user.click(screen.getByRole('button', { name: /^Save/ }));

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0] as CalendarSource;
    expect(saved.directOnly).toBe(true);

    cleanup();
    render(<CalendarSourceEditor source={saved} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: /Never send this link through the relay/ })).toBeChecked();
  });
});
