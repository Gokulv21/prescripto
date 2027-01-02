import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { motion, AnimatePresence } from 'framer-motion';
import { AppleDisclosure } from '@/components/ui/apple-disclosure';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Loader2,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { SwipeableTabContent } from '@/components/ui/swipeable-tabs';
import { useAuth } from '@/lib/auth';
import PageBanner from '@/components/PageBanner';
import appointmentsImg from '@/assets/Appointments.webp';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import PaperButton from '@/components/paper/PaperButton';
import PaperStamp from '@/components/paper/PaperStamp';
import PaperTicket from '@/components/paper/PaperTicket';
import { cn, isPlatformSuperadminUser } from '@/lib/utils';
import { Calendar as DateCalendar } from '@/components/ui/calendar';
import type { DateRange } from 'react-day-picker';
import type { Clinic } from '@/types/clinic';
import QrCameraScannerModal from '@/components/QrCameraScannerModal';
import {
  ClinicAppointment,
  ClinicStaffSchedule,
  DAY_NAMES,
  DAY_SHORT,
  createStaffAppointment,
  extractRegIdFromQrPayload,
  fetchClinicAppointments,
  fetchClinicSchedules,
  fetchShiftChangeRequests,
  formatSlotDisplay,
  getAvailableDoctorsForTime,
  getAvailableSlotsForDoctor,
  getAvailableTimesForDay,
  getDayOfWeekFromDateStr,
  isDoctorOnApprovedLeave,
  reviewShiftChangeRequest,
  splitAppointmentNotes,
  submitShiftChangeRequest,
  updateAppointmentStatus,
  upsertStaffSchedule,
} from '@/lib/appointmentService';

interface TeamMember {
  id: string;
  alt_id?: string;
  full_name: string;
  role: 'owner' | 'doctor' | 'staff';
}

