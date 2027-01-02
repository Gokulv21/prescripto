import { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from "@/integrations/supabase/client";
import { useOutletContext } from 'react-router-dom';
import { useAuth } from '@/lib/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import PageBanner from "@/components/PageBanner";
import { PULL_REFRESH_EVENT } from '@/components/RubberBandScroll';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Search, User, History, Edit, Printer, Eye, X, Plus, Activity, Loader2, CheckCircle, Receipt } from 'lucide-react';
import { toast } from 'sonner';
import PrescriptionTemplate from '@/components/PrescriptionTemplate';
import { printPrescription } from '@/lib/printPrescription';
import BillingModal from '@/components/billing/BillingModal';
import PatientLabOrders from '@/components/lab/PatientLabOrders';
import {
  fetchClinicBillingSettings,
  fetchBillingCatalog,
  isBillingSchemaMissing,
  resolveConsultationFeeForVisit,
  createClinicInvoice,
} from '@/lib/billingService';
import type { ClinicInvoice, InvoiceLineItem } from '@/types/billing';
import { cn, formatAge, getPatientCurrentAge, calculateDobFromAge } from '@/lib/utils';
import { buildPatientSearchFilter } from '@/lib/patientSearch';
import { validateNumericRange } from '@/lib/security-sanitize';
import { useModalBackHandler } from '@/lib/backNavigation';
import { SwipeablePrescriptionView } from '@/components/SwipeablePrescriptionView';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";

import type { Clinic } from '@/types/clinic';
import consultationImg from '@/assets/Consultation.webp';

interface VitalsForm {
  weight: string;
  blood_pressure: string;
  pulse_rate: string;
  spo2: string;
  temperature: string;
  cbg: string;
}

const initialVitals: VitalsForm = { weight: '', blood_pressure: '', pulse_rate: '', spo2: '', temperature: '', cbg: '' };

