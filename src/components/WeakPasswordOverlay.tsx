import { useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { getPasswordPolicyError } from '@/lib/passwordPolicy';
import PasswordRequirements from '@/components/PasswordRequirements';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { AlertTriangle, Eye, EyeOff, Loader2, LogOut, ShieldAlert } from 'lucide-react';

export default function WeakPasswordOverlay() {
  const { user, profile, refresh, signOut } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const daysLeft = useMemo(() => {
    const deadline = profile?.weak_password_deadline ? new Date(profile.weak_password_deadline).getTime() : NaN;
    if (!Number.isFinite(deadline)) return null;
    return Math.max(0, Math.ceil((deadline - Date.now()) / (24 * 60 * 60 * 1000)));
  }, [profile?.weak_password_deadline]);

  if (!user || !profile) return null;
  if (!profile.account_deactivated && !profile.weak_password_flagged) return null;

  if (profile.account_deactivated) {
    return (
      <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
        <Card role="alertdialog" aria-modal="true" className="w-full max-w-md rounded-3xl border border-red-200/60 dark:border-red-900/60 shadow-2xl">
          <CardHeader className="text-center space-y-3 pb-2">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-red-100 dark:bg-red-950/60 text-red-600 flex items-center justify-center">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <CardTitle className="text-xl font-black text-slate-900 dark:text-white">
              Account Deactivated
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              This account was deactivated because the password was not changed within 14 days.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All clinic and patient data are still stored safely and were not deleted. Contact your clinic owner to restore this account with a new password, or use Forgot Password on the login page.
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => void signOut()}
              className="w-full h-10 rounded-xl font-bold gap-2"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const policyError = getPasswordPolicyError(newPassword);
    if (policyError) {
      setErrorMsg(policyError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirm password do not match.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setErrorMsg(error.message || 'Could not update password. Please try again.');
        return;
      }
      toast.success('Password changed successfully');
      setNewPassword('');
      setConfirmPassword('');
      await refresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not update password. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4 overflow-y-auto">
      <Card
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="weak-password-title"
        className="w-full max-w-md rounded-3xl border border-amber-300/70 dark:border-amber-700/60 shadow-2xl my-auto"
      >
        <CardHeader className="space-y-3 pb-2">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <CardTitle id="weak-password-title" className="text-xl font-black text-center text-slate-900 dark:text-white">
            Change Your Password
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 p-3.5 text-xs text-amber-900 dark:text-amber-100 space-y-1.5">
            <p className="font-bold">
              Your current password is weak.
            </p>
            <p>
              Change it to a strong password now. If you do not change it within 14 days
              {daysLeft !== null ? ` (${daysLeft} day${daysLeft === 1 ? '' : 's'} left)` : ''},
              this account will be deactivated.
            </p>
            <p>
              Your clinic and patient data will not be deleted. You can restore the account later with a new password and all old data will still be available.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="weak-new-password" className="text-xs font-semibold">
                New Password
              </Label>
              <div className="relative">
                <Input
                  id="weak-new-password"
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  autoComplete="new-password"
                  className="h-10 rounded-xl pr-10 text-sm"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="weak-confirm-password" className="text-xs font-semibold">
                Confirm New Password
              </Label>
              <Input
                id="weak-confirm-password"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                autoComplete="new-password"
                className="h-10 rounded-xl text-sm"
                required
              />
            </div>

            <PasswordRequirements value={newPassword} showReuseWarning />

            {errorMsg && (
              <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                {errorMsg}
              </p>
            )}

            <Button
              type="submit"
              disabled={saving}
              className="w-full h-10 rounded-xl font-bold"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
              Update Password
            </Button>
          </form>

          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 py-1"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </CardContent>
      </Card>
    </div>
  );
}
