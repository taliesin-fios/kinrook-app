/**
 * Boot goes straight from loading to the family's screen.
 *
 * KinRook used to open on a shared beta passcode (BetaGate, `kinrook:beta-auth`
 * in localStorage) before it would even open the database. The app is now free
 * for any family, so nothing may stand between launch and either onboarding
 * (no family yet) or the family dashboard (a family exists).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import App from '../src/App';
import { __resetDbSingleton, dbClearFamilyData, dbPutMany } from '../src/db/indexedDB';
import { seedMembers } from '../src/db/seeds';

describe('App boot without a gate', () => {
  beforeEach(async () => {
    localStorage.clear();
    await dbClearFamilyData();
  });

  it('opens onboarding on a fresh device with no passcode screen', async () => {
    render(<App />);

    await waitFor(() => expect(screen.getByText(/welcome to kinrook/i)).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.queryByText(/access code/i)).toBeNull();
    expect(screen.queryByText(/kinrook beta/i)).toBeNull();
  });

  it('opens the family dashboard when a family already exists', async () => {
    await dbPutMany('familyMembers', seedMembers);
    render(<App />);

    await waitFor(() => expect(screen.getByText("Who's home?")).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.queryByText(/access code/i)).toBeNull();
  });

  it('ignores a leftover beta flag from an older install', async () => {
    localStorage.setItem('kinrook:beta-auth', 'false');
    render(<App />);

    await waitFor(() => expect(screen.getByText(/welcome to kinrook/i)).toBeInTheDocument(), { timeout: 5000 });
  });

  it('a database that will not open shows the error with a free-space hint and Try again', async () => {
    __resetDbSingleton();
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('The upgrade was aborted.', 'AbortError');
    });
    try {
      render(<App />);
      await waitFor(() => expect(screen.getByText('KinRook could not start')).toBeInTheDocument(), { timeout: 5000 });
      expect(screen.getByTestId('boot-error-hint')).toHaveTextContent(/low on storage space/i);
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    } finally {
      spy.mockRestore();
      __resetDbSingleton();
    }
  });
});
