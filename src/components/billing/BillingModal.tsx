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
  encodeWalkInInvoiceNotes,
  getInvoiceCustomerDisplayName,
  resolveConsultationFeeForVisit,
  reviseClinicInvoice,
  requestInvoiceRevision,
  splitWalkInInvoiceNotes,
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
  const [walkInCustomerName, setWalkInCustomerName] = useState('');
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
  const hasAutoFocusedRef = useRef(false);
  const draftLoadedRef = useRef(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [catalogDropdownOpen, setCatalogDropdownOpen] = useState(false);
  const [highlightedCatalogIdx, setHighlightedCatalogIdx] = useState(0);
  const [selectedCatalogItem, setSelectedCatalogItem] = useState<BillingCatalogItem | null>(null);
  const [catalogExpanded, setCatalogExpanded] = useState(false);
  const [catalogFreqMap, setCatalogFreqMap] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(`prescripto_catalog_freq_${clinic.id}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const recordCatalogUsage = (catalogId?: string) => {
    if (!catalogId || !clinic?.id) return;
    setCatalogFreqMap((prev) => {
      const next = { ...prev, [catalogId]: (prev[catalogId] || 0) + 1 };
      try {
        localStorage.setItem(`prescripto_catalog_freq_${clinic.id}`, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const quickCatalogItems = useMemo(() => {
    const nonConsult = (catalog || []).filter((c) => c.category !== 'consultation');
    return nonConsult
      .slice()
      .sort((a, b) => (catalogFreqMap[b.id] || 0) - (catalogFreqMap[a.id] || 0));
  }, [catalog, catalogFreqMap]);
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
  const draftStorageKey = `prescripto_bill_draft_${clinic.id}_${visit?.id || patient?.id || 'walkin'}`;

  const matchingCatalogItems = useMemo(() => {
    const q = customName.trim().toLowerCase();
    if (!q || !Array.isArray(catalog) || catalog.length === 0) return [];
    const scoreMatch = (name: string) => {
      const lower = name.toLowerCase();
      if (lower.startsWith(q)) return 0;
      if (lower.split(/\s+/).some((w) => w.startsWith(q))) return 1;
      return 2;
    };
    return catalog
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => scoreMatch(a.name) - scoreMatch(b.name) || a.name.localeCompare(b.name))
      .slice(0, 8);
  }, [catalog, customName]);

  // Initialize line items when opening in Create mode (restoring saved draft if present)
  useEffect(() => {
    if (!open) {
      setCreatedInvoice(null);
      setIsEditingExisting(false);
      setCatalogDropdownOpen(false);
      draftLoadedRef.current = false;
      return;
    }
    if (existingInvoice) {
      setCreatedInvoice(null);
      setHasRestoredDraft(false);
      draftLoadedRef.current = false;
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
        const { customerName, cleanNotes } = splitWalkInInvoiceNotes(existingInvoice.notes);
        setWalkInCustomerName(customerName);
        setNotes(cleanNotes);
        setIsEditingExisting(true);
      } else {
        setIsEditingExisting(false);
      }
      return;
    }

    let cancelled = false;
    setCreatedInvoice(null);

    try {
      const rawDraft = localStorage.getItem(draftStorageKey);
      if (rawDraft) {
        const parsed = JSON.parse(rawDraft);
        if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
          setItems(parsed.items);
          setIsFollowup(Boolean(parsed.isFollowup));
          setDiscountPercent(Number(parsed.discountPercent) || 0);
          setPaymentMode((parsed.paymentMode as PaymentMode) || 'cash');
          setPaymentStatus((parsed.paymentStatus as PaymentStatus) || 'paid');
          setSplitCash(String(parsed.splitCash ?? '0'));
          setSplitUpi(String(parsed.splitUpi ?? '0'));
          setWalkInCustomerName(String(parsed.walkInCustomerName || ''));
          setNotes(String(parsed.notes || ''));
          setCustomName(String(parsed.customName || ''));
          setCustomPrice(String(parsed.customPrice || ''));
          setHasRestoredDraft(true);
          draftLoadedRef.current = true;
          return () => { cancelled = true; };
        }
      }
    } catch {}

    setHasRestoredDraft(false);
    setDiscountPercent(0);
    setPaymentMode('cash');
    setPaymentStatus('paid');
    setSplitCash('0');
    setSplitUpi('0');
    setWalkInCustomerName('');
    setNotes('');
    setCustomName('');
    setCustomPrice('');

    const initDraft = async () => {
      // Walk-In Bill: start clean without pre-filling Consultation Fee (staff can add any item or tap Consult Fee)
      const isWalkInBill = !visit?.id && !patient?.id;
      if (isWalkInBill) {
        if (cancelled) return;
        setIsFollowup(false);
        setItems([]);
        draftLoadedRef.current = true;
        return;
      }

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
      draftLoadedRef.current = true;
    };

    initDraft();
    return () => { cancelled = true; };
  }, [open, existingInvoice, clinic.id, patient?.id, visit?.id, doctorId, settings, catalog, draftStorageKey]);

  // Persist billing draft to localStorage so switching patients/tabs/apps never loses progress
  useEffect(() => {
    if (!open || existingInvoice || createdInvoice || !draftLoadedRef.current) return;
    try {
      localStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          items,
          isFollowup,
          discountPercent,
          paymentMode,
          paymentStatus,
          splitCash,
          splitUpi,
          walkInCustomerName,
          notes,
          customName,
          customPrice,
          updatedAt: Date.now(),
        })
      );
    } catch {}
  }, [
    open,
    existingInvoice,
    createdInvoice,
    draftStorageKey,
    items,
    isFollowup,
    discountPercent,
    paymentMode,
    paymentStatus,
    splitCash,
    splitUpi,
    walkInCustomerName,
    notes,
    customName,
    customPrice,
  ]);

  // Auto-focus the first editable input field whenever the billing editor opens
  useEffect(() => {
    if (!open) {
      hasAutoFocusedRef.current = false;
      return;
    }
    const isEditorVisible = !activeReceipt || isEditingExisting;
    if (!isEditorVisible || hasAutoFocusedRef.current) return;

    const timer = setTimeout(() => {
      const firstInput = itemPriceRefs.current[0] || customNameRef.current;
      if (firstInput) {
        firstInput.focus();
        firstInput.select();
        hasAutoFocusedRef.current = true;
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [open, activeReceipt, isEditingExisting, items.length]);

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
    recordCatalogUsage(catItem.id);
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

  const selectCatalogItemForRate = (cat: BillingCatalogItem) => {
    setSelectedCatalogItem(cat);
    setCustomName(cat.name);
    setCustomPrice(String(cat.unit_price));
    setCatalogDropdownOpen(false);
    requestAnimationFrame(() => {
      customPriceRef.current?.focus();
      customPriceRef.current?.select();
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
    const matchedCatalog =
      selectedCatalogItem && selectedCatalogItem.name.trim().toLowerCase() === name.toLowerCase()
        ? selectedCatalogItem
        : null;
    const roundedPrice = Math.round(price * 100) / 100;

    setItems(prev => {
      if (matchedCatalog) {
        recordCatalogUsage(matchedCatalog.id);
        const idx = prev.findIndex(
          p => p.catalog_id === matchedCatalog.id && Number(p.unit_price) === roundedPrice
        );
        if (idx >= 0) {
          const next = [...prev];
          const newQty = next[idx].quantity + 1;
          next[idx] = {
            ...next[idx],
            quantity: newQty,
            line_total: Math.round(newQty * roundedPrice * 100) / 100,
          };
          return next;
        }
      }
      return [
        ...prev,
        {
          ...(matchedCatalog ? { catalog_id: matchedCatalog.id } : {}),
          item_name: name,
          category: matchedCatalog ? matchedCatalog.category : 'procedure',
          quantity: 1,
          unit_price: roundedPrice,
          line_total: roundedPrice,
        },
      ];
    });
    setSelectedCatalogItem(null);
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
    const { customerName, cleanNotes } = splitWalkInInvoiceNotes(activeReceipt.notes);
    setWalkInCustomerName(customerName);
    setNotes(cleanNotes);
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
      const encodedNotes =
        !activeReceipt.patients?.id && !patient?.id
          ? encodeWalkInInvoiceNotes(notes, walkInCustomerName)
          : notes;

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
        notes: encodedNotes,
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
    const encodedNotes =
      !visit?.id && !patient?.id
        ? encodeWalkInInvoiceNotes(notes, walkInCustomerName)
        : notes;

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
        notes: encodedNotes,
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
      try {
        localStorage.removeItem(draftStorageKey);
      } catch {}
      setHasRestoredDraft(false);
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

  // Keyboard shortcuts inside Billing Dialog: F11 = Save Only, F12 = Save & Print (or Reprint receipt)
  const billingShortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  billingShortcutRef.current = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'F11' && !activeReceipt && !isEditingExisting) {
      e.preventDefault();
      e.stopPropagation();
      if (!saving && items.length > 0) {
        void handleSaveAndPrint(false);
      } else if (items.length === 0) {
        toast.error('Add at least one bill item');
      }
      return;
    }
    if (e.key === 'F12') {
      e.preventDefault();
      e.stopPropagation();
      if (!activeReceipt && !isEditingExisting) {
        if (!saving && items.length > 0) {
          void handleSaveAndPrint(true);
        } else if (items.length === 0) {
          toast.error('Add at least one bill item');
        }
      } else if (activeReceipt && !isEditingExisting) {
        printPrescription('#billing-receipt-print .print-container');
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => billingShortcutRef.current(e);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [open]);

  const isWalkInEditor = !visit?.id && !patient?.id && !activeReceipt?.patients?.id;

  const patientDisplayName = activeReceipt
    ? getInvoiceCustomerDisplayName(activeReceipt)
    : patient
      ? `${patient.title ? patient.title + ' ' : ''}${patient.name}`
      : walkInCustomerName.trim() || 'Walk-in Patient';

  const receiptItems: InvoiceLineItem[] = activeReceipt?.clinic_invoice_items || items;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(e) => {
          if (!activeReceipt || isEditingExisting) {
            e.preventDefault();
            requestAnimationFrame(() => {
              const firstInput = itemPriceRefs.current[0] || customNameRef.current;
              if (firstInput) {
                firstInput.focus();
                firstInput.select();
                hasAutoFocusedRef.current = true;
              }
            });
          }
        }}
        className="w-[95vw] max-w-3xl max-h-[85dvh] overflow-y-auto p-0 rounded-3xl"
      >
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
            <div className={cn(
              "flex flex-wrap items-center justify-between gap-3 border px-4 py-3 rounded-2xl",
              activeReceipt.payment_status === 'cancelled'
                ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60"
                : "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60"
            )}>
              <div className={cn(
                "flex items-center gap-2 text-xs font-bold",
                activeReceipt.payment_status === 'cancelled'
                  ? "text-rose-700 dark:text-rose-300"
                  : "text-emerald-700 dark:text-emerald-300"
              )}>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {activeReceipt.payment_status === 'cancelled'
                    ? `Cancelled / Deleted Archive — Original ₹${Number(activeReceipt.total_amount).toFixed(2)}`
                    : activeReceipt.payment_status === 'paid'
                      ? `Paid via ${activeReceipt.payment_mode.toUpperCase()} — ₹${Number(activeReceipt.total_amount).toFixed(2)}`
                      : `Pending Payment — ₹${Number(activeReceipt.total_amount).toFixed(2)}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {activeReceipt.payment_status !== 'cancelled' && (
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
                )}
                <Button
                  onClick={() => printPrescription('#billing-receipt-print .print-container')}
                  className="gap-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold h-9 px-4"
                  size="sm"
                >
                  <Printer className="w-4 h-4" /> Print Receipt ({settings.receipt_format === 'thermal' ? '80mm' : 'A4'})
                  <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-mono">F12</kbd>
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
            {isWalkInEditor && (
              <div className="space-y-1.5">
                <Label htmlFor="walkin-customer-name" className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                  Patient / Customer Name <span className="font-normal normal-case">(Optional)</span>
                </Label>
                <Input
                  id="walkin-customer-name"
                  value={walkInCustomerName}
                  onChange={(e) => setWalkInCustomerName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      customNameRef.current?.focus();
                    }
                  }}
                  maxLength={80}
                  placeholder="Enter patient or customer name (leave blank for Walk-in Patient)"
                  className="h-10 rounded-xl text-sm"
                />
              </div>
            )}

            {/* Quick Add from Owner Catalog (Top 5 Frequently Used + Expand) */}
            {quickCatalogItems.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-primary" /> Quick Add from Clinic Fee Catalog
                  </Label>
                  {quickCatalogItems.length > 5 && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setCatalogExpanded((v) => !v)}
                      className="text-[10px] font-bold text-primary hover:underline"
                    >
                      {catalogExpanded ? 'Show top 5' : `Show all (${quickCatalogItems.length})`}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(catalogExpanded ? quickCatalogItems : quickCatalogItems.slice(0, 5)).map(cat => (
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">Bill Line Items</Label>
                  {!existingInvoice && hasRestoredDraft && (
                    <Badge variant="outline" className="text-[10px] font-bold border-amber-400/60 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                      Draft Restored
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!existingInvoice && hasRestoredDraft && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={async () => {
                        try {
                          localStorage.removeItem(draftStorageKey);
                        } catch {}
                        setHasRestoredDraft(false);
                        setDiscountPercent(0);
                        setPaymentMode('cash');
                        setPaymentStatus('paid');
                        setSplitCash('0');
                        setSplitUpi('0');
                        setWalkInCustomerName('');
                        setNotes('');
                        setCustomName('');
                        setCustomPrice('');
                        if (!visit?.id && !patient?.id) {
                          setIsFollowup(false);
                          setItems([]);
                        } else {
                          const effectiveDocId = doctorId || visit?.assigned_doctor_id || null;
                          const { amount, isFollowup: followup } = await resolveConsultationFeeForVisit({
                            clinicId: clinic.id,
                            patientId: patient?.id,
                            visitId: visit?.id,
                            doctorId: effectiveDocId,
                            settings,
                            catalog,
                          });
                          setIsFollowup(followup);
                          setItems([{
                            item_name: followup ? 'Follow-Up Consultation' : 'Consultation Fee',
                            category: 'consultation',
                            quantity: 1,
                            unit_price: amount,
                            line_total: amount,
                          }]);
                        }
                        toast.info('Draft cleared');
                      }}
                      className="text-[10px] font-bold text-rose-600 hover:underline"
                    >
                      Discard Draft
                    </button>
                  )}
                  <span className="text-[10px] font-semibold text-muted-foreground">Tip: Use Tab or Enter to move fields</span>
                </div>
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

            {/* Add Service / Charge (Name + Rate + Add — Tab/Enter + Catalog Autocomplete) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-muted/40 p-3 rounded-2xl border border-border/60">
              <div className="sm:col-span-7 space-y-1 relative">
                <Label className="text-[10px] font-bold">Service / Charge / Medicine</Label>
                <Input
                  ref={customNameRef}
                  value={customName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedCatalogItem(null);
                    setCustomName(val);
                    setCatalogDropdownOpen(Boolean(val.trim()));
                    setHighlightedCatalogIdx(0);
                  }}
                  onFocus={() => {
                    if (customName.trim()) setCatalogDropdownOpen(true);
                  }}
                  onBlur={() => {
                    setTimeout(() => setCatalogDropdownOpen(false), 120);
                  }}
                  onKeyDown={(e) => {
                    if (catalogDropdownOpen && matchingCatalogItems.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHighlightedCatalogIdx((prev) => (prev + 1) % matchingCatalogItems.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHighlightedCatalogIdx((prev) => (prev - 1 + matchingCatalogItems.length) % matchingCatalogItems.length);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setCatalogDropdownOpen(false);
                        return;
                      }
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const chosen = matchingCatalogItems[highlightedCatalogIdx] || matchingCatalogItems[0];
                        if (chosen) {
                          selectCatalogItemForRate(chosen);
                        }
                        return;
                      }
                    }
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
                {catalogDropdownOpen && matchingCatalogItems.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-50 rounded-xl border border-border bg-popover shadow-lg overflow-hidden max-h-52 overflow-y-auto">
                    {matchingCatalogItems.map((cat, idx) => (
                      <button
                        key={cat.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectCatalogItemForRate(cat);
                        }}
                        className={cn(
                          'w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors',
                          idx === highlightedCatalogIdx
                            ? 'bg-primary/10 text-primary font-bold'
                            : 'hover:bg-muted/80 text-foreground'
                        )}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Plus className="w-3 h-3 text-primary shrink-0" />
                          <span className="truncate">{cat.name}</span>
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-semibold shrink-0">
                            {cat.category}
                          </span>
                        </div>
                        <span className="font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                          ₹{cat.unit_price}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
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
                            "py-2 rounded-full text-xs font-black uppercase border transition-all backdrop-blur-md",
                            paymentMode === mode
                              ? "bg-primary/[0.15] text-primary border-primary/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
                              : "bg-white/75 dark:bg-slate-900/60 text-foreground border-slate-900/[0.08] dark:border-white/10 hover:bg-white"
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
                      className="rounded-full font-bold text-xs h-10"
                    >
                      Cancel Edit
                    </Button>
                    <Button
                      ref={submitBtnRef}
                      type="button"
                      disabled={saving || items.length === 0}
                      onClick={handleSubmitRevision}
                      className="rounded-full font-bold text-xs h-10 gap-1.5"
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
                      className="rounded-full font-bold text-xs h-10 gap-1.5"
                    >
                      <span>Save Only</span>
                      <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[10px] font-mono border border-border">F11</kbd>
                    </Button>
                    <Button
                      ref={submitBtnRef}
                      type="button"
                      variant="success"
                      disabled={saving || items.length === 0}
                      onClick={() => handleSaveAndPrint(true)}
                      className="rounded-full font-bold text-xs h-10 gap-1.5"
                    >
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                      <span>Save &amp; Print</span>
                      <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono">F12</kbd>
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
