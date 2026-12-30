import { useEffect, useRef } from 'react';

interface ModalEntry {
  id: symbol;
  modalKey: string;
  onClose: () => void;
  poppedByBack: boolean;
}

const modalStack: ModalEntry[] = [];
let activeDummyHistoryCount = 0;
let ignoreNextPopCount = 0;
let lastHandledPopEvent: Event | null = null;
let listenerAttached = false;

function handleGlobalPopState(event: PopStateEvent) {
  if (ignoreNextPopCount > 0) {
    ignoreNextPopCount--;
    lastHandledPopEvent = event;
    return;
  }

  if (modalStack.length > 0) {
    const top = modalStack.pop()!;
    top.poppedByBack = true;
    if (activeDummyHistoryCount > 0) {
      activeDummyHistoryCount--;
    }
    lastHandledPopEvent = event;
    try {
      top.onClose();
    } catch (err) {
      console.warn('[backNavigation] Modal onClose notice:', err);
    }
  }
}

function ensureListener() {
  if (typeof window !== 'undefined' && !listenerAttached) {
    window.addEventListener('popstate', handleGlobalPopState);
    listenerAttached = true;
  }
}

/**
 * Returns true if a modal/overlay was just closed by this exact Back PopStateEvent,
 * a modal is currently open, or an internal dummy-history pop is in flight.
 */
export function wasHandledByModalBack(event?: PopStateEvent): boolean {
  if (ignoreNextPopCount > 0 || modalStack.length > 0) return true;
  return Boolean(event && lastHandledPopEvent === event);
}

/**
 * Clears the active dummy modal marker from history.state when navigating away
 * directly (e.g. tapping a route inside a drawer), preventing modal cleanup from
 * firing an errant history.back().
 */
export function clearModalHistoryMarker() {
  if (typeof window === 'undefined') return;
  const state = window.history.state as Record<string, unknown> | null;
  if (state && '__prescriptoModalId' in state) {
    try {
      const { __prescriptoModalId: _removed, ...rest } = state;
      window.history.replaceState(rest, '');
    } catch {
      // Ignore history restrictions in restricted frames
    }
  }
}

/**
 * Intercepts mobile/browser Back button presses while a modal/dialog/overlay is open,
 * closing only that topmost overlay instead of navigating away from the current page.
 */
export function useModalBackHandler(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    ensureListener();

    const modalKey = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const entry: ModalEntry = {
      id: Symbol('modal'),
      modalKey,
      onClose: () => onCloseRef.current(),
      poppedByBack: false,
    };

    modalStack.push(entry);
    activeDummyHistoryCount++;
    try {
      window.history.pushState({ ...(window.history.state || {}), __prescriptoModalId: modalKey }, '');
    } catch {
      // Ignore history restrictions in restricted frames
    }

    return () => {
      const idx = modalStack.findIndex((m) => m.id === entry.id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }

      if (!entry.poppedByBack && activeDummyHistoryCount > 0) {
        activeDummyHistoryCount--;
        // Only pop our dummy history entry if it is STILL the active history state.
        // If the user navigated to a new route while closing (e.g. clicking a drawer menu item),
        // history.state no longer matches modalKey, so we must NOT call history.back().
        const currentModalKey = (window.history.state as { __prescriptoModalId?: string } | null)?.__prescriptoModalId;
        if (currentModalKey === modalKey) {
          ignoreNextPopCount++;
          try {
            window.history.back();
          } catch {
            ignoreNextPopCount = Math.max(0, ignoreNextPopCount - 1);
          }
        }
      }
    };
  }, [isOpen]);
}

