import { useEffect } from 'react';

/**
 * Close an overlay on Escape. The Android back button handler dispatches Escape
 * when a [role="dialog"] is open, so this also makes hardware back close the overlay.
 */
export function useEscapeKey(isActive: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEscape();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, onEscape]);
}
