/**
 * A routine restored from a damaged or hand-edited backup can hold anything in
 * its optional fields. The child's card already copes; the parent editor must
 * open it too, rather than crash the Family Settings screen.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { RoutineEditor } from '../src/components/parents/RoutineEditor';
import type { Routine } from '../src/types';

afterEach(cleanup);

describe('RoutineEditor with damaged stored fields', () => {
  it('opens a routine whose bring list and times are the wrong type', () => {
    const damaged = {
      id: 'r1', title: 'Morning', icon: '🌅', order: 0, active: true,
      startTime: 7, endTime: null, bringItems: 'Lunch',
      createdBy: 'p1', updatedAt: '2026-10-01T00:00:00.000Z',
    } as unknown as Routine;

    expect(() =>
      render(
        <RoutineEditor routine={damaged} allChores={[]} nextOrder={1} parentId="p1" onSave={() => {}} onCancel={() => {}} />
      )
    ).not.toThrow();
    expect(screen.getByDisplayValue('Morning')).toBeTruthy();
  });
});
