import { ReactNode, useState, useRef, useEffect } from 'react';
import { useAuth, AppRole } from '@/lib/auth';
import { useNavigate, useLocation, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Stethoscope, ClipboardPlus, Printer, BarChart3, Users, LogOut, Home, Menu, HelpCircle, Sun, Moon, Monitor, ChevronDown, Info, Tv, User, LayoutGrid, Building2, Mail, Settings, X, Receipt, BellRing, Sparkles
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useTheme } from '@/components/ThemeProvider';
import logo from '@/assets/logo.png';
import { motion, AnimatePresence } from 'framer-motion';
import NotificationCenter from './NotificationCenter';
import { PrescriptoNova } from './nova/PrescriptoNova';
import ReleaseVideoModal, { RELEASE_VIDEO_STORAGE_KEY } from './ReleaseVideoModal';
import { useModalBackHandler, wasHandledByModalBack } from '@/lib/backNavigation';
import { isProFeatureUnlocked } from '@/lib/subscriptionService';
import {
  getNotificationPermissionState,
  requestPwaNotificationPermission,
  triggerNativePwaNotification,
} from '@/lib/pwaNotifications';

interface NavItem {
  label: string;
  path: string;
  icon: ReactNode;
  roles: AppRole[];
}

const navItems: NavItem[] = [
  { label: 'Dashboard', path: '/', icon: <Home className="w-5 h-5" />, roles: ['doctor', 'superadmin', 'owner'] },
  { label: 'Patient Entry', path: '/nurse', icon: <ClipboardPlus className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
  { label: 'Consultation', path: '/consultation', icon: <Stethoscope className="w-5 h-5" />, roles: ['doctor', 'superadmin', 'owner'] },
  { label: 'Checkout Desk', path: '/print', icon: <Printer className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
  { label: 'Billing Ledger', path: '/billing', icon: <Receipt className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
  { label: 'Patients', path: '/patients', icon: <Users className="w-5 h-5" />, roles: ['doctor', 'staff', 'superadmin', 'owner'] },
  { label: 'Analytics', path: '/analytics', icon: <BarChart3 className="w-5 h-5" />, roles: ['superadmin', 'owner'] },
  { label: 'Profile', path: '/profile', icon: <User className="w-5 h-5" />, roles: ['doctor', 'superadmin', 'owner'] },
  { label: 'Settings', path: '/settings', icon: <Settings className="w-5 h-5" />, roles: ['doctor', 'superadmin', 'owner'] },
  { label: 'User Mgmt', path: '/users', icon: <Users className="w-5 h-5" />, roles: ['superadmin', 'owner'] },
  { label: 'TV Display', path: '/display', icon: <Tv className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
  { label: 'About', path: '/about', icon: <Info className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
  { label: 'Help', path: '/help', icon: <HelpCircle className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
];

export default function AppLayout({ children, clinic }: { children: ReactNode; clinic?: any }) {
  const { user, profile, roles, signOut } = useAuth();
  const [showReleaseVideo, setShowReleaseVideo] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(RELEASE_VIDEO_STORAGE_KEY) !== 'true';
  });
  const isSuperAdminDoctor = Boolean(
    user?.email?.toLowerCase() === 'doctor@clinic.com' || profile?.email?.toLowerCase() === 'doctor@clinic.com'
  );
  const { theme, setTheme } = useTheme();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isSidebarExpanded, setIsSidebarExpanded] = useState(false);
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);
  const [emailBannerDismissed, setEmailBannerDismissed] = useState(false);
  const [notifPermState, setNotifPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermissionState()
  );
  const [billingLiveBannerDismissed, setBillingLiveBannerDismissed] = useState(() => {
    if (typeof window === 'undefined' || !user?.id) return false;
    return localStorage.getItem(`prescripto_billing_live_banner_dismissed_v2_${user.id}`) === 'true';
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !user?.id) return;
    setBillingLiveBannerDismissed(
      localStorage.getItem(`prescripto_billing_live_banner_dismissed_v2_${user.id}`) === 'true'
    );
    setNotifPermState(getNotificationPermissionState());
  }, [user?.id]);

  const dismissBillingLiveBanner = () => {
    setBillingLiveBannerDismissed(true);
    if (user?.id) {
      localStorage.setItem(`prescripto_billing_live_banner_dismissed_v2_${user.id}`, 'true');
    }
  };

  const handleEnableOsAlertsFromBanner = async () => {
    const perm = await requestPwaNotificationPermission();
    setNotifPermState(perm);
    if (perm === 'granted' && user?.id) {
      const osNotifiedKey = `prescripto_billing_live_os_notified_v2_${user.id}`;
      if (localStorage.getItem(osNotifiedKey) !== 'true') {
        const sent = await triggerNativePwaNotification({
          title: 'PreScripto Billing is Now Live + Analytics!',
          body: 'Billing graduated from Beta to Live with Billing Dashboard & Business Analytics, CSV Export, unified Checkout Desk & 100% edit approvals.',
          tag: 'billing-live-release-v2',
          userId: user.id,
        });
        if (sent) localStorage.setItem(osNotifiedKey, 'true');
      }
      const pikoNotifiedKey = `prescripto_piko_ai_clinician_os_notified_v1_${user.id}`;
      if (localStorage.getItem(pikoNotifiedKey) !== 'true') {
        const sentPiko = await triggerNativePwaNotification({
          title: 'ぴこ AI: Instant Clinical Dictionary for Doctors',
          body: 'Clarify drug doses, interactions & clinical doubts right inside PreScripto — no need to search textbooks or external sites.',
          tag: 'piko-ai-clinical-ref-v1',
          userId: user.id,
        });
        if (sentPiko) localStorage.setItem(pikoNotifiedKey, 'true');
      }
    }
  };

  const shouldPromptClinicEmail = Boolean(
    clinic?.id &&
    !clinic?.contact_email &&
    roles.includes('owner') &&
    !location.pathname.endsWith('/settings') &&
    !emailBannerDismissed
  );

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [location.pathname]);

  const { slug } = useParams();

  const getFullPath = (itemPath: string) => {
    if (!slug) return itemPath;
    if (itemPath === '/') return `/${slug}/dashboard`;
    return `/${slug}${itemPath}`;
  };

  const dashboardPath = slug ? `/${slug}/dashboard` : '/';
  const isCurrentlyDashboard =
    location.pathname === dashboardPath ||
    location.pathname === '/' ||
    location.pathname.endsWith('/dashboard');

  const isCurrentlyDashboardRef = useRef(isCurrentlyDashboard);
  useEffect(() => {
    isCurrentlyDashboardRef.current = isCurrentlyDashboard;
  }, [isCurrentlyDashboard]);

  const isMobileMenuOpenRef = useRef(isMobileMenuOpen);
  useEffect(() => {
    isMobileMenuOpenRef.current = isMobileMenuOpen;
  }, [isMobileMenuOpen]);

  // Ensure Dashboard is always the base root in history even if the user loaded directly on a tab
  useEffect(() => {
    try {
      if (!slug) return;
      const hasHistoryRoot = sessionStorage.getItem(`prescripto_nav_root_${slug}`);
      if (isCurrentlyDashboard) {
        sessionStorage.setItem(`prescripto_nav_root_${slug}`, 'true');
      } else if (!hasHistoryRoot) {
        const fullDashboardUrl = `/prescripto/${slug}/dashboard`;
        window.history.replaceState({ isRoot: true }, '', fullDashboardUrl);
        window.history.pushState(null, '', window.location.pathname + window.location.search);
        sessionStorage.setItem(`prescripto_nav_root_${slug}`, 'true');
      }
    } catch (e) {
      // Safe fallback
    }
  }, [isCurrentlyDashboard, slug]);

  // Idle preload critical route chunks so page transitions are instantaneous and never fail
  useEffect(() => {
    const preloadRoutes = () => {
      import('@/pages/Dashboard').catch(() => {});
      import('@/pages/DoctorConsultation').catch(() => {});
      import('@/pages/PrintQueue').catch(() => {});
      import('@/pages/PatientList').catch(() => {});
      import('@/pages/NurseEntry').catch(() => {});
      import('@/pages/DoctorProfile').catch(() => {});
      import('@/pages/ClinicSettings').catch(() => {});
    };
    if (typeof window !== 'undefined') {
      if ('requestIdleCallback' in window) {
        (window as any).requestIdleCallback(preloadRoutes, { timeout: 3000 });
      } else {
        setTimeout(preloadRoutes, 1500);
      }
    }
  }, []);

  // Instagram-style Tab Navigation:
  // When switching between tabs on mobile, replace the current history entry
  // instead of continuously pushing each tab into the browser history stack.
  // This keeps the stack clean as [..., Dashboard, CurrentTab].
  // When Back is pressed from any tab, it pops directly to Dashboard!
  const navigateTab = (targetPath: string) => {
    const isSittingOnModalEntry = Boolean((window.history.state as any)?.__prescriptoModalId);
    if (isMobileMenuOpen) {
      setIsMobileMenuOpen(false);
    }

    const fullPath = getFullPath(targetPath);
    const isTargetDashboard = targetPath === '/' || fullPath === dashboardPath || fullPath.endsWith('/dashboard');

    if (isTargetDashboard) {
      navigate(dashboardPath, { replace: isSittingOnModalEntry });
    } else {
      if (!isCurrentlyDashboard || isSittingOnModalEntry) {
        navigate(fullPath, { replace: true });
      } else {
        navigate(fullPath);
      }
    }
  };

  // Ensure mobile drawer closes cleanly on Back press
  useModalBackHandler(isMobileMenuOpen, () => setIsMobileMenuOpen(false));

  // Instagram-style Back Button listener:
  // Catches Android back button, mobile browser back, or swipe gestures.
  // If an overlay/modal (like a prescription preview or menu sheet) was open, only that overlay closes.
  // Otherwise, whichever secondary page the user was on, pressing Back jumps directly to Home (Dashboard).
  useEffect(() => {
    const handlePopState = () => {
      // 1. If a modal/overlay/menu just handled this Back press, stay on the current page
      if (wasHandledByModalBack()) {
        return;
      }

      // 2. If mobile menu sheet was open, close it
      if (isMobileMenuOpenRef.current) {
        setIsMobileMenuOpen(false);
        return;
      }

      // 3. Instagram Rule: Whichever non-Home tab/page the user was on, pressing Back goes straight to Home (Dashboard)
      const currentPath = window.location.pathname;
      const isDestinationDashboard =
        currentPath.endsWith('/dashboard') ||
        currentPath.endsWith('/prescripto/') ||
        currentPath.endsWith('/prescripto');

      if (!isDestinationDashboard && !isCurrentlyDashboardRef.current) {
        // Defer slightly so React Router's own popstate update completes first, then replace directly with Home
        setTimeout(() => {
          navigate(dashboardPath, { replace: true });
        }, 0);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [dashboardPath, navigate]);

  const handleMobileNav = (path: string) => {
    navigateTab(path);
  };

  const visibleItems = navItems.filter(item => item.roles.some(r => roles.includes(r)));

  // 4 Core Quick Nav Items (5th tab is the Menu/All Modules Hamburger)
  const mobileCoreTabs = [
    { label: 'Home', path: '/', icon: <Home className="w-5 h-5" /> },
    { label: 'Patients', path: '/patients', icon: <Users className="w-5 h-5" /> },
    { label: 'Entry', path: '/nurse', icon: <ClipboardPlus className="w-5 h-5" /> },
    { label: 'Consult', path: '/consultation', icon: <Stethoscope className="w-5 h-5" /> },
  ];

  const DOCK_POS_KEY = 'prescripto_mobile_dock_pos';

  const clampDockPos = (pos: { x: number; y: number }) => {
    const maxUp = typeof window !== 'undefined' ? Math.max(180, window.innerHeight - 140) : 520;
    const safeX = Number.isFinite(pos.x) ? Math.max(-80, Math.min(80, pos.x)) : 0;
    const safeY = Number.isFinite(pos.y) ? Math.max(-maxUp, Math.min(0, pos.y)) : 0;
    return { x: safeX, y: safeY };
  };

  const [dockPos, setDockPos] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = localStorage.getItem(DOCK_POS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return clampDockPos(parsed);
        }
      }
    } catch (e) {}
    return { x: 0, y: 0 };
  });

  const [isDraggingDock, setIsDraggingDock] = useState(false);

  const resetDockPosition = () => {
    setDockPos({ x: 0, y: 0 });
    try {
      localStorage.removeItem(DOCK_POS_KEY);
    } catch (e) {}
  };

  return (
    <div className="min-h-screen flex skynex-mesh-bg font-jakarta-sans relative overflow-x-clip">
      {/* ── Desktop Floating Liquid Glass Sidebar ── */}
      <motion.aside
        initial={false}
        animate={{ width: isSidebarExpanded ? 250 : 84 }}
        transition={{ type: "spring", stiffness: 320, damping: 30 }}
        onMouseEnter={() => setIsSidebarExpanded(true)}
        onMouseLeave={() => setIsSidebarExpanded(false)}
        className="hidden md:flex flex-col bg-white/70 dark:bg-slate-900/65 backdrop-blur-xl saturate-150 sticky top-3 h-[calc(100vh-1.5rem)] my-3 ml-3 rounded-[28px] z-50 border border-white/70 dark:border-white/10 shadow-[0_12px_40px_-10px_rgba(15,23,42,0.12),inset_0_1px_0_0_rgba(255,255,255,0.85)] dark:shadow-[0_12px_40px_-10px_rgba(0,0,0,0.6),inset_0_1px_0_0_rgba(255,255,255,0.08)] select-none overflow-hidden will-change-[width]"
      >
        <div
          className={cn(
            "border-b border-slate-200/50 dark:border-slate-800/50 flex items-center transition-all duration-300 overflow-hidden relative px-4 py-4 h-[80px]",
            isSidebarExpanded ? "justify-start gap-3.5" : "justify-center"
          )}
        >
          <div className="flex items-center gap-3.5 shrink-0">
            <div className="w-10 h-10 rounded-2xl bg-white dark:bg-slate-900 shadow-md flex items-center justify-center border border-slate-200/60 dark:border-slate-800 overflow-hidden">
              <img src={logo} className="w-7 h-7 object-contain" alt="Logo" />
            </div>
            <AnimatePresence>
              {isSidebarExpanded && (
                <motion.div
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  className="whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5">
                    <h2 className="font-extrabold text-slate-900 dark:text-white text-base tracking-tight leading-none">PreScripto</h2>
                    <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20">by Zevox</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground font-bold mt-1 truncate">{profile?.full_name}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Special Super Admin Quick Switcher */}
        {isSuperAdminDoctor && (
          <div className="px-3 pt-2.5 pb-1">
            <button
              onClick={() => navigate('/')}
              className={cn(
                "w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 border border-primary/30 bg-primary/10 hover:bg-primary hover:text-white text-primary shadow-xs group"
              )}
              title="All Clinics Dashboard & Add Clinic (Super Admin)"
            >
              <div className="shrink-0 w-5 flex justify-center">
                <Building2 className="w-4 h-4 text-primary group-hover:text-white transition-colors" />
              </div>
              <AnimatePresence>
                {isSidebarExpanded && (
                  <motion.div
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -8 }}
                    className="flex items-center justify-between flex-1 truncate"
                  >
                    <span className="font-bold tracking-tight">All Clinics</span>
                    <span className="text-[9px] font-black uppercase bg-primary/20 group-hover:bg-white/20 px-1.5 py-0.5 rounded-full">
                      Switch
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </button>
          </div>
        )}

        {/* Sidebar Nav - Scrollable section */}
        <nav className="flex-1 px-3 space-y-1 overflow-y-auto no-scrollbar py-3">
          {visibleItems.map((item) => {
            const fullPath = getFullPath(item.path);
            const isActive = location.pathname === fullPath || (item.path === '/' && location.pathname.endsWith('/dashboard'));

            return (
              <button
                key={item.path}
                onMouseEnter={() => {
                  setHoveredItem(item.path);
                  if (item.path === '/analytics') {
                    import('@/pages/Analytics').catch(() => {});
                  }
                }}
                onMouseLeave={() => setHoveredItem(null)}
                onClick={() => navigateTab(item.path)}
                className={cn(
                  "w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 relative z-10",
                  isActive ? "text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                {/* Active Highlight Pill */}
                {isActive && (
                  <motion.div
                    layoutId="sidebar-active"
                    className="absolute inset-0 bg-primary shadow-md shadow-primary/25 rounded-xl -z-10"
                    transition={{ type: "spring", bounce: 0.2, duration: 0.4 }}
                  />
                )}

                <div className="shrink-0 w-5 flex justify-center">{item.icon}</div>

                <AnimatePresence>
                  {isSidebarExpanded && (
                    <motion.span
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -8 }}
                      className="font-bold tracking-tight"
                    >
                      {item.label}
                    </motion.span>
                  )}
                </AnimatePresence>

                {hoveredItem === item.path && !isActive && (
                  <motion.div
                    layoutId="sidebar-hover"
                    className="absolute inset-0 bg-slate-100 dark:bg-white/5 rounded-xl -z-20"
                    transition={{ type: "spring", bounce: 0, duration: 0.2 }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 mt-auto border-t border-slate-200/50 dark:border-slate-800/50 space-y-3 shrink-0">
          {/* Theme Toggle Capsule */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl relative">
            <button
              onClick={() => setTheme('light')}
              className={cn(
                "flex-1 flex items-center justify-center py-1.5 rounded-lg transition-all relative z-10",
                theme === 'light' ? "text-primary font-bold" : "text-slate-400"
              )}
              title="Light Mode"
            >
              {theme === 'light' && <motion.div layoutId="theme-active" className="absolute inset-0 bg-white shadow-xs rounded-lg" />}
              <Sun className="w-4 h-4 relative z-10" />
            </button>
            <button
              onClick={() => setTheme('dark')}
              className={cn(
                "flex-1 flex items-center justify-center py-1.5 rounded-lg transition-all relative z-10",
                theme === 'dark' ? "text-primary font-bold" : "text-slate-400"
              )}
              title="Dark Mode"
            >
              {theme === 'dark' && <motion.div layoutId="theme-active" className="absolute inset-0 bg-slate-800 shadow-xs rounded-lg" />}
              <Moon className="w-4 h-4 relative z-10" />
            </button>
          </div>

          <button
            onClick={signOut}
            className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-xs text-red-500 font-bold hover:bg-red-500/10 transition-all overflow-hidden"
          >
            <div className="shrink-0 w-5 flex justify-center"><LogOut className="w-4 h-4" /></div>
            {isSidebarExpanded && <span className="whitespace-nowrap uppercase tracking-wider text-[10px]">Sign Out</span>}
          </button>

          {isSidebarExpanded && (
            <div className="pt-1 text-center">
              <p className="text-[9px] font-black tracking-widest uppercase text-slate-400 dark:text-slate-500">
                A Product of Zevox
              </p>
            </div>
          )}
        </div>
      </motion.aside>

      {/* ── Main Viewport (Clean & Compact) ── */}
      <main ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden relative h-screen">
        {/* ── Floating Liquid Glass Header ── */}
        <header className="flex items-center justify-between gap-2 px-4 sm:px-6 py-2.5 mx-3 sm:mx-5 mt-3 rounded-2xl bg-white/75 dark:bg-slate-900/65 backdrop-blur-xl saturate-150 border border-white/70 dark:border-white/10 shadow-[0_8px_30px_-8px_rgba(15,23,42,0.08),inset_0_1px_0_0_rgba(255,255,255,0.8)] dark:shadow-[0_8px_30px_-8px_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.08)] sticky top-3 z-40">
          <div className="flex items-center gap-2 min-w-0">
            <div className="md:hidden w-8 h-8 rounded-xl bg-white dark:bg-slate-900 shadow-xs border border-slate-200/60 dark:border-slate-800 flex items-center justify-center overflow-hidden shrink-0">
              <img src={logo} className="w-6 h-6 object-contain" alt="Logo" />
            </div>
            <div className="md:hidden flex flex-col items-start justify-center leading-none">
              <span className="font-black text-[15px] sm:text-base tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                PreScripto
              </span>
              <span className="text-[8px] font-black text-primary uppercase tracking-widest whitespace-nowrap mt-0.5">
                by Zevox
              </span>
            </div>
            
            <div className="hidden md:flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
                PreScripto
              </span>
              <span className="text-[9px] font-black uppercase tracking-wider text-primary bg-primary/10 border border-primary/20 px-1.5 py-0.5 rounded-md whitespace-nowrap leading-none inline-flex items-center">
                by Zevox
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Special Super Admin All Clinics Button (Header) */}
            {isSuperAdminDoctor && (
              <button
                onClick={() => navigate('/')}
                className="flex items-center justify-center gap-1.5 p-2 sm:px-3 sm:py-1.5 rounded-full bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-purple-500/10 hover:from-primary hover:to-purple-600 text-primary hover:text-white border border-primary/25 hover:border-transparent text-xs font-bold shadow-xs hover:shadow-md transition-all active:scale-95 group shrink-0"
                title="Super Admin: Return to All Clinics Dashboard & Add Clinic"
              >
                <Building2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-primary group-hover:text-white transition-colors" />
                <span className="hidden sm:inline font-bold">All Clinics</span>
                <span className="hidden sm:inline text-[10px] font-black px-1.5 py-0.5 rounded-full bg-primary/15 group-hover:bg-white/25 text-primary group-hover:text-white uppercase tracking-wider">
                  Admin
                </span>
              </button>
            )}

            <NotificationCenter />
            
            {/* Google-style Profile Avatar / Settings Button */}
            <button
              onClick={() => navigateTab('/profile')}
              className={cn(
                "relative flex items-center gap-2 p-1 sm:pr-3 rounded-full bg-white dark:bg-slate-900 border transition-all active:scale-95 group shadow-xs",
                location.pathname.endsWith('/profile')
                  ? "ring-2 ring-primary border-primary"
                  : "border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
              )}
              title={profile?.full_name ? `${profile.full_name} — Doctor Profile & Settings` : "Doctor Profile & Settings"}
            >
              <div className="relative w-8 h-8 sm:w-8.5 sm:h-8.5 rounded-full overflow-hidden shrink-0 border border-slate-200/80 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-center shadow-xs">
                <img 
                  src={(() => {
                    const url = profile?.avatar_url;
                    if (!url || typeof url !== 'string' || url.trim() === '') return '/prescripto/avatars/doctor_male_2.png';
                    const clean = url.trim();
                    if (clean.startsWith('http://') || clean.startsWith('https://') || clean.startsWith('data:')) return clean;
                    if (clean.startsWith('/prescripto/')) return clean;
                    if (clean.startsWith('/avatars/')) return `/prescripto${clean}`;
                    return `/prescripto/${clean.replace(/^\//, '')}`;
                  })()} 
                  alt={profile?.full_name || "Profile"} 
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = '/prescripto/avatars/doctor_male_2.png';
                  }}
                />
                <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-slate-900 shadow-xs z-20" />
              </div>

              <div className="hidden sm:flex flex-col text-left leading-none pr-0.5">
                <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate max-w-[130px]">
                  {profile?.full_name || 'My Profile'}
                </span>
                <span className="text-[9px] font-bold text-primary uppercase tracking-wider mt-0.5">
                  {roles.includes('owner') ? 'Clinic Owner' : roles.includes('doctor') ? 'Doctor' : roles[0] || 'Staff'}
                </span>
              </div>
            </button>
          </div>
        </header>

        {/* Page Content Container - Globally Uniform & Mobile-Optimized */}
        <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 md:px-8 py-4 sm:py-6 pb-36 md:pb-16 min-h-full">
          {clinic?.id && !billingLiveBannerDismissed && (
            <div className="mb-4 rounded-2xl border border-emerald-300/80 dark:border-emerald-700/60 bg-gradient-to-r from-emerald-50/95 via-teal-50/90 to-white/90 dark:from-emerald-950/50 dark:via-teal-950/40 dark:to-slate-900/70 backdrop-blur-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[9px] font-black uppercase tracking-wider">
                      Live Update
                    </span>
                    <p className="text-xs sm:text-sm font-black text-emerald-950 dark:text-emerald-100">
                      Billing is now Live! + Business Analytics
                    </p>
                  </div>
                  <p className="text-[11px] text-emerald-800/90 dark:text-emerald-200/80 font-medium mt-0.5">
                    Graduated from Beta: New Billing Dashboard &amp; Growth Analytics, CSV Export, unified Checkout Desk, 100% bill edit approvals &amp; ぴこ AI Clinical Dictionary for doctors&apos; doubts are now live.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {notifPermState === 'default' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleEnableOsAlertsFromBanner}
                    className="h-8 rounded-xl border-emerald-400/60 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/15 font-bold text-xs px-3 gap-1.5"
                  >
                    <BellRing className="w-3.5 h-3.5" /> Enable OS Alerts
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => navigate(getFullPath('/billing'))}
                  className="h-8 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5"
                >
                  Open Billing →
                </Button>
                <button
                  type="button"
                  onClick={dismissBillingLiveBanner}
                  aria-label="Dismiss billing live announcement"
                  className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {shouldPromptClinicEmail && (
            <div className="mb-4 rounded-2xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/40 backdrop-blur-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-100">
                    Add your Official Clinic Email
                  </p>
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80 font-medium">
                    Please add your clinic or owner&apos;s official email ID to receive welcome confirmation, renewal alerts &amp; monthly updates.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => navigate(getFullPath('/settings'))}
                  className="h-8 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs px-3.5"
                >
                  Add Email →
                </Button>
                <button
                  type="button"
                  onClick={() => setEmailBannerDismissed(true)}
                  aria-label="Dismiss email reminder"
                  className="p-1.5 rounded-lg text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {children}
        </div>
      </main>

      {/* ── Apple Liquid Glass Draggable Floating Dock (Mobile Only — Safe-Area Pinned for All Android/iOS) ── */}
      <motion.nav
        aria-label="Mobile Navigation"
        drag
        dragMomentum={false}
        dragElastic={0.06}
        dragConstraints={{
          left: -80,
          right: 80,
          top: typeof window !== 'undefined' ? -Math.max(180, window.innerHeight - 140) : -520,
          bottom: 0
        }}
        initial={false}
        animate={{ x: dockPos.x, y: dockPos.y }}
        whileDrag={{ scale: 1.04, cursor: "grabbing" }}
        onDragStart={() => setIsDraggingDock(true)}
        onDragEnd={(_e, info) => {
          setTimeout(() => setIsDraggingDock(false), 80);
          const newPos = clampDockPos({
            x: dockPos.x + info.offset.x,
            y: dockPos.y + info.offset.y
          });
          setDockPos(newPos);
          try {
            localStorage.setItem(DOCK_POS_KEY, JSON.stringify(newPos));
          } catch (e) {}
        }}
        className={cn(
          "md:!hidden fixed bottom-[max(0.85rem,env(safe-area-inset-bottom))] left-0 right-0 mx-auto z-[60] grid grid-cols-5 items-center w-[94vw] max-w-[400px] min-h-[62px] h-auto py-1.5 px-1.5 rounded-[2.25rem] bg-white/90 dark:bg-slate-950/90 backdrop-blur-2xl border border-white/70 dark:border-white/10 shadow-[0_12px_40px_rgba(0,0,0,0.18)] select-none touch-none cursor-grab transition-opacity duration-150",
          isMobileMenuOpen && "opacity-0 pointer-events-none"
        )}
      >
        {/* Drag Indicator Pill (Double-tap to reset center) */}
        <div
          onDoubleClick={resetDockPosition}
          className="absolute -top-1 left-1/2 -translate-x-1/2 w-7 h-1 rounded-full bg-slate-300 dark:bg-slate-700 opacity-60 hover:opacity-100 transition-opacity"
          title="Drag dock anywhere • Double-tap to reset position"
        />

          {mobileCoreTabs.map((item) => {
            const fullPath = getFullPath(item.path);
            const isActive = location.pathname === fullPath || (item.path === '/' && location.pathname.endsWith('/dashboard'));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  if (!isDraggingDock) navigateTab(item.path);
                }}
                className="w-full min-w-0 flex flex-col items-center justify-center py-1 px-0.5 select-none active:scale-90 transition-transform relative"
              >
                <div className={cn(
                  "w-6 h-6 flex items-center justify-center transition-all duration-150 shrink-0",
                  isActive ? "text-primary scale-110 drop-shadow-[0_0_8px_var(--accent-glow)]" : "text-slate-400 dark:text-slate-500"
                )}>
                  {item.icon}
                </div>
                <span className={cn(
                  "text-[10px] font-bold mt-0.5 leading-none transition-colors duration-150 truncate max-w-full",
                  isActive ? "text-slate-900 dark:text-white font-extrabold" : "text-slate-400 dark:text-slate-500"
                )}>
                  {item.label}
                </span>
                {isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1 shadow-[0_0_6px_var(--accent-glow)] shrink-0" />
                )}
              </button>
            );
          })}

          {/* 5th Tab: Hamburger / All Modules Launcher (No Box, Instant) */}
          <button
            type="button"
            onClick={() => {
              if (!isDraggingDock) setIsMobileMenuOpen(true);
            }}
            className="w-full min-w-0 flex flex-col items-center justify-center py-1 px-0.5 select-none active:scale-90 transition-transform relative"
          >
            <div className={cn(
              "w-6 h-6 flex items-center justify-center transition-all duration-150 shrink-0",
              isMobileMenuOpen ? "text-primary scale-110 drop-shadow-[0_0_8px_var(--accent-glow)]" : "text-slate-400 dark:text-slate-500"
            )}>
              <LayoutGrid className="w-5 h-5" />
            </div>
            <span className={cn(
              "text-[10px] font-bold mt-0.5 leading-none transition-colors duration-150 truncate max-w-full",
              isMobileMenuOpen ? "text-slate-900 dark:text-white font-extrabold" : "text-slate-400 dark:text-slate-500"
            )}>
              Menu
            </span>
            {isMobileMenuOpen && (
              <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1 shadow-[0_0_6px_var(--accent-glow)] shrink-0" />
            )}
          </button>
      </motion.nav>

      {/* ── Apple-Inspired Modernized "All Modules" Launcher Sheet (Zero-Scroll Compact) ── */}
      <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
        <SheetContent
          side="bottom"
          className="z-[70] p-0 border-0 bg-transparent shadow-none overflow-visible [&>button.absolute]:hidden"
          style={{ height: 'auto', maxHeight: '90dvh' }}
        >
          <SheetTitle className="sr-only">All Modules Launcher</SheetTitle>
          <SheetDescription className="sr-only">Access all clinic tools and pages</SheetDescription>
          <motion.div
            initial={{ y: "100%", opacity: 0.5, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: "100%", opacity: 0, scale: 0.97 }}
            transition={{ type: "spring", damping: 28, stiffness: 350 }}
            className="mx-3 mb-[max(0.75rem,env(safe-area-inset-bottom))] max-h-[85dvh] overflow-y-auto rounded-[2rem] border border-white/50 dark:border-white/10 shadow-[0_-15px_45px_rgba(0,0,0,0.35)] bg-white/95 dark:bg-slate-950/95 backdrop-blur-3xl"
          >
            {/* Grab Handle */}
            <div className="flex justify-center pt-2.5 pb-0.5">
              <div className="w-9 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            {/* Launcher Header - Compact with strictly ONE Close Button */}
            <div className="px-4 py-2.5 flex items-center justify-between border-b border-slate-200/50 dark:border-slate-800/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-primary to-purple-600 flex items-center justify-center text-white shadow-xs">
                  <Stethoscope className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">All Modules</h3>
                  <p className="text-[9px] text-primary font-bold uppercase tracking-wider">{profile?.full_name ?? 'Doctor'}</p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsMobileMenuOpen(false)}
                className="rounded-full w-7 h-7 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-75 transition-all text-slate-500 hover:text-slate-800 dark:hover:text-white"
                title="Close Menu"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>

            {/* Super Admin Special Button in Mobile Drawer */}
            {isSuperAdminDoctor && (
              <div className="px-3 pt-2">
                <button
                  onClick={() => {
                    navigate('/');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl bg-gradient-to-r from-blue-500/10 to-indigo-500/10 border border-primary/25 text-primary font-bold text-xs shadow-xs active:scale-95 transition-all"
                >
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-primary" />
                    <span>All Clinics / Add Clinic</span>
                  </div>
                  <span className="text-[9px] font-black uppercase bg-primary/15 px-2 py-0.5 rounded-full">
                    Super Admin
                  </span>
                </button>
              </div>
            )}

            {/* Compact Grid - 4 Columns, Compact Icons - 100% Fits with ZERO Scrolling */}
            <div className="px-3 py-2.5 grid grid-cols-4 gap-1.5 overflow-hidden">
              {visibleItems.map((item) => {
                const fullPath = getFullPath(item.path);
                const isActive = location.pathname === fullPath || (item.path === '/' && location.pathname.endsWith('/dashboard'));
                return (
                  <button
                    key={item.path}
                    onClick={() => handleMobileNav(item.path)}
                    className={cn(
                      "flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl transition-all select-none active:scale-90",
                      isActive
                        ? "bg-primary/10 border border-primary/25"
                        : "bg-slate-100/60 dark:bg-white/[0.04] border border-transparent hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                    )}
                  >
                    <div className={cn(
                      "w-8 h-8 rounded-xl flex items-center justify-center transition-transform shrink-0",
                      isActive
                        ? "bg-gradient-to-tr from-primary to-purple-600 text-white shadow-xs"
                        : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/50 dark:border-slate-700/50"
                    )}>
                      <div className="w-4 h-4">{item.icon}</div>
                    </div>
                    <span className={cn(
                      "text-[9px] font-bold text-center leading-tight truncate w-full",
                      isActive ? "text-primary font-black" : "text-slate-600 dark:text-slate-400"
                    )}>
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Apple-style Appearance Segment & Sign Out - Compact */}
            <div className="px-4 py-2.5 border-t border-slate-200/50 dark:border-slate-800/60 space-y-2 bg-slate-50/50 dark:bg-slate-950/50">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">Theme</span>
                <div className="flex bg-slate-200/70 dark:bg-slate-800/80 p-0.5 rounded-lg border border-black/5 dark:border-white/5">
                  {[
                    { v: 'light', label: 'Light', icon: <Sun className="w-3 h-3" /> },
                    { v: 'dark', label: 'Dark', icon: <Moon className="w-3 h-3" /> },
                    { v: 'system', label: 'Auto', icon: <Monitor className="w-3 h-3" /> },
                  ].map(({ v, label, icon }) => (
                    <button
                      key={v}
                      onClick={() => setTheme(v as any)}
                      className={cn(
                        "px-2.5 py-0.5 flex items-center gap-1 rounded-md transition-all text-[9px] font-bold active:scale-95",
                        theme === v
                          ? "bg-white dark:bg-slate-700 text-primary shadow-xs"
                          : "text-slate-500 dark:text-slate-400"
                      )}
                    >
                      {icon}
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <button
                onClick={signOut}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-500 font-bold text-xs uppercase tracking-wider border border-red-500/20 active:scale-95 transition-all"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </motion.div>
        </SheetContent>
      </Sheet>

      {/* ぴこ AI by Zevox — Visible to all plans; interactive AI unlocked on Pro Hospital */}
      <PrescriptoNova
        clinicId={clinic?.id}
        clinic={clinic}
        isUnlocked={isProFeatureUnlocked(clinic, roles)}
      />

      {/* First-Time v1.6.0 Release Tour Video */}
      <ReleaseVideoModal open={showReleaseVideo} onOpenChange={setShowReleaseVideo} />
    </div>
  );
}
