/**
 * Run an editor's save and keep the editor open if it fails
 * (CODE_HEALTH_AUDIT.md C24). The editors used to call `onSave` without
 * awaiting it, so a rejected write was an unhandled rejection and the parent
 * never heard. Admin's handlers only close the editor after the write
 * resolves, so on failure the form - and everything typed into it - stays put
 * with a plain message, and Save can simply be pressed again.
 */
import { useRef, useState } from 'react';
import { describeSaveError } from '../lib/saveStatus';

export function useSaveAction() {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A ref, not the state, so a double tap in one frame cannot save twice.
  const inFlight = useRef(false);

  async function runSave(save: () => void | Promise<void>): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await save();
    } catch (err) {
      console.error('Save failed:', err);
      setSaveError(describeSaveError(err));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return { saving, saveError, runSave };
}
