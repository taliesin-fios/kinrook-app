/**
 * A chore's photo proof, loaded from the photos store only when shown.
 *
 * Before database v4 every photo lived inline in its chore instance, so
 * loading chores loaded every photo ever taken (audit P8: 112 MB of heap at
 * two years). Now an instance only says `hasPhoto`, and this component reads
 * that one photo when it mounts. A legacy inline `photoDataUrl` - one the
 * upgrade could not move - is still shown directly.
 *
 * Renders nothing while loading, and nothing at all when there is no photo,
 * including one that retention has since removed.
 */
import { useEffect, useState } from 'react';
import type { ChoreInstance } from '../../types';
import { photoGet } from '../../db/indexedDB';
import { photoToDataUrl } from '../../lib/photoBytes';

interface ProofPhotoProps {
  instance: Pick<ChoreInstance, 'id' | 'hasPhoto' | 'photoDataUrl' | 'photoTakenAt'>;
  alt: string;
  size: number;
  className?: string;
  title?: string;
}

export function ProofPhoto({ instance, alt, size, className, title }: ProofPhotoProps) {
  const inline = instance.photoDataUrl;
  const wanted = !inline && instance.hasPhoto === true;
  const [loaded, setLoaded] = useState<{ id: string; src: string | null } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    photoGet(instance.id)
      .then((p) => { if (live) setLoaded({ id: instance.id, src: p ? photoToDataUrl(p) : null }); })
      .catch(() => { if (live) setLoaded({ id: instance.id, src: null }); });
    return () => { live = false; };
    // photoTakenAt changes on a retake: the stored photo was replaced.
  }, [wanted, instance.id, instance.photoTakenAt]);

  const src = inline ?? (wanted && loaded?.id === instance.id ? loaded.src : null);
  if (!src) return null;
  return (
    <img
      src={src}
      alt={alt}
      title={title}
      className={className}
      style={{ width: size, height: size }}
      data-testid="proof-photo"
    />
  );
}
