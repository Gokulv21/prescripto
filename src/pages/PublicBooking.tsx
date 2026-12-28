import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  Phone,
  QrCode,
  Sparkles,
  Stethoscope,
  User,
  UserCheck,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { resolveClinicLogoUrl } from '@/lib/clinicLogo';
import QrCameraScannerModal from '@/components/QrCameraScannerModal';
import {
  ClinicStaffSchedule,
  extractRegIdFromQrPayload,
  formatSlotDisplay,
  generateTimeSlotsForSchedule,
  getAvailableDoctorsForTime,
  getAvailableSlotsForDoctor,
  getDayOfWeekFromDateStr,
  isDoctorOnApprovedLeave,
} from '@/lib/appointmentService';

export default function PublicBooking() {
  const { slug } = useParams();
  const todayStr = format(new Date(), 'yyyy-MM-dd');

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
  const [confirmed, setConfirmed] = useState<{
    id: string;
    clinicName: string;
    doctorName: string;
    date: string;
    slot: string;
    viaQr: boolean;
  } | null>(null);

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
  const schedules: ClinicStaffSchedule[] = info?.schedules || [];
  const bookedSlots: Array<{ doctor_id: string; slot_time: string }> = info?.booked_slots || [];
  const approvedOverrides = info?.approved_overrides || [];
  const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(null);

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

  // Realtime sync: reflect shift toggles, approved leave/permission, and new bookings immediately (debounced)
  useEffect(() => {
    if (!clinic?.id) return;
    let rtTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedRefetch = () => {
      if (rtTimer) clearTimeout(rtTimer);
      rtTimer = setTimeout(() => refetch(), 600);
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
  }, [clinic?.id, refetch]);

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

      setConfirmed({
        id: data?.id || '',
        clinicName: clinic.name,
        doctorName: docName,
        date: selectedDate,
        slot: selectedTime,
        viaQr: Boolean(data?.patient_linked || bookedViaQr),
      });
      refetch();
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

  if (confirmed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4 font-jakarta-sans">
        <Card className="max-w-md w-full rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-black text-foreground">Appointment Confirmed!</h1>
            <p className="text-xs text-muted-foreground">{confirmed.clinicName}</p>
          </div>
          <div className="rounded-2xl bg-muted/50 border border-border p-4 text-left space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Doctor</span>
              <span className="font-black text-foreground">{confirmed.doctorName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Date</span>
              <span className="font-bold text-foreground">{confirmed.date}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Time Slot</span>
              <span className="font-black text-blue-600">{formatSlotDisplay(confirmed.slot)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Express Vitals</span>
              <span className="font-bold text-emerald-600">
                {confirmed.viaQr ? 'QR Linked (Fast Check-In)' : 'Standard Desk Check-In'}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Please arrive 10 minutes before your slot and share your name/mobile at reception.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setConfirmed(null);
              setSelectedTime('');
            }}
            className="w-full rounded-xl font-bold text-xs"
          >
            Book Another Appointment
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-50/90 via-white to-blue-50/80 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 py-6 px-4 font-jakarta-sans">
      <div className="max-w-xl mx-auto space-y-5">
        {/* Clinic Header (iOS Liquid Glass + Clinic Logo) */}
        <Card className="rounded-[1.75rem] border border-slate-900/[0.06] dark:border-slate-800/80 bg-white/75 dark:bg-slate-900/65 backdrop-blur-2xl shadow-[0_8px_32px_rgba(15,23,42,0.06)]">
          <CardContent className="p-5 flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70 shadow-xs flex items-center justify-center shrink-0 overflow-hidden p-1.5">
              {clinicLogoUrl ? (
                <img src={clinicLogoUrl} alt={clinic.name} className="w-full h-full object-contain" />
              ) : (
                <Building2 className="w-6 h-6 text-blue-600" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-black text-foreground truncate">{clinic.name}</h1>
              {clinic.address && (
                <p className="text-xs text-muted-foreground truncate">{clinic.address}</p>
              )}
              <p className="text-[11px] font-bold text-blue-600 mt-0.5">
                Online Appointment Booking
              </p>
            </div>
          </CardContent>
        </Card>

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
                      className="rounded-xl gap-1.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 text-white shadow-sm"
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

              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-muted/60">
                <button
                  type="button"
                  onClick={() => {
                    setPickMode('by_doctor');
                    setSelectedTime('');
                  }}
                  className={cn(
                    'py-2 rounded-lg text-xs font-bold transition-all',
                    pickMode === 'by_doctor'
                      ? 'bg-background text-foreground shadow-xs'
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
                    'py-2 rounded-lg text-xs font-bold transition-all',
                    pickMode === 'by_time'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground'
                  )}
                >
                  Pick Time → Free Doctors
                </button>
              </div>

              {doctorsForDay.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No doctor schedules configured for this day yet. Please contact clinic reception.
                </p>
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
                          'px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all',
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
                              'py-2 px-2 rounded-xl border text-xs font-bold transition-all',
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
                            'py-2 px-2 rounded-xl border text-xs font-bold transition-all',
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
                              'px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all',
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
            className="w-full h-12 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-black text-sm shadow-lg"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            Confirm Appointment
          </Button>
        </form>
      </div>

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
