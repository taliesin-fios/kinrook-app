/**
 * useAgeGroup - returns the AgeGroup for the currently active child.
 *
 * Drives all age-adaptive UI branching in HomeScreen, ChoresScreen, and
 * RewardsScreen.  Returns 'big' (full UI, no simplification) when:
 *   • no child is active (dashboard / parent view)
 *   • the active child has no ageGroup set
 */
import { useFamilyStore } from '../store/familyStore';
import type { AgeGroup } from '../types';

export function useAgeGroup(): AgeGroup {
  const members      = useFamilyStore((s) => s.members);
  const activeChildId = useFamilyStore((s) => s.activeChildId);
  const child = members.find((m) => m.id === activeChildId);
  return child?.ageGroup ?? 'big';
}
