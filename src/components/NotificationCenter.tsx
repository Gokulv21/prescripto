import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { extractAppointmentDateFromText } from '@/lib/appointmentService';
import { Bell, BellRing, Check, X, Loader2, Eye, EyeOff, ShieldCheck, PhoneCall, Trash2, Receipt, Volume2, VolumeX } from 'lucide-react';
import {
  isRunningAsInstalledPwa,
  getNotificationPermissionState,
  requestPwaNotificationPermission,
  triggerNativePwaNotification,
  isPushEnabledForUser,
  setPushEnabledForUser,
  isSoundEnabledForUser,
  setSoundEnabledForUser,
} from '@/lib/pwaNotifications';
import { subscribeBrowserToWebPush } from '@/lib/webPush';
import { getPasswordPolicyError } from '@/lib/passwordPolicy';
import PasswordRequirements from '@/components/PasswordRequirements';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { toast } from 'sonner';

export default function NotificationCenter() {
  const { user, roles, profile } = useAuth();
  const navigate = useNavigate();
  const { slug } = useParams<{ slug?: string }>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [requests, setRequests] = useState<any[]>([]);
  const [pendingRevisions, setPendingRevisions] = useState<any[]>([]);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() => getNotificationPermissionState());
  const [pushEnabled, setPushEnabled] = useState<boolean>(() => isPushEnabledForUser(user?.id));
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isSoundEnabledForUser(user?.id));
  const [loading, setLoading] = useState(false);
  const [resetModal, setResetModal] = useState<{ open: boolean, request: any | null }>({ open: false, request: null });
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [systemNotifications, setSystemNotifications] = useState<any[]>([]);

  const playChime = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const win = window as any;
      if (!win.__prescriptoAudioCtx || win.__prescriptoAudioCtx.state === 'closed') {
        win.__prescriptoAudioCtx = new AudioCtx();
      }
      const ctx: AudioContext = win.__prescriptoAudioCtx;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const playTone = (freq: number, startTime: number, duration: number, type: 'sine' | 'triangle' | 'square' = 'triangle') => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, startTime);

        // Quick attack and quick decay for a sharp, loud alarm alert
        gain.gain.setValueAtTime(0, startTime);
        gain.gain.linearRampToValueAtTime(0.8, startTime + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(startTime);
        osc.stop(startTime + duration);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
      };

      const now = ctx.currentTime;
      // Loud, distinct 4-pulse medical cabin pager alarm (beep-beep ... beep-beep)
      playTone(987.77, now, 0.15, 'triangle');        // B5 (sharp)
      playTone(987.77, now + 0.2, 0.15, 'triangle');  // B5

      playTone(1318.51, now + 0.45, 0.15, 'triangle'); // E6 (higher pitch)
      playTone(1318.51, now + 0.65, 0.25, 'triangle'); // E6
    } catch (e) {
      console.error("Audio playback error:", e);
    }
  };


  const isSuper = Boolean(roles.includes('superadmin') || profile?.is_superadmin || profile?.role === 'superadmin');
  const isOwner = Boolean(roles.includes('owner') || profile?.role === 'owner');
  const isDoctor = Boolean(roles.includes('doctor') || profile?.role === 'doctor');
  const clinicId = profile?.clinic_id;

  const getDismissedKey = (uid?: string) => uid ? `prescripto_dismissed_notifs_${uid}` : 'prescripto_dismissed_notifs';
  const getReadKey = (uid?: string) => uid ? `prescripto_read_notifs_${uid}` : 'prescripto_read_notifs';

  const [readIds, setReadIds] = useState<string[]>(() => {
    try {
      const key = user?.id ? `prescripto_read_notifs_${user.id}` : 'prescripto_read_notifs';
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch {
      return [];
    }
  });

  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    try {
      const key = user?.id ? `prescripto_dismissed_notifs_${user.id}` : 'prescripto_dismissed_notifs';
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch {
      return [];
    }
  });

  // Re-sync local storage keys whenever user switches/logs in
  useEffect(() => {
    if (!user?.id) return;
    try {
      setReadIds(JSON.parse(localStorage.getItem(getReadKey(user.id)) || '[]'));
      setDismissedIds(JSON.parse(localStorage.getItem(getDismissedKey(user.id)) || '[]'));
    } catch {
      setReadIds([]);
      setDismissedIds([]);
    }
  }, [user?.id]);

  const fetchRequests = async () => {
    if (!isSuper && !isOwner && !isDoctor) return;

    const { data, error } = await supabase
      .from('password_reset_requests')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    if (error) {
      console.error("Error fetching password reset requests:", error);
      return;
    }

    const filtered = (data || []).filter(req => {
      // Super Admin only sees clinic owner reset requests
      if (isSuper) return req.requester_role === 'owner';
      // Clinic owners/doctors see staff and doctor requests for their clinic only
      if (isOwner || isDoctor) {
        return req.clinic_id === clinicId && (req.requester_role === 'staff' || req.requester_role === 'doctor');
      }
      return false;
    });

    setRequests(filtered);
  };

  const fetchSystemNotifications = async () => {
    if (!user) return;

    // Purge stale "CALLING PATIENT" pager alerts older than 24 hours at most once per browser session
    try {
      const purgeKey = `prescripto_notif_purged_${user.id}`;
      if (!sessionStorage.getItem(purgeKey)) {
        sessionStorage.setItem(purgeKey, '1');
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        await supabase
          .from('notifications')
          .delete()
          .eq('title', 'CALLING PATIENT')
          .lt('created_at', oneDayAgo);
      }
    } catch (e) {
      // non-fatal
    }

    const { data, error } = isSuper
      ? await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(40)
      : await supabase.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(30);

    if (!error && data) {
      let currentDismissed: string[] = [];
      let currentRead: string[] = [];
      try {
        currentDismissed = JSON.parse(localStorage.getItem(getDismissedKey(user.id)) || '[]');
        currentRead = JSON.parse(localStorage.getItem(getReadKey(user.id)) || '[]');
      } catch { /* ignore */ }

      const filtered = data
        .filter(n => {
          if (currentDismissed.includes(n.id)) return false;
          // Filter out stale patient calls older than 24 hours
          if (n.title === 'CALLING PATIENT') {
            const ageHours = (Date.now() - new Date(n.created_at).getTime()) / (1000 * 60 * 60);
            if (ageHours > 24) return false;
            // Super admin does not need specific clinic nurse patient call pagers
            if (isSuper && n.user_id !== user.id) return false;
          }
          return true;
        })
        .map(n => ({
          ...n,
          is_read: n.is_read || currentRead.includes(n.id)
        }));
      setSystemNotifications(filtered);
    }
  };

  // Auto-ask Notification permission on installed PWA launch & sync Web Push (VAPID) subscription once per session
  useEffect(() => {
    if (!user?.id) return;
    const syncKey = `${user.id}:${profile?.clinic_id || ''}`;
    try {
      if (sessionStorage.getItem('prescripto_push_synced') === syncKey) return;
    } catch { /* ignore */ }
    const markSynced = () => {
      try { sessionStorage.setItem('prescripto_push_synced', syncKey); } catch { /* ignore */ }
    };
    const perm = getNotificationPermissionState();
    if (isRunningAsInstalledPwa() && perm === 'default') {
      requestPwaNotificationPermission().then((nextPerm) => {
        setNotifPerm(nextPerm);
        if (nextPerm === 'granted' && isPushEnabledForUser(user.id)) {
          void subscribeBrowserToWebPush({ userId: user.id, clinicId: profile?.clinic_id || undefined }).then((res) => {
            if (res.ok) markSynced();
          });
        }
      });
    } else if (perm === 'granted' && pushEnabled) {
      void subscribeBrowserToWebPush({ userId: user.id, clinicId: profile?.clinic_id || undefined }).then((res) => {
        if (res.ok) markSynced();
      });
    }
  }, [user?.id, profile?.clinic_id, pushEnabled]);

  const fetchPendingRevisions = async () => {
    if ((!isOwner && !isSuper) || !clinicId) return;
    const { data } = await (supabase.from as any)('clinic_invoice_revision_requests')
      .select('id, proposed_total, status, created_at, clinic_invoices(invoice_number)')
      .eq('clinic_id', clinicId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(20);
    if (data) setPendingRevisions(data);
  };

  useEffect(() => {
    fetchRequests();
    fetchSystemNotifications();
    fetchPendingRevisions();

    let resetsTimer: ReturnType<typeof setTimeout> | null = null;
    let revisionsTimer: ReturnType<typeof setTimeout> | null = null;
    let notifsTimer: ReturnType<typeof setTimeout> | null = null;

    // Multiplex all notification listeners onto 1 Realtime channel per tab to reduce Supabase Realtime overhead
    const filter = isSuper ? undefined : `user_id=eq.${user?.id}`;
    let channel = supabase.channel(`notif_hub_${user?.id || 'guest'}`);

    if (isOwner || isDoctor || isSuper) {
      channel = channel.on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'password_reset_requests'
      }, (payload: any) => {
        const req = payload.new || {};
        const isVisibleToMe = isSuper
          ? req.requester_role === 'owner'
          : (isOwner || isDoctor) && req.clinic_id === clinicId && (req.requester_role === 'staff' || req.requester_role === 'doctor');

        if (!isVisibleToMe) return;

        if (payload.eventType === 'INSERT') {
          if (isSoundEnabledForUser(user?.id)) playChime();
          const base = import.meta.env.BASE_URL || '/';
          triggerNativePwaNotification({
            title: 'Password Reset Request',
            body: `${req.email || 'A staff member'} requested a password reset.`,
            tag: `reset-${req.id || Date.now()}`,
            userId: user?.id,
            url: `${base}${slug ? `${slug}/users` : 'users'}`,
          });
        }
        if (resetsTimer) clearTimeout(resetsTimer);
        resetsTimer = setTimeout(() => fetchRequests(), 600);
      });
    }

    if ((isOwner || isSuper) && clinicId) {
      channel = channel.on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'clinic_invoice_revision_requests',
        filter: `clinic_id=eq.${clinicId}`,
      }, (payload: any) => {
        if (payload.eventType === 'INSERT') {
          if (isSoundEnabledForUser(user?.id)) playChime();
          const amt = Number(payload.new?.proposed_total || 0).toFixed(0);
          toast.info(`Bill Approval Needed`, {
            description: `Proposed total ₹${amt}`,
            action: {
              label: 'Review',
              onClick: () => navigate(slug ? `/${slug}/billing?tab=approvals` : '/billing?tab=approvals'),
            },
          });
          const base = import.meta.env.BASE_URL || '/';
          triggerNativePwaNotification({
            title: `Bill Approval Needed`,
            body: `Staff submitted a bill revision (₹${amt}). Open Billing Approvals to review.`,
            tag: `rev-${payload.new?.id || Date.now()}`,
            userId: user?.id,
            url: `${base}${slug ? `${slug}/billing?tab=approvals` : 'billing?tab=approvals'}`,
          });
        }
        if (revisionsTimer) clearTimeout(revisionsTimer);
        revisionsTimer = setTimeout(() => fetchPendingRevisions(), 600);
      });
    }

    channel = channel.on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'notifications',
      ...(filter ? { filter } : {})
    }, (payload: any) => {
      if (payload.eventType === 'INSERT') {
        if (isSoundEnabledForUser(user?.id)) playChime();
        const nTitle = payload.new?.title || 'PreScripto Alert';
        const nMsg = payload.new?.message || 'You have a new notification.';
        toast.info(nTitle, {
          description: nMsg,
          action: {
            label: 'View',
            onClick: () => setMenuOpen(true),
          },
        });
        const base = import.meta.env.BASE_URL || '/';
        const nType = payload.new?.type;
        const extractedApptDate =
          nType === 'appointment_booked' || nType === 'appointment_cancelled'
            ? extractAppointmentDateFromText(`${nTitle} ${nMsg}`)
            : null;
        const targetRoute = nType === 'billing_approval'
          ? (slug ? `${slug}/billing?tab=approvals` : 'billing?tab=approvals')
          : nType === 'shift_approval'
            ? (slug ? `${slug}/appointments?tab=schedules&review=1` : 'appointments?tab=schedules&review=1')
            : nType === 'shift_approval_result'
              ? (slug ? `${slug}/appointments?tab=schedules` : 'appointments?tab=schedules')
              : (nType === 'appointment_booked' || nType === 'appointment_cancelled')
                ? `${slug ? `${slug}/appointments` : 'appointments'}${extractedApptDate ? `?date=${extractedApptDate}` : ''}`
                : (slug ? `${slug}/dashboard` : 'dashboard');
        // Web Push already fires for shift_approval / shift_approval_result on SW when subscribed; skip duplicate foreground popup when tab is focused
        if (
          document.visibilityState !== 'visible' ||
          (nType !== 'shift_approval' && nType !== 'shift_approval_result')
        ) {
          triggerNativePwaNotification({
            title: nTitle,
            body: nMsg,
            tag: `notif-${payload.new?.id || Date.now()}`,
            userId: user?.id,
            url: `${base}${targetRoute}`,
          });
        }
      }
      if (notifsTimer) clearTimeout(notifsTimer);
      notifsTimer = setTimeout(() => fetchSystemNotifications(), 600);
    });

    channel.subscribe();

    return () => {
      if (resetsTimer) clearTimeout(resetsTimer);
      if (revisionsTimer) clearTimeout(revisionsTimer);
      if (notifsTimer) clearTimeout(notifsTimer);
      supabase.removeChannel(channel);
    };
  }, [clinicId, isSuper, isOwner, isDoctor, user?.id]);

  const handleApprove = (req: any) => {
    setResetModal({ open: true, request: req });
    setNewPassword('');
    setConfirmPassword('');
  };

  const handleReject = async (id: string) => {
    const { error } = await supabase
      .from('password_reset_requests')
      .update({ status: 'rejected' })
      .eq('id', id);

    if (error) toast.error('Failed to reject request');
    else {
      toast.success('Request rejected');
      fetchRequests();
    }
  };

  const submitReset = async () => {
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    const passwordError = getPasswordPolicyError(newPassword);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }

    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke('admin-reset-password', {
        body: {
          userId: resetModal.request.user_id,
          newPassword,
          requestId: resetModal.request.id
        }
      });

      if (error) {
        let msg = error.message;
        try {
          if ((error as any).context && typeof (error as any).context.json === 'function') {
            const body = await (error as any).context.json();
            if (body?.error) msg = body.error;
          }
        } catch { /* ignore */ }
        throw new Error(msg || 'Failed to reset password');
      }

      toast.success('Password updated successfully');
      setResetModal({ open: false, request: null });
      fetchRequests();
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to reset password');
    } finally {
      setSaving(false);
    }
  };

  // Mark single notification as read
  const markAsRead = async (id: string) => {
    const updated = Array.from(new Set([...readIds, id]));
    setReadIds(updated);
    try {
      localStorage.setItem(getReadKey(user?.id), JSON.stringify(updated));
    } catch { /* ignore */ }
    setSystemNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
    try {
      await supabase.from('notifications').update({ is_read: true }).eq('id', id);
    } catch { /* ignore */ }
  };

  const formatCompactTime = (iso: string) => {
    const diffMins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
    if (diffMins < 1) return 'Now';
    if (diffMins < 60) return `${diffMins}m`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}h`;
    return new Date(iso).toLocaleDateString([], { day: '2-digit', month: 'short' });
  };

  const summarizeNotification = (notif: any): { title: string; summary: string } => {
    const rawTitle = String(notif.title || 'Update').trim();
    const rawMsg = String(notif.message || '').trim();

    if (notif.type === 'appointment_booked') {
      const cleaned = rawMsg
        .replace(/\(\+?\d[\d\s-]{6,}\)/g, '')
        .replace(/\s*via Public QR\.?$/i, '')
        .replace(/\s+booked\s+/i, ' · ')
        .replace(/\s+on\s+/i, ' · ')
        .replace(/\s+at\s+/i, ' ');
      return { title: 'New Appointment', summary: cleaned.trim() };
    }
    if (notif.type === 'appointment_cancelled') {
      const cleaned = rawMsg
        .replace(/\s+was cancelled.*$/i, '')
        .replace(/\(\+?\d[\d\s-]{6,}\)/g, '');
      return { title: 'Appointment Cancelled', summary: cleaned.trim() };
    }
    if (notif.type === 'shift_approval') {
      const requester = rawMsg.split(' requested ')[0]?.replace(/\s*\([^)]+\)/, '').trim();
      return {
        title: 'Approval Needed',
        summary: requester ? `${requester} · Tap to review` : rawMsg,
      };
    }
    if (notif.type === 'shift_approval_result') {
      return {
        title: rawTitle || 'Request Update',
        summary: rawMsg.replace(/^Your\s+/i, '').replace(/\s+has been approved by Clinic Owner\.?$/i, ' approved').replace(/\s+was declined\.?\s*/i, ' rejected · '),
      };
    }
    if (rawTitle === 'CALLING PATIENT') {
      return { title: 'Calling Patient', summary: rawMsg };
    }
    return {
      title: rawTitle.length > 32 ? `${rawTitle.slice(0, 30)}…` : rawTitle,
      summary: rawMsg,
    };
  };

  // Mark all as read
  const markAllAsRead = async () => {
    const allIds = systemNotifications.map(n => n.id);
    if (allIds.length === 0) return;
    const updated = Array.from(new Set([...readIds, ...allIds]));
    setReadIds(updated);
    try {
      localStorage.setItem(getReadKey(user?.id), JSON.stringify(updated));
    } catch { /* ignore */ }
    setSystemNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    try {
      await supabase.from('notifications').update({ is_read: true }).in('id', allIds);
    } catch { /* ignore */ }
    toast.success('All marked as read');
  };

  // Permanently dismiss a single notification
  const dismissNotification = async (id: string) => {
    const updated = Array.from(new Set([...dismissedIds, id]));
    setDismissedIds(updated);
    try {
      localStorage.setItem(getDismissedKey(user?.id), JSON.stringify(updated));
    } catch { /* ignore */ }
    setSystemNotifications(prev => prev.filter(n => n.id !== id));
    try {
      await supabase.from('notifications').delete().eq('id', id);
    } catch { /* ignore */ }
  };

  // Permanently delete ALL notifications for this user
  const deleteAllNotifications = async () => {
    const allIds = systemNotifications.map(n => n.id);
    if (allIds.length === 0) return;
    const updated = Array.from(new Set([...dismissedIds, ...allIds]));
    setDismissedIds(updated);
    try {
      localStorage.setItem(getDismissedKey(user?.id), JSON.stringify(updated));
    } catch { /* ignore */ }
    setSystemNotifications([]);
    try {
      await supabase.from('notifications').delete().in('id', allIds);
    } catch { /* ignore */ }
    toast.success('Notifications cleared');
  };

  const unreadSystemNotifs = systemNotifications.filter(n => !n.is_read && !readIds.includes(n.id));
  const visiblePendingRevisions = (isOwner || isSuper) ? pendingRevisions : [];
  const totalCount = requests.length + unreadSystemNotifs.length + visiblePendingRevisions.length;

  if (!user) return null;

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="relative group hover:bg-primary/5 transition-all rounded-full h-9 w-9">
            <Bell className="w-[18px] h-[18px] text-slate-600 dark:text-slate-300 group-hover:text-primary transition-colors" />
            {totalCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 bg-rose-600 text-white text-[9px] font-black border-2 border-white dark:border-slate-900 rounded-full flex items-center justify-center shadow-xs">
                {totalCount > 9 ? '9+' : totalCount}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="w-[calc(100vw-2rem)] sm:w-[320px] p-2 bg-white/[0.98] dark:bg-slate-900/[0.98] border border-slate-200/80 dark:border-white/10 shadow-2xl rounded-2xl mt-1"
        >
          {/* Compact Header */}
          <div className="px-2 pb-2 border-b border-slate-200/70 dark:border-white/[0.08] mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-extrabold tracking-tight text-slate-900 dark:text-white">
                Notifications
              </span>
              {totalCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 text-[10px] font-extrabold tabular-nums">
                  {totalCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {notifPerm === 'default' && (
                <button
                  type="button"
                  onClick={async () => {
                    const p = await requestPwaNotificationPermission();
                    setNotifPerm(p);
                    if (p === 'granted') {
                      setPushEnabled(true);
                      setPushEnabledForUser(user?.id, true);
                      void subscribeBrowserToWebPush({ userId: user?.id, clinicId: profile?.clinic_id || undefined });
                      playChime();
                      toast.success('Push alerts enabled');
                    }
                  }}
                  className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 transition-colors"
                  title="Enable browser/phone push alerts"
                >
                  <BellRing className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  setSoundEnabledForUser(user?.id, next);
                  if (next) playChime();
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
                title={soundEnabled ? 'Sound On (click to mute)' : 'Sound Muted (click to unmute)'}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-600" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
              </button>
              {unreadSystemNotifs.length > 0 && (
                <button
                  type="button"
                  onClick={markAllAsRead}
                  className="p-1.5 rounded-lg hover:bg-blue-500/10 text-blue-600 dark:text-blue-400 transition-colors"
                  title="Mark all as read"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              )}
              {systemNotifications.length > 0 && (
                <button
                  type="button"
                  onClick={deleteAllNotifications}
                  className="p-1.5 rounded-lg hover:bg-rose-500/10 text-slate-400 hover:text-rose-600 transition-colors"
                  title="Clear all notifications"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1 max-h-[340px] overflow-y-auto no-scrollbar">
            {/* Compact Pending Bill Approvals */}
            {visiblePendingRevisions.map((rev) => (
              <div
                key={`rev-${rev.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  navigate(slug ? `/${slug}/billing?tab=approvals` : '/billing?tab=approvals');
                }}
                className="px-2.5 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/15 cursor-pointer transition-colors flex items-center gap-2.5"
              >
                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold text-foreground truncate flex items-center gap-1">
                      <Receipt className="w-3 h-3 text-amber-600 shrink-0" />
                      Bill Approval
                    </p>
                    <span className="text-[10px] font-bold text-amber-600 shrink-0">
                      ₹{Number(rev.proposed_total || 0).toFixed(0)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {rev.clinic_invoices?.invoice_number || 'Invoice'} · Tap to review
                  </p>
                </div>
              </div>
            ))}

            {/* Concise System Notifications */}
            {systemNotifications.map((notif) => {
              const { title, summary } = summarizeNotification(notif);
              const isCalling = notif.title === 'CALLING PATIENT';
              return (
                <div
                  key={notif.id}
                  onClick={() => {
                    if (!notif.is_read) markAsRead(notif.id);
                    if (notif.type === 'appointment_booked' || notif.type === 'appointment_cancelled') {
                      const apptDate = extractAppointmentDateFromText(`${notif.title || ''} ${notif.message || ''}`);
                      const dateSuffix = apptDate ? `?date=${apptDate}` : '';
                      setMenuOpen(false);
                      navigate(`${slug ? `/${slug}` : ''}/appointments${dateSuffix}`);
                    } else if (notif.type === 'shift_approval') {
                      setMenuOpen(false);
                      const msgQuery = notif.message ? `&fromNotif=${encodeURIComponent(notif.message)}` : '';
                      navigate(
                        slug
                          ? `/${slug}/appointments?tab=schedules&review=1${msgQuery}`
                          : `/appointments?tab=schedules&review=1${msgQuery}`
                      );
                    } else if (notif.type === 'shift_approval_result') {
                      setMenuOpen(false);
                      navigate(slug ? `/${slug}/appointments?tab=schedules` : '/appointments?tab=schedules');
                    }
                  }}
                  className={cn(
                    "px-2.5 py-2 rounded-xl transition-colors relative group cursor-pointer flex items-start gap-2",
                    isCalling
                      ? "bg-rose-500/15 hover:bg-rose-500/20"
                      : notif.is_read
                        ? "hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] opacity-75"
                        : "bg-blue-500/[0.07] hover:bg-blue-500/[0.12]"
                  )}
                >
                  <span
                    className={cn(
                      "w-1.5 h-1.5 rounded-full mt-1.5 shrink-0",
                      isCalling
                        ? "bg-rose-500 animate-pulse"
                        : notif.is_read
                          ? "bg-transparent"
                          : "bg-blue-500"
                    )}
                  />
                  <div className="min-w-0 flex-1 pr-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className={cn(
                        "text-[11px] font-bold truncate flex items-center gap-1",
                        isCalling ? "text-rose-600 dark:text-rose-400" : "text-foreground"
                      )}>
                        {isCalling && <PhoneCall className="w-3 h-3 shrink-0" />}
                        {title}
                      </p>
                      <span className="text-[10px] font-medium text-muted-foreground shrink-0 tabular-nums">
                        {formatCompactTime(notif.created_at)}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground line-clamp-1 leading-snug mt-0.5">
                      {summary}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissNotification(notif.id);
                    }}
                    className="absolute top-2 right-1.5 w-4 h-4 rounded-full hover:bg-rose-500/15 text-slate-400 hover:text-rose-600 flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                    title="Dismiss"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

            {/* Compact Password Reset Requests */}
            {requests.map((req) => (
              <div
                key={`req-${req.id}`}
                className="px-2.5 py-2 rounded-xl bg-slate-900/[0.03] dark:bg-white/[0.04] flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold text-foreground truncate">{req.email}</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    Password reset · {req.requester_role}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    size="sm"
                    onClick={() => {
                      setMenuOpen(false);
                      handleApprove(req);
                    }}
                    className="h-6 text-[10px] px-2 rounded-lg bg-primary/15 text-primary hover:bg-primary hover:text-white border-none shadow-none font-bold"
                  >
                    Reset
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleReject(req.id)}
                    className="h-6 text-[10px] px-1.5 rounded-lg text-rose-600 hover:bg-rose-500/10 font-bold"
                  >
                    Ignore
                  </Button>
                </div>
              </div>
            ))}

            {requests.length === 0 && systemNotifications.length === 0 && visiblePendingRevisions.length === 0 && (
              <div className="py-8 text-center text-[11px] text-muted-foreground flex flex-col items-center gap-1.5">
                <Bell className="w-5 h-5 opacity-25" />
                <span>You&apos;re all caught up</span>
              </div>
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={resetModal.open} onOpenChange={(open) => !open && setResetModal({ open: false, request: null })}>
        <DialogContent className="sm:max-w-[400px] glass-thick border-primary/20 rounded-3xl overflow-hidden p-0">
          <div className="bg-primary/5 p-6 border-b border-primary/10 flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-primary/20 flex items-center justify-center text-primary">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <DialogTitle className="text-xl font-black tracking-tight">Security Review</DialogTitle>
              <DialogDescription>
                Reset password for {resetModal.request?.email} <span className="font-semibold uppercase text-xs">({resetModal.request?.requester_role})</span>
              </DialogDescription>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="space-y-2">
              <Label className="text-xs uppercase tracking-widest font-black text-slate-500">New Password</Label>
              <div className="relative">
                <Input
                  type={showPass ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="pr-10 h-11 border-primary/10 focus-visible:ring-primary/20 bg-background/50"
                  placeholder="Enter new password"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-primary transition-colors"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <PasswordRequirements value={newPassword} showReuseWarning />
            </div>
            <div className="space-y-2">
              <Label className="text-xs uppercase tracking-widest font-black text-slate-500">Confirm Password</Label>
              <Input
                type={showPass ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="h-11 border-primary/10 focus-visible:ring-primary/20 bg-background/50"
                placeholder="Repeat password"
              />
            </div>
          </div>

          <DialogFooter className="p-6 bg-slate-50/50 dark:bg-white/5 gap-3 sm:gap-0">
            <Button variant="ghost" onClick={() => setResetModal({ open: false, request: null })} className="font-bold">Cancel</Button>
            <Button
              onClick={submitReset}
              disabled={saving || !newPassword || newPassword !== confirmPassword || Boolean(getPasswordPolicyError(newPassword))}
              className="font-black uppercase tracking-widest text-[11px] shadow-lg shadow-primary/20"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Check className="w-4 h-4 mr-2" />}
              Update Password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
