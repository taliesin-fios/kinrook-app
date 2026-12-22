/**
 * Checkpoint 2: approval rules are explained where chores are authored, and
 * the path to the family-wide setting matches the new parent areas.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ChoreEditor } from '../src/components/parents/ChoreEditor';
import { useFamilyStore } from '../src/store/familyStore';
import { useChoreStore } from '../src/store/choreStore';
import type { FamilyMember } from '../src/types';

const KID: FamilyMember = { id: 'kid-a', name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' };

describe('ChoreEditor approval explainer', () => {
  beforeEach(() => { useFamilyStore.setState({ members: [KID] }); });
  afterEach(() => { cleanup(); useChoreStore.setState({ requireApprovalDefault: false }); });

  it('says points are added at once when approval is off, and explains the queue when it is on', () => {
    useChoreStore.setState({ requireApprovalDefault: false });
    render(<ChoreEditor chore={null} onSave={() => {}} onCancel={() => {}} />);
    expect(screen.getByTestId('approval-explainer')).toHaveTextContent(/as soon as a child taps done/i);
    fireEvent.click(screen.getByRole('switch', { name: /Requires approval/i }));
    const text = screen.getByTestId('approval-explainer').textContent ?? '';
    expect(text).toMatch(/Pending Approvals/);
    expect(text).toMatch(/Send back/);
  });

  it('points to Routines → Chores & Rewards when every chore needs approval', () => {
    useChoreStore.setState({ requireApprovalDefault: true });
    render(<ChoreEditor chore={null} onSave={() => {}} onCancel={() => {}} />);
    expect(screen.getByText(/Family Settings → Routines → Chores & Rewards/)).toBeInTheDocument();
    expect(screen.getByTestId('approval-explainer')).toHaveTextContent(/Pending Approvals/);
  });
});
