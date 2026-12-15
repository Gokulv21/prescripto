import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Sparkles, Lock } from 'lucide-react';
import SubscriptionCheckoutModal from '@/components/SubscriptionCheckoutModal';
import { useQueryClient } from '@tanstack/react-query';

interface ProUpgradeGateProps {
  clinic: any;
  featureName: string;
  description: string;
}

export default function ProUpgradeGate({ clinic, featureName, description }: ProUpgradeGateProps) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  return (
    <div className="max-w-2xl mx-auto py-10 px-4">
      <Card className="rounded-3xl p-8 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto">
          <Lock className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-black text-foreground">{featureName} — Pro Feature</h2>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-md mx-auto">{description}</p>
        </div>
        <Button onClick={() => setOpen(true)} className="rounded-xl font-bold gap-2">
          <Sparkles className="w-4 h-4" />
          Upgrade to Pro Hospital Plan
        </Button>
      </Card>

      <SubscriptionCheckoutModal
        open={open}
        onOpenChange={setOpen}
        clinicId={clinic?.id}
        clinicName={clinic?.name}
        currentPlan={clinic?.subscription_plan}
        onActivated={() => queryClient.invalidateQueries({ queryKey: ['clinic'] })}
      />
    </div>
  );
}