export default function Appointments() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const { slug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, profile, roles } = useAuth();
  const [searchParams] = useSearchParams();

  const isOwner = Boolean(clinic?.id && user?.id && clinic.owner_id === user.id);
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const tabStorageKey = `prescripto_appointments_tab_${clinic?.id || 'default'}`;

  const [activeTab, setActiveTab] = useState<'appointments' | 'schedules'>(() => {
    if (searchParams.get('tab') === 'schedules') return 'schedules';
    try {
      const saved = localStorage.getItem(tabStorageKey);
      return saved === 'schedules' ? 'schedules' : 'appointments';
    } catch {
      return 'appointments';
    }
  });
  useEffect(() => {
    if (searchParams.get('tab') === 'schedules') setActiveTab('schedules');
  }, [searchParams]);
  useEffect(() => {
    try {
      localStorage.setItem(tabStorageKey, activeTab);
    } catch { /* ignore */ }
  }, [activeTab, tabStorageKey]);

  const [customDateFilter, setCustomDateFilter] = useState<string>(() => {
    const d = searchParams.get('date');
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d < todayStr ? d : '';
  });
  const [expandedDateGroups, setExpandedDateGroups] = useState<Record<string, boolean>>(() => {
    const d = searchParams.get('date');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      return { [todayStr]: d === todayStr, [d]: true };
    }
    return { [todayStr]: true };
  });
  const [highlightedDate, setHighlightedDate] = useState<string | null>(() => {
    const d = searchParams.get('date');
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  });
  const [doctorFilter, setDoctorFilter] = useState('all');

  const tomorrowStr = useMemo(() => format(addDays(new Date(), 1), 'yyyy-MM-dd'), [todayStr]);
  const dayAfterStr = useMemo(() => format(addDays(new Date(), 2), 'yyyy-MM-dd'), [todayStr]);

  useEffect(() => {
    const paramDate = searchParams.get('date');
    if (paramDate && /^\d{4}-\d{2}-\d{2}$/.test(paramDate)) {
      if (searchParams.get('tab') !== 'schedules') {
        setActiveTab('appointments');
      }
      if (paramDate < todayStr) {
        setCustomDateFilter(paramDate);
      } else {
        setCustomDateFilter('');
      }
      setExpandedDateGroups((prev) => ({ ...prev, [paramDate]: true }));
      setHighlightedDate(paramDate);
      const scrollTimer = setTimeout(() => {
        document.getElementById(`appt-date-group-${paramDate}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 220);
      const clearTimer = setTimeout(() => setHighlightedDate(null), 3200);
      return () => {
        clearTimeout(scrollTimer);
        clearTimeout(clearTimer);
      };
    }
  }, [searchParams, todayStr]);

  // Booking Modal state
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookingSource, setBookingSource] = useState<'phone' | 'walk_in'>('phone');
  const [bookDate, setBookDate] = useState(todayStr);
  const [bookName, setBookName] = useState('');
  const [bookPhone, setBookPhone] = useState('');
  const [bookRegNo, setBookRegNo] = useState('');
  const [bookPatientId, setBookPatientId] = useState<string | null>(null);
  const [bookPatientType, setBookPatientType] = useState<'old' | 'new'>('new');
  const [bookViaQr, setBookViaQr] = useState(false);
  const [bookNotes, setBookNotes] = useState('');
  const [pickMode, setPickMode] = useState<'by_doctor' | 'by_time'>('by_doctor');
  const [bookDoctorId, setBookDoctorId] = useState('');
  const [bookTime, setBookTime] = useState('');
  const [savingBooking, setSavingBooking] = useState(false);
  const [patientSearchQuery, setPatientSearchQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Check-In Match Modal (for appointments booked without QR)
  const [checkInTarget, setCheckInTarget] = useState<ClinicAppointment | null>(null);
  const [checkInMatches, setCheckInMatches] = useState<any[]>([]);
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [checkInSearch, setCheckInSearch] = useState('');

  // Public Booking QR Modal
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [bookingQrDataUrl, setBookingQrDataUrl] = useState('');

  // Shift Change / Leave / Permission Request Modal (Staff/Doctor)
  const [shiftReqOpen, setShiftReqOpen] = useState(false);
  const [reqType, setReqType] = useState<'shift_change' | 'leave' | 'permission'>('shift_change');
  const [reqDateMode, setReqDateMode] = useState<'multiple' | 'range'>('multiple');
  const [reqDates, setReqDates] = useState<Date[]>([new Date()]);
  const [reqRange, setReqRange] = useState<DateRange | undefined>({ from: new Date(), to: new Date() });
  const [reqDay, setReqDay] = useState<number>(new Date().getDay());
  const [reqStart, setReqStart] = useState('09:00');
  const [reqEnd, setReqEnd] = useState('17:00');
  const [req24h, setReq24h] = useState(false);
  const [reqReason, setReqReason] = useState('');
  const [reqTargetUserId, setReqTargetUserId] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);
  const submittingReqRef = useRef(false);

  // Approval Review Dialog state (opens from notification click or Review button; never auto-approves)
  const [reviewTargetReq, setReviewTargetReq] = useState<any | null>(null);
  const [reviewRejectMode, setReviewRejectMode] = useState(false);
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [reviewingReq, setReviewingReq] = useState(false);

  // Owner Schedule Editor state (grouped & collapsible by role)
  const [editingMemberId, setEditingMemberId] = useState('');
  const [savingDay, setSavingDay] = useState<number | null>(null);
  const [cancelTargetAppt, setCancelTargetAppt] = useState<ClinicAppointment | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancellingAppt, setCancellingAppt] = useState(false);
  const [expandedRoles, setExpandedRoles] = useState<Record<'owner' | 'doctor' | 'staff', boolean>>({
    owner: true,
    doctor: true,
    staff: false,
  });
  const [approvalGroupsOpen, setApprovalGroupsOpen] = useState<{
    pending: boolean;
    approved: boolean;
    rejected: boolean;
  }>({
    pending: true,
    approved: false,
    rejected: false,
  });

  const publicBookingUrl = slug
    ? `${window.location.origin}/prescripto/${slug}/book`
    : '';

  useEffect(() => {
    if (!qrModalOpen || !publicBookingUrl) return;
    QRCode.toDataURL(publicBookingUrl, { width: 320, margin: 2 })
      .then(setBookingQrDataUrl)
      .catch(() => {});
  }, [qrModalOpen, publicBookingUrl]);

  // Load clinic active team members (Doctors & Owners first, then Staff; NEVER platform superadmin)
  const { data: teamMembers = [] } = useQuery<TeamMember[]>({
    queryKey: ['clinicTeamForAppointments', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('user_id, id, full_name, role, email, is_superadmin')
        .eq('clinic_id', clinic.id);
      if (error) throw error;
      const order: Record<'owner' | 'doctor' | 'staff', number> = { doctor: 0, owner: 1, staff: 2 };
      return (data || [])
        .filter((p: any) => p.role && !String(p.role).startsWith('former_') && !isPlatformSuperadminUser(p))
        .map((p: any) => ({
          id: p.user_id || p.id,
          alt_id: p.id,
          full_name: p.full_name || 'Member',
          role: (p.role === 'owner' || p.role === 'staff' ? p.role : 'doctor') as 'owner' | 'doctor' | 'staff',
        }))
        .sort((a, b) => order[a.role] - order[b.role] || a.full_name.localeCompare(b.full_name));
    },
  });

  const doctorsList = useMemo(
    () => teamMembers.filter((m) => m.role === 'doctor' || m.role === 'owner'),
    [teamMembers]
  );

  // Default to a Doctor or Owner (never silently select a collapsed Nurse row by accident)
  const effectiveEditMember =
    teamMembers.find((m) => m.id === editingMemberId) || doctorsList[0] || teamMembers[0] || null;

  const { data: schedulesRes, refetch: refetchSchedules } = useQuery({
    queryKey: ['clinicSchedules', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: () => fetchClinicSchedules(clinic?.id),
  });

  const schedules = schedulesRes?.schedules || [];
  const schemaMissing = Boolean(schedulesRes?.schemaMissing);

  const { data: appointments = [], isFetching: fetchingAppts, refetch: refetchAppts } = useQuery({
    queryKey: ['clinicAppointments', clinic?.id, customDateFilter || 'upcoming'],
    enabled: !!clinic?.id && !schemaMissing,
    queryFn: () => fetchClinicAppointments(clinic?.id, customDateFilter || undefined),
  });

  const { data: bookDateAppts = [] } = useQuery({
    queryKey: ['clinicAppointments', clinic?.id, bookDate],
    enabled: !!clinic?.id && bookModalOpen && !schemaMissing,
    queryFn: () => fetchClinicAppointments(clinic?.id, bookDate),
  });

  const { data: shiftRequests = [], refetch: refetchShiftRequests } = useQuery({
    queryKey: ['clinicShiftRequests', clinic?.id],
    enabled: !!clinic?.id && !schemaMissing,
    queryFn: () => fetchShiftChangeRequests(clinic?.id),
  });

  // Realtime listener: public QR bookings, schedule toggles & shift approvals update immediately (debounced)
  useEffect(() => {
    if (!clinic?.id || schemaMissing) return;
    let apptsTimer: ReturnType<typeof setTimeout> | null = null;
    let schedTimer: ReturnType<typeof setTimeout> | null = null;
    let shiftTimer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`clinic-appointments-rt-${clinic.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `clinic_id=eq.${clinic.id}` },
        (payload: any) => {
          if (payload?.eventType === 'INSERT' && payload?.new?.booking_source === 'qr_public') {
            toast.info(`New QR Appointment: ${payload.new.patient_name}`, {
              description: `${payload.new.doctor_name} · ${formatSlotDisplay(payload.new.slot_time)} (${payload.new.appointment_date})`,
            });
          }
          if (apptsTimer) clearTimeout(apptsTimer);
          apptsTimer = setTimeout(() => refetchAppts(), 450);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clinic_staff_schedules', filter: `clinic_id=eq.${clinic.id}` },
        () => {
          if (schedTimer) clearTimeout(schedTimer);
          schedTimer = setTimeout(() => refetchSchedules(), 600);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clinic_shift_change_requests', filter: `clinic_id=eq.${clinic.id}` },
        () => {
          if (shiftTimer) clearTimeout(shiftTimer);
          shiftTimer = setTimeout(() => refetchShiftRequests(), 600);
        }
      )
      .subscribe();
    return () => {
      if (apptsTimer) clearTimeout(apptsTimer);
      if (schedTimer) clearTimeout(schedTimer);
      if (shiftTimer) clearTimeout(shiftTimer);
      supabase.removeChannel(channel);
    };
  }, [clinic?.id, schemaMissing, refetchAppts, refetchSchedules, refetchShiftRequests]);

  const pendingShiftCount = shiftRequests.filter((r) => r.status === 'pending').length;

  // Search patients in booking modal
  useEffect(() => {
    if (!bookModalOpen || !clinic?.id || patientSearchQuery.trim().length < 2) {
      setPatientMatches([]);
      return;
    }
    const q = patientSearchQuery.trim();
    const timer = setTimeout(async () => {
      const { data } = await supabase
        .from('patients')
        .select('id, name, phone, registration_id, reg_no')
        .eq('clinic_id', clinic.id)
        .or(`name.ilike.%${q}%,phone.ilike.%${q}%,registration_id.ilike.%${q}%`)
        .limit(6);
      setPatientMatches(data || []);
    }, 250);
    return () => clearTimeout(timer);
  }, [bookModalOpen, clinic?.id, patientSearchQuery]);

  // Lookup patient by scanned QR Reg ID
  const handleScannedPatientQr = async (rawPayload: string) => {
    if (!clinic?.id) return;
    const regId = extractRegIdFromQrPayload(rawPayload);
    if (!regId) return;
    const { data } = await supabase
      .from('patients')
      .select('id, name, phone, registration_id, reg_no')
      .eq('clinic_id', clinic.id)
      .or(`registration_id.eq.${regId},reg_no.eq.${regId}`)
      .maybeSingle();

    if (data) {
      setBookPatientId(data.id);
      setBookName(data.name || '');
      setBookPhone(data.phone || '');
      setBookRegNo(data.registration_id || data.reg_no || regId);
      setBookPatientType('old');
      setBookViaQr(true);
      toast.success(`Linked returning patient: ${data.name}`);
    } else {
      toast.error(`No patient found for QR (${regId})`);
    }
  };

  // Availability calculations for booking modal
  const bookBookedSlots = useMemo(
    () =>
      bookDateAppts
        .filter((a) => a.status === 'scheduled' || a.status === 'checked_in')
        .map((a) => ({ doctor_id: a.doctor_id, slot_time: a.slot_time })),
    [bookDateAppts]
  );

  const approvedOverrides = useMemo(() => {
    const rawApproved = shiftRequests.filter((r) => r.status === 'approved');
    const expanded: any[] = [];
    for (const r of rawApproved) {
      expanded.push(r);
      const matched = teamMembers.find((m) => m.id === r.user_id || m.alt_id === r.user_id);
      if (matched) {
        if (matched.alt_id && matched.alt_id !== r.user_id) {
          expanded.push({ ...r, user_id: matched.alt_id });
        }
        if (matched.id && matched.id !== r.user_id) {
          expanded.push({ ...r, user_id: matched.id });
        }
      }
    }
    return expanded;
  }, [shiftRequests, teamMembers]);

  // Auto-open Shift / Leave Review modal when navigated from NotificationCenter (?tab=schedules&review=1)
  useEffect(() => {
    if (!isOwner || searchParams.get('review') !== '1' || shiftRequests.length === 0) return;
    const pendingList = shiftRequests.filter((r) => r.status === 'pending');
    if (pendingList.length === 0) return;
    const notifMsg = (searchParams.get('fromNotif') || '').toLowerCase();
    const matched =
      (notifMsg && pendingList.find((r) => notifMsg.includes((r.requester_name || '').toLowerCase()))) ||
      pendingList[0];
    if (matched) {
      setReviewTargetReq(matched);
      setReviewRejectMode(false);
      setReviewRemarks('');
    }
  }, [isOwner, searchParams, shiftRequests]);

  const bookDow = getDayOfWeekFromDateStr(bookDate);
  const bookDoctorsForDay = useMemo(() => {
    const map = new Map<string, { user_id: string; staff_name: string }>();
    schedules
      .filter(
        (s) =>
          s.day_of_week === bookDow &&
          s.is_active &&
          (s.staff_role === 'doctor' || s.staff_role === 'owner') &&
          !isDoctorOnApprovedLeave(approvedOverrides, s.user_id, bookDate)
      )
      .forEach((s) => {
        if (map.has(s.user_id)) return;
        const slotsRes = getAvailableSlotsForDoctor({
          schedules,
          bookedSlots: bookBookedSlots,
          doctorId: s.user_id,
          dateStr: bookDate,
          approvedOverrides,
        });
        if (slotsRes.allSlots.length > 0) {
          map.set(s.user_id, { user_id: s.user_id, staff_name: s.staff_name });
        }
      });
    return Array.from(map.values());
  }, [schedules, bookDow, approvedOverrides, bookDate, bookBookedSlots]);

  const effectiveBookDocId =
    bookDoctorId && bookDoctorsForDay.some((d) => d.user_id === bookDoctorId)
      ? bookDoctorId
      : bookDoctorsForDay[0]?.user_id || '';

  const bookDoctorSlots = useMemo(() => {
    if (!effectiveBookDocId) return { allSlots: [], bookedSet: new Set<string>(), freeSlots: [] };
    return getAvailableSlotsForDoctor({
      schedules,
      bookedSlots: bookBookedSlots,
      doctorId: effectiveBookDocId,
      dateStr: bookDate,
      approvedOverrides,
    });
  }, [schedules, bookBookedSlots, effectiveBookDocId, bookDate, approvedOverrides]);

  const bookAllTimesForDay = useMemo(
    () =>
      getAvailableTimesForDay({
        schedules,
        dateStr: bookDate,
        approvedOverrides,
      }),
    [schedules, bookDate, approvedOverrides]
  );

  const bookDoctorsAtTime = useMemo(() => {
    if (!bookTime) return [];
    return getAvailableDoctorsForTime({
      schedules,
      bookedSlots: bookBookedSlots,
      dateStr: bookDate,
      targetTime: bookTime,
      approvedOverrides,
    });
  }, [schedules, bookBookedSlots, bookDate, bookTime, approvedOverrides]);

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinic?.id) return;
    if (!bookName.trim() || !bookPhone.trim()) {
      toast.error('Enter patient name and mobile number');
      return;
    }
    const docId = pickMode === 'by_doctor' ? effectiveBookDocId : bookDoctorId;
    const docName = bookDoctorsForDay.find((d) => d.user_id === docId)?.staff_name || 'Doctor';
    if (!docId || !bookTime) {
      toast.error('Select a doctor and time slot');
      return;
    }
    if (isDoctorOnApprovedLeave(approvedOverrides, docId, bookDate)) {
      toast.error(`${docName} is on approved leave on ${bookDate}. Cannot assign appointment.`);
      return;
    }

    setSavingBooking(true);
    try {
      await createStaffAppointment({
        clinicId: clinic.id,
        patientId: bookPatientId,
        patientRegNo: bookRegNo || null,
        patientName: bookName,
        patientPhone: bookPhone,
        patientType: bookPatientType,
        doctorId: docId,
        doctorName: docName,
        appointmentDate: bookDate,
        slotTime: bookTime,
        bookingSource,
        bookedViaQr: bookViaQr,
        notes: bookNotes,
        createdBy: user?.id || null,
      });
      toast.success(`Appointment booked for ${bookName} at ${formatSlotDisplay(bookTime)}`);
      setBookModalOpen(false);
      setBookName('');
      setBookPhone('');
      setBookRegNo('');
      setBookPatientId(null);
      setBookViaQr(false);
      setBookNotes('');
      setBookTime('');
      if (bookDate < todayStr) {
        setCustomDateFilter(bookDate);
      } else {
        setCustomDateFilter('');
      }
      setExpandedDateGroups((prev) => ({ ...prev, [bookDate]: true }));
      refetchAppts();
    } catch (err: any) {
      toast.error(err?.message || 'Could not create appointment');
    } finally {
      setSavingBooking(false);
    }
  };

  // Direct Check-In -> Create Visit Token -> Navigate straight to Vitals in NurseEntry
  const checkInPatientDirectlyToVitals = async (appt: ClinicAppointment, patientId: string) => {
    if (!clinic?.id) return;
    if (appt.appointment_date !== todayStr) {
      toast.error(`Check-in is only enabled for today's appointments (${todayStr}). This slot is scheduled for ${appt.appointment_date}.`);
      return;
    }
    setCheckInLoading(true);
    try {
      // Determine next token number for today
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const { data: latestVisits } = await supabase
        .from('visits')
        .select('token_number')
        .eq('clinic_id', clinic.id)
        .gte('created_at', todayStart.toISOString())
        .order('token_number', { ascending: false })
        .limit(1);

      const nextToken = ((latestVisits?.[0]?.token_number as number) || 0) + 1;

      const { data: createdVisit, error: visitErr } = await supabase
        .from('visits')
        .insert({
          clinic_id: clinic.id,
          patient_id: patientId,
          token_number: nextToken,
          assigned_doctor_id: appt.doctor_id,
          status: 'waiting',
        })
        .select('*')
        .single();

      if (visitErr) throw visitErr;

      await updateAppointmentStatus(appt.id, 'checked_in', createdVisit.id, patientId);
      toast.success(`Token #${nextToken} issued! Opening Vitals...`);
      setCheckInTarget(null);
      refetchAppts();
      queryClient.invalidateQueries({ queryKey: ['visitQueue'] });
      navigate(`/${slug}/nurse?patientId=${patientId}&visitId=${createdVisit.id}`);
    } catch (err: any) {
      toast.error(err?.message || 'Check-in failed');
    } finally {
      setCheckInLoading(false);
    }
  };

  const handleStartCheckIn = async (appt: ClinicAppointment) => {
    if (appt.appointment_date !== todayStr) {
      toast.error(`Add Entry / Check-In is only enabled for today (${todayStr}). This appointment is for ${appt.appointment_date}.`);
      return;
    }
    if (appt.patient_id) {
      await checkInPatientDirectlyToVitals(appt, appt.patient_id);
      return;
    }

    // Booked without QR -> Search possible matches by phone/name so Staff can pick or register new
    setCheckInTarget(appt);
    setCheckInSearch(appt.patient_phone || appt.patient_name);
    const { data } = await supabase
      .from('patients')
      .select('id, name, phone, registration_id, reg_no')
      .eq('clinic_id', clinic.id)
      .or(`phone.ilike.%${appt.patient_phone}%,name.ilike.%${appt.patient_name}%`)
      .limit(8);
    setCheckInMatches(data || []);
  };

  useEffect(() => {
    if (!checkInTarget || !clinic?.id || checkInSearch.trim().length < 2) return;
    const q = checkInSearch.trim();
    const timer = setTimeout(async () => {
      const { data } = await supabase
        .from('patients')
        .select('id, name, phone, registration_id, reg_no')
        .eq('clinic_id', clinic.id)
        .or(`phone.ilike.%${q}%,name.ilike.%${q}%,registration_id.ilike.%${q}%`)
        .limit(8);
      setCheckInMatches(data || []);
    }, 250);
    return () => clearTimeout(timer);
  }, [checkInTarget, clinic?.id, checkInSearch]);

  const filteredAppointments = useMemo(() => {
    return appointments.filter((a) => {
      if (customDateFilter) {
        if (a.appointment_date !== customDateFilter) return false;
      } else if (a.appointment_date < todayStr) {
        return false;
      }
      if (doctorFilter !== 'all' && a.doctor_id !== doctorFilter) return false;
      return true;
    });
  }, [appointments, customDateFilter, todayStr, doctorFilter]);

  const groupedDateSections = useMemo(() => {
    const map = new Map<string, ClinicAppointment[]>();
    for (const appt of filteredAppointments) {
      const list = map.get(appt.appointment_date) || [];
      list.push(appt);
      map.set(appt.appointment_date, list);
    }

    const formatSectionMeta = (dateStr: string) => {
      if (dateStr === todayStr) {
        return { label: 'Today', subLabel: format(new Date(`${dateStr}T00:00:00`), 'EEE, dd MMM yyyy') };
      }
      if (dateStr === tomorrowStr) {
        return { label: 'Tomorrow', subLabel: format(new Date(`${dateStr}T00:00:00`), 'EEE, dd MMM yyyy') };
      }
      if (dateStr === dayAfterStr) {
        return { label: 'Day After Tomorrow', subLabel: format(new Date(`${dateStr}T00:00:00`), 'EEE, dd MMM yyyy') };
      }
      return {
        label: format(new Date(`${dateStr}T00:00:00`), 'EEE, dd MMM yyyy'),
        subLabel: dateStr,
      };
    };

    if (customDateFilter) {
      const list = map.get(customDateFilter) || [];
      const meta = formatSectionMeta(customDateFilter);
      return [{ dateStr: customDateFilter, ...meta, items: list }];
    }

    const orderedDates: string[] = [todayStr];
    if (map.has(tomorrowStr)) orderedDates.push(tomorrowStr);
    if (map.has(dayAfterStr)) orderedDates.push(dayAfterStr);

    const laterDates = Array.from(map.keys())
      .filter((d) => d > dayAfterStr)
      .sort();
    orderedDates.push(...laterDates);

    return orderedDates.map((dateStr) => ({
      dateStr,
      ...formatSectionMeta(dateStr),
      items: map.get(dateStr) || [],
    }));
  }, [filteredAppointments, customDateFilter, todayStr, tomorrowStr, dayAfterStr]);

  const handleSaveScheduleDay = async (
    member: TeamMember,
    dayOfWeek: number,
    patch: Partial<ClinicStaffSchedule>
  ) => {
    if (!clinic?.id || !isOwner) return;
    setSavingDay(dayOfWeek);
    try {
      const existing = schedules.find(
        (s) => s.user_id === member.id && s.day_of_week === dayOfWeek
      );
      await upsertStaffSchedule(
        {
          clinic_id: clinic.id,
          user_id: member.id,
          staff_name: member.full_name,
          staff_role: member.role,
          day_of_week: dayOfWeek,
          start_time: patch.start_time ?? existing?.start_time ?? '09:00',
          end_time: patch.end_time ?? existing?.end_time ?? '17:00',
          is_24_hours: patch.is_24_hours ?? existing?.is_24_hours ?? false,
          slot_duration_mins: patch.slot_duration_mins ?? existing?.slot_duration_mins ?? 15,
          is_active: patch.is_active ?? existing?.is_active ?? true,
        },
        user?.id
      );
      await refetchSchedules();
      toast.success(`${DAY_SHORT[dayOfWeek]} schedule updated for ${member.full_name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save schedule');
    } finally {
      setSavingDay(null);
    }
  };

  return (
    <div className="w-full space-y-6 font-jakarta-sans pb-20">
      <PageBanner
        title="Appointments & Shifts"
        description="Phone, walk-in & QR self-booked appointments, two-way doctor availability, and 24/7 team shift management."
      >
        <img
          src={appointmentsImg}
          alt="Appointments & Shifts"
          className="h-24 sm:h-32 md:h-36 lg:h-40 w-auto object-contain select-none pointer-events-none drop-shadow-sm"
        />
      </PageBanner>

      {schemaMissing ? (
        <Card className="rounded-3xl border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 p-6">
          <div className="flex items-start gap-3 text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-sm">
              <h3 className="font-black">Appointments Database Migration Required</h3>
              <p className="text-xs leading-relaxed">
                Run{' '}
                <code className="px-1.5 py-0.5 rounded bg-amber-200/60 dark:bg-amber-900/60 font-mono">
                  supabase/migrations/20261221010000_clinic_appointments_and_shifts.sql
                </code>{' '}
                in your Supabase SQL Editor to activate Appointments, 24/7 Shifts &amp; Public QR Booking.
              </p>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {/* Tab Switcher + Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
            <div className="inline-flex items-center p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.05] dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setActiveTab('appointments')}
                className={cn(
                  'relative z-10 px-4 py-1.5 rounded-full text-xs font-extrabold transition-colors flex items-center gap-2 whitespace-nowrap',
                  activeTab === 'appointments'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {activeTab === 'appointments' && (
                  <motion.span
                    layoutId="appointments-tab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                  />
                )}
                <Calendar className="w-3.5 h-3.5" />
                Appointments ({filteredAppointments.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('schedules')}
                className={cn(
                  'relative z-10 px-4 py-1.5 rounded-full text-xs font-extrabold transition-colors flex items-center gap-2 whitespace-nowrap',
                  activeTab === 'schedules'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {activeTab === 'schedules' && (
                  <motion.span
                    layoutId="appointments-tab-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                  />
                )}
                <Clock className="w-3.5 h-3.5" />
                Doctor &amp; Staff Shifts
                {isOwner && pendingShiftCount > 0 && (
                  <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0 h-4 border-none rounded-full">
                    {pendingShiftCount}
                  </Badge>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setQrModalOpen(true)}
                className="h-9 rounded-full text-xs font-bold gap-1.5"
              >
                <QrCode className="w-3.5 h-3.5 text-primary" /> Clinic Booking QR
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setBookDate(customDateFilter || todayStr);
                  setBookModalOpen(true);
                }}
                className="h-9 rounded-full text-xs font-extrabold gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> New Appointment
              </Button>
            </div>
          </div>

          <SwipeableTabContent
            tabs={['appointments', 'schedules'] as const}
            value={activeTab}
            onChange={setActiveTab}
          >
          {activeTab === 'appointments' ? (
            <div className="space-y-4">
              {/* Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="date"
                    value={customDateFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomDateFilter(val);
                      if (val) {
                        setExpandedDateGroups((prev) => ({ ...prev, [val]: true }));
                      }
                    }}
                    title="Filter to a specific date (leave empty for Today + Upcoming dropdowns)"
                    className="w-auto h-9 rounded-xl text-xs font-bold bg-white/80 dark:bg-slate-900/60"
                  />
                  {customDateFilter && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setCustomDateFilter('')}
                      className="h-9 rounded-xl text-xs font-bold"
                    >
                      Today &amp; Upcoming
                    </Button>
                  )}
                  <Select value={doctorFilter} onValueChange={setDoctorFilter}>
                    <SelectTrigger aria-label="Filter by doctor" className="h-9 w-[160px] rounded-full px-3.5 text-xs font-bold">
                      <SelectValue placeholder="All Doctors" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all" className="text-xs font-bold">All Doctors</SelectItem>
                      {doctorsList.map((d) => (
                        <SelectItem key={d.id} value={d.id} className="text-xs font-bold">
                          {d.full_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => refetchAppts()}
                  className="h-9 rounded-xl text-xs font-bold gap-1.5"
                >
                  <RefreshCw className={cn('w-3.5 h-3.5', fetchingAppts && 'animate-spin')} />
                  Refresh
                </Button>
              </div>

              {/* Appointments Grouped Dropdown Sections */}
              <div className="space-y-3">
                {groupedDateSections.map((section) => {
                  const isExpanded = customDateFilter
                    ? true
                    : Boolean(expandedDateGroups[section.dateStr]);
                  const isTodaySection = section.dateStr === todayStr;
                  const activeCount = section.items.filter(
                    (a) => a.status === 'scheduled' || a.status === 'checked_in'
                  ).length;

                  return (
                    <div
                      key={section.dateStr}
                      id={`appt-date-group-${section.dateStr}`}
                      className={cn(
'rounded-[24px] border bg-white/90 dark:bg-slate-900/90 transition-all overflow-hidden',
                        highlightedDate === section.dateStr
                          ? 'border-blue-500 ring-2 ring-blue-500/30 shadow-md'
                          : 'border-slate-900/[0.07] dark:border-white/10'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDateGroups((prev) => ({
                            ...prev,
                            [section.dateStr]: !isExpanded,
                          }))
                        }
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04] transition-colors text-left"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <motion.span
                            animate={{ rotate: isExpanded ? 180 : 0 }}
                            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                            className="flex items-center justify-center shrink-0"
                          >
                            <ChevronDown className={cn('w-4 h-4 transition-colors', isExpanded ? 'text-primary' : 'text-muted-foreground')} />
                          </motion.span>
                          <div className="min-w-0 flex flex-wrap items-baseline gap-x-2">
                            <span className="text-sm font-black text-foreground">
                              {section.label}
                            </span>
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              {section.subLabel}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {!isTodaySection && (
                            <span className="hidden sm:inline-flex text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-full">
                              Entry locked until {section.dateStr}
                            </span>
                          )}
                          <Badge
                            variant="secondary"
                            className={cn(
                              'rounded-full text-[11px] font-black px-2.5 py-0.5 border-none',
                              isTodaySection
                                ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                : 'bg-slate-500/15 text-slate-700 dark:text-slate-200'
                            )}
                          >
                            {section.items.length} {section.items.length === 1 ? 'appt' : 'appts'}
                            {activeCount > 0 && activeCount !== section.items.length ? ` · ${activeCount} active` : ''}
                          </Badge>
                        </div>
                      </button>

                      <AppleDisclosure open={isExpanded} className="border-t border-slate-900/[0.05] dark:border-white/[0.06]">
                        <div className="p-3 sm:p-4 space-y-2.5">
                          {section.items.length === 0 ? (
                                <div className="py-7 px-4 text-center text-muted-foreground space-y-1.5">
                                  <Calendar className="w-7 h-7 mx-auto opacity-30" />
                                  <p className="text-xs font-bold">
                                    No appointments scheduled for {section.label.toLowerCase()} ({section.dateStr})
                                  </p>
                                  <p className="text-[11px]">
                                    Click <strong>New Appointment</strong> for phone/walk-in bookings, or share your <strong>Clinic Booking QR</strong>.
                                  </p>
                                </div>
                              ) : (
                                section.items.map((appt) => {
                                  const isTodayAppt = appt.appointment_date === todayStr;
                                  const { visitNotes, cancellationReason, demographics } = splitAppointmentNotes(appt);
                                  const unitShort =
                                    demographics?.ageUnit === 'months'
                                      ? 'Mo'
                                      : demographics?.ageUnit === 'days'
                                        ? 'Day'
                                        : 'Yrs';

                                  return (
                                    <Card key={appt.id} className="rounded-[20px]">
                                      <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div className="space-y-1 min-w-0">
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-xs font-black text-blue-600 dark:text-blue-400">
                                              {formatSlotDisplay(appt.slot_time)}
                                            </span>
                                            <span className="font-black text-sm text-foreground truncate">
                                              {demographics?.title ? `${demographics.title} ` : ''}{appt.patient_name}
                                            </span>
                                            {(demographics?.age || demographics?.sex) && (
                                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                                                {[
                                                  demographics?.age ? `${demographics.age} ${unitShort}` : '',
                                                  demographics?.sex || '',
                                                ].filter(Boolean).join(' · ')}
                                              </span>
                                            )}
                                            <span className="text-xs font-semibold text-muted-foreground">
                                              · {appt.patient_phone}
                                            </span>
                                            <span
                                              className={cn(
                                                'text-[10px] font-black uppercase tracking-wider',
                                                appt.status === 'checked_in'
                                                  ? 'text-emerald-600'
                                                  : appt.status === 'cancelled'
                                                    ? 'text-rose-500'
                                                    : 'text-amber-600'
                                              )}
                                            >
                                              · {appt.status.replace('_', ' ')}
                                            </span>
                                          </div>
                                          <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-2">
                                            <span className="font-bold text-foreground/80">{appt.doctor_name}</span>
                                            <span>· {appt.booking_source === 'qr_public' ? 'Public QR' : appt.booking_source === 'phone' ? 'Phone' : 'Walk-In'}</span>
                                            {appt.booked_via_qr && appt.patient_id && (
                                              <span className="text-emerald-600 font-bold">· QR Linked (Express Vitals)</span>
                                            )}
                                            {visitNotes && <span>· {visitNotes}</span>}
                                            {appt.status === 'cancelled' && cancellationReason && (
                                              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                                                · Cancel reason: {cancellationReason}
                                              </span>
                                            )}
                                          </p>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                          {appt.status === 'scheduled' && (
                                            <>
                                              <Button
                                                type="button"
                                                size="sm"
                                                disabled={checkInLoading || !isTodayAppt}
                                                onClick={() => handleStartCheckIn(appt)}
                                                title={
                                                  isTodayAppt
                                                    ? 'Check in and record vitals now'
                                                    : `Check-in is only allowed on ${appt.appointment_date}`
                                                }
                                                className={cn(
'h-8 rounded-full text-xs font-bold gap-1.5 border',
                                                  isTodayAppt
                                                    ? 'bg-emerald-500/[0.14] hover:bg-emerald-500/[0.22] text-emerald-700 dark:text-emerald-300 border-emerald-500/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)]'
                                                    : 'bg-slate-200/70 dark:bg-slate-800/70 border-transparent text-slate-500 dark:text-slate-400 cursor-not-allowed'
                                                )}
                                              >
                                                <UserCheck className="w-3.5 h-3.5" />
                                                {!isTodayAppt
                                                  ? `Check-In (${appt.appointment_date})`
                                                  : appt.patient_id
                                                    ? 'Check-In → Vitals'
                                                    : 'Match & Check-In'}
                                              </Button>
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={() => {
                                                  setCancelReason('');
                                                  setCancelTargetAppt(appt);
                                                }}
                                                className="h-8 rounded-xl text-xs font-bold text-rose-600"
                                              >
                                                Cancel
                                              </Button>
                                            </>
                                          )}
                                        </div>
                                      </CardContent>
                                    </Card>
                                  );
                                })
                              )}
                            </div>
                      </AppleDisclosure>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* ── TAB 2: DOCTOR & STAFF 24/7 SHIFTS + APPROVALS ── */
            <div className="space-y-6">
              {/* Organized Shift & Leave Approvals (Collapsible Dropdowns: Pending / Approved / Rejected) */}
              {(() => {
                const visibleRequests = isOwner
                  ? shiftRequests
                  : shiftRequests.filter((r) => r.user_id === user?.id);
                if (visibleRequests.length === 0) return null;

                const groupedApprovals: Array<{
                  key: 'pending' | 'approved' | 'rejected';
                  label: string;
                  dotClass: string;
                  badgeClass: string;
                  items: typeof visibleRequests;
                }> = (
                  [
                    {
                      key: 'pending' as const,
                      label: isOwner ? 'Pending Approval' : 'My Pending Requests',
                      dotClass: 'bg-amber-500',
                      badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                      items: visibleRequests.filter((r) => r.status === 'pending'),
                    },
                    {
                      key: 'approved' as const,
                      label: isOwner ? 'Approved History' : 'Approved Requests',
                      dotClass: 'bg-emerald-500',
                      badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                      items: visibleRequests.filter((r) => r.status === 'approved'),
                    },
                    {
                      key: 'rejected' as const,
                      label: isOwner ? 'Rejected History' : 'Declined Requests',
                      dotClass: 'bg-rose-500',
                      badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                      items: visibleRequests.filter((r) => r.status === 'rejected'),
                    },
                  ]
                ).filter((g) => g.items.length > 0);

                return (
                  <Card className="rounded-3xl border-slate-900/[0.06] dark:border-white/10 bg-white/90 dark:bg-slate-900/90">
                    <CardHeader className="pb-2.5">
                      <CardTitle className="text-sm font-black flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-amber-600" />
                          {isOwner ? 'Shift & Leave Approvals' : 'My Shift & Leave Requests'}
                        </span>
                        <Badge variant="secondary" className="rounded-full text-[10px] font-black px-2 py-0">
                          {visibleRequests.length}
                        </Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {groupedApprovals.map((group) => {
                        const isGroupOpen = approvalGroupsOpen[group.key];
                        return (
                          <div
                            key={group.key}
                            className="rounded-2xl border border-slate-900/[0.06] dark:border-white/[0.08] bg-white/60 dark:bg-slate-900/55 overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setApprovalGroupsOpen((prev) => ({
                                  ...prev,
                                  [group.key]: !prev[group.key],
                                }))
                              }
                              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04] transition-colors text-left"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <motion.span
                                  animate={{ rotate: isGroupOpen ? 180 : 0 }}
                                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                  className="flex items-center justify-center shrink-0"
                                >
                                  <ChevronDown className="w-4 h-4 text-muted-foreground" />
                                </motion.span>
                                <span className={cn('w-2 h-2 rounded-full shrink-0', group.dotClass)} />
                                <span className="text-xs font-black text-foreground truncate">
                                  {group.label}
                                </span>
                              </div>
                              <Badge
                                variant="secondary"
                                className={cn('rounded-full text-[10px] font-black border-none px-2 py-0 shrink-0', group.badgeClass)}
                              >
                                {group.items.length}
                              </Badge>
                            </button>

                            <AppleDisclosure open={isGroupOpen} className="border-t border-slate-900/[0.05] dark:border-white/[0.06]">
                              <div className="p-2.5 space-y-2">
                                {group.items.map((req) => (
                                      <div
                                        key={req.id}
                                        className="p-3 rounded-[18px] border border-slate-900/[0.06] dark:border-white/10 bg-white/90 dark:bg-slate-900/75 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                      >
                                        <div className="space-y-0.5 text-xs min-w-0">
                                          <p className="font-black text-foreground flex flex-wrap items-center gap-1.5">
                                            <span>{req.requester_name}</span>
                                            <span className="text-muted-foreground font-semibold">({req.requester_role})</span>
                                            <span
                                              className={cn(
                                                'text-[10px] font-black uppercase',
                                                req.status === 'pending'
                                                  ? 'text-amber-600'
                                                  : req.status === 'approved'
                                                    ? 'text-emerald-600'
                                                    : 'text-rose-500'
                                              )}
                                            >
                                              · {req.status}
                                            </span>
                                          </p>
                                          <p className="text-muted-foreground leading-snug">
                                            {(req.request_type === 'leave' || /^\[LEAVE\b/i.test(req.reason || '')) ? (
                                              <>
                                                <strong>Full-Day Leave</strong>
                                                {Array.isArray(req.target_dates) && req.target_dates.length > 0 && (
                                                  <span> ({req.target_dates.length} {req.target_dates.length === 1 ? 'day' : 'days'})</span>
                                                )}
                                              </>
                                            ) : (
                                              <>
                                                {DAY_NAMES[req.day_of_week]} →{' '}
                                                <strong>
                                                  {req.requested_is_24_hours
                                                    ? '24/7'
                                                    : `${formatSlotDisplay(req.requested_start_time)} – ${formatSlotDisplay(req.requested_end_time)}`}
                                                </strong>
                                              </>
                                            )}
                                            {req.reason ? ` · "${req.reason}"` : ''}
                                          </p>
                                        </div>
                                        {isOwner && req.status === 'pending' && (
                                          <div className="flex items-center gap-2 shrink-0">
                                            <Button
                                              type="button"
                                              size="sm"
                                              onClick={() => {
                                                setReviewTargetReq(req);
                                                setReviewRejectMode(false);
                                                setReviewRemarks('');
                                              }}
                                              className="h-8 rounded-full text-xs font-bold"
                                            >
                                              Review &amp; Decide
                                            </Button>
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                            </AppleDisclosure>
                          </div>
                        );
                      })}
                    </CardContent>
                  </Card>
                );
              })()}

              {/* Team Schedule Viewer / Owner Editor */}
              <Card className="rounded-[24px]">
                <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-base font-black flex items-center gap-2">
                      <Users className="w-4 h-4 text-primary" />
                      {isOwner ? 'Configure Doctor & Staff Shifts (24/7 Supported)' : 'Clinic Duty Schedules'}
                    </CardTitle>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShiftReqOpen(true)}
                    className="rounded-xl text-xs font-bold gap-1.5 self-start sm:self-auto"
                  >
                    <Send className="w-3.5 h-3.5" /> Change Shift Request
                  </Button>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Role-Organized Collapsible Member Groups */}
                  <div className="space-y-2">
                    {([
                      { key: 'owner' as const, label: 'Clinic Owner' },
                      { key: 'doctor' as const, label: 'Doctors' },
                      { key: 'staff' as const, label: 'Staff & Nurses' },
                    ]).map((group) => {
                      const membersInRole = teamMembers.filter((m) => m.role === group.key);
                      if (membersInRole.length === 0) return null;
                      const isExpanded = expandedRoles[group.key];
                      return (
                        <div key={group.key} className="rounded-2xl border border-border/70 bg-muted/20 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setExpandedRoles((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                            className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-black text-foreground hover:bg-muted/40 transition-colors"
                          >
                            <span className="flex items-center gap-2">
                              <motion.span
                                animate={{ rotate: isExpanded ? 180 : 0 }}
                                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                className="flex items-center justify-center shrink-0"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </motion.span>
                              {group.label}
                              <Badge variant="secondary" className="text-[10px] font-bold px-1.5 py-0">
                                {membersInRole.length}
                              </Badge>
                            </span>
                            <span className="text-[10px] font-semibold text-muted-foreground">
                              {isExpanded ? 'Collapse' : 'Expand'}
                            </span>
                          </button>
                          <AppleDisclosure open={isExpanded}>
                            <div className="px-3 pb-3 pt-1 flex flex-wrap gap-2">
                              {membersInRole.map((m) => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => setEditingMemberId(m.id)}
                                      className={cn(
'px-3.5 py-2 rounded-full border text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5',
                                        effectiveEditMember?.id === m.id
                                          ? 'bg-primary/[0.15] text-primary border-primary/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)]'
                                          : 'bg-white/75 dark:bg-slate-900/60 border-slate-900/[0.08] dark:border-white/10 hover:bg-white dark:hover:bg-slate-800/80'
                                      )}
                                    >
                                      <Stethoscope className="w-3.5 h-3.5" />
                                      {m.full_name}
                                    </button>
                                  ))}
                                </div>
                          </AppleDisclosure>
                        </div>
                      );
                    })}
                  </div>

                  {doctorsList.length > 0 &&
                    !schedules.some(
                      (s) => s.is_active && (s.staff_role === 'doctor' || s.staff_role === 'owner')
                    ) && (
                      <div className="rounded-2xl border border-amber-300/80 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>No Doctor or Owner shifts are enabled yet.</strong> Patients scanning your Public Booking QR only see Doctors/Owners with active days. Select a Doctor above and turn on their days.
                        </span>
                      </div>
                    )}

                  {effectiveEditMember && (
                    <div className="divide-y divide-border/60 rounded-2xl border border-border overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-muted/40 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-black text-foreground">
                          <Stethoscope className="w-3.5 h-3.5 text-primary" />
                          <span>Configuring shifts for: {effectiveEditMember.full_name}</span>
                          <Badge variant="secondary" className="text-[10px] uppercase font-black px-2 py-0 rounded-full">
                            {effectiveEditMember.role === 'staff' ? 'Staff / Nurse (Internal)' : effectiveEditMember.role}
                          </Badge>
                        </div>
                      </div>
                      {DAY_NAMES.map((dayName, dow) => {
                        const s = schedules.find(
                          (item) => item.user_id === effectiveEditMember.id && item.day_of_week === dow
                        );
                        const isActive = s?.is_active ?? false;
                        const is24h = s?.is_24_hours ?? false;
                        const startT = s?.start_time ?? '09:00';
                        const endT = s?.end_time ?? '17:00';
                        const slotMins = s?.slot_duration_mins ?? 15;

                        return (
                          <div
                            key={dow}
                            className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white/60 dark:bg-slate-900/45"
                          >
                            <div className="flex items-center gap-3 min-w-[140px]">
                              <Switch
                                checked={isActive}
                                disabled={!isOwner || savingDay === dow}
                                onCheckedChange={(checked) =>
                                  handleSaveScheduleDay(effectiveEditMember, dow, { is_active: checked })
                                }
                              />
                              <span className={cn('text-xs font-black', !isActive && 'text-muted-foreground')}>
                                {dayName}
                              </span>
                            </div>

                            {isActive ? (
                              <div className="flex flex-wrap items-center gap-2.5">
                                <label className="flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={is24h}
                                    disabled={!isOwner || savingDay === dow}
                                    onChange={(e) =>
                                      handleSaveScheduleDay(effectiveEditMember, dow, {
                                        is_24_hours: e.target.checked,
                                        is_active: true,
                                      })
                                    }
                                  />
                                  24/7
                                </label>

                                {!is24h && (
                                  <>
                                    <Input
                                      type="time"
                                      value={startT}
                                      disabled={!isOwner || savingDay === dow}
                                      onChange={(e) =>
                                        handleSaveScheduleDay(effectiveEditMember, dow, {
                                          start_time: e.target.value,
                                          is_active: true,
                                        })
                                      }
                                      className="w-auto h-8 rounded-lg text-xs font-bold"
                                    />
                                    <span className="text-xs text-muted-foreground">to</span>
                                    <Input
                                      type="time"
                                      value={endT}
                                      disabled={!isOwner || savingDay === dow}
                                      onChange={(e) =>
                                        handleSaveScheduleDay(effectiveEditMember, dow, {
                                          end_time: e.target.value,
                                          is_active: true,
                                        })
                                      }
                                      className="w-auto h-8 rounded-lg text-xs font-bold"
                                    />
                                  </>
                                )}

                                <select
                                  value={slotMins}
                                  disabled={!isOwner || savingDay === dow}
                                  onChange={(e) =>
                                    handleSaveScheduleDay(effectiveEditMember, dow, {
                                      slot_duration_mins: Number(e.target.value),
                                      is_active: true,
                                    })
                                  }
                                  className="h-8 rounded-lg border border-input bg-background px-2 text-xs font-bold"
                                >
                                  <option value={10}>10m slots</option>
                                  <option value={15}>15m slots</option>
                                  <option value={20}>20m slots</option>
                                  <option value={30}>30m slots</option>
                                </select>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground font-medium">Off Duty</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
          </SwipeableTabContent>
        </>
      )}

      {/* New Appointment Modal (Phone / Walk-In + QR Scan + Two-Way Availability) */}
      <Dialog open={bookModalOpen} onOpenChange={setBookModalOpen}>
        <DialogContent className="w-[95vw] max-w-xl max-h-[88dvh] overflow-y-auto rounded-3xl p-5 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-black">Book Appointment (Walk-In / Phone)</DialogTitle>
            <DialogDescription className="text-xs">
              Scan patient QR, pick an existing patient, or enter Name &amp; Mobile with live doctor availability.
            </DialogDescription>
          </DialogHeader>

          <PaperTicket fold className="border-0 bg-transparent p-0 shadow-none">
          <form onSubmit={handleCreateAppointment} className="space-y-4">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.05] dark:border-white/[0.08]">
              {(['phone', 'walk_in'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setBookingSource(src)}
                  className={cn(
                    'py-2 rounded-full text-xs font-extrabold uppercase tracking-wide transition-all',
                    bookingSource === src
                      ? 'bg-white dark:bg-slate-800 text-primary shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {src === 'phone' ? 'Phone Call' : 'Walk-In Desk'}
                </button>
              ))}
            </div>

            {/* Search or QR Scan */}
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={patientSearchQuery}
                  onChange={(e) => setPatientSearchQuery(e.target.value)}
                  placeholder="Search existing patient (name / phone / Reg ID)..."
                  className="pl-8 h-9 rounded-xl text-xs"
                />
              </div>
              {bookingSource === 'walk_in' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setScannerOpen(true)}
                  className="h-9 rounded-xl text-xs font-bold gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5 text-indigo-600" /> Scan QR
                </Button>
              )}
            </div>

            {patientMatches.length > 0 && (
              <div className="rounded-xl border border-border divide-y divide-border/50 max-h-32 overflow-y-auto">
                {patientMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setBookPatientId(p.id);
                      setBookName(p.name);
                      setBookPhone(p.phone || '');
                      setBookRegNo(p.registration_id || p.reg_no || '');
                      setBookPatientType('old');
                      setPatientMatches([]);
                      setPatientSearchQuery('');
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-muted/50 flex justify-between"
                  >
                    <span className="font-bold">{p.name}</span>
                    <span className="text-muted-foreground">{p.phone}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Patient Name *</Label>
                <Input value={bookName} onChange={(e) => setBookName(e.target.value)} className="h-9 rounded-xl text-xs" required />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Mobile Number *</Label>
                <Input
                  value={bookPhone}
                  onChange={(e) => setBookPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className="h-9 rounded-xl text-xs"
                  required
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-bold">Date &amp; Two-Way Availability</Label>
              <Input
                type="date"
                min={todayStr}
                value={bookDate}
                onChange={(e) => {
                  setBookDate(e.target.value);
                  setBookTime('');
                  setBookDoctorId('');
                }}
                className="w-auto h-9 rounded-xl text-xs font-bold"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-muted/60">
              <button
                type="button"
                onClick={() => {
                  setPickMode('by_doctor');
                  setBookTime('');
                }}
                className={cn(
                  'py-1.5 rounded-lg text-xs font-bold',
                  pickMode === 'by_doctor' ? 'bg-background shadow-xs' : 'text-muted-foreground'
                )}
              >
                By Doctor → Free Slots
              </button>
              <button
                type="button"
                onClick={() => {
                  setPickMode('by_time');
                  setBookTime('');
                  setBookDoctorId('');
                }}
                className={cn(
                  'py-1.5 rounded-lg text-xs font-bold',
                  pickMode === 'by_time' ? 'bg-background shadow-xs' : 'text-muted-foreground'
                )}
              >
                By Time → Free Doctors
              </button>
            </div>

            {bookDoctorsForDay.length === 0 ? (
              <p className="text-xs text-amber-600 font-semibold">
                No doctors available on {bookDate} ({DAY_NAMES[bookDow]}).
              </p>
            ) : pickMode === 'by_doctor' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {bookDoctorsForDay.map((d) => (
                    <button
                      key={d.user_id}
                      type="button"
                      onClick={() => {
                        setBookDoctorId(d.user_id);
                        setBookTime('');
                      }}
                      className={cn(
'px-3.5 py-1.5 rounded-full border text-xs font-bold transition-all',
                        effectiveBookDocId === d.user_id
                          ? 'bg-primary/[0.15] text-primary border-primary/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]'
                          : 'bg-white/75 dark:bg-slate-900/60 border-slate-900/[0.08] dark:border-white/10 hover:bg-white'
                      )}
                    >
                      {d.staff_name}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto">
                  {bookDoctorSlots.allSlots.map((slot) => {
                    const isBooked = bookDoctorSlots.bookedSet.has(slot);
                    return (
                      <button
                        key={slot}
                        type="button"
                        disabled={isBooked}
                        onClick={() => setBookTime(slot)}
                        className={cn(
                          'py-1.5 rounded-full border text-xs font-bold transition-all',
                          isBooked
                            ? 'bg-muted/40 text-muted-foreground/40 line-through cursor-not-allowed border-transparent'
                            : bookTime === slot
                              ? 'bg-emerald-500/[0.15] text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                              : 'bg-white/75 dark:bg-slate-900/60 border-slate-900/[0.08] dark:border-white/10 hover:bg-white'
                        )}
                      >
                        {formatSlotDisplay(slot)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-36 overflow-y-auto">
                  {bookAllTimesForDay.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setBookTime(t);
                        setBookDoctorId('');
                      }}
                      className={cn(
                        'py-1.5 rounded-full border text-xs font-bold transition-all',
                        bookTime === t
                          ? 'bg-primary/[0.15] text-primary border-primary/35'
                          : 'bg-white/75 dark:bg-slate-900/60 border-slate-900/[0.08] dark:border-white/10 hover:bg-white'
                      )}
                    >
                      {formatSlotDisplay(t)}
                    </button>
                  ))}
                </div>
                {bookTime && (
                  <div className="flex flex-wrap gap-1.5">
                    {bookDoctorsAtTime.map((doc) => (
                      <button
                        key={doc.user_id}
                        type="button"
                        disabled={doc.isBooked}
                        onClick={() => setBookDoctorId(doc.user_id)}
                        className={cn(
                          'px-3.5 py-1.5 rounded-full border text-xs font-bold transition-all',
                          doc.isBooked
                            ? 'bg-muted/40 text-muted-foreground/40 line-through cursor-not-allowed border-transparent'
                            : bookDoctorId === doc.user_id
                              ? 'bg-emerald-500/[0.15] text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                              : 'bg-white/75 dark:bg-slate-900/60 border-slate-900/[0.08] dark:border-white/10 hover:bg-white'
                        )}
                      >
                        {doc.staff_name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <DialogFooter>
              <PaperButton type="submit" loading={savingBooking} disabled={!bookTime} className="w-full rounded-full font-bold">
                {savingBooking ? 'Saving...' : 'Save Appointment'}
              </PaperButton>
            </DialogFooter>
          </form>
          </PaperTicket>
        </DialogContent>
      </Dialog>

      {/* Check-In Patient Match Dialog (when booked without QR) */}
      <Dialog open={!!checkInTarget} onOpenChange={(open) => !open && setCheckInTarget(null)}>
        <DialogContent className="sm:max-w-md rounded-3xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base font-black">Check-In: {checkInTarget?.patient_name}</DialogTitle>
            <DialogDescription className="text-xs">
              Booked without QR ({checkInTarget?.patient_phone}). Pick an existing patient to go straight to Vitals, or register as a new patient.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <Input
              value={checkInSearch}
              onChange={(e) => setCheckInSearch(e.target.value)}
              placeholder="Search patient by name, phone, or Reg ID..."
              className="h-9 rounded-xl text-xs"
            />
            <div className="max-h-48 overflow-y-auto space-y-1.5">
              {checkInMatches.map((p) => (
                <div
                  key={p.id}
                  className="p-2.5 rounded-xl border border-border flex items-center justify-between gap-2"
                >
                  <div className="text-xs min-w-0">
                    <p className="font-bold truncate">{p.name}</p>
                    <p className="text-muted-foreground">{p.phone} · {p.registration_id || p.reg_no || ''}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="success"
                    disabled={checkInLoading}
                    onClick={() => checkInTarget && checkInPatientDirectlyToVitals(checkInTarget, p.id)}
                    className="h-8 rounded-full text-xs font-bold shrink-0"
                  >
                    Vitals →
                  </Button>
                </div>
              ))}
              {checkInMatches.length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-4">No matching existing patients found.</p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={!checkInTarget || checkInTarget.appointment_date !== todayStr}
              onClick={() => {
                if (!checkInTarget) return;
                if (checkInTarget.appointment_date !== todayStr) {
                  toast.error(`Add Entry is only enabled on ${checkInTarget.appointment_date}.`);
                  return;
                }
                const { demographics } = splitAppointmentNotes(checkInTarget);
                const paramsObj: Record<string, string> = {
                  prefillName: checkInTarget.patient_name,
                  prefillPhone: checkInTarget.patient_phone,
                  apptId: checkInTarget.id,
                  doctorId: checkInTarget.doctor_id,
                };
                if (demographics?.title) paramsObj.prefillTitle = demographics.title;
                if (demographics?.age) paramsObj.prefillAge = demographics.age;
                if (demographics?.ageUnit) paramsObj.prefillAgeUnit = demographics.ageUnit;
                if (demographics?.sex) paramsObj.prefillSex = demographics.sex;

                const q = new URLSearchParams(paramsObj).toString();
                setCheckInTarget(null);
                navigate(`/${slug}/nurse?${q}`);
              }}
              className="w-full rounded-xl font-bold text-xs"
            >
              Register New Patient in Entry →
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Clinic Public Booking QR Dialog */}
      <Dialog open={qrModalOpen} onOpenChange={setQrModalOpen}>
        <DialogContent className="sm:max-w-sm rounded-3xl p-6 text-center space-y-4">
          <DialogHeader>
            <DialogTitle className="text-base font-black text-center">Clinic Appointment QR</DialogTitle>
            <DialogDescription className="text-xs text-center">
              Patients can scan this QR (also printed on prescriptions) to book appointments directly for {clinic?.name}.
            </DialogDescription>
          </DialogHeader>
          {bookingQrDataUrl && (
            <img src={bookingQrDataUrl} alt="Clinic Booking QR" className="w-48 h-48 mx-auto rounded-2xl border p-2 bg-white" />
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(publicBookingUrl);
                toast.success('Booking link copied!');
              }}
              className="flex-1 rounded-xl text-xs font-bold gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" /> Copy Link
            </Button>
            {bookingQrDataUrl && (
              <a
                href={bookingQrDataUrl}
                download={`${slug || 'clinic'}-booking-qr.png`}
                className="flex-1 inline-flex items-center justify-center rounded-xl text-xs font-bold gap-1.5 bg-primary text-primary-foreground h-9 px-3"
              >
                <Download className="w-3.5 h-3.5" /> Download QR
              </a>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Change Shift / Leave / Permission Request Dialog */}
      <Dialog open={shiftReqOpen} onOpenChange={setShiftReqOpen}>
        <DialogContent className="sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-black">Change Shift / Leave Request</DialogTitle>
            <DialogDescription className="text-xs">
              Select specific dates or a continuous date range and send for Clinic Owner approval.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {(isOwner || roles.includes('superadmin')) && teamMembers.length > 0 && (
              <div className="space-y-1">
                <Label className="text-xs font-bold">Request For</Label>
                <select
                  value={reqTargetUserId || (teamMembers.some((m) => m.id === user?.id) ? user?.id || '' : teamMembers[0]?.id || '')}
                  onChange={(e) => setReqTargetUserId(e.target.value)}
                  className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs font-bold"
                >
                  {teamMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-3 gap-1.5">
              {([
                { id: 'shift_change' as const, label: 'Shift Change' },
                { id: 'leave' as const, label: 'Leave' },
                { id: 'permission' as const, label: 'Permission' },
              ]).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setReqType(t.id)}
                  className={cn(
                    'py-2 px-2 rounded-xl border text-xs font-bold transition-colors',
                    reqType === t.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background border-border hover:bg-muted/50'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setReqDateMode('multiple')}
                className={cn(
                  'py-1.5 px-2.5 rounded-xl border text-[11px] font-bold transition-colors',
                  reqDateMode === 'multiple'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-background border-border hover:bg-muted/50'
                )}
              >
                Specific / Multiple Dates
              </button>
              <button
                type="button"
                onClick={() => setReqDateMode('range')}
                className={cn(
                  'py-1.5 px-2.5 rounded-xl border text-[11px] font-bold transition-colors',
                  reqDateMode === 'range'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-background border-border hover:bg-muted/50'
                )}
              >
                Continuous Date Range
              </button>
            </div>

            <div className="flex justify-center rounded-2xl border border-border bg-muted/20 p-2">
              {reqDateMode === 'multiple' ? (
                <DateCalendar
                  mode="multiple"
                  selected={reqDates}
                  onSelect={(dates) => {
                    const list = dates || [];
                    setReqDates(list);
                    if (list[0]) setReqDay(list[0].getDay());
                  }}
                />
              ) : (
                <DateCalendar
                  mode="range"
                  selected={reqRange}
                  onSelect={(range) => {
                    setReqRange(range);
                    if (range?.from) setReqDay(range.from.getDay());
                  }}
                />
              )}
            </div>

            {reqType !== 'leave' && (
              <>
                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input type="checkbox" checked={req24h} onChange={(e) => setReq24h(e.target.checked)} />
                  24/7 Availability
                </label>
                {!req24h && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">From</Label>
                      <Input type="time" value={reqStart} onChange={(e) => setReqStart(e.target.value)} className="h-9 rounded-xl text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">To</Label>
                      <Input type="time" value={reqEnd} onChange={(e) => setReqEnd(e.target.value)} className="h-9 rounded-xl text-xs" />
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="space-y-1">
              <Label className="text-xs font-bold">Reason (Optional)</Label>
              <Input
                value={reqReason}
                onChange={(e) => setReqReason(e.target.value)}
                placeholder="Personal leave, swap, emergency, short permission..."
                className="h-9 rounded-xl text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              disabled={submittingReq || !clinic?.id || !user?.id}
              onClick={async () => {
                if (!clinic?.id || !user?.id || submittingReqRef.current) return;
                const dateLabel =
                  reqDateMode === 'range'
                    ? reqRange?.from
                      ? `${format(reqRange.from, 'dd MMM yyyy')}${reqRange.to ? ` – ${format(reqRange.to, 'dd MMM yyyy')}` : ''}`
                      : ''
                    : reqDates
                        .slice()
                        .sort((a, b) => a.getTime() - b.getTime())
                        .map((d) => format(d, 'dd MMM yyyy'))
                        .join(', ');
                if (!dateLabel) {
                  toast.error('Please select at least one date on the calendar.');
                  return;
                }
                const typeLabel =
                  reqType === 'leave' ? 'LEAVE' : reqType === 'permission' ? 'PERMISSION' : 'SHIFT CHANGE';
                const formattedReason = `[${typeLabel} · ${dateLabel}]${reqReason.trim() ? ` ${reqReason.trim()}` : ''}`;

                const expandedTargetDates: string[] = [];
                if (reqDateMode === 'range' && reqRange?.from) {
                  const start = new Date(reqRange.from);
                  start.setHours(0, 0, 0, 0);
                  const end = new Date(reqRange.to || reqRange.from);
                  end.setHours(0, 0, 0, 0);
                  for (let d = new Date(start); d <= end && expandedTargetDates.length < 120; d.setDate(d.getDate() + 1)) {
                    expandedTargetDates.push(format(d, 'yyyy-MM-dd'));
                  }
                } else {
                  reqDates.forEach((d) => expandedTargetDates.push(format(d, 'yyyy-MM-dd')));
                }
                const uniqueTargetDates = Array.from(new Set(expandedTargetDates)).sort();

                const canPickMember = (isOwner || roles.includes('superadmin')) && teamMembers.length > 0;
                const chosenId = canPickMember
                  ? (reqTargetUserId || (teamMembers.some((m) => m.id === user.id) ? user.id : teamMembers[0]?.id || user.id))
                  : user.id;
                const chosenMember = teamMembers.find((m) => m.id === chosenId || m.alt_id === chosenId);

                submittingReqRef.current = true;
                setSubmittingReq(true);
                try {
                  await submitShiftChangeRequest({
                    clinicId: clinic.id,
                    clinicOwnerId: clinic.owner_id,
                    userId: chosenMember?.id || chosenId,
                    requesterName: chosenMember?.full_name || profile?.full_name || user.email || 'Team Member',
                    requesterRole: chosenMember?.role || (roles.includes('doctor') ? 'doctor' : roles.includes('owner') ? 'owner' : 'staff'),
                    dayOfWeek: reqDay,
                    startTime: reqType === 'leave' ? '00:00' : reqStart,
                    endTime: reqType === 'leave' ? '00:00' : reqEnd,
                    is24Hours: reqType === 'leave' ? false : req24h,
                    requestType: reqType,
                    targetDates: uniqueTargetDates,
                    reason: formattedReason,
                  });
                  toast.success(`${typeLabel} request sent to Clinic Owner!`);
                  setShiftReqOpen(false);
                  setReqReason('');
                  refetchShiftRequests();
                } catch (err: any) {
                  toast.error(err?.message || 'Failed to submit request');
                } finally {
                  submittingReqRef.current = false;
                  setSubmittingReq(false);
                }
              }}
              className="w-full rounded-xl font-bold text-xs"
            >
              {submittingReq && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
              Send Approval Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Owner Approval Review Dialog (Opens on Notification Click or Review Button; Never Auto-Approves) */}
      <Dialog
        open={Boolean(reviewTargetReq)}
        onOpenChange={(open) => {
          if (!open && !reviewingReq) {
            setReviewTargetReq(null);
            setReviewRejectMode(false);
            setReviewRemarks('');
          }
        }}
      >
        <DialogContent className="relative overflow-hidden max-w-md w-[94vw] rounded-[28px] border border-slate-900/[0.08] dark:border-white/[0.08] bg-white/90 dark:bg-slate-900/90 shadow-2xl p-6">
          <PaperStamp
            show={reviewingReq && !reviewRejectMode}
            label="APPROVED"
            subLabel="REQUEST"
            className="right-4 top-4"
          />
          {reviewTargetReq && (() => {
            const isLeaveReq =
              reviewTargetReq.request_type === 'leave' || /^\[LEAVE\b/i.test(reviewTargetReq.reason || '');
            const isPermReq =
              reviewTargetReq.request_type === 'permission' || /^\[PERMISSION\b/i.test(reviewTargetReq.reason || '');
            const kindLabel = isLeaveReq ? 'Full-Day Leave' : isPermReq ? 'Short Permission' : 'Shift Change';
            const datesList: string[] = Array.isArray(reviewTargetReq.target_dates) ? reviewTargetReq.target_dates : [];

            return (
              <>
                <DialogHeader className="space-y-2 text-left">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                    </div>
                    <div>
                      <DialogTitle className="text-base font-black text-foreground">
                        Review {kindLabel} Request
                      </DialogTitle>
                      <p className="text-xs font-bold text-primary">
                        {reviewTargetReq.requester_name} ({reviewTargetReq.requester_role})
                      </p>
                    </div>
                  </div>
                  <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
                    {isLeaveReq
                      ? 'Approving will block appointment assignments for this member on the dates below.'
                      : isPermReq
                        ? 'Approving will block slots only during the permission time frame below.'
                        : 'Approving updates the shift schedule and notifies this member.'}
                  </DialogDescription>
                </DialogHeader>

                <div className="rounded-2xl border border-border/70 bg-muted/30 p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground font-semibold">Request Type</span>
                    <span className="font-black text-foreground">{kindLabel}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground font-semibold">Date(s)</span>
                    <span className="font-bold text-foreground text-right">
                      {datesList.length > 0
                        ? datesList.length === 1
                          ? datesList[0]
                          : `${datesList[0]} – ${datesList[datesList.length - 1]} (${datesList.length} days)`
                        : DAY_NAMES[reviewTargetReq.day_of_week]}
                    </span>
                  </div>
                  {!isLeaveReq && (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground font-semibold">Hours</span>
                      <span className="font-bold text-foreground">
                        {reviewTargetReq.requested_is_24_hours
                          ? '24/7'
                          : `${formatSlotDisplay(reviewTargetReq.requested_start_time)} – ${formatSlotDisplay(reviewTargetReq.requested_end_time)}`}
                      </span>
                    </div>
                  )}
                  {reviewTargetReq.reason && (
                    <div className="pt-1 border-t border-border/50">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                        Details / Note
                      </span>
                      <p className="font-medium text-foreground mt-0.5">{reviewTargetReq.reason}</p>
                    </div>
                  )}
                </div>

                {reviewRejectMode && (
                  <div className="space-y-2 pt-1">
                    <Label htmlFor="shift-reject-remarks" className="text-xs font-bold text-foreground">
                      Rejection Remarks for {reviewTargetReq.requester_name}
                    </Label>
                    <Input
                      id="shift-reject-remarks"
                      value={reviewRemarks}
                      onChange={(e) => setReviewRemarks(e.target.value)}
                      disabled={reviewingReq}
                      maxLength={180}
                      placeholder="e.g. Heavy OPD scheduled, please pick another date..."
                      className="h-10 rounded-2xl text-xs bg-white/80 dark:bg-slate-800/75"
                      autoFocus
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {['Heavy OPD day', 'Insufficient doctor coverage', 'Please reschedule'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setReviewRemarks(preset)}
                          className={cn(
                            'px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors',
                            reviewRemarks === preset
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-muted/60 text-muted-foreground border-border hover:bg-rose-50 dark:hover:bg-rose-950/30'
                          )}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <DialogFooter className="flex flex-row gap-2 sm:justify-end pt-2">
                  {!reviewRejectMode ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={reviewingReq}
                        onClick={() => setReviewRejectMode(true)}
                        className="rounded-full font-bold text-xs text-rose-600 border-rose-300/70 flex-1 sm:flex-none"
                      >
                        Reject
                      </Button>
                      <Button
                        type="button"
                        disabled={reviewingReq}
                        onClick={async () => {
                          setReviewingReq(true);
                          try {
                            await reviewShiftChangeRequest({
                              request: reviewTargetReq,
                              decision: 'approved',
                              reviewerId: user?.id,
                            });
                            toast.success(
                              isLeaveReq
                                ? `Leave approved! ${reviewTargetReq.requester_name} notified & blocked from bookings.`
                                : `${kindLabel} approved & ${reviewTargetReq.requester_name} notified!`
                            );
                            setReviewTargetReq(null);
                            refetchShiftRequests();
                            refetchSchedules();
                            queryClient.invalidateQueries({ queryKey: ['clinicShiftRequests', clinic?.id] });
                          } catch (err: any) {
                            toast.error(err?.message || 'Failed to approve request');
                          } finally {
                            setReviewingReq(false);
                          }
                        }}
                        className="rounded-full font-black text-xs bg-emerald-600 hover:bg-emerald-700 text-white flex-1 sm:flex-none"
                      >
                        {reviewingReq && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                        Approve
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={reviewingReq}
                        onClick={() => {
                          setReviewRejectMode(false);
                          setReviewRemarks('');
                        }}
                        className="rounded-full font-bold text-xs flex-1 sm:flex-none"
                      >
                        Back
                      </Button>
                      <Button
                        type="button"
                        disabled={reviewingReq || !reviewRemarks.trim()}
                        onClick={async () => {
                          if (!reviewRemarks.trim()) {
                            toast.error('Please enter rejection remarks');
                            return;
                          }
                          setReviewingReq(true);
                          try {
                            await reviewShiftChangeRequest({
                              request: reviewTargetReq,
                              decision: 'rejected',
                              reviewerId: user?.id,
                              remarks: reviewRemarks,
                            });
                            toast.info(`Request declined & ${reviewTargetReq.requester_name} notified`);
                            setReviewTargetReq(null);
                            setReviewRejectMode(false);
                            setReviewRemarks('');
                            refetchShiftRequests();
                            queryClient.invalidateQueries({ queryKey: ['clinicShiftRequests', clinic?.id] });
                          } catch (err: any) {
                            toast.error(err?.message || 'Failed to reject request');
                          } finally {
                            setReviewingReq(false);
                          }
                        }}
                        className="rounded-full font-black text-xs bg-rose-600 hover:bg-rose-700 text-white flex-1 sm:flex-none"
                      >
                        {reviewingReq && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                        Confirm Reject
                      </Button>
                    </>
                  )}
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Cancel Appointment Warning Confirmation Overlay */}
      <Dialog
        open={Boolean(cancelTargetAppt)}
        onOpenChange={(open) => {
          if (!open && !cancellingAppt) {
            setCancelTargetAppt(null);
            setCancelReason('');
          }
        }}
      >
        <DialogContent className="max-w-md w-[94vw] rounded-[28px] border border-slate-900/[0.08] dark:border-white/[0.08] bg-white/90 dark:bg-slate-900/90 shadow-2xl p-6">
          {cancelTargetAppt && (
            <>
              <DialogHeader className="space-y-2.5 text-left">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  </div>
                  <div>
                    <DialogTitle className="text-base font-black text-foreground">
                      Cancel Appointment?
                    </DialogTitle>
                    <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                      {cancelTargetAppt.patient_name} · {formatSlotDisplay(cancelTargetAppt.slot_time)}
                    </p>
                  </div>
                </div>
                <DialogDescription className="text-xs sm:text-sm text-muted-foreground leading-relaxed pt-1">
                  Warning: Cancelling <strong>{cancelTargetAppt.patient_name}</strong>&apos;s appointment with <strong>{cancelTargetAppt.doctor_name}</strong> on <strong>{cancelTargetAppt.appointment_date}</strong> will immediately release this time slot for other bookings.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-2 pt-1">
                <Label htmlFor="staff-cancel-reason" className="text-xs font-bold text-foreground">
                  Message / Reason for Patient <span className="text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <Input
                  id="staff-cancel-reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  disabled={cancellingAppt}
                  maxLength={180}
                  placeholder="e.g. Doctor unavailable today, please pick another slot..."
                  className="h-10 rounded-2xl text-xs bg-white/75 dark:bg-slate-800/70"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Doctor unavailable today',
                    'Emergency schedule change',
                    'Please book next available slot',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={cancellingAppt}
                      onClick={() => setCancelReason(preset)}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors',
                        cancelReason === preset
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200/70 dark:border-slate-700/60 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <DialogFooter className="flex flex-row gap-2.5 sm:justify-end pt-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={cancellingAppt}
                  onClick={() => {
                    setCancelTargetAppt(null);
                    setCancelReason('');
                  }}
                  className="rounded-full font-bold text-xs flex-1 sm:flex-none"
                >
                  Keep Appointment
                </Button>
                <Button
                  type="button"
                  disabled={cancellingAppt}
                  onClick={async () => {
                    setCancellingAppt(true);
                    const trimmedReason = cancelReason.trim();
                    try {
                      await updateAppointmentStatus(
                        cancelTargetAppt.id,
                        'cancelled',
                        undefined,
                        undefined,
                        trimmedReason || null,
                        cancelTargetAppt.notes
                      );
                      try {
                        await (supabase as any).rpc('notify_clinic_team', {
                          p_clinic_id: clinic.id,
                          p_title: 'Appointment Cancelled',
                          p_message: `${cancelTargetAppt.patient_name} (${cancelTargetAppt.doctor_name}, ${cancelTargetAppt.appointment_date} at ${cancelTargetAppt.slot_time}) was cancelled by staff.${trimmedReason ? ` Reason: ${trimmedReason}` : ''}`,
                          p_type: 'appointment_cancelled',
                        });
                      } catch { /* ignore */ }
                      toast.info('Appointment cancelled');
                      setCancelTargetAppt(null);
                      setCancelReason('');
                      refetchAppts();
                    } catch (err: any) {
                      toast.error(err?.message || 'Could not cancel appointment');
                    } finally {
                      setCancellingAppt(false);
                    }
                  }}
                  className="rounded-full font-black text-xs flex-1 sm:flex-none bg-rose-600 hover:bg-rose-700 text-white"
                >
                  {cancellingAppt && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}
                  Yes, Cancel
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <QrCameraScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onScan={handleScannedPatientQr}
      />
    </div>
  );
}
