import { createContext, useContext, useEffect, useState, ReactNode, useRef, useMemo, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User, Session } from '@supabase/supabase-js';
import { logSecurityEvent } from './security';
import { getPasswordPolicyError } from './passwordPolicy';

export type AppRole = 'doctor' | 'staff' | 'superadmin' | 'owner';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  roles: AppRole[];
  profile: { id?: string; full_name: string; clinic_id?: string; role?: string; is_superadmin?: boolean; avatar_url?: string; registration_id?: string; qualifications?: string; bio?: string; signature_data?: string; weak_password_flagged?: boolean; weak_password_deadline?: string | null; account_deactivated?: boolean } | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  hasRole: (role: AppRole) => boolean;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function getSafeStorageItem<T>(key: string, fallback: T): T {
  try {
    const saved = sessionStorage.getItem(key);
    if (!saved) return fallback;
    return JSON.parse(saved);
  } catch {
    return fallback;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [roles, setRoles] = useState<AppRole[]>(() => getSafeStorageItem<AppRole[]>('app_roles', []));
  const [profile, setProfile] = useState<{ id?: string; full_name: string; clinic_id?: string; role?: string; is_superadmin?: boolean; avatar_url?: string; registration_id?: string; qualifications?: string; bio?: string; signature_data?: string; weak_password_flagged?: boolean; weak_password_deadline?: string | null; account_deactivated?: boolean } | null>(() => 
    getSafeStorageItem<{ id?: string; full_name: string; clinic_id?: string; role?: string; is_superadmin?: boolean; avatar_url?: string; registration_id?: string; qualifications?: string; bio?: string; signature_data?: string; weak_password_flagged?: boolean; weak_password_deadline?: string | null; account_deactivated?: boolean } | null>('user_profile', null)
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedId = useRef<string | null>(null);
  const isFetching = useRef(false);
  const rolesCountRef = useRef(roles.length);
  rolesCountRef.current = roles.length;

  const fetchUserData = async (userId: string, force = false, background = false) => {
    if (!userId) {
      setLoading(false);
      return;
    }

    if (isFetching.current && !force) return;

    if (userId === lastFetchedId.current && rolesCountRef.current > 0 && !force) {
      setLoading(false);
      return;
    }

    isFetching.current = true;
    // Never show full-screen loading spinner during background token refreshes (prevents unmounting Consultation canvas)
    if (!background && rolesCountRef.current === 0) {
      setLoading(true);
    }
    setError(null);

    // Hard 6-second timeout promise to prevent infinite hanging
    const timeoutPromise = new Promise<{ isTimeout: true }>((resolve) => {
      setTimeout(() => resolve({ isTimeout: true }), 6000);
    });

    try {
      const fetchPromise = Promise.all([
        supabase.from('user_roles').select('role').eq('user_id', userId),
        supabase.from('profiles').select('id, full_name, is_superadmin, clinic_id, role, avatar_url, registration_id, qualifications, bio, signature_data, weak_password_flagged, weak_password_deadline, account_deactivated').eq('user_id', userId).maybeSingle(),
      ]);

      const raceResult = await Promise.race([fetchPromise, timeoutPromise]);

      if ('isTimeout' in raceResult) {
        console.warn('[Auth] Fetch user data timed out. Using fallback state.');
        if (rolesCountRef.current === 0) {
          setError('Connection timed out. Please check your network.');
        }
        return;
      }

      const [rolesRes, profileRes] = raceResult;

      if (rolesRes.error) throw rolesRes.error;

      const rolesFromDB = (rolesRes.data || []).map(r => r.role as AppRole);
      const profileData = profileRes.data || null;
      const isSuper = !!profileData?.is_superadmin;
      
      let newRoles: AppRole[] = isSuper ? [...rolesFromDB, 'superadmin' as AppRole] : rolesFromDB;
      
      // Fallback: If user_roles table didn't have rows, check role on profile table
      if (newRoles.length === 0 && profileData?.role) {
        newRoles = [profileData.role as AppRole];
      }

      setRoles(newRoles);
      setProfile(profileData);

      // Security: Update last activity non-blockingly (throttled to once per 30 mins to reduce DB writes)
      try {
        const lastPingKey = `prescripto_last_login_ping_${userId}`;
        const lastPing = Number(sessionStorage.getItem(lastPingKey) || '0');
        if (!lastPing || Date.now() - lastPing > 30 * 60 * 1000) {
          sessionStorage.setItem(lastPingKey, String(Date.now()));
          supabase.from('profiles')
            .update({ last_login_at: new Date().toISOString() })
            .eq('user_id', userId)
            .then()
            .catch(() => {});
        }
      } catch { /* ignore */ }

      try {
        sessionStorage.setItem('app_roles', JSON.stringify(newRoles));
        sessionStorage.setItem('user_profile', JSON.stringify(profileData));
      } catch {
        // Ignore storage write issues
      }

      lastFetchedId.current = userId;
    } catch (err: any) {
      console.error('[Auth] Error fetching user data:', err);
      if (rolesCountRef.current === 0) {
        const isNetworkError = err.message?.includes('fetch') || err.message?.includes('Network') || !navigator.onLine;
        setError(isNetworkError ? 'Network Connection Issue' : err.message || 'Failed to connect');
      }
    } finally {
      isFetching.current = false;
      setLoading(false);
    }
  };

  const refresh = async () => {
    if (user) {
      lastFetchedId.current = null;
      await fetchUserData(user.id, true);
    } else {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let lastResetAt = 0;
    const resetTimer = () => {
      const now = Date.now();
      // Throttle timer resets to max once per 5s (idle timeout is 1 hour)
      if (now - lastResetAt < 5000) return;
      lastResetAt = now;
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => signOut(), 3600000); // 1 hour
    };
    const events: (keyof DocumentEventMap)[] = ['mousedown', 'keydown', 'scroll', 'touchstart', 'pointerdown'];
    events.forEach(e => document.addEventListener(e, resetTimer, { passive: true }));
    resetTimer();
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      events.forEach(e => document.removeEventListener(e, resetTimer));
    };
  }, [user?.id]);

  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      // Global fallback safety timer (5s)
      const safetyTimer = setTimeout(() => {
        if (mounted) setLoading(false);
      }, 5000);

      try {
        const { data: { session: initialSession }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          console.warn('[Auth] Stale or invalid session detected:', sessionError.message);
          try {
            await supabase.auth.signOut({ scope: 'local' });
          } catch { /* ignore */ }
          if (mounted) setLoading(false);
          return;
        }
        if (mounted && initialSession) {
          setSession(initialSession);
          setUser(initialSession.user);
          await fetchUserData(initialSession.user.id);
        } else if (mounted) {
          setLoading(false);
        }
      } catch (err: any) {
        console.warn('[Auth] Initial session error:', err);
        if (err?.message?.includes('Refresh Token') || err?.status === 400) {
          try {
            await supabase.auth.signOut({ scope: 'local' });
          } catch { /* ignore */ }
        }
        if (mounted) setLoading(false);
      } finally {
        clearTimeout(safetyTimer);
      }

      const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, currentSession) => {
        if (!mounted) return;
        setSession(currentSession);
        const currentUser = currentSession?.user ?? null;
        setUser(currentUser);

        if (currentUser) {
          if (event === 'SIGNED_IN') {
             logSecurityEvent('LOGIN_SUCCESS', { method: 'password' }, undefined, currentUser.id);
             fetchUserData(currentUser.id, false, rolesCountRef.current > 0);
          } else if (event === 'TOKEN_REFRESHED') {
            fetchUserData(currentUser.id, false, true);
          }
        } else if (event === 'SIGNED_OUT') {
          logSecurityEvent('LOGOUT');
          setRoles([]);
          setProfile(null);
          setError(null);
          lastFetchedId.current = null;
          try {
            sessionStorage.clear();
          } catch { /* ignore */ }
          setLoading(false);
        }
      });
      return subscription;
    };

    const subPromise = initAuth();
    return () => {
      mounted = false;
      subPromise.then(sub => sub?.unsubscribe()).catch(() => {});
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    setLoading(true);
    
    // Check Rate Limit (DB call with 2s max timeout so slow DB never blocks user)
    try {
      const rateLimitPromise = supabase.rpc('check_rate_limit', {
        p_identifier: email,
        p_bucket: 'login',
        p_max_requests: 5,
        p_interval_seconds: 600
      });
      const timeoutPromise = new Promise<{ data: null, error: null }>((resolve) => setTimeout(() => resolve({ data: null, error: null }), 2000));
      const raceResult = await Promise.race([rateLimitPromise, timeoutPromise]);

      if (raceResult && (raceResult as any).data === false) {
        const limitErr = new Error('Too many login attempts. Please try again in 10 minutes.');
        logSecurityEvent('SUSPICIOUS_TRAFFIC', { reason: 'Brute Force Attempt Detected', email });
        setLoading(false);
        return { error: limitErr };
      }
    } catch {
      console.warn("Security rate-check bypassed to guarantee login access.");
    }

    try {
      const cleanLogin = email.trim().toLowerCase();
      const resolvedEmail = cleanLogin.includes('@') && cleanLogin.includes('.')
        ? cleanLogin
        : `${cleanLogin.replace(/@.*/, '')}@prescripto.app`;
      const loginPromise = supabase.auth.signInWithPassword({ email: resolvedEmail, password });
      // 25s timeout to allow Supabase free tier cold starts to wake up cleanly
      const loginTimeout = new Promise<{ data: any, error: any }>((_, reject) => 
        setTimeout(() => reject(new Error('Server is taking longer than expected to respond. Please check your connection and try again.')), 25000)
      );

      const result = await Promise.race([loginPromise, loginTimeout]);
      if (result.error) {
        logSecurityEvent('LOGIN_FAILURE', { email });
      } else if (getPasswordPolicyError(password)) {
        try {
          await (supabase as any).rpc('flag_weak_password');
          const signedInUserId = result.data?.user?.id;
          if (signedInUserId) {
            await fetchUserData(signedInUserId, true, true);
          }
        } catch (flagErr) {
          console.warn('[Auth] Weak password flag failed:', flagErr);
        }
      }
      return { error: result.error as Error | null };
    } catch (err: any) {
      console.error("[Auth] Login error:", err);
      return { error: err as Error };
    } finally {
      setLoading(false);
    }
  };

  const signOut = async () => {
    setLoading(true);
    try {
      await supabase.auth.signOut().catch(() => {});
    } finally {
      setUser(null);
      setSession(null);
      setRoles([]);
      setProfile(null);
      setError(null);
      lastFetchedId.current = null;
      try {
        sessionStorage.clear();
        localStorage.removeItem('supabase.auth.token');
        // Clear clinical drafts & AI session data from shared workstations on sign-out
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (
            k && (
              k.startsWith('draft_') ||
              k === 'active_consultation_id' ||
              k.startsWith('prescripto_piko_') ||
              k.startsWith('prescripto_clinic_address_') ||
              k.startsWith('prescripto_clinic_phone_')
            )
          ) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      } catch { /* ignore */ }
      setLoading(false);
    }
  };

  const hasRole = useCallback((role: AppRole) => roles.includes(role), [roles]);

  const contextValue = useMemo(
    () => ({ user, session, roles, profile, loading, error, signIn, signOut, hasRole, refresh }),
    [user, session, roles, profile, loading, error, hasRole]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}