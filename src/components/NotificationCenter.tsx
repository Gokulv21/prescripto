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
import { Badge } from '@/components/ui/badge';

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
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();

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
      // Super Admin sees all reset requests across the platform
      if (isSuper) return true;
      // Clinic owners/doctors see staff and doctor requests for their clinic
      if (isOwner || isDoctor) {
        if (req.clinic_id === clinicId && (req.requester_role === 'staff' || req.requester_role === 'doctor')) {
          return true;
        }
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
      } catch { }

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
    } catch {}
    const markSynced = () => {
      try { sessionStorage.setItem('prescripto_push_synced', syncKey); } catch {}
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

    if (isOwner || isSuper) {
      channel = channel.on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'password_reset_requests'
      }, (payload: any) => {
        if (payload.eventType === 'INSERT') {
          if (isSoundEnabledForUser(user?.id)) playChime();
          const base = import.meta.env.BASE_URL || '/';
          triggerNativePwaNotification({
            title: 'Password Reset Request',
            body: `${payload.new?.email || 'A staff member'} requested a password reset.`,
            tag: `reset-${payload.new?.id || Date.now()}`,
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
            ? (slug ? `${slug}/appointments?tab=schedules` : 'appointments?tab=schedules')
            : (nType === 'appointment_booked' || nType === 'appointment_cancelled')
              ? `${slug ? `${slug}/appointments` : 'appointments'}${extractedApptDate ? `?date=${extractedApptDate}` : ''}`
              : (slug ? `${slug}/dashboard` : 'dashboard');
        triggerNativePwaNotification({
          title: nTitle,
          body: nMsg,
          tag: `notif-${payload.new?.id || Date.now()}`,
          userId: user?.id,
          url: `${base}${targetRoute}`,
        });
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
    if (newPassword.length < 6) {
      toast.error('Password must be at least 6 characters');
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
        } catch { }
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
    } catch { }
    setSystemNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
    try {
      await supabase.from('notifications').update({ is_read: true }).eq('id', id);
    } catch { }
  };

  // Mark all as read
  const markAllAsRead = async () => {
    const allIds = systemNotifications.map(n => n.id);
    const updated = Array.from(new Set([...readIds, ...allIds]));
    setReadIds(updated);
    try {
      localStorage.setItem(getReadKey(user?.id), JSON.stringify(updated));
    } catch { }
    setSystemNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
    try {
      await supabase.from('notifications').update({ is_read: true }).in('id', allIds);
    } catch { }
    toast.success('All notifications marked as read');
  };

  // Permanently dismiss a single notification
  const dismissNotification = async (id: string) => {
    const updated = Array.from(new Set([...dismissedIds, id]));
    setDismissedIds(updated);
    try {
      localStorage.setItem(getDismissedKey(user?.id), JSON.stringify(updated));
    } catch { }
    setSystemNotifications(prev => prev.filter(n => n.id !== id));
    try {
      await supabase.from('notifications').delete().eq('id', id);
    } catch { }
  };

  // Permanently delete ALL notifications for this user
  const deleteAllNotifications = async () => {
    const allIds = systemNotifications.map(n => n.id);
    const updated = Array.from(new Set([...dismissedIds, ...allIds]));
    setDismissedIds(updated);
    try {
      localStorage.setItem(getDismissedKey(user?.id), JSON.stringify(updated));
    } catch { }
    setSystemNotifications([]);
    try {
      await supabase.from('notifications').delete().in('id', allIds);
    } catch { }
    toast.success('All notifications cleared');
  };

  const unreadSystemNotifs = systemNotifications.filter(n => !n.is_read && !readIds.includes(n.id));
  const totalCount = requests.length + unreadSystemNotifs.length + pendingRevisions.length;

  if (!user) return null;


  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="relative group hover:bg-primary/5 transition-all rounded-full h-10 w-10">
            <Bell className="w-5 h-5 text-slate-600 dark:text-slate-400 group-hover:text-primary transition-colors" />
            {totalCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-red-600 text-white text-[10px] font-black border-2 border-white dark:border-slate-900 rounded-full flex items-center justify-center shadow-sm">
                {totalCount > 9 ? '9+' : totalCount}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="w-[calc(100vw-1.5rem)] max-w-[380px] max-h-[75dvh] overflow-y-auto overflow-x-hidden p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl rounded-2xl mt-1"
        >
          <div className="px-2 pb-2.5 border-b border-slate-200 dark:border-slate-800 mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">Notifications</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  setSoundEnabledForUser(user?.id, next);
                  if (next) playChime();
                }}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
                title={soundEnabled ? 'Sound Alerts ON (click to mute)' : 'Sound Alerts Muted (click to unmute)'}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-600" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
              </button>
              {totalCount > 0 && <Badge variant="outline" className="bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 text-[10px] font-black">{totalCount} new</Badge>}
              {unreadSystemNotifs.length > 0 && (
                <button
                  onClick={markAllAsRead}
                  className="text-[10px] font-black text-blue-600 dark:text-blue-400 hover:text-blue-700 uppercase tracking-wider flex items-center gap-0.5 transition-colors"
                  title="Mark all as read"
                >
                  <Check className="w-3 h-3" />
                  Read all
                </button>
              )}
              {systemNotifications.length > 0 && (
                <button
                  onClick={deleteAllNotifications}
                  className="text-[10px] font-black text-slate-500 hover:text-red-600 uppercase tracking-wider flex items-center gap-0.5 transition-colors"
                  title="Clear all notifications"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear all
                </button>
              )}
            </div>
          </div>

          {notifPerm === 'default' && (
            <div className="mx-1 mb-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px] font-bold text-amber-800 dark:text-amber-200">
                <BellRing className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Turn on phone push alerts &amp; sound</span>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={async () => {
                  const p = await requestPwaNotificationPermission();
                  setNotifPerm(p);
                  if (p === 'granted') {
                    setPushEnabled(true);
                    setPushEnabledForUser(user?.id, true);
                    void subscribeBrowserToWebPush({ userId: user?.id, clinicId: profile?.clinic_id || undefined });
                    playChime();
                    toast.success('Phone notifications enabled!');
                  }
                }}
                className="h-7 rounded-lg text-[10px] font-black px-2.5 bg-amber-600 hover:bg-amber-700 text-white shrink-0"
              >
                Enable
              </Button>
            </div>
          )}

          <div className="space-y-1 max-h-[70vh] overflow-auto no-scrollbar">
            {/* Pending Bill Edit Approvals (Highlighted at Top for Owners) */}
            {(isOwner || isSuper) && pendingRevisions.length > 0 && (
              <div className="mb-2 space-y-1">
                <p className="px-3 py-1 text-[9px] font-black text-amber-600 dark:text-amber-400 uppercase tracking-widest">
                  Pending Bill Approvals ({pendingRevisions.length})
                </p>
                {pendingRevisions.map((rev) => (
                  <div
                    key={rev.id}
                    onClick={() => navigate(slug ? `/${slug}/billing?tab=approvals` : '/billing?tab=approvals')}
                    className="p-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/25 cursor-pointer transition-all flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-black text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <Receipt className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        Bill Edit: {rev.clinic_invoices?.invoice_number || 'Invoice'}
                      </p>
                      <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                        Proposed Total: ₹{Number(rev.proposed_total || 0).toFixed(0)} · Tap to review
                      </p>
                    </div>
                    <span className="text-[10px] font-black text-amber-700 dark:text-amber-300 shrink-0">
                      Review →
                    </span>
                  </div>
                ))}
              </div>
            )}

            {systemNotifications.length > 0 && (
              <div className="mb-2">
                {systemNotifications.map(notif => (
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
                        navigate(slug ? `/${slug}/appointments?tab=schedules` : '/appointments?tab=schedules');
                      }
                    }}
                    className={cn(
                      "p-3.5 rounded-xl border transition-all relative group mb-1.5 cursor-pointer",
                      notif.is_read
                        ? "bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/70"
                        : notif.title === 'CALLING PATIENT'
                          ? "bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 border-l-4 border-l-red-600 animate-pulse"
                          : "bg-blue-50/80 dark:bg-blue-950/35 border-blue-200 dark:border-blue-800/70 border-l-4 border-l-blue-600"
                    )}
                  >
                    {/* Action buttons on top right: Mark read & Dismiss */}
                    <div className="absolute top-2.5 right-2.5 flex items-center gap-1">
                      {!notif.is_read && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            markAsRead(notif.id);
                          }}
                          className="w-5 h-5 rounded-full bg-blue-100 dark:bg-blue-900/60 hover:bg-blue-600 hover:text-white text-blue-700 dark:text-blue-300 flex items-center justify-center transition-all"
                          title="Mark as read"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          dismissNotification(notif.id);
                        }}
                        className="w-5 h-5 rounded-full bg-slate-200/80 dark:bg-slate-700 hover:bg-red-500 hover:text-white text-slate-600 dark:text-slate-300 flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition-all"
                        title="Delete notification"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-1 pr-6">
                      <p className={cn(
                        "text-xs font-black uppercase tracking-tight flex items-center gap-1.5",
                        notif.title === 'CALLING PATIENT' ? "text-red-600 dark:text-red-400" :
                          notif.type === 'error' ? "text-red-600 dark:text-red-400" :
                            notif.type === 'success' ? "text-emerald-700 dark:text-emerald-400" : "text-blue-700 dark:text-blue-400"
                      )}>
                        {notif.title === 'CALLING PATIENT' && <PhoneCall className="w-3.5 h-3.5 text-red-500 animate-pulse shrink-0" />}
                        {notif.title}
                      </p>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                        {notif.message}
                      </p>
                      <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mt-0.5">
                        {new Date(notif.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Password Reset Requests */}
            {requests.length > 0 && (
              <div className="pt-2 border-t border-primary/5">
                <p className="px-3 py-1 text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Access Requests</p>
                {requests.map(req => (
                  <div key={req.id} className="p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-white/5 transition-all border border-transparent hover:border-slate-100 dark:hover:border-white/10 group">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1">
                        <p className="text-[12px] font-bold text-slate-900 dark:text-white leading-tight">{req.email}</p>
                        <p className="text-[10px] text-muted-foreground mt-1">
                          Requested Password Reset <span className="font-bold text-primary uppercase text-[9px]">({req.requester_role})</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-3 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Button
                        size="sm"
                        onClick={() => handleApprove(req)}
                        className="h-7 text-[10px] px-3 bg-primary/10 text-primary hover:bg-primary hover:text-white border-none shadow-none font-black uppercase tracking-wider"
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleReject(req.id)}
                        className="h-7 text-[10px] px-3 text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 font-black uppercase tracking-wider"
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {requests.length === 0 && systemNotifications.length === 0 && (
              <div className="py-12 text-center text-xs text-muted-foreground italic flex flex-col items-center gap-2">
                <Bell className="w-8 h-8 opacity-10 mb-2" />
                No pending notifications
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
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-primary transition-colors"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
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
              disabled={saving || !newPassword || newPassword !== confirmPassword}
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
