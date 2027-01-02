import React, { useState, ReactNode, useEffect, lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes, Navigate, useLocation, useNavigate, useParams, Outlet } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Loader2, WifiOff, RefreshCw, ShieldAlert, Building2, LogOut } from "lucide-react";
import { AuthProvider, useAuth } from "@/lib/auth";
import AppLayout from "@/components/AppLayout";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { logSecurityEvent } from "@/lib/security";
import { PrivacyPolicyPage, TermsPage, RefundPolicyPage } from "@/pages/LegalPages";
import PricingOnboarding from "@/pages/PricingOnboarding";
import SubscriptionCheckoutModal from "@/components/SubscriptionCheckoutModal";
import { getSubscriptionSnapshot } from "@/lib/subscriptionService";
import { PencilScribbleSupport } from "@/components/PencilScribbleSupport";
import WeakPasswordOverlay from "@/components/WeakPasswordOverlay";

async function clearStalePwaCacheAndReload() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch { /* ignore */ }
  window.location.reload();
}

// Resilient lazy loader: retries transient dev/network import hiccups and performs one safe cache-clearing reload if chunk hashes rotated
function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const CHUNK_RELOAD_KEY = 'prescripto_chunk_retry_at';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const mod = await importer();
        return mod;
      } catch (err: any) {
        const msg = String(err?.message || err || '').toLowerCase();
        const isChunkErr =
          msg.includes('dynamically imported') ||
          msg.includes('module script failed') ||
          msg.includes('loading chunk') ||
          msg.includes('load failed') ||
          msg.includes('failed to fetch') ||
          msg.includes('networkerror');

        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }

        if (isChunkErr && typeof window !== 'undefined') {
          try {
            const lastRetry = parseInt(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0', 10);
            if (!lastRetry || Date.now() - lastRetry > 60000) {
              sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
              void clearStalePwaCacheAndReload();
              return new Promise<{ default: T }>(() => {});
            }
          } catch { /* ignore */ }
        }
        throw err;
      }
    }
    return importer();
  });
}

// Lazy-Loaded Route Components for Ultra-Fast Initial Load
const Login = lazyWithRetry(() => import("@/pages/Login"));
const Dashboard = lazyWithRetry(() => import("@/pages/Dashboard"));
const NurseEntry = lazyWithRetry(() => import("@/pages/NurseEntry"));
const DoctorConsultation = lazyWithRetry(() => import("@/pages/DoctorConsultation"));
const PrintQueue = lazyWithRetry(() => import("@/pages/PrintQueue"));
const Billing = lazyWithRetry(() => import("@/pages/Billing"));
const Appointments = lazyWithRetry(() => import("@/pages/Appointments"));
const PublicBooking = lazyWithRetry(() => import("@/pages/PublicBooking"));
const PatientList = lazyWithRetry(() => import("@/pages/PatientList"));
const Analytics = lazyWithRetry(() => import("@/pages/Analytics"));
const UserManagement = lazyWithRetry(() => import("@/pages/UserManagement"));
const DoctorProfile = lazyWithRetry(() => import("@/pages/DoctorProfile"));
const ClinicSelection = lazyWithRetry(() => import("@/pages/ClinicSelection"));
const SaaSManagement = lazyWithRetry(() => import("@/pages/SaaSManagement"));
const PublicPrescription = lazyWithRetry(() => import("@/pages/PublicPrescription"));
const TVDisplay = lazyWithRetry(() => import("@/pages/TVDisplay"));
const ClinicSettings = lazyWithRetry(() => import("@/pages/ClinicSettings"));
const LabOrders = lazyWithRetry(() => import("@/pages/LabOrders"));
const NotFound = lazyWithRetry(() => import("./pages/NotFound"));
const About = lazyWithRetry(() => import("@/pages/About"));
const Help = lazyWithRetry(() => import("@/pages/Help"));

