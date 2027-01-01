import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, CreditCard, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import PaperStamp from '@/components/paper/PaperStamp';
import PaperButton from '@/components/paper/PaperButton';
import PeelCard from '@/components/paper/PeelCard';
import { cn } from '@/lib/utils';
import {
  SUBSCRIPTION_PLANS,
  startSubscriptionCheckout,
  LIVE_PAYMENTS_ENABLED,
  type BillingCycle,
  type PaidPlanId,
} from '@/lib/subscriptionService';

interface SubscriptionCheckoutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinicId?: string;
  clinicName?: string;
  currentPlan?: string;
  onActivated?: () => void;
}

export default function SubscriptionCheckoutModal({
  open,
  onOpenChange,
  clinicId,
  clinicName,
  currentPlan,
  onActivated,
}: SubscriptionCheckoutModalProps) {
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [stampedPlan, setStampedPlan] = useState<string | null>(null);

  const handleSubscribe = async (planId: PaidPlanId) => {
    if (!clinicId) return;
    setLoadingPlan(planId);
    try {
      const res = await startSubscriptionCheckout(clinicId, planId, cycle);
      if (res.mode === 'live_redirect' && res.checkoutUrl) {
        window.location.href = res.checkoutUrl;
        return;
      }
      toast.success(`Subscribed to ${planId.toUpperCase()} (${cycle}) via Test Gateway!`);
      onActivated?.();
      setStampedPlan(planId);
      window.setTimeout(() => {
        setStampedPlan(null);
        onOpenChange(false);
      }, 700);
    } catch (err: any) {
      toast.error(err?.message || 'Checkout failed');
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="relative overflow-hidden max-w-4xl rounded-3xl border border-white/70 dark:border-white/15 bg-white/90 dark:bg-slate-900/90">
        <PaperStamp
          show={Boolean(stampedPlan)}
          label="ACTIVATED"
          subLabel={stampedPlan ? `${stampedPlan.toUpperCase()} · ${cycle.toUpperCase()}` : undefined}
          className="right-5 top-5"
        />
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-black">
            <Sparkles className="w-5 h-5 text-primary" />
            Upgrade or Renew — {clinicName || 'Clinic'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Automated subscription checkout (runs in instant Test Mode until Live Razorpay/Gateway keys are configured).
          </DialogDescription>
        </DialogHeader>

        <PeelCard cornerLabel="2 Months Free" className="flex items-center justify-center gap-2 py-2 mx-auto rounded-full">
          {(['monthly', 'yearly'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCycle(c)}
              className={cn(
                'px-4 py-1.5 rounded-xl text-xs font-bold transition-all',
                cycle === c
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              {c === 'monthly' ? 'Monthly Billing' : 'Yearly (2 Months Free)'}
            </button>
          ))}
        </PeelCard>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          {SUBSCRIPTION_PLANS.map((plan) => {
            const price = cycle === 'yearly' ? plan.yearlyInr : plan.monthlyInr;
            const isCurrent = currentPlan === plan.id;
            return (
              <div
                key={plan.id}
                className={cn(
                  'rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-all',
                  plan.id === 'pro'
                    ? 'border-primary/40 bg-primary/5 shadow-md'
                    : 'border-border bg-card/70'
                )}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-black text-foreground">{plan.name}</h3>
                    {isCurrent && (
                      <Badge className="bg-emerald-500/15 text-emerald-600 border-none text-[10px] font-black uppercase">
                        Current
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{plan.tagline}</p>
                  <div className="text-3xl font-black text-foreground tabular-nums">
                    ₹{price}
                    <span className="text-xs font-semibold text-muted-foreground">
                      /{cycle === 'yearly' ? 'yr' : 'mo'}
                    </span>
                  </div>
                  <ul className="space-y-1.5 text-xs text-muted-foreground">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <PaperButton
                  type="button"
                  loading={loadingPlan === plan.id}
                  icon={<CreditCard className="w-4 h-4" />}
                  disabled={!LIVE_PAYMENTS_ENABLED || loadingPlan !== null}
                  onClick={() => {
                    if (!LIVE_PAYMENTS_ENABLED) {
                      toast.info('Live plan upgrades are activating soon. Contact contact.zevox@gmail.com for manual plan changes.');
                      return;
                    }
                    handleSubscribe(plan.id);
                  }}
                  className="w-full rounded-xl font-bold gap-2"
                >
                  {isCurrent ? 'Extend Plan' : `Choose ${plan.name}`}
                </PaperButton>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
