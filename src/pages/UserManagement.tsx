import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth, AppRole } from '@/lib/auth';
import { getPlanLimits, SUBSCRIPTION_PLANS } from '@/lib/subscriptionService';
import { useOutletContext } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ShredDelete } from '@/components/paper/ShredDelete';
import PaperButton from '@/components/paper/PaperButton';
import { toast } from 'sonner';
import { 
  Users, UserPlus, Trash2, Eye, EyeOff, Loader2, Shield, RefreshCw, 
  Stethoscope, ClipboardList, Crown, CheckCircle2, Sparkles, ShieldCheck, HeartHandshake, Check, AlertTriangle, RotateCcw
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import type { Clinic } from '@/types/clinic';
import { getPasswordPolicyError } from '@/lib/passwordPolicy';
import PasswordRequirements from '@/components/PasswordRequirements';
import userMgmtImg from '@/assets/UserMgmt.png';

interface ClinicUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  created_at?: string;
}

export default function UserManagement() {
  const { clinic } = useOutletContext<{ clinic: Clinic }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<string>('staff');
  const [showPassword, setShowPassword] = useState(false);
  const [users, setUsers] = useState<ClinicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<'all' | 'owner' | 'doctor' | 'staff'>('all');
  const [teamTab, setTeamTab] = useState<'active' | 'former'>('active');
  const [removeDialog, setRemoveDialog] = useState<{
    open: boolean;
    user: ClinicUser | null;
    processing: boolean;
  }>({ open: false, user: null, processing: false });

  // Dynamic page title
  useEffect(() => {
    document.title = `Team Management${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
    return () => { document.title = 'Prescripto'; };
  }, [clinic?.name]);

  const [refreshingUsers, setRefreshingUsers] = useState(false);

  const fetchUsers = async () => {
    try {
      const [{ data: profilesData, error: profError }] = await Promise.all([
        supabase.from('profiles').select('id, email, full_name, role, user_id').eq('clinic_id', clinic?.id)
      ]);

      if (profError) throw profError;

      const userIds = (profilesData || []).map(p => p.user_id || p.id).filter(Boolean);
      let roleMap: Record<string, string> = {};
      if (userIds.length > 0) {
        const { data: rolesData } = await supabase
          .from('user_roles')
          .select('user_id, role')
          .in('user_id', userIds);
        if (rolesData) {
          rolesData.forEach(r => { roleMap[r.user_id] = r.role; });
        }
      }

      const isSuperAdminAccount = (email?: string, role?: string) => {
        if (!email) return false;
        const clean = email.toLowerCase().trim();
        return clean === 'doctor@clinic.com' || role === 'superadmin';
      };

      const combined: ClinicUser[] = (profilesData || [])
        .map(p => {
          const profRole = p.role || '';
          const resolvedRole = profRole.startsWith('former_')
            ? profRole
            : (roleMap[p.user_id || p.id] || profRole);
          return {
            id: p.user_id || p.id,
            email: p.email || '',
            full_name: p.full_name || '',
            role: resolvedRole,
          };
        })
        .filter(u => !isSuperAdminAccount(u.email, u.role));

      setUsers(combined);
    } catch (err: any) {
      console.error(err);
      toast.error('Could not load team members');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (clinic?.id) {
      fetchUsers();
    }
  }, [clinic?.id]);

  const createUser = async () => {
    if (!email || !password || !fullName) {
      toast.error('Please fill all fields');
      return;
    }
    const passwordError = getPasswordPolicyError(password);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }

    const plan = String(clinic?.subscription_plan || 'pro');
    const limits = getPlanLimits(plan);
    const ownerCount = users.filter((u) => u.role === 'owner').length;
    const doctorCount = users.filter((u) => u.role === 'doctor').length;
    const staffCount = users.filter((u) => u.role === 'staff' || u.role === 'nurse').length;

    if (role === 'owner') {
      if (plan !== 'pro' && plan !== 'trial') {
        toast.error('Adding a Co-Owner is only available on the Pro Hospital plan.');
        return;
      }
      if (ownerCount >= limits.maxOwners) {
        toast.error(`Owner limit reached (${limits.maxOwners} max on ${plan.toUpperCase()} plan).`);
        return;
      }
    } else if (role === 'doctor' && doctorCount >= limits.maxDoctors) {
      toast.error(`Doctor limit reached (${limits.maxDoctors} max on ${plan.toUpperCase()} plan). Upgrade to add more.`);
      return;
    } else if (role === 'staff' && staffCount >= limits.maxStaff) {
      toast.error(`Staff limit reached (${limits.maxStaff} max on ${plan.toUpperCase()} plan). Upgrade to add more.`);
      return;
    }

    setCreating(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { full_name: fullName.trim() } }
      });
      if (error) throw error;
      if (!data.user) throw new Error('User creation failed');

      const { error: roleError } = await supabase.from('user_roles').insert({ user_id: data.user.id, role: role as AppRole });
      if (roleError) throw roleError;

      const { error: profileError } = await supabase.from('profiles').upsert({
        user_id: data.user.id,
        full_name: fullName.trim(),
        email: email.trim(),
        role: role as AppRole,
        clinic_id: clinic?.id
      }, { onConflict: 'user_id' });
      if (profileError) console.error("Profile Error:", profileError);

      toast.success(`${fullName} registered as ${role}`);
      setEmail(''); setPassword(''); setFullName('');
      fetchUsers();
    } catch (err: any) {
      if (err.message?.includes('already registered')) {
        toast.warning("User already exists. Check the list to Activate if they're missing a role.");
        fetchUsers();
      } else {
        toast.error(err.message);
      }
    } finally {
      setCreating(false);
    }
  };

  const assignMissingRole = async (userId: string, name: string) => {
    const t = toast.loading(`Assigning role to ${name}...`);
    try {
      const { error } = await supabase.from('user_roles').insert({ user_id: userId, role: 'staff' as AppRole });
      if (error) throw error;
      toast.success(`Role assigned to ${name}`);
      fetchUsers();
    } catch (err: any) {
      toast.error(`Error: ${err.message}`);
    } finally {
      toast.dismiss(t);
    }
  };

  const executeArchiveUser = async () => {
    const target = removeDialog.user;
    if (!target) return;

    setRemoveDialog(d => ({ ...d, processing: true }));
    const t = toast.loading(`Moving ${target.full_name || 'member'} to Former Staff...`);
    try {
      const baseRole = (target.role || 'staff').replace(/^former_/, '');
      const archivedRole = `former_${baseRole}`;

      // Revoke active login role while preserving profile & all historical prescriptions/visits
      const { error: roleError } = await supabase.from('user_roles').delete().eq('user_id', target.id);
      if (roleError) throw roleError;

      const { error: profileError } = await supabase
        .from('profiles')
        .update({ role: archivedRole })
        .eq('user_id', target.id);
      if (profileError) throw profileError;

      toast.success(`${target.full_name || 'Member'} moved to Former Staff. Historical records preserved.`);
      setRemoveDialog({ open: false, user: null, processing: false });
      fetchUsers();
    } catch (err: any) {
      toast.error(`Failed: ${err.message}`);
      setRemoveDialog(d => ({ ...d, processing: false }));
    } finally {
      toast.dismiss(t);
    }
  };

  const handleRestoreFormerUser = async (u: ClinicUser) => {
    const restoredRole = (u.role.replace(/^former_/, '') || 'staff') as AppRole;
    const t = toast.loading(`Restoring ${u.full_name || 'member'} to Active Team...`);
    try {
      const { error: roleError } = await supabase
        .from('user_roles')
        .upsert({ user_id: u.id, role: restoredRole }, { onConflict: 'user_id,role' });
      if (roleError) throw roleError;

      const { error: profileError } = await supabase
        .from('profiles')
        .update({ role: restoredRole })
        .eq('user_id', u.id);
      if (profileError) throw profileError;

      toast.success(`${u.full_name || 'Member'} restored to Active Team!`);
      fetchUsers();
    } catch (err: any) {
      toast.error(`Failed to restore: ${err.message}`);
    } finally {
      toast.dismiss(t);
    }
  };

  const roleConfig: Record<string, { label: string; icon: any; color: string; bg: string; border: string }> = {
    owner: { label: 'Owner', icon: Crown, color: 'text-amber-600', bg: 'bg-amber-50 dark:bg-amber-950/30', border: 'border-amber-200 dark:border-amber-800/50' },
    doctor: { label: 'Doctor', icon: Stethoscope, color: 'text-blue-600', bg: 'bg-blue-50 dark:bg-blue-950/30', border: 'border-blue-200 dark:border-blue-800/50' },
    staff: { label: 'Staff', icon: ClipboardList, color: 'text-emerald-600', bg: 'bg-emerald-50 dark:bg-emerald-950/30', border: 'border-emerald-200 dark:border-emerald-800/50' },
  };

  const getRoleConfig = (r: string) => {
    if (r.startsWith('former_')) {
      const prev = r.replace(/^former_/, '');
      const prevLabel = prev.charAt(0).toUpperCase() + prev.slice(1);
      return {
        label: `Former ${prevLabel}`,
        icon: Users,
        color: 'text-slate-500',
        bg: 'bg-slate-100 dark:bg-slate-800',
        border: 'border-slate-200 dark:border-slate-700',
      };
    }
    return roleConfig[r] || { label: r, icon: Users, color: 'text-slate-500', bg: 'bg-slate-50', border: 'border-slate-200' };
  };

  const activeUsers = users.filter(u => !u.role.startsWith('former_'));
  const formerUsers = users.filter(u => u.role.startsWith('former_'));

  const filteredUsers = teamTab === 'former'
    ? formerUsers
    : (selectedRoleFilter === 'all' ? activeUsers : activeUsers.filter(u => u.role === selectedRoleFilter));

  const ownerCount = activeUsers.filter(u => u.role === 'owner').length;
  const doctorCount = activeUsers.filter(u => u.role === 'doctor').length;
  const staffCount = activeUsers.filter(u => u.role === 'staff' || u.role === 'nurse').length;

  const currentPlan = String(clinic?.subscription_plan || 'pro').toLowerCase();
  const planLimits = getPlanLimits(currentPlan);
  const currentPlanDef = SUBSCRIPTION_PLANS.find((p) => p.id === currentPlan);
  const planLabel = currentPlanDef?.name || (currentPlan === 'trial' ? 'Free Trial' : 'Pro Hospital');

  const isSelectedRoleAtLimit =
    (role === 'owner' && ((currentPlan !== 'pro' && currentPlan !== 'trial') || ownerCount >= planLimits.maxOwners)) ||
    (role === 'doctor' && doctorCount >= planLimits.maxDoctors) ||
    (role === 'staff' && staffCount >= planLimits.maxStaff);

  return (
    <div className="w-full space-y-6 sm:space-y-8 font-jakarta-sans">
      
      {/* Page Header (Minimal & Professional matching Settings alignment) */}
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-slate-200/80 dark:border-slate-800">
        <div className="space-y-2 max-w-xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 text-[10px] font-black uppercase tracking-widest border border-blue-100 dark:border-blue-800">
            <Sparkles className="w-3.5 h-3.5" /> Clinic Administration
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-800 dark:text-slate-100">
              Team & Access Control
            </h1>
            <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground bg-white/90 dark:bg-slate-900/90 px-3 py-1 rounded-full border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>Clinic: <b>{clinic?.name || 'Clinic'}</b></span>
            </div>
          </div>
          <p className="text-muted-foreground text-xs sm:text-sm font-medium leading-relaxed">
            Register practitioners, assign role-based clinical privileges, and manage authenticated team members for {clinic?.name || 'your clinic'}.
          </p>
        </div>

        {/* Transparent User Management Image Common at Top matching Settings */}
        <div className="flex justify-center md:justify-end shrink-0">
          <img 
            src={userMgmtImg} 
            alt="Team Management" 
            className="h-28 sm:h-36 md:h-44 lg:h-48 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
          />
        </div>
      </motion.div>

      {/* Main 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        
        {/* Left Column: Form & Staff List (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          {/* Create Form Card */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="relative overflow-hidden rounded-[26px] border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]"
          >
            <div className="h-1.5 w-full bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600" />
            
            <div className="p-6 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-black text-base text-slate-900 dark:text-white">Register Staff Account</h2>
                    <p className="text-xs text-slate-400 font-medium">New member receives immediate credentials to access this clinic</p>
                  </div>
                </div>
                <Badge className="bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-black uppercase tracking-wider px-2.5 py-1">
                  {planLabel} · {planLimits.maxOwners} Owner{planLimits.maxOwners > 1 ? 's' : ''} · {planLimits.maxDoctors} Doctors · {planLimits.maxStaff} Staff
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Full Name */}
                <div className="sm:col-span-2 space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Full Name</Label>
                  <Input
                    value={fullName}
                    onChange={e => setFullName(e.target.value)}
                    placeholder="e.g. Dr. John Doe or Nurse Mary"
                    className="h-11 rounded-xl font-bold bg-slate-50/50 dark:bg-slate-800/40"
                  />
                </div>

                {/* Email */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Username (Email)</Label>
                  <Input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="staff@clinic.com"
                    className="h-11 rounded-xl font-medium bg-slate-50/50 dark:bg-slate-800/40"
                  />
                </div>

                {/* Password */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Initial Password</Label>
                  <div className="relative">
                    <Input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="Enter initial password"
                      className="h-11 rounded-xl font-medium bg-slate-50/50 dark:bg-slate-800/40 pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(v => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                      tabIndex={-1}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <PasswordRequirements value={password} className="mt-2" />
                </div>

                {/* Role Selection */}
                <div className="sm:col-span-2 space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Assigned Privilege Role</Label>
                  <Select value={role} onValueChange={setRole}>
                    <SelectTrigger className="h-11 rounded-xl font-bold bg-slate-50/50 dark:bg-slate-800/40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl border-border shadow-xl">
                      {(clinic?.subscription_plan === 'pro' || clinic?.subscription_plan === 'trial') && (
                        <SelectItem value="owner" className="rounded-lg">
                          <div className="flex items-center gap-2">
                            <Crown className="w-3.5 h-3.5 text-amber-500" />
                            <span>Co-Owner <span className="text-muted-foreground font-normal text-xs">({ownerCount}/{planLimits.maxOwners} used · Pro Plan)</span></span>
                          </div>
                        </SelectItem>
                      )}
                      <SelectItem value="doctor" className="rounded-lg">
                        <div className="flex items-center gap-2">
                          <Stethoscope className="w-3.5 h-3.5 text-blue-500" />
                          <span>Doctor <span className="text-muted-foreground font-normal text-xs">({doctorCount}/{planLimits.maxDoctors} used · {planLabel})</span></span>
                        </div>
                      </SelectItem>
                      <SelectItem value="staff" className="rounded-lg">
                        <div className="flex items-center gap-2">
                          <ClipboardList className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Clinic Staff <span className="text-muted-foreground font-normal text-xs">({staffCount}/{planLimits.maxStaff} used · {planLabel})</span></span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {isSelectedRoleAtLimit && (
                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200 text-xs font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>
                    {role === 'doctor'
                      ? `Doctor quota reached (${doctorCount}/${planLimits.maxDoctors} on ${planLabel}). Upgrade your plan in Settings → Subscription to add more doctors.`
                      : role === 'staff'
                        ? `Staff quota reached (${staffCount}/${planLimits.maxStaff} on ${planLabel}). Upgrade your plan in Settings → Subscription to add more staff.`
                        : `Owner quota reached (${ownerCount}/${planLimits.maxOwners} on ${planLabel}). Upgrade to Pro Hospital to add a Co-Owner.`}
                  </span>
                </div>
              )}

              <PaperButton
                onClick={createUser}
                loading={creating}
                icon={<UserPlus className="w-4 h-4" />}
                disabled={isSelectedRoleAtLimit}
                className="w-full h-11 font-extrabold text-xs uppercase tracking-wider"
              >
                {isSelectedRoleAtLimit ? 'Plan Limit Reached — Upgrade to Add More' : 'Register Team Member'}
              </PaperButton>
            </div>
          </motion.div>

          {/* Staff List Card */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.1 }}
            className="rounded-[26px] border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)] overflow-hidden"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600">
                  <Shield className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-black text-sm text-slate-900 dark:text-white">Active Team Members</h2>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{users.length} registered account{users.length !== 1 ? 's' : ''}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Active Team vs Former Staff Switcher */}
                <div className="flex items-center bg-slate-900/[0.06] dark:bg-white/[0.08] p-1 rounded-full border border-slate-900/[0.05] dark:border-white/[0.08] text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setTeamTab('active')}
                    className={cn(
                      "px-2.5 py-1 rounded-lg uppercase tracking-wider transition-all",
                      teamTab === 'active'
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-black rounded-full shadow-xs"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    )}
                  >
                    Active ({activeUsers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTeamTab('former')}
                    className={cn(
                      "px-2.5 py-1 rounded-lg uppercase tracking-wider transition-all",
                      teamTab === 'former'
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-black rounded-full shadow-xs"
                        : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    )}
                  >
                    Former Staff ({formerUsers.length})
                  </button>
                </div>

                {/* Role quick filter pills (Active Tab Only) */}
                {teamTab === 'active' && (
                  <div className="flex items-center bg-slate-900/[0.06] dark:bg-white/[0.08] p-1 rounded-full border border-slate-900/[0.05] dark:border-white/[0.08] text-[10px] font-bold">
                    {(['all', 'owner', 'doctor', 'staff'] as const).map(tab => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setSelectedRoleFilter(tab)}
                        className={cn(
                          "px-2.5 py-1 rounded-lg uppercase tracking-wider transition-all",
                          selectedRoleFilter === tab 
                            ? "bg-blue-600 text-white font-black shadow-xs" 
                            : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        )}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async (e) => {
                    e.currentTarget.blur();
                    if (refreshingUsers) return;
                    setRefreshingUsers(true);
                    try {
                      await Promise.all([
                        fetchUsers(),
                        new Promise(resolve => setTimeout(resolve, 450)),
                      ]);
                    } finally {
                      setRefreshingUsers(false);
                    }
                  }}
                  className={cn(
                    "h-8 w-8 p-0 rounded-xl transition-all duration-200 active:scale-95",
                    refreshingUsers
                      ? "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
                      : "text-slate-600 dark:text-slate-300 hover:bg-muted/80 hover:text-foreground"
                  )}
                  title="Refresh List"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5", refreshingUsers && "animate-spin")} />
                </Button>
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              <AnimatePresence>
                {filteredUsers.map((u, i) => {
                  const rc = getRoleConfig(u.role);
                  const RoleIcon = rc.icon;
                  return (
                    <motion.div
                      key={u.id || i}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 8 }}
                      transition={{ delay: i * 0.03 }}
                      className="flex items-center justify-between px-6 py-4 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors group"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        {/* Avatar */}
                        <div className={cn('w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border shadow-xs', rc.bg, rc.border)}>
                          <RoleIcon className={cn('w-4.5 h-4.5', rc.color)} />
                        </div>
                        <div className="min-w-0">
                          <p className="font-black text-sm text-slate-900 dark:text-white truncate">{u.full_name || 'Staff Member'}</p>
                          <p className="text-xs text-slate-400 font-medium truncate">{u.email || 'No email'}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 ml-3">
                        {u.role ? (
                          <span className={cn('text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full border', rc.bg, rc.color, rc.border)}>
                            {rc.label}
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            className="h-7 px-3 text-[10px] font-black uppercase tracking-wider bg-amber-500 hover:bg-amber-600 text-white rounded-full animate-pulse"
                            onClick={() => assignMissingRole(u.id, u.full_name)}
                          >
                            <CheckCircle2 className="w-3 h-3 mr-1" />Activate
                          </Button>
                        )}
                        {teamTab === 'former' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 rounded-xl text-[10px] font-black text-emerald-600 border-emerald-200 hover:bg-emerald-50 gap-1"
                            onClick={() => handleRestoreFormerUser(u)}
                            title="Restore to Active Team"
                          >
                            <RotateCcw className="w-3 h-3" /> Restore
                          </Button>
                        ) : (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 sm:opacity-0 sm:group-hover:opacity-100 transition-all"
                            onClick={() => setRemoveDialog({ open: true, user: u, processing: false })}
                            title="Move to Former Staff"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>

              {filteredUsers.length === 0 && (
                <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-2">
                  <Users className="w-8 h-8 opacity-30" />
                  <p className="text-sm font-bold opacity-60">No members matching filter</p>
                  <p className="text-xs opacity-40">Register a new staff account or switch the role filter above.</p>
                </div>
              )}
            </div>
          </motion.div>
        </div>

        {/* Right Column: Role Privileges & Staff Governance Guide (5 cols) */}
        <div className="lg:col-span-5 sticky top-20 space-y-6">
          <div className="rounded-[26px] border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 p-6 sm:p-7 shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)] space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-black text-base text-slate-900 dark:text-white">
                    Access Control & Roles
                  </h3>
                  <p className="text-xs text-slate-400 font-medium">Granular permissions by staff role</p>
                </div>
              </div>
              <Badge variant="outline" className="text-[10px] uppercase font-black px-2.5 py-0.5 rounded-full text-indigo-600 border-indigo-200">
                RBAC Active
              </Badge>
            </div>

            {/* Role Explanations */}
            <div className="space-y-3">
                {/* Owner */}
                <div className="p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-amber-500 text-white shrink-0 mt-0.5 shadow-xs">
                    <Crown className="w-3.5 h-3.5" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-black text-xs text-amber-900 dark:text-amber-200">Clinic Owner</span>
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 uppercase">Admin</span>
                    </div>
                    <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 font-medium leading-relaxed">
                      Full control over Clinic Information, Official Branding, Prescription Presets, and Staff Invitations.
                    </p>
                  </div>
                </div>

                {/* Doctor */}
                <div className="p-3.5 rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-blue-600 text-white shrink-0 mt-0.5 shadow-xs">
                    <Stethoscope className="w-3.5 h-3.5" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-black text-xs text-blue-900 dark:text-blue-200">Doctor on Duty</span>
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 uppercase">Clinical</span>
                    </div>
                    <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80 font-medium leading-relaxed">
                      Consultation pad, digital & stylus prescriptions, patient vitals review, and personal digital signature.
                    </p>
                  </div>
                </div>

                {/* Staff */}
                <div className="p-3.5 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-900/40 flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-emerald-600 text-white shrink-0 mt-0.5 shadow-xs">
                    <ClipboardList className="w-3.5 h-3.5" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-black text-xs text-emerald-900 dark:text-emerald-200">Clinic Staff / Nurse</span>
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 uppercase">Operational</span>
                    </div>
                    <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 font-medium leading-relaxed">
                      Patient intake, token issuance, recording vital signs (BP, Pulse, SpO2, Temp), and print queue execution.
                    </p>
                  </div>
                </div>
              </div>

              {/* Quick Count Stats Bar with Plan Quotas */}
              <div className="pt-3 space-y-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    {planLabel} Quota
                  </span>
                  <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                    {currentPlan === 'pro' ? 'Max 2 Owners' : '1 Owner Max'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Owners</p>
                    <p className="text-base font-black text-slate-900 dark:text-white">
                      {ownerCount}<span className="text-xs font-bold text-slate-400">/{planLimits.maxOwners}</span>
                    </p>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Doctors</p>
                    <p className="text-base font-black text-slate-900 dark:text-white">
                      {doctorCount}<span className="text-xs font-bold text-slate-400">/{planLimits.maxDoctors}</span>
                    </p>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Staff</p>
                    <p className="text-base font-black text-slate-900 dark:text-white">
                      {staffCount}<span className="text-xs font-bold text-slate-400">/{planLimits.maxStaff}</span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
        </div>

      </div>

      {/* Hold-to-Remove Staff Confirmation Dialog (Preserves Historical Data) */}
      <Dialog
        open={removeDialog.open}
        onOpenChange={(open) =>
          !removeDialog.processing && setRemoveDialog((d) => ({ ...d, open }))
        }
      >
        <DialogContent className="sm:max-w-md rounded-3xl p-6">
          <DialogHeader className="space-y-2">
            <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-600 flex items-center justify-center">
              <Trash2 className="w-5 h-5" />
            </div>
            <DialogTitle className="text-lg font-black text-foreground">
              Move &quot;{removeDialog.user?.full_name || 'Member'}&quot; to Former Staff?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              This will immediately revoke their login access to {clinic?.name || 'this clinic'}, while preserving all their past consultations, prescriptions, and clinical records under <strong>Former Staff</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="py-2">
            <ShredDelete
              loading={removeDialog.processing}
              durationMs={1500}
              idleLabel="Hold 1.5s to Move to Former Staff"
              holdingLabel="Moving to Former Staff..."
              onConfirm={executeArchiveUser}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={removeDialog.processing}
              onClick={() => setRemoveDialog((d) => ({ ...d, open: false }))}
              className="w-full rounded-xl font-bold text-xs"
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
