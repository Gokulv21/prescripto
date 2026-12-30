import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  MapPin,
  Moon,
  Phone,
  Plus,
  Search,
  Sparkles,
  Stethoscope,
  Sun,
  Sunset,
  User,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SwipeableTabContent } from '@/components/ui/swipeable-tabs';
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
  encodeAppointmentNotesWithDemographics,
  extractRegIdFromQrPayload,
  formatSlotDisplay,
  getAvailableDoctorsForTime,
  getAvailableSlotsForDoctor,
  getAvailableTimesForDay,
  getDayOfWeekFromDateStr,
  isDoctorOnApprovedLeave,
  splitAppointmentNotes,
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
  cancellation_reason?: string | null;
  created_at?: string;
}

interface ClinicDoctorSummary {
  user_id: string;
  full_name: string;
  role: string;
  qualifications?: string | null;
}

const glassCardClass =
  'rounded-[28px] border border-white/70 dark:border-white/[0.08] bg-white/60 dark:bg-slate-900/55 backdrop-blur-2xl backdrop-saturate-200 shadow-[0_14px_40px_-12px_rgba(15,23,42,0.14),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_18px_48px_-12px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)]';

export default function PublicBooking() {
  const { slug } = useParams();
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const localBookingsKey = slug ? `prescripto_public_appts_${slug}` : null;

  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [patientType, setPatientType] = useState<'old' | 'new'>('old');
  const [regNo, setRegNo] = useState('');
  const [bookedViaQr, setBookedViaQr] = useState(false);
  const [patientTitle, setPatientTitle] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [patientAgeUnit, setPatientAgeUnit] = useState<'years' | 'months' | 'days'>('years');
  const [patientSex, setPatientSex] = useState('');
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

  const activeLookupPhone =
    (lookupPhoneInput.replace(/\D/g, '').length === 10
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
    if (clinic.photo_url) {
      setClinicLogoUrl(clinic.photo_url);
      return;
    }
    resolveClinicLogoUrl(clinic).then((url) => {
      if (!cancelled) setClinicLogoUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [clinic?.id, clinic?.photo_url]);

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

  const quickDates = useMemo(() => {
    const base = new Date();
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(base, i);
      const dateStr = format(d, 'yyyy-MM-dd');
      const dDow = d.getDay();
      const hasOpen = schedules.some((s) => s.day_of_week === dDow && s.is_active);
      return {
        dateStr,
        label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : format(d, 'EEE'),
        sub: format(d, 'dd MMM'),
        hasOpen,
      };
    });
  }, [schedules]);

  const dow = getDayOfWeekFromDateStr(selectedDate);

  const doctorsForDay = useMemo(() => {
    const map = new Map<string, { user_id: string; staff_name: string }>();
    schedules
      .filter(
        (s) =>
          s.day_of_week === dow &&
          s.is_active &&
          !isDoctorOnApprovedLeave(approvedOverrides, s.user_id, selectedDate)
      )
      .forEach((s) => {
        if (map.has(s.user_id)) return;
        const slotsRes = getAvailableSlotsForDoctor({
          schedules,
          bookedSlots,
          doctorId: s.user_id,
          dateStr: selectedDate,
          approvedOverrides,
        });
        if (slotsRes.allSlots.length > 0) {
          map.set(s.user_id, { user_id: s.user_id, staff_name: s.staff_name });
        }
      });
    return Array.from(map.values());
  }, [schedules, dow, approvedOverrides, selectedDate, bookedSlots]);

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

  const effectiveDoctorName =
    doctorsForDay.find((d) => d.user_id === (pickMode === 'by_doctor' ? effectiveDoctorId : selectedDoctorId))?.staff_name || '';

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

  const groupedDoctorSlots = useMemo(() => {
    const morning: string[] = [];
    const afternoon: string[] = [];
    const evening: string[] = [];
    slotsForSelectedDoctor.allSlots.forEach((slot) => {
      const hour = parseInt(slot.split(':')[0] || '9', 10);
      if (hour < 12) morning.push(slot);
      else if (hour < 17) afternoon.push(slot);
      else evening.push(slot);
    });
    return [
      { key: 'morning', label: 'Morning', icon: Sun, slots: morning },
      { key: 'afternoon', label: 'Afternoon', icon: Sunset, slots: afternoon },
      { key: 'evening', label: 'Evening', icon: Moon, slots: evening },
    ].filter((g) => g.slots.length > 0);
  }, [slotsForSelectedDoctor.allSlots]);

  const allTimesForDay = useMemo(
    () =>
      getAvailableTimesForDay({
        schedules,
        dateStr: selectedDate,
        approvedOverrides,
      }),
    [schedules, selectedDate, approvedOverrides]
  );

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

  const isDetailsReady = Boolean(
    patientTitle &&
    patientName.trim().length >= 2 &&
    patientAge.trim() &&
    Number(patientAge) > 0 &&
    patientSex &&
    patientPhone.replace(/\D/g, '').length === 10
  );
  const isSlotReady = Boolean(effectiveDoctorName && selectedTime);
  const completionSteps = (isDetailsReady ? 1 : 0) + (effectiveDoctorId || selectedDoctorId ? 1 : 0) + (selectedTime ? 1 : 0);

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
    if (!patientTitle) {
      toast.error('Please select Title (Mr., Mrs., Miss, Mast., Baby)');
      return;
    }
    if (patientName.trim().length < 2) {
      toast.error('Please enter your full name');
      return;
    }
    if (!patientAge.trim() || Number(patientAge) <= 0) {
      toast.error('Please enter a valid age');
      return;
    }
    if (!patientSex) {
      toast.error('Please select Gender');
      return;
    }
    if (patientPhone.replace(/\D/g, '').length !== 10) {
      toast.error('Please enter a valid 10-digit mobile number');
      return;
    }

    const docId = pickMode === 'by_doctor' ? effectiveDoctorId : selectedDoctorId;
    const docName = doctorsForDay.find((d) => d.user_id === docId)?.staff_name || 'Doctor';

    if (!docId || !selectedTime) {
      toast.error('Please select both a doctor and a time slot');
      return;
    }
    if (isDoctorOnApprovedLeave(approvedOverrides, docId, selectedDate)) {
      toast.error('Selected doctor is on approved leave on this date. Please pick another doctor or date.');
      return;
    }

    const packedNotes = encodeAppointmentNotesWithDemographics(notes, {
      title: patientTitle,
      age: patientAge.trim(),
      ageUnit: patientAgeUnit,
      sex: patientSex,
    });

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
        p_notes: packedNotes,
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
      <div className="min-h-screen flex flex-col items-center justify-center skynex-mesh-bg gap-3">
        <div className={cn(glassCardClass, 'px-7 py-6 flex flex-col items-center gap-3')}>
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          <p className="text-xs font-extrabold uppercase tracking-widest text-slate-600 dark:text-slate-300">
            Loading Clinic Schedule...
          </p>
        </div>
      </div>
    );
  }

  if (!clinic) {
    return (
      <div className="min-h-screen flex items-center justify-center skynex-mesh-bg p-6 text-center">
        <div className={cn(glassCardClass, 'max-w-sm w-full p-8 space-y-3')}>
          <Building2 className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-xl font-black">Clinic Booking Unavailable</h1>
          <p className="text-xs text-muted-foreground">
            This clinic link is invalid or online booking is currently unavailable.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen skynex-mesh-bg relative overflow-x-clip py-5 sm:py-8 px-3.5 sm:px-4 font-jakarta-sans">
      {/* Subtle Ambient Floating Color Orbs to make Glassmorphism shine */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden -z-0">
        <div className="absolute -top-20 -left-16 w-72 h-72 rounded-full bg-sky-400/25 dark:bg-sky-500/10 blur-3xl" />
        <div className="absolute top-1/3 -right-20 w-80 h-80 rounded-full bg-indigo-400/20 dark:bg-indigo-500/10 blur-3xl" />
        <div className="absolute -bottom-24 left-1/4 w-72 h-72 rounded-full bg-teal-400/20 dark:bg-teal-500/10 blur-3xl" />
      </div>

      <div className="relative z-10 max-w-xl mx-auto space-y-4 sm:space-y-5">
        {/* Clinic Hero Glass Header (Shows uploaded clinic pic ONLY if present) */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className={cn(glassCardClass, 'p-4 sm:p-5 space-y-3.5')}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              {clinicLogoUrl && (
                <div className="w-16 h-16 rounded-2xl bg-white/85 dark:bg-slate-800/80 border border-white/80 dark:border-white/10 shadow-md flex items-center justify-center shrink-0 overflow-hidden p-1.5">
                  <img
                    src={clinicLogoUrl}
                    alt={clinic.name}
                    className="w-full h-full object-contain rounded-xl"
                    onError={() => setClinicLogoUrl(null)}
                  />
                </div>
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white truncate">
                    {clinic.name}
                  </h1>
                </div>
                {clinic.address && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 flex items-start gap-1 break-words">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-blue-600 mt-0.5" />
                    <span>{clinic.address}</span>
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {clinic.phone && (
                    <a
                      href={`tel:${clinic.phone}`}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 text-[11px] font-bold transition-colors"
                    >
                      <Phone className="w-3 h-3" /> {clinic.phone}
                    </a>
                  )}
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold uppercase tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Online Booking
                  </span>
                </div>
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => setShowLookupBox((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-extrabold border transition-all shrink-0',
                showLookupBox
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-white/75 dark:bg-slate-800/75 text-slate-800 dark:text-slate-100 border-white/80 dark:border-white/10 hover:bg-white shadow-xs'
              )}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>My Booking</span>
            </motion.button>
          </div>

          {/* Interactive Clinic Doctors Pills (Tap to pre-select Doctor) */}
          {(clinicDoctors.length > 0 || weeklyDaysByDoctor.length > 0) && (
            <div className="pt-2.5 border-t border-slate-900/[0.06] dark:border-white/[0.08] flex flex-wrap gap-1.5">
              {clinicDoctors.map((doc) => {
                const docDays = Array.from(
                  new Set(schedules.filter((s) => s.user_id === doc.user_id && s.is_active).map((s) => s.day_of_week))
                ).sort((a, b) => a - b);
                const isSelectedDoc =
                  (pickMode === 'by_doctor' ? effectiveDoctorId : selectedDoctorId) === doc.user_id;
                return (
                  <motion.button
                    key={doc.user_id}
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => {
                      setShowNewBookingForm(true);
                      setPickMode('by_doctor');
                      setSelectedDoctorId(doc.user_id);
                      setSelectedTime('');
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] transition-all',
                      isSelectedDoc
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white/70 dark:bg-slate-800/70 border-white/80 dark:border-white/10 hover:bg-white dark:hover:bg-slate-800'
                    )}
                  >
                    <Stethoscope className={cn('w-3 h-3 shrink-0', isSelectedDoc ? 'text-white' : 'text-blue-600')} />
                    <span className="font-bold">{doc.full_name}</span>
                    {doc.qualifications && (
                      <span className={cn('text-[10px]', isSelectedDoc ? 'text-blue-100' : 'text-muted-foreground')}>
                        ({doc.qualifications})
                      </span>
                    )}
                    {docDays.length > 0 && (
                      <span className={cn('text-[10px] font-bold', isSelectedDoc ? 'text-emerald-200' : 'text-blue-600 dark:text-blue-400')}>
                        · {docDays.length === 7 ? 'Daily' : docDays.map((d) => DAY_SHORT[d]).join(', ')}
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </div>
          )}

          {/* Expandable Mobile Lookup Drawer */}
          <AnimatePresence initial={false}>
            {showLookupBox && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="pt-3 border-t border-slate-900/[0.06] dark:border-white/[0.08] flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <Input
                      type="tel"
                      value={lookupPhoneInput}
                      onChange={(e) => setLookupPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="Enter 10-digit mobile to view / cancel booking..."
                      className="h-9 pl-9 rounded-full text-xs bg-white/80 dark:bg-slate-800/80"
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
                    className="h-9 rounded-full px-5 text-xs font-bold shadow-sm"
                  >
                    {loadingMyAppts ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
                    Find Booking
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>

        {/* Email-Style Appointment Pass Cards (When rescanning QR or right after booking) */}
        <AnimatePresence mode="wait">
          {patientAppointments.length > 0 && !showNewBookingForm && (
            <motion.div
              key="patient-pass-list"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="space-y-4"
            >
              {patientAppointments.map((appt) => {
                const isCancelled = appt.status === 'cancelled';
                const isCheckedIn = appt.status === 'checked_in';
                const { visitNotes, cancellationReason, demographics } = splitAppointmentNotes(appt);
                const unitShort =
                  demographics?.ageUnit === 'months'
                    ? 'Mo'
                    : demographics?.ageUnit === 'days'
                      ? 'Day'
                      : 'Yrs';
                return (
                  <div
                    key={appt.id}
                    className={cn(glassCardClass, 'overflow-hidden')}
                  >
                    <div
                      className={cn(
                        'px-5 py-3.5 border-b border-white/40 dark:border-white/[0.08] flex items-center justify-between gap-2',
                        isCancelled
                          ? 'bg-rose-500/12'
                          : 'bg-emerald-500/12'
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={cn(
                            'w-8 h-8 rounded-full flex items-center justify-center shrink-0',
                            isCancelled
                              ? 'bg-rose-500/20 text-rose-600'
                              : 'bg-emerald-500/20 text-emerald-600'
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

                    <div className="p-5 space-y-4">
                      <div className="space-y-2">
                        <p className="text-sm font-black text-foreground">
                          Hello {demographics?.title ? `${demographics.title} ` : ''}{appt.patient_name},
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {isCancelled
                            ? 'This appointment has been cancelled. You can book a fresh slot anytime below.'
                            : 'Your clinic appointment slot is reserved. Please arrive 10 minutes early and show this pass at reception.'}
                        </p>
                        {isCancelled && cancellationReason && (
                          <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 text-xs">
                            <p className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-300 mb-0.5">
                              Message from {clinic.name}
                            </p>
                            <p className="font-semibold text-rose-900 dark:text-rose-100 leading-relaxed">
                              {cancellationReason}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="rounded-2xl bg-white/75 dark:bg-slate-800/70 backdrop-blur-xl border border-white/70 dark:border-white/[0.08] p-4 space-y-2.5 text-xs shadow-2xs">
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
                        {(demographics?.age || demographics?.sex) && (
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground font-semibold">Age / Gender</span>
                            <span className="font-bold text-foreground">
                              {[
                                demographics?.age ? `${demographics.age} ${unitShort}` : '',
                                demographics?.sex || '',
                              ].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                        )}
                        {appt.patient_reg_no && (
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground font-semibold">Reg ID</span>
                            <span className="font-mono font-bold text-emerald-600">{appt.patient_reg_no}</span>
                          </div>
                        )}
                        {visitNotes && (
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground font-semibold">Reason</span>
                            <span className="font-medium text-foreground text-right">{visitNotes}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2.5 pt-1">
                        {(appt.status === 'scheduled' || appt.status === 'checked_in') && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setCancelWarningAppt(appt)}
                            className="rounded-full font-bold text-xs text-rose-600 border-rose-300/70 bg-white/70 hover:bg-rose-50 dark:bg-slate-800/70 dark:hover:bg-rose-950/30 flex-1 h-10"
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
                          className="rounded-full font-black text-xs bg-blue-600 hover:bg-blue-700 text-white gap-1.5 flex-1 h-10 shadow-md"
                        >
                          <Plus className="w-3.5 h-3.5" /> Book Another Appointment
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Interactive Booking Form */}
        {(showNewBookingForm || patientAppointments.length === 0) && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28 }}
            className="space-y-4"
          >
            {/* Interactive Progress Pill Bar */}
            <div className={cn(glassCardClass, 'px-4 py-2.5 flex items-center justify-between gap-3')}>
              <div className="flex items-center gap-2 text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
                <span className="inline-flex items-center gap-1">
                  <span className={cn('w-4 h-4 rounded-full text-[9px] flex items-center justify-center', isDetailsReady ? 'bg-emerald-500 text-white' : 'bg-blue-600 text-white')}>
                    {isDetailsReady ? <Check className="w-2.5 h-2.5" /> : '1'}
                  </span>
                  Details
                </span>
                <span className="text-slate-300 dark:text-slate-600">→</span>
                <span className="inline-flex items-center gap-1">
                  <span className={cn('w-4 h-4 rounded-full text-[9px] flex items-center justify-center', isSlotReady ? 'bg-emerald-500 text-white' : 'bg-slate-900/10 dark:bg-white/10 text-slate-600 dark:text-slate-300')}>
                    {isSlotReady ? <Check className="w-2.5 h-2.5" /> : '2'}
                  </span>
                  Doctor &amp; Slot
                </span>
              </div>

              {activePatientAppts.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowNewBookingForm(false)}
                  className="text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300 hover:underline flex items-center gap-1"
                >
                  <Mail className="w-3 h-3" /> View Pass ({activePatientAppts.length})
                </button>
              ) : (
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  {completionSteps}/3 Ready
                </span>
              )}
            </div>

            <form onSubmit={handleBook} className="space-y-4 sm:space-y-5">
              {/* Step 1: Patient Info + Animated QR Express Card */}
              <div className={cn(glassCardClass, 'p-4 sm:p-5 space-y-4')}>
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-blue-600" /> 1. Who is Visiting?
                  </Label>
                  {isDetailsReady && (
                    <Badge className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-none text-[10px] font-bold">
                      <CheckCircle2 className="w-3 h-3 mr-1" /> Ready
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => setPatientType('old')}
                    className={cn(
                      'p-3 rounded-2xl border text-left transition-all',
                      patientType === 'old'
                        ? 'border-blue-500 bg-blue-500/12 dark:bg-blue-500/20 shadow-sm ring-1 ring-blue-500/50'
                        : 'border-white/70 dark:border-white/10 bg-white/55 dark:bg-slate-800/50 hover:bg-white/80'
                    )}
                  >
                    <p className="text-xs font-black flex items-center gap-1.5 text-foreground">
                      <UserCheck className="w-3.5 h-3.5 text-blue-600" /> Old Patient
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">Visited before</p>
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => {
                      setPatientType('new');
                      setBookedViaQr(false);
                      setRegNo('');
                    }}
                    className={cn(
                      'p-3 rounded-2xl border text-left transition-all',
                      patientType === 'new'
                        ? 'border-emerald-500 bg-emerald-500/12 dark:bg-emerald-500/20 shadow-sm ring-1 ring-emerald-500/50'
                        : 'border-white/70 dark:border-white/10 bg-white/55 dark:bg-slate-800/50 hover:bg-white/80'
                    )}
                  >
                    <p className="text-xs font-black flex items-center gap-1.5 text-foreground">
                      <User className="w-3.5 h-3.5 text-emerald-600" /> New Patient
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">First time visit</p>
                  </motion.button>
                </div>

                <AnimatePresence initial={false}>
                  {patientType === 'old' && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.22 }}
                      className="overflow-hidden"
                    >
                      <div className="rounded-2xl border border-sky-300/60 dark:border-sky-700/50 bg-sky-500/10 dark:bg-sky-950/35 backdrop-blur-xl p-3.5 space-y-2.5">
                        <div className="space-y-0.5">
                          <p className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-sky-600" /> Express Check-In: Scan Old Rx QR
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            Links your record instantly so reception sends you straight to Vitals.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setScannerOpen(true)}
                            className="rounded-full gap-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 text-white shadow-sm h-8 px-3.5"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            {bookedViaQr ? 'QR Linked ✓ (Rescan)' : 'Scan Old Rx QR'}
                          </Button>
                          {regNo && (
                            <Badge className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-none font-mono text-[11px]">
                              Reg ID: {regNo}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-3 space-y-1">
                      <Label className="text-xs font-bold">
                        Title <span className="text-rose-500">*</span>
                      </Label>
                      <Select value={patientTitle} onValueChange={setPatientTitle}>
                        <SelectTrigger className="h-10 rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10">
                          <SelectValue placeholder="Title" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Mr.">Mr.</SelectItem>
                          <SelectItem value="Mast.">Mast.</SelectItem>
                          <SelectItem value="Miss">Miss</SelectItem>
                          <SelectItem value="Mrs.">Mrs.</SelectItem>
                          <SelectItem value="Baby">Baby</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="sm:col-span-5 space-y-1">
                      <Label className="text-xs font-bold">
                        Patient Name <span className="text-rose-500">*</span>
                      </Label>
                      <Input
                        value={patientName}
                        onChange={(e) => setPatientName(e.target.value)}
                        placeholder="Full name"
                        className="h-10 rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10"
                        required
                      />
                    </div>
                    <div className="sm:col-span-4 space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs font-bold">
                          Mobile Number <span className="text-rose-500">*</span>
                        </Label>
                        <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                          {patientPhone.length}/10
                        </span>
                      </div>
                      <Input
                        type="tel"
                        value={patientPhone}
                        onChange={(e) => setPatientPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        placeholder="10-digit mobile"
                        className="h-10 rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10"
                        required
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">
                        Age <span className="text-rose-500">*</span>
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          type="number"
                          step="0.1"
                          min="0.1"
                          value={patientAge}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setPatientAge('');
                              return;
                            }
                            const val = parseFloat(raw);
                            if (!isNaN(val) && val > 1000) return;
                            setPatientAge(raw);
                          }}
                          placeholder="Age"
                          className="h-10 rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10 flex-1"
                          required
                        />
                        <Select
                          value={patientAgeUnit}
                          onValueChange={(v: 'years' | 'months' | 'days') => setPatientAgeUnit(v)}
                        >
                          <SelectTrigger className="h-10 w-[86px] rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="years">Yrs</SelectItem>
                            <SelectItem value="months">Mo</SelectItem>
                            <SelectItem value="days">Day</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-bold">
                        Gender <span className="text-rose-500">*</span>
                      </Label>
                      <Select value={patientSex} onValueChange={setPatientSex}>
                        <SelectTrigger className="h-10 rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10">
                          <SelectValue placeholder="Gender" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Male">Male</SelectItem>
                          <SelectItem value="Female">Female</SelectItem>
                          <SelectItem value="Other">Other</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              </div>

              {/* Step 2: Interactive Date Strip & Two-Way Doctor/Time Slots */}
              <div className={cn(glassCardClass, 'p-4 sm:p-5 space-y-4')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-blue-600" /> 2. Choose Date &amp; Slot
                  </Label>
                  <Input
                    type="date"
                    min={todayStr}
                    value={selectedDate}
                    onChange={(e) => {
                      setSelectedDate(e.target.value);
                      setSelectedTime('');
                    }}
                    className="w-auto h-8 rounded-full text-[11px] font-bold bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10 px-3"
                  />
                </div>

                {/* Tactile 7-Day Horizontal Date Pill Picker */}
                <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1 -mx-1 px-1">
                  {quickDates.map((d) => {
                    const isActive = selectedDate === d.dateStr;
                    return (
                      <motion.button
                        key={d.dateStr}
                        type="button"
                        whileTap={{ scale: 0.94 }}
                        onClick={() => {
                          setSelectedDate(d.dateStr);
                          setSelectedTime('');
                        }}
                        className={cn(
                          'relative shrink-0 px-3.5 py-2 rounded-2xl border text-center transition-all min-w-[74px]',
                          isActive
                            ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/25'
                            : 'bg-white/70 dark:bg-slate-800/65 border-white/80 dark:border-white/10 hover:bg-white'
                        )}
                      >
                        <p className={cn('text-[11px] font-black leading-tight', isActive ? 'text-white' : 'text-foreground')}>
                          {d.label}
                        </p>
                        <p className={cn('text-[10px] font-semibold mt-0.5', isActive ? 'text-blue-100' : 'text-muted-foreground')}>
                          {d.sub}
                        </p>
                        {d.hasOpen && (
                          <span
                            className={cn(
                              'inline-block w-1.5 h-1.5 rounded-full mt-1',
                              isActive ? 'bg-emerald-300' : 'bg-emerald-500'
                            )}
                          />
                        )}
                      </motion.button>
                    );
                  })}
                </div>

                {/* Pill Toggle with Framer Motion + Swipe Switching */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.05] dark:border-white/[0.08]">
                  {[
                    { id: 'by_doctor' as const, label: 'Pick Doctor → Slots' },
                    { id: 'by_time' as const, label: 'Pick Time → Doctors' },
                  ].map((mode) => {
                    const isActive = pickMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          setPickMode(mode.id);
                          setSelectedTime('');
                          if (mode.id === 'by_time') setSelectedDoctorId('');
                        }}
                        className={cn(
                          'relative z-10 py-2 rounded-full text-xs font-extrabold transition-colors',
                          isActive ? 'text-slate-900 dark:text-white' : 'text-muted-foreground'
                        )}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="public-pick-mode-pill"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                          />
                        )}
                        {mode.label}
                      </button>
                    );
                  })}
                </div>

                <SwipeableTabContent
                  tabs={['by_doctor', 'by_time'] as const}
                  value={pickMode}
                  onChange={(next) => {
                    setPickMode(next);
                    setSelectedTime('');
                    if (next === 'by_time') setSelectedDoctorId('');
                  }}
                >
                  {doctorsForDay.length === 0 ? (
                    <div className="text-center py-6 px-4 space-y-2 rounded-2xl bg-white/60 dark:bg-slate-800/50 border border-white/70 dark:border-white/[0.08]">
                      <Clock className="w-6 h-6 mx-auto text-blue-500/70" />
                      <p className="text-xs font-black text-foreground">
                        No doctors available on {selectedDate} ({DAY_SHORT[dow]}).
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {weeklyDaysByDoctor.length > 0
                          ? 'Please pick another date above to view available doctors & slots.'
                          : `Doctor shifts haven't been published yet. Please call reception${clinic.phone ? ` (${clinic.phone})` : ''}.`}
                      </p>
                    </div>
                  ) : pickMode === 'by_doctor' ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap gap-2">
                        {doctorsForDay.map((d) => (
                          <motion.button
                            key={d.user_id}
                            type="button"
                            whileTap={{ scale: 0.95 }}
                            onClick={() => {
                              setSelectedDoctorId(d.user_id);
                              setSelectedTime('');
                            }}
                            className={cn(
                              'px-3.5 py-2 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-all',
                              effectiveDoctorId === d.user_id
                                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                : 'bg-white/75 dark:bg-slate-800/75 border-white/80 dark:border-white/10 hover:bg-white'
                            )}
                          >
                            <Stethoscope className="w-3.5 h-3.5" /> {d.staff_name}
                          </motion.button>
                        ))}
                      </div>

                      <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                        <Label className="text-[11px] font-extrabold text-muted-foreground block">
                          Available Slots ({slotsForSelectedDoctor.freeSlots.length} open)
                        </Label>
                        {groupedDoctorSlots.map((group) => {
                          const GroupIcon = group.icon;
                          return (
                            <div key={group.key} className="space-y-1.5">
                              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                                <GroupIcon className="w-3 h-3 text-amber-500" />
                                {group.label}
                              </p>
                              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                                {group.slots.map((slot) => {
                                  const isBooked = slotsForSelectedDoctor.bookedSet.has(slot);
                                  const isPicked = selectedTime === slot;
                                  return (
                                    <motion.button
                                      key={slot}
                                      type="button"
                                      whileTap={!isBooked ? { scale: 0.94 } : undefined}
                                      disabled={isBooked}
                                      onClick={() => setSelectedTime(slot)}
                                      className={cn(
                                        'py-2 px-2 rounded-full border text-xs font-bold transition-all',
                                        isBooked
                                          ? 'bg-muted/40 text-muted-foreground/40 border-border/30 line-through cursor-not-allowed'
                                          : isPicked
                                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/25 ring-2 ring-emerald-400/40'
                                            : 'bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10 hover:border-blue-500'
                                      )}
                                    >
                                      {formatSlotDisplay(slot)}
                                    </motion.button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label className="text-[11px] font-extrabold text-muted-foreground">
                          Select Preferred Time
                        </Label>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto pr-1">
                          {allTimesForDay.map((t) => (
                            <motion.button
                              key={t}
                              type="button"
                              whileTap={{ scale: 0.94 }}
                              onClick={() => {
                                setSelectedTime(t);
                                setSelectedDoctorId('');
                              }}
                              className={cn(
                                'py-2 px-2 rounded-full border text-xs font-bold transition-all',
                                selectedTime === t
                                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                  : 'bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10 hover:border-blue-500'
                              )}
                            >
                              {formatSlotDisplay(t)}
                            </motion.button>
                          ))}
                        </div>
                      </div>

                      {selectedTime && (
                        <div className="space-y-2">
                          <Label className="text-[11px] font-extrabold text-muted-foreground">
                            Doctors Available at {formatSlotDisplay(selectedTime)}
                          </Label>
                          <div className="flex flex-wrap gap-2">
                            {doctorsAtSelectedTime.map((doc) => (
                              <motion.button
                                key={doc.user_id}
                                type="button"
                                whileTap={!doc.isBooked ? { scale: 0.95 } : undefined}
                                disabled={doc.isBooked}
                                onClick={() => setSelectedDoctorId(doc.user_id)}
                                className={cn(
                                  'px-3.5 py-2 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-all',
                                  doc.isBooked
                                    ? 'bg-muted/50 text-muted-foreground/50 line-through cursor-not-allowed'
                                    : selectedDoctorId === doc.user_id
                                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                      : 'bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10 hover:border-emerald-500'
                                )}
                              >
                                <Stethoscope className="w-3.5 h-3.5" />
                                {doc.staff_name} {doc.isBooked ? '(Booked)' : ''}
                              </motion.button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </SwipeableTabContent>

                <div className="space-y-1 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                  <Label className="text-xs font-bold">Reason / Notes (Optional)</Label>
                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Fever, follow-up, blood pressure check..."
                    className="h-10 rounded-xl bg-white/80 dark:bg-slate-800/75 border-white/80 dark:border-white/10"
                  />
                </div>
              </div>

              {/* Live Selected Slot Summary Pill */}
              <AnimatePresence>
                {selectedTime && effectiveDoctorName && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    className={cn(
                      glassCardClass,
                      'px-4 py-3 flex items-center justify-between gap-3 border-emerald-400/50 bg-emerald-500/12 dark:bg-emerald-950/35'
                    )}
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                        Selected Appointment Slot
                      </p>
                      <p className="text-xs sm:text-sm font-black text-foreground truncate">
                        {effectiveDoctorName} · {selectedDate} · {formatSlotDisplay(selectedTime)}
                      </p>
                    </div>
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  </motion.div>
                )}
              </AnimatePresence>

              <Button
                type="submit"
                disabled={submitting || !selectedTime}
                className="w-full h-12 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm shadow-[0_12px_28px_-6px_rgba(37,99,235,0.45)] gap-2 transition-all active:scale-[0.98]"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <span>Confirm Appointment</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </Button>
            </form>
          </motion.div>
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
