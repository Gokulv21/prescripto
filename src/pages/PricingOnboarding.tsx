import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  CheckCircle2,
  ArrowLeft,
  CreditCard,
  Loader2,
  Building2,
  ShieldCheck,
  Sparkles,
  Users,
  Stethoscope,
  Crown,
  XCircle,
  Eye,
  EyeOff,
  Mail,
  Lock,
  Info,
  Check,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { SUBSCRIPTION_PLANS, getPlanLimits, LIVE_PAYMENTS_ENABLED, type BillingCycle, type PaidPlanId } from '@/lib/subscriptionService';
import LegalModal, { type LegalDocType } from '@/components/LegalModal';
import ClinicVectorBackdrop from '@/components/ClinicVectorBackdrop';
import { ZevoxLogo } from '@/components/ZevoxLogo';
import logo from '@/assets/logo.webp';
import { getPasswordPolicyError } from '@/lib/passwordPolicy';
import PasswordRequirements from '@/components/PasswordRequirements';
import PaperButton from '@/components/paper/PaperButton';
import PaperStamp from '@/components/paper/PaperStamp';
import PeelCard from '@/components/paper/PeelCard';

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if ((window as any).Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function PricingOnboarding() {
  const navigate = useNavigate();
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [loadingPlan, setLoadingPlan] = useState<PaidPlanId | null>(null);

  const [celebratingPayment, setCelebratingPayment] = useState(false);
  const [paymentReceipt, setPaymentReceipt] = useState<{
    plan: PaidPlanId;
    billingCycle: BillingCycle;
    amountInr: number;
    orderId: string;
    paymentId: string;
    signature: string;
  } | null>(null);

  // Owner & Clinic Onboarding Form
  const [clinicName, setClinicName] = useState('');
  const [clinicAddress, setClinicAddress] = useState('');
  const [clinicPhone, setClinicPhone] = useState('');
  const [clinicWebsite, setClinicWebsite] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerRegId, setOwnerRegId] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType>('privacy');
  const [username, setUsername] = useState('');

  const openLegal = (doc: LegalDocType) => {
    setLegalDoc(doc);
    setLegalOpen(true);
  };
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const [usernameMsg, setUsernameMsg] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submittingOnboard, setSubmittingOnboard] = useState(false);

  // Auto-advance celebration screen into onboarding form
  useEffect(() => {
    if (!celebratingPayment) return;
    const t = setTimeout(() => setCelebratingPayment(false), 2200);
    return () => clearTimeout(t);
  }, [celebratingPayment]);

  // Debounced live username availability check
  useEffect(() => {
    const clean = username.trim().toLowerCase().replace(/\s+/g, '');
    if (!clean) {
      setUsernameStatus('idle');
      setUsernameMsg('');
      return;
    }
    if (clean.length < 3) {
      setUsernameStatus('taken');
      setUsernameMsg('Minimum 3 characters');
      return;
    }
    if (!/^[a-z0-9._@-]+$/.test(clean)) {
      setUsernameStatus('taken');
      setUsernameMsg('Use only letters, numbers, dots, _ or -');
      return;
    }

    setUsernameStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase.functions.invoke('complete-subscription-onboarding', {
          body: { checkUsernameOnly: true, username: clean },
        });
        if (data?.available) {
          setUsernameStatus('available');
          setUsernameMsg('Username available!');
        } else {
          setUsernameStatus('taken');
          setUsernameMsg(data?.reason || 'Username already taken');
        }
      } catch {
        setUsernameStatus('idle');
        setUsernameMsg('');
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [username]);

  const handlePaymentSuccess = (receipt: {
    plan: PaidPlanId;
    billingCycle: BillingCycle;
    amountInr: number;
    orderId: string;
    paymentId: string;
    signature: string;
  }) => {
    setPaymentReceipt(receipt);
    setCelebratingPayment(true);
  };

  const handleStartSubscribe = async (planId: PaidPlanId) => {
    if (!LIVE_PAYMENTS_ENABLED) {
      toast.info('Online payments are activating soon. Contact contact.zevox@gmail.com for manual clinic onboarding.');
      return;
    }
    setLoadingPlan(planId);
    try {
      const { data, error } = await supabase.functions.invoke('create-public-checkout-order', {
        body: { plan: planId, billingCycle: cycle },
      });

      if (error || !data) {
        let detail = data?.error || error?.message || 'Could not create a secure payment order. Please try again.';
        try {
          const errorBody = await (error as any)?.context?.json?.();
          if (errorBody?.error) detail = errorBody.error;
        } catch { /* ignore */ }
        throw new Error(detail);
      }
      const orderRes = data;
      const planDef = SUBSCRIPTION_PLANS.find((p) => p.id === planId)!;
      const amountInr = orderRes.amountInr;
      const razorpayKey = orderRes.keyId;

      if (orderRes.mode === 'razorpay') {
        if (!razorpayKey || !orderRes.orderId || !Number.isFinite(orderRes.amount)) {
          throw new Error('The payment order response is incomplete. Please contact support.');
        }
        const loaded = await loadRazorpayScript();
        if (!loaded) {
          toast.error('Could not load Razorpay checkout script.');
          return;
        }

        const rzp = new (window as any).Razorpay({
          key: razorpayKey,
          amount: orderRes.amount,
          currency: 'INR',
          name: 'PreScripto by Zevox',
          description: `${planDef.name} (${cycle})`,
          order_id: orderRes.orderId,
          handler: (response: any) => {
            handlePaymentSuccess({
              plan: planId,
              billingCycle: cycle,
              amountInr,
              orderId: response.razorpay_order_id || '',
              paymentId: response.razorpay_payment_id || '',
              signature: response.razorpay_signature || '',
            });
          },
          modal: {
            ondismiss: () => toast.info('Payment cancelled. You can retry anytime.'),
          },
          theme: { color: '#0284c7' },
        });
        rzp.on('payment.failed', (resp: any) => {
          toast.error(resp?.error?.description || 'Payment failed. Please try another method.');
        });
        rzp.open();
        return;
      }

      throw new Error(
        orderRes.mode === 'test_simulator'
          ? 'Real Razorpay test checkout is not configured. Add the Razorpay test Key ID and Key Secret to Supabase Edge Function secrets, then retry.'
          : 'Payment gateway returned an unsupported checkout mode.'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Unable to initiate payment');
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentReceipt) return;
    if (!acceptedTerms) {
      toast.error('Please accept the Terms & Conditions and Privacy Policy to continue.');
      return;
    }
    if (usernameStatus === 'taken') {
      toast.error('Please choose an available username.');
      return;
    }
    const passwordError = getPasswordPolicyError(password);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }
    if (password !== confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }

    setSubmittingOnboard(true);
    try {
      const { data, error } = await supabase.functions.invoke('complete-subscription-onboarding', {
        body: {
          plan: paymentReceipt.plan,
          billingCycle: paymentReceipt.billingCycle,
          paymentId: paymentReceipt.paymentId,
          orderId: paymentReceipt.orderId,
          signature: paymentReceipt.signature,
          clinicName,
          clinicAddress,
          clinicPhone,
          clinicWebsite,
          ownerName,
          ownerRegId,
          username: username.trim().toLowerCase(),
          password,
        },
      });

      if (error || data?.error) {
        let detail = data?.error || error?.message || 'Onboarding failed';
        try {
          const errJson = await (error as any)?.context?.json?.();
          if (errJson?.error) detail = errJson.error;
        } catch { /* ignore */ }
        throw new Error(detail);
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: data.authEmail,
        password,
      });

      if (signInErr) {
        toast.success('Clinic created! Sign in with your username.');
        navigate('/login');
        return;
      }

      toast.success(`Welcome to PreScripto! ${clinicName} is live.`);
      navigate(`/${data.slug}/dashboard`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not complete clinic onboarding');
    } finally {
      setSubmittingOnboard(false);
    }
  };

  const activeLimits = paymentReceipt ? getPlanLimits(paymentReceipt.plan) : null;
  const passwordsMatch = !getPasswordPolicyError(password) && password === confirmPassword;

  return (
    <div className="relative min-h-[100dvh] overflow-x-hidden py-6 sm:py-8 px-4 sm:px-8 font-jakarta-sans bg-gradient-to-br from-sky-50 via-indigo-50/75 to-emerald-50/75 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950/90">
      <ClinicVectorBackdrop />
      <div className="relative z-10 max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Link to="/login">
            <Button
              variant="ghost"
              size="sm"
              className="h-9 rounded-full px-4 gap-1.5 font-semibold text-xs bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15 shadow-2xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Sign In
            </Button>
          </Link>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/80 dark:bg-white/10 border border-slate-900/10 dark:border-white/15 shadow-2xs">
            <img src={logo} alt="PreScripto" className="w-4 h-4 object-contain" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">Prescripto</span>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {paymentReceipt && celebratingPayment ? (
            /* ── PAYMENT SUCCESS CELEBRATION ANIMATION ── */
            <motion.div
              key="celebrate"
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.03 }}
              transition={{ duration: 0.35 }}
              className="py-12"
            >
              <Card className="relative overflow-hidden max-w-md mx-auto rounded-[28px] p-8 text-center space-y-5 border border-white/80 dark:border-white/10 bg-white/80 dark:bg-slate-900/80 shadow-2xl">
                <PaperStamp
                  show={celebratingPayment}
                  label="PAID"
                  subLabel={`₹${paymentReceipt.amountInr}`}
                  className="right-5 top-5"
                />
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: [0, 1.15, 1] }}
                  transition={{ duration: 0.55 }}
                  className="w-16 h-16 rounded-2xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center mx-auto relative"
                >
                  <CheckCircle2 className="w-8 h-8 relative z-10" />
                </motion.div>
                <div className="space-y-1.5">
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-none text-[10px] font-bold uppercase">
                    Payment Verified · ₹{paymentReceipt.amountInr}
                  </Badge>
                  <h2 className="text-xl font-bold text-foreground">Payment Successful!</h2>
                  <p className="text-xs text-muted-foreground">
                    Preparing your <strong>{paymentReceipt.plan.toUpperCase()}</strong> clinic workspace...
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setCelebratingPayment(false)}
                  className="h-10 px-5 rounded-full font-semibold text-xs gap-2 bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15 shadow-2xs"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Continue to Clinic Setup
                </Button>
              </Card>
            </motion.div>
          ) : paymentReceipt ? (
            /* ── STEP 2: GLASSMORPHIC 2-COLUMN CLINIC & OWNER SETUP ── */
            <motion.div
              key="onboard"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
            >
              {/* Left Live Clinic Preview Card */}
              <Card className="lg:col-span-5 rounded-[28px] p-6 space-y-5 border border-white/80 dark:border-white/10 bg-white/80 dark:bg-slate-900/80 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.14)]">
                <div className="flex items-center justify-between">
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-none text-[10px] font-bold uppercase">
                    Paid · Verified
                  </Badge>
                  <span className="text-[11px] font-mono text-muted-foreground truncate max-w-[140px]">
                    {paymentReceipt.paymentId}
                  </span>
                </div>

                <div className="rounded-2xl bg-gradient-to-br from-sky-500/15 via-indigo-500/10 to-emerald-500/15 border border-white/60 dark:border-white/10 p-5 space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-primary">
                    Live Workspace Preview
                  </p>
                  <h3 className="text-xl font-black text-foreground truncate">
                    {clinicName.trim() || 'Your Clinic Name'}
                  </h3>
                  <p className="text-xs text-muted-foreground truncate">
                    {ownerName.trim() ? `Chief Owner: ${ownerName}` : 'Chief Owner Account'}
                  </p>
                  <div className="pt-2 flex flex-wrap gap-1.5">
                    <Badge variant="secondary" className="text-[10px] font-black uppercase">
                      {paymentReceipt.plan} Plan
                    </Badge>
                    <Badge variant="secondary" className="text-[10px] font-bold">
                      {paymentReceipt.billingCycle}
                    </Badge>
                  </div>
                </div>

                {activeLimits && (
                  <div className="space-y-2.5 text-xs">
                    <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                      Included Team Quotas
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-xl bg-muted/40 border border-border/60 p-2.5 text-center">
                        <Crown className="w-4 h-4 text-amber-500 mx-auto mb-1" />
                        <p className="font-black text-sm">{activeLimits.maxOwners}</p>
                        <p className="text-[10px] text-muted-foreground">Owner{activeLimits.maxOwners > 1 ? 's' : ''}</p>
                      </div>
                      <div className="rounded-xl bg-muted/40 border border-border/60 p-2.5 text-center">
                        <Stethoscope className="w-4 h-4 text-blue-500 mx-auto mb-1" />
                        <p className="font-black text-sm">{activeLimits.maxDoctors}</p>
                        <p className="text-[10px] text-muted-foreground">Doctors</p>
                      </div>
                      <div className="rounded-xl bg-muted/40 border border-border/60 p-2.5 text-center">
                        <Users className="w-4 h-4 text-emerald-500 mx-auto mb-1" />
                        <p className="font-black text-sm">{activeLimits.maxStaff}</p>
                        <p className="text-[10px] text-muted-foreground">Staff</p>
                      </div>
                    </div>
                  </div>
                )}
              </Card>

              {/* Right Onboarding Form */}
              <Card className="lg:col-span-7 rounded-[28px] overflow-hidden border border-white/80 dark:border-white/10 bg-white/80 dark:bg-slate-900/80 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.14)]">
                <CardHeader className="border-b border-slate-900/[0.06] dark:border-white/10 pb-4">
                  <CardTitle className="text-lg font-bold flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-700 dark:text-slate-200" />
                    Clinic &amp; Owner Setup
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Create your unique clinic workspace and owner login username.
                  </CardDescription>
                </CardHeader>

                <CardContent className="p-6">
                  <form onSubmit={handleCompleteOnboarding} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className="text-xs font-bold">Clinic / Hospital Name *</Label>
                        <Input
                          required
                          value={clinicName}
                          onChange={(e) => setClinicName(e.target.value)}
                          placeholder="e.g. City Care Clinic"
                          className="rounded-xl"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold">Clinic Phone *</Label>
                        <Input
                          required
                          type="tel"
                          inputMode="tel"
                          pattern="[+0-9\s]{7,20}"
                          maxLength={20}
                          value={clinicPhone}
                          onKeyDown={(e) => {
                            if (
                              e.ctrlKey || e.metaKey || e.altKey ||
                              ['Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)
                            ) {
                              return;
                            }
                            if (!/^[0-9+\s]$/.test(e.key)) {
                              e.preventDefault();
                            }
                          }}
                          onBeforeInput={(e) => {
                            const data = (e as unknown as InputEvent).data;
                            if (data && /[^0-9+\s]/.test(data)) {
                              e.preventDefault();
                            }
                          }}
                          onChange={(e) => setClinicPhone(e.target.value.replace(/[^0-9+\s]/g, ''))}
                          placeholder="e.g. +91 98765 00000"
                          className="rounded-xl"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold">Clinic Address *</Label>
                        <Input
                          required
                          value={clinicAddress}
                          onChange={(e) => setClinicAddress(e.target.value)}
                          placeholder="e.g. 42 Park Avenue, Metro City"
                          className="rounded-xl"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold">Owner Full Name *</Label>
                        <Input
                          required
                          value={ownerName}
                          onChange={(e) => setOwnerName(e.target.value)}
                          placeholder="e.g. Dr. Alex Morgan"
                          className="rounded-xl"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold">Medical Reg. No (Optional)</Label>
                        <Input
                          value={ownerRegId}
                          onChange={(e) => setOwnerRegId(e.target.value)}
                          placeholder="e.g. MED-2026-8410"
                          className="rounded-xl"
                        />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className="text-xs font-bold">Clinic / Hospital Website (Optional)</Label>
                        <Input
                          type="text"
                          value={clinicWebsite}
                          onChange={(e) => setClinicWebsite(e.target.value)}
                          placeholder="https://yourclinic.com (links your clinic QR)"
                          className="rounded-xl"
                        />
                      </div>

                      {/* App Username with Live Availability */}
                      <div className="space-y-1.5 sm:col-span-2">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs font-bold">App Login Username *</Label>
                          {usernameStatus === 'checking' && (
                            <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin" /> Checking...
                            </span>
                          )}
                          {usernameStatus === 'available' && (
                            <span className="text-[11px] font-bold text-emerald-600 flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> {usernameMsg}
                            </span>
                          )}
                          {usernameStatus === 'taken' && (
                            <span className="text-[11px] font-bold text-rose-600 flex items-center gap-1">
                              <XCircle className="w-3.5 h-3.5" /> {usernameMsg}
                            </span>
                          )}
                        </div>
                        <Input
                          required
                          type="text"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="e.g. dr.alex or citycare"
                          className="rounded-xl"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold">Password *</Label>
                        <div className="relative">
                          <Input
                            required
                            type={showPass ? 'text' : 'password'}
                            minLength={8}
                            maxLength={72}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            className="rounded-xl pr-9"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass((v) => !v)}
                            aria-label={showPass ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                            tabIndex={-1}
                          >
                            {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        <PasswordRequirements value={password} className="mt-2" />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs font-bold">Confirm Password *</Label>
                          {confirmPassword.length > 0 && (
                            <span className={cn('text-[10px] font-bold', passwordsMatch ? 'text-emerald-600' : 'text-rose-600')}>
                              {passwordsMatch ? '✓ Matched' : '✗ Mismatch'}
                            </span>
                          )}
                        </div>
                        <Input
                          required
                          type={showPass ? 'text' : 'password'}
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="rounded-xl"
                        />
                      </div>
                      <div className="sm:col-span-2 space-y-3 pt-2 border-t border-border/60">
                        <label className="flex items-start gap-2.5 cursor-pointer text-xs text-muted-foreground leading-relaxed">
                          <input
                            type="checkbox"
                            required
                            checked={acceptedTerms}
                            onChange={(e) => setAcceptedTerms(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                          />
                          <span>
                            I agree to the{' '}
                            <button
                              type="button"
                              onClick={() => openLegal('terms')}
                              className="font-bold text-primary hover:underline"
                            >
                              Terms &amp; Conditions
                            </button>
                            ,{' '}
                            <button
                              type="button"
                              onClick={() => openLegal('privacy')}
                              className="font-bold text-primary hover:underline"
                            >
                              Privacy Policy
                            </button>{' '}
                            (including device permissions &amp; user consent), and{' '}
                            <button
                              type="button"
                              onClick={() => openLegal('refunds')}
                              className="font-bold text-primary hover:underline"
                            >
                              Cancellation &amp; Refund Policy
                            </button>
                            . *
                          </span>
                        </label>
                      </div>
                    </div>

                    <PaperButton
                      type="submit"
                      loading={submittingOnboard}
                      disabled={usernameStatus === 'taken' || !passwordsMatch || !acceptedTerms}
                      icon={<Sparkles className="w-4 h-4" />}
                      className="w-full h-11 font-semibold text-sm gap-2 mt-2 bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15 shadow-[0_4px_14px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.9)]"
                    >
                      Create Clinic &amp; Launch
                    </PaperButton>
                  </form>
                </CardContent>
              </Card>
            </motion.div>
          ) : (
            /* ── STEP 1: EXECUTIVE 3-TIER PRICING SHOWCASE ── */
            <motion.div key="plans" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <div className="rounded-[28px] border border-white/80 dark:border-white/10 bg-white/80 dark:bg-slate-900/80 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.16)] p-5 sm:p-8 space-y-6">
                {/* Hero Header + Billing Switcher */}
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-900/[0.06] dark:border-white/10 pb-5">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-white shadow-xs border border-slate-200/70 flex items-center justify-center shrink-0">
                        <img src={logo} alt="PreScripto" className="w-6 h-6 object-contain" />
                      </div>
                      <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                        Choose Your Clinic Plan
                      </h1>
                    </div>
                    <p className="text-xs text-muted-foreground font-medium">
                      Launch your isolated clinic workspace in under 60 seconds.
                    </p>
                  </div>

                  <PeelCard cornerLabel="2 Months Free" className="inline-flex items-center gap-1 bg-slate-900/[0.06] dark:bg-white/[0.08] p-1 rounded-full border border-slate-900/[0.04] dark:border-white/10 shrink-0 self-start lg:self-end">
                    {(['monthly', 'yearly'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCycle(c)}
                        className={cn(
                          'px-4 py-1.5 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5',
                          cycle === c
                            ? 'bg-white text-slate-900 dark:bg-slate-800 dark:text-white shadow-sm'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span>{c === 'monthly' ? 'Monthly' : 'Yearly'}</span>
                        {c === 'yearly' && (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold">
                            -17%
                          </span>
                        )}
                      </button>
                    ))}
                  </PeelCard>
                </div>

                {/* Pre-Launch KYC Notice when LIVE_PAYMENTS_ENABLED is false */}
                {!LIVE_PAYMENTS_ENABLED && (
                  <div className="rounded-2xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-100 font-semibold">
                      <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        <strong>Live Payments Activating Soon:</strong> Self-serve checkout is paused during Razorpay KYC verification. To onboard your clinic now, contact{' '}
                        <button type="button" onClick={() => openLegal('support')} className="underline font-black">
                          Zevox Support
                        </button>.
                      </span>
                    </div>
                  </div>
                )}

                {/* 3 Distinct Tier Cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
                  {SUBSCRIPTION_PLANS.map((plan) => {
                    const price = cycle === 'yearly' ? plan.yearlyInr : plan.monthlyInr;
                    const isPro = plan.id === 'pro';
                    const isGrowth = plan.id === 'growth';
                    return (
                      <div
                        key={plan.id}
                        className={cn(
'relative rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5 transition-all duration-300',
                          isPro
                            ? 'bg-white/90 dark:bg-slate-800/90 border border-indigo-400/40 shadow-lg'
                            : isGrowth
                              ? 'bg-white/80 dark:bg-slate-800/75 border border-sky-400/40 shadow-md'
                              : 'bg-white/70 dark:bg-slate-900/60 border border-slate-900/[0.08] dark:border-white/10 shadow-sm'
                        )}
                      >
                        <div className="space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                'text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full',
                                isPro
                                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                  : isGrowth
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : 'bg-slate-900/[0.06] dark:bg-white/10 text-slate-600 dark:text-slate-300'
                              )}
                            >
                              {isPro ? 'Advanced' : isGrowth ? 'Popular' : 'Starter'}
                            </span>
                            {isPro && <Crown className="w-4 h-4 text-amber-500" />}
                          </div>

                          <div className="space-y-1">
                            <h3 className="text-lg font-bold tracking-tight text-foreground">
                              {plan.name}
                            </h3>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {plan.tagline}
                            </p>
                          </div>

                          <div className="pt-1 pb-2 border-b border-slate-900/[0.06] dark:border-white/10">
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-3xl font-bold tabular-nums tracking-tight text-foreground">
                                ₹{price.toLocaleString('en-IN')}
                              </span>
                              <span className="text-xs font-semibold text-muted-foreground">
                                /{cycle === 'yearly' ? 'year' : 'month'}
                              </span>
                            </div>
                          </div>

                          <ul className="space-y-2 text-xs">
                            {plan.features.map((f) => (
                              <li key={f} className="flex items-start gap-2">
                                <span className="w-4 h-4 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
                                  <Check className="w-3 h-3" />
                                </span>
                                <span className="text-slate-700 dark:text-slate-300 font-medium">
                                  {f}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <PaperButton
                          type="button"
                          loading={loadingPlan === plan.id}
                          icon={!LIVE_PAYMENTS_ENABLED ? <Lock className="w-3.5 h-3.5" /> : <CreditCard className="w-3.5 h-3.5" />}
                          disabled={!LIVE_PAYMENTS_ENABLED || loadingPlan !== null}
                          onClick={() => handleStartSubscribe(plan.id)}
                          className="w-full h-10 font-semibold text-xs gap-2 bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15 shadow-[0_2px_10px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.9)]"
                        >
                          {!LIVE_PAYMENTS_ENABLED
                            ? `Coming Soon · ₹${price.toLocaleString('en-IN')}`
                            : `Get ${plan.name} · ₹${price.toLocaleString('en-IN')}`}
                        </PaperButton>
                      </div>
                    );
                  })}
                </div>

                {/* Trust Bar + Legal Popup Links */}
                <div className="pt-4 border-t border-slate-900/[0.06] dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Lock className="w-3 h-3 text-emerald-500" /> TLS Encrypted
                    </span>
                    <span className="flex items-center gap-1.5">
                      <ShieldCheck className="w-3 h-3 text-blue-500" /> Clinic-Isolated
                    </span>
                    <span className="flex items-center gap-1.5">
                      <CreditCard className="w-3 h-3 text-indigo-500" /> Razorpay
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {(
                      [
                        { id: 'privacy', label: 'Privacy Policy' },
                        { id: 'terms', label: 'Terms & Conditions' },
                        { id: 'refunds', label: 'Refund Policy' },
                        { id: 'support', label: 'Support' },
                      ] as const
                    ).map((doc) => (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => openLegal(doc.id)}
                        className="px-2.5 py-1 rounded-full bg-white/80 dark:bg-white/10 border border-slate-900/[0.08] dark:border-white/10 hover:text-foreground transition-colors"
                      >
                        {doc.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Below Registration Flow: Official Zevox Attribution */}
        <div className="pt-1 pb-4 flex items-center justify-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>A product by</span>
          <ZevoxLogo size={18} />
        </div>
      </div>

      <LegalModal
        open={legalOpen}
        onOpenChange={setLegalOpen}
        activeDoc={legalDoc}
        onChangeDoc={setLegalDoc}
      />
    </div>
  );
}
