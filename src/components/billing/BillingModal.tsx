import { useState, useEffect, useMemo } from 'react';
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
  Printer, Plus, Trash2, Loader2, CheckCircle2, Receipt, IndianRupee, Sparkles
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { printPrescription } from '@/lib/printPrescription';
import {
  createClinicInvoice,
  resolveConsultationFeeForVisit,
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
  const [customCategory, setCustomCategory] = useState<BillingCategory>('medicine');
  const [saving, setSaving] = useState(false);
  const [createdInvoice, setCreatedInvoice] = useState<ClinicInvoice | null>(null);

  const activeReceipt = existingInvoice || createdInvoice;

  // Initialize line items when opening in Create mode
  useEffect(() => {
    if (!open) {
      setCreatedInvoice(null);
      return;
    }
    if (existingInvoice) {
      setCreatedInvoice(null);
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

  const maxAllowedDiscount = isOwnerOrAdmin ? 100 : settings.max_staff_discount_percent;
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
        category: customCategory,
        quantity: 1,
        unit_price: price,
        line_total: price,
      },
    ]);
    setCustomName('');
    setCustomPrice('');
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
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto p-0 rounded-3xl">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border bg-muted/20">
          <div className="flex items-center justify-between pr-8 gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 shrink-0">
                <Receipt className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-lg font-black truncate flex items-center gap-2">
                  {activeReceipt ? `Invoice ${activeReceipt.invoice_number}` : 'Generate Patient Bill'}
                  <Badge variant="secondary" className="text-[10px] font-black uppercase bg-amber-500/15 text-amber-600 border-none">
                    Beta
                  </Badge>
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

        {activeReceipt ? (
          /* ── RECEIPT PREVIEW & PRINT VIEW ── */
          <div className="p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 px-4 py-3 rounded-2xl">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {activeReceipt.payment_status === 'paid'
                    ? `Paid via ${activeReceipt.payment_mode.toUpperCase()} — ₹${Number(activeReceipt.total_amount).toFixed(2)}`
                    : `Pending Payment — ₹${Number(activeReceipt.total_amount).toFixed(2)}`}
                </span>
              </div>
              <Button
                onClick={() => printPrescription('#billing-receipt-print .print-container')}
                className="gap-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold h-9 px-4"
                size="sm"
              >
                <Printer className="w-4 h-4" /> Print Receipt ({settings.receipt_format === 'thermal' ? '80mm' : 'A4'})
              </Button>
            </div>

            {/* Printable Receipt Container */}
            <div id="billing-receipt-print" className="flex justify-center bg-muted/40 p-4 rounded-2xl border border-border overflow-x-auto">
              <div
                className={cn(
                  "print-container bg-white text-slate-900 shadow-md border border-slate-200 p-6 space-y-4 font-jakarta-sans",
                  settings.receipt_format === 'thermal' ? "w-[80mm] text-[11px] p-4" : "w-full max-w-[680px] text-sm"
                )}
                data-metadata-ready="true"
              >
                <div className="text-center border-b border-slate-200 pb-3 space-y-1">
                  <h2 className={cn("font-black tracking-tight text-slate-900", settings.receipt_format === 'thermal' ? "text-base" : "text-xl")}>
                    {clinic.name}
                  </h2>
                  {clinic.address && <p className="text-xs text-slate-500">{clinic.address}</p>}
                  {clinic.phone && <p className="text-xs text-slate-500 font-semibold">Ph: {clinic.phone}</p>}
                  {settings.gstin && <p className="text-[11px] font-bold text-slate-600">GSTIN: {settings.gstin}</p>}
                </div>

                <div className="flex flex-wrap justify-between gap-2 text-xs border-b border-dashed border-slate-300 pb-3">
                  <div>
                    <p><span className="text-slate-500">Bill No:</span> <strong className="font-black">{activeReceipt.invoice_number}</strong></p>
                    <p><span className="text-slate-500">Patient:</span> <strong>{patientDisplayName}</strong></p>
                    {activeReceipt.patients?.registration_id && (
                      <p><span className="text-slate-500">Reg ID:</span> {activeReceipt.patients.registration_id}</p>
                    )}
                  </div>
                  <div className="text-right">
                    <p>{new Date(activeReceipt.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                    <p>{new Date(activeReceipt.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>
                    <p className="font-bold uppercase text-emerald-700">
                      {activeReceipt.payment_status} ({activeReceipt.payment_mode})
                    </p>
                  </div>
                </div>

                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-300 text-[11px] uppercase text-slate-500">
                      <th className="py-1.5">Item</th>
                      <th className="py-1.5 text-center">Qty</th>
                      <th className="py-1.5 text-right">Rate</th>
                      <th className="py-1.5 text-right">Amt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receiptItems.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 font-semibold">{it.item_name}</td>
                        <td className="py-1.5 text-center tabular-nums">{it.quantity}</td>
                        <td className="py-1.5 text-right tabular-nums">₹{Number(it.unit_price).toFixed(0)}</td>
                        <td className="py-1.5 text-right font-bold tabular-nums">₹{Number(it.line_total).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border-t border-slate-300 pt-3 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Subtotal</span>
                    <span className="font-bold tabular-nums">₹{Number(activeReceipt.subtotal).toFixed(2)}</span>
                  </div>
                  {Number(activeReceipt.discount_amount) > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount</span>
                      <span className="font-bold tabular-nums">-₹{Number(activeReceipt.discount_amount).toFixed(2)}</span>
                    </div>
                  )}
                  {Number(activeReceipt.tax_amount) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Tax / GST ({settings.tax_percent}%)</span>
                      <span className="font-bold tabular-nums">₹{Number(activeReceipt.tax_amount).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-black border-t border-slate-300 pt-2 mt-1">
                    <span>Grand Total</span>
                    <span className="tabular-nums">₹{Number(activeReceipt.total_amount).toFixed(2)}</span>
                  </div>
                </div>

                {settings.footer_note && (
                  <p className="text-center text-[10px] text-slate-500 border-t border-dashed border-slate-300 pt-3">
                    {settings.footer_note}
                  </p>
                )}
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
              <Label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">Bill Line Items</Label>
              <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border/60">
                {items.map((it, idx) => (
                  <div key={idx} className="p-3 flex flex-col sm:flex-row sm:items-center gap-2.5 bg-card">
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm text-foreground truncate">{it.item_name}</p>
                      <p className="text-[10px] uppercase font-bold text-muted-foreground">{it.category}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-16">
                        <Input
                          type="number"
                          min="1"
                          value={it.quantity}
                          onChange={(e) => updateItemQty(idx, Number(e.target.value))}
                          className="h-8 text-xs font-bold text-center rounded-lg"
                          title="Quantity"
                        />
                      </div>
                      <span className="text-xs text-muted-foreground">×</span>
                      <div className="w-24 relative">
                        <Input
                          type="number"
                          min="0"
                          value={it.unit_price}
                          onChange={(e) => updateItemPrice(idx, Number(e.target.value))}
                          className="h-8 text-xs font-bold pl-5 rounded-lg"
                          title="Unit Price"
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

            {/* Add Custom Charge / Medicine Total */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-muted/40 p-3 rounded-2xl border border-border/60">
              <div className="sm:col-span-3 space-y-1">
                <Label className="text-[10px] font-bold">Category</Label>
                <select
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value as BillingCategory)}
                  className="w-full h-9 rounded-xl border border-input bg-background px-2.5 text-xs font-bold"
                >
                  <option value="medicine">Medicine</option>
                  <option value="procedure">Procedure</option>
                  <option value="lab">Lab</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="sm:col-span-5 space-y-1">
                <Label className="text-[10px] font-bold">Custom Item (e.g. Medicines Total)</Label>
                <Input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Medicines / Injection / Dressing..."
                  className="h-9 text-xs rounded-xl bg-background"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-[10px] font-bold">Amount (₹)</Label>
                <Input
                  type="number"
                  min="0"
                  value={customPrice}
                  onChange={(e) => setCustomPrice(e.target.value)}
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
                      type="number"
                      min="0"
                      max={maxAllowedDiscount}
                      value={discountPercent}
                      onChange={(e) => setDiscountPercent(Number(e.target.value))}
                      className="h-9 rounded-xl font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Status</Label>
                    <select
                      value={paymentStatus}
                      onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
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
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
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
                    type="button"
                    disabled={saving || items.length === 0}
                    onClick={() => handleSaveAndPrint(true)}
                    className="rounded-xl font-bold text-xs h-10 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                    Save &amp; Print
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
