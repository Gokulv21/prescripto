import { useEffect } from 'react';

/**
 * Enables seamless Apple Pencil Scribble & Android S-Pen handwriting-to-text
 * on any input/textarea across the entire app by ensuring pen pointerdowns
 * immediately focus editable form fields without requiring a prior finger tap.
 */
export function PencilScribbleSupport() {
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Never interfere with the prescription drawing canvas
      if (target.closest('canvas')) return;

      const editable = target.closest(
        'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), [contenteditable="true"]'
      ) as HTMLElement | null;

      if (editable && document.activeElement !== editable) {
        try {
          editable.focus({ preventScroll: true });
        } catch {
          editable.focus();
        }
      }
    };

    document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, { capture: true });
    };
  }, []);

  return null;
}
