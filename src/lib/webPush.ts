import { supabase } from '@/integrations/supabase/client';
import { isPushEnabledForUser } from '@/lib/pwaNotifications';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function getVapidPublicKey(): string {
  return String(import.meta.env.VITE_VAPID_PUBLIC_KEY || '').trim();
}

export async function subscribeBrowserToWebPush(opts: {
  userId?: string;
  clinicId?: string;
}): Promise<{ ok: boolean; reason?: string }> {
  if (typeof window === 'undefined' || !opts.userId) {
    return { ok: false, reason: 'missing_user' };
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { ok: false, reason: 'unsupported' };
  }
  if (Notification.permission !== 'granted' || !isPushEnabledForUser(opts.userId)) {
    return { ok: false, reason: 'permission_not_granted' };
  }

  const vapidPublicKey = getVapidPublicKey();
  if (!vapidPublicKey) {
    return { ok: false, reason: 'missing_vapid_key' };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
      });
    }

    const json = subscription.toJSON();
    const endpoint = json.endpoint;
    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;
    if (!endpoint || !p256dh || !auth) {
      return { ok: false, reason: 'invalid_subscription' };
    }

    const { error } = await (supabase as any)
      .from('push_subscriptions')
      .upsert(
        {
          user_id: opts.userId,
          clinic_id: opts.clinicId || null,
          endpoint,
          p256dh,
          auth,
          user_agent: navigator.userAgent.slice(0, 240),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'endpoint' }
      );

    if (error) {
      return { ok: false, reason: error.message };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'subscribe_failed' };
  }
}

export async function unsubscribeBrowserFromWebPush(userId?: string): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.getSubscription();
    if (subscription) {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      if (userId && endpoint) {
        await (supabase as any)
          .from('push_subscriptions')
          .delete()
          .eq('user_id', userId)
          .eq('endpoint', endpoint);
      }
    }
  } catch { /* ignore */ }
}

export async function sendWebPushToUsers(opts: {
  userIds: string[];
  title: string;
  body: string;
  url?: string;
  tag?: string;
}): Promise<void> {
  const uniqueIds = Array.from(new Set(opts.userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  try {
    await supabase.functions.invoke('send-web-push', {
      body: {
        userIds: uniqueIds,
        title: opts.title,
        body: opts.body,
        url: opts.url,
        tag: opts.tag,
      },
    });
  } catch {
    // Non-fatal: in-app realtime notifications still work
  }
}
