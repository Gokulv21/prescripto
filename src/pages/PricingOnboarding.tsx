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
  const [ownerName, setOwnerName] = useState('');
  const [ownerRegId, setOwnerRegId] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [monthlyUpdatesOptIn, setMonthlyUpdatesOptIn] = useState(true);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType>('privacy');
  const [username, setUsername] = useState('');

  const openLegal = (doc: LegalDocType) => {
    setLegalDoc(doc);
    setLegalOpen(true);
  };

  const trimmedEmail = contactEmail.trim().toLowerCase();
  const isValidEmail = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(trimmedEmail);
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
        } catch {}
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
    if (trimmedEmail && !isValidEmail) {
      toast.error('Please enter a valid official Clinic or Owner email address (or leave it blank).');
      return;
    }
    if (!acceptedTerms) {
      toast.error('Please accept the Terms & Conditions and Privacy Policy to continue.');
      return;
    }
    if (usernameStatus === 'taken') {
      toast.error('Please choose an available username.');
      return;
    }
    if (password.length < 6) {
      toast.error('Password must be at least 6 characters.');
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
          ownerName,
          ownerRegId,
          contactEmail: trimmedEmail,
          monthlyUpdatesOptIn,
          username: username.trim().toLowerCase(),
          password,
        },
      });

      if (error || data?.error) {
        let detail = data?.error || error?.message || 'Onboarding failed';
        try {
          const errJson = await (error as any)?.context?.json?.();
          if (errJson?.error) detail = errJson.error;
        } catch {}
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
  const passwordsMatch = password.length >= 6 && password === confirmPassword;

  return (
    <div className="min-h-screen skynex-mesh-bg py-8 px-4 sm:px-8 font-jakarta-sans">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Link to="/login">
            <Button variant="outline" size="sm" className="rounded-xl gap-2 font-bold">
              <ArrowLeft className="w-4 h-4" /> Back to Sign In
            </Button>
          </Link>
          <span className="text-xs font-black uppercase tracking-widest text-primary">
            PreScripto by Zevox
          </span>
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
              <Card className="max-w-lg mx-auto rounded-[2rem] p-10 text-center space-y-5 shadow-2xl">
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: [0, 1.15, 1] }}
                  transition={{ duration: 0.55 }}
                  className="w-20 h-20 rounded-3xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center mx-auto relative"
                >
                  <span className="absolute inset-0 rounded-3xl bg-emerald-500/20 animate-ping" />
                  <CheckCircle2 className="w-10 h-10 relative z-10" />
                </motion.div>
                <div className="space-y-1.5">
                  <Badge className="bg-emerald-600 text-white border-none text-[10px] font-black uppercase">
                    Payment Verified · ₹{paymentReceipt.amountInr}
                  </Badge>
                  <h2 className="text-2xl font-black text-foreground">Payment Successful!</h2>
                  <p className="text-xs text-muted-foreground">
                    Preparing your <strong>{paymentReceipt.plan.toUpperCase()}</strong> clinic workspace...
                  </p>
                </div>
                <Button
                  type="button"
                  onClick={() => setCelebratingPayment(false)}
                  className="rounded-xl font-bold gap-2"
                >
                  <Sparkles className="w-4 h-4" /> Continue to Clinic Setup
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
              <Card className="lg:col-span-5 rounded-[2rem] p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <Badge className="bg-emerald-600 text-white border-none text-[10px] font-black uppercase">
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
              <Card className="lg:col-span-7 rounded-[2rem] overflow-hidden">
                <CardHeader className="border-b border-border/60 pb-4">
                  <CardTitle className="text-xl font-black flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-primary" />
                    Complete Your Clinic &amp; Owner Setup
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
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-xs font-bold flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 text-primary" />
                            Official Clinic / Owner Email (Optional)
                          </Label>
                          {contactEmail.length > 0 && (
                            <span className={cn('text-[11px] font-bold', isValidEmail ? 'text-emerald-600' : 'text-rose-600')}>
                              {isValidEmail ? '✓ Valid email format' : '✗ Enter a valid email (e.g. owner@clinic.com)'}
                            </span>
                          )}
                        </div>
                        <Input
                          type="email"
                          value={contactEmail}
                          onChange={(e) => setContactEmail(e.target.value)}
                          placeholder="e.g. director@citycareclinic.com"
                          className="rounded-xl"
                        />
                        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 pt-0.5">
                          <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <span>Optional — use clinic or owner&apos;s email ID alone.</span>
                        </p>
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
                        <Label className="text-xs font-bold">Password (min 6 chars) *</Label>
                        <div className="relative">
                          <Input
                            required
                            type={showPass ? 'text' : 'password'}
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            className="rounded-xl pr-9"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                            tabIndex={-1}
                          >
                            {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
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
                          minLength={6}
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
                            </button>
                            , and{' '}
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

                        <label className="flex items-start gap-2.5 cursor-pointer text-xs text-muted-foreground leading-relaxed rounded-2xl bg-sky-50/60 dark:bg-sky-950/20 border border-sky-200/70 dark:border-sky-800/40 p-3">
                          <input
                            type="checkbox"
                            checked={monthlyUpdatesOptIn}
                            onChange={(e) => setMonthlyUpdatesOptIn(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                          />
                          <span>
                            <strong className="text-foreground">Monthly Clinic Updates &amp; Release Digest:</strong>{' '}
                            Send me monthly emails covering new PreScripto features, clinical workflow improvements, and subscription renewal summaries.
                          </span>
                        </label>
                      </div>
                    </div>

                    <Button
                      type="submit"
                      disabled={submittingOnboard || usernameStatus === 'taken' || !passwordsMatch || (trimmedEmail.length > 0 && !isValidEmail) || !acceptedTerms}
                      className="w-full h-12 rounded-xl font-black text-sm gap-2 mt-2"
                    >
                      {submittingOnboard ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      Create My Clinic &amp; Launch Dashboard
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </motion.div>
          ) : (
            /* ── STEP 1: EXECUTIVE 3-TIER PRICING SHOWCASE ── */
            <motion.div key="plans" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
              <div className="rounded-[2.25rem] border border-white/80 dark:border-white/10 bg-white/75 dark:bg-slate-900/75 backdrop-blur-2xl shadow-2xl p-6 sm:p-10 space-y-8">
                {/* Hero Header + Billing Switcher */}
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-border/50 pb-7">
                  <div className="space-y-2.5 max-w-2xl">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-[10px] font-black uppercase tracking-widest border border-primary/20">
                      <Zap className="w-3.5 h-3.5" /> Zevox Clinical Cloud
                    </div>
                    <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                      Simple, Transparent Pricing for Modern Clinics
                    </h1>
                    <p className="text-xs sm:text-sm text-muted-foreground font-medium">
                      Launch your isolated clinic workspace in under 60 seconds. Backed by Razorpay verified checkout and strict row-level data security.
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1.5 rounded-2xl border border-border/60 shrink-0 self-start lg:self-end">
                    {(['monthly', 'yearly'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCycle(c)}
                        className={cn(
                          'px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5',
                          cycle === c
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span>{c === 'monthly' ? 'Monthly' : 'Yearly'}</span>
                        {c === 'yearly' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-500 text-white text-[9px] font-black uppercase">
                            Save 17%
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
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
                          'relative rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-6 transition-all duration-300',
                          isPro
                            ? 'bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 text-white border border-indigo-400/40 shadow-2xl md:-translate-y-1'
                            : isGrowth
                              ? 'bg-gradient-to-b from-blue-50/80 to-white dark:from-blue-950/30 dark:to-slate-900/90 border-2 border-blue-500/40 shadow-lg'
                              : 'bg-white/80 dark:bg-slate-900/60 border border-slate-200/90 dark:border-slate-800 shadow-sm'
                        )}
                      >
                        <div className="space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                'text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full',
                                isPro
                                  ? 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
                                  : isGrowth
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              )}
                            >
                              {isPro ? 'Flagship AI Suite' : isGrowth ? 'Most Popular' : 'Starter OPD'}
                            </span>
                            {isPro && <Crown className="w-5 h-5 text-amber-400" />}
                          </div>

                          <div className="space-y-1">
                            <h3 className={cn('text-xl font-black tracking-tight', isPro ? 'text-white' : 'text-foreground')}>
                              {plan.name}
                            </h3>
                            <p className={cn('text-xs leading-relaxed', isPro ? 'text-slate-300' : 'text-muted-foreground')}>
                              {plan.tagline}
                            </p>
                          </div>

                          <div className="pt-1 pb-2 border-b border-current/10">
                            <div className="flex items-baseline gap-1.5">
                              <span className={cn('text-4xl font-black tabular-nums tracking-tight', isPro ? 'text-white' : 'text-foreground')}>
                                ₹{price.toLocaleString('en-IN')}
                              </span>
                              <span className={cn('text-xs font-bold', isPro ? 'text-slate-300' : 'text-muted-foreground')}>
                                /{cycle === 'yearly' ? 'year' : 'month'}
                              </span>
                            </div>
                          </div>

                          <ul className="space-y-2.5 text-xs">
                            {plan.features.map((f) => (
                              <li key={f} className="flex items-start gap-2.5">
                                <span
                                  className={cn(
                                    'w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5',
                                    isPro ? 'bg-emerald-400/20 text-emerald-300' : 'bg-emerald-500/15 text-emerald-600'
                                  )}
                                >
                                  <Check className="w-3 h-3" />
                                </span>
                                <span className={isPro ? 'text-slate-200 font-medium' : 'text-slate-700 dark:text-slate-300 font-medium'}>
                                  {f}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <Button
                          type="button"
                          disabled={!LIVE_PAYMENTS_ENABLED || loadingPlan !== null}
                          onClick={() => handleStartSubscribe(plan.id)}
                          className={cn(
                            'w-full h-12 rounded-2xl font-black text-xs uppercase tracking-wider gap-2 transition-all disabled:opacity-70',
                            isPro
                              ? 'bg-gradient-to-r from-amber-400 to-orange-400 hover:from-amber-300 hover:to-orange-300 text-slate-950 shadow-lg shadow-amber-500/20'
                              : isGrowth
                                ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-500/20'
                                : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 text-white'
                          )}
                        >
                          {!LIVE_PAYMENTS_ENABLED ? (
                            <>
                              <Lock className="w-4 h-4" />
                              Coming Soon · ₹{price.toLocaleString('en-IN')}
                            </>
                          ) : (
                            <>
                              {loadingPlan === plan.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <CreditCard className="w-4 h-4" />
                              )}
                              Get {plan.name} · ₹{price.toLocaleString('en-IN')}
                            </>
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>

                {/* Trust Bar + Legal Popup Links */}
                <div className="pt-5 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-bold text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-emerald-500" /> 256-bit TLS Encrypted
                    </span>
                    <span className="flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-blue-500" /> Clinic-Isolated RLS
                    </span>
                    <span className="flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5 text-indigo-500" /> Razorpay Verified
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs font-bold">
                    <button type="button" onClick={() => openLegal('privacy')} className="text-primary hover:underline">
                      Privacy Policy
                    </button>
                    <button type="button" onClick={() => openLegal('terms')} className="text-primary hover:underline">
                      Terms &amp; Conditions
                    </button>
                    <button type="button" onClick={() => openLegal('refunds')} className="text-primary hover:underline">
                      Cancellation &amp; Refund Policy
                    </button>
                    <button type="button" onClick={() => openLegal('support')} className="text-primary hover:underline">
                      Support
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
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
