import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { format, startOfDay, subDays } from 'date-fns';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  CreditCard,
  Download,
  Filter,
  IndianRupee,
  Lightbulb,
  Loader2,
  Percent,
  RefreshCw,
  Receipt,
  Smartphone,
  Sparkles,
  Stethoscope,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { fetchClinicBillingAnalytics } from '@/lib/billingService';
import type { ClinicInvoice, InvoiceItemCategory } from '@/types/billing';

interface BillingAnalyticsTabProps {
  clinicId?: string;
  clinicName?: string;
  dockVisible?: boolean;
  dockTop?: number;
}

type RangeOption = 1 | 7 | 30 | 90 | 0;

const RANGE_OPTIONS: { value: RangeOption; label: string }[] = [
  { value: 1, label: 'Today' },
  { value: 7, label: '7 Days' },
  { value: 30, label: '30 Days' },
  { value: 90, label: '90 Days' },
  { value: 0, label: 'All Time' },
];

const CATEGORY_COLORS: Record<string, string> = {
  consultation: '#2563eb',
  medicine: '#10b981',
  procedure: '#8b5cf6',
  lab: '#f59e0b',
  other: '#64748b',
};

const CATEGORY_LABELS: Record<InvoiceItemCategory, string> = {
  consultation: 'Consultation',
  medicine: 'Medicines',
  procedure: 'Procedures',
  lab: 'Lab / Diagnostics',
  other: 'Other',
};

const WEEKDAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatCurrency(val: number): string {
  return `₹${Math.round(val).toLocaleString('en-IN')}`;
}

