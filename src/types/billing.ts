export type BillingCategory = 'consultation' | 'procedure' | 'medicine' | 'lab' | 'other';
export type PaymentStatus = 'paid' | 'pending' | 'partial' | 'cancelled';
export type PaymentMode = 'cash' | 'upi' | 'card' | 'split';
export type ReceiptFormat = 'a4' | 'thermal';

export interface ClinicBillingSettings {
  id?: string;
  clinic_id: string;
  is_enabled: boolean;
  default_consultation_fee: number;
  followup_free_days: number;
  followup_fee: number;
  tax_percent: number;
  max_staff_discount_percent: number;
  receipt_format: ReceiptFormat;
  invoice_prefix: string;
  gstin?: string | null;
  footer_note?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface BillingCatalogItem {
  id: string;
  clinic_id: string;
  category: BillingCategory;
  name: string;
  unit_price: number;
  doctor_id?: string | null;
  is_active: boolean;
}

export interface InvoiceLineItem {
  id?: string;
  catalog_id?: string | null;
  created_at?: string;
  item_name: string;
  category: BillingCategory;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface ClinicInvoice {
  id: string;
  clinic_id: string;
  visit_id?: string | null;
  patient_id?: string | null;
  doctor_id?: string | null;
  invoice_number: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  payment_status: PaymentStatus;
  payment_mode: PaymentMode;
  cash_amount: number;
  upi_amount: number;
  card_amount: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
  patients?: {
    id: string;
    title?: string | null;
    name: string;
    registration_id?: string | null;
    phone?: string | null;
  } | null;
  visits?: {
    id: string;
    token_number?: number | null;
    created_at?: string | null;
  } | null;
  clinic_invoice_items?: InvoiceLineItem[];
}
