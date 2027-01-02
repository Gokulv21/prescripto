import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { 
  Sparkles, HeartPulse, Star, GripVertical, Activity, Info, Printer, 
  Droplet, Stethoscope, ArrowLeft, CheckCircle2, Clock, Move, Zap, 
  LayoutGrid, Smartphone, Volume2, ShieldCheck, Mail, Palette, FileSignature, BrainCircuit, PlayCircle, BookOpen, Pill, Receipt, Tv, ArrowRight
} from 'lucide-react';
import ReleaseVideoModal from '@/components/ReleaseVideoModal';
import { ZevoxLogo } from '@/components/ZevoxLogo';
import pikoLogo from '@/assets/piko-logo.webp';
import { Button } from '@/components/ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import aboutImg from '@/assets/About.webp';

const CURRENT_VERSION = '1.6';

interface ProblemSolutionFeature {
  id: string;
  icon: any;
  iconColor: string;
  iconBg: string;
  title: string;
  tagline: string;
  problem: string;
  solution: string;
  highlights: string[];
  examples?: string[];
}

const problemSolutionFeatures: ProblemSolutionFeature[] = [
  {
    id: 'consultation-rx',
    icon: Stethoscope,
    iconColor: 'text-blue-600 dark:text-blue-400',
    iconBg: 'bg-blue-500/15',
    title: 'Digital Consultation & Stylus Prescriptions',
    tagline: 'Typed + handwritten Rx with built-in safety',
    problem:
      'Paper prescriptions are slow to write, hard for patients and pharmacies to read, and impossible to search during follow-up visits.',
    solution:
      'PreScripto gives doctors both fast structured typing (diagnosis tags, frequency pills, personal protocol snippets) and a multi-page stylus handwriting canvas — automatically checking drug safety and stamping the duty doctor’s NMC details and digital signature.',
    highlights: [
      'Typed medicines + multi-page stylus handwriting canvas',
      'Instant past-visit history, vitals trend sparklines & QR Reg ID',
      'Pre-printed stationery toggle or full A4/thermal letterhead',
    ],
  },
  {
    id: 'queue-triage-tv',
    icon: Tv,
    iconColor: 'text-cyan-600 dark:text-cyan-400',
    iconBg: 'bg-cyan-500/15',
    title: 'Smart Queue, Vitals Triage & Waiting Room TV',
    tagline: 'Zero waiting-room confusion',
    problem:
      'Receptionists waste time shouting token numbers, patients crowd the desk asking when their turn is, and abnormal vitals get missed.',
    solution:
      'Staff capture BP, SpO₂, Temp, Pulse, Weight, and CBG at entry with automatic abnormal-value warning flags. Tokens update live on the Waiting Room TV Display with audio chimes and real-time wait timers.',
    highlights: [
      'Live QR check-in for returning patients with zero duplicate records',
      'Automatic abnormal vitals flags (low SpO₂, fever, high BP)',
      'Big-screen TV token display with chime alerts',
    ],
  },
  {
    id: 'checkout-billing',
    icon: Receipt,
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    iconBg: 'bg-emerald-500/15',
    title: 'Unified Checkout Desk, Billing Ledger & Growth Analytics',
    tagline: 'Stop revenue leakage and track clinic growth',
    problem:
      'Separate prescription printing and manual billing cause missed charges, unapproved staff discounts, and zero visibility into which services or days drive clinic profit.',
    solution:
      'Checkout Desk combines Rx printing and 1-click billing in one flow. Staff bill revisions require Owner approval (with 100% discount control for owners), and Billing Analytics turns every invoice into daily revenue trends, category splits, doctor contributions, and CSV exports.',
    highlights: [
      'Unified Ready & Completed/Revise Checkout Desk workflow',
      'Owner-approved bill revisions with native OS push alerts',
      'Billing Dashboard & Business Growth Analytics + CSV export',
    ],
  },
  {
    id: 'piko-ai',
    icon: BrainCircuit,
    iconColor: 'text-indigo-600 dark:text-indigo-400',
    iconBg: 'bg-white border border-slate-200/80 shadow-xs p-1',
    title: 'ぴこ AI — Clinical Assistant, Staff Assistant & Business Analytics',
    tagline: 'Surgery & treatment doubts, X-ray/lab analysis, realtime patient fetch & owner BI',
    problem:
      'Doctors waste consultation time checking textbooks for surgery steps, treatment protocols, or lab interpretations, while clinic staff and owners struggle to pull realtime patient records, disease trends, or revenue summaries quickly.',
    solution:
      'ぴこ AI works as a Doctor’s Clinical Assistant (clarifying surgery doubts, treatment plans, dosing, and analyzing uploaded/captured X-rays & lab reports in clean comparison tables), a Staff Assistant (fetching realtime patient visits & vitals by name/ID), and an Owner Business Analyst — with 7-day cross-device history, Pin, Archive, Delete & Full-Screen view.',
    highlights: [
      'Clinical Assistant: surgery doubts, treatment protocols & dosing',
      'X-Ray & Lab Vision: upload or camera capture with tabular analysis',
      'Staff Assistant: realtime patient data, visits & vitals lookup',
      '7-Day History: cross-device sync, Pin, Archive, Delete & Full Screen',
    ],
    examples: [
      '"Post-op laparoscopic cholecystectomy discharge protocol?"',
      '"Upload CBC / LFT report → tabular High/Low breakdown"',
      '"Baby Sarvesh id 2605166 avangaloda visit & reason sollu"',
      '"How much did our clinic earn this week & month?"',
    ],
  },
  {
    id: 'security-pwa',
    icon: ShieldCheck,
    iconColor: 'text-violet-600 dark:text-violet-400',
    iconBg: 'bg-violet-500/15',
    title: 'Multi-Role Security & Installable PWA',
    tagline: 'Clinic-owner control across mobile, tablet & desktop',
    problem:
      'Sharing one login across staff and doctors risks unauthorized edits, and browser tabs feel clunky on clinic tablets and phones.',
    solution:
      'PreScripto enforces strict Owner, Doctor, and Staff role isolation, maintains an audit trail, and installs as a fast PWA on Android, iOS, and desktop with native OS notifications.',
    highlights: [
      'Strict multi-tenant & role-based access control (Owner / Doctor / Staff)',
      'Installable PWA with draggable mobile dock & native OS alerts',
      'Custom clinic branding, themes & letterhead controls',
    ],
  },
];

