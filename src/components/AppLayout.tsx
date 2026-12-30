import { ReactNode, useState, useRef, useEffect } from 'react';
import { useAuth, AppRole } from '@/lib/auth';
import { useNavigate, useLocation, useParams, useNavigationType } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Stethoscope, ClipboardPlus, Printer, BarChart3, Users, LogOut, Home, Menu, HelpCircle, Sun, Moon, Monitor, ChevronDown, Info, Tv, User, LayoutGrid, Building2, Mail, Settings, X, Receipt, Calendar
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useTheme } from '@/components/ThemeProvider';
import logo from '@/assets/logo.png';
import { ZevoxLogo } from './ZevoxLogo';
import { motion, AnimatePresence } from 'framer-motion';
import NotificationCenter from './NotificationCenter';
import { PrescriptoPiko } from './piko/PrescriptoPiko';
import { useModalBackHandler, wasHandledByModalBack, clearModalHistoryMarker } from '@/lib/backNavigation';
import { isProFeatureUnlocked } from '@/lib/subscriptionService';
import { RubberBandContainer } from './RubberBandScroll';
import { ErrorBoundary } from './ErrorBoundary';
import ClinicVectorBackdrop from './ClinicVectorBackdrop';

interface NavItem {
  label: string;
  path: string;
  icon: ReactNode;
  roles: AppRole[];
}

