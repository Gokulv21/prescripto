import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Sparkles,
  Stethoscope,
  User,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { resolveClinicLogoUrl } from '@/lib/clinicLogo';
import QrCameraScannerModal from '@/components/QrCameraScannerModal';
import {
  ClinicStaffSchedule,
  DAY_SHORT,
  extractRegIdFromQrPayload,
  formatSlotDisplay,
  generateTimeSlotsForSchedule,
  getAvailableDoctorsForTime,
  getAvailableSlotsForDoctor,
  getDayOfWeekFromDateStr,
  isDoctorOnApprovedLeave,
} from '@/lib/appointmentService';

interface SavedAppointmentRecord {
  id: string;
  patient_name: string;
  patient_phone: string;
  patient_reg_no?: string | null;
  doctor_id?: string;
  doctor_name: string;
  appointment_date: string;
  slot_time: string;
  booked_via_qr?: boolean;
  status: 'scheduled' | 'checked_in' | 'completed' | 'cancelled' | 'no_show';
  notes?: string | null;
  created_at?: string;
}

interface ClinicDoctorSummary {
  user_id: string;
  full_name: string;
  role: string;
  qualifications?: string | null;
}

export default function PublicBooking() {
  const { slug } = useParams();
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const localBookingsKey = slug ? `prescripto_public_appts_${slug}` : null;

  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [patientType, setPatientType] = useState<'old' | 'new'>('old');
  const [regNo, setRegNo] = useState('');
  const [bookedViaQr, setBookedViaQr] = useState(false);
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [notes, setNotes] = useState('');

  // Two-way availability mode: 'by_doctor' | 'by_time'
  const [pickMode, setPickMode] = useState<'by_doctor' | 'by_time'>('by_doctor');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [selectedTime, setSelectedTime] = useState('');

  const [scannerOpen, setScannerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Returning patient mail-style pass & lookup state
  const [lookupPhoneInput, setLookupPhoneInput] = useState('');
  const [showLookupBox, setShowLookupBox] = useState(false);
  const [showNewBookingForm, setShowNewBookingForm] = useState(true);
  const [cancelWarningAppt, setCancelWarningAppt] = useState<SavedAppointmentRecord | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const [storedMeta, setStoredMeta] = useState<{ ids: string[]; phone: string }>(() => {
    if (!localBookingsKey) return { ids: [], phone: '' };
    try {
      const parsed = JSON.parse(localStorage.getItem(localBookingsKey) || '{}');
      return {
        ids: Array.isArray(parsed?.ids) ? parsed.ids : [],
        phone: typeof parsed?.phone === 'string' ? parsed.phone : '',
      };
    } catch {
      return { ids: [], phone: '' };
    }
  });

  const { data: info, isLoading, refetch } = useQuery({
    queryKey: ['publicClinicBooking', slug, selectedDate],
    enabled: !!slug,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('get_public_clinic_booking_info', {
        p_slug: slug,
        p_date: selectedDate,
      });
      if (error) throw error;
      return data;
    },
  });

  const clinic = info?.found ? info.clinic : null;
  const clinicDoctors: ClinicDoctorSummary[] = info?.doctors || [];
  const schedules: ClinicStaffSchedule[] = info?.schedules || [];
  const bookedSlots: Array<{ doctor_id: string; slot_time: string }> = info?.booked_slots || [];
  const approvedOverrides = info?.approved_overrides || [];
  const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(null);

  const activeLookupPhone = (lookupPhoneInput.replace(/\D/g, '').length === 10
    ? lookupPhoneInput.replace(/\D/g, '')
    : storedMeta.phone) || '';

  const {
    data: patientAppointments = [],
    refetch: refetchMyAppointments,
    isFetching: loadingMyAppts,
  } = useQuery<SavedAppointmentRecord[]>({
    queryKey: ['publicPatientAppts', slug, activeLookupPhone, storedMeta.ids.join(',')],
    enabled: Boolean(slug && clinic && (activeLookupPhone.length === 10 || storedMeta.ids.length > 0)),
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('get_public_patient_appointments', {
        p_slug: slug,
        p_phone: activeLookupPhone || null,
        p_ids: storedMeta.ids.length > 0 ? storedMeta.ids : null,
      });
      if (error) return [];
      return Array.isArray(data) ? data : [];
    },
  });

  // Auto-open the mail-style appointment pass card if returning patient already has an active appointment
  const activePatientAppts = useMemo(
    () => patientAppointments.filter((a) => a.status === 'scheduled' || a.status === 'checked_in'),
    [patientAppointments]
  );

  useEffect(() => {
    if (activePatientAppts.length > 0) {
      setShowNewBookingForm(false);
    }
  }, [activePatientAppts.length]);

  useEffect(() => {
    let cancelled = false;
    if (!clinic?.id) {
      setClinicLogoUrl(null);
      return;
    }
    resolveClinicLogoUrl(clinic).then((url) => {
      if (!cancelled) setClinicLogoUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [clinic?.id]);

  // Realtime sync: reflect shift toggles, approved leave/permission, and bookings immediately
  useEffect(() => {
    if (!clinic?.id) return;
    let rtTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedRefetch = () => {
      if (rtTimer) clearTimeout(rtTimer);
      rtTimer = setTimeout(() => {
        refetch();
        if (activeLookupPhone.length === 10 || storedMeta.ids.length > 0) {
          refetchMyAppointments();
        }
      }, 500);
    };
    const ch = supabase
      .channel(`public-booking-rt-${clinic.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: `clinic_id=eq.${clinic.id}` }, debouncedRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clinic_staff_schedules', filter: `clinic_id=eq.${clinic.id}` }, debouncedRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clinic_shift_change_requests', filter: `clinic_id=eq.${clinic.id}` }, debouncedRefetch)
      .subscribe();
    return () => {
      if (rtTimer) clearTimeout(rtTimer);
      supabase.removeChannel(ch);
    };
  }, [clinic?.id, refetch, refetchMyAppointments, activeLookupPhone, storedMeta.ids.length]);

  const dow = getDayOfWeekFromDateStr(selectedDate);

  const doctorsForDay = useMemo(() => {
    const map = new Map<string, { user_id: string; staff_name: string }>();
    schedules
      .filter((s) => s.day_of_week === dow && s.is_active && !isDoctorOnApprovedLeave(approvedOverrides, s.user_id, selectedDate))
      .forEach((s) => {
        if (!map.has(s.user_id)) {
          map.set(s.user_id, { user_id: s.user_id, staff_name: s.staff_name });
        }
      });
    return Array.from(map.values());
  }, [schedules, dow, approvedOverrides, selectedDate]);

  // Weekly available days map across all clinic doctors so patient sees exact schedule even on off days
  const weeklyDaysByDoctor = useMemo(() => {
    const map = new Map<string, { name: string; days: number[] }>();
    schedules
      .filter((s) => s.is_active)
      .forEach((s) => {
        const entry = map.get(s.user_id) || { name: s.staff_name, days: [] };
        if (!entry.days.includes(s.day_of_week)) entry.days.push(s.day_of_week);
        map.set(s.user_id, entry);
      });
    return Array.from(map.values()).map((v) => ({
      ...v,
      days: v.days.slice().sort((a, b) => a - b),
    }));
  }, [schedules]);

  const effectiveDoctorId =
    selectedDoctorId && doctorsForDay.some((d) => d.user_id === selectedDoctorId)
      ? selectedDoctorId
      : doctorsForDay[0]?.user_id || '';

  const slotsForSelectedDoctor = useMemo(() => {
    if (!effectiveDoctorId) return { allSlots: [], bookedSet: new Set<string>(), freeSlots: [] };
    return getAvailableSlotsForDoctor({
      schedules,
      bookedSlots,
      doctorId: effectiveDoctorId,
      dateStr: selectedDate,
      approvedOverrides,
    });
  }, [schedules, bookedSlots, effectiveDoctorId, selectedDate, approvedOverrides]);

  const allTimesForDay = useMemo(() => {
    const set = new Set<string>();
    schedules
      .filter((s) => s.day_of_week === dow && s.is_active && !isDoctorOnApprovedLeave(approvedOverrides, s.user_id, selectedDate))
      .forEach((s) => {
        generateTimeSlotsForSchedule(s).forEach((t) => set.add(t));
      });
    return Array.from(set).sort();
  }, [schedules, dow, approvedOverrides, selectedDate]);

  const doctorsAtSelectedTime = useMemo(() => {
    if (!selectedTime) return [];
    return getAvailableDoctorsForTime({
      schedules,
      bookedSlots,
      dateStr: selectedDate,
      targetTime: selectedTime,
      approvedOverrides,
    });
  }, [schedules, bookedSlots, selectedDate, selectedTime, approvedOverrides]);

  const saveLocalBookingRef = (apptId: string, phone: string) => {
    if (!localBookingsKey || !apptId) return;
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    setStoredMeta((prev) => {
      const nextIds = Array.from(new Set([apptId, ...prev.ids])).slice(0, 10);
      const next = { ids: nextIds, phone: cleanPhone || prev.phone };
      try {
        localStorage.setItem(localBookingsKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug || !clinic) return;
    if (!patientName.trim() || !patientPhone.trim()) {
      toast.error('Please enter your name and mobile number');
      return;
    }

    const docId = pickMode === 'by_doctor' ? effectiveDoctorId : selectedDoctorId;
    const docName =
      doctorsForDay.find((d) => d.user_id === docId)?.staff_name || 'Doctor';

    if (!docId || !selectedTime) {
      toast.error('Please select both a doctor and a time slot');
      return;
    }

    setSubmitting(true);
    try {
      const { data, error } = await (supabase as any).rpc('create_public_appointment', {
        p_slug: slug,
        p_patient_name: patientName.trim(),
        p_patient_phone: patientPhone.trim(),
        p_patient_type: patientType,
        p_patient_reg_no: patientType === 'old' ? regNo.trim() : null,
        p_doctor_id: docId,
        p_doctor_name: docName,
        p_appointment_date: selectedDate,
        p_slot_time: selectedTime,
        p_booked_via_qr: bookedViaQr,
        p_notes: notes.trim() || null,
      });
      if (error) throw error;

      if (data?.id) {
        saveLocalBookingRef(data.id, patientPhone.trim());
      }
      setSelectedTime('');
      setNotes('');
      setShowNewBookingForm(false);
      toast.success('Appointment confirmed!');
      await Promise.all([refetch(), refetchMyAppointments()]);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('duplicate')) {
        toast.error('That slot was just booked. Please pick another time.');
        refetch();
      } else {
        toast.error(msg || 'Could not book appointment');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmCancelAppointment = async () => {
    if (!slug || !cancelWarningAppt) return;
    setCancelling(true);
    try {
      const { error } = await (supabase as any).rpc('cancel_public_appointment', {
        p_slug: slug,
        p_appointment_id: cancelWarningAppt.id,
        p_phone: cancelWarningAppt.patient_phone || activeLookupPhone || null,
      });
      if (error) throw error;
      toast.success('Appointment cancelled & clinic notified.');
      setCancelWarningAppt(null);
      await Promise.all([refetch(), refetchMyAppointments()]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not cancel appointment');
    } finally {
      setCancelling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <p className="text-xs font-bold uppercase tracking-widest text-slate-500">
          Loading Clinic Schedule...
        </p>
      </div>
    );
  }

  if (!clinic) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center">
        <Card className="max-w-sm w-full rounded-3xl p-8 space-y-3">
          <Building2 className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-xl font-black">Clinic Booking Unavailable</h1>
          <p className="text-xs text-muted-foreground">
            This clinic link is invalid or online booking is currently unavailable.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-50/90 via-white to-blue-50/80 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 py-6 px-4 font-jakarta-sans">
      <div className="max-w-xl mx-auto space-y-5">
        {/* Clinic Header (iOS Liquid Glass + Clinic Details + Doctors Summary) */}
        <Card className="rounded-[1.75rem] border border-slate-900/[0.06] dark:border-slate-800/80 bg-white/75 dark:bg-slate-900/65 backdrop-blur-2xl shadow-[0_8px_32px_rgba(15,23,42,0.06)]">
          <CardContent className="p-5 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70 shadow-xs flex items-center justify-center shrink-0 overflow-hidden p-1.5">
                  {clinicLogoUrl ? (
                    <img src={clinicLogoUrl} alt={clinic.name} className="w-full h-full object-contain" />
                  ) : (
                    <Building2 className="w-6 h-6 text-blue-600" />
                  )}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <h1 className="text-lg sm:text-xl font-black text-foreground truncate">{clinic.name}</h1>
                  {clinic.address && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1 break-words">
                      <MapPin className="w-3 h-3 shrink-0 text-blue-600" />
                      <span>{clinic.address}</span>
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5">
                    {clinic.phone && (
                      <a
                        href={`tel:${clinic.phone}`}
                        className="text-[11px] font-bold text-blue-600 hover:underline inline-flex items-center gap-1"
                      >
                        <Phone className="w-3 h-3" /> {clinic.phone}
                      </a>
                    )}
                    <span className="text-[11px] font-bold text-emerald-600">
                      Online Appointment Booking
                    </span>
                  </div>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowLookupBox((v) => !v)}
                className="rounded-full h-8 px-3 text-[11px] font-bold gap-1 shrink-0"
              >
                <Mail className="w-3.5 h-3.5 text-blue-600" />
                My Booking
              </Button>
            </div>

            {/* Registered Doctors & Weekly Shift Days */}
            {(clinicDoctors.length > 0 || weeklyDaysByDoctor.length > 0) && (
              <div className="pt-2.5 border-t border-border/60 flex flex-wrap gap-1.5">
                {clinicDoctors.map((doc) => {
                  const docDays = Array.from(
                    new Set(schedules.filter((s) => s.user_id === doc.user_id && s.is_active).map((s) => s.day_of_week))
                  ).sort((a, b) => a - b);
                  return (
                    <div
                      key={doc.user_id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/8 dark:bg-blue-500/15 border border-blue-500/20 text-[11px]"
                    >
                      <Stethoscope className="w-3 h-3 text-blue-600 shrink-0" />
                      <span className="font-bold text-foreground">{doc.full_name}</span>
                      {doc.qualifications && (
                        <span className="text-[10px] text-muted-foreground">({doc.qualifications})</span>
                      )}
                      {docDays.length > 0 && (
                        <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                          · {docDays.length === 7 ? 'Daily' : docDays.map((d) => DAY_SHORT[d]).join(', ')}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quick Mobile Lookup for Patients on Any Device */}
            {showLookupBox && (
              <div className="pt-2.5 border-t border-border/60 flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    type="tel"
                    value={lookupPhoneInput}
                    onChange={(e) => setLookupPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="Enter 10-digit mobile to view / cancel booking..."
                    className="h-9 pl-8 rounded-full text-xs"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={loadingMyAppts || lookupPhoneInput.replace(/\D/g, '').length < 10}
                  onClick={() => {
                    setShowNewBookingForm(false);
                    refetchMyAppointments();
                  }}
                  className="h-9 rounded-full px-4 text-xs font-bold"
                >
                  {loadingMyAppts ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
                  Find Booking
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Email-Style Appointment Pass Cards (Shown automatically when rescanning QR or after booking) */}
        {patientAppointments.length > 0 && !showNewBookingForm && (
          <div className="space-y-4">
            {patientAppointments.map((appt) => {
              const isCancelled = appt.status === 'cancelled';
              const isCheckedIn = appt.status === 'checked_in';
              return (
                <Card
                  key={appt.id}
                  className="rounded-[1.75rem] border border-slate-900/[0.08] dark:border-white/[0.08] bg-white/85 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_14px_40px_-12px_rgba(15,23,42,0.16)] overflow-hidden"
                >
                  {/* Email-style Header Strip */}
                  <div
                    className={cn(
                      'px-5 py-3.5 border-b flex items-center justify-between gap-2',
                      isCancelled
                        ? 'bg-rose-500/10 border-rose-500/20'
                        : 'bg-emerald-500/10 border-emerald-500/20'
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={cn(
                          'w-8 h-8 rounded-full flex items-center justify-center shrink-0',
                          isCancelled
                            ? 'bg-rose-500/15 text-rose-600'
                            : 'bg-emerald-500/15 text-emerald-600'
                        )}
                      >
                        {isCancelled ? <XCircle className="w-4 h-4" /> : <Mail className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                          From: {clinic.name}
                        </p>
                        <p className="text-xs font-black text-foreground truncate">
                          Subject: Appointment {isCancelled ? 'Cancelled' : 'Confirmation'} · {appt.doctor_name}
                        </p>
                      </div>
                    </div>
                    <Badge
                      className={cn(
                        'rounded-full text-[10px] font-black uppercase px-2.5 py-0.5 border-none shrink-0',
                        isCancelled
                          ? 'bg-rose-600 text-white'
                          : isCheckedIn
                            ? 'bg-blue-600 text-white'
                            : 'bg-emerald-600 text-white'
                      )}
                    >
                      {isCancelled ? 'Cancelled' : isCheckedIn ? 'Checked In' : 'Confirmed'}
                    </Badge>
                  </div>

                  {/* Email-style Body Details */}
                  <CardContent className="p-5 space-y-4">
                    <div className="space-y-1">
                      <p className="text-sm font-black text-foreground">
                        Hello {appt.patient_name},
                      </p>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {isCancelled
                          ? 'This appointment has been cancelled. You can book a fresh slot anytime below.'
                          : 'Your clinic appointment slot is reserved. Please arrive 10 minutes early and show this pass at reception.'}
                      </p>
                    </div>

                    <div className="rounded-2xl bg-muted/50 border border-border/70 p-4 space-y-2.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground font-semibold">Doctor</span>
                        <span className="font-black text-foreground">{appt.doctor_name}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground font-semibold">Date</span>
                        <span className="font-bold text-foreground">{appt.appointment_date}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground font-semibold">Time Slot</span>
                        <span className="font-black text-blue-600 dark:text-blue-400">
                          {formatSlotDisplay(appt.slot_time)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground font-semibold">Mobile</span>
                        <span className="font-bold text-foreground">{appt.patient_phone}</span>
                      </div>
                      {appt.patient_reg_no && (
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground font-semibold">Reg ID</span>
                          <span className="font-mono font-bold text-emerald-600">{appt.patient_reg_no}</span>
                        </div>
                      )}
                      {appt.notes && (
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground font-semibold">Reason</span>
                          <span className="font-medium text-foreground text-right">{appt.notes}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2.5 pt-1">
                      {(appt.status === 'scheduled' || appt.status === 'checked_in') && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setCancelWarningAppt(appt)}
                          className="rounded-full font-bold text-xs text-rose-600 border-rose-300/70 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex-1"
                        >
                          Cancel Appointment
                        </Button>
                      )}
                      <Button
                        type="button"
                        onClick={() => {
                          setShowNewBookingForm(true);
                          setSelectedTime('');
                        }}
                        className="rounded-full font-black text-xs bg-blue-600 hover:bg-blue-700 text-white gap-1.5 flex-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Book Another Appointment
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {/* Booking Form (Shown cleanly on first visit or when user taps "Book Another Appointment") */}
        {(showNewBookingForm || patientAppointments.length === 0) && (
          <>
            {activePatientAppts.length > 0 && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowNewBookingForm(false)}
                  className="rounded-full text-xs font-bold gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5 text-emerald-600" />
                  View My Confirmed Appointment ({activePatientAppts.length})
                </Button>
              </div>
            )}

            <form onSubmit={handleBook} className="space-y-5">
              {/* Step 1: Old vs New Patient + QR Recommendation */}
              <Card className="rounded-[1.75rem] border border-slate-900/[0.06] dark:border-slate-800/80 bg-white/75 dark:bg-slate-900/65 backdrop-blur-2xl shadow-[0_8px_32px_rgba(15,23,42,0.06)]">
                <CardContent className="p-5 space-y-4">
                  <Label className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                    1. Patient Type
                  </Label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPatientType('old')}
                      className={cn(
                        'p-3 rounded-2xl border text-left transition-all',
                        patientType === 'old'
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-600'
                          : 'border-border hover:bg-muted/40'
                      )}
                    >
                      <p className="text-xs font-black flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-blue-600" /> Old Patient
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Visited before</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPatientType('new');
                        setBookedViaQr(false);
                        setRegNo('');
                      }}
                      className={cn(
                        'p-3 rounded-2xl border text-left transition-all',
                        patientType === 'new'
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-blue-600'
                          : 'border-border hover:bg-muted/40'
                      )}
                    >
                      <p className="text-xs font-black flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-emerald-600" /> New Patient
                      </p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">First time visit</p>
                    </button>
                  </div>

                  {patientType === 'old' && (
                    <div className="rounded-2xl border border-sky-200/70 dark:border-sky-800/50 bg-sky-50/70 dark:bg-sky-950/25 backdrop-blur-xl p-4 space-y-3 shadow-2xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-sky-600" /> Recommended: Scan Previous Prescription QR
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            Scanning your old prescription QR lets reception send you straight to Vitals on arrival.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setScannerOpen(true)}
                          className="rounded-full gap-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 text-white shadow-sm"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          {bookedViaQr ? 'QR Linked ✓ (Rescan)' : 'Scan Old Rx QR'}
                        </Button>
                        {regNo && (
                          <span className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                            Reg ID: {regNo}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Patient Name *</Label>
                      <Input
                        value={patientName}
                        onChange={(e) => setPatientName(e.target.value)}
                        placeholder="Full name"
                        className="h-10 rounded-xl"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Mobile Number *</Label>
                      <Input
                        type="tel"
                        value={patientPhone}
                        onChange={(e) => setPatientPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        placeholder="10-digit mobile"
                        className="h-10 rounded-xl"
                        required
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Step 2: Date & Two-Way Doctor/Time Availability */}
              <Card className="rounded-[1.75rem] border border-slate-900/[0.06] dark:border-slate-800/80 bg-white/75 dark:bg-slate-900/65 backdrop-blur-2xl shadow-[0_8px_32px_rgba(15,23,42,0.06)]">
                <CardContent className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-primary" /> 2. Select Date &amp; Availability
                    </Label>
                    <Input
                      type="date"
                      min={todayStr}
                      value={selectedDate}
                      onChange={(e) => {
                        setSelectedDate(e.target.value);
                        setSelectedTime('');
                      }}
                      className="w-auto h-9 rounded-xl text-xs font-bold"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        setPickMode('by_doctor');
                        setSelectedTime('');
                      }}
                      className={cn(
                        'py-2 rounded-full text-xs font-bold transition-all',
                        pickMode === 'by_doctor'
                          ? 'bg-white dark:bg-slate-800 text-foreground shadow-xs'
                          : 'text-muted-foreground'
                      )}
                    >
                      Pick Doctor → Free Slots
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPickMode('by_time');
                        setSelectedTime('');
                        setSelectedDoctorId('');
                      }}
                      className={cn(
                        'py-2 rounded-full text-xs font-bold transition-all',
                        pickMode === 'by_time'
                          ? 'bg-white dark:bg-slate-800 text-foreground shadow-xs'
                          : 'text-muted-foreground'
                      )}
                    >
                      Pick Time → Free Doctors
                    </button>
                  </div>

                  {doctorsForDay.length === 0 ? (
                    <div className="text-center py-6 px-3 space-y-2 rounded-2xl bg-muted/30 border border-border/50">
                      <Clock className="w-6 h-6 mx-auto text-muted-foreground/60" />
                      <p className="text-xs font-bold text-foreground">
                        No open doctor slots on {selectedDate} ({DAY_SHORT[dow]}).
                      </p>
                      {weeklyDaysByDoctor.length > 0 ? (
                        <p className="text-[11px] text-muted-foreground">
                          Try selecting another date — available schedule days are shown under the clinic header above.
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          Doctor shifts haven&apos;t been published yet. Please contact clinic reception{clinic.phone ? ` (${clinic.phone})` : ''}.
                        </p>
                      )}
                    </div>
                  ) : pickMode === 'by_doctor' ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap gap-2">
                        {doctorsForDay.map((d) => (
                          <button
                            key={d.user_id}
                            type="button"
                            onClick={() => {
                              setSelectedDoctorId(d.user_id);
                              setSelectedTime('');
                            }}
                            className={cn(
                              'px-3.5 py-2 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-all',
                              effectiveDoctorId === d.user_id
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-background border-border hover:bg-muted/50'
                            )}
                          >
                            <Stethoscope className="w-3.5 h-3.5" /> {d.staff_name}
                          </button>
                        ))}
                      </div>

                      <div className="space-y-2">
                        <Label className="text-[11px] font-bold text-muted-foreground">
                          Available Slots ({slotsForSelectedDoctor.freeSlots.length} open)
                        </Label>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-1">
                          {slotsForSelectedDoctor.allSlots.map((slot) => {
                            const isBooked = slotsForSelectedDoctor.bookedSet.has(slot);
                            return (
                              <button
                                key={slot}
                                type="button"
                                disabled={isBooked}
                                onClick={() => setSelectedTime(slot)}
                                className={cn(
                                  'py-2 px-2 rounded-full border text-xs font-bold transition-all',
                                  isBooked
                                    ? 'bg-muted/50 text-muted-foreground/40 border-border/40 line-through cursor-not-allowed'
                                    : selectedTime === slot
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-background border-border hover:border-blue-500'
                                )}
                              >
                                {formatSlotDisplay(slot)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label className="text-[11px] font-bold text-muted-foreground">
                          Select Preferred Time
                        </Label>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-44 overflow-y-auto pr-1">
                          {allTimesForDay.map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => {
                                setSelectedTime(t);
                                setSelectedDoctorId('');
                              }}
                              className={cn(
                                'py-2 px-2 rounded-full border text-xs font-bold transition-all',
                                selectedTime === t
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-background border-border hover:border-blue-500'
                              )}
                            >
                              {formatSlotDisplay(t)}
                            </button>
                          ))}
                        </div>
                      </div>

                      {selectedTime && (
                        <div className="space-y-2">
                          <Label className="text-[11px] font-bold text-muted-foreground">
                            Doctors Available at {formatSlotDisplay(selectedTime)}
                          </Label>
                          <div className="flex flex-wrap gap-2">
                            {doctorsAtSelectedTime.map((doc) => (
                              <button
                                key={doc.user_id}
                                type="button"
                                disabled={doc.isBooked}
                                onClick={() => setSelectedDoctorId(doc.user_id)}
                                className={cn(
                                  'px-3.5 py-2 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-all',
                                  doc.isBooked
                                    ? 'bg-muted/50 text-muted-foreground/50 line-through cursor-not-allowed'
                                    : selectedDoctorId === doc.user_id
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-background border-border hover:border-emerald-500'
                                )}
                              >
                                <Stethoscope className="w-3.5 h-3.5" />
                                {doc.staff_name} {doc.isBooked ? '(Booked)' : ''}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-1 pt-2">
                    <Label className="text-xs font-bold">Reason / Notes (Optional)</Label>
                    <Input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Fever, follow-up, blood pressure check..."
                      className="h-10 rounded-xl"
                    />
                  </div>
                </CardContent>
              </Card>

              <Button
                type="submit"
                disabled={submitting || !selectedTime}
                className="w-full h-12 rounded-full bg-blue-600 hover:bg-blue-700 text-white font-black text-sm shadow-lg"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                Confirm Appointment
              </Button>
            </form>
          </>
        )}
      </div>

      {/* Patient Cancellation Warning Confirmation Overlay */}
      <Dialog open={Boolean(cancelWarningAppt)} onOpenChange={(open) => !open && !cancelling && setCancelWarningAppt(null)}>
        <DialogContent className="max-w-md w-[94vw] rounded-[28px] border border-slate-900/[0.08] dark:border-white/[0.08] bg-white/85 dark:bg-slate-900/85 backdrop-blur-2xl shadow-2xl p-6">
          {cancelWarningAppt && (
            <>
              <DialogHeader className="space-y-2.5 text-left">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  </div>
                  <div>
                    <DialogTitle className="text-base font-black text-foreground">
                      Cancel Your Appointment?
                    </DialogTitle>
                    <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                      {cancelWarningAppt.doctor_name} · {formatSlotDisplay(cancelWarningAppt.slot_time)}
                    </p>
                  </div>
                </div>
                <DialogDescription className="text-xs sm:text-sm text-muted-foreground leading-relaxed pt-1">
                  Warning: Are you sure you want to cancel your appointment on <strong>{cancelWarningAppt.appointment_date}</strong>? Your reserved slot will be released immediately and the clinic team will be notified.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="flex flex-row gap-2.5 sm:justify-end pt-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={cancelling}
                  onClick={() => setCancelWarningAppt(null)}
                  className="rounded-full font-bold text-xs flex-1 sm:flex-none"
                >
                  Keep Appointment
                </Button>
                <Button
                  type="button"
                  disabled={cancelling}
                  onClick={handleConfirmCancelAppointment}
                  className="rounded-full font-black text-xs flex-1 sm:flex-none bg-rose-600 hover:bg-rose-700 text-white"
                >
                  {cancelling && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                  Yes, Cancel Slot
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <QrCameraScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onScan={(raw) => {
          const parsed = extractRegIdFromQrPayload(raw);
          if (parsed) {
            setRegNo(parsed);
            setBookedViaQr(true);
            toast.success(`Prescription QR linked (${parsed})!`);
          }
        }}
      />
    </div>
  );
}
