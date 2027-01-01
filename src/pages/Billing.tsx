import { useState, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useOutletContext, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/integrations/supabase/client';
import PageBanner from '@/components/PageBanner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { motion } from 'framer-motion';
import {
  Receipt, Plus, Printer, Search, RefreshCw, SlidersHorizontal, Loader2,
  Banknote, Smartphone, Clock, CheckCircle2, Settings, AlertTriangle, Eye, ShieldCheck, X, Pencil, BarChart3, Trash2, Archive, MoreVertical
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { SwipeableTabContent } from '@/components/ui/swipeable-tabs';
import BillingModal from '@/components/billing/BillingModal';
import BillingAnalyticsTab from '@/components/billing/BillingAnalyticsTab';
import {
  cancelOrDeleteClinicInvoice,
  extractCancelledBillReason,
  fetchClinicBillingSettings,
  fetchBillingCatalog,
  fetchClinicInvoices,
  getInvoiceCustomerDisplayName,
  requestInvoiceDeletion,
  updateInvoicePaymentStatus,
  fetchInvoiceRevisionRequests,
  approveInvoiceRevision,
  rejectInvoiceRevision,
} from '@/lib/billingService';
import type { Clinic } from '@/types/clinic';
import type { ClinicInvoice } from '@/types/billing';
import ProUpgradeGate from '@/components/ProUpgradeGate';
import { isGrowthOrProFeatureUnlocked } from '@/lib/subscriptionService';

export default function Billing() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const { slug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, profile, roles } = useAuth();

  const isOwnerOrAdmin = roles.includes('owner') || roles.includes('superadmin') || clinic?.owner_id === user?.id;
  const isClinicOwnerOnly = roles.includes('owner') || clinic?.owner_id === user?.id;
  const [deskScope, setDeskScope] = useState<'today' | 'saved' | 'deleted'>('today');
  const [openActionInvoiceId, setOpenActionInvoiceId] = useState<string | null>(null);
  const [cancelTargetInvoice, setCancelTargetInvoice] = useState<ClinicInvoice | null>(null);
  const [cancelBillReason, setCancelBillReason] = useState('');
  const [submittingCancelBill, setSubmittingCancelBill] = useState(false);

  useEffect(() => {
    document.title = `Billing Ledger${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
    return () => { document.title = 'Prescripto'; };
  }, [clinic?.name]);

  const { data: settingsRes, isLoading: loadingSettings } = useQuery({
    queryKey: ['clinicBillingSettings', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: () => fetchClinicBillingSettings(clinic?.id),
  });

  const { data: catalog = [] } = useQuery({
    queryKey: ['clinicBillingCatalog', clinic?.id],
    enabled: !!clinic?.id && Boolean(settingsRes?.settings?.is_enabled),
    queryFn: () => fetchBillingCatalog(clinic?.id),
  });

  const { data: invoices = [], isLoading: loadingInvoices, isFetching, refetch } = useQuery({
    queryKey: ['clinicInvoices', clinic?.id, deskScope === 'today' ? 'today' : 'all'],
    enabled: !!clinic?.id && Boolean(settingsRes?.settings?.is_enabled),
    queryFn: () => fetchClinicInvoices(clinic?.id, deskScope === 'today' ? 'today' : 'all'),
    staleTime: 10000,
  });

  // Always keep Today's invoices synced separately for the Top Shift Summary strip
  const { data: todayShiftInvoices = [], refetch: refetchTodayShift } = useQuery({
    queryKey: ['clinicInvoicesTodayShift', clinic?.id],
    enabled: !!clinic?.id && Boolean(settingsRes?.settings?.is_enabled),
    queryFn: () => fetchClinicInvoices(clinic?.id, 'today'),
    staleTime: 10000,
  });

  // Today's unbilled visits for quick 1-click billing
  const { data: todayVisits = [] } = useQuery({
    queryKey: ['billingTodayVisits', clinic?.id],
    enabled: !!clinic?.id && Boolean(settingsRes?.settings?.is_enabled),
    queryFn: async () => {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const { data, error } = await supabase
        .from('visits')
        .select('id, token_number, assigned_doctor_id, created_at, status, patients(id, title, name, registration_id, phone)')
        .eq('clinic_id', clinic.id)
        .gte('created_at', todayStart.toISOString())
        .order('token_number', { ascending: false })
        .limit(50);
      if (error) throw error;
      return data || [];
    },
    staleTime: 15000,
  });

  const [searchTerm, setSearchTerm] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const sortStorageKey = `prescripto_billing_sort_${user?.id || clinic?.id || 'default'}`;
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>(() => {
    if (typeof window === 'undefined') return 'newest';
    const saved = localStorage.getItem(sortStorageKey);
    return saved === 'oldest' ? 'oldest' : 'newest';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = localStorage.getItem(sortStorageKey);
    if (saved === 'newest' || saved === 'oldest') {
      setSortOrder(saved);
    }
  }, [sortStorageKey]);

  const handleSortOrderChange = (next: 'newest' | 'oldest') => {
    setSortOrder(next);
    try {
      localStorage.setItem(sortStorageKey, next);
    } catch {}
  };
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<ClinicInvoice | null>(null);
  const [openInEditMode, setOpenInEditMode] = useState(false);
  const [selectedVisitForBill, setSelectedVisitForBill] = useState<any>(null);
  const [showVisitPicker, setShowVisitPicker] = useState(false);
  const [searchParams] = useSearchParams();
  const [activeSubTab, setActiveSubTab] = useState<'desk' | 'analytics' | 'approvals'>(() => {
    const t = searchParams.get('tab');
    if (t === 'approvals') return 'approvals';
    if (t === 'desk') return 'desk';
    return 'desk';
  });
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'approvals') {
      setActiveSubTab('approvals');
    } else if (t === 'desk') {
      setActiveSubTab('desk');
    } else if (t === 'analytics' && isOwnerOrAdmin) {
      setActiveSubTab('analytics');
    }
  }, [searchParams, isOwnerOrAdmin]);
  const [previewRevision, setPreviewRevision] = useState<any>(null);
  const [actionRevisionId, setActionRevisionId] = useState<string | null>(null);
  const [approvalScope, setApprovalScope] = useState<'pending' | 'processed'>('pending');
  const [collectedBreakdownPosition, setCollectedBreakdownPosition] = useState<{
    top: number;
    left: number;
    width: number;
    anchor: 'main' | 'dock';
    kind: 'collected' | 'pending';
  } | null>(null);
  const collectedBreakdownRef = useRef<HTMLDivElement>(null);
  const collectedBreakdownAnchorRef = useRef<HTMLButtonElement | null>(null);
  const billingListRef = useRef<HTMLDivElement>(null);
  const billingDockRef = useRef<HTMLElement>(null);
  const [billingDockHeight, setBillingDockHeight] = useState(128);
  const [billingViewport, setBillingViewport] = useState<{ left: number; right: number } | null>(null);

  useEffect(() => {
    const dock = billingDockRef.current;
    if (!dock) return;
    const measureDock = () => setBillingDockHeight(dock.getBoundingClientRect().height);
    const observer = new ResizeObserver(measureDock);
    observer.observe(dock);
    measureDock();
    return () => observer.disconnect();
  }, [activeSubTab, deskScope, isOwnerOrAdmin]);

  useLayoutEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const measure = () => {
      const analyticsAnchor = activeSubTab === 'analytics'
        ? main.querySelector<HTMLElement>('[data-billing-dock-anchor]')
        : null;
      const content = analyticsAnchor || billingListRef.current || main;
      const cards = content.querySelectorAll<HTMLElement>('[data-billing-layout-anchor]');
      const firstCard = cards.item(0);
      const lastCard = cards.item(cards.length - 1);
      const left = firstCard?.getBoundingClientRect().left ?? content.getBoundingClientRect().left;
      const rightEdge = lastCard?.getBoundingClientRect().right ?? content.getBoundingClientRect().right;
      const next = { left, right: Math.max(0, window.innerWidth - rightEdge) };
      setBillingViewport((current) => current && Math.abs(current.left - next.left) < 0.5 && Math.abs(current.right - next.right) < 0.5 ? current : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    const contentObserver = new MutationObserver(measure);
    contentObserver.observe(main, { childList: true, subtree: true });
    measure();
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      contentObserver.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [activeSubTab]);

  const getCollectedBreakdownPosition = (button: HTMLButtonElement, anchor: 'main' | 'dock') => {
    const rect = button.getBoundingClientRect();
    const panelWidth = Math.min(Math.max(rect.width, 220), window.innerWidth - 24);
    const nextLeft = rect.left;
    const nextTop = rect.bottom + 8;
    return {
      left: Math.round(Math.max(12, Math.min(nextLeft, window.innerWidth - panelWidth - 12))),
      top: Math.round(Math.max(12, Math.min(nextTop, window.innerHeight - 160))),
      width: panelWidth,
      anchor,
    };
  };

  const openBillingBreakdown = (event: ReactMouseEvent<HTMLButtonElement>, anchor: 'main' | 'dock', kind: 'collected' | 'pending') => {
    const position = getCollectedBreakdownPosition(event.currentTarget, anchor);
    collectedBreakdownAnchorRef.current = event.currentTarget;
    setCollectedBreakdownPosition((current) => current?.anchor === anchor && current.kind === kind ? null : { ...position, kind });
  };

  useEffect(() => {
    if (!collectedBreakdownPosition) return;
    const anchor = collectedBreakdownAnchorRef.current;
    if (!anchor) return;
    const updatePosition = () => {
      const next = getCollectedBreakdownPosition(anchor, collectedBreakdownPosition.anchor);
      setCollectedBreakdownPosition((current) => {
        if (!current || current.anchor !== next.anchor) return current;
        if (current.left === next.left && current.top === next.top && current.width === next.width) return current;
        return { ...next, kind: current.kind };
      });
    };
    const observer = new ResizeObserver(updatePosition);
    observer.observe(anchor);
    if (anchor.parentElement) observer.observe(anchor.parentElement);
    const main = anchor.closest('main');
    if (main) observer.observe(main);
    window.addEventListener('resize', updatePosition);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updatePosition);
    };
  }, [collectedBreakdownPosition?.anchor, collectedBreakdownPosition?.kind]);

  useEffect(() => {
    if (!collectedBreakdownPosition) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (collectedBreakdownRef.current?.contains(event.target as Node)) return;
      if ((event.target as HTMLElement | null)?.closest?.('[data-collected-breakdown-trigger]')) return;
      if ((event.target as HTMLElement | null)?.closest?.('[data-pending-breakdown-trigger]')) return;
      setCollectedBreakdownPosition(null);
    };
    const closeOnScroll = (event: Event) => {
      if (collectedBreakdownRef.current?.contains(event.target as Node)) return;
      setCollectedBreakdownPosition(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCollectedBreakdownPosition(null);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    document.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
      document.removeEventListener('scroll', closeOnScroll, true);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [collectedBreakdownPosition]);

  const { data: revisionRequests = [], refetch: refetchRevisions } = useQuery({
    queryKey: ['clinicInvoiceRevisions', clinic?.id],
    enabled: !!clinic?.id && Boolean(settingsRes?.settings?.is_enabled),
    queryFn: () => fetchInvoiceRevisionRequests(clinic?.id),
    staleTime: 10000,
  });

  const pendingRevisionsCount = revisionRequests.filter((r: any) => r.status === 'pending').length;
  const settings = settingsRes?.settings;
  const schemaMissing = Boolean(settingsRes?.schemaMissing);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [summaryDocked, setSummaryDocked] = useState(false);
  const [scrollDockVisible, setScrollDockVisible] = useState(false);
  const dockVisible = summaryDocked && scrollDockVisible;

  useEffect(() => {
    const target = summaryRef.current;
    if (!target) return;
    let scrollHost: HTMLElement | null = target.parentElement;
    while (scrollHost && scrollHost !== document.body) {
      const overflowY = window.getComputedStyle(scrollHost).overflowY;
      if ((overflowY === 'auto' || overflowY === 'scroll') && scrollHost.scrollHeight > scrollHost.clientHeight) break;
      scrollHost = scrollHost.parentElement;
    }
    const nestedScrollHost = scrollHost && scrollHost !== document.body ? scrollHost : null;
    const getScrollTop = () => nestedScrollHost?.scrollTop ?? window.scrollY ?? document.documentElement.scrollTop;
    let previousScrollTop = getScrollTop();
    const syncDockState = () => {
      const bottom = target.getBoundingClientRect().bottom;
      const isDocked = bottom <= 40;
      const currentScrollTop = getScrollTop();
      const delta = currentScrollTop - previousScrollTop;
      if (!isDocked) {
        setScrollDockVisible(false);
      } else if (delta > 2) {
        setScrollDockVisible(false);
      } else if (delta < -2) {
        setScrollDockVisible(true);
      }
      previousScrollTop = currentScrollTop;
      setSummaryDocked(isDocked);
    };
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        syncDockState();
      });
    };
    syncDockState();
    nestedScrollHost?.addEventListener('scroll', onScroll, { passive: true });
    if (!nestedScrollHost) window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', syncDockState);
    return () => {
      nestedScrollHost?.removeEventListener('scroll', onScroll);
      if (!nestedScrollHost) window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', syncDockState);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [settings?.is_enabled]);

  const shiftStats = useMemo(() => {
    let totalCollected = 0;
    let cashTotal = 0;
    let digitalTotal = 0;
    let pendingTotal = 0;

    todayShiftInvoices.forEach((inv) => {
      if (inv.payment_status === 'cancelled') return;
      if (inv.payment_status === 'paid') {
        totalCollected += Number(inv.total_amount || 0);
        cashTotal += Number(inv.cash_amount || 0);
        digitalTotal += Number(inv.upi_amount || 0) + Number(inv.card_amount || 0);
      } else if (inv.payment_status === 'pending' || inv.payment_status === 'partial') {
        const paidAmount = Number(inv.cash_amount || 0) + Number(inv.upi_amount || 0) + Number(inv.card_amount || 0);
        pendingTotal += inv.payment_status === 'partial'
          ? Math.max(0, Number(inv.total_amount || 0) - paidAmount)
          : Number(inv.total_amount || 0);
      }
    });

    return { totalCollected, cashTotal, digitalTotal, pendingTotal };
  }, [todayShiftInvoices]);

  const collectedServiceBreakdown = useMemo(() => {
    const services = new Map<string, { name: string; category: string; quantity: number; amount: number }>();
    todayShiftInvoices
      .filter((invoice) => invoice.payment_status === 'paid')
      .forEach((invoice) => {
        const invoiceItems = invoice.clinic_invoice_items || [];
        const invoiceSubtotal = invoiceItems.reduce((sum, item) => sum + Number(item.line_total || 0), 0);
        invoiceItems.forEach((item) => {
          const key = `${item.category}:${item.item_name.trim().toLowerCase()}`;
          const current = services.get(key) || {
            name: item.item_name,
            category: item.category,
            quantity: 0,
            amount: 0,
          };
          current.quantity += Number(item.quantity || 0);
          const itemGross = Number(item.line_total || 0);
          current.amount += invoiceSubtotal > 0
            ? itemGross / invoiceSubtotal * Number(invoice.total_amount || 0)
            : 0;
          services.set(key, current);
        });
      });
    return [...services.values()].sort((a, b) => b.amount - a.amount);
  }, [todayShiftInvoices]);

  const pendingDuesBreakdown = useMemo(() => todayShiftInvoices
    .filter((invoice) => invoice.payment_status === 'pending' || invoice.payment_status === 'partial')
    .map((invoice) => {
      const paidAmount = Number(invoice.cash_amount || 0) + Number(invoice.upi_amount || 0) + Number(invoice.card_amount || 0);
      return {
        invoice,
        amount: invoice.payment_status === 'partial'
          ? Math.max(0, Number(invoice.total_amount || 0) - paidAmount)
          : Number(invoice.total_amount || 0),
      };
    })
    .filter((entry) => entry.amount > 0)
    .sort((a, b) => b.amount - a.amount), [todayShiftInvoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const scoped = invoices.filter((inv) =>
      deskScope === 'deleted'
        ? inv.payment_status === 'cancelled'
        : inv.payment_status !== 'cancelled'
    );
    const list = !q
      ? [...scoped]
      : scoped.filter((inv) =>
          inv.invoice_number.toLowerCase().includes(q) ||
          getInvoiceCustomerDisplayName(inv).toLowerCase().includes(q) ||
          String(inv.visits?.token_number || '').includes(q)
        );
    list.sort((a, b) => {
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      return sortOrder === 'newest' ? tb - ta : ta - tb;
    });
    return list;
  }, [invoices, deskScope, searchTerm, sortOrder]);

  const billedVisitIds = useMemo(
    () => new Set(todayShiftInvoices.filter(i => i.payment_status !== 'cancelled').map(i => i.visit_id).filter(Boolean)),
    [todayShiftInvoices]
  );

  const unbilledVisits = useMemo(
    () => todayVisits.filter((v: any) => !billedVisitIds.has(v.id)),
    [todayVisits, billedVisitIds]
  );

  const handleMarkPaid = async (inv: ClinicInvoice, mode: 'cash' | 'upi') => {
    try {
      await updateInvoicePaymentStatus(inv.id, 'paid', mode, Number(inv.total_amount));
      toast.success(`Marked ${inv.invoice_number} paid (${mode.toUpperCase()})`);
      refetch();
    } catch (err: any) {
      toast.error(err?.message || 'Could not update payment status');
    }
  };

  if (!isGrowthOrProFeatureUnlocked(clinic, roles)) {
    return (
      <ProUpgradeGate
        clinic={clinic}
        featureName="OPD Billing & Owner Approvals"
        description="Upgrade to Growth Clinic or Pro Hospital to unlock OPD invoicing, owner edit approvals, and A4/Thermal receipt printing."
      />
    );
  }

  if (loadingSettings) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-xs font-bold uppercase tracking-wider">Loading Billing Desk...</p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 font-jakarta-sans pb-16">
      <PageBanner
        title="Billing Ledger"
        description="Accounts, today's shift collections, all invoices, walk-in bills, and owner edit approvals."
      >
        <div className="w-36 sm:w-48 shrink-0" aria-hidden="true">
          <svg viewBox="0 0 190 130" className="w-full h-auto overflow-visible">
            <circle cx="104" cy="64" r="56" fill="hsl(var(--primary) / 0.08)" />
            <rect x="76" y="10" width="72" height="102" rx="13" fill="hsl(var(--card))" stroke="hsl(var(--border))" strokeWidth="2" />
            <path d="M91 29h42" stroke="hsl(var(--primary))" strokeWidth="4" strokeLinecap="round" />
            <path d="M91 44h30M91 55h38M91 66h25" stroke="hsl(var(--muted-foreground) / 0.45)" strokeWidth="4" strokeLinecap="round" />
            <rect x="89" y="80" width="27" height="17" rx="5" fill="hsl(var(--primary) / 0.14)" />
            <path d="m97 88 4 4 8-9" fill="none" stroke="hsl(var(--primary))" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="14" y="59" width="74" height="45" rx="11" fill="hsl(var(--secondary))" stroke="hsl(var(--border))" strokeWidth="2" />
            <path d="M27 73h35M27 83h20" stroke="hsl(var(--muted-foreground) / 0.55)" strokeWidth="3" strokeLinecap="round" />
            <circle cx="145" cy="83" r="24" fill="hsl(var(--primary))" />
            <circle cx="145" cy="83" r="17" fill="none" stroke="white" strokeOpacity="0.8" strokeWidth="1.5" />
            <text x="145" y="90" textAnchor="middle" fill="white" fontSize="22" fontWeight="800" fontFamily="sans-serif">₹</text>
          </svg>
        </div>
      </PageBanner>

      {schemaMissing ? (
        <Card className="rounded-3xl border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 p-6">
          <div className="flex items-start gap-3 text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-sm">
              <h3 className="font-black">Billing Database Setup Required</h3>
              <p className="text-xs leading-relaxed">
                Run <code className="px-1.5 py-0.5 rounded bg-amber-200/60 dark:bg-amber-900/60 font-mono">supabase/migrations/20261212010000_clinic_billing_beta.sql</code> in Supabase SQL Editor, then enable Billing under Clinic Settings.
              </p>
            </div>
          </div>
        </Card>
      ) : !settings?.is_enabled ? (
        <Card className="p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto">
            <Receipt className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-xl font-black text-foreground">Billing is Turned Off</h2>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Billing is strictly controlled by the Clinic Owner. Enable it and configure consultation fees in Clinic Settings to start generating patient receipts.
            </p>
          </div>
          {isOwnerOrAdmin && (
            <Button
              onClick={() => navigate(`/${slug}/settings`)}
              className="rounded-full gap-2 font-bold"
            >
              <Settings className="w-4 h-4" /> Open Clinic Settings
            </Button>
          )}
        </Card>
      ) : (
        <>
          {/* Quick Walk-In Bill Bar + Today's Shift Summary Cards */}
          <div ref={summaryRef} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">
              Today&apos;s Shift Summary
            </span>
            <Button
              size="sm"
              onClick={() => {
                setSelectedInvoice(null);
                setSelectedVisitForBill(null);
                setOpenInEditMode(false);
                setModalOpen(true);
              }}
              className="h-9 px-4 rounded-full gap-1.5 text-xs font-extrabold bg-emerald-500/[0.14] hover:bg-emerald-500/[0.22] text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 shadow-[0_4px_14px_-4px_rgba(16,185,129,0.22),inset_0_1px_0_rgba(255,255,255,0.65)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Walk-In Bill
            </Button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <Card className="rounded-[22px] transition-all duration-200 hover:shadow-md">
              <CardContent className="p-4 space-y-1">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={collectedBreakdownPosition?.anchor === 'main' && collectedBreakdownPosition.kind === 'collected'}
                  data-collected-breakdown-trigger
                  aria-label={`View today's collected services, ₹${shiftStats.totalCollected.toFixed(0)}`}
                  onClick={(event) => openBillingBreakdown(event, 'main', 'collected')}
                  className="w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 active:scale-[0.98]"
                >
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Today Collected <span className="ml-1 normal-case tracking-normal">· details</span></p>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                    ₹{shiftStats.totalCollected.toFixed(0)}
                  </p>
                </button>
              </CardContent>
            </Card>
            <Card className="rounded-[22px]">
              <CardContent className="p-4 space-y-1">
                <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Banknote className="w-3 h-3" /> Cash
                </p>
                <p className="text-2xl font-black text-foreground tabular-nums">
                  ₹{shiftStats.cashTotal.toFixed(0)}
                </p>
              </CardContent>
            </Card>
            <Card className="rounded-[22px]">
              <CardContent className="p-4 space-y-1">
                <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Smartphone className="w-3 h-3" /> UPI / Card
                </p>
                <p className="text-2xl font-black text-blue-600 dark:text-blue-400 tabular-nums">
                  ₹{shiftStats.digitalTotal.toFixed(0)}
                </p>
              </CardContent>
            </Card>
            <Card className="rounded-[22px]">
              <CardContent className="p-4 space-y-1">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={collectedBreakdownPosition?.anchor === 'main' && collectedBreakdownPosition.kind === 'pending'}
                  data-pending-breakdown-trigger
                  aria-label={`View pending billing dues, ₹${shiftStats.pendingTotal.toFixed(0)}`}
                  onClick={(event) => openBillingBreakdown(event, 'main', 'pending')}
                  className="w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 active:scale-[0.98]"
                >
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Pending Dues <span className="ml-1 normal-case tracking-normal">· details</span>
                  </p>
                  <p className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">₹{shiftStats.pendingTotal.toFixed(0)}</p>
                </button>
              </CardContent>
            </Card>
          </div>
          </div>

          {createPortal(<motion.aside
            ref={billingDockRef}
            initial={false}
            animate={{ y: dockVisible ? 0 : -240, opacity: dockVisible ? 1 : 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            style={billingViewport ? { left: billingViewport.left, right: billingViewport.right } : undefined}
            className={cn(
              'fixed top-[72px] z-40 rounded-2xl border border-slate-900/[0.08] bg-white/90 p-2.5 shadow-[0_14px_36px_-10px_rgba(15,23,42,0.22),inset_0_1px_0_rgba(255,255,255,0.8)] backdrop-blur-2xl dark:border-white/[0.12] dark:bg-slate-900/90 dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.7)] space-y-2 will-change-[left,right]',
              !dockVisible && 'pointer-events-none invisible'
            )}
          >
            {/* Row 1: Compact 4 Stats + Frosted Walk-In Bill */}
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto] xl:items-center">
              {[
                { label: 'Collected', value: shiftStats.totalCollected, color: 'text-emerald-600 dark:text-emerald-300' },
                { label: 'Cash', value: shiftStats.cashTotal, color: 'text-foreground' },
                { label: 'UPI / Card', value: shiftStats.digitalTotal, color: 'text-blue-600 dark:text-blue-300' },
                { label: 'Pending', value: shiftStats.pendingTotal, color: 'text-amber-600 dark:text-amber-300' },
              ].map((item) => item.label === 'Collected' ? (
                <button
                  key={item.label}
                  type="button"
                  data-collected-breakdown-trigger
                  aria-haspopup="dialog"
                  aria-expanded={collectedBreakdownPosition?.anchor === 'dock' && collectedBreakdownPosition.kind === 'collected'}
                  aria-label={`View today's collected services, ₹${item.value.toFixed(0)}`}
                  onClick={(event) => openBillingBreakdown(event, 'dock', 'collected')}
                  className="w-full rounded-xl border border-slate-900/[0.06] dark:border-white/[0.08] bg-white/70 dark:bg-slate-800/60 px-2.5 py-1.5 text-left transition-colors hover:bg-white dark:hover:bg-slate-800 xl:px-3"
                >
                  <p className="text-[9px] font-black uppercase tracking-wide text-muted-foreground">{item.label}</p>
                  <p className={cn('text-xs font-black tabular-nums', item.color)}>₹{item.value.toFixed(0)}</p>
                </button>
              ) : item.label === 'Pending' ? (
                <button
                  key={item.label}
                  type="button"
                  data-pending-breakdown-trigger
                  aria-haspopup="dialog"
                  aria-expanded={collectedBreakdownPosition?.anchor === 'dock' && collectedBreakdownPosition.kind === 'pending'}
                  aria-label={`View pending billing dues, ₹${item.value.toFixed(0)}`}
                  onClick={(event) => openBillingBreakdown(event, 'dock', 'pending')}
                  className="w-full rounded-xl border border-slate-900/[0.06] dark:border-white/[0.08] bg-white/70 dark:bg-slate-800/60 px-2.5 py-1.5 text-left transition-colors hover:bg-white dark:hover:bg-slate-800 xl:px-3"
                >
                  <p className="text-[9px] font-black uppercase tracking-wide text-muted-foreground">{item.label}</p>
                  <p className={cn('text-xs font-black tabular-nums', item.color)}>₹{item.value.toFixed(0)}</p>
                </button>
              ) : (
                <div key={item.label} className="rounded-xl border border-slate-900/[0.06] dark:border-white/[0.08] bg-white/70 dark:bg-slate-800/60 px-2.5 py-1.5 xl:px-3">
                  <p className="text-[9px] font-black uppercase tracking-wide text-muted-foreground">{item.label}</p>
                  <p className={cn('text-xs font-black tabular-nums', item.color)}>₹{item.value.toFixed(0)}</p>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSelectedInvoice(null);
                  setSelectedVisitForBill(null);
                  setOpenInEditMode(false);
                  setModalOpen(true);
                }}
                className="col-span-2 h-8 w-full rounded-full bg-emerald-500/[0.14] hover:bg-emerald-500/[0.22] text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-extrabold backdrop-blur-xl sm:col-span-4 xl:col-span-1 xl:w-auto xl:px-4"
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Walk-In Bill
              </Button>
            </div>

            {/* Row 2: Main Subheading Tabs (Billing Desk / Approvals / Analytics) */}
            <div className="flex items-center justify-between gap-2 border-t border-slate-900/[0.06] dark:border-white/[0.08] pt-2">
              <div className="inline-flex max-w-full overflow-x-auto no-scrollbar items-center gap-1 p-0.5 rounded-full bg-slate-900/[0.05] dark:bg-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setActiveSubTab('desk')}
                  className={cn(
                    'px-3 py-1 rounded-full text-[11px] font-extrabold transition-colors flex items-center gap-1 whitespace-nowrap shrink-0',
                    activeSubTab === 'desk'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Receipt className="w-3 h-3 shrink-0" />
                  <span>Billing Desk</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('approvals')}
                  className={cn(
                    'px-3 py-1 rounded-full text-[11px] font-extrabold transition-colors flex items-center gap-1 whitespace-nowrap shrink-0',
                    activeSubTab === 'approvals'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span>Approvals</span>
                  {pendingRevisionsCount > 0 && (
                    <span className="px-1.5 py-0 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[9px] font-black">
                      {pendingRevisionsCount}
                    </span>
                  )}
                </button>
                {isOwnerOrAdmin && (
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('analytics')}
                    className={cn(
                      'px-3 py-1 rounded-full text-[11px] font-extrabold transition-colors flex items-center gap-1 whitespace-nowrap shrink-0',
                      activeSubTab === 'analytics'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <BarChart3 className="w-3 h-3 shrink-0" />
                    <span>Analytics</span>
                  </button>
                )}
              </div>
            </div>

            {/* Row 3: Scope Tabs (Today's Bills / All Saved Bills / Deleted & Cancelled) */}
            {activeSubTab === 'desk' && (
              <div className="flex items-center overflow-x-auto no-scrollbar gap-1 pt-0.5">
                {(
                  [
                    { id: 'today', label: "Today's Bills" },
                    { id: 'saved', label: 'All Saved Bills' },
                    { id: 'deleted', label: 'Deleted / Cancelled' },
                  ] as const
                ).map((tabOpt) => (
                  <button
                    key={tabOpt.id}
                    type="button"
                    onClick={() => setDeskScope(tabOpt.id)}
                    className={cn(
                      'px-3 py-1 rounded-full text-[10px] font-black transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 border',
                      deskScope === tabOpt.id
                        ? tabOpt.id === 'deleted'
                          ? 'bg-rose-500/[0.14] border-rose-500/30 text-rose-600 dark:text-rose-300'
                          : 'bg-primary/[0.12] border-primary/25 text-primary'
                        : 'bg-transparent border-transparent text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tabOpt.id === 'deleted' && <Archive className="w-2.5 h-2.5 shrink-0" />}
                    {tabOpt.label}
                  </button>
                ))}
              </div>
            )}
          </motion.aside>, document.body)}

          {/* Sub-Tab Switcher: Billing Desk -> Approvals -> Analytics */}
          <div
            className="relative z-20 -mx-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:-mx-6 sm:px-6 md:-mx-8 md:px-8"
          >
            <div className="inline-flex max-w-full overflow-x-auto no-scrollbar items-center p-1 rounded-full bg-slate-900/[0.025] dark:bg-white/[0.035] border border-transparent">
              {isOwnerOrAdmin && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab('analytics')}
                  className={cn(
                    "relative z-10 order-last px-3.5 sm:px-4 py-1.5 rounded-full border border-white/45 bg-white/50 dark:border-white/10 dark:bg-white/[0.06] hover:bg-white/70 dark:hover:bg-white/[0.1] text-xs font-extrabold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0",
                    activeSubTab === 'analytics'
                      ? "text-slate-900 dark:text-white"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {activeSubTab === 'analytics' && (
                    <motion.span
                      layoutId="billing-subtab-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                    />
                  )}
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>Analytics</span>
                  <span className="hidden md:inline">&amp; Dashboard</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveSubTab('approvals')}
                className={cn(
                  "relative z-10 order-2 px-3.5 sm:px-4 py-1.5 rounded-full border border-white/45 bg-white/50 dark:border-white/10 dark:bg-white/[0.06] hover:bg-white/70 dark:hover:bg-white/[0.1] text-xs font-extrabold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0",
                  activeSubTab === 'approvals'
                    ? "text-slate-900 dark:text-white"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {activeSubTab === 'approvals' && (
                  <motion.span
                    layoutId="billing-subtab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                  />
                )}
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Approvals</span>
                {pendingRevisionsCount > 0 && (
                  <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0 h-4 border-none rounded-full">
                    {pendingRevisionsCount}
                  </Badge>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('desk')}
                className={cn(
                  "relative z-10 order-first px-3.5 sm:px-4 py-1.5 rounded-full border border-white/45 bg-white/50 dark:border-white/10 dark:bg-white/[0.06] hover:bg-white/70 dark:hover:bg-white/[0.1] text-xs font-extrabold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0",
                  activeSubTab === 'desk'
                    ? "text-slate-900 dark:text-white"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {activeSubTab === 'desk' && (
                  <motion.span
                    layoutId="billing-subtab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                  />
                )}
                <Receipt className="w-3.5 h-3.5 shrink-0" />
                <span>Billing Desk</span>
              </button>
            </div>
            {activeSubTab === 'desk' && (
              <div className="ml-auto flex items-center gap-1.5">
                <div className="flex flex-row-reverse items-center gap-1.5">
                  <Button type="button" variant="outline" size="icon" aria-label={searchOpen ? 'Close invoice search' : 'Search invoices'} title="Search invoices" onClick={() => { setSearchOpen(v => !v); if (searchOpen) setSearchTerm(''); }} className="h-9 w-9 rounded-full shrink-0">
                    <Search className="w-4 h-4" />
                  </Button>
                  <motion.div initial={false} animate={{ width: searchOpen ? 220 : 0, opacity: searchOpen ? 1 : 0 }} className="overflow-hidden">
                    <Input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Patient, invoice, token..." className="h-9 w-[210px] max-w-[40vw] rounded-full bg-white/70 dark:bg-slate-900/60" tabIndex={searchOpen ? 0 : -1} />
                  </motion.div>
                </div>
                <Select value={sortOrder} onValueChange={(v) => handleSortOrderChange(v as 'newest' | 'oldest')}>
                  <SelectTrigger aria-label="Filter invoice order" title="Filter invoice order" className="h-9 w-9 rounded-full px-2 [&>span]:sr-only">
                    <SlidersHorizontal className="w-4 h-4 shrink-0" /><SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="newest">Newest First</SelectItem>
                    <SelectItem value="oldest">Oldest First</SelectItem>
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" size="icon" aria-label="Refresh invoices" title="Refresh invoices" onClick={() => refetch()} className="h-9 w-9 rounded-full">
                  <RefreshCw className={cn('w-4 h-4', isFetching && 'animate-spin')} />
                </Button>
                <Button type="button" variant="outline" size="sm" aria-label={`Show unbilled visits (${unbilledVisits.length})`} title="Unbilled visits" onClick={() => setShowVisitPicker(v => !v)} className="h-9 rounded-full px-2.5 text-xs font-bold">
                  <span className="hidden sm:inline">Unbilled </span>{unbilledVisits.length}
                </Button>
              </div>
            )}
          </div>

          {(() => {
            const subTabList = isOwnerOrAdmin
              ? (['desk', 'approvals', 'analytics'] as const)
              : (['desk', 'approvals'] as const);
            return (
          <SwipeableTabContent
            tabs={subTabList}
            value={activeSubTab}
            onChange={(t) => setActiveSubTab(t)}
          >
          {activeSubTab === 'analytics' && isOwnerOrAdmin ? (
            <BillingAnalyticsTab clinicId={clinic?.id} clinicName={clinic?.name} dockVisible={dockVisible} dockTop={72 + billingDockHeight + 6} />
          ) : activeSubTab === 'approvals' ? (
            <div className="space-y-3">
              <motion.div
                animate={{ borderRadius: dockVisible ? 18 : 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className={cn(dockVisible ? 'sticky top-[258px] xl:top-[200px]' : 'relative', 'z-20 -mx-3 flex items-center gap-1.5 border px-3 py-2 backdrop-blur-xl transition-colors duration-300 sm:-mx-6 sm:px-6 md:-mx-8 md:px-8', dockVisible ? 'rounded-2xl border-white/60 bg-white/75 shadow-sm dark:border-white/10 dark:bg-slate-900/75' : 'border-transparent bg-transparent')}
              >
                {([
                  { id: 'pending', label: 'Pending', count: pendingRevisionsCount },
                  { id: 'processed', label: 'Processed', count: revisionRequests.length - pendingRevisionsCount },
                ] as const).map((scope) => (
                  <Button
                    key={scope.id}
                    type="button"
                    size="sm"
                    variant={approvalScope === scope.id ? 'default' : 'outline'}
                    onClick={() => setApprovalScope(scope.id)}
                    className="h-8 rounded-full px-3 text-xs font-bold"
                  >
                    {scope.label}<span className="ml-1 opacity-75">{scope.count}</span>
                  </Button>
                ))}
              </motion.div>
              {revisionRequests.filter((req: any) => approvalScope === 'pending' ? req.status === 'pending' : req.status !== 'pending').length === 0 ? (
                <Card className="p-8 text-center text-muted-foreground text-sm">
                  {approvalScope === 'pending' ? 'No pending approval requests.' : 'No processed requests yet.'}
                </Card>
              ) : (
                revisionRequests.filter((req: any) => approvalScope === 'pending' ? req.status === 'pending' : req.status !== 'pending').map((req: any) => {
                  const inv = req.clinic_invoices;
                  const pName = getInvoiceCustomerDisplayName(inv);
                  const isDeleteRequest = req.proposed_payment_status === 'cancelled';
                  const delReason = isDeleteRequest ? extractCancelledBillReason(req.proposed_notes) : null;
                  return (
                    <Card key={req.id} className="rounded-[22px]">
                      <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-sm text-foreground">
                              {inv?.invoice_number || 'Invoice'}
                            </span>
                            <span className="text-xs font-bold text-muted-foreground">· {pName}</span>
                            {isDeleteRequest && (
                              <Badge className="bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-black uppercase">
                                Cancel / Delete Request
                              </Badge>
                            )}
                            <Badge
                              variant="secondary"
                              className={cn(
                                "text-[10px] font-black uppercase border",
                                req.status === 'pending'
                                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30"
                                  : req.status === 'approved'
                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                    : "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                              )}
                            >
                              {req.status === 'pending' ? 'Sent · Pending Owner' : req.status === 'approved' ? 'Approved' : 'Rejected'}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Requested by <strong>{req.requested_by_name || 'Staff'}</strong> ·{' '}
                            {isDeleteRequest ? (
                              <>
                                Cancel &amp; archive bill (<strong className="text-rose-600 dark:text-rose-400">₹{Number(inv?.total_amount || 0).toFixed(2)}</strong>)
                                {delReason ? ` · Reason: ${delReason}` : ''}
                              </>
                            ) : (
                              <>
                                Original: ₹{Number(inv?.total_amount || 0).toFixed(2)} → Proposed: <strong className="text-foreground">₹{Number(req.proposed_total).toFixed(2)}</strong>
                              </>
                            )}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setPreviewRevision(req)}
                            className="h-8 gap-1.5 rounded-xl text-xs font-bold"
                          >
                            <Eye className="w-3.5 h-3.5" /> View Bill
                          </Button>
                          {isClinicOwnerOnly && req.status === 'pending' && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actionRevisionId === req.id}
                                onClick={async () => {
                                  setActionRevisionId(req.id);
                                  try {
                                    await rejectInvoiceRevision(req.id);
                                    toast.info('Request rejected');
                                    refetchRevisions();
                                  } catch (err: any) {
                                    toast.error(err?.message || 'Failed to reject');
                                  } finally {
                                    setActionRevisionId(null);
                                  }
                                }}
                                className="h-8 gap-1 rounded-xl text-xs font-bold text-red-600 hover:text-red-700"
                              >
                                <X className="w-3.5 h-3.5" /> Reject
                              </Button>
                              <Button
                                size="sm"
                                disabled={actionRevisionId === req.id}
                                onClick={async () => {
                                  setActionRevisionId(req.id);
                                  try {
                                    await approveInvoiceRevision(req.id);
                                    toast.success(isDeleteRequest ? 'Bill cancelled & saved to archive!' : 'Bill revision approved & saved!');
                                    refetchRevisions();
                                    refetch();
                                    refetchTodayShift();
                                  } catch (err: any) {
                                    toast.error(err?.message || 'Failed to approve');
                                  } finally {
                                    setActionRevisionId(null);
                                  }
                                }}
                                className={cn(
"h-8 gap-1.5 rounded-full text-xs font-bold border",
                                  isDeleteRequest
                                    ? "bg-rose-500/[0.14] hover:bg-rose-500/[0.22] text-rose-600 dark:text-rose-300 border-rose-500/30"
                                    : "bg-emerald-500/[0.14] hover:bg-emerald-500/[0.22] text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                )}
                              >
                                {actionRevisionId === req.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                {isDeleteRequest ? 'Approve Cancel / Delete' : 'Approve & Save'}
                              </Button>
                            </>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
          ) : (
            <div className="space-y-4 pt-1">
          {/* Saved Ledger Scope Filter (Today / All Saved Generated Bills / Deleted & Cancelled Archive) */}
          <div
            className="relative z-10 -mx-3 flex items-center justify-between gap-2 px-3 py-2 sm:-mx-6 sm:px-6 md:-mx-8 md:px-8"
          >
            <div className="inline-flex max-w-full overflow-x-auto no-scrollbar items-center p-1 rounded-full bg-slate-900/[0.025] dark:bg-white/[0.035] border border-transparent">
              {(
                [
                  { id: 'today', label: "Today's Bills" },
                  { id: 'saved', label: 'All Saved Bills' },
                  { id: 'deleted', label: 'Deleted / Cancelled' },
                ] as const
              ).map((tabOpt) => (
                <button
                  key={tabOpt.id}
                  type="button"
                  onClick={() => setDeskScope(tabOpt.id)}
                  className={cn(
                    "relative z-10 px-3.5 py-1.5 rounded-full border border-white/45 bg-white/50 dark:border-white/10 dark:bg-white/[0.06] hover:bg-white/70 dark:hover:bg-white/[0.1] text-[11px] font-black transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0",
                    deskScope === tabOpt.id
                      ? tabOpt.id === 'deleted'
                        ? "text-rose-600 dark:text-rose-300"
                        : "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {deskScope === tabOpt.id && (
                    <motion.span
                      layoutId="billing-scope-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className={cn(
                        "absolute inset-0 rounded-full shadow-xs -z-10",
                        tabOpt.id === 'deleted'
                          ?"bg-rose-500/[0.14] border border-rose-500/30"
                          : "bg-white dark:bg-slate-800"
                      )}
                    />
                  )}
                  {tabOpt.id === 'deleted' && <Archive className="w-3 h-3 shrink-0" />}
                  {tabOpt.label}
                </button>
              ))}
            </div>
          </div>

          <SwipeableTabContent
            tabs={['today', 'saved', 'deleted'] as const}
            value={deskScope}
            onChange={(s) => setDeskScope(s)}
          >
          <div className="space-y-4">

          {/* Unbilled Visits Quick Picker */}
          {showVisitPicker && (
            <Card className="rounded-2xl border-primary/30 bg-primary/5 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-primary">
                  Today's Unbilled Visits (Click to Generate Bill)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowVisitPicker(false)}
                  className="text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  Hide
                </button>
              </div>
              {unbilledVisits.length === 0 ? (
                <p className="text-xs text-muted-foreground">All today's visits have already been billed.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {unbilledVisits.map((v: any) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedInvoice(null);
                        setSelectedVisitForBill(v);
                        setModalOpen(true);
                      }}
                      className="px-3 py-2 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-900/[0.06] dark:border-white/15 hover:border-primary/40 text-left text-xs transition-all shadow-xs"
                    >
                      <span className="font-black text-primary mr-1.5">#{v.token_number}</span>
                      <span className="font-bold text-foreground">
                        {v.patients?.title ? `${v.patients.title} ` : ''}{v.patients?.name || 'Patient'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* Today's Invoices List */}
          <div ref={billingListRef} className="space-y-3">
            {loadingInvoices ? (
              <div className="py-12 flex flex-col items-center justify-center text-muted-foreground gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <p className="text-xs font-bold">Loading today's invoices...</p>
              </div>
            ) : filteredInvoices.length === 0 ? (
              <Card className="rounded-3xl border-dashed border-border p-12 text-center space-y-2">
                <Receipt className="w-8 h-8 mx-auto text-muted-foreground/40" />
                <h3 className="font-bold text-base text-foreground">
                  {deskScope === 'deleted'
                    ? 'No Deleted or Cancelled Bills Yet'
                    : deskScope === 'saved'
                      ? 'No Saved Bills Found'
                      : 'No Bills Generated Today'}
                </h3>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  {deskScope === 'deleted'
                    ? 'Cancelled or deleted bills approved by the Clinic Owner stay permanently archived here.'
                    : 'Generate bills directly from Print Queue or click "Unbilled Tokens" / "Walk-In Bill" above.'}
                </p>
              </Card>
            ) : (
              filteredInvoices.map((inv) => {
                const isCancelledBill = inv.payment_status === 'cancelled';
                const cancelReasonText = isCancelledBill ? extractCancelledBillReason(inv.notes) : null;
                const isMenuOpen = openActionInvoiceId === inv.id;
                return (
                <Card key={inv.id} data-billing-layout-anchor className={cn("rounded-[22px] overflow-hidden transition-shadow hover:shadow-md", isCancelledBill && "opacity-90 border-rose-300/60 dark:border-rose-900/50")}>
                  <CardContent className="p-3.5 sm:p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 md:grid-cols-[minmax(92px,auto)_minmax(160px,1fr)_92px_145px]">
                        <span className="min-w-0 truncate rounded-lg bg-muted px-2 py-0.5 font-mono text-[11px] font-black text-foreground sm:text-xs">
                          {inv.invoice_number}
                        </span>
                        <span title={getInvoiceCustomerDisplayName(inv)} className={cn("min-w-0 truncate text-sm font-bold text-foreground sm:text-base", isCancelledBill && "line-through text-muted-foreground")}>
                          {getInvoiceCustomerDisplayName(inv)}
                        </span>
                        {inv.visits?.token_number ? (
                          <Badge variant="secondary" className="w-fit max-w-full truncate whitespace-nowrap border-none bg-blue-500/10 text-[10px] font-black text-blue-600">
                            TOKEN #{inv.visits.token_number}
                          </Badge>
                        ) : <span aria-hidden="true" className="invisible text-[10px]">TOKEN #00</span>}
                        <Badge
                          variant="secondary"
                          title={isCancelledBill ? 'Cancelled / Archived' : `${inv.payment_status} (${inv.payment_mode})`}
                          className={cn(
                            "w-fit max-w-full truncate whitespace-nowrap border-none text-[10px] font-black uppercase gap-1",
                            isCancelledBill
                              ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                              : inv.payment_status === 'paid'
                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          )}
                        >
                          {inv.payment_status === 'paid' && <CheckCircle2 className="w-3 h-3" />}
                          {isCancelledBill ? 'Cancelled / Archived' : `${inv.payment_status} (${inv.payment_mode})`}
                        </Badge>
                      </div>
                      <p className="text-[11px] sm:text-xs text-muted-foreground leading-relaxed break-words">
                        {new Date(inv.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ·{' '}
                        {new Date(inv.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        {inv.clinic_invoice_items && inv.clinic_invoice_items.length > 0 && (
                          <span> · {inv.clinic_invoice_items.map(i => i.item_name).join(', ')}</span>
                        )}
                        {cancelReasonText && (
                          <span className="text-rose-600 dark:text-rose-400 font-semibold"> · {cancelReasonText}</span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                      <span className={cn("font-black text-base sm:text-lg tabular-nums", isCancelledBill ? "line-through text-muted-foreground" : "text-foreground")}>
                        ₹{Number(inv.total_amount).toFixed(0)}
                      </span>

                      <DropdownMenu
                        open={isMenuOpen}
                        onOpenChange={(open) => setOpenActionInvoiceId(open ? inv.id : null)}
                      >
                        <DropdownMenuTrigger asChild>
                          <motion.button
                            type="button"
                            aria-label={`Actions for ${inv.invoice_number}`}
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.9 }}
                            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                            className={cn(
"w-9 h-9 rounded-full border flex items-center justify-center transition-colors outline-none",
                              isMenuOpen
                                ? "bg-primary/[0.16] text-primary border-primary/35 shadow-[0_4px_12px_-3px_hsl(var(--primary)/0.25),inset_0_1px_0_rgba(255,255,255,0.65)]"
                                : "bg-white/80 dark:bg-slate-800/75 border-slate-900/[0.08] dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
                            )}
                          >
                            <motion.span
                              animate={{ rotate: isMenuOpen ? 90 : 0 }}
                              transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                              className="flex items-center justify-center"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </motion.span>
                          </motion.button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          sideOffset={6}
                          collisionPadding={12}
                          className="w-52 p-1.5 space-y-0.5"
                        >
                            <DropdownMenuItem
                              onClick={() => {
                                setSelectedInvoice(inv);
                                setOpenInEditMode(false);
                                setSelectedVisitForBill(null);
                                setModalOpen(true);
                              }}
                              className="rounded-xl px-2.5 py-2 text-xs font-bold gap-2.5 cursor-pointer text-slate-700 dark:text-slate-200 data-[highlighted]:bg-slate-900/[0.06] dark:data-[highlighted]:bg-white/10 data-[highlighted]:text-slate-900 dark:data-[highlighted]:text-white focus:bg-slate-900/[0.06] dark:focus:bg-white/10 focus:text-slate-900 dark:focus:text-white"
                            >
                              <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                              <span>View / Print Receipt</span>
                            </DropdownMenuItem>

                            {!isCancelledBill && inv.payment_status !== 'paid' && (
                              <>
                                <DropdownMenuItem
                                  onClick={() => handleMarkPaid(inv, 'cash')}
                                  className="rounded-xl px-2.5 py-2 text-xs font-bold gap-2.5 cursor-pointer text-emerald-700 dark:text-emerald-300 data-[highlighted]:text-emerald-800 dark:data-[highlighted]:text-emerald-200 data-[highlighted]:bg-emerald-500/15 focus:text-emerald-800 dark:focus:text-emerald-200 focus:bg-emerald-500/15"
                                >
                                  <Banknote className="w-3.5 h-3.5" />
                                  <span>Mark Paid (Cash)</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => handleMarkPaid(inv, 'upi')}
                                  className="rounded-xl px-2.5 py-2 text-xs font-bold gap-2.5 cursor-pointer text-blue-700 dark:text-blue-300 data-[highlighted]:text-blue-800 dark:data-[highlighted]:text-blue-200 data-[highlighted]:bg-blue-500/15 focus:text-blue-800 dark:focus:text-blue-200 focus:bg-blue-500/15"
                                >
                                  <Smartphone className="w-3.5 h-3.5" />
                                  <span>Mark Paid (UPI)</span>
                                </DropdownMenuItem>
                              </>
                            )}

                            {!isCancelledBill && (
                              <>
                                <DropdownMenuSeparator className="my-1 opacity-60" />
                                <DropdownMenuItem
                                  onClick={() => {
                                    setSelectedInvoice(inv);
                                    setOpenInEditMode(true);
                                    setSelectedVisitForBill(null);
                                    setModalOpen(true);
                                  }}
                                  className="rounded-xl px-2.5 py-2 text-xs font-bold gap-2.5 cursor-pointer text-blue-600 dark:text-blue-400 data-[highlighted]:text-blue-700 dark:data-[highlighted]:text-blue-300 data-[highlighted]:bg-blue-500/15 focus:text-blue-700 dark:focus:text-blue-300 focus:bg-blue-500/15"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Edit Bill</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    setCancelBillReason('');
                                    setCancelTargetInvoice(inv);
                                  }}
                                  className="rounded-xl px-2.5 py-2 text-xs font-bold gap-2.5 cursor-pointer text-rose-600 dark:text-rose-400 data-[highlighted]:text-rose-700 dark:data-[highlighted]:text-rose-300 data-[highlighted]:bg-rose-500/15 focus:text-rose-700 dark:focus:text-rose-300 focus:bg-rose-500/15"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Cancel / Delete</span>
                                </DropdownMenuItem>
                              </>
                            )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </CardContent>
                </Card>
                );
              })
            )}
          </div>
          </div>
          </SwipeableTabContent>
            </div>
          )}
          </SwipeableTabContent>
            );
          })()}
        </>
      )}

      {/* Owner Revision Preview Dialog (viewable as many times as needed before approving) */}
      {collectedBreakdownPosition && createPortal(
        <motion.div
          ref={collectedBreakdownRef}
          role="dialog"
          aria-modal="false"
          aria-label={collectedBreakdownPosition.kind === 'collected' ? "Today's collected services" : 'Pending billing dues'}
          initial={{ opacity: 0, y: -4, scale: 0.98 }}
          animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          style={{ top: collectedBreakdownPosition.top, left: collectedBreakdownPosition.left, width: collectedBreakdownPosition.width, maxHeight: `min(520px, calc(100dvh - ${collectedBreakdownPosition.top}px - 12px))`, transformOrigin: 'top left' }}
          className="fixed z-[130] rounded-[22px] border border-white/70 bg-background/95 p-3.5 shadow-[0_22px_65px_-20px_rgba(15,23,42,0.38)] backdrop-blur-2xl dark:border-white/15 will-change-[left,width,top]"
        >
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600">
                <Receipt className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-black text-foreground">
                  {collectedBreakdownPosition.kind === 'collected' ? "Today's Collected Services" : 'Pending Dues Follow-up'}
                </h2>
                <p className="text-[10px] text-muted-foreground">
                  {collectedBreakdownPosition.kind === 'collected'
                    ? `${todayShiftInvoices.filter((invoice) => invoice.payment_status === 'paid').length} paid bills · service-wise amounts`
                    : `${pendingDuesBreakdown.length} bills need follow-up · patient contact details`}
                </p>
              </div>
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label="Close billing breakdown" onClick={() => setCollectedBreakdownPosition(null)} className="h-8 w-8 shrink-0 rounded-full">
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className={cn('mb-3 flex items-center justify-between rounded-2xl border px-3.5 py-2.5', collectedBreakdownPosition.kind === 'collected' ? 'border-emerald-500/20 bg-emerald-500/[0.08]' : 'border-amber-500/20 bg-amber-500/[0.08]')}>
            <span className="text-xs font-bold text-muted-foreground">
              {collectedBreakdownPosition.kind === 'collected' ? 'Total collected' : 'Total pending'}
            </span>
            <span className={cn('text-base font-black tabular-nums', collectedBreakdownPosition.kind === 'collected' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
              ₹{(collectedBreakdownPosition.kind === 'collected' ? shiftStats.totalCollected : shiftStats.pendingTotal).toFixed(0)}
            </span>
          </div>

          <div style={{ maxHeight: `min(320px, calc(100dvh - ${collectedBreakdownPosition.top}px - 152px))` }} className="overflow-y-auto pr-1">
            {collectedBreakdownPosition.kind === 'collected' ? collectedServiceBreakdown.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                No service details found in today&apos;s paid bills.
              </div>
            ) : (
              <ul className="space-y-2">
                {collectedServiceBreakdown.map((service) => (
                  <li key={`${service.category}:${service.name}`} className="flex items-center justify-between gap-2 py-1">
                    <span className="shrink-0 w-1 h-1 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">{service.name}</p>
                      <p className="text-[10px] text-muted-foreground">{service.category} · Qty {service.quantity}</p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">₹{service.amount.toFixed(0)}</span>
                  </li>
                ))}
              </ul>
            ) : pendingDuesBreakdown.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                No pending billing dues today.
              </div>
            ) : (
              <ul className="space-y-2">
                {pendingDuesBreakdown.map(({ invoice, amount }) => {
                  const patientName = invoice.patients
                    ? `${invoice.patients.title ? `${invoice.patients.title} ` : ''}${invoice.patients.name}`
                    : 'Walk-In Patient';
                  const phone = invoice.patients?.phone?.trim();
                  return (
                    <li key={invoice.id} className="flex items-center gap-3 rounded-2xl border border-amber-500/15 bg-background/70 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground">{patientName}</p>
                        {phone ? (
                          <a href={`tel:${phone.replace(/[^+\d]/g, '')}`} className="mt-0.5 block w-fit text-[11px] text-primary underline-offset-2 hover:underline">{phone}</a>
                        ) : (
                          <span className="mt-0.5 block text-[10px] text-muted-foreground">No phone number</span>
                        )}
                      </div>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-amber-600 dark:text-amber-400">₹{amount.toFixed(0)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </motion.div>,
        document.body
      )}

      <Dialog open={!!previewRevision} onOpenChange={(o) => !o && setPreviewRevision(null)}>
        <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black">
              Full Bill Comparison — {previewRevision?.clinic_invoices?.invoice_number}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Patient:{' '}
              <strong>
                {getInvoiceCustomerDisplayName(previewRevision?.clinic_invoices)}
              </strong>{' '}
              · Requested by {previewRevision?.requested_by_name || 'Staff'} · Status:{' '}
              <strong>{previewRevision?.status?.toUpperCase()}</strong>
            </DialogDescription>
          </DialogHeader>
          {previewRevision && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Original Bill */}
                <div className="rounded-2xl border border-border bg-muted/20 p-3.5 space-y-2">
                  <p className="font-black uppercase text-[10px] text-muted-foreground tracking-wider">
                    Original Bill (Current Saved)
                  </p>
                  {(Array.isArray(previewRevision.clinic_invoices?.clinic_invoice_items)
                    ? previewRevision.clinic_invoices.clinic_invoice_items
                    : []
                  ).map((it: any, idx: number) => (
                    <div key={idx} className="flex justify-between gap-2">
                      <span className="font-medium">{it.item_name} × {it.quantity}</span>
                      <span className="font-bold tabular-nums">₹{Number(it.line_total).toFixed(2)}</span>
                    </div>
                  ))}
                  <div className="border-t border-border/60 pt-2 space-y-1 text-[11px] text-muted-foreground">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="tabular-nums">₹{Number(previewRevision.clinic_invoices?.subtotal || 0).toFixed(2)}</span>
                    </div>
                    {Number(previewRevision.clinic_invoices?.discount_amount || 0) > 0 && (
                      <div className="flex justify-between text-emerald-600">
                        <span>Discount</span>
                        <span className="tabular-nums">-₹{Number(previewRevision.clinic_invoices.discount_amount).toFixed(2)}</span>
                      </div>
                    )}
                    {Number(previewRevision.clinic_invoices?.tax_amount || 0) > 0 && (
                      <div className="flex justify-between">
                        <span>Tax</span>
                        <span className="tabular-nums">₹{Number(previewRevision.clinic_invoices.tax_amount).toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                  <div className="border-t border-border pt-2 flex justify-between font-black text-sm text-foreground">
                    <span>Total ({previewRevision.clinic_invoices?.payment_status} · {previewRevision.clinic_invoices?.payment_mode})</span>
                    <span className="tabular-nums">₹{Number(previewRevision.clinic_invoices?.total_amount || 0).toFixed(2)}</span>
                  </div>
                </div>

                {/* Proposed Bill or Cancel/Delete Action */}
                <div className={cn(
                  "rounded-2xl border-2 p-3.5 space-y-2",
                  previewRevision.proposed_payment_status === 'cancelled'
                    ? "border-rose-500/35 bg-rose-50/50 dark:bg-rose-950/20"
                    : "border-blue-500/30 bg-blue-50/40 dark:bg-blue-950/20"
                )}>
                  <p className={cn(
                    "font-black uppercase text-[10px] tracking-wider",
                    previewRevision.proposed_payment_status === 'cancelled'
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-blue-600 dark:text-blue-400"
                  )}>
                    {previewRevision.proposed_payment_status === 'cancelled'
                      ? 'Proposed Action: Cancel / Delete & Archive Bill'
                      : 'Proposed Revised Bill'}
                  </p>
                  {previewRevision.proposed_payment_status === 'cancelled' ? (
                    <div className="space-y-2 text-xs">
                      <p className="font-semibold text-foreground leading-relaxed">
                        Approving this request will mark <strong>{previewRevision?.clinic_invoices?.invoice_number}</strong> as <strong>Cancelled / Archived</strong>, exclude it from active collections, and preserve the bill record permanently under <strong>Deleted / Cancelled</strong> bills.
                      </p>
                      {extractCancelledBillReason(previewRevision.proposed_notes) && (
                        <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-rose-800 dark:text-rose-200 font-semibold">
                          Reason: {extractCancelledBillReason(previewRevision.proposed_notes)}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {(Array.isArray(previewRevision.proposed_items) ? previewRevision.proposed_items : []).map((it: any, idx: number) => (
                        <div key={idx} className="flex justify-between gap-2">
                          <span className="font-semibold">{it.item_name} × {it.quantity}</span>
                          <span className="font-bold tabular-nums">₹{Number(it.line_total).toFixed(2)}</span>
                        </div>
                      ))}
                      <div className="border-t border-blue-200/60 dark:border-blue-800/40 pt-2 space-y-1 text-[11px] text-muted-foreground">
                        <div className="flex justify-between">
                          <span>Subtotal</span>
                          <span className="tabular-nums">₹{Number(previewRevision.proposed_subtotal || 0).toFixed(2)}</span>
                        </div>
                        {Number(previewRevision.proposed_discount_amount || 0) > 0 && (
                          <div className="flex justify-between text-emerald-600 font-semibold">
                            <span>Discount</span>
                            <span className="tabular-nums">-₹{Number(previewRevision.proposed_discount_amount).toFixed(2)}</span>
                          </div>
                        )}
                        {Number(previewRevision.proposed_tax_amount || 0) > 0 && (
                          <div className="flex justify-between">
                            <span>Tax</span>
                            <span className="tabular-nums">₹{Number(previewRevision.proposed_tax_amount).toFixed(2)}</span>
                          </div>
                        )}
                      </div>
                      <div className="border-t border-blue-300/60 dark:border-blue-800/60 pt-2 flex justify-between font-black text-sm text-foreground">
                        <span>Total ({previewRevision.proposed_payment_status} · {previewRevision.proposed_payment_mode})</span>
                        <span className="tabular-nums">₹{Number(previewRevision.proposed_total).toFixed(2)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {previewRevision.proposed_notes && (
                <p className="text-muted-foreground bg-muted/30 rounded-xl px-3 py-2">
                  <strong>Notes:</strong> {previewRevision.proposed_notes}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border/60">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setPreviewRevision(null)}
                  className="rounded-xl font-bold mr-auto"
                >
                  Close
                </Button>
                {isClinicOwnerOnly && previewRevision.status === 'pending' && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionRevisionId === previewRevision.id}
                      onClick={async () => {
                        setActionRevisionId(previewRevision.id);
                        try {
                          await rejectInvoiceRevision(previewRevision.id);
                          toast.info('Revision rejected');
                          setPreviewRevision(null);
                          refetchRevisions();
                        } finally {
                          setActionRevisionId(null);
                        }
                      }}
                      className="rounded-xl font-bold text-red-600"
                    >
                      Reject
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={actionRevisionId === previewRevision.id}
                      onClick={async () => {
                        setActionRevisionId(previewRevision.id);
                        try {
                          await approveInvoiceRevision(previewRevision.id);
                          toast.success(
                            previewRevision.proposed_payment_status === 'cancelled'
                              ? 'Bill cancelled & saved to archive!'
                              : 'Bill revision approved & saved!'
                          );
                          setPreviewRevision(null);
                          refetchRevisions();
                          refetch();
                          refetchTodayShift();
                        } finally {
                          setActionRevisionId(null);
                        }
                      }}
                      className={cn(
                        "rounded-xl font-bold text-white",
                        previewRevision.proposed_payment_status === 'cancelled'
                          ? "bg-rose-600 hover:bg-rose-700"
                          : "bg-emerald-600 hover:bg-emerald-700"
                      )}
                    >
                      {previewRevision.proposed_payment_status === 'cancelled' ? 'Approve Cancel / Delete' : 'Approve & Save'}
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Cancel / Delete Bill Confirmation Dialog (Direct Archive for Owner, Approval Request for Staff) */}
      <Dialog
        open={Boolean(cancelTargetInvoice)}
        onOpenChange={(o) => {
          if (!o && !submittingCancelBill) {
            setCancelTargetInvoice(null);
            setCancelBillReason('');
          }
        }}
      >
        <DialogContent className="sm:max-w-md rounded-3xl p-6">
          {cancelTargetInvoice && (
            <>
              <DialogHeader className="space-y-2 text-left">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  </div>
                  <div>
                    <DialogTitle className="text-base font-black text-foreground">
                      {isClinicOwnerOnly ? 'Cancel & Archive Bill?' : 'Request Bill Cancel / Delete?'}
                    </DialogTitle>
                    <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                      {cancelTargetInvoice.invoice_number} · {getInvoiceCustomerDisplayName(cancelTargetInvoice)} · ₹{Number(cancelTargetInvoice.total_amount).toFixed(0)}
                    </p>
                  </div>
                </div>
                <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
                  {isClinicOwnerOnly
                    ? 'This bill will be cancelled and permanently saved in Deleted / Cancelled Bills for audit history.'
                    : 'Your Clinic Owner must approve this request before the bill is cancelled and moved to Deleted / Cancelled Bills.'}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-2 py-1">
                <Label htmlFor="bill-cancel-reason" className="text-xs font-bold text-foreground">
                  Reason for Cancel / Delete <span className="text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <Input
                  id="bill-cancel-reason"
                  value={cancelBillReason}
                  onChange={(e) => setCancelBillReason(e.target.value)}
                  disabled={submittingCancelBill}
                  maxLength={160}
                  placeholder="e.g. Wrong patient, duplicate bill, amount error..."
                  className="h-10 rounded-xl text-xs"
                />
                <div className="flex flex-wrap gap-1.5">
                  {['Duplicate bill', 'Wrong patient', 'Amount entered by mistake', 'Procedure cancelled'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={submittingCancelBill}
                      onClick={() => setCancelBillReason(preset)}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors',
                        cancelBillReason === preset
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-muted/60 text-muted-foreground border-border hover:bg-rose-50 dark:hover:bg-rose-950/30'
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <DialogFooter className="flex flex-row gap-2 sm:justify-end pt-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={submittingCancelBill}
                  onClick={() => {
                    setCancelTargetInvoice(null);
                    setCancelBillReason('');
                  }}
                  className="rounded-xl font-bold text-xs flex-1 sm:flex-none"
                >
                  Keep Bill
                </Button>
                <Button
                  type="button"
                  disabled={submittingCancelBill}
                  onClick={async () => {
                    if (!cancelTargetInvoice || !clinic?.id) return;
                    setSubmittingCancelBill(true);
                    const actorName = profile?.full_name || user?.email?.split('@')[0] || 'Staff';
                    try {
                      if (isClinicOwnerOnly) {
                        await cancelOrDeleteClinicInvoice({
                          clinicId: clinic.id,
                          invoiceId: cancelTargetInvoice.id,
                          reason: cancelBillReason,
                          actorUserId: user?.id,
                          actorName,
                          existingNotes: cancelTargetInvoice.notes,
                        });
                        toast.success(`Bill ${cancelTargetInvoice.invoice_number} cancelled & saved to Deleted Bills`);
                        refetch();
                        refetchTodayShift();
                      } else {
                        await requestInvoiceDeletion({
                          invoice: cancelTargetInvoice,
                          reason: cancelBillReason,
                          requestedByUserId: user?.id || '',
                          requestedByName: actorName,
                          clinicOwnerId: clinic.owner_id,
                        });
                        toast.success('Cancel / Delete approval sent to Clinic Owner!');
                        refetchRevisions();
                      }
                      setCancelTargetInvoice(null);
                      setCancelBillReason('');
                    } catch (err: any) {
                      toast.error(err?.message || 'Could not process bill cancellation');
                    } finally {
                      setSubmittingCancelBill(false);
                    }
                  }}
                  className="rounded-xl font-black text-xs bg-rose-600 hover:bg-rose-700 text-white flex-1 sm:flex-none"
                >
                  {submittingCancelBill && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                  {isClinicOwnerOnly ? 'Cancel & Save Archive' : 'Send Delete Approval'}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {settings && (
        <BillingModal
          open={modalOpen}
          onOpenChange={(open) => {
            setModalOpen(open);
            if (!open) setOpenInEditMode(false);
          }}
          clinic={clinic}
          settings={settings}
          catalog={catalog}
          userId={user?.id}
          isOwnerOrAdmin={isOwnerOrAdmin}
          existingInvoice={selectedInvoice}
          initialEditMode={openInEditMode}
          patient={selectedVisitForBill?.patients || null}
          visit={selectedVisitForBill || null}
          doctorId={selectedVisitForBill?.assigned_doctor_id || null}
          onInvoiceCreated={() => {
            queryClient.invalidateQueries({ queryKey: ['clinicInvoices', clinic?.id] });
            queryClient.invalidateQueries({ queryKey: ['clinicInvoicesTodayShift', clinic?.id] });
            setShowVisitPicker(false);
          }}
        />
      )}
    </div>
  );
}