const versionHistory = [
  {
    version: '1.6',
    date: 'December 2026',
    label: 'Liquid Glass & Billing',
    accent: 'from-sky-500 via-blue-600 to-indigo-600',
    textAccent: 'text-sky-600 dark:text-sky-400',
    bgAccent: 'bg-sky-50/80 dark:bg-sky-950/30',
    borderAccent: 'border-sky-200 dark:border-sky-800/50',
    updates: [
      {
        icon: Sparkles,
        iconColor: 'text-sky-500',
        iconBg: 'bg-sky-500/15',
        title: 'Apple Liquid Glass UI & ぴこ AI',
        desc: 'App-wide frosted Liquid Glass surfaces, floating sidebar & header, and ぴこ AI (Piko AI) clinical assistant.'
      },
      {
        icon: CheckCircle2,
        iconColor: 'text-emerald-500',
        iconBg: 'bg-emerald-500/15',
        title: 'Patient QR Check-In & Zero-Duplicate Entry',
        desc: 'Unique Patient Reg ID QR printed on prescriptions with live reception QR scanning and instant confirmation.'
      },
      {
        icon: ShieldCheck,
        iconColor: 'text-indigo-500',
        iconBg: 'bg-indigo-500/15',
        title: 'OPD Billing, Owner Approvals & Audit Trail',
        desc: 'Owner-controlled OPD billing, staff bill edit approval workflow, transparent PNG logo controls, and Hospital Audit Trail.'
      }
    ]
  },
  {
    version: '1.5',
    date: 'November 2026',
    label: 'Clinical Assistant',
    accent: 'from-blue-600 via-indigo-600 to-purple-600',
    textAccent: 'text-blue-600 dark:text-blue-400',
    bgAccent: 'bg-blue-50 dark:bg-blue-950/30',
    borderAccent: 'border-blue-200 dark:border-blue-800/50',
    updates: [
      {
        icon: BrainCircuit,
        iconColor: 'text-amber-500',
        iconBg: 'bg-amber-500/15',
        title: 'ぴこ AI Clinical Assistant',
        desc: 'Floating clinical assistant integrated across the entire platform. Instant access to clinical calculations, drug interactions, disease guidance, and query logs with clinic-level analytics.'
      },
      {
        icon: Palette,
        iconColor: 'text-purple-500',
        iconBg: 'bg-purple-500/15',
        title: 'Themes & Custom HEX Color Wheel Picker',
        desc: 'Brand personalization engine with live RGB/HEX palette wheel, preset themes (Dark, Light, System), and real-time illuminated glow across all buttons and active controls.'
      },
      {
        icon: ShieldCheck,
        iconColor: 'text-emerald-500',
        iconBg: 'bg-emerald-500/15',
        title: 'Strict Multi-Clinic RBAC & Security Isolation',
        desc: 'Rigorous multi-tenant isolation guaranteeing clinic owner sovereignty over branding, logos, and letterheads. Platform admin accounts are strictly quarantined from individual clinic rosters.'
      },
      {
        icon: FileSignature,
        iconColor: 'text-blue-500',
        iconBg: 'bg-blue-500/15',
        title: 'Duty Doctor Dynamic Identity & NMC Digital Signature',
        desc: 'Automatic detection of the active consulting physician. Attending doctor qualifications, NMC registration number, and digital signature dynamically stamped on printed prescriptions.'
      },
      {
        icon: Move,
        iconColor: 'text-sky-500',
        iconBg: 'bg-sky-500/15',
        title: 'VisionOS Floating Glass Dock (Freely Draggable)',
        desc: 'Sleek iOS/VisionOS-inspired floating mobile navigation dock that users can freely drag and reposition anywhere on screen. Automatically remembers coordinates across sessions.'
      },
      {
        icon: Volume2,
        iconColor: 'text-rose-500',
        iconBg: 'bg-rose-500/15',
        title: 'TV Queue Display & Audio Calling Chime',
        desc: 'Real-time big-screen token display for patient waiting lounges with default Web Audio chime alerts and responsive layout across TV, tablet, and mobile.'
      },
      {
        icon: Printer,
        iconColor: 'text-indigo-500',
        iconBg: 'bg-indigo-500/15',
        title: 'Pharmacy Print Queue Real-Time Spooler',
        desc: 'Dedicated dispensary print queue module with live WebSocket auto-refresh, silent printing triggers, and opulent A4 PDF layout rendering.'
      },
      {
        icon: Activity,
        iconColor: 'text-teal-500',
        iconBg: 'bg-teal-500/15',
        title: 'Clinical Analytics & Reporting',
        desc: 'Real-time patient flow dynamics, peak hour forecasting, demographic distributions, and diagnostic trend graphs.'
      },
      {
        icon: Smartphone,
        iconColor: 'text-cyan-500',
        iconBg: 'bg-cyan-500/15',
        title: 'Universal Responsive Engine & Seamless Visual Assets',
        desc: '100% fluid mobile, tablet, and desktop adaptation with unboxed, transparent high-resolution clinical illustrations.'
      }
    ]
  },
  {
    version: '1.4',
    date: 'September 2026',
    label: 'Feature Pack',
    accent: 'from-indigo-600 to-purple-600',
    textAccent: 'text-indigo-600 dark:text-indigo-400',
    bgAccent: 'bg-indigo-50 dark:bg-indigo-950/30',
    borderAccent: 'border-indigo-200 dark:border-indigo-800/50',
    updates: [
      {
        icon: Move,
        iconColor: 'text-sky-500',
        iconBg: 'bg-sky-500/15',
        title: 'VisionOS Dock Optimization',
        desc: 'Initial prototype for floating navigation bar with session coordinate storage.'
      },
      {
        icon: Zap,
        iconColor: 'text-amber-500',
        iconBg: 'bg-amber-500/15',
        title: 'Zero-Lag Navigation & Borderless Dock',
        desc: 'Eliminated route-switching stutter with instantaneous micro-transitions. Removed bulky box outlines.'
      },
      {
        icon: LayoutGrid,
        iconColor: 'text-purple-500',
        iconBg: 'bg-purple-500/15',
        title: 'Ultra-Compact All Modules Launcher',
        desc: 'Streamlined 4-column compact launcher grid fitting mobile viewports.'
      },
      {
        icon: Smartphone,
        iconColor: 'text-emerald-500',
        iconBg: 'bg-emerald-500/15',
        title: 'Ergonomic Top Header & Profile Swap',
        desc: 'Doctor avatar profile relocated to sticky mobile top header.'
      }
    ]
  },
  {
    version: '1.3',
    date: 'July 2026',
    label: 'Previous Release',
    accent: 'from-violet-600 to-indigo-600',
    textAccent: 'text-violet-600 dark:text-violet-400',
    bgAccent: 'bg-violet-50 dark:bg-violet-950/30',
    borderAccent: 'border-violet-200 dark:border-violet-800/50',
    updates: [
      { icon: Info, iconColor: 'text-sky-500', iconBg: 'bg-sky-500/15', title: 'About & Version History', desc: 'Dedicated About page with full release notes and version changelog.' },
      { icon: Star, iconColor: 'text-amber-500', iconBg: 'bg-amber-500/15', title: 'Consult Staff Feature Removed', desc: 'Streamlined the UI by removing the in-app staff call feature for a cleaner navigation experience.' },
      { icon: HeartPulse, iconColor: 'text-rose-500', iconBg: 'bg-rose-500/15', title: 'Vitals UI Cleanup', desc: 'Fixed the BP vitals icon and removed redundant call-to-staff buttons from the vitals section.' },
      { icon: CheckCircle2, iconColor: 'text-emerald-500', iconBg: 'bg-emerald-500/15', title: 'Modern User Management', desc: 'Completely redesigned User Management form with glassmorphism styling, gradient accents, and smooth animations.' },
    ]
  },
  {
    version: '1.2',
    date: 'July 2026',
    label: 'Feature Pack',
    accent: 'from-violet-600 to-purple-600',
    textAccent: 'text-violet-600 dark:text-violet-400',
    bgAccent: 'bg-violet-50 dark:bg-violet-950/30',
    borderAccent: 'border-violet-200 dark:border-violet-800/50',
    updates: [
      { icon: GripVertical, title: 'Draggable Floating Canvas Toolbar', desc: 'Handwriting canvas toolbar is now a draggable floating card with large touch targets for tablets and styluses.' },
      { icon: Sparkles, title: 'Marching Ants Bounding Box', desc: 'Selected handwriting drawings now feature animated dashed outlines to clearly represent active selection.' },
      { icon: Clock, title: 'Patient Queue Wait Times', desc: 'Shows real-time waiting timers (e.g. "15m wait") directly in the patient queue sidebar.' },
      { icon: Info, title: 'Abnormal Vitals Warning Flags', desc: 'Flags high/low SpO₂ (<95%), high Temperature (>100.4°F), or abnormal BP for rapid triage support.' },
      { icon: Activity, title: 'Patient Vitals Trend Sparklines', desc: 'Inline SVG line charts inside vitals cells to visualize vital history trends over previous visits.' },
      { icon: Droplet, title: 'Visual Frequency Toggles', desc: 'Tap Morning/Afternoon/Night pill buttons to quickly fill standard medical shorthand (e.g. 1-0-1).' },
      { icon: Printer, title: 'Pre-printed Stationery Switcher', desc: 'Toggle branding headers off to print digital prescriptions directly onto physical letterhead pads.' },
    ]
  },
  {
    version: '1.1',
    date: 'June 2026',
    label: 'Major Architecture',
    accent: 'from-emerald-600 to-teal-600',
    textAccent: 'text-emerald-600 dark:text-emerald-400',
    bgAccent: 'bg-emerald-50 dark:bg-emerald-950/30',
    borderAccent: 'border-emerald-200 dark:border-emerald-800/50',
    updates: [
      { icon: Stethoscope, title: 'Consultation Module Refactor', desc: 'Complete refactor into modular sub-components (QueuePanel, ConsultationForm, HistoryViewer) for improved performance and maintainability.' },
      { icon: Activity, title: 'Optimistic UI & Rollback', desc: 'Prescription saves now use optimistic UI updates with automatic rollback on network failure, eliminating stale data issues.' },
      { icon: Star, title: 'Diagnosis Tags System', desc: 'Multi-tag diagnosis input with history-based autocomplete for faster, accurate clinical documentation.' },
      { icon: CheckCircle2, title: 'Snippet Delete Buttons', desc: 'Added delete controls on every protocol/snippet entry so users can manage their personal snippet library.' },
    ]
  },
  {
    version: '1.0',
    date: 'May 2026',
    label: 'Initial Stable',
    accent: 'from-amber-500 to-orange-500',
    textAccent: 'text-amber-600 dark:text-amber-400',
    bgAccent: 'bg-amber-50 dark:bg-amber-950/30',
    borderAccent: 'border-amber-200 dark:border-amber-800/50',
    updates: [
      { icon: HeartPulse, title: 'Clinical Vitals Recording', desc: 'Staff can now record BP, Pulse, SpO₂, Temperature, Weight, and CBG directly during patient entry.' },
      { icon: Printer, title: 'Print Queue Module', desc: 'Dedicated print queue for reception staff to manage and print prescriptions without entering consultation.' },
      { icon: Star, title: 'Digital Handwriting Canvas', desc: 'Doctors can write prescriptions digitally using a stylus or finger with a multi-page canvas.' },
    ]
  },
];

