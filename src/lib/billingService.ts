import { supabase } from '@/integrations/supabase/client';
import { sendWebPushToUsers } from '@/lib/webPush';
import type {
  BillingCatalogItem,
  ClinicBillingSettings,
  ClinicInvoice,
  InvoiceLineItem,
  PaymentMode,
  PaymentStatus,
} from '@/types/billing';

export function getDefaultBillingSettings(clinicId: string): ClinicBillingSettings {
  return {
    clinic_id: clinicId,
    is_enabled: false,
    default_consultation_fee: 200,
    followup_free_days: 0,
    followup_fee: 100,
    tax_percent: 0,
    max_staff_discount_percent: 10,
    receipt_format: 'a4',
    invoice_prefix: 'INV',
    gstin: '',
    footer_note: 'Thank you for visiting. Wishing you a speedy recovery!',
  };
}

const WALKIN_NAME_PREFIX = '[Walk-In:';
const CANCEL_BILL_PREFIX = '[Bill Cancelled:';

export function splitWalkInInvoiceNotes(rawNotes?: string | null): {
  customerName: string;
  cleanNotes: string;
} {
  let text = (rawNotes || '').trim();
  const cancelIdx = text.indexOf(CANCEL_BILL_PREFIX);
  if (cancelIdx !== -1) {
    text = text.slice(0, cancelIdx).trim();
  }
  if (!text.startsWith(WALKIN_NAME_PREFIX)) {
    return { customerName: '', cleanNotes: text };
  }
  const closeIdx = text.indexOf(']');
  if (closeIdx === -1) {
    return { customerName: '', cleanNotes: text };
  }
  const customerName = text.slice(WALKIN_NAME_PREFIX.length, closeIdx).trim();
  const rest = text
    .slice(closeIdx + 1)
    .replace(/^\s*[-—·|]+\s*/, '')
    .trim();
  return { customerName, cleanNotes: rest };
}

export function extractCancelledBillReason(rawNotes?: string | null): string | null {
  const text = (rawNotes || '').trim();
  const idx = text.indexOf(CANCEL_BILL_PREFIX);
  if (idx === -1) return null;
  const after = text.slice(idx + CANCEL_BILL_PREFIX.length);
  const closeIdx = after.indexOf(']');
  const val = (closeIdx !== -1 ? after.slice(0, closeIdx) : after).trim();
  return val || null;
}

export function encodeCancelledBillNotes(
  existingNotes?: string | null,
  reason?: string | null,
  actorName?: string | null
): string {
  const base = (existingNotes || '').split(CANCEL_BILL_PREFIX)[0].trim();
  const cleanReason = (reason || '').replace(/[[\]]/g, '').trim();
  const who = (actorName || 'Clinic').replace(/[[\]]/g, '').trim();
  const tag = cleanReason
    ? `${CANCEL_BILL_PREFIX} ${who} · ${cleanReason}]`
    : `${CANCEL_BILL_PREFIX} Cancelled by ${who}]`;
  return base ? `${base} ${tag}` : tag;
}

export function encodeWalkInInvoiceNotes(notes?: string | null, customerName?: string | null): string | undefined {
  const cleanName = (customerName || '').replace(/[[\]]/g, '').trim();
  const cleanNote = splitWalkInInvoiceNotes(notes).cleanNotes;
  if (!cleanName) return cleanNote || undefined;
  return cleanNote ? `${WALKIN_NAME_PREFIX} ${cleanName}] — ${cleanNote}` : `${WALKIN_NAME_PREFIX} ${cleanName}]`;
}

export function getInvoiceCustomerDisplayName(inv?: {
  patients?: { title?: string | null; name?: string | null } | null;
  notes?: string | null;
} | null): string {
  if (inv?.patients?.name) {
    return `${inv.patients.title ? `${inv.patients.title} ` : ''}${inv.patients.name}`.trim();
  }
  const { customerName } = splitWalkInInvoiceNotes(inv?.notes);
  return customerName || 'Walk-in Patient';
}

