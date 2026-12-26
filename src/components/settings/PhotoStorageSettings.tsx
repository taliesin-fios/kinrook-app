/**
 * Admin -> Data & Advanced -> Photo proof: how much space photos use, and how
 * long they are kept (audit P8). Self-contained so AdminScreen only places it.
 */
import { useEffect, useState } from 'react';
import { photoStats } from '../../db/indexedDB';
import {
  loadPhotoRetentionDays, savePhotoRetentionDays, formatPhotoUsage,
  type PhotoRetentionDays,
} from '../../lib/photoPrefs';
import { SegmentedControl } from './SegmentedControl';

const RETENTION_OPTIONS: readonly { value: PhotoRetentionDays; label: string }[] = [
  { value: 0,   label: 'Forever' },
  { value: 30,  label: '30 days' },
  { value: 90,  label: '90 days' },
  { value: 365, label: '1 year' },
];

export function PhotoStorageSettings() {
  const [days, setDays] = useState<PhotoRetentionDays | null>(null);
  const [usage, setUsage] = useState<{ count: number; bytes: number } | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([loadPhotoRetentionDays(), photoStats()])
      .then(([d, u]) => { if (live) { setDays(d); setUsage(u); } })
      .catch(() => { /* the section just shows its defaults */ });
    return () => { live = false; };
  }, []);

  async function choose(next: PhotoRetentionDays) {
    setDays(next);
    await savePhotoRetentionDays(next);
  }

  return (
    <>
      <SegmentedControl
        options={RETENTION_OPTIONS}
        value={days ?? 0}
        onChange={(v) => { void choose(v); }}
        ariaLabel="How long photo proof is kept"
      />
      <p className="text-sm px-1 pt-1" style={{ color: 'var(--th-text-muted)' }}>
        {usage ? `${formatPhotoUsage(usage.count, usage.bytes)} ` : ''}
        {days !== null && days > 0
          ? 'Older photos are deleted the next time KinRook starts or at midnight. The chores themselves stay in the history.'
          : 'Photos are kept until you choose a shorter time. The chores themselves always stay in the history.'}
      </p>
    </>
  );
}
