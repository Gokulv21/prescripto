import { toast } from 'sonner';

const ACTIVE_WORK_ROUTES = ['/consultation', '/nurse', '/settings', '/profile'];
const UPDATE_CHECK_INTERVAL_MS = 60_000;

function isUserBusy(): boolean {
  const path = window.location.pathname.toLowerCase();
  if (ACTIVE_WORK_ROUTES.some((route) => path.includes(route))) {
    return true;
  }

  const active = document.activeElement;
  if (
    active &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      (active as HTMLElement).isContentEditable)
  ) {
    return true;
  }

  return false;
}

export function initPwaAutoUpdate(): void {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;

  let refreshing = false;
  let pendingReload = false;

  const triggerReload = () => {
    if (refreshing) return;
    refreshing = true;
    toast.info('Updating PreScripto to the latest version...', { duration: 1500 });
    setTimeout(() => {
      window.location.reload();
    }, 800);
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    if (isUserBusy()) {
      pendingReload = true;
      toast.info('New update ready — will apply automatically when you finish.', {
        duration: 4000,
      });
    } else {
      triggerReload();
    }
  });

  // Check if a pending reload can now run safely after navigation/idle
  const flushPendingIfSafe = () => {
    if (pendingReload && !refreshing && !isUserBusy()) {
      triggerReload();
    }
  };

  window.addEventListener('popstate', flushPendingIfSafe);

  const checkForUpdates = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
      }
    } catch {
      // Ignore transient offline/network errors
    }
    flushPendingIfSafe();
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForUpdates();
    }
  });

  setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
}
