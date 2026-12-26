/**
 * "Erase all data on this device" (Admin → Data & Advanced).
 *
 * KinRook is now handed to other families, so a device must be able to forget
 * a family completely: behind the family PIN and a typed confirmation, it
 * deletes the IndexedDB database and KinRook's local/session storage keys,
 * and the next boot opens onboarding with no sample family. It must not be
 * confused with "Replace family with sample data", which keeps settings and
 * the PIN and loads the Ravenwood family.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/App';
import { AdminScreen } from '../src/screens/Admin/AdminScreen';
import {
  __resetDbSingleton, configGet, configSet, dbGetAll, dbPutMany, onDatabaseErasedElsewhere,
} from '../src/db/indexedDB';
import { seedMembers, seedChores } from '../src/db/seeds';
import { setPinWithRecovery } from '../src/lib/pinSecurity';
import { eraseAllDeviceData, isEraseConfirmed } from '../src/lib/eraseDevice';
import { THEME_CONFIG_KEY } from '../src/lib/theme';
import { useFamilyStore } from '../src/store/familyStore';
import { freshDb } from './audit/harness';

const PIN = '2468';

/** A paid-era, beta-era family: data, settings, PIN and every storage flag. */
async function seedFamilyDevice() {
  await dbPutMany('familyMembers', seedMembers);
  await dbPutMany('chores', seedChores);
  await setPinWithRecovery(PIN);
  await configSet(THEME_CONFIG_KEY, 'woad-iron');
  await configSet('proUnlocked', 'true');
  localStorage.setItem('kinrook:childSession', JSON.stringify({ childId: 'member-kid-1' }));
  localStorage.setItem('kinrook:adminSections', '{"data":true}');
  localStorage.setItem('kinrook:ui-theme-color', '#123456');
  localStorage.setItem('kinrook:beta-auth', 'true');
  sessionStorage.setItem('kinrook:notified-events', '[]');
  // Not KinRook's: the kiosk origin (localhost:5173) can be shared.
  localStorage.setItem('other-app:setting', 'keep me');
}

/** What a reload does to the module-level database connection. */
function simulateReload() { __resetDbSingleton(); }

async function tap(user: ReturnType<typeof userEvent.setup>, digits: string) {
  for (const d of digits) await user.click(screen.getByRole('button', { name: d }));
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await freshDb();
});
afterEach(() => { cleanup(); });

describe('isEraseConfirmed', () => {
  it('accepts only the word ERASE, ignoring case and surrounding spaces', () => {
    expect(isEraseConfirmed('ERASE')).toBe(true);
    expect(isEraseConfirmed('  erase ')).toBe(true);
    expect(isEraseConfirmed('')).toBe(false);
    expect(isEraseConfirmed('ERAS')).toBe(false);
    expect(isEraseConfirmed('ERASE ALL')).toBe(false);
    expect(isEraseConfirmed('delete')).toBe(false);
  });
});

describe('eraseAllDeviceData', () => {
  it('deletes the database and every kinrook: storage key, and nothing else', async () => {
    await seedFamilyDevice();
    await eraseAllDeviceData();

    expect(localStorage.getItem('kinrook:childSession')).toBeNull();
    expect(localStorage.getItem('kinrook:adminSections')).toBeNull();
    expect(localStorage.getItem('kinrook:ui-theme-color')).toBeNull();
    expect(localStorage.getItem('kinrook:beta-auth')).toBeNull();
    expect(sessionStorage.getItem('kinrook:notified-events')).toBeNull();
    expect(localStorage.getItem('other-app:setting')).toBe('keep me');

    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).not.toContain('kinrook');
  });

  it('refuses database use until the page reloads, so nothing can write the family back', async () => {
    await seedFamilyDevice();
    await eraseAllDeviceData();

    await expect(dbGetAll('familyMembers')).rejects.toThrow(/erased/i);

    simulateReload();
    expect(await dbGetAll('familyMembers')).toEqual([]);
    expect(await dbGetAll('chores')).toEqual([]);
    expect(await configGet('parentPinHash')).toBeUndefined();
    expect(await configGet('pinRecoveryHash')).toBeUndefined();
    expect(await configGet(THEME_CONFIG_KEY)).toBeUndefined();
    expect(await configGet('proUnlocked')).toBeUndefined();
  });

  it('a failed delete leaves the family usable in this tab, not locked until a reload', async () => {
    await seedFamilyDevice();
    const spy = vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => { throw new Error('disk error'); });
    try {
      await expect(eraseAllDeviceData()).rejects.toThrow(/disk error/);
    } finally { spy.mockRestore(); }
    // Nothing was erased, and saves still work without reloading.
    expect((await dbGetAll('familyMembers')).length).toBe(seedMembers.length);
    await configSet('afterFailedErase', 'ok');
    expect(await configGet('afterFailedErase')).toBe('ok');
    expect(localStorage.getItem('kinrook:childSession')).not.toBeNull();
  });

  it('another window erasing the device stops this one from recreating the database, and asks it to reload', async () => {
    await seedFamilyDevice();
    await dbGetAll('familyMembers');            // this "tab" holds an open connection
    const reload = vi.fn();
    onDatabaseErasedElsewhere(reload);
    try {
      // The other window deletes the database directly.
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.deleteDatabase('kinrook');
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      expect(reload).toHaveBeenCalledTimes(1);
      await expect(dbGetAll('familyMembers')).rejects.toThrow(/erased/i);
      expect((await indexedDB.databases()).map((d) => d.name)).not.toContain('kinrook');
    } finally { onDatabaseErasedElsewhere(() => {}); }
  });

  it('resets the Electron window color to the default theme', async () => {
    const save = vi.fn(async () => {});
    window.kinrookTheme = { save };
    try {
      await eraseAllDeviceData();
      expect(save).toHaveBeenCalledWith('#21252f');
    } finally {
      delete window.kinrookTheme;
    }
  });
});