function StuckSafeLoader({
  message = "Loading...",
  fullScreen = true,
  onSignOut,
}: {
  message?: string;
  fullScreen?: boolean;
  onSignOut?: () => void;
}) {
  const [showRecovery, setShowRecovery] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setShowRecovery(true), 7000);
    return () => clearTimeout(t);
  }, []);

  return (
    <div
      className={`flex flex-col justify-center items-center ${
        fullScreen ? "min-h-screen" : "h-[60vh]"
      } space-y-4 bg-slate-50 dark:bg-slate-950 font-jakarta-sans p-6 text-center`}
    >
      <Loader2 className="animate-spin w-8 h-8 text-blue-600" />
      <p className="text-xs text-slate-500 font-bold tracking-widest uppercase">{message}</p>
      {showRecovery && (
        <div className="pt-2 space-y-2.5 max-w-xs w-full animate-in fade-in duration-300">
          <p className="text-[11px] text-slate-500">
            Taking longer than expected? A new update or slow network may be cached.
          </p>
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => void clearStalePwaCacheAndReload()}
              className="rounded-xl font-bold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reload &amp; Clear Cache
            </Button>
            {onSignOut && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onSignOut}
                className="rounded-xl font-bold gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PageLoader() {
  return <StuckSafeLoader message="Loading Module..." fullScreen={false} />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 30,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Provides clinic logic context to nested components
function ClinicWrapper() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { user, roles, signOut } = useAuth();
  const { data: clinic, isLoading, error, refetch } = useQuery({
    queryKey: ['clinic', slug],
    staleTime: 1000 * 60 * 5, // Realtime channel clinic_status_${slug} handles instant updates
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!slug) return null;
      const { data, error } = await supabase.from('clinics').select('*').eq('slug', slug).single();
      if (error) {
        throw error;
      }
      if (data) {
        try {
          // Always look up owner profile as the authoritative source for name/address/phone.
          // The clinics table may lag if an RLS policy blocked a previous save attempt.
          let ownerProfile = null;
          if (data.owner_id) {
            const { data: prof } = await supabase
              .from('profiles')
              .select('clinic_address, clinic_phone, clinic_name')
              .eq('user_id', data.owner_id)
              .maybeSingle();
            ownerProfile = prof;
          }
          if (!ownerProfile) {
            const { data: prof } = await supabase
              .from('profiles')
              .select('clinic_address, clinic_phone, clinic_name')
              .eq('clinic_id', data.id)
              .eq('role', 'owner')
              .maybeSingle();
            ownerProfile = prof;
          }

          if (ownerProfile) {
            // Profile values override clinics table only when clinics table value is empty,
            // but after the new RLS policy is applied both should stay in sync.
            if (!data.address && ownerProfile.clinic_address) data.address = ownerProfile.clinic_address;
            if (!data.phone && ownerProfile.clinic_phone) data.phone = ownerProfile.clinic_phone;
            if (!data.name && ownerProfile.clinic_name) data.name = ownerProfile.clinic_name;
          }
        } catch (e) {
          console.warn('[ClinicWrapper] Fallback owner profile lookup notice:', e);
        }

        // Final fallback: localStorage cache (written by ClinicSettings on every save)
        const localAddr = localStorage.getItem(`prescripto_clinic_address_${data.id}`);
        const localPhone = localStorage.getItem(`prescripto_clinic_phone_${data.id}`);
        if (!data.address && localAddr) data.address = localAddr;
        if (!data.phone && localPhone) data.phone = localPhone;
      }
      return data;
    }
  });

  // Add real-time listener for clinic status changes
  useEffect(() => {
    if (!slug) return;
    
    const channel = supabase
      .channel(`clinic_status_${slug}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'clinics',
        filter: `slug=eq.${slug}`
      }, () => {
        refetch();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [slug, refetch]);

  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);

  if (isLoading) {
    return <StuckSafeLoader message="Connecting to Clinical Environment..." />;
  }

  if (error || !clinic) {
    return (
      <div className="flex flex-col justify-center items-center h-screen space-y-4 p-6 text-center bg-slate-50 dark:bg-slate-950 font-jakarta-sans">
        <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center">
          <Building2 className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black">Clinic Not Found</h1>
        <p className="text-muted-foreground text-sm max-w-sm">
          Could not find clinic environment matching <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{slug}</span>.
        </p>
        <div className="flex gap-3 pt-2">
          <Button variant="outline" onClick={() => refetch()} className="rounded-xl font-bold">
            <RefreshCw className="w-4 h-4 mr-2" /> Retry
          </Button>
          <Button onClick={() => navigate('/')} className="rounded-xl font-bold bg-blue-600 text-white">
            Back to Clinics
          </Button>
        </div>
      </div>
    );
  }

  if (clinic.is_blocked && !roles.includes('superadmin')) {
    return (
      <div className="flex flex-col justify-center items-center h-screen space-y-8 p-8 text-center bg-slate-50 dark:bg-slate-950 font-jakarta-sans">
        <div className="relative">
           <div className="absolute inset-0 bg-red-500 blur-2xl opacity-20 animate-pulse" />
           <div className="relative w-24 h-24 bg-white dark:bg-slate-900 border border-red-500/30 text-red-600 rounded-[2.5rem] flex items-center justify-center shadow-2xl">
              <ShieldAlert className="w-12 h-12" />
           </div>
        </div>
        <div className="space-y-3 max-w-md">
          <h1 className="text-4xl font-black tracking-tight text-slate-900 dark:text-white">Clinic <span className="text-red-600">Suspended</span></h1>
          <p className="text-slate-500 font-medium">
            Access to this clinical environment has been temporarily suspended by the system administrator.
          </p>
          {clinic.block_reason && (
            <div className="mt-6 p-6 rounded-[2rem] bg-red-50 dark:bg-red-950/30 border border-red-100 dark:border-red-900/50 shadow-inner">
               <p className="text-[10px] font-black uppercase text-red-600 tracking-widest mb-2 flex items-center justify-center gap-2">
                  <Building2 className="w-3 h-3" /> Administrative Notice
               </p>
               <p className="text-sm font-bold text-red-900 dark:text-red-200 italic leading-relaxed">
                  "{clinic.block_reason}"
               </p>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3 w-full max-w-xs">
           <Button 
              onClick={() => navigate('/')} 
              className="w-full h-14 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-black uppercase tracking-widest text-[10px] hover:scale-105 transition-all shadow-xl"
           >
              Back to Clinical Network
           </Button>
           <Button
              variant="outline"
              onClick={() => void signOut()}
              className="w-full h-11 rounded-2xl font-bold text-xs gap-2"
           >
              <LogOut className="w-4 h-4" /> Sign Out
           </Button>
           <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-2">
              Prescripto Security Operations
           </p>
        </div>
      </div>
    );
  }

  const subSnapshot = getSubscriptionSnapshot(clinic);

  if (subSnapshot.isExpired && !roles.includes('superadmin')) {
    return (
      <div className="flex flex-col justify-center items-center min-h-screen space-y-6 p-8 text-center skynex-mesh-bg font-jakarta-sans">
        <div className="max-w-md w-full rounded-3xl border border-white/70 dark:border-white/10 bg-white/95 dark:bg-slate-900/95 p-8 shadow-2xl space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-black text-foreground">Subscription Expired</h1>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Your clinic&apos;s <strong>{subSnapshot.plan.toUpperCase()}</strong> plan expired. All patient &amp; billing records are safely preserved — renew to resume operations.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <Button
              onClick={() => setUpgradeModalOpen(true)}
              className="w-full h-11 rounded-xl font-bold"
            >
              Renew / Upgrade Subscription
            </Button>
            <Button
              variant="outline"
              onClick={() => navigate('/')}
              className="w-full h-10 rounded-xl font-bold text-xs"
            >
              Back to Clinics
            </Button>
            <Button
              variant="ghost"
              onClick={() => void signOut()}
              className="w-full h-9 rounded-xl font-bold text-xs gap-1.5 text-muted-foreground"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </Button>
          </div>
        </div>
        <SubscriptionCheckoutModal
          open={upgradeModalOpen}
          onOpenChange={setUpgradeModalOpen}
          clinicId={clinic.id}
          clinicName={clinic.name}
          currentPlan={subSnapshot.plan}
          onActivated={() => refetch()}
        />
      </div>
    );
  }

  return (
    <AppLayout clinic={clinic}>
       <Outlet context={{ clinic }} />
    </AppLayout>
  );
}

function ProtectedRoute({ children, allowedRoles }: { children: ReactNode; allowedRoles?: string[] }) {
  const { user, roles, loading, error, refresh, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  if (loading) {
    return <StuckSafeLoader message="Verifying Credentials..." onSignOut={() => void signOut()} />;
  }

  if (error && roles.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center font-jakarta-sans">
        <div className="space-y-6 max-w-sm w-full bg-white dark:bg-slate-900 p-8 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl">
          <div className="w-16 h-16 rounded-2xl bg-red-50 dark:bg-red-950/40 text-red-600 flex items-center justify-center mx-auto">
            <WifiOff className="w-8 h-8" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 dark:text-white">Connection Issue</h1>
            <p className="text-xs text-slate-500 mt-1">{error || 'Could not verify your security permissions.'}</p>
          </div>
          <div className="flex flex-col gap-3">
            <Button onClick={refresh} className="w-full h-12 rounded-xl gap-2 font-bold bg-blue-600 text-white">
              <RefreshCw className="w-4 h-4" /> Retry Connection
            </Button>
            <Button variant="outline" onClick={() => signOut()} className="w-full h-12 rounded-xl gap-2 font-bold">
              <LogOut className="w-4 h-4" /> Sign Out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  if (roles.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center font-jakarta-sans">
        <div className="space-y-6 max-w-sm w-full bg-white dark:bg-slate-900 p-8 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 dark:text-white">Permissions Pending</h1>
            <p className="text-xs text-slate-500 mt-1">No active clinic role assigned to this account.</p>
          </div>
          <div className="flex flex-col gap-3">
            <Button onClick={refresh} className="w-full h-12 rounded-xl gap-2 font-bold bg-blue-600 text-white">
              <RefreshCw className="w-4 h-4" /> Refresh Roles
            </Button>
            <Button variant="outline" onClick={() => signOut()} className="w-full h-12 rounded-xl gap-2 font-bold">
              <LogOut className="w-4 h-4" /> Sign Out / Switch User
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (allowedRoles && !allowedRoles.some(r => roles.includes(r as any))) {
    return <Navigate to="/" replace />;
  }
  
  return <>{children}</>;
}

function PublicRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <StuckSafeLoader message="Loading PreScripto..." />;
  }
  if (user) return <Navigate to="/" replace />;
  return <>{children}</>;
}

// -----------------------------------------------------
// APP ROOT ROUTING
// -----------------------------------------------------
function RootRouter() {
  const { user, loading } = useAuth();

  if (loading) {
    return <StuckSafeLoader message="Loading Clinical Network..." />;
  }

  if (user) {
     return <ClinicSelection />;
  }

  return <Navigate to="/login" replace />;
}

// Security Sentinel: Local diagnostics only (strictly zero database inserts to prevent connection pool exhaustion)
function SecuritySentinel() {
  const { user } = useAuth();
  
  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      // Local console logging only
      console.warn("[App Error Captured]:", event.message);
    };

    const handleRejection = (event: PromiseRejectionEvent) => {
      // Prevent unhandled promise crash loops
      if (event.reason) {
        console.warn("[Unhandled Rejection Captured]:", event.reason);
      }
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleRejection);
    
    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, [user?.id]);

  return null;
}

function GlobalFieldEscapeClear() {
  useEffect(() => {
    const allowedInputTypes = new Set(['', 'text', 'search', 'number', 'tel', 'email', 'url', 'password']);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target =
        e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
          ? e.target
          : document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement
            ? document.activeElement
            : null;
      if (!target || target.disabled || target.readOnly) return;
      if (target instanceof HTMLInputElement && !allowedInputTypes.has((target.type || '').toLowerCase())) {
        return;
      }
      if (!target.value) return;

      e.preventDefault();
      e.stopPropagation();

      const proto =
        target instanceof HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(target, '');
      } else {
        target.value = '';
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, []);

  return null;
}

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="system" storageKey="prescripto-theme">
        <TooltipProvider>
          <GlobalFieldEscapeClear />
          <PencilScribbleSupport />
          <Toaster />
          <Sonner />
          <BrowserRouter 
            basename="/prescripto" 
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
            <AuthProvider>
              <SecuritySentinel />
              <WeakPasswordOverlay />
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  {/* 1. Public Routes */}
                  <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
                  <Route path="/pricing" element={<PricingOnboarding />} />
                  <Route path="/privacy" element={<PrivacyPolicyPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="/refunds" element={<RefundPolicyPage />} />
                  <Route path="/rx/:visitId" element={<PublicPrescription />} />
                  <Route path="/:slug/book" element={<PublicBooking />} />
                  <Route path="/:slug/display" element={<TVDisplay />} />

                  {/* 2. Root Redirector & Global Pages */}
                  <Route path="/" element={<RootRouter />} />
                  <Route path="/select-clinic" element={<ProtectedRoute><ClinicSelection /></ProtectedRoute>} />
                  <Route path="/help" element={<ProtectedRoute><AppLayout><Help /></AppLayout></ProtectedRoute>} />

                  {/* 3. Multi-Clinic Scoped Routes */}
                  <Route path="/:slug" element={<ProtectedRoute><ClinicWrapper /></ProtectedRoute>}>
                    <Route path="dashboard" element={<Dashboard />} />
                    <Route path="appointments" element={<ProtectedRoute allowedRoles={['staff', 'doctor', 'superadmin', 'owner']}><Appointments /></ProtectedRoute>} />
                    <Route path="nurse" element={<ProtectedRoute allowedRoles={['staff', 'doctor', 'superadmin', 'owner']}><NurseEntry /></ProtectedRoute>} />
                    <Route path="consultation" element={<ProtectedRoute allowedRoles={['doctor', 'superadmin', 'owner']}><DoctorConsultation /></ProtectedRoute>} />
                    <Route path="lab" element={<ProtectedRoute allowedRoles={['staff', 'doctor', 'superadmin', 'owner']}><LabOrders /></ProtectedRoute>} />
                    <Route path="print" element={<ProtectedRoute allowedRoles={['staff', 'doctor', 'superadmin', 'owner']}><PrintQueue /></ProtectedRoute>} />
                    <Route path="billing" element={<ProtectedRoute allowedRoles={['staff', 'doctor', 'superadmin', 'owner']}><Billing /></ProtectedRoute>} />
                    <Route path="patients" element={<ProtectedRoute allowedRoles={['staff', 'doctor', 'superadmin', 'owner']}><PatientList /></ProtectedRoute>} />
                    <Route path="analytics" element={<ProtectedRoute allowedRoles={['superadmin', 'owner']}><Analytics /></ProtectedRoute>} />
                    <Route path="profile" element={<ProtectedRoute allowedRoles={['doctor', 'superadmin', 'owner']}><DoctorProfile /></ProtectedRoute>} />
                    <Route path="settings" element={<ProtectedRoute allowedRoles={['doctor', 'superadmin', 'owner']}><ClinicSettings /></ProtectedRoute>} />
                    <Route path="users" element={<ProtectedRoute allowedRoles={['superadmin', 'owner']}><UserManagement /></ProtectedRoute>} />
                    <Route path="saas" element={<ProtectedRoute allowedRoles={['superadmin']}><SaaSManagement /></ProtectedRoute>} />
                    <Route path="about" element={<About />} />
                    <Route path="help" element={<Help />} />
                  </Route>

                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </AuthProvider>
          </BrowserRouter>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;