import { useEffect } from 'react';

/**
 * Enables seamless Apple Pencil Scribble & Android S-Pen handwriting-to-text
 * on any input/textarea AND ensures stylus taps reliably trigger buttons,
 * links, and dialog actions across the entire app even with micro-slip on glass.
 */
export function PencilScribbleSupport() {
  useEffect(() => {
    let penDownTarget: HTMLElement | null = null;
    let penDownX = 0;
    let penDownY = 0;
    let nativeClicked = false;

    const onClick = () => {
      nativeClicked = true;
    };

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

      const clickable = target.closest(
        'button:not([disabled]), [role="button"]:not([aria-disabled="true"]), a[href], label'
      ) as HTMLElement | null;

      if (clickable) {
        penDownTarget = clickable;
        penDownX = e.clientX;
        penDownY = e.clientY;
        nativeClicked = false;
      } else {
        penDownTarget = null;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'pen' || !penDownTarget) return;
      const targetToClick = penDownTarget;
      const dist = Math.hypot(e.clientX - penDownX, e.clientY - penDownY);
      penDownTarget = null;

      if (dist <= 16) {
        window.setTimeout(() => {
          if (!nativeClicked && document.contains(targetToClick)) {
            targetToClick.click();
          }
        }, 0);
      }
    };

    document.addEventListener('click', onClick, { passive: true, capture: true });
    document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    document.addEventListener('pointerup', onPointerUp, { passive: true, capture: true });
    return () => {
      document.removeEventListener('click', onClick, { capture: true });
      document.removeEventListener('pointerdown', onPointerDown, { capture: true });
      document.removeEventListener('pointerup', onPointerUp, { capture: true });
    };
  }, []);

  return null;
}
