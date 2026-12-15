import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ShieldCheck, FileText, RotateCcw, Scale, Headphones, Building2, Mail, Globe, Clock, Copy, Check, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

export type LegalDocType = 'privacy' | 'terms' | 'refunds' | 'support';

export interface LegalSection {
  heading: string;
  body: string[];
}

export interface LegalDocument {
  id: LegalDocType;
  title: string;
  subtitle: string;
  lastUpdated: string;
  sections: LegalSection[];
}

export const LEGAL_DOCUMENTS: Record<Exclude<LegalDocType, 'support'>, LegalDocument> = {
  privacy: {
    id: 'privacy',
    title: 'Privacy Policy',
    subtitle: 'Comprehensive data protection, clinical tenant isolation, and privacy commitments of PreScripto by Zevox.',
    lastUpdated: 'December 15, 2026',
    sections: [
      {
        heading: '1. Scope & Definitions',
        body: [
          'This Privacy Policy governs how Zevox ("we", "our", "us") collects, processes, isolates, and safeguards information across the PreScripto clinical management platform, including web applications, TV queue displays, digital prescription pads, and billing modules.',
          '"Clinic Data" refers to all patient demographics, vitals, prescriptions, invoices, and staff records managed under a subscribing clinic or hospital workspace.',
        ],
      },
      {
        heading: '2. Data Ownership & Clinical Isolation (RLS)',
        body: [
          'Each clinic or hospital subscribing to PreScripto retains 100% ownership and legal custody of its Clinic Data. Zevox acts solely as a technology service provider processing records on the clinic’s instructions.',
          'All tenant records are isolated at the PostgreSQL database layer using strict Row-Level Security (RLS) policies scoped to each clinic’s unique identifier. Doctors or staff from one clinic can never query, view, modify, or export records belonging to another clinic.',
        ],
      },
      {
        heading: '3. Information We Collect',
        body: [
          'Clinic & Owner Registration Data: Clinic/hospital name, official clinic or owner email address, contact phone number, clinic address, medical registration ID, and authorized team member profiles (Owners, Doctors, Staff).',
          'Clinical & Operational Records: Patient registration numbers, QR check-in identifiers, vital signs, handwritten or typed prescriptions, print queue logs, and OPD billing invoices created by authorized clinic personnel.',
          'Authentication & Security Logs: Encrypted session identifiers, role assignments, password-reset audit logs, and API access diagnostics used to protect workspaces against unauthorized access.',
        ],
      },
      {
        heading: '4. How We Use Information',
        body: [
          'To provision, authenticate, and operate your clinic’s OPD queue, digital prescription, printing, TV waiting display, and billing workflows.',
          'To verify subscription entitlements, enforce plan seat quotas, prevent duplicate/fraudulent payment replay, and provide responsive customer support.',
          'We never sell, rent, broker, or monetize patient records or clinic contact lists to third-party advertisers or data brokers.',
        ],
      },
      {
        heading: '5. Payment & Financial Security (Razorpay)',
        body: [
          'All subscription payments are processed exclusively through Razorpay (PCI-DSS Level 1 certified payment gateway). PreScripto by Zevox never collects, transmits through its own forms, or stores raw credit/debit card numbers, CVV codes, netbanking credentials, or UPI PINs.',
          'We store only Razorpay payment/order reference IDs, plan tier, billing cycle, payment verification status, and invoice timestamps for audit and compliance.',
        ],
      },
      {
        heading: '6. AI Assistant (ぴこ AI) & Sandboxed Processing',
        body: [
          'When Pro Hospital users invoke ぴこ AI, queries are processed through a role-authorized, sandboxed backend boundary with strict context minimization.',
          'Your clinic’s patient records and prescriptions are never used to train public or third-party foundation AI models.',
        ],
      },
      {
        heading: '7. Email Communications & Monthly Digests',
        body: [
          'Your official clinic or owner email address is used for essential transactional communications: onboarding confirmation, payment receipts, subscription expiry/renewal alerts, and critical security notices.',
          'If you opt in to Monthly Clinic Updates during onboarding, Zevox sends a monthly digest (via Resend) summarizing new PreScripto releases, clinical workflow enhancements, and subscription status. You may opt out at any time by writing to contact.zevox@gmail.com.',
        ],
      },
      {
        heading: '8. Security Controls & Encryption',
        body: [
          'All data in transit is encrypted using 256-bit TLS/HTTPS. Database storage is encrypted at rest, administrative RPCs enforce server-side role verification, and subscription/billing mutations are protected by database triggers and HMAC signature verification.',
          'Shared-workstation clinics are advised to sign out between shifts and enable browser session hygiene policies.',
        ],
      },
      {
        heading: '9. Data Retention, Export & Deletion',
        body: [
          'If a subscription expires, your clinical and billing data remains safely preserved in read-locked storage so your clinic can renew at any time without losing patient history.',
          'Clinic Owners may request a structured data export or permanent workspace deletion by emailing contact.zevox@gmail.com from their registered official clinic/owner email address.',
        ],
      },
      {
        heading: '10. Contact & Privacy Officer',
        body: [
          'For privacy inquiries, data correction/deletion requests, or security disclosures, contact Zevox Support at contact.zevox@gmail.com or visit https://zevox-website.vercel.app/.',
        ],
      },
    ],
  },
  terms: {
    id: 'terms',
    title: 'Terms & Conditions',
    subtitle: 'Master SaaS Subscription Agreement governing access to and use of PreScripto by Zevox.',
    lastUpdated: 'December 15, 2026',
    sections: [
      {
        heading: '1. Acceptance & Authorized Healthcare Use',
        body: [
          'By registering a clinic workspace or purchasing a Basic Clinic, Growth Clinic, or Pro Hospital subscription, you confirm that you are an authorized representative of a medical clinic, hospital, or healthcare practice and agree to be bound by these Terms.',
          'PreScripto may only be used for lawful clinical practice management, outpatient registration, digital prescription generation, and clinic-level OPD billing.',
        ],
      },
      {
        heading: '2. Account Security & Role-Based Access',
        body: [
          'Clinic Owners are responsible for provisioning, managing, and revoking accounts for their Doctors and Clinic Staff, and for ensuring each user maintains confidential login credentials.',
          'Sharing a single login across multiple clinics or attempting to circumvent role permissions (RBAC) is a material breach of these Terms.',
        ],
      },
      {
        heading: '3. Clinical Responsibility & Medical Disclaimer',
        body: [
          'PreScripto by Zevox is a software workflow tool and does not practice medicine, provide clinical diagnoses, or replace professional medical judgment.',
          'Licensed doctors and clinical staff remain solely responsible for verifying patient identity, allergies, drug interactions, dosages, and printed/digital prescriptions—including any reference information surfaced by ぴこ AI.',
        ],
      },
      {
        heading: '4. Subscription Tiers & Seat Quotas',
        body: [
          'Features and team quotas are strictly enforced per plan: Basic Clinic (1 Owner, 2 Doctors, 2 Staff), Growth Clinic (1 Owner, 5 Doctors, 5 Staff + OPD Billing & Approvals), and Pro Hospital (2 Owners, 10 Doctors, 10 Staff + ぴこ AI & Predictive Analytics + Audit Trail).',
          'Attempting to bypass server-side quotas, tamper with subscription metadata, or replay payment tokens is strictly prohibited and may result in immediate workspace suspension.',
        ],
      },
      {
        heading: '5. Billing Cycles, Renewals & Expiry',
        body: [
          'Monthly plans grant 30 days of active access; Yearly plans grant 365 days of active access from verified payment activation.',
          'Upon expiration, interactive workspace access pauses automatically until renewed. All historical patient and billing records remain safely stored.',
        ],
      },
      {
        heading: '6. Prohibited Conduct',
        body: [
          'You agree not to reverse-engineer, scrape, overload, or probe the platform’s APIs, Edge Functions, or database policies, nor upload malicious scripts, unlawful content, or fraudulent billing entries.',
        ],
      },
      {
        heading: '7. Service Availability & Updates',
        body: [
          'Zevox maintains continuous improvements and security patches. While we target high availability, scheduled maintenance or third-party cloud/payment-gateway outages may temporarily affect connectivity.',
        ],
      },
      {
        heading: '8. Intellectual Property',
        body: [
          'All source code, UI/UX designs, Liquid Glass layouts, trademarks ("PreScripto", "Zevox", "ぴこ AI"), and documentation are the exclusive intellectual property of Zevox.',
        ],
      },
      {
        heading: '9. Limitation of Liability',
        body: [
          'To the fullest extent permitted by law, Zevox shall not be liable for indirect, incidental, or consequential damages, or clinical outcomes. Zevox’s maximum aggregate liability shall not exceed the total subscription fees paid by your clinic in the three (3) months preceding the claim.',
        ],
      },
      {
        heading: '10. Governing Law & Disputes',
        body: [
          'These Terms are governed by the laws of India. Any disputes shall be addressed first via good-faith resolution with Zevox Support (contact.zevox@gmail.com) before formal proceedings.',
        ],
      },
    ],
  },
  refunds: {
    id: 'refunds',
    title: 'Cancellation & Refund Policy',
    subtitle: 'Clear, fair policies for subscription cancellations, duplicate charges, upgrades, and refunds.',
    lastUpdated: 'December 15, 2026',
    sections: [
      {
        heading: '1. Voluntary Renewal & Zero Cancellation Penalty',
        body: [
          'PreScripto operates on transparent prepaid periods (30-day Monthly or 365-day Yearly). Because we do not force silent auto-debits, you may stop using or choose not to renew at the end of your current period with zero cancellation fees.',
        ],
      },
      {
        heading: '2. 7-Day First-Time Refund Eligibility',
        body: [
          'First-time clinic subscriptions are eligible for a 100% refund within 7 calendar days of initial payment if a verified platform defect prevents core clinical usage and Zevox engineering cannot resolve it within 48 business hours.',
        ],
      },
      {
        heading: '3. Duplicate Charges & Failed Provisioning',
        body: [
          'If your bank/UPI account is debited multiple times due to a gateway timeout, or if a verified payment fails to provision your clinic workspace, you are entitled to a full refund of the duplicate/unprovisioned charge upon sharing the Razorpay Payment ID (pay_...).',
        ],
      },
      {
        heading: '4. Non-Refundable Circumstances',
        body: [
          'Refunds are not issued after 7 calendar days of active workspace usage, for unused remaining days on an active monthly/yearly cycle, or for accounts terminated due to violation of our Terms & Conditions.',
        ],
      },
      {
        heading: '5. Mid-Cycle Plan Upgrades',
        body: [
          'Upgrading from Basic Clinic to Growth Clinic or Pro Hospital activates immediately upon payment verification, extending your clinic’s validity from your current active period.',
        ],
      },
      {
        heading: '6. Chargeback & Dispute Protocol',
        body: [
          'Please contact Zevox Support before initiating a bank chargeback so we can resolve billing discrepancies within 24–48 hours. Unwarranted chargebacks may pause the associated clinic workspace pending investigation.',
        ],
      },
      {
        heading: '7. How to Request a Refund & Timeline',
        body: [
          'Email contact.zevox@gmail.com with your Clinic Name, Official Registered Email, Payment Date, and Razorpay Payment ID. Approved refunds are processed back to the original payment source within 5–7 business days.',
        ],
      },
    ],
  },
};

