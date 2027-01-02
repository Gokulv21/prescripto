export function isRunningAsInstalledPwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as any)?.standalone === true
  );
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isPushEnabledForUser(userId?: string): boolean {
  if (typeof window === 'undefined') return true;
  const key = userId ? `prescripto_push_enabled_${userId}` : 'prescripto_push_enabled';
  const raw = localStorage.getItem(key);
  return raw === null ? true : raw === 'true';
}

export function setPushEnabledForUser(userId: string | undefined, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const key = userId ? `prescripto_push_enabled_${userId}` : 'prescripto_push_enabled';
  localStorage.setItem(key, String(enabled));
}

export function isSoundEnabledForUser(userId?: string): boolean {
  if (typeof window === 'undefined') return true;
  const key = userId ? `prescripto_sound_enabled_${userId}` : 'prescripto_sound_enabled';
  const raw = localStorage.getItem(key);
  return raw === null ? true : raw === 'true';
}

export function setSoundEnabledForUser(userId: string | undefined, enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const key = userId ? `prescripto_sound_enabled_${userId}` : 'prescripto_sound_enabled';
  localStorage.setItem(key, String(enabled));
}

export async function requestPwaNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function triggerNativePwaNotification(opts: {
  title: string;
  body: string;
  tag?: string;
  userId?: string;
  url?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!isPushEnabledForUser(opts.userId)) return false;

  try {
    if ('vibrate' in navigator) {
      navigator.vibrate([200, 100, 200]);
    }
  } catch { /* ignore */ }

  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return false;
  }

  const baseUrl = import.meta.env.BASE_URL || '/';
  const iconUrl = `${baseUrl}logo.png`;
  const badgeUrl = `${baseUrl}badge-icon.png`;
  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean; silent?: boolean; data?: any } = {
    body: opts.body,
    icon: iconUrl,
    badge: badgeUrl,
    tag: opts.tag || `prescripto-${Date.now()}`,
    renotify: true,
    silent: false, // Use phone's default OS notification sound
    vibrate: [200, 100, 200],
    data: opts.url ? { url: opts.url } : undefined,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(opts.title, options);
        return true;
      }
    }
  } catch { /* ignore */ }

  try {
    const notif = new Notification(opts.title, options);
    notif.onclick = () => {
      try { window.focus(); } catch { /* ignore */ }
      if (opts.url) {
        window.location.assign(opts.url);
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}
