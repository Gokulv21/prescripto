import { useEffect } from 'react';

const EDITABLE_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), [contenteditable="true"]';

const CLICKABLE_SELECTOR =
  'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], a[href], label, select:not(:disabled), input[type="checkbox"]:not(:disabled), input[type="radio"]:not(:disabled)';

/**
 * Global Apple Pencil & Android S-Pen UX bridge:
 * 1) Focuses inputs immediately on pen pointerdown for Scribble handwriting-to-text.
 * 2) When tapping buttons/tabs/selects/checkboxes with a pen, blurs any active text
 *    field (flushing Scribble composition) and guarantees click activation even when
 *    hard stylus nibs slide a few pixels on glass and browsers suppress native click.
 */
export function PencilScribbleSupport() {
  useEffect(() => {
    let pendingTap: {
      pointerId: number;
      control: HTMLElement;
      startX: number;
      startY: number;
      ts: number;
      nativeClickFired: boolean;
    } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Never interfere with drawing canvases, range sliders, or explicit opt-outs
      if (target.closest('canvas, input[type="range"], [data-no-pen-synth]')) return;

      const editable = target.closest(EDITABLE_SELECTOR) as HTMLElement | null;
      if (editable) {
        pendingTap = null;
        if (document.activeElement !== editable) {
          try {
            editable.focus({ preventScroll: true });
          } catch {
            editable.focus();
          }
        }
        return;
      }

      const control = target.closest(CLICKABLE_SELECTOR) as HTMLElement | null;
      if (!control) {
        pendingTap = null;
        return;
      }

      // Flush Apple Pencil Scribble / S-Pen IME input before tapping a button like "Save Changes"
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && activeEl !== control && activeEl.matches(EDITABLE_SELECTOR)) {
        try {
          activeEl.blur();
        } catch { /* ignore */ }
      }

      pendingTap = {
        pointerId: e.pointerId,
        control,
        startX: e.clientX,
        startY: e.clientY,
        ts: performance.now(),
        nativeClickFired: false,
      };
    };

    const onClickCapture = (e: MouseEvent) => {
      if (!pendingTap) return;
      const target = e.target as Node | null;
      if (target && pendingTap.control.contains(target)) {
        pendingTap.nativeClickFired = true;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'pen' || !pendingTap) return;
      const tap = pendingTap;
      pendingTap = null;

      if (e.pointerId !== tap.pointerId) return;
      if (tap.nativeClickFired) return;
      if (performance.now() - tap.ts > 950) return;

      const dist = Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY);
      const releaseEl = document.elementFromPoint(e.clientX, e.clientY);
      const stillOnControl = Boolean(releaseEl && tap.control.contains(releaseEl));

      if (dist <= 28 && (stillOnControl || dist <= 18)) {
        window.setTimeout(() => {
          if (tap.nativeClickFired || !tap.control.isConnected) return;
          if ((tap.control as HTMLButtonElement).disabled) return;
          try {
            tap.control.click();
          } catch { /* ignore */ }
        }, 35);
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerType !== 'pen' || !pendingTap) return;
      const tap = pendingTap;
      pendingTap = null;
      if (e.pointerId !== tap.pointerId || tap.nativeClickFired) return;

      // WebKit/iPadOS sometimes emits pointercancel instead of pointerup right after Scribble focus
      const dist = Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY);
      const releaseEl = document.elementFromPoint(e.clientX, e.clientY);
      if (dist <= 12 && releaseEl && tap.control.contains(releaseEl)) {
        window.setTimeout(() => {
          if (tap.nativeClickFired || !tap.control.isConnected) return;
          if ((tap.control as HTMLButtonElement).disabled) return;
          try {
            tap.control.click();
          } catch { /* ignore */ }
        }, 35);
      }
    };

    document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    document.addEventListener('click', onClickCapture, { capture: true });
    document.addEventListener('pointerup', onPointerUp, { passive: true, capture: true });
    document.addEventListener('pointercancel', onPointerCancel, { passive: true, capture: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, { capture: true });
      document.removeEventListener('click', onClickCapture, { capture: true });
      document.removeEventListener('pointerup', onPointerUp, { capture: true });
      document.removeEventListener('pointercancel', onPointerCancel, { capture: true });
    };
  }, []);

  return null;
}
