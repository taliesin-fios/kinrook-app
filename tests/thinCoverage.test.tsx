/**
 * Tests for small modules the rest of the suite reached only in passing:
 * swipe navigation, the Escape-to-close hook, proof-photo storage and
 * compression, allowance and leaderboard settings, and the family store's
 * member actions. Each one is something a family touches every day.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type React from 'react';
import { useSwipe } from '../src/hooks/useSwipe';
import { useEscapeKey } from '../src/hooks/useEscapeKey';
import { compressImage, savePhotoForInstance, removePhotoForInstance } from '../src/lib/photo';
import { photoGet, configSet } from '../src/db/indexedDB';
import {
  loadAllowanceEnabled, saveAllowanceEnabled, loadPointsPerUnit, savePointsPerUnit,
  loadCurrencySymbol, saveCurrencySymbol, loadPayouts,
  ALLOWANCE_POINTS_PER_UNIT_KEY, ALLOWANCE_PAYOUTS_KEY, ALLOWANCE_CURRENCY_SYMBOL_KEY,
} from '../src/lib/allowance';
import { loadLeaderboardEnabled, saveLeaderboardEnabled, DEFAULT_LEADERBOARD_ENABLED } from '../src/lib/leaderboard';
import { useFamilyStore, getChildSession, setChildSession } from '../src/store/familyStore';
import type { FamilyMember } from '../src/types';

const pe = (x: number, y: number) => ({ clientX: x, clientY: y }) as React.PointerEvent;

describe('useSwipe', () => {
  function setup(threshold?: number) {
    const left = vi.fn();
    const right = vi.fn();
    const { result } = renderHook(() => useSwipe({ onSwipeLeft: left, onSwipeRight: right, threshold }));
    const swipe = (x0: number, y0: number, x1: number, y1: number) => {
      result.current.onPointerDown(pe(x0, y0));
      result.current.onPointerUp(pe(x1, y1));
    };
    return { left, right, result, swipe };
  }

  it('fires left and right for a clear horizontal drag', () => {
    const { left, right, swipe } = setup();
    swipe(300, 100, 200, 110);
    expect(left).toHaveBeenCalledTimes(1);
    swipe(100, 100, 220, 90);
    expect(right).toHaveBeenCalledTimes(1);
  });

  it('ignores a drag shorter than the threshold', () => {
    const { left, right, swipe } = setup(80);
    swipe(300, 100, 230, 100);
    expect(left).not.toHaveBeenCalled();
    expect(right).not.toHaveBeenCalled();
  });

  it('ignores a mostly vertical drag, so scrolling a list does not change the page', () => {
    const { left, right, swipe } = setup();
    swipe(300, 100, 200, 180); // dx 100, dy 80: not 1.5x more horizontal
    expect(left).not.toHaveBeenCalled();
    expect(right).not.toHaveBeenCalled();
  });

  it('does nothing on pointer-up without a pointer-down, or after a cancel', () => {
    const { left, result } = setup();
    result.current.onPointerUp(pe(0, 0));
    result.current.onPointerDown(pe(300, 100));
    result.current.onPointerCancel();
    result.current.onPointerUp(pe(100, 100));
    expect(left).not.toHaveBeenCalled();
  });

  it('lets the browser keep vertical panning', () => {
    expect(setup().result.current.style.touchAction).toBe('pan-y');
  });
});

describe('useEscapeKey', () => {
  const press = (key: string) => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key })); });

  it('calls the handler on Escape and ignores other keys', () => {
    const fn = vi.fn();
    renderHook(() => useEscapeKey(fn));
    press('Enter');
    expect(fn).not.toHaveBeenCalled();
    press('Escape');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled, and stops listening once unmounted', () => {
    const fn = vi.fn();
    const { rerender, unmount } = renderHook(({ on }) => useEscapeKey(fn, on), { initialProps: { on: false } });
    press('Escape');
    expect(fn).not.toHaveBeenCalled();
    rerender({ on: true });
    press('Escape');
    expect(fn).toHaveBeenCalledTimes(1);
    unmount();
    press('Escape');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('proof photos', () => {
  it('stores a photo as bytes under its chore instance, and removes it', async () => {
    const dataUrl = 'data:image/jpeg;base64,' + btoa('fake-jpeg-bytes');
    await savePhotoForInstance('inst-photo-1', dataUrl, '2026-12-15T08:00:00.000Z');
    const rec = await photoGet('inst-photo-1');
    expect(rec?.mime).toBe('image/jpeg');
    expect(rec?.bytes.byteLength).toBe('fake-jpeg-bytes'.length);
    expect(rec?.createdAt).toBe('2026-12-15T08:00:00.000Z');
    await removePhotoForInstance('inst-photo-1');
    expect(await photoGet('inst-photo-1')).toBeUndefined();
  });

  it('refuses something that is not a photo data-URL', async () => {
    await expect(savePhotoForInstance('inst-photo-2', 'https://example.com/a.jpg')).rejects.toThrow(/not a photo/i);
    expect(await photoGet('inst-photo-2')).toBeUndefined();
  });

  it('removing a photo that was never saved does not throw', async () => {
    await expect(removePhotoForInstance('never-saved')).resolves.toBeUndefined();
  });

  describe('compressImage', () => {
    let drawn: number[] = [];
    let quality: unknown;

    beforeEach(() => {
      drawn = [];
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
      vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        if (tag !== 'canvas') return Document.prototype.createElement.call(document, tag);
        const canvas = {
          width: 0, height: 0,
          getContext: () => ({ drawImage: (_i: unknown, _x: number, _y: number, w: number, h: number) => { drawn = [w, h]; } }),
          toDataURL: (_t: string, q: unknown) => { quality = q; return 'data:image/jpeg;base64,AAAA'; },
        };
        return canvas as unknown as HTMLCanvasElement;
      }) as typeof document.createElement);
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    function stubImage(width: number, height: number, fail = false) {
      class FakeImage {
        width = width; height = height;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) { queueMicrotask(() => (fail ? this.onerror?.() : this.onload?.())); }
      }
      vi.stubGlobal('Image', FakeImage);
    }

    it('shrinks the longest edge to 320 px, keeping the aspect ratio', async () => {
      stubImage(1280, 960);
      const out = await compressImage(new Blob(['x']));
      expect(drawn).toEqual([320, 240]);
      expect(quality).toBe(0.7);
      expect(out.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    });

    it('never enlarges a small image', async () => {
      stubImage(200, 100);
      await compressImage(new Blob(['x']));
      expect(drawn).toEqual([200, 100]);
    });

    it('rejects when the image cannot be read, and still frees the object URL', async () => {
      stubImage(10, 10, true);
      await expect(compressImage(new Blob(['x']))).rejects.toThrow(/failed to load/i);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    });
  });
});

describe('allowance settings', () => {
  it('round-trips the on/off switch', async () => {
    await saveAllowanceEnabled(true);
    expect(await loadAllowanceEnabled()).toBe(true);
    await saveAllowanceEnabled(false);
    expect(await loadAllowanceEnabled()).toBe(false);
  });

  it('falls back to the default rate for a missing, zero, negative or garbled value', async () => {
    await savePointsPerUnit(25);
    const good = await loadPointsPerUnit();
    expect(good).toBe(25);
    for (const bad of ['0', '-5', 'abc', '']) {
      await configSet(ALLOWANCE_POINTS_PER_UNIT_KEY, bad);
      const v = await loadPointsPerUnit();
      expect(v).toBeGreaterThan(0);
      expect(v).not.toBe(25);
    }
  });

  it('stores the rate as a whole number of at least 1', async () => {
    await savePointsPerUnit(0.2);
    expect(await loadPointsPerUnit()).toBe(1);
    await savePointsPerUnit(12.6);
    expect(await loadPointsPerUnit()).toBe(13);
  });

  it('keeps a currency symbol, and a blank one falls back to the default', async () => {
    await saveCurrencySymbol(' £ ');
    expect(await loadCurrencySymbol()).toBe('£');
    await saveCurrencySymbol('   ');
    const fallback = await loadCurrencySymbol();
    expect(fallback.trim()).not.toBe('');
    await configSet(ALLOWANCE_CURRENCY_SYMBOL_KEY, '  ');
    expect(await loadCurrencySymbol()).toBe(fallback);
  });

  it('reads a damaged payout log as empty rather than crashing', async () => {
    await configSet(ALLOWANCE_PAYOUTS_KEY, '{not json');
    expect(await loadPayouts()).toEqual([]);
    await configSet(ALLOWANCE_PAYOUTS_KEY, '{"a":1}');
    expect(await loadPayouts()).toEqual([]);
  });
});

describe('leaderboard setting', () => {
  it('is off until a parent turns it on, and remembers the choice', async () => {
    expect(DEFAULT_LEADERBOARD_ENABLED).toBe(false);
    await saveLeaderboardEnabled(true);
    expect(await loadLeaderboardEnabled()).toBe(true);
    await saveLeaderboardEnabled(false);
    expect(await loadLeaderboardEnabled()).toBe(false);
  });
});

describe('family store member actions', () => {
  const member = (id: string, name: string): FamilyMember => ({
    id, name, color: '#3b82f6', icon: '🦊', role: 'child', createdAt: '2026-12-01T00:00:00.000Z',
  });

  beforeEach(async () => {
    localStorage.clear();
    useFamilyStore.setState({ members: [], activeChildId: null, isParentUnlocked: false });
  });

  it('adds, updates and reloads members from the database', async () => {
    const s = useFamilyStore.getState();
    await s.addMember(member('m-store-1', 'Edgar'));
    await s.updateMember({ ...member('m-store-1', 'Edgar'), name: 'Edgar R' });
    useFamilyStore.setState({ members: [] });
    await useFamilyStore.getState().loadMembers();
    expect(useFamilyStore.getState().members.find((m) => m.id === 'm-store-1')?.name).toBe('Edgar R');
  });

  it('removing the active child also ends their session', async () => {
    const s = useFamilyStore.getState();
    await s.addMember(member('m-store-2', 'Lenore'));
    s.setActiveChild('m-store-2');
    expect(getChildSession()?.memberId).toBe('m-store-2');
    await useFamilyStore.getState().removeMember('m-store-2');
    expect(useFamilyStore.getState().activeChildId).toBeNull();
    expect(getChildSession()).toBeNull();
  });

  it('removing someone else leaves the active child alone', async () => {
    const s = useFamilyStore.getState();
    await s.addMember(member('m-store-3', 'Hugin'));
    await s.addMember(member('m-store-4', 'Munin'));
    s.setActiveChild('m-store-3');
    await useFamilyStore.getState().removeMember('m-store-4');
    expect(useFamilyStore.getState().activeChildId).toBe('m-store-3');
  });

  it('locking the parent area returns to the child whose session is saved', () => {
    setChildSession('m-store-5');
    useFamilyStore.setState({ activeChildId: null, isParentUnlocked: true });
    useFamilyStore.getState().lockParent();
    expect(useFamilyStore.getState()).toMatchObject({ isParentUnlocked: false, activeChildId: 'm-store-5' });
  });

  it('clearing the active child clears the saved session', () => {
    useFamilyStore.getState().setActiveChild('m-store-6');
    useFamilyStore.getState().setActiveChild(null);
    expect(getChildSession()).toBeNull();
  });
});
