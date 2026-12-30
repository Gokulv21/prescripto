import { supabase } from '@/integrations/supabase/client';
import { sendWebPushToUsers } from '@/lib/webPush';

export interface ClinicStaffSchedule {
  id?: string;
  clinic_id: string;
  user_id: string;
  staff_name: string;
  staff_role: 'owner' | 'doctor' | 'staff';
  day_of_week: number; // 0=Sun .. 6=Sat
  start_time: string;  // "09:00"
  end_time: string;    // "17:00"
  is_24_hours: boolean;
  slot_duration_mins: number;
  is_active: boolean;
}

export interface ShiftChangeRequest {
  id: string;
  clinic_id: string;
  user_id: string;
  requester_name: string;
  requester_role: string;
  day_of_week: number;
  requested_start_time: string;
  requested_end_time: string;
  requested_is_24_hours: boolean;
  request_type?: 'shift_change' | 'leave' | 'permission';
  target_dates?: string[] | null;
  reason?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface ClinicAppointment {
  id: string;
  clinic_id: string;
  patient_id?: string | null;
  patient_reg_no?: string | null;
  patient_name: string;
  patient_phone: string;
  patient_type: 'old' | 'new';
  doctor_id: string;
  doctor_name: string;
  appointment_date: string; // YYYY-MM-DD
  slot_time: string;        // HH:MM
  booking_source: 'walk_in' | 'phone' | 'qr_public';
  booked_via_qr: boolean;
  status: 'scheduled' | 'checked_in' | 'completed' | 'cancelled' | 'no_show';
  visit_id?: string | null;
  notes?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
}

const CANCEL_NOTE_PREFIX = '[Clinic Cancel Note:';

export function splitAppointmentNotes(appt?: {
  notes?: string | null;
  cancellation_reason?: string | null;
}): { visitNotes: string | null; cancellationReason: string | null } {
  const directReason = appt?.cancellation_reason?.trim() || '';
  const rawNotes = appt?.notes?.trim() || '';
  const markerIdx = rawNotes.indexOf(CANCEL_NOTE_PREFIX);

  let parsedFallback = '';
  let cleanNotes = rawNotes;
  if (markerIdx !== -1) {
    cleanNotes = rawNotes.slice(0, markerIdx).trim();
    const after = rawNotes.slice(markerIdx + CANCEL_NOTE_PREFIX.length);
    const closeIdx = after.indexOf(']');
    parsedFallback = (closeIdx !== -1 ? after.slice(0, closeIdx) : after).trim();
  }

  return {
    visitNotes: cleanNotes || null,
    cancellationReason: directReason || parsedFallback || null,
  };
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function isAppointmentSchemaMissing(error: any): boolean {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  return (
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

export function extractRegIdFromQrPayload(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.toUpperCase().startsWith('PRESCRIPTO_REG:')) {
    return trimmed.slice('PRESCRIPTO_REG:'.length).trim();
  }
  return trimmed;
}

function parseMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '09:00').split(':').map((n) => parseInt(n, 10));
  if (isNaN(h) || isNaN(m)) return 540;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

export function formatMinutesToHHMM(totalMins: number): string {
  const mins = ((totalMins % 1440) + 1440) % 1440;
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function formatSlotDisplay(hhmm: string): string {
  const [hStr, mStr] = (hhmm || '09:00').split(':');
  const h = parseInt(hStr, 10);
  if (isNaN(h)) return hhmm;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || '00'} ${ampm}`;
}

export function generateTimeSlotsForSchedule(schedule: Pick<ClinicStaffSchedule, 'start_time' | 'end_time' | 'is_24_hours' | 'slot_duration_mins'>): string[] {
  const step = Math.max(5, Math.min(120, Number(schedule.slot_duration_mins) || 15));
  if (schedule.is_24_hours) {
    const out: string[] = [];
    for (let m = 0; m < 1440; m += step) {
      out.push(formatMinutesToHHMM(m));
    }
    return out;
  }

  const start = parseMinutes(schedule.start_time);
  let end = parseMinutes(schedule.end_time);
  if (end <= start) {
    // Support overnight shift (e.g. 20:00 -> 04:00)
    end += 1440;
  }

  const slots: string[] = [];
  for (let m = start; m < end; m += step) {
    slots.push(formatMinutesToHHMM(m));
  }
  return slots;
}

export function getDayOfWeekFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return new Date().getDay();
  return new Date(y, m - 1, d).getDay();
}

function isDoctorBlockedAtSlot(
  overrides: Pick<ShiftChangeRequest, 'user_id' | 'request_type' | 'requested_start_time' | 'requested_end_time' | 'target_dates'>[] | undefined,
  doctorId: string,
  dateStr: string,
  slotHHMM?: string
): { onLeave: boolean; slotBlocked: boolean } {
  if (!overrides || overrides.length === 0) return { onLeave: false, slotBlocked: false };
  const matching = overrides.filter(
    (o) => o.user_id === doctorId && Array.isArray(o.target_dates) && o.target_dates.includes(dateStr)
  );
  if (matching.some((o) => o.request_type === 'leave')) {
    return { onLeave: true, slotBlocked: true };
  }
  if (!slotHHMM) return { onLeave: false, slotBlocked: false };
  const slotM = parseMinutes(slotHHMM);
  const permBlocked = matching.some((o) => {
    if (o.request_type !== 'permission') return false;
    const s = parseMinutes(o.requested_start_time);
    const e = parseMinutes(o.requested_end_time);
    return e > s ? slotM >= s && slotM < e : slotM >= s || slotM < e;
  });
  return { onLeave: false, slotBlocked: permBlocked };
}

export function isDoctorOnApprovedLeave(
  overrides: Pick<ShiftChangeRequest, 'user_id' | 'request_type' | 'target_dates'>[] | undefined,
  doctorId: string,
  dateStr: string
): boolean {
  return Boolean(
    overrides?.some(
      (o) =>
        o.user_id === doctorId &&
        o.request_type === 'leave' &&
        Array.isArray(o.target_dates) &&
        o.target_dates.includes(dateStr)
    )
  );
}

export function getAvailableSlotsForDoctor(params: {
  schedules: ClinicStaffSchedule[];
  bookedSlots: Array<{ doctor_id: string; slot_time: string }>;
  doctorId: string;
  dateStr: string;
  approvedOverrides?: Pick<ShiftChangeRequest, 'user_id' | 'request_type' | 'requested_start_time' | 'requested_end_time' | 'target_dates'>[];
}): { allSlots: string[]; bookedSet: Set<string>; freeSlots: string[] } {
  const { schedules, bookedSlots, doctorId, dateStr, approvedOverrides } = params;
  if (isDoctorOnApprovedLeave(approvedOverrides, doctorId, dateStr)) {
    return { allSlots: [], bookedSet: new Set(), freeSlots: [] };
  }
  const dow = getDayOfWeekFromDateStr(dateStr);
  const sched = schedules.find(
    (s) => s.user_id === doctorId && s.day_of_week === dow && s.is_active
  );
  if (!sched) return { allSlots: [], bookedSet: new Set(), freeSlots: [] };

  const allSlots = generateTimeSlotsForSchedule(sched).filter(
    (slot) => !isDoctorBlockedAtSlot(approvedOverrides, doctorId, dateStr, slot).slotBlocked
  );
  const bookedSet = new Set(
    bookedSlots.filter((b) => b.doctor_id === doctorId).map((b) => b.slot_time)
  );
  const freeSlots = allSlots.filter((slot) => !bookedSet.has(slot));
  return { allSlots, bookedSet, freeSlots };
}

export function getAvailableDoctorsForTime(params: {
  schedules: ClinicStaffSchedule[];
  bookedSlots: Array<{ doctor_id: string; slot_time: string }>;
  dateStr: string;
  targetTime: string;
  approvedOverrides?: Pick<ShiftChangeRequest, 'user_id' | 'request_type' | 'requested_start_time' | 'requested_end_time' | 'target_dates'>[];
}): Array<{ user_id: string; staff_name: string; isBooked: boolean; slot_time: string }> {
  const { schedules, bookedSlots, dateStr, targetTime, approvedOverrides } = params;
  const dow = getDayOfWeekFromDateStr(dateStr);
  const doctorScheds = schedules.filter(
    (s) =>
      s.day_of_week === dow &&
      s.is_active &&
      (s.staff_role === 'doctor' || s.staff_role === 'owner') &&
      !isDoctorOnApprovedLeave(approvedOverrides, s.user_id, dateStr)
  );

  const results: Array<{ user_id: string; staff_name: string; isBooked: boolean; slot_time: string }> = [];
  for (const sched of doctorScheds) {
    const slots = generateTimeSlotsForSchedule(sched);
    const blocked = isDoctorBlockedAtSlot(approvedOverrides, sched.user_id, dateStr, targetTime).slotBlocked;
    if (slots.includes(targetTime) && !blocked) {
      const isBooked = bookedSlots.some(
        (b) => b.doctor_id === sched.user_id && b.slot_time === targetTime
      );
      results.push({
        user_id: sched.user_id,
        staff_name: sched.staff_name,
        isBooked,
        slot_time: targetTime,
      });
    }
  }
  return results;
}

export async function fetchClinicSchedules(clinicId?: string): Promise<{
  schedules: ClinicStaffSchedule[];
  schemaMissing: boolean;
}> {
  if (!clinicId) return { schedules: [], schemaMissing: false };
  const { data, error } = await (supabase as any)
    .from('clinic_staff_schedules')
    .select('*')
    .eq('clinic_id', clinicId)
    .order('day_of_week', { ascending: true });

  if (error) {
    if (isAppointmentSchemaMissing(error)) return { schedules: [], schemaMissing: true };
    throw error;
  }
  return { schedules: data || [], schemaMissing: false };
}

export async function upsertStaffSchedule(
  schedule: ClinicStaffSchedule,
  updatedBy?: string
): Promise<ClinicStaffSchedule> {
  const { data, error } = await (supabase as any)
    .from('clinic_staff_schedules')
    .upsert(
      {
        clinic_id: schedule.clinic_id,
        user_id: schedule.user_id,
        staff_name: schedule.staff_name,
        staff_role: schedule.staff_role,
        day_of_week: schedule.day_of_week,
        start_time: schedule.is_24_hours ? '00:00' : schedule.start_time,
        end_time: schedule.is_24_hours ? '23:59' : schedule.end_time,
        is_24_hours: schedule.is_24_hours,
        slot_duration_mins: schedule.slot_duration_mins || 15,
        is_active: schedule.is_active,
        updated_by: updatedBy || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'clinic_id,user_id,day_of_week' }
    )
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function fetchShiftChangeRequests(clinicId?: string): Promise<ShiftChangeRequest[]> {
  if (!clinicId) return [];
  const { data, error } = await (supabase as any)
    .from('clinic_shift_change_requests')
    .select('*')
    .eq('clinic_id', clinicId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return [];
  return data || [];
}

export async function submitShiftChangeRequest(params: {
  clinicId: string;
  clinicOwnerId?: string | null;
  userId: string;
  requesterName: string;
  requesterRole: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  is24Hours: boolean;
  requestType?: 'shift_change' | 'leave' | 'permission';
  targetDates?: string[];
  reason?: string;
}): Promise<void> {
  const insertPayload: Record<string, any> = {
    clinic_id: params.clinicId,
    user_id: params.userId,
    requester_name: params.requesterName,
    requester_role: params.requesterRole,
    day_of_week: params.dayOfWeek,
    requested_start_time: params.is24Hours ? '00:00' : params.startTime,
    requested_end_time: params.is24Hours ? '23:59' : params.endTime,
    requested_is_24_hours: params.is24Hours,
    request_type: params.requestType || 'shift_change',
    target_dates: params.targetDates && params.targetDates.length > 0 ? params.targetDates : null,
    reason: params.reason?.trim() || null,
    status: 'pending',
  };
  let { error } = await (supabase as any).from('clinic_shift_change_requests').insert(insertPayload);
  if (error && String(error.message || '').toLowerCase().includes('request_type')) {
    delete insertPayload.request_type;
    delete insertPayload.target_dates;
    const retry = await (supabase as any).from('clinic_shift_change_requests').insert(insertPayload);
    error = retry.error;
  }
  if (error) throw error;

  if (params.clinicOwnerId) {
    try {
      const timing = params.is24Hours
        ? '24/7'
        : `${formatSlotDisplay(params.startTime)} - ${formatSlotDisplay(params.endTime)}`;
      const msgBody = `${params.requesterName} (${params.requesterRole}) requested ${DAY_NAMES[params.dayOfWeek]} shift change to ${timing}.`;
      await (supabase as any).from('notifications').insert({
        user_id: params.clinicOwnerId,
        clinic_id: params.clinicId,
        title: `Shift Change Approval Needed`,
        message: msgBody,
        type: 'shift_approval',
        is_read: false,
      });
      void sendWebPushToUsers({
        userIds: [params.clinicOwnerId],
        title: 'Shift Change Approval Needed',
        body: msgBody,
        tag: `prescripto-shift-${params.clinicId}`,
      });
    } catch {}
  }
}

export async function reviewShiftChangeRequest(params: {
  request: ShiftChangeRequest;
  decision: 'approved' | 'rejected';
  reviewerId?: string;
}): Promise<void> {
  const { request, decision, reviewerId } = params;
  const { error } = await (supabase as any)
    .from('clinic_shift_change_requests')
    .update({
      status: decision,
      reviewed_by: reviewerId || null,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', request.id);
  if (error) throw error;

  const isLeaveOrPermission =
    request.request_type === 'leave' ||
    request.request_type === 'permission' ||
    /^\[(LEAVE|PERMISSION)\b/i.test(request.reason || '');

  if (decision === 'approved' && !isLeaveOrPermission) {
    await upsertStaffSchedule(
      {
        clinic_id: request.clinic_id,
        user_id: request.user_id,
        staff_name: request.requester_name,
        staff_role: (request.requester_role === 'owner' || request.requester_role === 'staff'
          ? request.requester_role
          : 'doctor') as 'owner' | 'doctor' | 'staff',
        day_of_week: request.day_of_week,
        start_time: request.requested_start_time,
        end_time: request.requested_end_time,
        is_24_hours: request.requested_is_24_hours,
        slot_duration_mins: 15,
        is_active: true,
      },
      reviewerId
    );
  }
}

export async function fetchClinicAppointments(
  clinicId?: string,
  dateStr?: string
): Promise<ClinicAppointment[]> {
  if (!clinicId) return [];
  let q = (supabase as any)
    .from('appointments')
    .select('*')
    .eq('clinic_id', clinicId)
    .order('appointment_date', { ascending: true })
    .order('slot_time', { ascending: true })
    .limit(200);

  if (dateStr) {
    q = q.eq('appointment_date', dateStr);
  }

  const { data, error } = await q;
  if (error) {
    if (isAppointmentSchemaMissing(error)) return [];
    throw error;
  }
  return data || [];
}

export async function createStaffAppointment(params: {
  clinicId: string;
  patientId?: string | null;
  patientRegNo?: string | null;
  patientName: string;
  patientPhone: string;
  patientType: 'old' | 'new';
  doctorId: string;
  doctorName: string;
  appointmentDate: string;
  slotTime: string;
  bookingSource: 'walk_in' | 'phone';
  bookedViaQr?: boolean;
  notes?: string;
  createdBy?: string | null;
}): Promise<ClinicAppointment> {
  const { data, error } = await (supabase as any)
    .from('appointments')
    .insert({
      clinic_id: params.clinicId,
      patient_id: params.patientId || null,
      patient_reg_no: params.patientRegNo || null,
      patient_name: params.patientName.trim(),
      patient_phone: params.patientPhone.trim(),
      patient_type: params.patientType,
      doctor_id: params.doctorId,
      doctor_name: params.doctorName,
      appointment_date: params.appointmentDate,
      slot_time: params.slotTime,
      booking_source: params.bookingSource,
      booked_via_qr: Boolean(params.bookedViaQr),
      status: 'scheduled',
      notes: params.notes?.trim() || null,
      created_by: params.createdBy || null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateAppointmentStatus(
  appointmentId: string,
  status: ClinicAppointment['status'],
  visitId?: string | null,
  patientId?: string | null,
  cancellationReason?: string | null,
  existingNotes?: string | null
): Promise<void> {
  const updates: any = { status, updated_at: new Date().toISOString() };
  if (visitId !== undefined) updates.visit_id = visitId;
  if (patientId !== undefined) updates.patient_id = patientId;
  const cleanReason = cancellationReason?.trim() || null;
  if (cancellationReason !== undefined) {
    updates.cancellation_reason = cleanReason;
  }

  const { error } = await (supabase as any)
    .from('appointments')
    .update(updates)
    .eq('id', appointmentId);

  if (error) {
    const msg = String(error?.message || '').toLowerCase();
    const code = String(error?.code || '').toUpperCase();
    if (
      cancellationReason !== undefined &&
      (code === '42703' || code === 'PGRST204' || msg.includes('cancellation_reason'))
    ) {
      const fallbackUpdates: any = { status, updated_at: updates.updated_at };
      if (visitId !== undefined) fallbackUpdates.visit_id = visitId;
      if (patientId !== undefined) fallbackUpdates.patient_id = patientId;
      if (cleanReason) {
        const baseNotes = (existingNotes || '').split(CANCEL_NOTE_PREFIX)[0].trim();
        fallbackUpdates.notes = baseNotes
          ? `${baseNotes} ${CANCEL_NOTE_PREFIX} ${cleanReason}]`
          : `${CANCEL_NOTE_PREFIX} ${cleanReason}]`;
      }
      const { error: fallbackErr } = await (supabase as any)
        .from('appointments')
        .update(fallbackUpdates)
        .eq('id', appointmentId);
      if (fallbackErr) throw fallbackErr;
      return;
    }
    throw error;
  }
}
