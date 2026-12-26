import { useState, useEffect } from 'react';

export function useOrientation(): 'landscape' | 'portrait' {
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>(
    () => (window.innerWidth > window.innerHeight ? 'landscape' : 'portrait')
  );

  useEffect(() => {
    function update() {
      setOrientation(window.innerWidth > window.innerHeight ? 'landscape' : 'portrait');
    }
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return orientation;
}
