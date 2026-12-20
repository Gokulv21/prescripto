import { useState, useEffect, useMemo, useRef } from 'react';
import { getClinicLogoTargets, resolveClinicLogoUrl } from '@/lib/clinicLogo';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Printer, Plus, Trash2, Loader2, CheckCircle2, Receipt, IndianRupee, Sparkles, Pencil, Send
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { printPrescription } from '@/lib/printPrescription';
import {
  createClinicInvoice,
  resolveConsultationFeeForVisit,
  reviseClinicInvoice,
  requestInvoiceRevision,
} from '@/lib/billingService';
import type {
  BillingCatalogItem,
  BillingCategory,
  ClinicBillingSettings,
  ClinicInvoice,
  InvoiceLineItem,
  PaymentMode,
  PaymentStatus,
} from '@/types/billing';
import type { Clinic } from '@/types/clinic';

interface BillingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinic: Clinic;
  settings: ClinicBillingSettings;
  catalog: BillingCatalogItem[];
  userId?: string;
  isOwnerOrAdmin?: boolean;
  // Pass either an existing invoice to view/reprint, OR patient/visit context to create a bill
  existingInvoice?: ClinicInvoice | null;
  patient?: {
    id: string;
    title?: string | null;
    name: string;
    registration_id?: string | null;
    phone?: string | null;
  } | null;
  visit?: {
    id: string;
    token_number?: number | null;
    assigned_doctor_id?: string | null;
    created_at?: string | null;
  } | null;
  doctorId?: string | null;
  prescribedMedicines?: any[];
  initialEditMode?: boolean;
  onInvoiceCreated?: (invoice: ClinicInvoice) => void;
}

