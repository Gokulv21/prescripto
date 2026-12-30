import React, { useMemo, useState } from 'react';
import { Filter, Layers, Search, X } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

export interface DiagnosisPatientRecord {
  patientId?: string | null;
  fallbackId?: string | number | null;
  diagnosis?: string | null;
}

interface DiagnosisVennCardProps {
  records: DiagnosisPatientRecord[];
  title?: string;
  description?: string;
  className?: string;
}

const SET_STYLES = [
  {
    stroke: '#3b82f6',
    fill: 'rgba(59, 130, 246, 0.24)',
    activeFill: 'rgba(59, 130, 246, 0.36)',
    dot: '#3b82f6',
    pill: 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30',
  },
  {
    stroke: '#8b5cf6',
    fill: 'rgba(139, 92, 246, 0.24)',
    activeFill: 'rgba(139, 92, 246, 0.36)',
    dot: '#8b5cf6',
    pill: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30',
  },
  {
    stroke: '#10b981',
    fill: 'rgba(16, 185, 129, 0.24)',
    activeFill: 'rgba(16, 185, 129, 0.36)',
    dot: '#10b981',
    pill: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
];

function splitDiagnosisTerms(raw?: string | null): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return Array.from(
    new Set(
      raw
        .split(/[,/\\|;]+/)
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 1)
    )
  );
}

interface VennRegionItem {
  key: string;
  label: string;
  shortLabel: string;
  count: number;
  x: number;
  y: number;
  accent: string;
}