const navItems: NavItem[] = [
  { label: 'Dashboard', path: '/', icon: <Home className="w-5 h-5" />, roles: ['doctor', 'superadmin', 'owner'] },
  { label: 'Appointments', path: '/appointments', icon: <Calendar className="w-5 h-5" />, roles: ['staff', 'doctor', 'superadmin', 'owner'] },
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
  const isSuperAdminDoctor = Boolean(
    user?.email?.toLowerCase() === 'doctor@clinic.com' || profile?.email?.toLowerCase() === 'doctor@clinic.com'
  );
  const { theme, setTheme } = useTheme();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const scrollRef = useRef<HTMLDivElement>(null);
  const navDirectionRef = useRef<'forward' | 'back' | 'tab'>('tab');
  const hasMountedRef = useRef(false);
  const [isSidebarExpanded, setIsSidebarExpanded] = useState(false);

  const enablePullToRefresh = /\/(dashboard|appointments|nurse|consultation|print|billing|patients|analytics)(\/|$)/i.test(
    location.pathname
  );
  const isConsultationRoute = /\/consultation(\/|$)/i.test(location.pathname);
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);
  const [emailBannerDismissed, setEmailBannerDismissed] = useState(false);

  const shouldPromptClinicEmail = Boolean(
    clinic?.id &&
    !clinic?.contact_email &&
    roles.includes('owner') &&
    !location.pathname.endsWith('/settings') &&
    !emailBannerDismissed
  );

  useEffect(() => {
    hasMountedRef.current = true;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    // Reset explicit direction after the route transition has mounted
    navDirectionRef.current = 'tab';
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
        // Capture the current URL BEFORE replaceState overwrites window.location.pathname
        const currentUrl = window.location.pathname + window.location.search;
        const fullDashboardUrl = `/prescripto/${slug}/dashboard`;
        window.history.replaceState({ isRoot: true }, '', fullDashboardUrl);
        window.history.pushState({ isTab: true }, '', currentUrl);
        sessionStorage.setItem(`prescripto_nav_root_${slug}`, 'true');
      }
    } catch (e) {
      // Safe fallback
    }
  }, [isCurrentlyDashboard, slug]);

  // Route chunks load on demand so mobile/iPad devices stay fast and responsive

  // Instagram-style Tab Navigation:
  // When switching between tabs on mobile, replace the current history entry
  // instead of continuously pushing each tab into the browser history stack.
  // This keeps the stack clean as [..., Dashboard, CurrentTab].
  // When Back is pressed from any tab, it pops directly to Dashboard!
  const navigateTab = (targetPath: string) => {
    const isSittingOnModalEntry = Boolean((window.history.state as { __prescriptoModalId?: string } | null)?.__prescriptoModalId);
    if (isSittingOnModalEntry) {
      // Clear marker synchronously so closing the drawer/modal won't fire an errant history.back()
      clearModalHistoryMarker();
    }
    if (isMobileMenuOpen) {
      setIsMobileMenuOpen(false);
    }

    const fullPath = getFullPath(targetPath);
    const isTargetDashboard = targetPath === '/' || fullPath === dashboardPath || fullPath.endsWith('/dashboard');
    navDirectionRef.current = isTargetDashboard && !isCurrentlyDashboard ? 'back' : isCurrentlyDashboard && !isTargetDashboard ? 'forward' : 'tab';

    // Always navigate explicitly to the requested destination — NEVER rely on window.history.back(),
    // which could jump to an unrelated previous page (e.g., Checkout Desk instead of Dashboard).
    if (isTargetDashboard) {
      navigate(dashboardPath, { replace: true });
    } else if (!isCurrentlyDashboard || isSittingOnModalEntry) {
      navigate(fullPath, { replace: true });
    } else {
      navigate(fullPath);
    }
  };

  // Ensure mobile drawer closes cleanly on Back press
  useModalBackHandler(isMobileMenuOpen, () => setIsMobileMenuOpen(false));

  // Instagram-style Back Button listener:
  // Catches Android back button, mobile browser back, or swipe gestures.
  // If an overlay/modal (like a prescription preview or menu sheet) was open, only that overlay closes.
  // Otherwise, whichever secondary page the user was on, pressing Back lands cleanly on Dashboard.
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      // 1. If a modal/overlay/menu handled this Back press, stay on the current page
      if (wasHandledByModalBack(event)) {
        return;
      }

      // 2. If mobile menu sheet was open, close it
      if (isMobileMenuOpenRef.current) {
        setIsMobileMenuOpen(false);
        return;
      }

      // 3. Always animate browser/hardware Back from the left.
      navDirectionRef.current = 'back';

      // Check the ACTUAL popped URL instead of the stale pre-render ref so we don't
      // fire a duplicate navigate() when the browser already popped onto Dashboard.
      const poppedPath = window.location.pathname;
      const alreadyAtDashboard =
        poppedPath === '/' ||
        poppedPath === `/prescripto${dashboardPath}` ||
        poppedPath.endsWith('/dashboard');

      if (!alreadyAtDashboard) {
        navigate(dashboardPath, { replace: true });
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [dashboardPath, navigate]);

  // Global shortcut: Ctrl+B (or Cmd+B) from anywhere jumps straight to Billing Ledger -> Billing Desk
  const navigateTabRef = useRef(navigateTab);
  navigateTabRef.current = navigateTab;
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        e.stopPropagation();
        navigateTabRef.current('/billing?tab=desk');
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onGlobalKeyDown, { capture: true });
  }, []);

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
    <div className="h-screen overflow-hidden flex skynex-mesh-bg font-jakarta-sans relative">
      <ClinicVectorBackdrop />
      {/* ── Desktop Floating Liquid Glass Sidebar ── */}
      <motion.aside
        initial={false}
        animate={{ width: isSidebarExpanded ? 250 : 84 }}
        transition={{ type: "spring", stiffness: 320, damping: 30 }}
        onMouseEnter={() => setIsSidebarExpanded(true)}
        onMouseLeave={() => setIsSidebarExpanded(false)}
        className="hidden md:flex flex-col bg-white/55 dark:bg-slate-900/55 backdrop-blur-2xl backdrop-saturate-200 sticky top-3 h-[calc(100vh-1.5rem)] my-3 ml-3 rounded-[28px] z-50 border border-slate-900/[0.06] dark:border-white/[0.04] shadow-[0_12px_40px_-10px_rgba(15,23,42,0.14)] dark:shadow-[0_12px_40px_-10px_rgba(0,0,0,0.65)] select-none overflow-hidden will-change-[width]"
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
                    <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20">
                      <ZevoxLogo size={11} showText={false} />
                      <span>by Zevox</span>
                    </span>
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
                  "w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl text-xs font-bold transition-all duration-200 relative z-10",
                  isActive ? "text-primary font-extrabold" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                {/* Active Highlight Pill */}
                {isActive && (
                  <motion.div
                    layoutId="sidebar-active"
                    className="absolute inset-0 bg-primary/[0.15] dark:bg-primary/25 border border-primary/25 backdrop-blur-xl shadow-[0_4px_14px_-4px_hsl(var(--primary)/0.25),inset_0_1px_0_rgba(255,255,255,0.65)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] rounded-2xl -z-10"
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
            <div className="pt-1.5 flex items-center justify-center gap-1.5">
              <span className="text-[9px] font-bold tracking-wider uppercase text-slate-400 dark:text-slate-500">
                A Product of
              </span>
              <ZevoxLogo size={13} />
            </div>
          )}
        </div>
      </motion.aside>

      {/* ── Main Viewport (Pinned Header + Independent Rubber-Band Scroll Area) ── */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden relative">
        {/* ── Floating Liquid Glass Header (Always Pinned) ── */}
        <header className="flex items-center justify-between gap-2 px-4 sm:px-6 py-2.5 mx-3 sm:mx-5 mt-3 rounded-2xl bg-white/55 dark:bg-slate-900/55 backdrop-blur-2xl backdrop-saturate-200 border border-slate-900/[0.06] dark:border-white/[0.04] shadow-[0_8px_30px_-8px_rgba(15,23,42,0.1)] dark:shadow-[0_8px_30px_-8px_rgba(0,0,0,0.55),inset_0_1px_0_0_rgba(255,255,255,0.1)] shrink-0 z-40">
          <div className="flex items-center gap-2 min-w-0">
            <div className="md:hidden w-8 h-8 rounded-xl bg-white dark:bg-slate-900 shadow-xs border border-slate-200/60 dark:border-slate-800 flex items-center justify-center overflow-hidden shrink-0">
              <img src={logo} className="w-6 h-6 object-contain" alt="Logo" />
            </div>
            <div className="md:hidden flex flex-col items-start justify-center leading-none">
              <span className="font-black text-[15px] sm:text-base tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                PreScripto
              </span>
              <span className="inline-flex items-center gap-1 text-[8px] font-black text-primary uppercase tracking-widest whitespace-nowrap mt-0.5">
                <ZevoxLogo size={10} showText={false} />
                <span>by Zevox</span>
              </span>
            </div>
            
            <div className="hidden md:flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
                PreScripto
              </span>
              <span className="text-[9px] font-black uppercase tracking-wider text-primary bg-primary/10 border border-primary/20 px-1.5 py-0.5 rounded-md whitespace-nowrap leading-none inline-flex items-center gap-1">
                <ZevoxLogo size={11} showText={false} />
                <span>by Zevox</span>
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
                <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-slate-900/[0.06] dark:border-slate-900 shadow-xs z-20" />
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

        {/* Page Content Scroll Container - Globally Uniform & Mobile-Optimized */}
        <div
          ref={scrollRef}
          className={cn(
            "flex-1 relative",
            isConsultationRoute
              ? "overflow-hidden flex flex-col min-h-0"
              : "overflow-y-auto overflow-x-hidden overscroll-y-contain"
          )}
        >
        <div
          className={cn(
            "w-full",
            isConsultationRoute
              ? "flex-1 min-h-0 flex flex-col overflow-hidden px-2 sm:px-3 md:pl-0 md:pr-5 pt-2 sm:pt-3 pb-1 md:pb-2"
              : "max-w-7xl mx-auto px-3.5 sm:px-6 md:px-8 py-4 sm:py-6 pb-36 md:pb-16"
          )}
        >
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
          {isConsultationRoute ? (
            <ErrorBoundary key={location.pathname} inline>
              <motion.div
                key={location.pathname}
                initial={
                  navDirectionRef.current === 'back' || (hasMountedRef.current && navigationType === 'POP')
                    ? { opacity: 0.25, x: -40 }
                    : navDirectionRef.current === 'forward'
                      ? { opacity: 0.25, x: 40 }
                      : { opacity: 0, y: 10 }
                }
                animate={{ opacity: 1, x: 0, y: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                style={{ willChange: 'transform, opacity' }}
                className="flex-1 min-h-0 h-full flex flex-col overflow-hidden"
              >
                {children}
              </motion.div>
            </ErrorBoundary>
          ) : (
            <RubberBandContainer scrollContainerRef={scrollRef} enablePullToRefresh={enablePullToRefresh}>
              <ErrorBoundary key={location.pathname} inline>
                <motion.div
                  key={location.pathname}
                  initial={
                    navDirectionRef.current === 'back' || (hasMountedRef.current && navigationType === 'POP')
                      ? { opacity: 0.25, x: -40 }
                      : navDirectionRef.current === 'forward'
                        ? { opacity: 0.25, x: 40 }
                        : { opacity: 0, y: 10 }
                  }
                  animate={{ opacity: 1, x: 0, y: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  style={{ willChange: 'transform, opacity' }}
                >
                  {children}
                </motion.div>
              </ErrorBoundary>
            </RubberBandContainer>
          )}
        </div>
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
          "md:!hidden fixed bottom-[max(0.85rem,env(safe-area-inset-bottom))] left-0 right-0 mx-auto z-[60] grid grid-cols-5 items-center w-[94vw] max-w-[400px] min-h-[62px] h-auto py-1.5 px-1.5 rounded-[2.25rem] bg-white/55 dark:bg-slate-900/55 backdrop-blur-2xl backdrop-saturate-200 border border-slate-900/[0.06] dark:border-white/[0.04] shadow-[0_14px_40px_-8px_rgba(15,23,42,0.22),inset_0_1.5px_1px_rgba(255,255,255,0.9),inset_0_-1px_1px_rgba(15,23,42,0.06)] dark:shadow-[0_14px_44px_-8px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.16)] select-none touch-none cursor-grab transition-opacity duration-150",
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
            const isActive = !isMobileMenuOpen && (location.pathname === fullPath || (item.path === '/' && location.pathname.endsWith('/dashboard')));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  if (!isDraggingDock) navigateTab(item.path);
                }}
                className="w-full min-w-0 flex flex-col items-center justify-center py-1 px-0.5 select-none active:scale-90 transition-transform relative outline-none focus:outline-none focus-visible:outline-none [-webkit-tap-highlight-color:transparent]"
              >
                {isActive && (
                  <motion.div
                    layoutId="mobile-dock-tab-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.75 }}
                    className="absolute inset-0.5 rounded-[1.5rem] bg-primary/14 dark:bg-primary/25 border border-primary/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] -z-10"
                  />
                )}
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

          {/* 5th Tab: Hamburger / All Modules Launcher */}
          <button
            type="button"
            onClick={() => {
              if (!isDraggingDock) setIsMobileMenuOpen(true);
            }}
            className="w-full min-w-0 flex flex-col items-center justify-center py-1 px-0.5 select-none active:scale-90 transition-transform relative outline-none focus:outline-none focus-visible:outline-none [-webkit-tap-highlight-color:transparent]"
          >
            {isMobileMenuOpen && (
              <motion.div
                layoutId="mobile-dock-tab-pill"
                transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.75 }}
                className="absolute inset-0.5 rounded-[1.5rem] bg-primary/14 dark:bg-primary/25 border border-primary/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] -z-10"
              />
            )}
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
          className="z-[70] p-0 border-0 bg-transparent shadow-none overflow-visible [&>button.absolute]:hidden data-[state=open]:duration-300 data-[state=closed]:duration-200"
          style={{ height: 'auto', maxHeight: '90dvh' }}
        >
          <SheetTitle className="sr-only">All Modules Launcher</SheetTitle>
          <SheetDescription className="sr-only">Access all clinic tools and pages</SheetDescription>
          <div
            className="mx-3 mb-[max(0.75rem,env(safe-area-inset-bottom))] max-h-[85dvh] overflow-y-auto rounded-[2rem] border border-slate-900/[0.06] dark:border-white/[0.04] shadow-[0_-15px_45px_rgba(15,23,42,0.22),inset_0_1.5px_1px_rgba(255,255,255,0.85)] dark:shadow-[0_-15px_45px_rgba(0,0,0,0.65)] bg-white/75 dark:bg-slate-900/70 backdrop-blur-2xl backdrop-saturate-200"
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
                  <p className="text-[9px] text-slate-600 dark:text-slate-300 font-bold uppercase tracking-wider">{profile?.full_name ?? 'Doctor'}</p>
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
                  className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.07] hover:bg-slate-900/[0.08] dark:hover:bg-white/[0.1] text-slate-900 dark:text-white font-bold text-xs active:scale-95 transition-all"
                >
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-primary" />
                    <span>All Clinics / Add Clinic</span>
                  </div>
                  <span className="text-[9px] font-black uppercase bg-primary text-white px-2 py-0.5 rounded-full shadow-xs">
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
                      "flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-2xl transition-all select-none active:scale-90",
                      isActive
                        ? "bg-primary/12 dark:bg-primary/20"
                        : "hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]"
                    )}
                  >
                    <div className={cn(
                      "w-9 h-9 rounded-2xl flex items-center justify-center transition-transform shrink-0",
                      isActive
                        ? "bg-primary/[0.16] dark:bg-primary/25 text-primary border border-primary/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] scale-105"
                        : "bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200"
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
          </div>
        </SheetContent>
      </Sheet>

      {/* ぴこ AI by Zevox — Visible to all plans; interactive AI unlocked on Pro Hospital */}
      <PrescriptoPiko
        clinicId={clinic?.id}
        clinic={clinic}
        isUnlocked={isProFeatureUnlocked(clinic, roles)}
      />
    </div>
  );
}