export default function BillingModal({
  open,
  onOpenChange,
  clinic,
  settings,
  catalog,
  userId,
  isOwnerOrAdmin = false,
  existingInvoice = null,
  patient = null,
  visit = null,
  doctorId = null,
  prescribedMedicines = [],
  initialEditMode = false,
  onInvoiceCreated,
}: BillingModalProps) {
  const [items, setItems] = useState<InvoiceLineItem[]>([]);
  const [isFollowup, setIsFollowup] = useState(false);
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('paid');
  const [splitCash, setSplitCash] = useState<string>('0');
  const [splitUpi, setSplitUpi] = useState<string>('0');
  const [notes, setNotes] = useState('');
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const customNameRef = useRef<HTMLInputElement>(null);
  const customPriceRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLSelectElement>(null);
  const notesRef = useRef<HTMLInputElement>(null);
  const submitBtnRef = useRef<HTMLButtonElement>(null);
  const itemPriceRefs = useRef<(HTMLInputElement | null)[]>([]);
  const { user, roles, profile } = useAuth();
  const isClinicOwner = roles.includes('owner') || clinic?.owner_id === user?.id;
  const [saving, setSaving] = useState(false);
  const [createdInvoice, setCreatedInvoice] = useState<ClinicInvoice | null>(null);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(null);
  const showLogoOnBill = getClinicLogoTargets(clinic?.id).bill;

  useEffect(() => {
    let cancelled = false;
    if (open && clinic?.id && showLogoOnBill) {
      resolveClinicLogoUrl(clinic).then((url) => {
        if (!cancelled) setClinicLogoUrl(url);
      });
    } else if (!showLogoOnBill) {
      setClinicLogoUrl(null);
    }
    return () => {
      cancelled = true;
    };
  }, [open, clinic?.id, (clinic as any)?.photo_url, (clinic as any)?.clinic_photo, showLogoOnBill]);

  const activeReceipt = existingInvoice || createdInvoice;

  // Initialize line items when opening in Create mode
  useEffect(() => {
    if (!open) {
      setCreatedInvoice(null);
      setIsEditingExisting(false);
      return;
    }
    if (existingInvoice) {
      setCreatedInvoice(null);
      if (initialEditMode) {
        const srcItems: InvoiceLineItem[] = (existingInvoice.clinic_invoice_items || []).map((it: any) => ({
          item_name: it.item_name,
          category: it.category || 'other',
          quantity: Number(it.quantity) || 1,
          unit_price: Number(it.unit_price) || 0,
          line_total: Number(it.line_total) || 0,
        }));
        setItems(srcItems);
        const sub = Number(existingInvoice.subtotal) || 0;
        const discAmt = Number(existingInvoice.discount_amount) || 0;
        setDiscountPercent(sub > 0 ? Math.round((discAmt / sub) * 100) : 0);
        setPaymentMode((existingInvoice.payment_mode as PaymentMode) || 'cash');
        setPaymentStatus((existingInvoice.payment_status as PaymentStatus) || 'paid');
        setSplitCash(String(existingInvoice.cash_amount || 0));
        setSplitUpi(String(existingInvoice.upi_amount || 0));
        setNotes(existingInvoice.notes || '');
        setIsEditingExisting(true);
      } else {
        setIsEditingExisting(false);
      }
      return;
    }

    let cancelled = false;
    setCreatedInvoice(null);
    setDiscountPercent(0);
    setPaymentMode('cash');
    setPaymentStatus('paid');
    setNotes('');

    const initDraft = async () => {
      const effectiveDocId = doctorId || visit?.assigned_doctor_id || null;
      const { amount, isFollowup: followup } = await resolveConsultationFeeForVisit({
        clinicId: clinic.id,
        patientId: patient?.id,
        visitId: visit?.id,
        doctorId: effectiveDocId,
        settings,
        catalog,
      });

      if (cancelled) return;
      setIsFollowup(followup);

      const initialItems: InvoiceLineItem[] = [
        {
          item_name: followup ? 'Follow-Up Consultation' : 'Consultation Fee',
          category: 'consultation',
          quantity: 1,
          unit_price: amount,
          line_total: amount,
        },
      ];

      // Auto-match prescribed medicines against catalog if Owner added prices for them
      if (Array.isArray(prescribedMedicines) && prescribedMedicines.length > 0 && catalog.length > 0) {
        const medCatalog = catalog.filter(c => c.category === 'medicine');
        prescribedMedicines.forEach((med: any) => {
          const medName = String(med?.name || '').trim();
          if (!medName) return;
          const match = medCatalog.find(c => c.name.toLowerCase() === medName.toLowerCase());
          if (match) {
            initialItems.push({
              catalog_id: match.id,
              item_name: match.name,
              category: 'medicine',
              quantity: 1,
              unit_price: match.unit_price,
              line_total: match.unit_price,
            });
          }
        });
      }

      setItems(initialItems);
    };

    initDraft();
    return () => { cancelled = true; };
  }, [open, existingInvoice, clinic.id, patient?.id, visit?.id, doctorId, settings, catalog]);

  const subtotal = useMemo(
    () => items.reduce((sum, it) => sum + Number(it.line_total || 0), 0),
    [items]
  );

  const maxAllowedDiscount = (isOwnerOrAdmin || isEditingExisting) ? 100 : settings.max_staff_discount_percent;
  const clampedDiscountPct = Math.max(0, Math.min(maxAllowedDiscount, Number(discountPercent) || 0));
  const discountAmount = Math.round(((subtotal * clampedDiscountPct) / 100) * 100) / 100;
  const taxableBase = Math.max(0, subtotal - discountAmount);
  const taxAmount = Math.round(((taxableBase * (settings.tax_percent || 0)) / 100) * 100) / 100;
  const totalAmount = Math.round((taxableBase + taxAmount) * 100) / 100;

  const addCatalogLine = (catItem: BillingCatalogItem) => {
    setItems(prev => {
      const idx = prev.findIndex(p => p.catalog_id === catItem.id);
      if (idx >= 0) {
        const next = [...prev];
        const newQty = next[idx].quantity + 1;
        next[idx] = {
          ...next[idx],
          quantity: newQty,
          line_total: Math.round(newQty * next[idx].unit_price * 100) / 100,
        };
        return next;
      }
      return [
        ...prev,
        {
          catalog_id: catItem.id,
          item_name: catItem.name,
          category: catItem.category,
          quantity: 1,
          unit_price: catItem.unit_price,
          line_total: catItem.unit_price,
        },
      ];
    });
  };

  const addCustomLine = () => {
    const name = customName.trim();
    const price = parseFloat(customPrice);
    if (!name) {
      toast.error('Enter item description');
      return;
    }
    if (isNaN(price) || price < 0) {
      toast.error('Enter a valid price');
      return;
    }
    setItems(prev => [
      ...prev,
      {
        item_name: name,
        category: 'procedure',
        quantity: 1,
        unit_price: price,
        line_total: Math.round(price * 100) / 100,
      },
    ]);
    setCustomName('');
    setCustomPrice('');
    requestAnimationFrame(() => customNameRef.current?.focus());
  };

  const updateItemQty = (index: number, qty: number) => {
    const safeQty = Math.max(1, qty || 1);
    setItems(prev => prev.map((it, i) => i === index ? {
      ...it,
      quantity: safeQty,
      line_total: Math.round(safeQty * it.unit_price * 100) / 100,
    } : it));
  };

  const updateItemPrice = (index: number, price: number) => {
    const safePrice = Math.max(0, price || 0);
    setItems(prev => prev.map((it, i) => i === index ? {
      ...it,
      unit_price: safePrice,
      line_total: Math.round(it.quantity * safePrice * 100) / 100,
    } : it));
  };

  const removeItem = (index: number) => {
    setItems(prev => prev.filter((_, i) => i !== index));
  };

  const startEditingExisting = () => {
    if (!activeReceipt) return;
    const srcItems: InvoiceLineItem[] = (activeReceipt.clinic_invoice_items || []).map((it: any) => ({
      item_name: it.item_name,
      category: it.category || 'other',
      quantity: Number(it.quantity) || 1,
      unit_price: Number(it.unit_price) || 0,
      line_total: Number(it.line_total) || 0,
    }));
    setItems(srcItems);
    const sub = Number(activeReceipt.subtotal) || 0;
    const discAmt = Number(activeReceipt.discount_amount) || 0;
    setDiscountPercent(sub > 0 ? Math.round((discAmt / sub) * 100) : 0);
    setPaymentMode((activeReceipt.payment_mode as PaymentMode) || 'cash');
    setPaymentStatus((activeReceipt.payment_status as PaymentStatus) || 'paid');
    setSplitCash(String(activeReceipt.cash_amount || 0));
    setSplitUpi(String(activeReceipt.upi_amount || 0));
    setNotes(activeReceipt.notes || '');
    setIsEditingExisting(true);
  };

  const handleSubmitRevision = async () => {
    if (!activeReceipt) return;
    if (items.length === 0) {
      toast.error('Add at least one bill item');
      return;
    }
    const cashAmt = paymentMode === 'split' ? (parseFloat(splitCash) || 0) : 0;
    const upiAmt = paymentMode === 'split' ? (parseFloat(splitUpi) || 0) : 0;

    setSaving(true);
    try {
      const payload = {
        clinicId: clinic.id,
        invoiceId: activeReceipt.id,
        items,
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        paymentMode,
        paymentStatus,
        cashAmount: cashAmt,
        upiAmount: upiAmt,
        notes,
      };

      if (isClinicOwner) {
        const updated = await reviseClinicInvoice(payload);
        const hydrated: ClinicInvoice = {
          ...activeReceipt,
          ...updated,
          clinic_invoice_items: items,
        };
        setCreatedInvoice(hydrated);
        setIsEditingExisting(false);
        onInvoiceCreated?.(hydrated);
        toast.success(`Bill ${activeReceipt.invoice_number} revised & saved!`);
      } else {
        await requestInvoiceRevision(
          payload,
          user?.id || userId || '',
          profile?.full_name || user?.email?.split('@')[0] || 'Staff',
          clinic?.owner_id,
          activeReceipt.invoice_number
        );
        setIsEditingExisting(false);
        toast.success('Bill edit sent to Clinic Owner for approval!');
        onOpenChange(false);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to submit bill revision');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndPrint = async (shouldPrint: boolean) => {
    if (items.length === 0) {
      toast.error('Add at least one bill item');
      return;
    }

    const cashAmt = paymentMode === 'split' ? (parseFloat(splitCash) || 0) : 0;
    const upiAmt = paymentMode === 'split' ? (parseFloat(splitUpi) || 0) : 0;
    if (paymentStatus === 'paid' && paymentMode === 'split' && Math.abs((cashAmt + upiAmt) - totalAmount) > 0.5) {
      toast.error(`Split Cash + UPI must equal ₹${totalAmount.toFixed(2)}`);
      return;
    }

    setSaving(true);
    try {
      const inv = await createClinicInvoice({
        clinicId: clinic.id,
        visitId: visit?.id,
        patientId: patient?.id,
        doctorId: doctorId || visit?.assigned_doctor_id || null,
        items,
        discountAmount,
        taxPercent: settings.tax_percent,
        paymentStatus,
        paymentMode,
        cashAmount: cashAmt,
        upiAmount: upiAmt,
        notes,
        createdBy: userId,
        prefix: settings.invoice_prefix,
      });

      const hydratedInvoice: ClinicInvoice = {
        ...inv,
        patients: patient || null,
        visits: visit || null,
        clinic_invoice_items: items,
      };

      setCreatedInvoice(hydratedInvoice);
      onInvoiceCreated?.(hydratedInvoice);
      toast.success(`Invoice ${inv.invoice_number} saved!`);

      if (shouldPrint) {
        setTimeout(() => {
          printPrescription('#billing-receipt-print .print-container');
        }, 120);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate invoice');
    } finally {
      setSaving(false);
    }
  };

  const patientDisplayName = activeReceipt?.patients
    ? `${activeReceipt.patients.title ? activeReceipt.patients.title + ' ' : ''}${activeReceipt.patients.name}`
    : patient
      ? `${patient.title ? patient.title + ' ' : ''}${patient.name}`
      : 'Walk-in Patient';

  const receiptItems: InvoiceLineItem[] = activeReceipt?.clinic_invoice_items || items;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-3xl max-h-[85dvh] overflow-y-auto p-0 rounded-3xl">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border bg-muted/20">
          <div className="flex items-center justify-between pr-8 gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 shrink-0">
                <Receipt className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-lg font-black truncate flex items-center gap-2">
                  {activeReceipt ? `Invoice ${activeReceipt.invoice_number}` : 'Generate Patient Bill'}
                </DialogTitle>
                <DialogDescription className="text-xs font-medium truncate">
                  {patientDisplayName}
                  {visit?.token_number ? ` · Token #${visit.token_number}` : ''}
                </DialogDescription>
              </div>
            </div>
            {isFollowup && !activeReceipt && (
              <Badge className="bg-blue-500/15 text-blue-600 border border-blue-500/20 text-[10px] font-black uppercase shrink-0">
                Follow-Up Rate Applied
              </Badge>
            )}
          </div>
        </DialogHeader>

        {activeReceipt && !isEditingExisting ? (
          /* ── RECEIPT PREVIEW & PRINT VIEW ── */
          <div className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 px-4 py-3 rounded-2xl">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {activeReceipt.payment_status === 'paid'
                    ? `Paid via ${activeReceipt.payment_mode.toUpperCase()} — ₹${Number(activeReceipt.total_amount).toFixed(2)}`
                    : `Pending Payment — ₹${Number(activeReceipt.total_amount).toFixed(2)}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={startEditingExisting}
                  className="gap-1.5 rounded-xl font-bold h-9 px-3"
                  title="Edit Bill"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </Button>
                <Button
                  onClick={() => printPrescription('#billing-receipt-print .print-container')}
                  className="gap-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold h-9 px-4"
                  size="sm"
                >
                  <Printer className="w-4 h-4" /> Print Receipt ({settings.receipt_format === 'thermal' ? '80mm' : 'A4'})
                </Button>
              </div>
            </div>

            {/* Printable Receipt Container */}
            <div id="billing-receipt-print" className="w-full bg-muted/40 p-2 sm:p-4 rounded-2xl border border-border overflow-x-auto">
              <div
                className={cn(
                  "print-container billing-receipt-sheet mx-auto bg-white text-slate-900 shadow-md border border-slate-200 font-jakarta-sans print:border-none print:shadow-none flex flex-col",
                  settings.receipt_format === 'thermal'
                    ? "billing-receipt-thermal w-[80mm] text-[11px] p-4 gap-3"
                    : "w-full max-w-[720px] p-3.5 sm:p-6 text-xs sm:text-sm gap-4 sm:gap-5"
                )}
                data-metadata-ready="true"
              >
                {/* Invoice Header */}
                {settings.receipt_format === 'thermal' ? (
                  <div className="w-full text-center border-b border-slate-200 pb-3 space-y-1">
                    {showLogoOnBill && clinicLogoUrl && (
                      <img
                        src={clinicLogoUrl}
                        alt={clinic.name}
                        className="h-10 w-auto max-w-[120px] object-contain mx-auto mb-1"
                      />
                    )}
                    <h2 className="font-black tracking-tight text-slate-900 text-base">{clinic.name}</h2>
                    {clinic.address && <p className="text-[11px] text-slate-500">{clinic.address}</p>}
                    {clinic.phone && <p className="text-[11px] text-slate-500 font-semibold">Ph: {clinic.phone}</p>}
                    {settings.gstin && <p className="text-[10px] font-bold text-slate-600">GSTIN: {settings.gstin}</p>}
                  </div>
                ) : (
                  <div className="w-full flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b-2 border-slate-800 pb-4">
                    <div className="flex items-start gap-3 min-w-0">
                      {showLogoOnBill && clinicLogoUrl && (
                        <img
                          src={clinicLogoUrl}
                          alt={clinic.name}
                          className="w-12 h-12 sm:w-14 sm:h-14 object-contain rounded-lg shrink-0 bg-white"
                        />
                      )}
                      <div className="space-y-1 min-w-0">
                        <h2 className="font-black tracking-tight text-slate-900 text-lg sm:text-2xl">{clinic.name}</h2>
                        {clinic.address && <p className="text-[11px] sm:text-xs text-slate-600 max-w-md">{clinic.address}</p>}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] sm:text-xs text-slate-600 font-semibold">
                          {clinic.phone && <span>Ph: {clinic.phone}</span>}
                          {settings.gstin && <span>GSTIN: {settings.gstin}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="text-left sm:text-right shrink-0">
                      <span className="inline-block px-2.5 py-1 rounded-md bg-slate-900 text-white text-[10px] sm:text-[11px] font-black uppercase tracking-widest">
                        OPD Bill / Receipt
                      </span>
                      <p className="text-xs font-bold text-slate-500 mt-1">#{activeReceipt.invoice_number}</p>
                    </div>
                  </div>
                )}

                {/* Patient & Invoice Metadata */}
                <div className={cn(
                  "w-full flex flex-wrap justify-between gap-3 text-xs",
                  settings.receipt_format === 'thermal'
                    ? "border-b border-dashed border-slate-300 pb-3"
                    : "rounded-xl bg-slate-50 border border-slate-200/80 p-3.5"
                )}>
                  <div className="space-y-0.5">
                    <p><span className="text-slate-500">Bill No:</span> <strong className="font-black text-slate-900">{activeReceipt.invoice_number}</strong></p>
                    <p><span className="text-slate-500">Patient:</span> <strong className="text-slate-900">{patientDisplayName}</strong></p>
                    {activeReceipt.patients?.registration_id && (
                      <p><span className="text-slate-500">Reg ID:</span> <span className="font-semibold">{activeReceipt.patients.registration_id}</span></p>
                    )}
                  </div>
                  <div className="text-right space-y-0.5">
                    <p className="font-semibold text-slate-800">{new Date(activeReceipt.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                    <p className="text-slate-600">{new Date(activeReceipt.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>
                    <p className={cn(
                      "font-black uppercase text-[11px]",
                      activeReceipt.payment_status === 'paid' ? "text-emerald-700" : "text-amber-700"
                    )}>
                      {activeReceipt.payment_status} ({activeReceipt.payment_mode})
                    </p>
                  </div>
                </div>

                {/* Line Items Table */}
                <div className="w-full">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className={cn(
                        "text-[11px] uppercase tracking-wider text-slate-600",
                        settings.receipt_format === 'thermal'
                          ? "border-b border-slate-300"
                          : "bg-slate-100 border-y border-slate-300"
                      )}>
                        {settings.receipt_format !== 'thermal' && <th className="py-2.5 pl-3 w-10">#</th>}
                        <th className="py-2.5 px-2">Item / Procedure</th>
                        <th className="py-2.5 px-2 text-center">Qty</th>
                        <th className="py-2.5 px-2 text-right">Rate</th>
                        <th className="py-2.5 pr-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receiptItems.map((it, idx) => (
                        <tr key={idx}>
                          {settings.receipt_format !== 'thermal' && (
                            <td className="py-2.5 pl-3 text-slate-400 tabular-nums">{idx + 1}</td>
                          )}
                          <td className="py-2.5 px-2 font-semibold text-slate-800">{it.item_name}</td>
                          <td className="py-2.5 px-2 text-center tabular-nums text-slate-700">{it.quantity}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums text-slate-700">₹{Number(it.unit_price).toFixed(0)}</td>
                          <td className="py-2.5 pr-3 text-right font-bold tabular-nums text-slate-900">₹{Number(it.line_total).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totals (Right below procedures — no large empty gap) */}
                <div className={cn(
                  "w-full border-t-2 border-slate-300 pt-3 mt-2 space-y-1.5 text-xs",
                  settings.receipt_format !== 'thermal' && "ml-auto max-w-xs"
                )}>
                  <div className="w-full flex justify-between gap-4">
                    <span className="text-slate-500">Subtotal</span>
                    <span className="font-bold tabular-nums">₹{Number(activeReceipt.subtotal).toFixed(2)}</span>
                  </div>
                  {Number(activeReceipt.discount_amount) > 0 && (
                    <div className="w-full flex justify-between gap-4 text-emerald-700">
                      <span>Discount</span>
                      <span className="font-bold tabular-nums">-₹{Number(activeReceipt.discount_amount).toFixed(2)}</span>
                    </div>
                  )}
                  {Number(activeReceipt.tax_amount) > 0 && (
                    <div className="w-full flex justify-between gap-4">
                      <span className="text-slate-500">Tax / GST ({settings.tax_percent}%)</span>
                      <span className="font-bold tabular-nums">₹{Number(activeReceipt.tax_amount).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="w-full flex justify-between gap-4 text-base font-black border-t border-slate-300 pt-2 mt-1 text-slate-900">
                    <span>Grand Total</span>
                    <span className="tabular-nums">₹{Number(activeReceipt.total_amount).toFixed(2)}</span>
                  </div>
                </div>

                {/* Signatory + Footer (Anchored cleanly at bottom of A4 sheet) */}
                <div className="w-full mt-auto pt-8 space-y-4">
                  {settings.receipt_format !== 'thermal' && (
                    <div className="w-full flex justify-between items-end pt-6 border-t border-slate-200 text-[11px] text-slate-500">
                      <span>Computer-generated receipt · {clinic.name}</span>
                      <div className="text-center">
                        <div className="w-40 border-b border-slate-400 mb-1" />
                        <span className="font-semibold text-slate-700">Authorized Signatory</span>
                      </div>
                    </div>
                  )}

                  {settings.footer_note && (
                    <p className="w-full text-center text-[10px] text-slate-500 border-t border-dashed border-slate-300 pt-3">
                      {settings.footer_note}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ── BILL DRAFTING & CHECKOUT FORM ── */
          <div className="p-6 space-y-5">
            {/* Quick Add from Owner Catalog */}
            {catalog.length > 0 && (
              <div className="space-y-2">
                <Label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-primary" /> Quick Add from Clinic Fee Catalog
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {catalog.filter(c => c.category !== 'consultation').map(cat => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => addCatalogLine(cat)}
                      className="text-xs font-bold px-2.5 py-1.5 rounded-xl border border-border bg-card hover:bg-muted/80 text-foreground transition-colors flex items-center gap-1.5"
                    >
                      <Plus className="w-3 h-3 text-primary" />
                      <span>{cat.name}</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-black">₹{cat.unit_price}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Line Items Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">Bill Line Items</Label>
                <span className="text-[10px] font-semibold text-muted-foreground">Tip: Use Tab or Enter to move fields</span>
              </div>
              <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border/60">
                {items.map((it, idx) => (
                  <div key={idx} className="p-3 flex flex-col sm:flex-row sm:items-center gap-2.5 bg-card">
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm text-foreground truncate">{it.item_name}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-28 relative">
                        <Input
                          ref={(el) => { itemPriceRefs.current[idx] = el; }}
                          type="number"
                          min="0"
                          value={it.unit_price}
                          onChange={(e) => updateItemPrice(idx, Number(e.target.value))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const nextRate = itemPriceRefs.current[idx + 1];
                              if (nextRate) nextRate.focus();
                              else customNameRef.current?.focus();
                            }
                          }}
                          className="h-8 text-xs font-bold pl-5 rounded-lg"
                          title="Rate (₹)"
                        />
                        <IndianRupee className="w-3 h-3 text-muted-foreground absolute left-2 top-2.5" />
                      </div>
                      <span className="w-20 text-right font-black text-sm tabular-nums">
                        ₹{it.line_total.toFixed(0)}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        tabIndex={-1}
                        onClick={() => removeItem(idx)}
                        className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Add Service / Charge (Name + Rate + Add — Tab/Enter friendly) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-muted/40 p-3 rounded-2xl border border-border/60">
              <div className="sm:col-span-7 space-y-1">
                <Label className="text-[10px] font-bold">Service / Charge / Medicine</Label>
                <Input
                  ref={customNameRef}
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (customName.trim()) {
                        customPriceRef.current?.focus();
                      } else {
                        discountRef.current?.focus();
                      }
                    }
                  }}
                  placeholder="Dressing, ECG, Injection, Medicines..."
                  className="h-9 text-xs rounded-xl bg-background"
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <Label className="text-[10px] font-bold">Rate (₹)</Label>
                <Input
                  ref={customPriceRef}
                  type="number"
                  min="0"
                  value={customPrice}
                  onChange={(e) => setCustomPrice(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (customName.trim() && customPrice.trim() !== '') {
                        addCustomLine();
                      } else {
                        discountRef.current?.focus();
                      }
                    }
                  }}
                  placeholder="250"
                  className="h-9 text-xs font-bold rounded-xl bg-background"
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="button" variant="outline" onClick={addCustomLine} className="w-full h-9 rounded-xl text-xs font-bold gap-1">
                  <Plus className="w-3.5 h-3.5" /> Add
                </Button>
              </div>
            </div>

            {/* Discount, Payment Mode & Totals */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">
                      Discount % (Max {maxAllowedDiscount}%)
                    </Label>
                    <Input
                      ref={discountRef}
                      type="number"
                      min="0"
                      max={maxAllowedDiscount}
                      value={discountPercent}
                      onChange={(e) => setDiscountPercent(Number(e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          statusRef.current?.focus();
                        }
                      }}
                      className="h-9 rounded-xl font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Status</Label>
                    <select
                      ref={statusRef}
                      value={paymentStatus}
                      onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          notesRef.current?.focus();
                        }
                      }}
                      className="w-full h-9 rounded-xl border border-input bg-background px-2.5 text-xs font-bold"
                    >
                      <option value="paid">Paid</option>
                      <option value="pending">Pending / Due</option>
                    </select>
                  </div>
                </div>

                {paymentStatus === 'paid' && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-bold">Payment Mode</Label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['cash', 'upi', 'card', 'split'] as PaymentMode[]).map(mode => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setPaymentMode(mode)}
                          className={cn(
                            "py-2 rounded-xl text-xs font-black uppercase border transition-all",
                            paymentMode === mode
                              ? "bg-primary text-primary-foreground border-primary shadow-xs"
                              : "bg-card text-foreground border-border hover:bg-muted/80"
                          )}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                    {paymentMode === 'split' && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div>
                          <Label className="text-[10px]">Cash (₹)</Label>
                          <Input type="number" min="0" value={splitCash} onChange={e => setSplitCash(e.target.value)} className="h-8 text-xs font-bold" />
                        </div>
                        <div>
                          <Label className="text-[10px]">UPI (₹)</Label>
                          <Input type="number" min="0" value={splitUpi} onChange={e => setSplitUpi(e.target.value)} className="h-8 text-xs font-bold" />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Notes (Optional)</Label>
                  <Input
                    ref={notesRef}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        submitBtnRef.current?.focus();
                      }
                    }}
                    placeholder="Remarks..."
                    className="h-9 text-xs rounded-xl"
                  />
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-muted/40 border border-border flex flex-col justify-between space-y-3">
                <div className="space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="font-bold tabular-nums">₹{subtotal.toFixed(2)}</span>
                  </div>
                  {discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Discount ({clampedDiscountPct}%)</span>
                      <span className="font-bold tabular-nums">-₹{discountAmount.toFixed(2)}</span>
                    </div>
                  )}
                  {settings.tax_percent > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Tax / GST ({settings.tax_percent}%)</span>
                      <span className="font-bold tabular-nums">₹{taxAmount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-lg font-black border-t border-border pt-2">
                    <span>Net Payable</span>
                    <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">₹{totalAmount.toFixed(2)}</span>
                  </div>
                </div>

                {isEditingExisting ? (
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => setIsEditingExisting(false)}
                      className="rounded-xl font-bold text-xs h-10"
                    >
                      Cancel Edit
                    </Button>
                    <Button
                      ref={submitBtnRef}
                      type="button"
                      disabled={saving || items.length === 0}
                      onClick={handleSubmitRevision}
                      className="rounded-xl font-bold text-xs h-10 gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground"
                    >
                      {saving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isClinicOwner ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      {isClinicOwner ? 'Revise & Save Bill' : 'Send Approval'}
                    </Button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving || items.length === 0}
                      onClick={() => handleSaveAndPrint(false)}
                      className="rounded-xl font-bold text-xs h-10"
                    >
                      Save Only
                    </Button>
                    <Button
                      ref={submitBtnRef}
                      type="button"
                      disabled={saving || items.length === 0}
                      onClick={() => handleSaveAndPrint(true)}
                      className="rounded-xl font-bold text-xs h-10 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                      Save &amp; Print
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