export default function DiagnosisVennCard({
  records,
  title = 'Diagnosis Overlap (Venn)',
  description = 'Select up to 3 diagnoses to inspect how many patients share multiple conditions',
  className,
}: DiagnosisVennCardProps) {
  const [selectedDiagnoses, setSelectedDiagnoses] = useState<string[] | null>(null);
  const [filterSearch, setFilterSearch] = useState('');
  const [activeRegionKey, setActiveRegionKey] = useState<string | null>(null);

  // Build unique-patient -> Set<Diagnosis> map and diagnosis patient counts
  const { patientDiagSets, diagnosisCounts } = useMemo(() => {
    const pMap = new Map<string, Set<string>>();
    records.forEach((rec, idx) => {
      const terms = splitDiagnosisTerms(rec.diagnosis);
      if (terms.length === 0) return;
      const pid = rec.patientId
        ? `p:${rec.patientId}`
        : rec.fallbackId !== undefined && rec.fallbackId !== null
          ? `rx:${rec.fallbackId}`
          : `idx:${idx}`;
      const existing = pMap.get(pid) || new Set<string>();
      terms.forEach((t) => existing.add(t));
      pMap.set(pid, existing);
    });

    const diagPatientCounts: Record<string, number> = {};
    pMap.forEach((set) => {
      set.forEach((term) => {
        diagPatientCounts[term] = (diagPatientCounts[term] || 0) + 1;
      });
    });

    const sorted = Object.entries(diagPatientCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    return { patientDiagSets: Array.from(pMap.values()), diagnosisCounts: sorted };
  }, [records]);

  // Default to Top 3 (or Top 2) diagnoses cleanly until user customizes
  const activeDiagnoses = useMemo(() => {
    const available = new Set(diagnosisCounts.map((d) => d.name));
    if (selectedDiagnoses !== null) {
      return selectedDiagnoses.filter((d) => available.has(d)).slice(0, 3);
    }
    return diagnosisCounts.slice(0, 3).map((d) => d.name);
  }, [selectedDiagnoses, diagnosisCounts]);

  const toggleDiagnosis = (name: string) => {
    const current = activeDiagnoses;
    if (current.includes(name)) {
      setSelectedDiagnoses(current.filter((d) => d !== name));
      setActiveRegionKey(null);
      return;
    }
    if (current.length >= 3) {
      // Replace oldest selection so user stays seamlessly within 3-set Venn
      setSelectedDiagnoses([...current.slice(1), name]);
    } else {
      setSelectedDiagnoses([...current, name]);
    }
    setActiveRegionKey(null);
  };

  // Exact set-theoretic counts across 1, 2, or 3 active diagnoses
  const vennStats = useMemo(() => {
    const k = activeDiagnoses.length;
    if (k === 0) {
      return { totalMatched: 0, regions: [] as VennRegionItem[] };
    }

    const [a, b, c] = activeDiagnoses;
    let onlyA = 0;
    let onlyB = 0;
    let onlyC = 0;
    let ab = 0;
    let ac = 0;
    let bc = 0;
    let abc = 0;

    patientDiagSets.forEach((set) => {
      const hasA = a ? set.has(a) : false;
      const hasB = b ? set.has(b) : false;
      const hasC = c ? set.has(c) : false;
      if (k === 1) {
        if (hasA) onlyA++;
      } else if (k === 2) {
        if (hasA && hasB) ab++;
        else if (hasA) onlyA++;
        else if (hasB) onlyB++;
      } else {
        if (hasA && hasB && hasC) abc++;
        else if (hasA && hasB) ab++;
        else if (hasA && hasC) ac++;
        else if (hasB && hasC) bc++;
        else if (hasA) onlyA++;
        else if (hasB) onlyB++;
        else if (hasC) onlyC++;
      }
    });

    if (k === 1) {
      return {
        totalMatched: onlyA,
        regions: [
          { key: 'A', label: `${a}`, shortLabel: a, count: onlyA, x: 210, y: 152, accent: SET_STYLES[0].stroke },
        ],
      };
    }

    if (k === 2) {
      return {
        totalMatched: onlyA + onlyB + ab,
        regions: [
          { key: 'A', label: `Only ${a}`, shortLabel: `${a} only`, count: onlyA, x: 118, y: 152, accent: SET_STYLES[0].stroke },
          { key: 'AB', label: `${a} ∩ ${b}`, shortLabel: `${a} + ${b}`, count: ab, x: 210, y: 152, accent: '#6366f1' },
          { key: 'B', label: `Only ${b}`, shortLabel: `${b} only`, count: onlyB, x: 302, y: 152, accent: SET_STYLES[1].stroke },
        ],
      };
    }

    return {
      totalMatched: onlyA + onlyB + onlyC + ab + ac + bc + abc,
      regions: [
        { key: 'A', label: `Only ${a}`, shortLabel: `${a} only`, count: onlyA, x: 122, y: 102, accent: SET_STYLES[0].stroke },
        { key: 'B', label: `Only ${b}`, shortLabel: `${b} only`, count: onlyB, x: 298, y: 102, accent: SET_STYLES[1].stroke },
        { key: 'C', label: `Only ${c}`, shortLabel: `${c} only`, count: onlyC, x: 210, y: 238, accent: SET_STYLES[2].stroke },
        { key: 'AB', label: `${a} ∩ ${b} only`, shortLabel: `${a} + ${b}`, count: ab, x: 210, y: 104, accent: '#6366f1' },
        { key: 'AC', label: `${a} ∩ ${c} only`, shortLabel: `${a} + ${c}`, count: ac, x: 154, y: 176, accent: '#0ea5e9' },
        { key: 'BC', label: `${b} ∩ ${c} only`, shortLabel: `${b} + ${c}`, count: bc, x: 266, y: 176, accent: '#14b8a6' },
        { key: 'ABC', label: `All 3 (${a} ∩ ${b} ∩ ${c})`, shortLabel: 'All 3', count: abc, x: 210, y: 150, accent: '#f59e0b' },
      ],
    };
  }, [activeDiagnoses, patientDiagSets]);

  const filteredOptions = useMemo(() => {
    const q = filterSearch.trim().toUpperCase();
    if (!q) return diagnosisCounts;
    return diagnosisCounts.filter((d) => d.name.includes(q));
  }, [diagnosisCounts, filterSearch]);

  const activeRegion =
    vennStats.regions.find((r) => r.key === activeRegionKey) ||
    vennStats.regions.find((r) => r.key === 'ABC' && r.count > 0) ||
    vennStats.regions.find((r) => r.key === 'AB' && r.count > 0) ||
    vennStats.regions[0] ||
    null;

  return (
    <Card className={cn('rounded-[26px] border border-white/70 dark:border-white/[0.08] bg-white/70 dark:bg-slate-900/55 backdrop-blur-2xl backdrop-saturate-200 shadow-lg overflow-hidden', className)}>
      <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <CardTitle className="text-lg sm:text-xl font-black tracking-tight text-foreground truncate">
                {title}
              </CardTitle>
              <CardDescription className="text-xs leading-snug">
                {description}
              </CardDescription>
            </div>
          </div>
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-full gap-1.5 text-xs font-bold shrink-0 px-3"
            >
              <Filter className="w-3.5 h-3.5 text-primary" />
              <span>Filter ({activeDiagnoses.length}/3)</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-3 rounded-2xl shadow-2xl z-[110]" align="end">
            <div className="flex items-center justify-between mb-2 pb-2 border-b border-border/50">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider">Pick up to 3 Diagnoses</h4>
                <p className="text-[10px] text-muted-foreground">Counts unique patients &amp; overlaps</p>
              </div>
              {selectedDiagnoses !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDiagnoses(null);
                    setActiveRegionKey(null);
                  }}
                  className="text-[10px] font-black text-primary hover:underline uppercase"
                >
                  Auto Top 3
                </button>
              )}
            </div>

            <div className="relative mb-2">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={filterSearch}
                onChange={(e) => setFilterSearch(e.target.value)}
                placeholder="Search diagnosis..."
                className="h-8 pl-8 text-xs rounded-xl"
              />
            </div>

            <ScrollArea className="h-[220px] pr-2">
              {filteredOptions.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">No matching diagnoses</p>
              ) : (
                <div className="space-y-1.5">
                  {filteredOptions.map((d) => {
                    const checked = activeDiagnoses.includes(d.name);
                    return (
                      <div
                        key={d.name}
                        className={cn(
                          'flex items-center space-x-2 px-2 py-1.5 rounded-xl transition-colors',
                          checked ? 'bg-primary/10' : 'hover:bg-muted/60'
                        )}
                      >
                        <Checkbox
                          id={`venn-diag-${d.name}`}
                          checked={checked}
                          onCheckedChange={() => toggleDiagnosis(d.name)}
                        />
                        <label
                          htmlFor={`venn-diag-${d.name}`}
                          className="text-xs font-bold leading-tight cursor-pointer flex-1 flex items-center justify-between gap-2 min-w-0"
                        >
                          <span className="truncate">{d.name}</span>
                          <span className="text-[11px] font-black text-muted-foreground tabular-nums shrink-0">
                            {d.count} pt
                          </span>
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </PopoverContent>
        </Popover>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Selected diagnosis legend pills */}
        {activeDiagnoses.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {activeDiagnoses.map((diag, idx) => {
              const st = SET_STYLES[idx % SET_STYLES.length];
              const totalPts = diagnosisCounts.find((d) => d.name === diag)?.count || 0;
              return (
                <button
                  key={diag}
                  type="button"
                  onClick={() => toggleDiagnosis(diag)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black border transition-all hover:opacity-85',
                    st.pill
                  )}
                  title="Tap to remove from Venn diagram"
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.dot }} />
                  <span className="truncate max-w-[140px]">{diag}</span>
                  <span className="opacity-75 tabular-nums">({totalPts})</span>
                  <X className="w-3 h-3 opacity-70" />
                </button>
              );
            })}
            <span className="text-[11px] font-semibold text-muted-foreground ml-auto tabular-nums">
              {vennStats.totalMatched} unique patient{vennStats.totalMatched === 1 ? '' : 's'}
            </span>
          </div>
        )}

        {activeDiagnoses.length === 0 ? (
          <div className="h-[240px] flex flex-col items-center justify-center text-center gap-2 text-xs font-bold text-muted-foreground rounded-2xl bg-slate-500/5 border border-dashed border-border/60 p-6">
            <Layers className="w-7 h-7 opacity-40" />
            <p>Select 1 to 3 diagnoses from the Filter button above to visualize overlap.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            {/* SVG Venn Canvas */}
            <div className="md:col-span-7 flex flex-col items-center justify-center rounded-2xl bg-slate-950/[0.025] dark:bg-white/[0.03] border border-border/40 p-2 sm:p-3">
              <svg
                viewBox="0 0 420 300"
                className="w-full max-w-[390px] h-auto select-none"
                role="img"
                aria-label="Diagnosis overlap Venn diagram"
              >
                {activeDiagnoses.length === 1 && (
                  <g>
                    <circle
                      cx={210}
                      cy={152}
                      r={95}
                      fill={activeRegionKey === 'A' ? SET_STYLES[0].activeFill : SET_STYLES[0].fill}
                      stroke={SET_STYLES[0].stroke}
                      strokeWidth={2.5}
                      className="transition-all duration-300 cursor-pointer"
                      onClick={() => setActiveRegionKey('A')}
                    />
                    <text x={210} y={42} textAnchor="middle" className="fill-blue-600 dark:fill-blue-400 text-[12px] font-black">
                      {activeDiagnoses[0].slice(0, 26)}
                    </text>
                  </g>
                )}

                {activeDiagnoses.length === 2 && (
                  <g>
                    <circle
                      cx={155}
                      cy={152}
                      r={90}
                      fill={activeRegionKey === 'A' ? SET_STYLES[0].activeFill : SET_STYLES[0].fill}
                      stroke={SET_STYLES[0].stroke}
                      strokeWidth={2.5}
                      className="transition-all duration-300 cursor-pointer"
                      onClick={() => setActiveRegionKey('A')}
                    />
                    <circle
                      cx={265}
                      cy={152}
                      r={90}
                      fill={activeRegionKey === 'B' ? SET_STYLES[1].activeFill : SET_STYLES[1].fill}
                      stroke={SET_STYLES[1].stroke}
                      strokeWidth={2.5}
                      className="transition-all duration-300 cursor-pointer"
                      onClick={() => setActiveRegionKey('B')}
                    />
                    <text x={120} y={46} textAnchor="middle" className="fill-blue-600 dark:fill-blue-400 text-[11px] font-black">
                      {activeDiagnoses[0].slice(0, 18)}
                    </text>
                    <text x={300} y={46} textAnchor="middle" className="fill-violet-600 dark:fill-violet-400 text-[11px] font-black">
                      {activeDiagnoses[1].slice(0, 18)}
                    </text>
                  </g>
                )}

                {activeDiagnoses.length === 3 && (
                  <g>
                    <circle
                      cx={162}
                      cy={122}
                      r={82}
                      fill={activeRegionKey === 'A' ? SET_STYLES[0].activeFill : SET_STYLES[0].fill}
                      stroke={SET_STYLES[0].stroke}
                      strokeWidth={2.4}
                      className="transition-all duration-300 cursor-pointer"
                      onClick={() => setActiveRegionKey('A')}
                    />
                    <circle
                      cx={258}
                      cy={122}
                      r={82}
                      fill={activeRegionKey === 'B' ? SET_STYLES[1].activeFill : SET_STYLES[1].fill}
                      stroke={SET_STYLES[1].stroke}
                      strokeWidth={2.4}
                      className="transition-all duration-300 cursor-pointer"
                      onClick={() => setActiveRegionKey('B')}
                    />
                    <circle
                      cx={210}
                      cy={196}
                      r={82}
                      fill={activeRegionKey === 'C' ? SET_STYLES[2].activeFill : SET_STYLES[2].fill}
                      stroke={SET_STYLES[2].stroke}
                      strokeWidth={2.4}
                      className="transition-all duration-300 cursor-pointer"
                      onClick={() => setActiveRegionKey('C')}
                    />
                    <text x={115} y={28} textAnchor="middle" className="fill-blue-600 dark:fill-blue-400 text-[11px] font-black">
                      {activeDiagnoses[0].slice(0, 16)}
                    </text>
                    <text x={305} y={28} textAnchor="middle" className="fill-violet-600 dark:fill-violet-400 text-[11px] font-black">
                      {activeDiagnoses[1].slice(0, 16)}
                    </text>
                    <text x={210} y={292} textAnchor="middle" className="fill-emerald-600 dark:fill-emerald-400 text-[11px] font-black">
                      {activeDiagnoses[2].slice(0, 22)}
                    </text>
                  </g>
                )}

                {/* Interactive count badges inside each Venn region */}
                {vennStats.regions.map((region) => {
                  const isFocused = activeRegion?.key === region.key;
                  return (
                    <g
                      key={region.key}
                      className="cursor-pointer"
                      onMouseEnter={() => setActiveRegionKey(region.key)}
                      onClick={() => setActiveRegionKey(region.key)}
                    >
                      <circle
                        cx={region.x}
                        cy={region.y}
                        r={isFocused ? 18 : 15}
                        fill={isFocused ? region.accent : 'rgba(255,255,255,0.88)'}
                        stroke={region.accent}
                        strokeWidth={isFocused ? 2.5 : 1.5}
                        className="transition-all duration-200 dark:fill-slate-900/90"
                        style={isFocused ? { fill: region.accent } : undefined}
                      />
                      <text
                        x={region.x}
                        y={region.y + 4.5}
                        textAnchor="middle"
                        className={cn(
                          'text-[12px] font-black tabular-nums pointer-events-none transition-colors',
                          isFocused ? 'fill-white' : 'fill-slate-900 dark:fill-white'
                        )}
                      >
                        {region.count}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Breakdown Cards + Highlighted Intersection Callout */}
            <div className="md:col-span-5 space-y-2.5">
              {activeRegion && (
                <div className="rounded-2xl p-3 bg-primary/10 border border-primary/25 space-y-0.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-primary">
                    Selected Cohort
                  </p>
                  <p className="text-xs sm:text-sm font-black text-foreground leading-snug">
                    {activeRegion.label}
                  </p>
                  <p className="text-xs font-semibold text-muted-foreground tabular-nums">
                    {activeRegion.count} patient{activeRegion.count === 1 ? '' : 's'}
                    {vennStats.totalMatched > 0
                      ? ` · ${Math.round((activeRegion.count / vennStats.totalMatched) * 100)}% of matched cohort`
                      : ''}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                {vennStats.regions.map((region) => {
                  const isFocused = activeRegion?.key === region.key;
                  const pct =
                    vennStats.totalMatched > 0
                      ? Math.round((region.count / vennStats.totalMatched) * 100)
                      : 0;
                  return (
                    <button
                      key={region.key}
                      type="button"
                      onMouseEnter={() => setActiveRegionKey(region.key)}
                      onClick={() => setActiveRegionKey(region.key)}
                      className={cn(
                        'w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs transition-all',
                        isFocused
                          ? 'bg-white dark:bg-slate-800 border-primary/50 shadow-sm'
                          : 'bg-white/60 dark:bg-slate-900/40 border-border/50 hover:bg-white dark:hover:bg-slate-800/70'
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: region.accent }}
                        />
                        <span className="font-bold text-foreground truncate">{region.shortLabel}</span>
                      </div>
                      <span className="font-black tabular-nums text-foreground shrink-0">
                        {region.count}{' '}
                        <span className="text-[10px] font-bold text-muted-foreground">({pct}%)</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
