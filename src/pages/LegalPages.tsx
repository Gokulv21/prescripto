import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SUBSCRIPTION_PLANS } from '@/lib/subscriptionService';
import { LEGAL_DOCUMENTS, type LegalDocType } from '@/components/LegalModal';
import ClinicVectorBackdrop from '@/components/ClinicVectorBackdrop';
import { ZevoxLogo } from '@/components/ZevoxLogo';
import { CheckCircle2, ArrowLeft, ShieldCheck } from 'lucide-react';

function LegalShell({ title, subtitle, lastUpdated, children }: {
  title: string;
  subtitle?: string;
  lastUpdated?: string;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const fromState = (location.state as { from?: string } | null)?.from;
  const handleBack = () => {
    if (fromState && fromState.startsWith('/')) {
      navigate(fromState);
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx;
    if (typeof idx === 'number' && idx > 0) {
      navigate(-1);
      return;
    }
    navigate('/login');
  };
  return (
    <div className="relative min-h-[100dvh] overflow-x-hidden py-8 px-4 sm:px-8 font-jakarta-sans bg-gradient-to-br from-sky-50 via-indigo-50/75 to-emerald-50/75 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950/90">
      <ClinicVectorBackdrop />
      <div className="relative z-10 max-w-3xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleBack}
            className="h-9 rounded-full px-4 gap-1.5 font-semibold text-xs bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15 shadow-2xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </Button>
          <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <span>PreScripto by</span>
            <ZevoxLogo size={16} />
          </span>
        </div>

        <Card className="rounded-[28px] border border-white/80 dark:border-white/10 bg-white/90 dark:bg-slate-900/90 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.14)] overflow-hidden">
          <CardHeader className="border-b border-slate-200/70 dark:border-white/10 pb-4 space-y-1">
            <CardTitle className="text-xl sm:text-2xl font-bold flex items-center gap-2 text-slate-900 dark:text-white">
              <ShieldCheck className="w-5 h-5 text-slate-700 dark:text-slate-200" />
              {title}
            </CardTitle>
            {subtitle && <p className="text-xs text-slate-600 dark:text-slate-300">{subtitle}</p>}
            {lastUpdated && (
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Last updated: {lastUpdated}
              </p>
            )}
          </CardHeader>
          <CardContent className="p-5 sm:p-6 space-y-4 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {children}
          </CardContent>
        </Card>

        <div className="pt-1 flex items-center justify-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>A product by</span>
          <ZevoxLogo size={16} />
        </div>
      </div>
    </div>
  );
}

function LegalDocumentView({ docId }: { docId: Exclude<LegalDocType, 'support'> }) {
  const doc = LEGAL_DOCUMENTS[docId];
  return (
    <LegalShell title={doc.title} subtitle={doc.subtitle} lastUpdated={doc.lastUpdated}>
      {doc.sections.map((sec) => (
        <div key={sec.heading} className="space-y-2">
          <h3 className="text-base font-black text-foreground">{sec.heading}</h3>
          {sec.body.map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>
      ))}
    </LegalShell>
  );
}

export function PricingPage() {
  return (
    <LegalShell title="PreScripto Pricing & Plans" subtitle="Basic Clinic, Growth Clinic, and Pro Hospital tiers.">
      <p>
        Simple, transparent SaaS pricing for clinics and outpatient hospitals. Choose{' '}
        <strong className="text-foreground">Basic Clinic</strong>,{' '}
        <strong className="text-foreground">Growth Clinic</strong>, or{' '}
        <strong className="text-foreground">Pro Hospital</strong>.
      </p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        {SUBSCRIPTION_PLANS.map((plan) => (
          <div key={plan.id} className="rounded-2xl border border-border bg-muted/30 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <h3 className="text-lg font-black text-foreground">{plan.name}</h3>
              <p className="text-xs">{plan.tagline}</p>
              <p className="text-2xl font-black text-foreground">
                ₹{plan.monthlyInr} <span className="text-xs font-medium text-muted-foreground">/ month</span>
                <span className="block text-xs font-medium text-muted-foreground mt-0.5">(or ₹{plan.yearlyInr}/year)</span>
              </p>
              <ul className="space-y-1.5 text-xs">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Link to="/pricing">
              <Button
                variant="ghost"
                className="w-full h-9 rounded-full font-semibold text-xs bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15"
              >
                Choose {plan.name}
              </Button>
            </Link>
          </div>
        ))}
      </div>
      <div className="pt-4 flex flex-wrap gap-4 text-xs font-bold">
        <Link to="/privacy" state={{ from: '/pricing' }} className="text-primary hover:underline">Privacy Policy</Link>
        <Link to="/terms" state={{ from: '/pricing' }} className="text-primary hover:underline">Terms &amp; Conditions</Link>
        <Link to="/refunds" state={{ from: '/pricing' }} className="text-primary hover:underline">Cancellation &amp; Refund Policy</Link>
      </div>
    </LegalShell>
  );
}

export function PrivacyPolicyPage() {
  return <LegalDocumentView docId="privacy" />;
}

export function TermsPage() {
  return <LegalDocumentView docId="terms" />;
}

export function RefundPolicyPage() {
  return <LegalDocumentView docId="refunds" />;
}
