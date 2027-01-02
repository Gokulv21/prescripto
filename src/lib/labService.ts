import { supabase } from "@/integrations/supabase/client";

// New table is not yet in the generated Database types. Use a loose client here.
const db = supabase as any;

export type LabOrderStatus = 'ordered' | 'sample_collected' | 'processing' | 'completed' | 'cancelled';
export type LabPriority = 'routine' | 'urgent';

export interface LabOrder {
  id: string;
  clinic_id: string;
  patient_id: string | null;
  visit_id: string | null;
  patient_name: string;
  patient_phone: string | null;
  test_name: string;
  test_category: string | null;
  priority: LabPriority;
  status: LabOrderStatus;
  clinical_notes: string | null;
  ordered_by: string | null;
  ordered_by_name: string | null;
  result_summary: string | null;
  result_file_path: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateLabOrderInput {
  clinicId: string;
  patientId?: string | null;
  visitId?: string | null;
  patientName: string;
  patientPhone?: string | null;
  testName: string;
  testCategory?: string | null;
  priority?: LabPriority;
  clinicalNotes?: string | null;
  orderedBy?: string | null;
  orderedByName?: string | null;
}

export const LAB_TEST_CATALOG: { category: string; tests: string[] }[] = [
  {
    category: 'Haematology',
    tests: ['CBC (Complete Blood Count)', 'ESR', 'PT / INR', 'Blood Grouping'],
  },
  {
    category: 'Biochemistry',
    tests: ['Blood Sugar (Fasting)', 'Blood Sugar (Post Prandial)', 'HbA1c', 'LFT (Liver Function Test)', 'RFT (Renal Function Test)', 'Lipid Profile', 'Thyroid Profile (TFT)', 'Serum Electrolytes', 'Vitamin D', 'Vitamin B12'],
  },
  {
    category: 'Serology',
    tests: ['CRP', 'Dengue NS1 / IgM', 'Widal Test', 'Typhidot', 'Urine Routine', 'Urine Culture'],
  },
  {
    category: 'Imaging',
    tests: ['X-Ray Chest PA', 'X-Ray Limb', 'USG Abdomen', 'USG Pelvis', 'ECG', 'Echo Cardiogram', 'CT Scan', 'MRI'],
  },
  {
    category: 'Other',
    tests: ['Other / Custom Test'],
  },
];

export const LAB_STATUS_LABEL: Record<LabOrderStatus, string> = {
  ordered: 'Ordered',
  sample_collected: 'Sample Collected',
  processing: 'Processing',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const LAB_STATUS_STYLE: Record<LabOrderStatus, string> = {
  ordered: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25',
  sample_collected: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  processing: 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25',
  completed: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  cancelled: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25',
};

export async function fetchLabOrders(
  clinicId: string,
  opts: { patientId?: string; status?: LabOrderStatus | 'all'; search?: string } = {}
): Promise<LabOrder[]> {
  if (!clinicId) return [];
  let query = db
    .from('lab_orders')
    .select('*')
    .eq('clinic_id', clinicId)
    .order('created_at', { ascending: false });

  if (opts.patientId) query = query.eq('patient_id', opts.patientId);
  if (opts.status && opts.status !== 'all') query = query.eq('status', opts.status);

  const { data, error } = await query;
  if (error) throw error;
  let rows = (data || []) as LabOrder[];

  const term = (opts.search || '').trim().toLowerCase();
  if (term) {
    rows = rows.filter(
      (o) =>
        o.patient_name.toLowerCase().includes(term) ||
        o.test_name.toLowerCase().includes(term) ||
        (o.patient_phone || '').toLowerCase().includes(term)
    );
  }
  return rows;
}

export async function createLabOrder(input: CreateLabOrderInput): Promise<LabOrder> {
  const { data, error } = await db
    .from('lab_orders')
    .insert({
      clinic_id: input.clinicId,
      patient_id: input.patientId || null,
      visit_id: input.visitId || null,
      patient_name: input.patientName.trim(),
      patient_phone: input.patientPhone?.trim() || null,
      test_name: input.testName.trim(),
      test_category: input.testCategory || null,
      priority: input.priority || 'routine',
      clinical_notes: input.clinicalNotes?.trim() || null,
      ordered_by: input.orderedBy || null,
      ordered_by_name: input.orderedByName || null,
      status: 'ordered',
    })
    .select('*')
    .single();
  if (error) throw error;
  return data as LabOrder;
}

export async function updateLabOrder(
  id: string,
  patch: Partial<Pick<LabOrder, 'status' | 'result_summary' | 'result_file_path' | 'completed_at' | 'priority'>>
): Promise<LabOrder> {
  const { data, error } = await db
    .from('lab_orders')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data as LabOrder;
}

const MAX_REPORT_BYTES = 5 * 1024 * 1024;

export async function uploadLabResultFile(
  clinicId: string,
  orderId: string,
  file: File
): Promise<string> {
  if (file.size > MAX_REPORT_BYTES) {
    throw new Error('Report file must be 5 MB or smaller.');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${clinicId}/${orderId}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage
    .from('lab-results')
    .upload(path, file, { contentType: file.type || 'application/pdf', upsert: false });
  if (error) throw error;
  return path;
}

export async function getLabResultSignedUrl(path: string): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from('lab-results')
    .createSignedUrl(path, 60 * 60);
  if (error) return null;
  return data?.signedUrl || null;
}
