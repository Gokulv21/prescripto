import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SUBSCRIPTION_PLANS } from '@/lib/subscriptionService';
import { LEGAL_DOCUMENTS, type LegalDocType } from '@/components/LegalModal';
import { CheckCircle2, ArrowLeft, ShieldCheck } from 'lucide-react';

function LegalShell({ title, subtitle, lastUpdated, children }: {
  title: string;
  subtitle?: string;
  lastUpdated?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen skynex-mesh-bg py-10 px-4 sm:px-8 font-jakarta-sans">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Link to="/login">
            <Button variant="outline" size="sm" className="rounded-xl gap-2 font-bold">
              <ArrowLeft className="w-4 h-4" /> Back to Sign In
            </Button>
          </Link>
          <span className="text-xs font-black uppercase tracking-widest text-primary">PreScripto by Zevox</span>
        </div>

        <Card className="rounded-3xl">
          <CardHeader className="border-b border-border/60 pb-4 space-y-1">
            <CardTitle className="text-2xl font-black flex items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-primary" />
              {title}
            </CardTitle>
            {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
            {lastUpdated && (
              <p className="text-[11px] font-bold text-muted-foreground/80">
                Last updated: {lastUpdated}
              </p>
            )}
          </CardHeader>
          <CardContent className="p-6 space-y-5 text-sm text-muted-foreground leading-relaxed">
            {children}
          </CardContent>
        </Card>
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
              <Button className="w-full rounded-xl font-bold">
                Choose {plan.name}
              </Button>
            </Link>
          </div>
        ))}
      </div>
      <div className="pt-4 flex flex-wrap gap-4 text-xs font-bold">
        <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>
        <Link to="/terms" className="text-primary hover:underline">Terms &amp; Conditions</Link>
        <Link to="/refunds" className="text-primary hover:underline">Cancellation &amp; Refund Policy</Link>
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
