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

export interface PublicBookingDemographics {
  title?: string;
  age?: string;
  ageUnit?: 'years' | 'months' | 'days';
  sex?: string;
}

const CANCEL_NOTE_PREFIX = '[Clinic Cancel Note:';
const DEMOGRAPHICS_NOTE_PREFIX = '[Demographics:';

export function encodeAppointmentNotesWithDemographics(
  notes?: string | null,
  demographics?: PublicBookingDemographics | null
): string | null {
  const cleanNotes = (notes || '').trim();
  const title = (demographics?.title || '').trim();
  const age = (demographics?.age || '').trim();
  const ageUnit = demographics?.ageUnit || 'years';
  const sex = (demographics?.sex || '').trim();

  if (!title && !age && !sex) {
    return cleanNotes || null;
  }

  const parts = [
    title ? `Title=${title}` : '',
    age ? `Age=${age}` : '',
    age ? `Unit=${ageUnit}` : '',
    sex ? `Sex=${sex}` : '',
  ].filter(Boolean);

  const metaTag = `${DEMOGRAPHICS_NOTE_PREFIX} ${parts.join('|')}]`;
  return cleanNotes ? `${cleanNotes} ${metaTag}` : metaTag;
}

export function splitAppointmentNotes(appt?: {
  notes?: string | null;
  cancellation_reason?: string | null;
}): {
  visitNotes: string | null;
  cancellationReason: string | null;
  demographics: PublicBookingDemographics | null;
} {
  const directReason = appt?.cancellation_reason?.trim() || '';
  let workingNotes = appt?.notes?.trim() || '';

  let parsedFallback = '';
  const cancelIdx = workingNotes.indexOf(CANCEL_NOTE_PREFIX);
  if (cancelIdx !== -1) {
    const before = workingNotes.slice(0, cancelIdx).trim();
    const after = workingNotes.slice(cancelIdx + CANCEL_NOTE_PREFIX.length);
    const closeIdx = after.indexOf(']');
    parsedFallback = (closeIdx !== -1 ? after.slice(0, closeIdx) : after).trim();
    const trailing = closeIdx !== -1 ? after.slice(closeIdx + 1).trim() : '';
    workingNotes = [before, trailing].filter(Boolean).join(' ').trim();
  }

  let demographics: PublicBookingDemographics | null = null;
  const demoIdx = workingNotes.indexOf(DEMOGRAPHICS_NOTE_PREFIX);
  if (demoIdx !== -1) {
    const before = workingNotes.slice(0, demoIdx).trim();
    const after = workingNotes.slice(demoIdx + DEMOGRAPHICS_NOTE_PREFIX.length);
    const closeIdx = after.indexOf(']');
    const rawMeta = (closeIdx !== -1 ? after.slice(0, closeIdx) : after).trim();
    const trailing = closeIdx !== -1 ? after.slice(closeIdx + 1).trim() : '';
    workingNotes = [before, trailing].filter(Boolean).join(' ').trim();

    const parsedDemo: PublicBookingDemographics = {};
    for (const seg of rawMeta.split('|')) {
      const eq = seg.indexOf('=');
      if (eq === -1) continue;
      const k = seg.slice(0, eq).trim().toLowerCase();
      const v = seg.slice(eq + 1).trim();
      if (!v) continue;
      if (k === 'title') parsedDemo.title = v;
      else if (k === 'age') parsedDemo.age = v;
      else if (k === 'unit' && (v === 'years' || v === 'months' || v === 'days')) parsedDemo.ageUnit = v;
      else if (k === 'sex') parsedDemo.sex = v;
    }
    if (parsedDemo.title || parsedDemo.age || parsedDemo.sex) {
      demographics = parsedDemo;
    }
  }

  return {
    visitNotes: workingNotes || null,
    cancellationReason: directReason || parsedFallback || null,
    demographics,
  };
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/** Extracts YYYY-MM-DD from notification strings containing either YYYY-MM-DD or "DD Mon YYYY". */
export function extractAppointmentDateFromText(text?: string | null): string | null {
  if (!text) return null;
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const dmyMatch = text.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = MONTH_MAP[dmyMatch[2].slice(0, 3).toLowerCase()];
    const year = dmyMatch[3];
    if (month) return `${year}-${month}-${day}`;
  }
  return null;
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

type OverrideLike = Pick<
  ShiftChangeRequest,
  'user_id' | 'request_type' | 'requested_start_time' | 'requested_end_time' | 'target_dates'
> & { reason?: string | null; requested_is_24_hours?: boolean };

function parseReadableDMYToISO(dayStr: string, monStr: string, yearStr: string): string | null {
  const month = MONTH_MAP[monStr.slice(0, 3).toLowerCase()];
  if (!month) return null;
  return `${yearStr}-${month}-${dayStr.padStart(2, '0')}`;
}

/** Fallback date extractor from formatted shift/leave reason like "[LEAVE · 31 Dec 2026 – 02 Jan 2027]" or "[LEAVE · 31 Dec 2026, 02 Jan 2027]". */
function extractTargetDatesFromReason(reason?: string | null): string[] {
  if (!reason) return [];
  const bracketMatch = reason.match(/^\[(?:LEAVE|PERMISSION|SHIFT CHANGE)\s*·\s*([^\]]+)\]/i);
  if (!bracketMatch) return [];
  const body = bracketMatch[1].trim();

  // Range format: "31 Dec 2026 – 02 Jan 2027" (supports en-dash or hyphen)
  const rangeMatch = body.match(
    /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})\s*[–-]\s*(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/
  );
  if (rangeMatch) {
    const startIso = parseReadableDMYToISO(rangeMatch[1], rangeMatch[2], rangeMatch[3]);
    const endIso = parseReadableDMYToISO(rangeMatch[4], rangeMatch[5], rangeMatch[6]);
    if (startIso && endIso) {
      const out: string[] = [];
      const cur = new Date(`${startIso}T00:00:00`);
      const end = new Date(`${endIso}T00:00:00`);
      for (; cur <= end && out.length < 120; cur.setDate(cur.getDate() + 1)) {
        const y = cur.getFullYear();
        const m = String(cur.getMonth() + 1).padStart(2, '0');
        const d = String(cur.getDate()).padStart(2, '0');
        out.push(`${y}-${m}-${d}`);
      }
      return out;
    }
  }

  // Comma-separated or single date format
  const results: string[] = [];
  const dateRegex = /(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/g;
  let m: RegExpExecArray | null;
  while ((m = dateRegex.exec(body)) !== null) {
    const iso = parseReadableDMYToISO(m[1], m[2], m[3]);
    if (iso) results.push(iso);
  }
  return results;
}

