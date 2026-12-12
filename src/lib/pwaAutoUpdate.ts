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

  const handleUpdateReady = () => {
    if (refreshing) return;
    if (isUserBusy()) {
      if (!pendingReload) {
        pendingReload = true;
        toast.info('New update ready — will apply automatically when you finish.', {
          duration: 4000,
        });
      }
    } else {
      triggerReload();
    }
  };

  navigator.serviceWorker.addEventListener('controllerchange', handleUpdateReady);

  const flushPendingIfSafe = () => {
    if (pendingReload && !refreshing && !isUserBusy()) {
      triggerReload();
    }
  };

  // Detect both back/forward navigation and React Router pushState navigation
  window.addEventListener('popstate', flushPendingIfSafe);
  const origPushState = history.pushState.bind(history);
  history.pushState = (...args) => {
    origPushState(...args);
    setTimeout(flushPendingIfSafe, 150);
  };

  const checkForUpdates = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        if (reg.waiting) {
          handleUpdateReady();
          return;
        }
        await reg.update();
        if (reg.waiting) {
          handleUpdateReady();
        }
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

  // Run an initial check shortly after load, then every 60s while tab is visible
  setTimeout(checkForUpdates, 5_000);
  setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
}
