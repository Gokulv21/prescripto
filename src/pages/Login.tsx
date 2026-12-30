import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import LegalModal, { type LegalDocType } from '@/components/LegalModal';
import ClinicVectorBackdrop from '@/components/ClinicVectorBackdrop';
import { ZevoxLogo } from '@/components/ZevoxLogo';
import logo from '@/assets/logo.png';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [website, setWebsite] = useState(''); // Honeypot field
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType>('privacy');
  const { signIn } = useAuth();
  const navigate = useNavigate();

  const openLegal = (doc: LegalDocType) => {
    setLegalDoc(doc);
    setLegalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (website) return; // Silent trap
    if (!email.trim() || !password.trim()) return;

    setLoading(true);
    const { error } = await signIn(email.trim(), password);
    setLoading(false);

    if (error) {
      const msg = String(error.message || '');
      if (msg.toLowerCase().includes('invalid login credentials')) {
        toast.error('Invalid credentials');
      } else {
        toast.error(msg || 'Invalid credentials');
      }
    } else {
      navigate('/');
    }
  };

  return (
    <div className="relative min-h-[100dvh] flex flex-col items-center justify-center px-5 py-6 overflow-hidden bg-gradient-to-br from-sky-50 via-indigo-50/75 to-emerald-50/75 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950/90 animate-in fade-in duration-500">
      <ClinicVectorBackdrop />

      <div className="relative z-10 w-full max-w-[340px] sm:max-w-[360px] flex flex-col items-center">
        <Card className="w-full rounded-[28px] border border-white/80 dark:border-white/10 bg-white/80 dark:bg-slate-900/80 backdrop-blur-2xl backdrop-saturate-200 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.16),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_24px_60px_-15px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] overflow-hidden">
          <CardHeader className="text-center space-y-2.5 pt-6 pb-4 px-6">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-white shadow-[0_4px_14px_rgba(15,23,42,0.08)] border border-slate-200/70 flex items-center justify-center overflow-hidden">
              <img src={logo} alt="PreScripto" className="w-8 h-8 object-contain" />
            </div>
            <CardTitle className="text-2xl font-heading font-bold tracking-tight text-slate-900 dark:text-white">
              Prescripto
            </CardTitle>
          </CardHeader>

          <CardContent className="pb-6 px-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="hidden" aria-hidden="true">
                <Input
                  id="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={e => setWebsite(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Username
                </Label>
                <Input
                  id="email"
                  type="text"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Enter username"
                  className="h-10 rounded-xl border-slate-900/[0.08] dark:border-white/10 bg-white/75 dark:bg-slate-800/70 focus-visible:ring-slate-400/30 text-sm"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Password
                  </Label>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!email.trim()) {
                        toast.error('Please enter your username/email first');
                        return;
                      }
                      const loadingToast = toast.loading('Sending request to administrator...');
                      try {
                        const { data: profile } = await supabase
                          .from('profiles')
                          .select('user_id, clinic_id, is_superadmin')
                          .eq('email', email.trim())
                          .maybeSingle();

                        if (!profile) {
                          toast.error('User not found');
                          return;
                        }

                        if (profile.is_superadmin) {
                          toast.error('System administrators must use platform secure recovery.');
                          return;
                        }

                        const { data: userRoles } = await supabase
                          .from('user_roles')
                          .select('role')
                          .eq('user_id', profile.user_id);

                        const rolesList = (userRoles || []).map(r => r.role);
                        let requesterRole = 'staff';
                        if (rolesList.includes('owner')) {
                          requesterRole = 'owner';
                        } else if (rolesList.includes('doctor')) {
                          requesterRole = 'doctor';
                        }

                        const { error: reqError } = await supabase
                          .from('password_reset_requests')
                          .insert({
                            user_id: profile.user_id,
                            clinic_id: profile.clinic_id,
                            email: email.trim(),
                            requester_role: requesterRole,
                            status: 'pending'
                          });

                        if (reqError) throw reqError;

                        if (requesterRole === 'owner') {
                          toast.success('Reset request sent to Super Administrator');
                        } else {
                          toast.success('Reset request sent to your clinic administrator');
                        }
                      } catch (err: any) {
                        toast.error(err.message || 'Failed to send request');
                      } finally {
                        toast.dismiss(loadingToast);
                      }
                    }}
                    className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    Forgot Password?
                  </button>
                </div>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-10 rounded-xl border-slate-900/[0.08] dark:border-white/10 bg-white/75 dark:bg-slate-800/70 focus-visible:ring-slate-400/30 text-sm"
                  required
                />
              </div>

              <div className="pt-1">
                <Button
                  type="submit"
                  variant="ghost"
                  className="w-full h-10 rounded-full font-semibold text-sm bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-900 dark:text-white border border-slate-900/10 dark:border-white/15 shadow-[0_4px_14px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-xl transition-all active:scale-[0.98]"
                  disabled={loading}
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  Sign In
                </Button>
              </div>

              <div className="pt-2 flex flex-col items-center gap-1.5 text-center border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  New clinic?{' '}
                  <Link
                    to="/pricing"
                    className="font-semibold text-slate-800 dark:text-slate-200 hover:underline"
                  >
                    Register
                  </Link>
                </p>
                <div className="flex items-center justify-center gap-3 text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                  <button
                    type="button"
                    onClick={() => openLegal('privacy')}
                    className="hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
                  >
                    Privacy
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => openLegal('terms')}
                    className="hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
                  >
                    Terms
                  </button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Below Box: Official Zevox Logo + Attribution */}
        <div className="mt-4 flex items-center justify-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>A product by</span>
          <ZevoxLogo size={18} />
        </div>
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

