import { toast } from 'sonner';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60_000; // Check every 30 minutes instead of every 60s

export function initPwaAutoUpdate(): void {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;

  let notified = false;

  const notifyUpdateAvailable = () => {
    if (notified) return;
    notified = true;
    toast.info('A newer version of PreScripto is ready.', {
      duration: 12000,
      action: {
        label: 'Refresh',
        onClick: () => {
          navigator.serviceWorker.getRegistration().then((reg) => {
            if (reg?.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
            window.location.reload();
          }).catch(() => window.location.reload());
        },
      },
    });
  };

  // Never force-reload active sessions mid-work; let the user refresh when ready
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!notified) {
      notifyUpdateAvailable();
    }
  });

  const checkForUpdates = async () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return;
      if (reg.waiting) {
        notifyUpdateAvailable();
        return;
      }
      await reg.update();
      if (reg.waiting) {
        notifyUpdateAvailable();
      }
    } catch {
      // Ignore transient offline/network errors
    }
  };

  setTimeout(checkForUpdates, 15_000);
  setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
}