interface LegalModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeDoc: LegalDocType;
  onChangeDoc: (doc: LegalDocType) => void;
}

export default function LegalModal({
  open,
  onOpenChange,
  activeDoc,
  onChangeDoc,
}: LegalModalProps) {
  const [copied, setCopied] = useState(false);

  const isSupport = activeDoc === 'support';
  const doc = isSupport ? null : LEGAL_DOCUMENTS[activeDoc];

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText('contact.zevox@gmail.com');
      setCopied(true);
      toast.success('Copied contact.zevox@gmail.com');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.info('Support Email: contact.zevox@gmail.com');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[86vh] flex flex-col rounded-3xl p-0 overflow-hidden gap-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border/60 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                {isSupport ? <Headphones className="w-4 h-4" /> : <Scale className="w-4 h-4" />}
              </div>
              <div>
                <DialogTitle className="text-lg font-black tracking-tight">
                  {isSupport ? 'Support & Company Information' : doc?.title}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {isSupport
                    ? 'PreScripto Healthcare Cloud · Engineered by Zevox'
                    : `PreScripto by Zevox · Updated ${doc?.lastUpdated}`}
                </DialogDescription>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-3">
            {(
              [
                { id: 'privacy', label: 'Privacy Policy', icon: ShieldCheck },
                { id: 'terms', label: 'Terms & Conditions', icon: FileText },
                { id: 'refunds', label: 'Cancellation & Refunds', icon: RotateCcw },
                { id: 'support', label: 'Support & Company', icon: Headphones },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeDoc === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeDoc(tab.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all',
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                      : 'bg-white/80 dark:bg-slate-800/70 text-muted-foreground hover:text-foreground border border-border/60'
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-xs sm:text-sm leading-relaxed">
          {isSupport ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-2">
                <div className="flex items-center gap-2 text-primary font-black text-sm">
                  <Building2 className="w-4 h-4" />
                  <span>About the Product &amp; Company</span>
                </div>
                <p className="text-muted-foreground text-xs sm:text-sm">
                  <strong className="text-foreground">PreScripto</strong> is a clinical practice management, digital prescription, and outpatient billing platform engineered, operated, and supported by{' '}
                  <strong className="text-foreground">Zevox</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-2xl border border-border bg-muted/30 p-4 space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-primary" /> Official Support Email
                  </p>
                  <p className="font-mono font-bold text-foreground text-xs sm:text-sm break-all">
                    contact.zevox@gmail.com
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleCopyEmail}
                      className="h-8 rounded-lg text-[11px] font-bold gap-1.5"
                    >
                      {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      {copied ? 'Copied' : 'Copy Email'}
                    </Button>
                    <a
                      href="mailto:contact.zevox@gmail.com?subject=PreScripto%20Support%20Request"
                      className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-primary text-primary-foreground text-[11px] font-bold hover:opacity-90"
                    >
                      <ExternalLink className="w-3 h-3" /> Open Mail App
                    </a>
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-muted/30 p-4 space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-primary" /> Official Company Portal
                  </p>
                  <a
                    href="https://zevox-website.vercel.app/"
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-primary hover:underline text-xs sm:text-sm inline-flex items-center gap-1 break-all"
                  >
                    https://zevox-website.vercel.app/
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 pt-1">
                    <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Mon–Sat · 9:00 AM – 7:00 PM IST (24–48h SLA)</span>
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-border/70 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-1.5 text-xs text-muted-foreground">
                <p className="font-black text-foreground">When contacting Zevox Support, please include:</p>
                <ul className="list-disc pl-4 space-y-1">
                  <li>Your Clinic / Hospital Name &amp; Registered Owner Email</li>
                  <li>Razorpay Payment ID (<code className="font-mono">pay_...</code>) for billing or refund queries</li>
                  <li>Brief description or screenshot of any technical issue</li>
                </ul>
              </div>
            </div>
          ) : (
            doc && (
              <>
                <p className="text-muted-foreground font-medium bg-muted/40 border border-border/50 rounded-2xl p-3.5">
                  {doc.subtitle}
                </p>

                {doc.sections.map((sec) => (
                  <div key={sec.heading} className="space-y-2">
                    <h4 className="font-black text-foreground text-sm">{sec.heading}</h4>
                    {sec.body.map((para, idx) => (
                      <p key={idx} className="text-muted-foreground">
                        {para}
                      </p>
                    ))}
                  </div>
                ))}
              </>
            )
          )}
        </div>

        <div className="px-6 py-4 border-t border-border/60 bg-slate-50/80 dark:bg-slate-900/80 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-muted-foreground font-medium">
            Zevox Support: <strong className="text-foreground">contact.zevox@gmail.com</strong>
          </span>
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-xl font-bold text-xs px-5"
          >
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
