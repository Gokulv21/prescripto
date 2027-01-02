import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SwipeableTabContent } from "@/components/ui/swipeable-tabs";
import pikoLogo from "@/assets/piko-logo.webp";
import { CreditCard, Activity, ShieldAlert, Wrench, Shield, Clock, User, Fingerprint, Search, MessageSquare } from "lucide-react";
import PageBanner from "@/components/PageBanner";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { format } from "date-fns";
import { useState } from "react";
import { toast } from "sonner";
import { adminOverrideSubscription, getSubscriptionSnapshot } from "@/lib/subscriptionService";
import SubscriptionCheckoutModal from "@/components/SubscriptionCheckoutModal";
import PaperStamp from "@/components/paper/PaperStamp";

export default function SaaSManagement() {
  const [activeTab, setActiveTab] = useState<'subscription' | 'usage' | 'piko' | 'audit'>('subscription');
  const [pikoSearchTerm, setPikoSearchTerm] = useState("");
  const [checkoutClinic, setCheckoutClinic] = useState<any | null>(null);
  const [stampClinicId, setStampClinicId] = useState<string | null>(null);

  const { data: clinicsList = [], refetch: refetchClinics } = useQuery({
    queryKey: ['saas_clinics_subscriptions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clinics')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    },
  });

  const { data: logs, isLoading } = useQuery({
    queryKey: ['security_logs'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('security_audit_logs')
        .select(`
          *,
          actor:profiles!security_audit_logs_actor_id_fkey(full_name),
          clinic:clinics(name)
        `)
        .order('created_at', { ascending: false })
        .limit(50);
      
      if (error) throw error;
      return data;
    }
  });

  const { data: pikoQueries, isLoading: isPikoLoading } = useQuery({
    queryKey: ['piko_queries_log'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('piko_queries')
        .select(`
          *,
          clinic:clinics(name)
        `)
        .order('created_at', { ascending: false })
        .limit(100);
      
      if (error) {
        console.warn('piko_queries notice:', error.message);
        return [];
      }
      return data || [];
    }
  });

  const filteredPiko = (pikoQueries || []).filter((q: any) => {
    if (!pikoSearchTerm.trim()) return true;
    const term = pikoSearchTerm.toLowerCase();
    return (
      q.query?.toLowerCase().includes(term) ||
      q.user_name?.toLowerCase().includes(term) ||
      q.clinic?.name?.toLowerCase().includes(term)
    );
  });

  return (
    <div className="max-w-[1200px] mx-auto animate-in fade-in duration-500 pb-12">
      <PageBanner
        title="SaaS Management"
        description="Manage your clinic's subscription tier, billing, API usage, and administrative audit trails."
      >
        <div className="w-24 h-24 flex items-center justify-center bg-white/20 rounded-2xl -ml-4 border border-white/30 text-white shadow-xl">
           <Wrench className="w-10 h-10" />
        </div>
      </PageBanner>

      <div className="px-4 md:px-8 mt-8">
         <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="w-full">
            <TabsList className="bg-slate-900/[0.06] dark:bg-white/[0.08] w-full flex border border-slate-900/[0.05] dark:border-white/[0.08] p-1 rounded-full shadow-sm mb-6 h-auto overflow-x-auto scrollbar-none">
               <TabsTrigger value="subscription" className="flex-1 py-2.5 text-xs md:text-sm font-bold gap-2 rounded-full">
                 <CreditCard className="w-4 h-4" /> Subscription
               </TabsTrigger>
               <TabsTrigger value="usage" className="flex-1 py-2.5 text-xs md:text-sm font-bold gap-2 rounded-full">
                 <Activity className="w-4 h-4" /> Usage Limits
               </TabsTrigger>
               <TabsTrigger value="piko" className="flex-1 py-2.5 text-xs md:text-sm font-bold gap-2 rounded-full">
                 <img src={pikoLogo} alt="ぴこ AI" className="w-4 h-4 object-contain" /> ぴこ AI Searches
               </TabsTrigger>
               <TabsTrigger value="audit" className="flex-1 py-2.5 text-xs md:text-sm font-bold gap-2 rounded-full">
                 <ShieldAlert className="w-4 h-4" /> Audit Logs
               </TabsTrigger>
            </TabsList>

            <SwipeableTabContent
              tabs={['subscription', 'usage', 'piko', 'audit'] as const}
              value={activeTab}
              onChange={setActiveTab}
            >
            <TabsContent value="subscription" className="space-y-4">
              <Card className="rounded-[2rem] overflow-hidden">
                <CardHeader className="border-b border-border/60">
                  <CardTitle className="text-lg font-black flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-primary" />
                    Clinic Subscriptions &amp; Automated Gateway (Test &amp; Live Ready)
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Manage clinic plans, extend trials, or test automated checkout &amp; webhook renewals.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 sm:p-6 space-y-3">
                  {clinicsList.map((c: any) => {
                    const snap = getSubscriptionSnapshot(c);
                    return (
                      <div
                        key={c.id}
                        className="relative overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/20 p-4"
                      >
                        <PaperStamp
                          show={Boolean(stampClinicId) && stampClinicId === c.id}
                          label="EXTENDED"
                          subLabel="+30d PRO"
                          className="right-3 top-1/2 -translate-y-1/2"
                        />
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-sm text-foreground">{c.name}</span>
                            <Badge variant="secondary" className="text-[10px] font-black uppercase">
                              {snap.plan}
                            </Badge>
                            <Badge
                              variant="secondary"
                              className={
                                snap.isExpired
                                  ? 'bg-rose-500/15 text-rose-600 text-[10px] font-black uppercase'
                                  : 'bg-emerald-500/15 text-emerald-600 text-[10px] font-black uppercase'
                              }
                            >
                              {snap.isExpired ? 'Expired' : snap.status}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {snap.expiresAt
                              ? `Expires: ${snap.expiresAt.toLocaleDateString()} (${snap.daysLeft}d left)`
                              : 'Active (No expiry set)'}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setCheckoutClinic(c)}
                            className="h-8 rounded-xl text-xs font-bold"
                          >
                            Test Checkout
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await adminOverrideSubscription(c.id, 'pro', 'active', 30);
                                toast.success(`${c.name} extended +30d Pro`);
                                setStampClinicId(c.id);
                                window.setTimeout(() => setStampClinicId((prev) => (prev === c.id ? null : prev)), 1100);
                                refetchClinics();
                              } catch (e: any) {
                                toast.error(e?.message || 'Run subscription SQL migration first');
                              }
                            }}
                            className="h-8 rounded-xl text-xs font-bold text-emerald-600"
                          >
                            +30d Pro
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await adminOverrideSubscription(c.id, snap.plan, 'expired', 0);
                                toast.info(`${c.name} marked Expired (test)`);
                                refetchClinics();
                              } catch (e: any) {
                                toast.error(e?.message || 'Run subscription SQL migration first');
                              }
                            }}
                            className="h-8 rounded-xl text-xs font-bold text-rose-600"
                          >
                            Expire
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              <SubscriptionCheckoutModal
                open={!!checkoutClinic}
                onOpenChange={(o) => !o && setCheckoutClinic(null)}
                clinicId={checkoutClinic?.id}
                clinicName={checkoutClinic?.name}
                currentPlan={checkoutClinic?.subscription_plan}
                onActivated={() => refetchClinics()}
              />
            </TabsContent>

            <TabsContent value="usage" className="space-y-6">
                <DevelopmentPlaceholder title="API & Data Usage Analytics" />
            </TabsContent>

            <TabsContent value="piko" className="space-y-6">
                <Card className="rounded-[26px] overflow-hidden">
                    <CardHeader className="border-b border-border bg-muted/20">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div>
                                <CardTitle className="text-xl font-black flex items-center gap-2">
                                    <img src={pikoLogo} alt="ぴこ AI" className="w-6 h-6 object-contain" /> ぴこ AI Search History
                                </CardTitle>
                                <CardDescription className="font-semibold text-xs mt-1">
                                    Real-time audit of questions, clinical searches, and queries asked by clinic doctors and staff.
                                </CardDescription>
                            </div>
                            <div className="relative w-full sm:w-64">
                                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                <Input
                                    value={pikoSearchTerm}
                                    onChange={(e) => setPikoSearchTerm(e.target.value)}
                                    placeholder="Filter searches..."
                                    className="pl-9 h-9 rounded-xl text-xs"
                                />
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent className="p-0">
                        <Table>
                            <TableHeader>
                                <TableRow className="bg-muted/30 hover:bg-muted/30 border-none">
                                    <TableHead className="font-bold py-4 pl-6 text-[10px] uppercase tracking-widest w-[160px]">Time</TableHead>
                                    <TableHead className="font-bold py-4 text-[10px] uppercase tracking-widest w-[180px]">User & Role</TableHead>
                                    <TableHead className="font-bold py-4 text-[10px] uppercase tracking-widest w-[160px]">Clinic</TableHead>
                                    <TableHead className="font-bold py-4 text-[10px] uppercase tracking-widest">Query Asked</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {isPikoLoading ? (
                                    <TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center font-bold text-muted-foreground">
                                            Loading ぴこ AI query logs...
                                        </TableCell>
                                    </TableRow>
                                ) : filteredPiko.length > 0 ? (
                                    filteredPiko.map((item: any) => (
                                        <TableRow key={item.id} className="hover:bg-muted/20 border-border/40">
                                            <TableCell className="pl-6 font-mono text-[11px] font-bold text-muted-foreground">
                                                {format(new Date(item.created_at), 'MMM dd, HH:mm:ss')}
                                            </TableCell>
                                            <TableCell>
                                                <div className="space-y-0.5">
                                                    <p className="text-xs font-bold text-foreground">{item.user_name || 'Staff'}</p>
                                                    <Badge variant="outline" className="text-[9px] uppercase font-black px-1.5 py-0">
                                                        {item.user_role || 'staff'}
                                                    </Badge>
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-xs font-medium text-muted-foreground">
                                                {item.clinic?.name || 'Clinic'}
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex items-start gap-2">
                                                    <MessageSquare className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                                                    <span className="text-xs font-semibold text-foreground/90 font-mono bg-muted/40 px-2 py-1 rounded-md border border-border/50">
                                                        "{item.query}"
                                                    </span>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))
                                ) : (
                                    <TableRow>
                                        <TableCell colSpan={4} className="h-28 text-center font-medium text-muted-foreground">
                                            <img src={pikoLogo} alt="ぴこ AI" className="w-9 h-9 object-contain mx-auto mb-2 opacity-60" />
                                            {pikoSearchTerm ? "No queries matched your search filter." : "No queries recorded yet. As users interact with ぴこ AI, their questions will show here live."}
                                        </TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>
            </TabsContent>

            <TabsContent value="audit" className="space-y-6">
                <Card className="rounded-[26px] overflow-hidden">
                    <CardHeader className="border-b border-border bg-muted/20">
                        <div className="flex items-center justify-between">
                            <div>
                                <CardTitle className="text-xl font-black flex items-center gap-2">
                                    <Shield className="w-5 h-5 text-amber-500" /> Platform Security Audit
                                </CardTitle>
                                <CardDescription className="font-semibold">
                                    Real-time monitoring of sensitive platform events and security anomalies.
                                </CardDescription>
                            </div>
                            <Badge variant="outline" className="font-black uppercase tracking-widest text-[10px]">
                                Live Logs
                            </Badge>
                        </div>
                    </CardHeader>
                    <CardContent className="p-0">
                        <Table>
                            <TableHeader>
                                <TableRow className="bg-muted/30 hover:bg-muted/30 border-none">
                                    <TableHead className="font-bold py-4 pl-6 text-[10px] uppercase tracking-widest">Time</TableHead>
                                    <TableHead className="font-bold py-4 text-[10px] uppercase tracking-widest">Event Type</TableHead>
                                    <TableHead className="font-bold py-4 text-[10px] uppercase tracking-widest">User / Clinic</TableHead>
                                    <TableHead className="font-bold py-4 text-[10px] uppercase tracking-widest">Details</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {isLoading ? (
                                    <TableRow>
                                        <TableCell colSpan={4} className="h-48 text-center">
                                            <div className="flex flex-col items-center gap-2 text-muted-foreground font-bold">
                                                <Fingerprint className="w-8 h-8 animate-pulse" />
                                                Decrypting Security Logs...
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ) : logs && logs.length > 0 ? (
                                    logs.map((log) => (
                                        <TableRow key={log.id} className="group border-border hover:bg-muted/10 transition-colors">
                                            <TableCell className="pl-6 font-medium text-xs">
                                                <div className="flex items-center gap-2">
                                                    <Clock className="w-3 h-3 text-muted-foreground" />
                                                    {format(new Date(log.created_at), 'MMM d, HH:mm:ss')}
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <Badge className={getEventBadgeClass(log.event_type)}>
                                                    {log.event_type}
                                                </Badge>
                                            </TableCell>
                                            <TableCell>
                                                <div className="space-y-0.5">
                                                    <p className="text-xs font-bold flex items-center gap-1">
                                                        <User className="w-3 h-3" /> {log.actor?.full_name || 'System / Guest'}
                                                    </p>
                                                    <p className="text-[10px] text-muted-foreground font-medium flex items-center gap-1">
                                                        <Activity className="w-2.5 h-2.5" /> {log.clinic?.name || 'Global'}
                                                    </p>
                                                </div>
                                            </TableCell>
                                            <TableCell className="max-w-[400px]">
                                                <div className="text-[10px] font-mono bg-muted/30 p-2 rounded-lg break-words text-muted-foreground group-hover:text-foreground group-hover:bg-muted/50 transition-all border border-transparent group-hover:border-border">
                                                    {JSON.stringify(log.metadata, null, 2)}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))
                                ) : (
                                    <TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center font-bold text-muted-foreground italic">
                                            No security events recorded.
                                        </TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>
            </TabsContent>
            </SwipeableTabContent>
         </Tabs>
      </div>
    </div>
  );
}

function getEventBadgeClass(type: string) {
    const base = "font-black uppercase tracking-widest text-[9px] px-2 py-0.5 border-none shadow-none ";
    switch(type) {
        case 'LOGIN_SUCCESS': return base + "bg-green-500/10 text-green-600";
        case 'LOGIN_FAILURE': return base + "bg-red-500/10 text-red-600 animate-pulse";
        case 'AUTH_ERROR': return base + "bg-orange-500/10 text-orange-600";
        case 'ROLE_CHANGE': return base + "bg-blue-500/10 text-blue-600";
        case 'DATA_DELETION': return base + "bg-purple-500/10 text-purple-600";
        case 'SUSPICIOUS_TRAFFIC': return base + "bg-red-500/10 text-red-600 animate-bounce";
        default: return base + "bg-muted text-muted-foreground";
    }
}

function DevelopmentPlaceholder({ title }: { title: string }) {
    return (
        <Card className="border-2 border-dashed border-muted shadow-none bg-muted/20 rounded-3xl">
            <CardHeader className="text-center pt-16">
               <div className="mx-auto w-16 h-16 bg-blue-500/10 text-blue-600 rounded-full flex items-center justify-center mb-4">
                  <Wrench className="w-8 h-8" />
               </div>
               <CardTitle className="text-2xl font-black">{title}</CardTitle>
               <CardDescription className="max-w-md mx-auto mt-2 font-medium">
                  We are actively building this feature. Future integration will allow you to control and scale your SaaS clinic operations seamlessly.
               </CardDescription>
            </CardHeader>
            <CardContent className="pb-16 flex justify-center">
                 <div className="bg-amber-400 text-amber-900 font-bold uppercase tracking-widest text-[10px] px-3 py-1 rounded-full flex items-center gap-2 shadow-sm">
                     <span className="w-2 h-2 rounded-full bg-amber-900 animate-pulse" />
                     Under Development
                 </div>
            </CardContent>
        </Card>
    );
}