export default function PatientList() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const { user, profile, roles } = useAuth();
  const isOwnerOrAdmin = roles.includes('owner') || roles.includes('superadmin') || clinic?.owner_id === user?.id;

  const { data: billingSettingsRes } = useQuery({
    queryKey: ['clinicBillingSettings', clinic?.id],
    enabled: !!clinic?.id,
    queryFn: () => fetchClinicBillingSettings(clinic?.id),
  });
  const billingEnabled = Boolean(billingSettingsRes?.settings?.is_enabled && !billingSettingsRes?.schemaMissing);
  const billingActiveSinceMs = useMemo(() => {
    const raw = billingSettingsRes?.settings?.created_at;
    return raw ? new Date(raw).getTime() : null;
  }, [billingSettingsRes?.settings?.created_at]);

  const { data: billingCatalog = [] } = useQuery({
    queryKey: ['clinicBillingCatalog', clinic?.id],
    enabled: !!clinic?.id && billingEnabled,
    queryFn: () => fetchBillingCatalog(clinic?.id),
  });

  const queryClient = useQueryClient();
  const [patientInvoices, setPatientInvoices] = useState<ClinicInvoice[]>([]);
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [billVisit, setBillVisit] = useState<any>(null);
  const [billInvoice, setBillInvoice] = useState<ClinicInvoice | null>(null);
  const [openingBillVisitId, setOpeningBillVisitId] = useState<string | null>(null);
  const [patients, setPatients] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [selectedPatient, setSelectedPatient] = useState<any>(null);
  const [visits, setVisits] = useState<any[]>([]);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ title: '', name: '', age: '', ageUnit: 'years', sex: 'Male', phone: '', address: '' });
  const [viewingRx, setViewingRx] = useState<any>(null);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [currentRx, setCurrentRx] = useState<any>(null);
  const [loadingRx, setLoadingRx] = useState(false);
  const pageSize = 25;

  // Add Visit states
  const [addVisitOpen, setAddVisitOpen] = useState(false);
  const [addVisitVitals, setAddVisitVitals] = useState<VitalsForm>(initialVitals);
  const [addVisitDoctorId, setAddVisitDoctorId] = useState<string>('general');
  const [submittingVisit, setSubmittingVisit] = useState(false);

  // Vitals input refs for Enter key navigation
  const weightRef = useRef<HTMLInputElement>(null);

  // Mobile Back Button: exit inline Edit mode before closing the Patient Detail dialog
  // (Dialog-backed modals already register useModalBackHandler inside ui/dialog.tsx)
  useModalBackHandler(editing, () => setEditing(false));
  const bpRef = useRef<HTMLInputElement>(null);
  const pulseRef = useRef<HTMLInputElement>(null);
  const spo2Ref = useRef<HTMLInputElement>(null);
  const tempRef = useRef<HTMLInputElement>(null);
  const cbgRef = useRef<HTMLInputElement>(null);

  // Edit form input refs
  const editNameRef = useRef<HTMLInputElement>(null);
  const editAgeRef = useRef<HTMLInputElement>(null);
  const editPhoneRef = useRef<HTMLInputElement>(null);
  const editAddressRef = useRef<HTMLInputElement>(null);

  const handleVitalsKeyDown = (e: React.KeyboardEvent, nextRef?: React.RefObject<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (nextRef && nextRef.current) {
        nextRef.current.focus();
      } else if (!nextRef) {
        handleAddVisit();
      }
    }
  };

  const handleEditKeyDown = (e: React.KeyboardEvent, nextRef?: React.RefObject<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (nextRef && nextRef.current) {
        nextRef.current.focus();
      } else if (!nextRef) {
        saveEdit();
      }
    }
  };

  // Auto-focus first field when Add Visit modal opens
  useEffect(() => {
    if (addVisitOpen) {
      const timer = setTimeout(() => {
        weightRef.current?.focus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [addVisitOpen]);

  // Auto-focus first field when Edit mode is activated
  useEffect(() => {
    if (editing) {
      const timer = setTimeout(() => {
        editNameRef.current?.focus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [editing]);

  // Doctors in clinic for visit assignment
  const { data: doctors } = useQuery({
    queryKey: ['doctors_v2', clinic?.id],
    queryFn: async () => {
      setPatientInvoices([]);
    const { data } = await supabase
        .from('profiles')
        .select('id, user_id, full_name, role, email')
        .in('role', ['doctor', 'owner'])
        .eq('clinic_id', clinic?.id)
        .neq('is_superadmin', true);
      return data || [];
    },
    enabled: !!clinic?.id
  });

  const doctorOptions = useMemo(() => {
    const seen = new Set<string>();
    return (doctors || [])
      .filter((d: any) => d.role !== 'superadmin' && d.is_superadmin !== true)
      .map((doctor: any) => {
        const assignId = doctor?.id || doctor?.user_id || '';
        return { ...doctor, assignId: String(assignId) };
      })
      .filter((doctor: any) => {
        if (!doctor.assignId || seen.has(doctor.assignId)) return false;
        seen.add(doctor.assignId);
        return true;
      });
  }, [doctors]);

  // Auto-default doctor assignment to current doctor if applicable
  useEffect(() => {
    if (addVisitOpen) {
      if (profile?.role === 'doctor' || profile?.role === 'owner') {
        const myDoc = doctorOptions.find(d => d.user_id === user?.id || d.id === profile?.id);
        if (myDoc) {
          setAddVisitDoctorId(myDoc.assignId);
        } else {
          setAddVisitDoctorId('general');
        }
      } else {
        setAddVisitDoctorId('general');
      }
    }
  }, [addVisitOpen, profile, user, doctorOptions]);

  const fetchPatients = async () => {
    const start = (page - 1) * pageSize;
    const end = start + pageSize - 1;

    let query = supabase
      .from('patients')
      .select('*', { count: 'exact' })
      .eq('clinic_id', clinic?.id)
      .order('last_opened_at', { ascending: false, nullsFirst: false })
      .range(start, end);

    if (search.trim()) {
      const filter = buildPatientSearchFilter(search.trim());
      if (filter) {
        query = query.or(filter);
      }
    }
    const { data, count, error } = await query;
    if (error) {
      console.error('[PatientDirectory] Fetch Error:', error);
      toast.error('Failed to load patient directory. Check your connection.');
      return;
    }
    setPatients(data || []);
    setTotalCount(count || 0);
  };

  // Dynamic page title
  useEffect(() => {
    document.title = `Patients${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
    return () => { document.title = 'Prescripto'; };
  }, [clinic?.name]);

  const prevSearchRef = useRef(search);

  useEffect(() => {
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;

    if (searchChanged) {
      setPage(1);
      const timer = setTimeout(() => {
        fetchPatients();
      }, 280);
      return () => clearTimeout(timer);
    }

    fetchPatients();
  }, [search, page, clinic?.id]);

  // Wire pull-to-refresh gesture to reload patient directory
  useEffect(() => {
    const onPullRefresh = () => {
      fetchPatients();
    };
    window.addEventListener(PULL_REFRESH_EVENT, onPullRefresh);
    return () => window.removeEventListener(PULL_REFRESH_EVENT, onPullRefresh);
  }, [page, search, clinic?.id]);

  // Realtime subscription — auto-refresh when patients are added/updated
  useEffect(() => {
    if (!clinic?.id) return;
    let debounceTimer: ReturnType<typeof setTimeout>;
    const channel = supabase
      .channel(`patientlist-realtime-${clinic.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'patients',
        filter: `clinic_id=eq.${clinic.id}`
      }, () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => fetchPatients(), 600);
      })
      .subscribe();
    return () => {
      clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [clinic?.id]);

  const viewPatient = async (p: any) => {
    setSelectedPatient(p);
    // Update last_opened_at in background
    supabase.from('patients').update({ last_opened_at: new Date().toISOString() }).eq('id', p.id).then();

    const currentAge = getPatientCurrentAge(p);
    setEditForm({ 
      title: p.title || '', 
      name: p.name, 
      age: currentAge !== null ? String(currentAge) : String(p.age || ''), 
      ageUnit: 'years', // Default to years when viewing existing
      sex: p.sex || 'Male',
      phone: p.phone, 
      address: p.address || '' 
    });
    setPatientInvoices([]);
    const { data } = await supabase
      .from('visits')
      .select('*, prescriptions(id, is_printed)')
      .eq('patient_id', p.id)
      .order('created_at', { ascending: false })
      .limit(40);
    setVisits(data || []);

    if (billingEnabled && clinic?.id) {
      const { data: invData, error: invErr } = await (supabase as any)
        .from('clinic_invoices')
        .select('*, clinic_invoice_items(*)')
        .eq('clinic_id', clinic.id)
        .eq('patient_id', p.id)
        .order('created_at', { ascending: false });
      if (!invErr && invData) {
        setPatientInvoices(invData);
      } else if (invErr && !isBillingSchemaMissing(invErr)) {
        setPatientInvoices([]);
      }
    } else {
      setPatientInvoices([]);
    }
  };

  const handleOpenVisitBill = (v: any, existingInv: ClinicInvoice | null) => {
    setBillVisit(v);
    setBillInvoice(existingInv);
    setBillModalOpen(true);
  };

  const rxLoadTokenRef = useRef(0);
  const handleViewPrescription = async (v: any) => {
    if (!v) return;
    const token = ++rxLoadTokenRef.current;
    setViewingRx(v);
    setLoadingRx(true);
    setCurrentRx(null);
    
    try {
      // Lazy-fetch full prescription (including drawing_pages) only when viewing
      const { data } = await supabase
        .from('prescriptions')
        .select('*')
        .eq('visit_id', v.id)
        .maybeSingle();

      if (rxLoadTokenRef.current === token && data) setCurrentRx(data);
    } catch (err) {
      console.error("Error fetching prescription:", err);
    } finally {
      if (rxLoadTokenRef.current === token) setLoadingRx(false);
    }
  };

  const saveEdit = async () => {
    if (!selectedPatient) return;
    let ageInYears = parseFloat(editForm.age);
    if (editForm.ageUnit === 'months') ageInYears = ageInYears / 12;
    if (editForm.ageUnit === 'days') ageInYears = ageInYears / 365;
    const calculatedDob = calculateDobFromAge(parseFloat(editForm.age), editForm.ageUnit);

    const updatePayload: any = {
      title: editForm.title,
      name: editForm.name,
      age: ageInYears,
      created_at: new Date().toISOString(), // Anchors today as the base day for the new edited age
      sex: editForm.sex,
      phone: editForm.phone,
      address: editForm.address || null,
    };

    let { error } = await supabase.from('patients').update({
      ...updatePayload,
      dob: calculatedDob,
    }).eq('id', selectedPatient.id);

    if (error && (error.message?.includes('dob') || error.message?.includes('schema cache'))) {
      const { error: retryError } = await supabase.from('patients').update(updatePayload).eq('id', selectedPatient.id);
      error = retryError;
    }

    if (error) toast.error(error.message);
    else {
      toast.success('Patient updated');
      setSelectedPatient((prev: any) => prev ? {
        ...prev,
        ...updatePayload,
        dob: calculatedDob,
      } : prev);
      setEditing(false);
      fetchPatients();
    }
  };

  const handleAddVisit = async () => {
    if (!selectedPatient || !clinic?.id) return;

    if (addVisitVitals.weight && !validateNumericRange(addVisitVitals.weight, 0, 500)) {
      toast.error("Invalid weight value (0-500 kg)");
      return;
    }
    if (addVisitVitals.pulse_rate && !validateNumericRange(addVisitVitals.pulse_rate, 0, 300)) {
      toast.error("Invalid pulse rate (0-300 bpm)");
      return;
    }

    setSubmittingVisit(true);
    const loadingToast = toast.loading("Generating token and creating visit...");

    try {
      let token = 1;
      const { data: tokenData, error: tokenError } = await (supabase.rpc as any)('get_next_token', { p_clinic_id: clinic?.id });
      if (tokenError) {
        console.error('[PatientList] RPC get_next_token error:', tokenError);
        token = 1;
      } else {
        token = tokenData || 1;
      }

      const normalizedAssignedDoctorId =
        addVisitDoctorId !== 'general' && addVisitDoctorId ? addVisitDoctorId : null;

      const { data: newVisit, error: visitError } = await supabase.from('visits').insert({
        patient_id: selectedPatient.id,
        token_number: token,
        weight: addVisitVitals.weight ? parseFloat(addVisitVitals.weight) : null,
        blood_pressure: addVisitVitals.blood_pressure.trim() || null,
        pulse_rate: addVisitVitals.pulse_rate ? parseInt(addVisitVitals.pulse_rate) : null,
        spo2: addVisitVitals.spo2 ? parseFloat(addVisitVitals.spo2) : null,
        temperature: addVisitVitals.temperature ? parseFloat(addVisitVitals.temperature) : null,
        cbg: addVisitVitals.cbg ? parseFloat(addVisitVitals.cbg) : null,
        assigned_doctor_id: normalizedAssignedDoctorId,
        clinic_id: clinic.id,
        created_by: user?.id
      }).select('*, prescriptions(*)').single();

      if (visitError) throw visitError;

      // Update patient's last_opened_at
      await supabase.from('patients').update({
        last_opened_at: new Date().toISOString()
      }).eq('id', selectedPatient.id);

      if (newVisit) {
        setVisits(prev => [newVisit, ...prev]);
      } else {
        const { data: refreshed } = await supabase
          .from('visits')
          .select('*, prescriptions(*)')
          .eq('patient_id', selectedPatient.id)
          .order('created_at', { ascending: false });
        setVisits(refreshed || []);
      }

      toast.dismiss(loadingToast);
      toast.success(`Visit created for ${selectedPatient.title ? selectedPatient.title + ' ' : ''}${selectedPatient.name} — Token #${token}`);
      setAddVisitOpen(false);
      setAddVisitVitals(initialVitals);
    } catch (err: any) {
      toast.dismiss(loadingToast);
      console.error('[PatientList] Add visit failed:', err);
      toast.error(err?.message || 'Failed to create visit');
    } finally {
      setSubmittingVisit(false);
    }
  };

  return (
    <div className="w-full space-y-6 font-jakarta-sans animate-in fade-in duration-500 pb-12">
      <PageBanner
        title="Patient Directory"
        description="Manage patient records, access visit history, and review past digital prescriptions."
      >
        <img 
          src={consultationImg} 
          alt="Patient Directory" 
          className="h-24 sm:h-32 md:h-36 lg:h-40 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
        />
      </PageBanner>

      <div className="space-y-6">
        <div className="relative rounded-[22px] border border-slate-900/[0.06] dark:border-white/15 bg-white/80 dark:bg-slate-900/90 shadow-[0_10px_28px_-10px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_32px_-10px_rgba(0,0,0,0.6),inset_0_1px_0_0_rgba(255,255,255,0.06)] p-2">
          <Search className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, phone or ID..." className="pl-10 border-0 bg-transparent shadow-none focus-visible:ring-0 h-10" />
        </div>

        <div className="grid gap-3">
        {patients.map(p => (
          <Card key={p.id} className="cursor-pointer hover:shadow-lg active:scale-[0.99] transition-all" onClick={() => viewPatient(p)}>
            <CardContent className="flex items-center justify-between gap-3 py-4">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="shrink-0 rounded-full bg-muted p-2">
                  <User className="w-5 h-5 text-muted-foreground" />
                </div>
                <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,150px)_minmax(72px,auto)] items-center gap-x-2 sm:grid-cols-[minmax(0,220px)_minmax(80px,auto)] sm:gap-x-3">
                  <div title={`${p.title || ''} ${p.name}`} className="min-w-0 truncate font-heading font-bold text-foreground">
                    {p.title} {p.name}
                  </div>
                  {p.registration_id ? (
                    <span title={p.registration_id} className="max-w-full truncate justify-self-start rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-primary">
                      {p.registration_id}
                    </span>
                  ) : <span aria-hidden="true" className="invisible text-[10px]">ID-0000</span>}
                  <div className="col-span-2 truncate text-sm font-medium text-muted-foreground">
                    {p.phone} · {formatAge(p)} · {p.sex}
                  </div>
                </div>
              </div>
              <History className="w-4 h-4 text-muted-foreground" />
            </CardContent>
          </Card>
        ))}
      </div>

      {totalCount > pageSize && (
        <div className="flex justify-center mt-8 pb-4">
          <Pagination>
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious 
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className={page === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"}
                />
              </PaginationItem>
              
              <div className="flex items-center gap-2 px-4 text-sm font-medium">
                Page {page} of {Math.ceil(totalCount / pageSize)}
              </div>

              <PaginationItem>
                <PaginationNext 
                  onClick={() => setPage(p => Math.min(Math.ceil(totalCount / pageSize), p + 1))}
                  className={page >= Math.ceil(totalCount / pageSize) ? "pointer-events-none opacity-50" : "cursor-pointer"}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      )}

      {/* Patient detail dialog */}
      <Dialog
        open={!!selectedPatient}
        onOpenChange={open => {
          if (!open) {
            if (editing) {
              setEditing(false);
              return;
            }
            setSelectedPatient(null);
            setEditing(false);
          }
        }}
      >
        <DialogContent
          className={cn("max-w-2xl max-h-[80vh] overflow-auto", editing && "[&>button.absolute]:hidden")}
          onPointerDownOutside={e => {
            if (editing) e.preventDefault();
          }}
        >
          <DialogHeader>
            <div className={cn("flex items-center justify-between", !editing && "pr-8")}>
              <DialogTitle className="text-xl font-bold font-heading truncate">
                {(selectedPatient?.title ? selectedPatient.title + ' ' : '') + selectedPatient?.name}
              </DialogTitle>
              <Button size="sm" variant="outline" onClick={() => setEditing(!editing)} className="h-8 gap-1.5 shrink-0 ml-3">
                {editing ? <X className="w-3.5 h-3.5" /> : <Edit className="w-3.5 h-3.5" />}
                {editing ? 'Cancel' : 'Edit'}
              </Button>
            </div>
          </DialogHeader>

          {editing ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2 grid grid-cols-4 gap-3">
                  <div className="col-span-1">
                    <Label>Title</Label>
                    <Select value={editForm.title} onValueChange={v => setEditForm(f => ({ ...f, title: v }))}>
                      <SelectTrigger className="border-slate-900/[0.06] dark:border-white/15 bg-white/80 dark:bg-slate-900/60 focus:ring-primary/10"><SelectValue placeholder="Title" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Mr.">Mr.</SelectItem>
                        <SelectItem value="Mast.">Mast.</SelectItem>
                        <SelectItem value="Miss">Miss</SelectItem>
                        <SelectItem value="Mrs.">Mrs.</SelectItem>
                        <SelectItem value="Baby">Baby</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-3">
                    <Label className="text-muted-foreground">Name</Label>
                    <Input 
                      ref={editNameRef}
                      className="border-slate-900/[0.06] dark:border-white/15 bg-white/80 dark:bg-slate-900/60 focus:ring-primary/10" 
                      value={editForm.name} 
                      onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} 
                      onKeyDown={e => handleEditKeyDown(e, editAgeRef)}
                    />
                  </div>
                </div>
                <div className="col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label>Age</Label>
                    <div className="flex gap-2">
                      <Input 
                        ref={editAgeRef}
                        type="number" 
                        step="0.1"
                        value={editForm.age} 
                        onChange={e => {
                          const val = parseFloat(e.target.value);
                          if (val > 1000) return;
                          setEditForm(f => ({ ...f, age: e.target.value }));
                        }} 
                        onKeyDown={e => handleEditKeyDown(e, editPhoneRef)}
                        className="flex-1"
                      />
                      <Select value={editForm.ageUnit} onValueChange={v => setEditForm(f => ({ ...f, ageUnit: v }))}>
                        <SelectTrigger className="w-[80px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="years">Yrs</SelectItem>
                          <SelectItem value="months">Mnt</SelectItem>
                          <SelectItem value="days">Day</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <Label>Gender</Label>
                    <Select value={editForm.sex} onValueChange={v => setEditForm(f => ({ ...f, sex: v }))}>
                      <SelectTrigger className="border-slate-900/[0.06] dark:border-white/15 bg-white/80 dark:bg-slate-900/60"><SelectValue placeholder="Gender" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Male">Male</SelectItem>
                        <SelectItem value="Female">Female</SelectItem>
                        <SelectItem value="Other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-muted-foreground">Phone</Label>
                    <Input 
                      ref={editPhoneRef}
                      className="border-slate-900/[0.06] dark:border-white/15 bg-white/80 dark:bg-slate-900/60 focus:ring-primary/10"
                      value={editForm.phone} 
                      onChange={e => {
                        const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                        setEditForm(f => ({ ...f, phone: val }));
                      }} 
                      onKeyDown={e => handleEditKeyDown(e, editAddressRef)}
                    />
                  </div>
                </div>
                <div className="col-span-2">
                  <Label className="text-muted-foreground">Address</Label>
                  <Input 
                    ref={editAddressRef}
                    className="border-slate-900/[0.06] dark:border-white/15 bg-white/80 dark:bg-slate-900/60 focus:ring-primary/10" 
                    value={editForm.address} 
                    onChange={e => setEditForm(f => ({ ...f, address: e.target.value }))} 
                    onKeyDown={e => handleEditKeyDown(e)}
                  />
                </div>
              </div>
              <Button onClick={saveEdit}>Save Changes</Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div><span className="text-muted-foreground">Title:</span> {selectedPatient?.title || '—'}</div>
                <div><span className="text-muted-foreground">Age:</span> {formatAge(selectedPatient)}</div>
                <div><span className="text-muted-foreground">Sex:</span> {selectedPatient?.sex}</div>
                <div><span className="text-muted-foreground">Phone:</span> {selectedPatient?.phone}</div>
                <div className="col-span-2"><span className="text-muted-foreground">Address:</span> {selectedPatient?.address || '—'}</div>
              </div>

              <PatientLabOrders patientId={selectedPatient?.id} clinicId={clinic?.id} />

              <div className="flex items-center justify-between mt-4">
                <h3 className="font-heading font-bold">Visit History ({visits.length})</h3>
                <Button 
                  size="sm" 
                  onClick={() => setAddVisitOpen(true)}
                  className="gap-1.5 font-bold"
                >
                  <Plus className="w-4 h-4" /> Add Visit
                </Button>
              </div>
              <div className="space-y-3">
                {visits.map(v => {
                  const visitInv = billingEnabled
                    ? patientInvoices.find(inv => inv.visit_id === v.id) || null
                    : null;
                  const isPostBillingVisit = Boolean(
                    billingEnabled &&
                    billingActiveSinceMs !== null &&
                    new Date(v.created_at).getTime() >= billingActiveSinceMs
                  );
                  const canShowVisitBill = Boolean(visitInv || isPostBillingVisit);

                  return (
                    <Card key={v.id}>
                      <CardContent className="py-3">
                        <div className="flex flex-wrap justify-between items-start gap-2 text-sm">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="font-medium">{new Date(v.created_at).toLocaleDateString()}</span>
                            <span className="text-muted-foreground">Token #{v.token_number}</span>
                            {visitInv && (
                              <span
                                className={cn(
                                  "text-xs font-black uppercase tracking-wide",
                                  visitInv.payment_status === 'paid'
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-amber-600 dark:text-amber-400"
                                )}
                              >
                                ₹{Number(visitInv.total_amount).toFixed(0)} · {visitInv.payment_status}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            {canShowVisitBill && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={openingBillVisitId === v.id}
                                className="h-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10"
                                onClick={() => handleOpenVisitBill(v, visitInv)}
                              >
                                {openingBillVisitId === v.id ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                ) : (
                                  <Receipt className="w-3.5 h-3.5 mr-1.5" />
                                )}
                                {visitInv ? 'Receipt' : 'Bill'}
                              </Button>
                            )}
                            <Button 
                              size="sm" 
                              variant="ghost" 
                              className="h-8 text-primary hover:text-primary hover:bg-primary/5"
                              onClick={() => handleViewPrescription(v)}
                            >
                              <Eye className="w-3.5 h-3.5 mr-1.5" />
                              Prescription
                            </Button>
                          </div>
                        </div>
                        {v.diagnosis && <p className="text-sm mt-1">Dx: {v.diagnosis}</p>}
                        <div className="grid grid-cols-3 gap-2 mt-2 text-xs text-muted-foreground">
                          {v.weight && <span>Wt: {v.weight}kg</span>}
                          {v.blood_pressure && <span>BP: {v.blood_pressure}</span>}
                          {v.pulse_rate && <span>PR: {v.pulse_rate}bpm</span>}
                        </div>
                        {Array.isArray(v.prescriptions) && v.prescriptions.map((rx: any) => (
                          <div key={rx.id} className="mt-2 p-2 rounded bg-muted text-xs">
                            {Array.isArray(rx.medicines) && rx.medicines.map((m: any, i: number) => (
                              <div key={i}>{m.name} — {m.dosage} — {m.frequency} — {m.duration}</div>
                            ))}
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Add Visit Dialog */}
      <Dialog open={addVisitOpen} onOpenChange={open => { if (!submittingVisit) setAddVisitOpen(open); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader className="pr-8">
            <DialogTitle className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-primary" />
              <span>Add Visit — {selectedPatient?.title ? selectedPatient.title + ' ' : ''}{selectedPatient?.name}</span>
            </DialogTitle>
            <DialogDescription>
              Record patient vitals and generate a queue token for today's visit.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="p-3 rounded-lg bg-muted/60 border border-border flex items-center justify-between text-xs">
              <div>
                <span className="font-bold text-foreground">{formatAge(selectedPatient)}</span>
                <span className="text-muted-foreground ml-1.5">· {selectedPatient?.sex}</span>
                {selectedPatient?.phone && <span className="text-muted-foreground ml-1.5">· {selectedPatient.phone}</span>}
              </div>
              {selectedPatient?.registration_id && (
                <span className="font-mono font-bold text-primary bg-primary/10 px-2 py-0.5 rounded text-[10px]">
                  {selectedPatient.registration_id}
                </span>
              )}
            </div>

            <div>
              <Label className="text-xs font-semibold text-muted-foreground">Assign Doctor</Label>
              <Select value={addVisitDoctorId} onValueChange={setAddVisitDoctorId}>
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Select doctor" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="general">General Queue (Any Doctor)</SelectItem>
                  {doctorOptions.map((doc: any) => (
                    <SelectItem key={doc.assignId} value={doc.assignId}>
                      {doc.full_name || doc.email} ({doc.role})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground">Vitals (Optional)</Label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <Label className="text-[11px] text-muted-foreground">Weight (kg)</Label>
                  <Input 
                    ref={weightRef}
                    type="number"
                    step="0.1"
                    placeholder="e.g. 65"
                    value={addVisitVitals.weight}
                    onChange={e => setAddVisitVitals(v => ({ ...v, weight: e.target.value }))}
                    onKeyDown={e => handleVitalsKeyDown(e, bpRef)}
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">BP (mmHg)</Label>
                  <Input 
                    ref={bpRef}
                    placeholder="120/80"
                    value={addVisitVitals.blood_pressure}
                    onChange={e => setAddVisitVitals(v => ({ ...v, blood_pressure: e.target.value }))}
                    onKeyDown={e => handleVitalsKeyDown(e, pulseRef)}
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Pulse (bpm)</Label>
                  <Input 
                    ref={pulseRef}
                    type="number"
                    placeholder="e.g. 72"
                    value={addVisitVitals.pulse_rate}
                    onChange={e => setAddVisitVitals(v => ({ ...v, pulse_rate: e.target.value }))}
                    onKeyDown={e => handleVitalsKeyDown(e, spo2Ref)}
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">SpO2 (%)</Label>
                  <Input 
                    ref={spo2Ref}
                    type="number"
                    placeholder="e.g. 98"
                    value={addVisitVitals.spo2}
                    onChange={e => setAddVisitVitals(v => ({ ...v, spo2: e.target.value }))}
                    onKeyDown={e => handleVitalsKeyDown(e, tempRef)}
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">Temp (°F)</Label>
                  <Input 
                    ref={tempRef}
                    type="number"
                    step="0.1"
                    placeholder="98.6"
                    value={addVisitVitals.temperature}
                    onChange={e => setAddVisitVitals(v => ({ ...v, temperature: e.target.value }))}
                    onKeyDown={e => handleVitalsKeyDown(e, cbgRef)}
                    className="h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[11px] text-muted-foreground">CBG (mg/dL)</Label>
                  <Input 
                    ref={cbgRef}
                    type="number"
                    placeholder="e.g. 110"
                    value={addVisitVitals.cbg}
                    onChange={e => setAddVisitVitals(v => ({ ...v, cbg: e.target.value }))}
                    onKeyDown={e => handleVitalsKeyDown(e)}
                    className="h-9 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <Button 
                variant="outline" 
                onClick={() => setAddVisitOpen(false)} 
                disabled={submittingVisit}
              >
                Cancel
              </Button>
              <Button 
                onClick={handleAddVisit} 
                disabled={submittingVisit}
                className="gap-2 font-bold"
              >
                {submittingVisit ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Generating Token...
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-4 h-4" />
                    Generate Token & Add
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Prescription Preview Dialog */}
      <Dialog open={!!viewingRx} onOpenChange={open => !open && setViewingRx(null)}>
        <DialogContent className="max-w-[950px] w-[96vw] h-[92vh] max-h-[94vh] p-0 flex flex-col overflow-hidden bg-slate-900 border-none shadow-2xl [&>button.absolute]:hidden">
          <DialogTitle className="sr-only">Prescription History</DialogTitle>
          <DialogDescription className="sr-only">Detailed patient prescription preview</DialogDescription>
          <div className="bg-white dark:bg-slate-900 px-3.5 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 z-20 gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <h3 className="font-black text-slate-900 dark:text-white text-sm sm:text-base tracking-tight truncate flex items-center gap-1.5">
                <span className="hidden sm:inline">Prescription History</span>
                <span className="sm:hidden">Prescription</span>
                {selectedPatient?.name && (
                  <span className="text-[10px] sm:text-xs font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 truncate max-w-[110px] sm:max-w-[200px]">
                    {selectedPatient.name}
                  </span>
                )}
              </h3>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <Button 
                size="sm" 
                onClick={() => printPrescription('.print-container')} 
                className="gap-1.5 font-bold h-8 sm:h-9 px-3 sm:px-4 rounded-full text-xs sm:text-sm"
              >
                <Printer className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> 
                <span>Print</span>
              </Button>
              <Button 
                size="icon" 
                variant="ghost" 
                onClick={() => setViewingRx(null)} 
                className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Close Prescription"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3 sm:p-6 md:p-8 bg-slate-100 dark:bg-slate-950/80 flex justify-center items-start">
            {viewingRx && (() => {
              const visitIdx = visits.findIndex((item: any) => item.id === viewingRx.id);
              const safeIdx = visitIdx >= 0 ? visitIdx : 0;
              const canPrev = safeIdx < visits.length - 1;
              const canNext = safeIdx > 0;
              return (
                <SwipeablePrescriptionView
                  itemKey={viewingRx.id}
                  currentIndex={safeIdx}
                  total={visits.length}
                  canPrev={canPrev}
                  canNext={canNext}
                  onPrev={() => canPrev && void handleViewPrescription(visits[safeIdx + 1])}
                  onNext={() => canNext && void handleViewPrescription(visits[safeIdx - 1])}
                  dateLabel={new Date(viewingRx.created_at).toLocaleDateString()}
                >
                  <div className="w-full max-w-[850px] bg-white shadow-xl rounded-lg relative min-h-[400px]">
                    {loadingRx ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 dark:bg-slate-900/80 z-50">
                        <Loader2 className="animate-spin w-8 h-8 text-blue-600 mb-2" />
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Loading Clinical Record...</p>
                      </div>
                    ) : (
                      <PrescriptionTemplate
                        patient={selectedPatient}
                        visit={viewingRx}
                        handwrittenImage={currentRx?.advice_image}
                        clinicalNotes={currentRx?.clinical_notes}
                        diagnosis={currentRx?.diagnosis || viewingRx.diagnosis}
                        medicines={currentRx?.medicines}
                        advice={currentRx?.advice_image && !String(currentRx.advice_image).startsWith('data:image') && !String(currentRx.advice_image).startsWith('[') ? currentRx.advice_image : ''}
                        isWritingMode={currentRx?.is_writing_mode ?? (!!currentRx?.advice_image && (String(currentRx.advice_image).startsWith('data:image') || String(currentRx.advice_image).startsWith('[')))}
                        hideShare={true}
                        doctorId={currentRx?.doctor_id || viewingRx.assigned_doctor_id}
                        prescriptionCreatedAt={viewingRx?.created_at || currentRx?.created_at}
                        doctorName={currentRx?.doctor_id === user?.id ? profile?.full_name : undefined}
                        doctorQualifications={currentRx?.doctor_id === user?.id ? (profile as any)?.qualifications : undefined}
                        doctorRegId={currentRx?.doctor_id === user?.id ? (profile as any)?.registration_id : undefined}
                        clinicName={clinic?.name}
                        clinicAddress={clinic?.address}
                        clinicPhone={clinic?.phone}
                      />
                    )}
                  </div>
                </SwipeablePrescriptionView>
              );
            })()}
          </div>
        </DialogContent>
      </Dialog>

      {billingEnabled && billingSettingsRes?.settings && (
        <BillingModal
          open={billModalOpen}
          onOpenChange={setBillModalOpen}
          clinic={clinic}
          settings={billingSettingsRes.settings}
          catalog={billingCatalog}
          userId={user?.id}
          isOwnerOrAdmin={isOwnerOrAdmin}
          existingInvoice={billInvoice}
          initialEditMode={false}
          patient={selectedPatient}
          visit={billVisit}
          doctorId={billVisit?.assigned_doctor_id || null}
          onInvoiceCreated={(newInv) => {
            setPatientInvoices(prev => [newInv, ...prev]);
          }}
        />
      )}
      </div>
    </div>
  );
}