function matchesOverrideDate(o: { target_dates?: string[] | null; reason?: string | null }, dateStr: string): boolean {
  const target = dateStr.trim().slice(0, 10);
  if (Array.isArray(o.target_dates) && o.target_dates.length > 0) {
    return o.target_dates.some((d) => String(d).trim().slice(0, 10) === target);
  }
  const fallbackDates = extractTargetDatesFromReason(o.reason);
  return fallbackDates.includes(target);
}

function isLeaveOverride(o: { request_type?: string | null; reason?: string | null }): boolean {
  return o.request_type === 'leave' || /^\[LEAVE\b/i.test(o.reason || '');
}

function isPermissionOverride(o: { request_type?: string | null; reason?: string | null }): boolean {
  return o.request_type === 'permission' || /^\[PERMISSION\b/i.test(o.reason || '');
}

function isDateShiftChangeOverride(o: { request_type?: string | null; reason?: string | null }): boolean {
  return o.request_type === 'shift_change' || /^\[SHIFT CHANGE\b/i.test(o.reason || '');
}

function isTimeInRange(slotM: number, startHHMM: string, endHHMM: string): boolean {
  const s = parseMinutes(startHHMM);
  const e = parseMinutes(endHHMM);
  return e > s ? slotM >= s && slotM < e : slotM >= s || slotM < e;
}

function isDoctorBlockedAtSlot(
  overrides: OverrideLike[] | undefined,
  doctorId: string,
  dateStr: string,
  slotHHMM?: string
): { onLeave: boolean; slotBlocked: boolean } {
  if (!overrides || overrides.length === 0) return { onLeave: false, slotBlocked: false };
  const matching = overrides.filter((o) => o.user_id === doctorId && matchesOverrideDate(o, dateStr));
  if (matching.some((o) => isLeaveOverride(o))) {
    return { onLeave: true, slotBlocked: true };
  }
  if (!slotHHMM) return { onLeave: false, slotBlocked: false };
  const slotM = parseMinutes(slotHHMM);

  // Blocked if slot falls inside an approved permission window
  const permBlocked = matching.some(
    (o) => isPermissionOverride(o) && isTimeInRange(slotM, o.requested_start_time, o.requested_end_time)
  );
  if (permBlocked) return { onLeave: false, slotBlocked: true };

  // If a date-specific shift_change is approved on dateStr, slots outside that approved window are blocked
  const dateShiftChanges = matching.filter((o) => isDateShiftChangeOverride(o));
  if (dateShiftChanges.length > 0) {
    const insideShift = dateShiftChanges.some(
      (o) => o.requested_is_24_hours || isTimeInRange(slotM, o.requested_start_time, o.requested_end_time)
    );
    if (!insideShift) return { onLeave: false, slotBlocked: true };
  }

  return { onLeave: false, slotBlocked: false };
}

export function isDoctorOnApprovedLeave(
  overrides: Array<Pick<ShiftChangeRequest, 'user_id' | 'request_type' | 'target_dates'> & { reason?: string | null }> | undefined,
  doctorId: string,
  dateStr: string
): boolean {
  return Boolean(
    overrides?.some(
      (o) =>
        o.user_id === doctorId &&
        isLeaveOverride(o) &&
        matchesOverrideDate(o, dateStr)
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

export function getAvailableTimesForDay(params: {
  schedules: ClinicStaffSchedule[];
  dateStr: string;
  approvedOverrides?: Array<
    Pick<
      ShiftChangeRequest,
      'user_id' | 'request_type' | 'requested_start_time' | 'requested_end_time' | 'target_dates'
    > & { reason?: string | null; requested_is_24_hours?: boolean }
  >;
}): string[] {
  const { schedules, dateStr, approvedOverrides } = params;
  const dow = getDayOfWeekFromDateStr(dateStr);
  const set = new Set<string>();
  schedules
    .filter(
      (s) =>
        s.day_of_week === dow &&
        s.is_active &&
        (s.staff_role === 'doctor' || s.staff_role === 'owner') &&
        !isDoctorOnApprovedLeave(approvedOverrides, s.user_id, dateStr)
    )
    .forEach((s) => {
      generateTimeSlotsForSchedule(s).forEach((t) => {
        if (!isDoctorBlockedAtSlot(approvedOverrides, s.user_id, dateStr, t).slotBlocked) {
          set.add(t);
        }
      });
    });
  return Array.from(set).sort();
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

const recentShiftNotifLocks = new Map<string, number>();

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
}): Promise<ShiftChangeRequest | null> {
  const reqType = params.requestType || 'shift_change';
  const lockKey = `${params.clinicId}:${params.userId}:${reqType}:${(params.targetDates || []).join(',')}`;
  const lastSent = recentShiftNotifLocks.get(lockKey) || 0;
  if (Date.now() - lastSent < 8000) {
    throw new Error('Request already submitted. Please wait a moment.');
  }
  recentShiftNotifLocks.set(lockKey, Date.now());

  const insertPayload: Record<string, any> = {
    clinic_id: params.clinicId,
    user_id: params.userId,
    requester_name: params.requesterName,
    requester_role: params.requesterRole,
    day_of_week: params.dayOfWeek,
    requested_start_time: params.is24Hours ? '00:00' : params.startTime,
    requested_end_time: params.is24Hours ? '23:59' : params.endTime,
    requested_is_24_hours: params.is24Hours,
    request_type: reqType,
    target_dates: params.targetDates && params.targetDates.length > 0 ? params.targetDates : null,
    reason: params.reason?.trim() || null,
    status: 'pending',
  };
  let { data: createdRow, error } = await (supabase as any)
    .from('clinic_shift_change_requests')
    .insert(insertPayload)
    .select('*')
    .single();
  if (error && String(error.message || '').toLowerCase().includes('request_type')) {
    delete insertPayload.request_type;
    delete insertPayload.target_dates;
    const retry = await (supabase as any)
      .from('clinic_shift_change_requests')
      .insert(insertPayload)
      .select('*')
      .single();
    createdRow = retry.data;
    error = retry.error;
  }
  if (error) {
    recentShiftNotifLocks.delete(lockKey);
    throw error;
  }

  if (params.clinicOwnerId && params.clinicOwnerId !== params.userId) {
    try {
      const datesSummary =
        params.targetDates && params.targetDates.length > 0
          ? params.targetDates.length === 1
            ? params.targetDates[0]
            : `${params.targetDates[0]} → ${params.targetDates[params.targetDates.length - 1]} (${params.targetDates.length}d)`
          : DAY_NAMES[params.dayOfWeek];
      const timing = params.is24Hours
        ? '24/7'
        : `${formatSlotDisplay(params.startTime)} - ${formatSlotDisplay(params.endTime)}`;
      const msgBody =
        reqType === 'leave'
          ? `${params.requesterName} (${params.requesterRole}) requested Leave for ${datesSummary}.`
          : reqType === 'permission'
            ? `${params.requesterName} (${params.requesterRole}) requested Permission on ${datesSummary} (${timing}).`
            : `${params.requesterName} (${params.requesterRole}) requested ${DAY_NAMES[params.dayOfWeek]} shift change (${timing}).`;

      // Guard against duplicate notification insert for the same owner + exact request within 60s
      const oneMinAgo = new Date(Date.now() - 60000).toISOString();
      const { data: existingNotif } = await (supabase as any)
        .from('notifications')
        .select('id')
        .eq('user_id', params.clinicOwnerId)
        .eq('clinic_id', params.clinicId)
        .eq('type', 'shift_approval')
        .eq('message', msgBody)
        .gte('created_at', oneMinAgo)
        .limit(1);

      if (!existingNotif || existingNotif.length === 0) {
        await (supabase as any).from('notifications').insert({
          user_id: params.clinicOwnerId,
          clinic_id: params.clinicId,
          title: 'Approval Needed',
          message: msgBody,
          type: 'shift_approval',
          is_read: false,
        });
        void sendWebPushToUsers({
          userIds: [params.clinicOwnerId],
          title: 'Approval Needed',
          body: msgBody,
          tag: `prescripto-shift-${createdRow?.id || params.clinicId}`,
        });
      }
    } catch { /* ignore */ }
  }

  return createdRow || null;
}

export async function reviewShiftChangeRequest(params: {
  request: ShiftChangeRequest;
  decision: 'approved' | 'rejected';
  reviewerId?: string;
  remarks?: string;
}): Promise<void> {
  const { request, decision, reviewerId, remarks } = params;
  const cleanRemarks = remarks?.trim() || '';
  const updatedReason =
    decision === 'rejected' && cleanRemarks
      ? `${(request.reason || '').replace(/\s*\[Owner Remarks:[^\]]*\]/gi, '').trim()} [Owner Remarks: ${cleanRemarks}]`.trim()
      : request.reason;

  const updatePayload: Record<string, any> = {
    status: decision,
    reviewed_by: reviewerId || null,
    reviewed_at: new Date().toISOString(),
  };
  if (decision === 'rejected' && cleanRemarks) {
    updatePayload.reason = updatedReason;
  }

  const { error } = await (supabase as any)
    .from('clinic_shift_change_requests')
    .update(updatePayload)
    .eq('id', request.id);
  if (error) throw error;

  const isLeave =
    request.request_type === 'leave' || /^\[LEAVE\b/i.test(request.reason || '');
  const isPermission =
    request.request_type === 'permission' || /^\[PERMISSION\b/i.test(request.reason || '');
  const isLeaveOrPermission = isLeave || isPermission;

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

  // Notify ONLY the requesting doctor/staff member of the Owner's decision
  if (request.user_id && request.user_id !== reviewerId) {
    try {
      const kindLabel = isLeave ? 'Leave' : isPermission ? 'Permission' : 'Shift Change';
      const datesSummary =
        Array.isArray(request.target_dates) && request.target_dates.length > 0
          ? request.target_dates.length === 1
            ? request.target_dates[0]
            : `${request.target_dates[0]} – ${request.target_dates[request.target_dates.length - 1]}`
          : DAY_NAMES[request.day_of_week];
      const title = `${kindLabel} ${decision === 'approved' ? 'Approved' : 'Rejected'}`;
      const body =
        decision === 'approved'
          ? `Your ${kindLabel.toLowerCase()} request (${datesSummary}) has been approved by Clinic Owner.`
          : `Your ${kindLabel.toLowerCase()} request (${datesSummary}) was declined.${cleanRemarks ? ` Remarks: ${cleanRemarks}` : ''}`;

      await (supabase as any).from('notifications').insert({
        user_id: request.user_id,
        clinic_id: request.clinic_id,
        title,
        message: body,
        type: 'shift_approval_result',
        is_read: false,
      });
      void sendWebPushToUsers({
        userIds: [request.user_id],
        title,
        body,
        tag: `prescripto-shift-decision-${request.id}`,
      });
    } catch { /* ignore */ }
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
  // Server-side/service guard: refuse to assign a doctor who has an approved leave on that date
  const { data: approvedLeaves } = await (supabase as any)
    .from('clinic_shift_change_requests')
    .select('user_id, request_type, requested_start_time, requested_end_time, target_dates, reason')
    .eq('clinic_id', params.clinicId)
    .eq('user_id', params.doctorId)
    .eq('status', 'approved');

  if (Array.isArray(approvedLeaves) && approvedLeaves.length > 0) {
    if (isDoctorOnApprovedLeave(approvedLeaves, params.doctorId, params.appointmentDate)) {
      throw new Error(`${params.doctorName} is on approved leave on ${params.appointmentDate}. Please pick another doctor or date.`);
    }
    if (isDoctorBlockedAtSlot(approvedLeaves, params.doctorId, params.appointmentDate, params.slotTime).slotBlocked) {
      throw new Error(`${params.doctorName} is unavailable at ${formatSlotDisplay(params.slotTime)} on ${params.appointmentDate}.`);
    }
  }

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