export function isBillingSchemaMissing(error: any): boolean {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  return (
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

export async function fetchClinicBillingSettings(clinicId?: string): Promise<{
  settings: ClinicBillingSettings | null;
  schemaMissing: boolean;
}> {
  if (!clinicId) return { settings: null, schemaMissing: false };
  const { data, error } = await (supabase as any)
    .from('clinic_billing_settings')
    .select('*')
    .eq('clinic_id', clinicId)
    .maybeSingle();

  if (error) {
    if (isBillingSchemaMissing(error)) {
      return { settings: getDefaultBillingSettings(clinicId), schemaMissing: true };
    }
    throw error;
  }

  return {
    settings: data ? {
      ...getDefaultBillingSettings(clinicId),
      ...data,
      default_consultation_fee: Number(data.default_consultation_fee ?? 200),
      followup_free_days: Number(data.followup_free_days ?? 0),
      followup_fee: Number(data.followup_fee ?? 100),
      tax_percent: Number(data.tax_percent ?? 0),
      max_staff_discount_percent: Number(data.max_staff_discount_percent ?? 10),
    } : getDefaultBillingSettings(clinicId),
    schemaMissing: false,
  };
}

export async function saveClinicBillingSettings(
  settings: ClinicBillingSettings,
  userId?: string
): Promise<ClinicBillingSettings> {
  const payload = {
    clinic_id: settings.clinic_id,
    is_enabled: settings.is_enabled,
    default_consultation_fee: Number(settings.default_consultation_fee) || 0,
    followup_free_days: Math.max(0, Math.floor(Number(settings.followup_free_days) || 0)),
    followup_fee: Number(settings.followup_fee) || 0,
    tax_percent: Math.max(0, Math.min(100, Number(settings.tax_percent) || 0)),
    max_staff_discount_percent: Math.max(0, Math.min(100, Number(settings.max_staff_discount_percent) || 0)),
    receipt_format: settings.receipt_format || 'a4',
    invoice_prefix: (settings.invoice_prefix || 'INV').trim().toUpperCase().slice(0, 12),
    gstin: settings.gstin?.trim() || null,
    footer_note: settings.footer_note?.trim() || null,
    updated_by: userId || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await (supabase as any)
    .from('clinic_billing_settings')
    .upsert(payload, { onConflict: 'clinic_id' })
    .select('*')
    .single();

  if (error) throw error;
  return data;
}

export async function fetchBillingCatalog(clinicId?: string): Promise<BillingCatalogItem[]> {
  if (!clinicId) return [];
  const { data, error } = await (supabase as any)
    .from('clinic_billing_catalog')
    .select('*')
    .eq('clinic_id', clinicId)
    .eq('is_active', true)
    .order('category', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    if (isBillingSchemaMissing(error)) return [];
    throw error;
  }

  return (data || []).map((row: any) => ({
    ...row,
    unit_price: Number(row.unit_price ?? 0),
  }));
}

export async function addBillingCatalogItem(item: {
  clinic_id: string;
  category: BillingCatalogItem['category'];
  name: string;
  unit_price: number;
  doctor_id?: string | null;
}): Promise<BillingCatalogItem> {
  const { data, error } = await (supabase as any)
    .from('clinic_billing_catalog')
    .insert({
      clinic_id: item.clinic_id,
      category: item.category,
      name: item.name.trim(),
      unit_price: Number(item.unit_price) || 0,
      doctor_id: item.doctor_id || null,
      is_active: true,
    })
    .select('*')
    .single();

  if (error) throw error;
  return { ...data, unit_price: Number(data.unit_price ?? 0) };
}

export async function deleteBillingCatalogItem(id: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('clinic_billing_catalog')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

/**
 * Checks if patient had a previous visit within `followupFreeDays` before `currentVisitCreatedAt`.
 */
export async function resolveConsultationFeeForVisit(params: {
  clinicId: string;
  patientId?: string | null;
  visitId?: string | null;
  doctorId?: string | null;
  settings: ClinicBillingSettings;
  catalog: BillingCatalogItem[];
}): Promise<{ amount: number; isFollowup: boolean }> {
  const { clinicId, patientId, visitId, doctorId, settings, catalog } = params;

  // Check doctor-specific consultation fee override in catalog
  const doctorOverride = doctorId
    ? catalog.find(c => c.category === 'consultation' && c.doctor_id === doctorId)
    : undefined;
  const baseFee = doctorOverride ? doctorOverride.unit_price : settings.default_consultation_fee;

  if (!patientId || settings.followup_free_days <= 0) {
    return { amount: baseFee, isFollowup: false };
  }

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - settings.followup_free_days);

  let query = supabase
    .from('visits')
    .select('id, created_at')
    .eq('clinic_id', clinicId)
    .eq('patient_id', patientId)
    .gte('created_at', cutoff.toISOString())
    .limit(5);

  if (visitId) {
    query = query.neq('id', visitId);
  }

  const { data: priorVisits } = await query;
  if (priorVisits && priorVisits.length > 0) {
    return { amount: settings.followup_fee, isFollowup: true };
  }

  return { amount: baseFee, isFollowup: false };
}

export async function createClinicInvoice(params: {
  clinicId: string;
  visitId?: string | null;
  patientId?: string | null;
  doctorId?: string | null;
  items: InvoiceLineItem[];
  discountAmount: number;
  taxPercent: number;
  paymentStatus: PaymentStatus;
  paymentMode: PaymentMode;
  cashAmount?: number;
  upiAmount?: number;
  cardAmount?: number;
  notes?: string;
  createdBy?: string | null;
  prefix?: string;
}): Promise<ClinicInvoice> {
  const {
    clinicId,
    visitId,
    patientId,
    doctorId,
    items,
    discountAmount,
    taxPercent,
    paymentStatus,
    paymentMode,
    notes,
    createdBy,
    prefix = 'INV',
  } = params;

  const subtotal = items.reduce((sum, it) => sum + Number(it.line_total || 0), 0);
  const safeDiscount = Math.max(0, Math.min(subtotal, Number(discountAmount) || 0));
  const taxableBase = Math.max(0, subtotal - safeDiscount);
  const taxAmount = Math.round((taxableBase * (Number(taxPercent) || 0)) / 100 * 100) / 100;
  const totalAmount = Math.round((taxableBase + taxAmount) * 100) / 100;

  let cashAmount = 0;
  let upiAmount = 0;
  let cardAmount = 0;
  if (paymentStatus === 'paid') {
    if (paymentMode === 'cash') cashAmount = totalAmount;
    else if (paymentMode === 'upi') upiAmount = totalAmount;
    else if (paymentMode === 'card') cardAmount = totalAmount;
    else {
      cashAmount = Number(params.cashAmount) || 0;
      upiAmount = Number(params.upiAmount) || 0;
      cardAmount = Number(params.cardAmount) || 0;
    }
  }

  let invoiceNumber = `${prefix}-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
  const { data: rpcNum, error: rpcErr } = await (supabase as any).rpc('get_next_invoice_number', {
    p_clinic_id: clinicId,
  });
  if (!rpcErr && rpcNum) {
    invoiceNumber = rpcNum;
  }

  const { data: invoice, error: invErr } = await (supabase as any)
    .from('clinic_invoices')
    .insert({
      clinic_id: clinicId,
      visit_id: visitId || null,
      patient_id: patientId || null,
      doctor_id: doctorId || null,
      invoice_number: invoiceNumber,
      subtotal,
      discount_amount: safeDiscount,
      tax_amount: taxAmount,
      total_amount: totalAmount,
      payment_status: paymentStatus,
      payment_mode: paymentMode,
      cash_amount: cashAmount,
      upi_amount: upiAmount,
      card_amount: cardAmount,
      notes: notes?.trim() || null,
      created_by: createdBy || null,
    })
    .select('*')
    .single();

  if (invErr) throw invErr;

  if (items.length > 0) {
    const itemRows = items.map((it) => ({
      invoice_id: invoice.id,
      clinic_id: clinicId,
      catalog_id: it.catalog_id || null,
      item_name: it.item_name.trim(),
      category: it.category,
      quantity: Number(it.quantity) || 1,
      unit_price: Number(it.unit_price) || 0,
      line_total: Number(it.line_total) || 0,
    }));
    const { error: itemsErr } = await (supabase as any).from('clinic_invoice_items').insert(itemRows);
    if (itemsErr) throw itemsErr;
  }

  return invoice;
}

export async function fetchClinicInvoices(
  clinicId?: string,
  scope: 'today' | 'all' = 'today'
): Promise<ClinicInvoice[]> {
  if (!clinicId) return [];

  let q = (supabase as any)
    .from('clinic_invoices')
    .select('*, patients(id, title, name, registration_id, phone), visits(id, token_number, created_at), clinic_invoice_items(*)')
    .eq('clinic_id', clinicId)
    .order('created_at', { ascending: false });

  if (scope === 'today') {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    q = q.gte('created_at', todayStart.toISOString());
  } else {
    q = q.limit(500);
  }

  const { data, error } = await q;
  if (error) {
    if (isBillingSchemaMissing(error)) return [];
    throw error;
  }

  return data || [];
}

export async function fetchClinicInvoicesToday(clinicId?: string): Promise<ClinicInvoice[]> {
  return fetchClinicInvoices(clinicId, 'today');
}

/** Fetch complete invoice and line-item records for a clinic-local date interval. */
export async function fetchClinicInvoicesInRange(
  clinicId: string,
  fromInclusive: string,
  toExclusive: string
): Promise<ClinicInvoice[]> {
  const invoices: ClinicInvoice[] = [];
  const pageSize = 500;
  let offset = 0;

  while (true) {
    const { data, error } = await (supabase as any)
      .from('clinic_invoices')
      .select('*, patients(id, title, name, registration_id, phone), visits(id, token_number, created_at), clinic_invoice_items(*)')
      .eq('clinic_id', clinicId)
      .gte('created_at', fromInclusive)
      .lt('created_at', toExclusive)
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    const page = (data || []) as ClinicInvoice[];
    invoices.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return invoices;
}

/** Permanently delete clinic invoices in a date interval; invoice items cascade with each invoice. */
export async function deleteClinicInvoicesInRange(
  clinicId: string,
  fromInclusive: string,
  toExclusive: string
): Promise<number> {
  const invoiceIds: string[] = [];
  const pageSize = 500;
  let offset = 0;

  while (true) {
    const { data, error } = await (supabase as any)
      .from('clinic_invoices')
      .select('id')
      .eq('clinic_id', clinicId)
      .gte('created_at', fromInclusive)
      .lt('created_at', toExclusive)
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    const page = (data || []) as Array<{ id: string }>;
    invoiceIds.push(...page.map((invoice) => invoice.id));
    if (page.length < pageSize) break;
    offset += pageSize;
  }

  // Prefer atomic server-side RPC (cascades only billing tables; never touches patients/visits/prescriptions)
  try {
    const { data: rpcDeleted, error: rpcError } = await (supabase as any).rpc(
      'purge_clinic_billing_in_range',
      {
        p_clinic_id: clinicId,
        p_from: fromInclusive,
        p_to: toExclusive,
      }
    );
    if (!rpcError && typeof rpcDeleted === 'number') {
      return rpcDeleted;
    }
    if (rpcError && !/function .*purge_clinic_billing_in_range|does not exist|schema cache/i.test(String(rpcError.message || ''))) {
      throw rpcError;
    }
  } catch (err: any) {
    if (!/function .*purge_clinic_billing_in_range|does not exist|schema cache/i.test(String(err?.message || ''))) {
      throw err;
    }
  }

  let deletedTotal = 0;
  for (let index = 0; index < invoiceIds.length; index += 100) {
    const batch = invoiceIds.slice(index, index + 100);
    const { data: deletedRows, error } = await (supabase as any)
      .from('clinic_invoices')
      .delete()
      .eq('clinic_id', clinicId)
      .in('id', batch)
      .select('id');
    if (error) throw error;
    deletedTotal += Array.isArray(deletedRows) ? deletedRows.length : 0;
  }

  if (invoiceIds.length > 0 && deletedTotal === 0) {
    throw new Error(
      'No billing records were deleted. Please run the latest billing delete migration (20270101010000_billing_owner_delete_policy.sql) in Supabase SQL Editor.'
    );
  }

  return deletedTotal;
}

/** Owner / SuperAdmin: directly cancel/soft-delete an invoice while preserving it in archive */
export async function cancelOrDeleteClinicInvoice(params: {
  clinicId: string;
  invoiceId: string;
  reason?: string;
  actorUserId?: string | null;
  actorName?: string | null;
  existingNotes?: string | null;
}): Promise<void> {
  const { clinicId, invoiceId, reason, actorUserId, actorName, existingNotes } = params;
  const archivedNotes = encodeCancelledBillNotes(existingNotes, reason, actorName);

  const { error } = await (supabase as any)
    .from('clinic_invoices')
    .update({
      payment_status: 'cancelled',
      cash_amount: 0,
      upi_amount: 0,
      card_amount: 0,
      notes: archivedNotes,
      updated_at: new Date().toISOString(),
    })
    .eq('id', invoiceId);

  if (error) throw error;

  try {
    await (supabase as any).from('clinic_audit_logs').insert({
      clinic_id: clinicId,
      actor_id: actorUserId || null,
      action: 'invoice_cancelled_archived',
      entity_type: 'invoice',
      entity_id: invoiceId,
      metadata: { reason: reason?.trim() || null, actor_name: actorName || null },
    });
  } catch { /* ignore */ }
}

/** Staff / Doctor: request Clinic Owner approval to cancel/delete a generated bill */
export async function requestInvoiceDeletion(params: {
  invoice: ClinicInvoice;
  reason?: string;
  requestedByUserId: string;
  requestedByName: string;
  clinicOwnerId?: string | null;
}): Promise<void> {
  const { invoice, reason, requestedByUserId, requestedByName, clinicOwnerId } = params;
  const proposedNotes = encodeCancelledBillNotes(invoice.notes, reason, requestedByName);

  const { error } = await (supabase as any)
    .from('clinic_invoice_revision_requests')
    .insert({
      clinic_id: invoice.clinic_id,
      invoice_id: invoice.id,
      requested_by: requestedByUserId,
      requested_by_name: requestedByName,
      proposed_items: invoice.clinic_invoice_items || [],
      proposed_subtotal: Number(invoice.subtotal) || 0,
      proposed_discount: Number(invoice.discount_amount) || 0,
      proposed_tax: Number(invoice.tax_amount) || 0,
      proposed_total: Number(invoice.total_amount) || 0,
      proposed_payment_mode: invoice.payment_mode || 'cash',
      proposed_payment_status: 'cancelled',
      proposed_notes: proposedNotes,
      status: 'pending',
    });

  if (error) throw error;

  if (clinicOwnerId) {
    try {
      const title = `Bill Cancel / Delete Approval (${invoice.invoice_number})`;
      const reasonSuffix = reason?.trim() ? ` Reason: ${reason.trim()}` : '';
      const msgBody = `${requestedByName} requested to cancel/delete bill ₹${Number(invoice.total_amount).toFixed(2)}.${reasonSuffix} Open Billing → Approvals to review.`;
      await (supabase as any).from('notifications').insert({
        user_id: clinicOwnerId,
        clinic_id: invoice.clinic_id,
        title,
        message: msgBody,
        type: 'billing_approval',
        is_read: false,
      });
      void sendWebPushToUsers({
        userIds: [clinicOwnerId],
        title,
        body: msgBody,
        tag: `prescripto-bill-del-${invoice.id}`,
      });
    } catch { /* ignore */ }
  }
}

export async function updateInvoicePaymentStatus(
  invoiceId: string,
  status: PaymentStatus,
  mode?: PaymentMode,
  totalAmount?: number
): Promise<void> {
  const updates: any = {
    payment_status: status,
    updated_at: new Date().toISOString(),
  };
  if (mode) updates.payment_mode = mode;
  if (status === 'paid' && mode && typeof totalAmount === 'number') {
    updates.cash_amount = mode === 'cash' ? totalAmount : 0;
    updates.upi_amount = mode === 'upi' ? totalAmount : 0;
    updates.card_amount = mode === 'card' ? totalAmount : 0;
  }
  const { error } = await (supabase as any)
    .from('clinic_invoices')
    .update(updates)
    .eq('id', invoiceId);
  if (error) throw error;
}

export interface InvoiceRevisionPayload {
  clinicId: string;
  invoiceId: string;
  items: InvoiceLineItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paymentMode: PaymentMode;
  paymentStatus: PaymentStatus;
  cashAmount?: number;
  upiAmount?: number;
  notes?: string;
}

/** Owner / SuperAdmin: directly revise and save an existing invoice */
export async function reviseClinicInvoice(payload: InvoiceRevisionPayload): Promise<ClinicInvoice> {
  const { data: updated, error } = await (supabase as any)
    .from('clinic_invoices')
    .update({
      subtotal: payload.subtotal,
      discount_amount: payload.discountAmount,
      tax_amount: payload.taxAmount,
      total_amount: payload.totalAmount,
      payment_mode: payload.paymentMode,
      payment_status: payload.paymentStatus,
      cash_amount: payload.cashAmount ?? (payload.paymentMode === 'cash' && payload.paymentStatus === 'paid' ? payload.totalAmount : 0),
      upi_amount: payload.upiAmount ?? (payload.paymentMode === 'upi' && payload.paymentStatus === 'paid' ? payload.totalAmount : 0),
      notes: payload.notes || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', payload.invoiceId)
    .select('*')
    .single();

  if (error) throw error;

  await (supabase as any).from('clinic_invoice_items').delete().eq('invoice_id', payload.invoiceId);

  if (payload.items.length > 0) {
    const rows = payload.items.map((it) => ({
      invoice_id: payload.invoiceId,
      clinic_id: payload.clinicId,
      item_name: it.item_name,
      category: it.category,
      quantity: it.quantity,
      unit_price: it.unit_price,
      line_total: it.line_total,
    }));
    const { error: itemErr } = await (supabase as any).from('clinic_invoice_items').insert(rows);
    if (itemErr) throw itemErr;
  }

  return updated;
}

/** Staff / Doctor: submit a bill revision request for Clinic Owner approval + notify owner */
export async function requestInvoiceRevision(
  payload: InvoiceRevisionPayload,
  requestedByUserId: string,
  requestedByName: string,
  clinicOwnerId?: string | null,
  invoiceNumber?: string
): Promise<void> {
  const { error } = await (supabase as any)
    .from('clinic_invoice_revision_requests')
    .insert({
      clinic_id: payload.clinicId,
      invoice_id: payload.invoiceId,
      requested_by: requestedByUserId,
      requested_by_name: requestedByName,
      proposed_items: payload.items,
      proposed_subtotal: payload.subtotal,
      proposed_discount: payload.discountAmount,
      proposed_tax: payload.taxAmount,
      proposed_total: payload.totalAmount,
      proposed_payment_mode: payload.paymentMode,
      proposed_payment_status: payload.paymentStatus,
      proposed_notes: payload.notes || null,
      status: 'pending',
    });

  if (error) throw error;

  // Send in-app notification to the Clinic Owner if notifications table is available
  if (clinicOwnerId) {
    try {
      const title = `Bill Revision Approval Needed (${invoiceNumber || 'Invoice'})`;
      const msgBody = `${requestedByName} requested a bill revision to ₹${payload.totalAmount.toFixed(2)}. Open Billing → Approvals to review.`;
      await (supabase as any).from('notifications').insert({
        user_id: clinicOwnerId,
        clinic_id: payload.clinicId,
        title,
        message: msgBody,
        type: 'billing_approval',
        is_read: false,
      });
      void sendWebPushToUsers({
        userIds: [clinicOwnerId],
        title,
        body: msgBody,
        tag: `prescripto-bill-rev-${payload.invoiceId}`,
      });
    } catch {
      // Non-fatal if notifications schema differs
    }
  }
}

export async function fetchInvoiceRevisionRequests(clinicId?: string): Promise<any[]> {
  if (!clinicId) return [];
  const { data, error } = await (supabase as any)
    .from('clinic_invoice_revision_requests')
    .select('*, clinic_invoices(id, invoice_number, total_amount, subtotal, discount_amount, tax_amount, payment_mode, payment_status, notes, created_at, patients(id, title, name, registration_id), clinic_invoice_items(*))')
    .eq('clinic_id', clinicId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return [];
  return data || [];
}

export async function approveInvoiceRevision(requestId: string): Promise<void> {
  const { data, error } = await (supabase as any).rpc('approve_invoice_revision', {
    p_request_id: requestId,
  });
  if (error || data !== true) {
    throw new Error(error?.message || 'Failed to approve invoice revision.');
  }
}

export async function rejectInvoiceRevision(requestId: string): Promise<void> {
  const { error } = await (supabase as any)
    .from('clinic_invoice_revision_requests')
    .update({
      status: 'rejected',
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', requestId);
  if (error) throw error;
}

export interface BillingAnalyticsDoctor {
  id: string;
  full_name: string;
}

export async function fetchClinicBillingAnalytics(
  clinicId?: string,
  daysBack: number = 30
): Promise<{ invoices: ClinicInvoice[]; doctors: Record<string, string> }> {
  if (!clinicId) return { invoices: [], doctors: {} };

  let query = (supabase as any)
    .from('clinic_invoices')
    .select('id, clinic_id, visit_id, patient_id, doctor_id, invoice_number, subtotal, discount_amount, tax_amount, total_amount, payment_status, payment_mode, cash_amount, upi_amount, card_amount, created_at, patients(id, title, name, registration_id, phone), visits(id, token_number, created_at), clinic_invoice_items(id, item_name, category, quantity, unit_price, line_total)')
    .eq('clinic_id', clinicId)
    .order('created_at', { ascending: false })
    .limit(daysBack === 0 ? 1000 : 500);

  if (daysBack > 0) {
    const start = new Date();
    if (daysBack === 1) {
      start.setHours(0, 0, 0, 0);
    } else {
      // Fetch 2x window so we can compute period-over-period growth %
      start.setDate(start.getDate() - daysBack * 2);
      start.setHours(0, 0, 0, 0);
    }
    query = query.gte('created_at', start.toISOString());
  }

  const { data, error } = await query;
  if (error) {
    if (isBillingSchemaMissing(error)) return { invoices: [], doctors: {} };
    throw error;
  }

  const invoices: ClinicInvoice[] = data || [];
  const doctorIds = Array.from(
    new Set(invoices.map((inv) => inv.doctor_id).filter(Boolean) as string[])
  );

  const doctors: Record<string, string> = {};
  if (doctorIds.length > 0) {
    const { data: profs } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', doctorIds);
    (profs || []).forEach((p: any) => {
      if (p?.id) doctors[p.id] = p.full_name || 'Doctor';
    });
  }

  return { invoices, doctors };
}
