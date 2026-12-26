/**
 * Storage durability and failed saves (CODE_HEALTH_AUDIT.md C23, C24, C25).
 *
 * C23: nothing asked the browser to keep the family's data, and nothing told
 *      a parent when the last backup was.
 * C24: a write that failed (storage full, transaction aborted) was never
 *      reported - a tapped chore just quietly stayed undone, and the member,
 *      chore and reward editors closed or sat there without a word.
 * C25: one error boundary at the root, so a crash in one Admin section or one
 *      child tab replaced the whole kiosk with the error screen.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ChoresScreen } from '../src/screens/Chores/ChoresScreen';
import { MemberEditor } from '../src/components/parents/MemberEditor';
import { ChoreEditor } from '../src/components/parents/ChoreEditor';
import { RewardEditor } from '../src/components/parents/RewardEditor';
import { SaveFailureToast } from '../src/components/shared/SaveFailureToast';
import { SectionErrorBoundary } from '../src/components/shared/SectionErrorBoundary';
import { SettingsSection } from '../src/components/settings';
import { useChoreStore } from '../src/store/choreStore';
import { useFamilyStore } from '../src/store/familyStore';
import {
  useSaveStatusStore, describeSaveError, installSaveFailureListener,
} from '../src/lib/saveStatus';
import {
  requestPersistentStorage, recordManualBackup, getLastBackupAt,
  backupNudgeDays, formatBackupAge,
} from '../src/lib/storageDurability';
import { configSet } from '../src/db/indexedDB';
import { localDateStr } from '../src/lib/utils';
import { A, PARENT, S, chore, freshDb, seed } from './audit/harness';

const quotaError = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');
const abortError = () => new DOMException('The transaction was aborted.', 'AbortError');
const DAY = 24 * 60 * 60 * 1000;

afterEach(() => {
  cleanup();
  useSaveStatusStore.setState({ failure: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── C24: failed saves reach the family ─────────────────────────────────────

describe('C24 - a chore tap that does not save', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 21, 9, 0));
    await freshDb();
    await seed([chore('dishes', { title: 'Wash dishes' })]);
    useFamilyStore.setState({
      members: [
        { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      activeChildId: A,
    });
    await S().loadAll();
    await S().generateInstances();
  });

  it('tells the child it did not save, leaves the chore undone, and Try again saves it', async () => {
    // A tap saves through completeInstance (it decides from the stored chore).
    const realComplete = S().completeInstance;
    const failing = vi.fn().mockRejectedValueOnce(quotaError()).mockImplementation(realComplete);
    useChoreStore.setState({ completeInstance: failing });

    render(<><ChoresScreen /><SaveFailureToast /></>);
    fireEvent.click(screen.getByRole('button', { name: /Wash dishes - pending/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/didn.t save/i);
    expect(alert).toHaveTextContent(/storage/i);   // the quota case says why
    const dishes = () => S().instances.find((i) => i.choreId === 'dishes' && i.dueDate === localDateStr())!;
    expect(dishes().status).toBe('pending');
    // No undo toast for a completion that never happened.
    expect(screen.queryByText(/undo/i)).toBeNull();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    await waitFor(() => expect(dishes().status).toBe('done'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('C24 - editors wait for the save and keep what was typed', () => {
  const cases = [
    {
      name: 'MemberEditor',
      ui: (onSave: () => Promise<void>) => <MemberEditor member={null} onSave={onSave} onCancel={() => {}} />,
      field: 'Enter name…',
    },
    {
      name: 'ChoreEditor',
      ui: (onSave: () => Promise<void>) => <ChoreEditor chore={null} onSave={onSave} onCancel={() => {}} />,
      field: 'e.g. Set the table for dinner',
    },
    {
      name: 'RewardEditor',
      ui: (onSave: () => Promise<void>) => <RewardEditor reward={null} onSave={onSave} onCancel={() => {}} />,
      field: 'e.g. Extra screen time',
    },
  ];

  for (const c of cases) {
    it(`${c.name} shows a plain message and keeps the form when the save fails`, async () => {
      useFamilyStore.setState({
        members: [
          { id: PARENT, name: 'Pat', role: 'parent', color: '#888888', icon: '🧑', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: A, name: 'Ada', role: 'child', color: '#888888', icon: '🦊', createdAt: '2026-01-01T00:00:00.000Z' },
        ],
        activeChildId: A,   // ChoreEditor assigns a new chore to the active child
      });
      const onSave = vi.fn().mockRejectedValue(abortError());
      render(c.ui(onSave));
      const input = screen.getByPlaceholderText(c.field) as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'Robin' } });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole('alert')).toHaveTextContent(/didn.t save/i);
      expect((screen.getByPlaceholderText(c.field) as HTMLInputElement).value).toBe('Robin');
    });
  }
});

describe('C24 - any storage failure nobody caught still reaches the screen', () => {
  function fireRejection(reason: unknown) {
    const evt = new Event('unhandledrejection', { cancelable: true });
    Object.assign(evt, { reason, promise: Promise.resolve() });
    window.dispatchEvent(evt);
  }

  it('shows "didn\'t save" for an unhandled storage error', async () => {
    const off = installSaveFailureListener(window);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<SaveFailureToast />);
    act(() => fireRejection(abortError()));
    expect(await screen.findByRole('alert')).toHaveTextContent(/didn.t save/i);
    off();
  });

  it('does not blame storage for an unrelated rejection (a calendar fetch, say)', async () => {
    const off = installSaveFailureListener(window);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<SaveFailureToast />);
    act(() => fireRejection(new TypeError('Failed to fetch')));
    expect(screen.queryByRole('alert')).toBeNull();
    off();
  });

  it('describes storage-full and other failures in plain language', () => {
    expect(describeSaveError(quotaError())).toMatch(/storage.*full|out of storage/i);
    expect(describeSaveError(abortError())).toMatch(/didn.t save/i);
    expect(describeSaveError(abortError())).not.toMatch(/AbortError|transaction/i);
  });
});

// ── C23: storage durability ────────────────────────────────────────────────

describe('C23 - ask the browser to keep the family data', () => {
  const realStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
  afterEach(() => {
    if (realStorage) Object.defineProperty(navigator, 'storage', realStorage);
    else delete (navigator as { storage?: unknown }).storage;
  });
  const stub = (storage: unknown) =>
    Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });

  it('calls persist() when storage is not yet persistent', async () => {
    const persist = vi.fn(async () => true);
    stub({ persisted: async () => false, persist });
    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask again once storage is persistent', async () => {
    const persist = vi.fn(async () => true);
    stub({ persisted: async () => true, persist });
    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it('never throws where the API is missing or refuses', async () => {
    stub(undefined);
    expect(await requestPersistentStorage()).toBe(false);
    stub({ persisted: async () => { throw new Error('nope'); }, persist: async () => true });
    expect(await requestPersistentStorage()).toBe(false);
  });
});

describe('C23 - last backup is recorded and a parent is nudged', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 21, 9, 0));
    await freshDb();
  });

  it('a manual export counts as a backup, and the newest of manual and automatic wins', async () => {
    expect(await getLastBackupAt()).toBeUndefined();
    await configSet('lastAutoBackupAt', new Date(2026, 9, 1).toISOString());
    await recordManualBackup();
    expect(await getLastBackupAt()).toBe(new Date(2026, 9, 21, 9, 0).toISOString());
    await configSet('lastAutoBackupAt', new Date(2026, 9, 21, 10, 0).toISOString());
    expect(await getLastBackupAt()).toBe(new Date(2026, 9, 21, 10, 0).toISOString());
  });

  it('nudges past 14 days, counting from the family being set up when there is no backup yet', () => {
    const now = new Date(2026, 9, 21).getTime();
    const ago = (d: number) => new Date(now - d * DAY).toISOString();
    expect(backupNudgeDays(ago(23), ago(100), now)).toBe(23);
    expect(backupNudgeDays(ago(5), ago(100), now)).toBeNull();
    expect(backupNudgeDays(undefined, ago(20), now)).toBe(20);
    expect(backupNudgeDays(undefined, ago(3), now)).toBeNull();
    expect(backupNudgeDays(undefined, undefined, now)).toBeNull();
  });

  it('says how old the last backup is in plain words', () => {
    const now = new Date(2026, 9, 21, 9).getTime();
    expect(formatBackupAge(undefined, now)).toBe('Last backup: never');
    expect(formatBackupAge(new Date(now - 2 * 60 * 1000).toISOString(), now)).toBe('Last backup: today');
    expect(formatBackupAge(new Date(now - 1 * DAY).toISOString(), now)).toBe('Last backup: yesterday');
    expect(formatBackupAge(new Date(now - 23 * DAY).toISOString(), now)).toBe('Last backup: 23 days ago');
  });
});

// ── C25: a crash stays inside its section ──────────────────────────────────

function Boom(): never { throw new Error('render exploded'); }

describe('C25 - section-level error boundaries', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('a crash in one Admin section leaves the other sections working', () => {
    render(
      <>
        <SettingsSection title="Broken" icon="💥"><Boom /></SettingsSection>
        <SettingsSection title="Fine" icon="✅"><p>Still here</p></SettingsSection>
      </>,
    );
    expect(screen.getByText('Still here')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn.t show/i);
    expect(screen.getByText('Broken')).toBeInTheDocument();   // header survives
  });

  it('offers Close, which goes back where the caller says', () => {
    const onClose = vi.fn();
    render(<SectionErrorBoundary label="Settings" onClose={onClose}><Boom /></SectionErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent(/Settings/);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Try again re-renders the section once the problem is gone', () => {
    let broken = true;
    function Flaky() { if (broken) throw new Error('once'); return <p>Recovered</p>; }
    render(<SectionErrorBoundary label="Chores"><Flaky /></SectionErrorBoundary>);
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Recovered')).toBeInTheDocument();
  });
});