describe('Erase flow in Admin', () => {
  async function openErase(onErased = vi.fn()) {
    await seedFamilyDevice();
    useFamilyStore.setState({ members: seedMembers });
    const user = userEvent.setup();
    // These settings live in the Device & Data area (Checkpoint 2).
    localStorage.setItem('kinrook:adminTab', 'device');
    render(<AdminScreen onClose={vi.fn()} onErased={onErased} />);
    await waitFor(() => expect(screen.getByText('Data & Advanced')).toBeInTheDocument());
    // adminSections from the seed opened the data section; make sure.
    if (!screen.queryByText(/erase all data on this device/i)) await user.click(screen.getByText('Data & Advanced'));
    await user.click(await screen.findByText(/erase all data on this device/i));
    return { user, onErased };
  }

  it('asks for the PIN, then the typed word, then erases and hands back to boot', async () => {
    const { user, onErased } = await openErase();

    // PIN first: the rest of Admin is gone while the pad is up.
    await waitFor(() => expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument());
    expect(screen.queryByText('Data & Advanced')).toBeNull();
    await tap(user, PIN);

    const erase = await screen.findByRole('button', { name: 'Erase everything' });
    expect(erase).toBeDisabled();
    const input = screen.getByLabelText(/type erase to confirm/i);
    await user.type(input, 'eras');
    expect(erase).toBeDisabled();
    await user.type(input, 'e');
    expect(erase).toBeEnabled();

    await user.click(erase);
    await waitFor(() => expect(onErased).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem('kinrook:childSession')).toBeNull();

    simulateReload();
    expect(await dbGetAll('familyMembers')).toEqual([]);
    expect(await configGet('parentPinHash')).toBeUndefined();
  });

  it('a wrong PIN does not reach the confirmation', async () => {
    const { user, onErased } = await openErase();
    await waitFor(() => expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument());
    await tap(user, '1111');

    await waitFor(() => expect(screen.getByRole('alert').textContent).not.toBe(''));
    expect(screen.queryByRole('button', { name: 'Erase everything' })).toBeNull();
    expect(onErased).not.toHaveBeenCalled();
    expect(await dbGetAll('familyMembers')).toHaveLength(seedMembers.length);
  });

  it('cancelling at the PIN or at the confirmation keeps everything', async () => {
    const { user, onErased } = await openErase();
    await user.click(await screen.findByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.getByText(/erase all data on this device/i)).toBeInTheDocument());

    await user.click(screen.getByText(/erase all data on this device/i));
    await waitFor(() => expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument());
    await tap(user, PIN);
    await user.type(await screen.findByLabelText(/type erase to confirm/i), 'ERASE');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('button', { name: 'Erase everything' })).toBeNull();
    expect(onErased).not.toHaveBeenCalled();
    expect(await dbGetAll('familyMembers')).toHaveLength(seedMembers.length);
    expect(await configGet('parentPinHash')).toBeDefined();
  });

  it('keeps the sample-data reset, under a name that cannot be mistaken for erase', async () => {
    useFamilyStore.setState({ members: seedMembers });
    localStorage.setItem('kinrook:adminSections', '{"data":true}');
    const user = userEvent.setup();
    // These settings live in the Device & Data area (Checkpoint 2).
    localStorage.setItem('kinrook:adminTab', 'device');
    render(<AdminScreen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Data & Advanced')).toBeInTheDocument());
    if (!screen.queryByText('Replace family with sample data')) await user.click(screen.getByText('Data & Advanced'));

    expect(await screen.findByText('Replace family with sample data')).toBeInTheDocument();
    expect(screen.queryByText(/reset to sample data/i)).toBeNull();
  });
});

describe('boot after erasing', () => {
  it('opens onboarding with no sample family', async () => {
    await seedFamilyDevice();
    await eraseAllDeviceData();
    simulateReload();
    useFamilyStore.setState({ members: [], activeChildId: null });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/welcome to kinrook/i)).toBeInTheDocument(), { timeout: 5000 });
    expect(await dbGetAll('familyMembers')).toEqual([]);
    expect(await dbGetAll('chores')).toEqual([]);
  });
});