function csvEscape(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function BillingAnalyticsTab({ clinicId, clinicName, dockVisible = false, dockTop = 206 }: BillingAnalyticsTabProps) {
  const [rangeDays, setRangeDays] = useState<RangeOption>(30);
  const [showRangeOptions, setShowRangeOptions] = useState(false);
  const analyticsDockAnchorRef = useRef<HTMLDivElement>(null);
  const [analyticsDockBounds, setAnalyticsDockBounds] = useState<{ left: number; right: number } | null>(null);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['clinicBillingAnalytics', clinicId, rangeDays],
    enabled: !!clinicId,
    queryFn: () => fetchClinicBillingAnalytics(clinicId, rangeDays),
    staleTime: 30000,
  });

  const allFetchedInvoices = data?.invoices || [];
  const doctorNames = data?.doctors || {};

  // Split fetched invoices into current period vs previous period (for growth %)
  const { currentInvoices, previousInvoices } = useMemo(() => {
    if (rangeDays === 0) {
      return { currentInvoices: allFetchedInvoices, previousInvoices: [] as ClinicInvoice[] };
    }
    const now = new Date();
    const currentStart =
      rangeDays === 1 ? startOfDay(now) : startOfDay(subDays(now, rangeDays - 1));
    const prevStart =
      rangeDays === 1 ? startOfDay(subDays(now, 1)) : startOfDay(subDays(currentStart, rangeDays));

    const current: ClinicInvoice[] = [];
    const previous: ClinicInvoice[] = [];

    allFetchedInvoices.forEach((inv) => {
      const created = new Date(inv.created_at);
      if (created >= currentStart) {
        current.push(inv);
      } else if (created >= prevStart && created < currentStart) {
        previous.push(inv);
      }
    });

    return { currentInvoices: current, previousInvoices: previous };
  }, [allFetchedInvoices, rangeDays]);

  const analytics = useMemo(() => {
    const activeInvoices = currentInvoices.filter(
      (i) => i.payment_status !== 'cancelled' && !['void', 'refunded'].includes(String(i.payment_status))
    );
    const prevActive = previousInvoices.filter(
      (i) => i.payment_status !== 'cancelled' && !['void', 'refunded'].includes(String(i.payment_status))
    );

    let totalBilled = 0;
    let totalCollected = 0;
    let pendingDues = 0;
    let pendingCount = 0;
    let totalSubtotal = 0;
    let totalDiscount = 0;
    let totalTax = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let cardTotal = 0;
    let walkInRevenue = 0;
    let walkInCount = 0;
    let consultationVisitRevenue = 0;
    let consultationVisitCount = 0;

    const dailyMap = new Map<string, { dateKey: string; label: string; collected: number; pending: number; count: number }>();
    const weekdayMap = new Map<string, { day: string; revenue: number; count: number }>();
    WEEKDAY_ORDER.forEach((d) => weekdayMap.set(d, { day: d, revenue: 0, count: 0 }));

    const categoryMap = new Map<string, { category: string; label: string; revenue: number; qty: number; color: string }>();
    const itemMap = new Map<string, { name: string; category: string; revenue: number; qty: number }>();
    const doctorMap = new Map<string, { id: string; name: string; revenue: number; count: number }>();

    activeInvoices.forEach((inv) => {
      const total = Number(inv.total_amount || 0);
      const subtotal = Number(inv.subtotal || 0);
      const discount = Number(inv.discount_amount || 0);
      const tax = Number(inv.tax_amount || 0);

      totalBilled += total;
      totalSubtotal += subtotal;
      totalDiscount += discount;
      totalTax += tax;

      const isPaid = inv.payment_status === 'paid';
      if (isPaid) {
        totalCollected += total;
        cashTotal += Number(inv.cash_amount || 0);
        upiTotal += Number(inv.upi_amount || 0);
        cardTotal += Number(inv.card_amount || 0);
      } else {
        pendingDues += total;
        pendingCount += 1;
      }

      if (inv.visit_id) {
        consultationVisitRevenue += total;
        consultationVisitCount += 1;
      } else {
        walkInRevenue += total;
        walkInCount += 1;
      }

      // Daily trend bucket
      const d = new Date(inv.created_at);
      const dateKey = format(d, 'yyyy-MM-dd');
      const label = rangeDays === 1 ? format(d, 'ha') : format(d, 'dd MMM');
      const bucketKey = rangeDays === 1 ? format(d, 'yyyy-MM-dd HH') : dateKey;
      const existingDay = dailyMap.get(bucketKey) || {
        dateKey: bucketKey,
        label,
        collected: 0,
        pending: 0,
        count: 0,
      };
      if (isPaid) existingDay.collected += total;
      else existingDay.pending += total;
      existingDay.count += 1;
      dailyMap.set(bucketKey, existingDay);

      // Day of week pattern
      const wd = format(d, 'EEE');
      const wdEntry = weekdayMap.get(wd);
      if (wdEntry) {
        wdEntry.revenue += total;
        wdEntry.count += 1;
      }

      // Doctor contribution
      if (inv.doctor_id) {
        const docName = doctorNames[inv.doctor_id] || 'Doctor';
        const docEntry = doctorMap.get(inv.doctor_id) || {
          id: inv.doctor_id,
          name: docName,
          revenue: 0,
          count: 0,
        };
        docEntry.revenue += total;
        docEntry.count += 1;
        doctorMap.set(inv.doctor_id, docEntry);
      }

      // Line items breakdown
      (inv.clinic_invoice_items || []).forEach((item) => {
        const cat = item.category || 'other';
        const lineTotal = Number(item.line_total || 0);
        const qty = Number(item.quantity || 1);

        const catEntry = categoryMap.get(cat) || {
          category: cat,
          label: CATEGORY_LABELS[cat as InvoiceItemCategory] || cat,
          revenue: 0,
          qty: 0,
          color: CATEGORY_COLORS[cat] || '#64748b',
        };
        catEntry.revenue += lineTotal;
        catEntry.qty += qty;
        categoryMap.set(cat, catEntry);

        const itemKey = `${cat}::${item.item_name.trim().toLowerCase()}`;
        const itemEntry = itemMap.get(itemKey) || {
          name: item.item_name.trim(),
          category: cat,
          revenue: 0,
          qty: 0,
        };
        itemEntry.revenue += lineTotal;
        itemEntry.qty += qty;
        itemMap.set(itemKey, itemEntry);
      });
    });

    const prevCollected = prevActive
      .filter((i) => i.payment_status === 'paid')
      .reduce((s, i) => s + Number(i.total_amount || 0), 0);

    const revenueGrowthPct =
      prevCollected > 0 ? ((totalCollected - prevCollected) / prevCollected) * 100 : null;

    const avgTicketSize = activeInvoices.length > 0 ? totalBilled / activeInvoices.length : 0;
    const collectionRate = totalBilled > 0 ? (totalCollected / totalBilled) * 100 : 100;
    const discountRate = totalSubtotal > 0 ? (totalDiscount / totalSubtotal) * 100 : 0;

    const dailySeries = Array.from(dailyMap.values()).sort((a, b) =>
      a.dateKey.localeCompare(b.dateKey)
    );
    const weekdaySeries = WEEKDAY_ORDER.map((d) => weekdayMap.get(d)!);
    const categorySeries = Array.from(categoryMap.values()).sort((a, b) => b.revenue - a.revenue);
    const topItems = Array.from(itemMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8);
    const doctorSeries = Array.from(doctorMap.values()).sort((a, b) => b.revenue - a.revenue);

    const digitalTotal = upiTotal + cardTotal;
    const totalPaymentBreakdown = cashTotal + upiTotal + cardTotal;

    // Actionable Business Growth Insights
    const insights: { title: string; detail: string; tone: 'emerald' | 'blue' | 'amber' | 'violet' }[] = [];

    if (categorySeries.length > 0 && totalSubtotal > 0) {
      const topCat = categorySeries[0];
      const share = Math.round((topCat.revenue / totalSubtotal) * 100);
      insights.push({
        tone: 'blue',
        title: `Top Revenue Driver: ${topCat.label} (${share}%)`,
        detail: `${topCat.label} generated ${formatCurrency(topCat.revenue)} across ${topCat.qty} billed units. Consider highlighting high-margin ${topCat.label.toLowerCase()} packages in your catalog.`,
      });
    }

    if (pendingDues > 0) {
      insights.push({
        tone: 'amber',
        title: `${formatCurrency(pendingDues)} Uncollected Across ${pendingCount} Bill${pendingCount > 1 ? 's' : ''}`,
        detail: `Following up on pending invoices can lift your collection rate from ${collectionRate.toFixed(0)}% to 100%.`,
      });
    }

    if (discountRate > 5) {
      insights.push({
        tone: 'amber',
        title: `High Discount Leakage (${discountRate.toFixed(1)}% of Gross)`,
        detail: `You gave ${formatCurrency(totalDiscount)} in discounts this period. Review staff discount caps in Clinic Settings to protect margins.`,
      });
    } else if (activeInvoices.length > 0) {
      insights.push({
        tone: 'emerald',
        title: `Healthy Margin Discipline (${discountRate.toFixed(1)}% Avg Discount)`,
        detail: `Average bill value is ${formatCurrency(avgTicketSize)} across ${activeInvoices.length} invoices.`,
      });
    }

    const peakDay = [...weekdaySeries].sort((a, b) => b.revenue - a.revenue)[0];
    if (peakDay && peakDay.revenue > 0) {
      insights.push({
        tone: 'violet',
        title: `Peak Revenue Day: ${peakDay.day}`,
        detail: `${peakDay.day} leads with ${formatCurrency(peakDay.revenue)} (${peakDay.count} bills). Ensure full front-desk & doctor coverage on ${peakDay.day}s.`,
      });
    }

    if (walkInCount > 0) {
      const walkInShare = totalBilled > 0 ? Math.round((walkInRevenue / totalBilled) * 100) : 0;
      insights.push({
        tone: 'emerald',
        title: `Walk-In Channel: ${walkInShare}% of Revenue`,
        detail: `${walkInCount} walk-in bills brought ${formatCurrency(walkInRevenue)} without needing doctor queue slots — great for pharmacy/lab upsells.`,
      });
    }

    return {
      invoiceCount: activeInvoices.length,
      totalBilled,
      totalCollected,
      pendingDues,
      pendingCount,
      totalDiscount,
      totalTax,
      avgTicketSize,
      collectionRate,
      discountRate,
      revenueGrowthPct,
      cashTotal,
      upiTotal,
      cardTotal,
      digitalTotal,
      totalPaymentBreakdown,
      walkInRevenue,
      walkInCount,
      consultationVisitRevenue,
      consultationVisitCount,
      dailySeries,
      weekdaySeries,
      categorySeries,
      topItems,
      doctorSeries,
      insights: insights.slice(0, 4),
    };
  }, [currentInvoices, previousInvoices, doctorNames, rangeDays]);

  const handleExportCsv = () => {
    if (currentInvoices.length === 0) return;
    const headers = [
      'Invoice #',
      'Date',
      'Patient',
      'Type',
      'Doctor',
      'Status',
      'Mode',
      'Subtotal',
      'Discount',
      'Tax',
      'Total',
      'Items',
    ];
    const rows = currentInvoices.map((inv) => [
      inv.invoice_number,
      format(new Date(inv.created_at), 'yyyy-MM-dd HH:mm'),
      inv.patients ? `${inv.patients.title ? inv.patients.title + ' ' : ''}${inv.patients.name}` : 'Walk-In',
      inv.visit_id ? 'Consultation' : 'Walk-In',
      inv.doctor_id ? doctorNames[inv.doctor_id] || inv.doctor_id : '-',
      inv.payment_status,
      inv.payment_mode,
      inv.subtotal,
      inv.discount_amount,
      inv.tax_amount,
      inv.total_amount,
      (inv.clinic_invoice_items || []).map((it) => `${it.item_name} x${it.quantity}`).join(' | '),
    ]);
    const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(clinicName || 'clinic').toLowerCase().replace(/\s+/g, '-')}-billing-analytics-${rangeDays || 'all'}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useLayoutEffect(() => {
    const target = analyticsDockAnchorRef.current;
    if (!target) return;
    const measure = () => {
      const rect = target.getBoundingClientRect();
      const next = { left: rect.left, right: Math.max(0, window.innerWidth - rect.right) };
      setAnalyticsDockBounds((current) => current && Math.abs(current.left - next.left) < 0.5 && Math.abs(current.right - next.right) < 0.5 ? current : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [analytics.invoiceCount]);

  const controlsRow = (
    <div
      style={dockVisible && analyticsDockBounds ? {
        position: 'fixed',
        top: dockTop,
        left: analyticsDockBounds.left,
        right: analyticsDockBounds.right,
      } : undefined}
      className={cn(dockVisible && analyticsDockBounds ? 'z-[39]' : 'relative z-20', 'flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-white/45 bg-background/90 px-2 py-1.5 shadow-sm backdrop-blur-lg dark:border-white/10 dark:bg-slate-900/90')}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Button type="button" variant="outline" size="icon" aria-label="Choose analytics date range" title="Choose date range" onClick={() => setShowRangeOptions(value => !value)} className="h-8 w-8 shrink-0 rounded-full">
          <Filter className="h-3.5 w-3.5" />
        </Button>
        <span className="text-xs font-bold text-muted-foreground">{RANGE_OPTIONS.find(option => option.value === rangeDays)?.label}</span>
        {showRangeOptions && <div className="flex flex-wrap items-center gap-1">
          {RANGE_OPTIONS.map((opt) => (
            <button key={opt.value} type="button" onClick={() => { setRangeDays(opt.value); setShowRangeOptions(false); }} className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold transition-all', rangeDays === opt.value ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-muted/60 text-muted-foreground hover:text-foreground')}>
              {opt.label}
            </button>
          ))}
        </div>}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button type="button" variant="outline" size="icon" aria-label="Refresh analytics" title="Refresh analytics" onClick={() => refetch()} className="h-8 w-8 rounded-full">
          <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
        </Button>
        <Button type="button" variant="outline" size="icon" aria-label="Export analytics CSV" title="Export CSV" onClick={handleExportCsv} disabled={currentInvoices.length === 0} className="h-8 w-8 rounded-full border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300">
          <Download className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );

  if (isLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="w-7 h-7 animate-spin text-primary" />
        <p className="text-xs font-bold uppercase tracking-wider">Crunching Billing Analytics...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Controls Row */}
      {dockVisible && analyticsDockBounds ? <>
        <div className="min-h-11" aria-hidden="true" />
        {createPortal(controlsRow, document.body)}
      </> : controlsRow}

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <Card className="rounded-[22px]">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Collected Revenue
              </p>
              <IndianRupee className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <p className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
              {formatCurrency(analytics.totalCollected)}
            </p>
            {analytics.revenueGrowthPct !== null ? (
              <p
                className={cn(
                  'text-[10px] font-bold flex items-center gap-0.5',
                  analytics.revenueGrowthPct >= 0 ? 'text-emerald-600' : 'text-rose-500'
                )}
              >
                {analytics.revenueGrowthPct >= 0 ? (
                  <ArrowUpRight className="w-3 h-3" />
                ) : (
                  <ArrowDownRight className="w-3 h-3" />
                )}
                {Math.abs(analytics.revenueGrowthPct).toFixed(1)}% vs prev period
              </p>
            ) : (
              <p className="text-[10px] text-muted-foreground font-medium">
                {analytics.invoiceCount} total bills
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-[22px]">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Collection Rate
              </p>
              <TrendingUp className="w-3.5 h-3.5 text-blue-500" />
            </div>
            <p className="text-xl sm:text-2xl font-black text-foreground tabular-nums">
              {analytics.collectionRate.toFixed(1)}%
            </p>
            <p className="text-[10px] text-muted-foreground font-medium">
              of {formatCurrency(analytics.totalBilled)} billed
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-[22px]">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Avg. Ticket Size
              </p>
              <Receipt className="w-3.5 h-3.5 text-violet-500" />
            </div>
            <p className="text-xl sm:text-2xl font-black text-foreground tabular-nums">
              {formatCurrency(analytics.avgTicketSize)}
            </p>
            <p className="text-[10px] text-muted-foreground font-medium">per patient invoice</p>
          </CardContent>
        </Card>

        <Card className="rounded-[22px]">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Pending Dues
              </p>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <p className="text-xl sm:text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
              {formatCurrency(analytics.pendingDues)}
            </p>
            <p className="text-[10px] text-muted-foreground font-medium">
              {analytics.pendingCount} unpaid bill{analytics.pendingCount === 1 ? '' : 's'}
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-[22px]">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Discounts Given
              </p>
              <Percent className="w-3.5 h-3.5 text-rose-500" />
            </div>
            <p className="text-xl sm:text-2xl font-black text-foreground tabular-nums">
              {formatCurrency(analytics.totalDiscount)}
            </p>
            <p className="text-[10px] text-muted-foreground font-medium">
              {analytics.discountRate.toFixed(1)}% of gross
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-[22px]">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Walk-In vs Consult
              </p>
              <UserCheck className="w-3.5 h-3.5 text-teal-500" />
            </div>
            <p className="text-xl sm:text-2xl font-black text-foreground tabular-nums">
              {analytics.walkInCount} / {analytics.consultationVisitCount}
            </p>
            <p className="text-[10px] text-muted-foreground font-medium">
              {formatCurrency(analytics.walkInRevenue)} walk-in
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Business Growth Insights */}
      {analytics.insights.length > 0 && (
        <Card className="rounded-3xl border-primary/20 bg-gradient-to-br from-primary/5 via-card to-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-black flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              Business Growth Insights
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {analytics.insights.map((ins, idx) => (
              <div
                key={idx}
                className="rounded-[22px] border border-white/90 dark:border-white/15 bg-white/80 dark:bg-slate-900/90 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.1),inset_0_1px_0_rgba(255,255,255,0.95)] p-3.5 flex items-start gap-3"
              >
                <div
                  className={cn(
                    'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                    ins.tone === 'emerald' && 'bg-emerald-500/15 text-emerald-600',
                    ins.tone === 'blue' && 'bg-blue-500/15 text-blue-600',
                    ins.tone === 'amber' && 'bg-amber-500/15 text-amber-600',
                    ins.tone === 'violet' && 'bg-violet-500/15 text-violet-600'
                  )}
                >
                  <Lightbulb className="w-4 h-4" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-black text-foreground">{ins.title}</p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">{ins.detail}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {analytics.invoiceCount === 0 ? (
        <Card className="rounded-[26px] p-10 text-center text-muted-foreground text-sm">
          No invoices recorded in this period yet. Generate bills in Checkout Desk or Billing Desk to see live charts &amp; growth analytics.
        </Card>
      ) : (
        <>
          {/* Charts Row 1: Revenue Trend & Category Mix */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2 rounded-[26px]">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-black">Revenue Trend (Collected vs Pending)</CardTitle>
              </CardHeader>
              <CardContent className="h-72 pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.dailySeries}>
                    <defs>
                      <linearGradient id="billCollectedGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${v}`} />
                    <Tooltip
                      formatter={(val: any, name: string) => [
                        formatCurrency(Number(val || 0)),
                        name === 'collected' ? 'Collected' : 'Pending',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="collected"
                      stroke="#10b981"
                      strokeWidth={2.5}
                      fill="url(#billCollectedGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="pending"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      fillOpacity={0.1}
                      fill="#f59e0b"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="rounded-[26px]">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-black">Revenue by Category</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={analytics.categorySeries}
                        dataKey="revenue"
                        nameKey="label"
                        innerRadius={42}
                        outerRadius={70}
                        paddingAngle={3}
                      >
                        {analytics.categorySeries.map((entry) => (
                          <Cell key={entry.category} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val: any) => formatCurrency(Number(val || 0))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2">
                  {analytics.categorySeries.map((cat) => (
                    <div key={cat.category} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="font-bold truncate">{cat.label}</span>
                        <span className="text-[10px] text-muted-foreground">({cat.qty})</span>
                      </div>
                      <span className="font-black tabular-nums">{formatCurrency(cat.revenue)}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Charts Row 2: Payment Mode Split & Day-of-Week Pattern */}
          <div ref={analyticsDockAnchorRef} data-billing-dock-anchor className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="rounded-[26px]">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-black">Payment Channel Mix</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 pt-2">
                {[
                  {
                    label: 'Cash',
                    amount: analytics.cashTotal,
                    icon: Banknote,
                    barClass: 'bg-emerald-500',
                    textClass: 'text-emerald-600 dark:text-emerald-400',
                  },
                  {
                    label: 'UPI',
                    amount: analytics.upiTotal,
                    icon: Smartphone,
                    barClass: 'bg-blue-500',
                    textClass: 'text-blue-600 dark:text-blue-400',
                  },
                  {
                    label: 'Card',
                    amount: analytics.cardTotal,
                    icon: CreditCard,
                    barClass: 'bg-violet-500',
                    textClass: 'text-violet-600 dark:text-violet-400',
                  },
                ].map((ch) => {
                  const pct =
                    analytics.totalPaymentBreakdown > 0
                      ? (ch.amount / analytics.totalPaymentBreakdown) * 100
                      : 0;
                  const Icon = ch.icon;
                  return (
                    <div key={ch.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold flex items-center gap-1.5">
                          <Icon className={cn('w-3.5 h-3.5', ch.textClass)} />
                          {ch.label}
                        </span>
                        <span className="font-black tabular-nums">
                          {formatCurrency(ch.amount)}{' '}
                          <span className="text-muted-foreground font-semibold">
                            ({pct.toFixed(0)}%)
                          </span>
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className={cn('h-full rounded-full transition-all', ch.barClass)}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                <div className="pt-2 border-t border-border/60 flex items-center justify-between text-xs text-muted-foreground">
                  <span>Tax / GST Collected</span>
                  <span className="font-black text-foreground">{formatCurrency(analytics.totalTax)}</span>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-[26px]">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-black">Day-of-Week Revenue Pattern</CardTitle>
              </CardHeader>
              <CardContent className="h-60 pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.weekdaySeries}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${v}`} />
                    <Tooltip formatter={(val: any) => [formatCurrency(Number(val || 0)), 'Revenue']} />
                    <Bar dataKey="revenue" fill="#2563eb" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          {/* Row 3: Top Revenue Services & Doctor Contribution */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="rounded-[26px]">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-black">Top Revenue Services &amp; Items</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {analytics.topItems.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4">No line items recorded yet.</p>
                ) : (
                  analytics.topItems.map((it, i) => (
                    <div
                      key={`${it.category}-${it.name}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-muted/40"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-5 h-5 rounded-md bg-primary/10 text-primary text-[10px] font-black flex items-center justify-center shrink-0">
                          {i + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">{it.name}</p>
                          <p className="text-[10px] text-muted-foreground uppercase font-semibold">
                            {it.category} · {it.qty} sold
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-black tabular-nums shrink-0">
                        {formatCurrency(it.revenue)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card className="rounded-[26px]">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-black flex items-center gap-2">
                  <Stethoscope className="w-4 h-4 text-primary" />
                  Doctor Revenue Contribution
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {analytics.doctorSeries.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4">
                    No doctor-linked invoices in this period (walk-in bills do not assign a doctor).
                  </p>
                ) : (
                  analytics.doctorSeries.map((doc) => {
                    const avg = doc.count > 0 ? doc.revenue / doc.count : 0;
                    return (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-muted/40"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-black truncate">{doc.name}</p>
                          <p className="text-[10px] text-muted-foreground font-medium">
                            {doc.count} bill{doc.count === 1 ? '' : 's'} · Avg {formatCurrency(avg)}
                          </p>
                        </div>
                        <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-none font-black text-xs tabular-nums">
                          {formatCurrency(doc.revenue)}
                        </Badge>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