export default function About() {
  const navigate = useNavigate();
  const location = useLocation();
  const { slug } = useParams();
  const [videoOpen, setVideoOpen] = useState(false);
  const [pikoModalOpen, setPikoModalOpen] = useState(false);

  return (
    <div className="min-h-full relative">
      {/* Background atmospheric glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden opacity-30 dark:opacity-20">
        <div className="absolute top-0 left-1/4 w-[600px] h-[600px] bg-blue-500 blur-[180px] rounded-full" />
        <div className="absolute bottom-0 right-1/4 w-[400px] h-[400px] bg-violet-500 blur-[150px] rounded-full" />
      </div>

      <div className="relative max-w-3xl mx-auto px-4 py-8 space-y-8">

        {/* Back button */}
        <motion.div initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3 }}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate(slug ? `/${slug}/dashboard` : '/')}
            className="gap-2 text-muted-foreground hover:text-foreground font-bold rounded-xl"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Dashboard
          </Button>
        </motion.div>

        {/* Minimal Professional Hero Section */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="relative text-center space-y-4 pt-2 pb-4"
        >
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-48 bg-blue-500/10 blur-[80px] -z-10 rounded-full" />

          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 text-[10px] font-black uppercase tracking-widest border border-blue-100 dark:border-blue-800">
            <ZevoxLogo size={14} showText={false} /> A Product of Zevox
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-800 dark:text-slate-100 leading-tight">
              About <span className="text-blue-600">PreScripto</span>
            </h1>
            <p className="text-muted-foreground text-sm sm:text-base max-w-2xl mx-auto font-medium leading-relaxed">
              PreScripto by Zevox is a complete outpatient clinic &amp; hospital management platform built to eliminate paper bottlenecks, waiting-room chaos, billing leakage, and fragmented clinical workflows.
            </p>
          </div>

          {/* Seamless unboxed About Illustration */}
          <div className="flex justify-center pt-1 pb-1">
            <img
              src={aboutImg}
              alt="About PreScripto"
              className="h-28 sm:h-36 md:h-44 w-auto object-contain select-none pointer-events-none drop-shadow-sm"
            />
          </div>

          {/* Minimal Version Pill */}
          <div className="inline-flex items-center gap-3 px-4 py-2 rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Release v{CURRENT_VERSION}
              </span>
            </div>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span className="text-xs font-semibold text-muted-foreground">Production Stable</span>
          </div>
        </motion.div>

        {/* Problems We Solve — Feature by Feature (Expandable) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 className="text-[11px] font-black uppercase tracking-[0.16em] text-muted-foreground">
              Problems We Solve · Features
            </h2>
            <span className="text-[10px] font-bold text-slate-400 shrink-0">Tap to expand</span>
          </div>

          <Accordion type="single" collapsible className="w-full space-y-3">
            {problemSolutionFeatures.map((feat) => {
              const Icon = feat.icon;
              return (
                <AccordionItem
                  key={feat.id}
                  value={feat.id}
                  className="w-full rounded-[24px] border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 overflow-hidden shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)] transition-all"
                >
                  <AccordionTrigger className="w-full min-w-0 px-4 sm:px-5 py-3.5 sm:py-4 gap-3 hover:no-underline transition-colors [&>svg]:shrink-0">
                    <div className="flex flex-1 items-center gap-3 sm:gap-3.5 text-left min-w-0">
                      <div className={cn('w-10 h-10 rounded-2xl flex items-center justify-center shrink-0', feat.iconBg)}>
                        {feat.id === 'piko-ai' ? (
                          <img src={pikoLogo} alt="ぴこ AI" className="w-full h-full object-contain" />
                        ) : (
                          <Icon className={cn('w-5 h-5', feat.iconColor)} />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <p className="text-[13px] sm:text-base font-black text-foreground leading-snug break-words">
                          {feat.title}
                        </p>
                        <p className="text-[11px] font-medium text-muted-foreground leading-snug break-words">
                          {feat.tagline}
                        </p>
                      </div>
                    </div>
                  </AccordionTrigger>

                  <AccordionContent className="px-5 pb-5 pt-2 space-y-3 border-t border-border/40">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded-2xl bg-rose-500/5 border border-rose-500/15 p-3.5 space-y-1">
                        <p className="text-[10px] font-black uppercase tracking-wider text-rose-600 dark:text-rose-400">
                          The Problem
                        </p>
                        <p className="text-xs text-muted-foreground leading-relaxed font-medium">
                          {feat.problem}
                        </p>
                      </div>
                      <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/15 p-3.5 space-y-1">
                        <p className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                          PreScripto Solution
                        </p>
                        <p className="text-xs text-foreground/90 leading-relaxed font-medium">
                          {feat.solution}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {feat.highlights.map((h) => (
                        <span
                          key={h}
                          className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1 rounded-xl bg-muted/60 text-foreground"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          {h}
                        </span>
                      ))}
                    </div>

                    {feat.examples && (
                      <div className="rounded-2xl bg-indigo-500/10 border border-indigo-500/20 px-3.5 py-2.5 space-y-1.5">
                        <p className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                          Try asking ぴこ AI:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {feat.examples.map((ex) => (
                            <span
                              key={ex}
                              className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white/90 dark:bg-slate-900/80 border border-indigo-200/60 dark:border-indigo-800/50 text-slate-700 dark:text-slate-200"
                            >
                              {ex}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {feat.id === 'piko-ai' && (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setPikoModalOpen(true)}
                          className="inline-flex items-center gap-1.5 text-xs font-black text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:underline transition-colors"
                        >
                          <span>Explore Features</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        </div>

        {/* Expandable Version Timeline (Collapsed by default, Version numbers only) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[11px] font-black uppercase tracking-[0.2em] text-muted-foreground">Versions</h2>
            <span className="text-[10px] font-bold text-slate-400">Tap version to expand</span>
          </div>

          <Accordion type="single" collapsible className="w-full space-y-3.5">
            {versionHistory.map((release) => {
              const isCurrent = release.version === CURRENT_VERSION;
              return (
                <AccordionItem
                  key={release.version}
                  value={`version-${release.version}`}
                  className={cn(
'rounded-[24px] border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 overflow-hidden shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)] transition-all',
                    isCurrent
                      ? 'border-blue-200 dark:border-blue-800/60 shadow-blue-500/10 shadow-lg'
                      : 'border-border'
                  )}
                >
                  <AccordionTrigger className="px-6 py-4 flex items-center justify-between hover:no-underline transition-colors group">
                    <div className="flex items-center gap-3 text-left">
                      <span className={cn('text-2xl font-black tracking-tight', release.textAccent)}>
                        v{release.version}
                      </span>
                      {isCurrent && (
                        <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          Active
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-bold mr-2 shrink-0 text-muted-foreground">
                      {release.date}
                    </span>
                  </AccordionTrigger>

                  <AccordionContent className="p-4 space-y-2.5 border-t border-border/40">
                    {release.updates.map((update, ui) => (
                      <div
                        key={ui}
                        className={cn(
                          'flex gap-3.5 p-3.5 rounded-2xl border transition-all',
                          isCurrent ? `${release.bgAccent} ${release.borderAccent}` : 'bg-muted/20 border-border/50'
                        )}
                      >
                        <div className={cn('p-2 rounded-xl shrink-0 mt-0.5', isCurrent ? (update.iconBg ?? 'bg-white/30') : release.bgAccent)}>
                          <update.icon className={cn('w-4 h-4', isCurrent ? (update.iconColor ?? 'text-white') : release.textAccent)} />
                        </div>
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <p className={cn('font-black text-xs', isCurrent ? 'text-slate-900 dark:text-slate-100' : 'text-foreground')}>
                              {update.title}
                            </p>
                            {isCurrent && (
                              <span className="px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider bg-blue-600 text-white">
                                NEW
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-relaxed font-medium">{update.desc}</p>
                        </div>
                      </div>
                    ))}
                    {isCurrent && (
                      <div className="pt-2 flex justify-end">
                        <Button
                          type="button"
                          onClick={() => setVideoOpen(true)}
                          className="rounded-xl font-bold text-xs gap-2 bg-sky-600 hover:bg-sky-700 text-white shadow-sm"
                        >
                          <PlayCircle className="w-4 h-4" />
                          View Video
                        </Button>
                      </div>
                    )}
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        </div>

        {/* Footer */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="text-center py-6 space-y-2 border-t border-border/50"
        >
          <div className="flex items-center justify-center gap-2">
            <ZevoxLogo size={16} />
            <p className="text-[11px] font-black text-muted-foreground uppercase tracking-[0.2em]">· Enterprise Clinical Systems</p>
          </div>
          <p className="text-[10px] text-muted-foreground/80 font-medium">Built with precision for healthcare practitioners</p>
          <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            <Link to="/privacy" state={{ from: location.pathname }} className="px-2.5 py-1 rounded-full bg-muted/60 hover:bg-muted transition-colors">Privacy Policy</Link>
            <Link to="/terms" state={{ from: location.pathname }} className="px-2.5 py-1 rounded-full bg-muted/60 hover:bg-muted transition-colors">Terms &amp; Conditions</Link>
            <Link to="/refunds" state={{ from: location.pathname }} className="px-2.5 py-1 rounded-full bg-muted/60 hover:bg-muted transition-colors">Refund Policy</Link>
          </div>
          <div className="pt-2 flex items-center justify-center">
            <a
              href="mailto:contact.zevox@gmail.com"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200/80 dark:border-blue-800 text-xs font-bold hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors shadow-xs"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>contact.zevox@gmail.com</span>
            </a>
          </div>
        </motion.div>

      </div>
      <ReleaseVideoModal open={videoOpen} onOpenChange={setVideoOpen} />

      {/* Detailed ぴこ AI (Piko AI) Feature Explorer Overlay */}
      <Dialog open={pikoModalOpen} onOpenChange={setPikoModalOpen}>
        <DialogContent className="max-w-2xl max-h-[88dvh] overflow-y-auto rounded-3xl p-5 sm:p-7">
          <DialogHeader className="space-y-2 text-left">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200/80 flex items-center justify-center shadow-sm p-1.5 shrink-0">
                <img src={pikoLogo} alt="ぴこ AI" className="w-full h-full object-contain" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <DialogTitle className="text-lg sm:text-xl font-black text-foreground">
                    ぴこ AI — Clinical Assistant, Staff Assistant &amp; Owner Analytics
                  </DialogTitle>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black uppercase tracking-wider">
                    Pro Hospital
                  </span>
                </div>
                <DialogDescription className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                  Surgery &amp; Treatment Support · X-Ray/Lab Review · Realtime Staff Patient Lookup · Owner Analytics
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="space-y-2.5 text-xs sm:text-sm text-muted-foreground leading-relaxed font-medium">
              <p>
                <strong className="text-foreground">1. For Doctors (Clinical &amp; Surgery Copilot):</strong> ぴこ AI replaces heavy MBBS/MD textbooks (like <strong className="text-foreground">Harrison&apos;s</strong>, <strong className="text-foreground">KD Tripathi</strong>, or <strong className="text-foreground">Nelson</strong>), scattered websites, and external AI tabs — clarifying everything from <strong className="text-foreground">surgery doubts &amp; operative steps</strong> to <strong className="text-foreground">treatment protocols, drug dosing, interactions, and rare diseases</strong> at the point of care.
              </p>
              <p>
                <strong className="text-foreground">2. X-Ray, Lab Report &amp; Prescription Vision:</strong> Upload an image or capture directly with your camera to get structured <strong className="text-foreground">High (↑) / Low (↓) comparison tables</strong> for lab reports (CBC, LFT, RFT, Lipid) and systematic clinical observations for X-rays &amp; ECGs.
              </p>
              <p>
                <strong className="text-foreground">3. For Clinic Staff (Realtime Patient Assistant):</strong> Staff can ask in natural English, Tamil, or Tanglish to instantly fetch any patient&apos;s <strong className="text-foreground">realtime visit history, vitals, and diagnosis</strong> by name, phone, or Registration ID.
              </p>
              <p>
                <strong className="text-foreground">4. For Clinic Owners (Business &amp; Disease Intelligence):</strong> Track live revenue (today, 7-day, monthly), pending dues, and top diagnosed diseases across your clinic — backed by <strong className="text-foreground">7-day cross-device history, Pin, Archive, Delete &amp; Full-Screen mode</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-indigo-200/60 dark:border-indigo-800/40 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-black text-foreground">Doctor Copilot &amp; Medical Dictionary</h3>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Clarify surgical steps, treatment plans, rare or unique diseases, differential diagnoses, pediatric/renal dosing, and pregnancy safety in seconds.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-emerald-200/60 dark:border-emerald-800/40 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-black text-foreground">Owner Business &amp; Revenue Tracker</h3>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Ask how much your clinic earned today, over the last 7 days, or this month, plus pending dues and patient volume trends.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-sky-200/60 dark:border-sky-800/40 bg-sky-50/50 dark:bg-sky-950/20 p-4 flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-black text-foreground">Staff Assistant, Disease Trends &amp; Vision</h3>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Pull realtime patient records, vitals &amp; visits, check monthly disease trends, or upload/capture X-rays &amp; lab reports for tabular analysis.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-violet-200/60 dark:border-violet-800/40 bg-violet-50/50 dark:bg-violet-950/20 p-4 flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-black text-foreground">Queue, 7-Day History &amp; Multilingual Chat</h3>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Check live waiting room status, pin or archive 7-day cross-device chats, expand full screen, and chat in English, Tamil, or Tanglish.
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-indigo-500/10 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/40 px-4 py-3 space-y-1.5">
              <p className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                Try asking ぴこ AI:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  '"How much did our clinic earn today, this week & this month?"',
                  '"What are the top diseases diagnosed this month?"',
                  '"Explain Kawasaki disease criteria & management"',
                  '"Amoxicillin-Clavulanate pediatric dose per kg?"',
                  '"Show patient Ram\'s last visit, vitals & Rx"',
                ].map((ex) => (
                  <span
                    key={ex}
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white/90 dark:bg-slate-900/80 border border-indigo-200/60 dark:border-indigo-800/50 text-slate-700 dark:text-slate-200"
                  >
                    {ex}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <Button
                type="button"
                onClick={() => setPikoModalOpen(false)}
                className="rounded-xl font-bold text-xs px-5"
              >
                Close
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
