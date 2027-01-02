import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FlaskConical, Loader2, CheckCircle2, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { LAB_TEST_CATALOG, createLabOrder, type LabOrder, type LabPriority } from '@/lib/labService';
import { buildPatientSearchFilter, rankPatientSearchResults } from '@/lib/patientSearch';

const db = supabase as any;

export interface PresetLabPatient {
  id?: string | null;
  name?: string | null;
  title?: string | null;
  phone?: string | null;
}

interface LabOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinicId?: string;
  userId?: string;
  userName?: string;
  presetPatient?: PresetLabPatient | null;
  presetVisitId?: string | null;
  presetTest?: string;
  onCreated?: (order: LabOrder) => void;
}

interface ClinicPatientOption {
  id: string;
  name: string;
  title: string | null;
  phone: string | null;
  registration_id?: string | null;
  age?: number | null;
  sex?: string | null;
  last_opened_at?: string | null;
  created_at?: string | null;
}

export default function LabOrderDialog({
  open,
  onOpenChange,
  clinicId,
  userId,
  userName,
  presetPatient,
  presetVisitId,
  presetTest,
  onCreated,
}: LabOrderDialogProps) {
  const [matches, setMatches] = useState<ClinicPatientOption[]>([]);
  const [searchingPatients, setSearchingPatients] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [linkedPatientId, setLinkedPatientId] = useState<string>('');
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [category, setCategory] = useState(LAB_TEST_CATALOG[0].category);
  const [testName, setTestName] = useState(LAB_TEST_CATALOG[0].tests[0]);
  const [customTest, setCustomTest] = useState('');
  const [priority, setPriority] = useState<LabPriority>('routine');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  const isPreset = Boolean(presetPatient?.name);
  const categoryTests = useMemo(
    () => LAB_TEST_CATALOG.find((c) => c.category === category)?.tests || [],
    [category]
  );

  useEffect(() => {
    if (!open) return;
    setPriority('routine');
    setNotes('');
    setMatches([]);
    setShowSuggestions(false);
    setLinkedPatientId(presetPatient?.id || '');
    setPatientName(presetPatient?.name || '');
    setPatientPhone(presetPatient?.phone || '');
    const presetFound = presetTest
      ? LAB_TEST_CATALOG.flatMap((c) => c.tests.map((t) => ({ c: c.category, t }))).find((x) => x.t === presetTest)
      : null;
    if (presetFound) {
      setCategory(presetFound.c);
      setTestName(presetFound.t);
    } else {
      setCategory(LAB_TEST_CATALOG[0].category);
      setTestName(LAB_TEST_CATALOG[0].tests[0]);
    }
    setCustomTest('');
  }, [open, clinicId, isPreset, presetPatient?.id, presetPatient?.name, presetPatient?.phone, presetTest]);

  // Live Patient Directory search as the user types in Patient Name *
  useEffect(() => {
    if (!open || isPreset || !clinicId) return;
    const term = patientName.trim();
    if (!term) {
      setMatches([]);
      setSearchingPatients(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchingPatients(true);
      try {
        const filter = buildPatientSearchFilter(term);
        let query = db
          .from('patients')
          .select('id, name, title, phone, registration_id, age, sex, last_opened_at, created_at')
          .eq('clinic_id', clinicId);
        if (filter) {
          query = query.or(filter);
        }
        const { data, error } = await query
          .order('last_opened_at', { ascending: false, nullsFirst: false })
          .limit(30);

        if (cancelled) return;
        if (error) {
          console.warn('[LabOrderDialog] Could not search patients:', error.message);
          setMatches([]);
        } else {
          const ranked = rankPatientSearchResults((data || []) as ClinicPatientOption[], term);
          setMatches(ranked);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn('[LabOrderDialog] Patient search error:', err);
          setMatches([]);
        }
      } finally {
        if (!cancelled) setSearchingPatients(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, isPreset, clinicId, patientName]);

  // Close suggestions dropdown on outside click
  useEffect(() => {
    if (!showSuggestions) return;
    const onPointerDown = (e: PointerEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [showSuggestions]);

  const handleCategoryChange = (next: string) => {
    setCategory(next);
    const first = LAB_TEST_CATALOG.find((c) => c.category === next)?.tests[0] || '';
    setTestName(first);
  };

  const handleSelectPatient = (picked: ClinicPatientOption) => {
    setLinkedPatientId(picked.id);
    setPatientName(`${picked.title ? picked.title + ' ' : ''}${picked.name}`);
    setPatientPhone(picked.phone || '');
    setShowSuggestions(false);
  };

  const isCustom = testName === 'Other / Custom Test';
  const finalTestName = isCustom ? customTest.trim() : testName.trim();

  const handleSubmit = async () => {
    if (!clinicId) {
      toast.error('Clinic is not loaded yet. Please wait and try again.');
      return;
    }
    if (!patientName.trim()) {
      toast.error('Patient name is required.');
      return;
    }
    if (!finalTestName) {
      toast.error('Please enter the test name.');
      return;
    }
    setSaving(true);
    try {
      const order = await createLabOrder({
        clinicId,
        patientId: linkedPatientId || null,
        visitId: presetVisitId || null,
        patientName,
        patientPhone: patientPhone || null,
        testName: finalTestName,
        testCategory: isCustom ? 'Other' : category,
        priority,
        clinicalNotes: notes || null,
        orderedBy: userId || null,
        orderedByName: userName || null,
      });
      toast.success(`Lab order created: ${order.test_name}`);
      onCreated?.(order);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || 'Could not create lab order.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FlaskConical className="w-5 h-5 text-primary" />
            New Lab Order
          </DialogTitle>
          <DialogDescription>
            Order a test for this patient. The order goes to the Lab Orders queue.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 relative" ref={searchContainerRef}>
              <div className="flex items-center justify-between gap-2">
                <Label>Patient Name *</Label>
                {linkedPatientId && !isPreset && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3 h-3" /> Linked
                    <button
                      type="button"
                      onClick={() => {
                        setLinkedPatientId('');
                        setPatientName('');
                        setPatientPhone('');
                      }}
                      className="ml-0.5 text-muted-foreground hover:text-foreground"
                      title="Clear selected patient"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>
              <Input
                value={patientName}
                onChange={(e) => {
                  const val = e.target.value;
                  setPatientName(val);
                  if (linkedPatientId && !isPreset) {
                    setLinkedPatientId('');
                  }
                  if (!isPreset) {
                    setShowSuggestions(val.trim().length > 0);
                  }
                }}
                onFocus={() => {
                  if (!isPreset && patientName.trim().length > 0 && !linkedPatientId) {
                    setShowSuggestions(true);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowSuggestions(false);
                  }
                }}
                placeholder="Type patient name, phone or ID..."
                autoComplete="off"
                disabled={isPreset}
              />

              {showSuggestions && !isPreset && patientName.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full z-[150] mt-1.5 max-h-60 overflow-y-auto no-scrollbar rounded-2xl border border-slate-900/[0.08] bg-white/95 p-1.5 shadow-[0_18px_44px_-12px_rgba(15,23,42,0.22)] backdrop-blur-xl dark:border-white/[0.12] dark:bg-slate-900/95">
                  {searchingPatients ? (
                    <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Searching patients...
                    </div>
                  ) : matches.length === 0 ? (
                    <div className="px-3 py-3 text-center text-xs text-muted-foreground">
                      No matching patient found. You can continue with this name as a walk-in.
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {matches.map((p) => {
                        const displayName = `${p.title ? `${p.title} ` : ''}${p.name}`;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectPatient(p);
                            }}
                            className="w-full rounded-xl px-3 py-2 text-left transition-colors hover:bg-primary/10 focus:bg-primary/10 outline-none"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-bold text-foreground">{displayName}</span>
                              {p.registration_id && (
                                <span className="shrink-0 rounded-md bg-slate-900/[0.06] px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground dark:bg-white/[0.08]">
                                  {p.registration_id}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                              {p.phone && <span>{p.phone}</span>}
                              {p.age != null && (
                                <span>
                                  {p.phone ? '· ' : ''}{p.age}y{p.sex ? `/${p.sex.charAt(0)}` : ''}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Phone</Label>
              <Input
                value={patientPhone}
                onChange={(e) => setPatientPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                placeholder="Optional"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select value={category} onValueChange={handleCategoryChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {LAB_TEST_CATALOG.map((c) => (
                    <SelectItem key={c.category} value={c.category}>{c.category}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Test *</Label>
              <Select value={testName} onValueChange={setTestName}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {categoryTests.map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {isCustom && (
            <div className="space-y-1.5">
              <Label>Custom Test Name *</Label>
              <Input value={customTest} onChange={(e) => setCustomTest(e.target.value)} placeholder="Enter test name" />
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Priority</Label>
            <Select value={priority} onValueChange={(v) => setPriority(v as LabPriority)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="routine">Routine</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Clinical Notes</Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Reason for test, clinical suspicion, instructions..."
              rows={2}
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4" />}
            {saving ? 'Creating...' : 'Create Lab Order'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
