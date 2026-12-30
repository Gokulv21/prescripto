import { useState, useEffect, useRef, useDeferredValue } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { useParams, useOutletContext, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { SwipeableTabContent } from '@/components/ui/swipeable-tabs';
import { toast } from 'sonner';
import QRCode from 'qrcode';
import { 
  Building2, Camera, Trash2, Loader2, Sparkles, Sliders, Stamp, 
  FileText, Check, Palette, Pipette, Eye, ArrowRight, ShieldCheck, Lock, Info, LayoutTemplate,
  CheckCircle2, Stethoscope, ExternalLink, Settings, Shield, ChevronRight, Sun, Moon, Monitor, Wrench, Receipt, CreditCard, QrCode, Download, Globe, LayoutGrid, RotateCcw
} from 'lucide-react';
import BillingSettingsTab from '@/components/billing/BillingSettingsTab';
import SubscriptionCheckoutModal from '@/components/SubscriptionCheckoutModal';
import { getSubscriptionSnapshot, SUBSCRIPTION_PLANS, LIVE_PAYMENTS_ENABLED } from '@/lib/subscriptionService';
import {
  getNotificationPermissionState,
  requestPwaNotificationPermission,
  triggerNativePwaNotification,
  isPushEnabledForUser,
  setPushEnabledForUser,
  isSoundEnabledForUser,
  setSoundEnabledForUser,
} from '@/lib/pwaNotifications';
import { BellRing, Tv } from 'lucide-react';
import { speakTvPatientCall, type TvVoiceMode } from '@/lib/voiceRecognition';
import {
  sendClinicWelcomeEmail,
  isEmailJsConfigured,
} from '@/lib/emailjsService';
import { cn, isDigitalSignatureEnabled, normalizeWebsiteUrl } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import type { Clinic } from '@/types/clinic';
import PrescriptionTemplate from '@/components/PrescriptionTemplate';
import {
  getClinicLogoTargets,
  setClinicLogoTargets,
  validateLogoFile,
  validateExistingLogoUrl,
  validateWatermarkFile,
  validateExistingWatermarkUrl,
  type ClinicLogoTargets,
} from '@/lib/clinicLogo';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
  DialogDescription, DialogFooter
} from '@/components/ui/dialog';
import settingsImg from '@/assets/Settings.png';
import { useTheme, ACCENT_OPTIONS, AccentColor, hexToRgb, rgbToHex } from '@/components/ThemeProvider';
import {
  QUICK_ACTION_CATALOG,
  DEFAULT_QUICK_ACTION_IDS,
  getSavedQuickActionIds,
  saveQuickActionIds,
  type QuickActionId,
} from '@/lib/quickActions';

const TEMPLATE_PRESETS = [
  {
    id: 'classic',
    name: 'Classic Clinical',
    description: 'Clean medical layout with split doctor/clinic header and right-hand vital stats bar',
    badge: 'Standard Default'
  },
  {
    id: 'modern',
    name: 'Modern Hospital',
    description: 'Vibrant branding header with prominent colored accents and streamlined layout',
    badge: 'Popular'
  },
  {
    id: 'minimal',
    name: 'Compact Minimal',
    description: 'Minimalist whitespace with maximum writing and medicine prescription area',
    badge: 'Paper Saver'
  }
];

const PRESET_COLORS = [
  { name: 'Royal Purple', hex: '#7d326c' },
  { name: 'Clinical Blue', hex: '#2563eb' },
  { name: 'Emerald Health', hex: '#059669' },
  { name: 'Indigo Dark', hex: '#4f46e5' },
  { name: 'Crimson Rose', hex: '#e11d48' },
  { name: 'Slate Onyx', hex: '#0f172a' }
];

export default function ClinicSettings() {
  const { user, profile, roles, hasRole, refresh: refreshAuth } = useAuth();
  const { slug } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { clinic } = useOutletContext<{ clinic: Clinic }>();

  // STRICT OWNER PERMISSION: Only the recorded owner of this specific clinic can edit clinic info & templates
  const isClinicOwner = Boolean(
    clinic?.id && user?.id && clinic.owner_id === user.id
  );

  // Device theme & appearance state
  const { theme, setTheme, accent, setAccent, customColor, setCustomColor } = useTheme();
  const currentRgb = hexToRgb(customColor || '#2563eb');

  const updateRgbChannel = (channel: 'r' | 'g' | 'b', rawValue: string) => {
    const parsed = Number.parseInt(rawValue, 10);
    const channelValue = Number.isFinite(parsed) ? Math.max(0, Math.min(255, parsed)) : 0;
    setCustomColor(rgbToHex(
      channel === 'r' ? channelValue : currentRgb.r,
      channel === 'g' ? channelValue : currentRgb.g,
      channel === 'b' ? channelValue : currentRgb.b,
    ));
    setAccent('custom');
  };

  // Sub-Navigation Tabs: dedicated clinic, billing, & device settings sections
  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'clinic_info' | 'prescriptions' | 'billing' | 'subscription' | 'themes'>(
    initialTabParam === 'preferences' || initialTabParam === 'themes' ? 'themes' : 'clinic_info'
  );

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'preferences' || tabParam === 'themes') {
      setActiveTab('themes');
    }
  }, [searchParams]);

  // Customizable Dashboard Quick Actions
  const [selectedQuickActions, setSelectedQuickActions] = useState<QuickActionId[]>(() =>
    getSavedQuickActionIds(clinic?.id, user?.id)
  );

  useEffect(() => {
    setSelectedQuickActions(getSavedQuickActionIds(clinic?.id, user?.id));
  }, [clinic?.id, user?.id]);

  const handleToggleQuickAction = (id: QuickActionId) => {
    setSelectedQuickActions((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSaveQuickActions = () => {
    saveQuickActionIds(selectedQuickActions, clinic?.id, user?.id);
    toast.success('Dashboard quick actions saved!');
  };

  const handleResetQuickActions = () => {
    setSelectedQuickActions(DEFAULT_QUICK_ACTION_IDS);
    saveQuickActionIds(DEFAULT_QUICK_ACTION_IDS, clinic?.id, user?.id);
    toast.success('Dashboard quick actions reset to defaults');
  };
  const [clinicBookingQrUrl, setClinicBookingQrUrl] = useState('');
  const [noWebsiteDialogOpen, setNoWebsiteDialogOpen] = useState(false);
  const [clinicWebsite, setClinicWebsite] = useState(
    clinic?.website_url ||
    (clinic?.id ? localStorage.getItem(`prescripto_clinic_website_${clinic.id}`) : null) || ''
  );
  const effectiveClinicSlug = slug || clinic?.slug || '';
  const clinicBookingLink = effectiveClinicSlug && typeof window !== 'undefined'
    ? `${window.location.origin}/prescripto/${effectiveClinicSlug}/book`
    : '';
  const normalizedWebsiteUrl = normalizeWebsiteUrl(clinicWebsite);
  const clinicQrTargetUrl = normalizedWebsiteUrl || clinicBookingLink;

  useEffect(() => {
    if (!clinicQrTargetUrl) {
      setClinicBookingQrUrl('');
      return;
    }
    QRCode.toDataURL(clinicQrTargetUrl, { width: 320, margin: 2 })
      .then(setClinicBookingQrUrl)
      .catch(() => setClinicBookingQrUrl(''));
  }, [clinicQrTargetUrl]);
  const [subModalOpen, setSubModalOpen] = useState(false);
  const subSnapshot = getSubscriptionSnapshot(clinic);

  // Clinic Form States — read localStorage as final fallback so values survive refresh
  // even before the new owner-update RLS policy is applied in Supabase.
  const [clinicName, setClinicName] = useState(
    clinic?.name || profile?.clinic_name ||
    (clinic?.id ? localStorage.getItem(`prescripto_clinic_name_${clinic.id}`) : null) || ''
  );
  const [clinicAddress, setClinicAddress] = useState(
    clinic?.address || profile?.clinic_address ||
    (clinic?.id ? localStorage.getItem(`prescripto_clinic_address_${clinic.id}`) : null) || ''
  );
  const [clinicPhone, setClinicPhone] = useState(
    clinic?.phone || profile?.clinic_phone ||
    (clinic?.id ? localStorage.getItem(`prescripto_clinic_phone_${clinic.id}`) : null) || ''
  );
  const [contactEmail, setContactEmail] = useState<string>(clinic?.contact_email || '');
  const [monthlyUpdatesOptIn, setMonthlyUpdatesOptIn] = useState<boolean>(
    clinic?.monthly_updates_opt_in ?? true
  );
  const [clinicCaption, setClinicCaption] = useState('24/7 Emergency · ECG · Lab');
  const [headerMode, setHeaderMode] = useState<'name' | 'logo' | 'both'>('both');
  const [brandingOption, setBrandingOption] = useState<'both' | 'logo_only' | 'watermark_only' | 'none'>('both');
  const [templateId, setTemplateId] = useState<'classic' | 'modern' | 'minimal'>('classic');
  const [primaryColor, setPrimaryColor] = useState('#7d326c');
  const [showVitalsSidebar, setShowVitalsSidebar] = useState(true);

  // Defer live preview bindings so typing in inputs is 100% instantaneous and lag-free
  const deferredClinicName = useDeferredValue(clinicName);
  const deferredClinicAddress = useDeferredValue(clinicAddress);
  const deferredClinicPhone = useDeferredValue(clinicPhone);
  const deferredClinicCaption = useDeferredValue(clinicCaption);

  // Branding Image States
  const [clinicPhotoUrl, setClinicPhotoUrl] = useState<string | null>(null);
  const [watermarkUrl, setWatermarkUrl] = useState<string | null>(null);
  const [clinicUploading, setClinicUploading] = useState(false);
  const [watermarkUploading, setWatermarkUploading] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [logoTargets, setLogoTargetsState] = useState<ClinicLogoTargets>(() => getClinicLogoTargets(clinic?.id));
  const [tvVoiceMode, setTvVoiceMode] = useState<TvVoiceMode>(() => {
    if (!clinic?.id || typeof window === 'undefined') return 'both';
    const saved = localStorage.getItem(`prescripto_tv_voice_mode_${clinic.id}`);
    return saved === 'tamil' || saved === 'english' || saved === 'both' || saved === 'chime_only' ? saved : 'both';
  });

  useEffect(() => {
    if (!clinic?.id) return;
    const saved = localStorage.getItem(`prescripto_tv_voice_mode_${clinic.id}`);
    if (saved === 'tamil' || saved === 'english' || saved === 'both' || saved === 'chime_only') {
      setTvVoiceMode(saved);
    }
    if (clinic.owner_id) {
      supabase
        .from('profiles')
        .select('bio')
        .eq('user_id', clinic.owner_id)
        .maybeSingle()
        .then(({ data }) => {
          if (data?.bio) {
            try {
              const parsed = JSON.parse(data.bio);
              if (['tamil', 'english', 'both', 'chime_only'].includes(parsed?.tv_voice_mode)) {
                setTvVoiceMode(parsed.tv_voice_mode);
                localStorage.setItem(`prescripto_tv_voice_mode_${clinic.id}`, parsed.tv_voice_mode);
              }
            } catch {}
          }
        });
    }
  }, [clinic?.id, clinic?.owner_id]);

  const handleSaveTvVoiceMode = async (nextMode: TvVoiceMode) => {
    if (!clinic?.id || !isClinicOwner) {
      toast.error('Only the Clinic Owner can change TV Display voice settings.');
      return;
    }
    setTvVoiceMode(nextMode);
    localStorage.setItem(`prescripto_tv_voice_mode_${clinic.id}`, nextMode);

    try {
      if (clinic.owner_id) {
        const { data: ownerProf } = await supabase
          .from('profiles')
          .select('bio')
          .eq('user_id', clinic.owner_id)
          .maybeSingle();
        let existingBio: Record<string, any> = {};
        if (ownerProf?.bio) {
          try { existingBio = JSON.parse(ownerProf.bio); } catch {}
        }
        await supabase
          .from('profiles')
          .update({ bio: JSON.stringify({ ...existingBio, tv_voice_mode: nextMode }) })
          .eq('user_id', clinic.owner_id);
      }

      const tvCh = supabase.channel(`tv_display_${clinic.id}`);
      tvCh.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void tvCh.send({
            type: 'broadcast',
            event: 'tv_voice_updated',
            payload: { tv_voice_mode: nextMode },
          }).finally(() => window.setTimeout(() => supabase.removeChannel(tvCh), 1200));
        }
      });

      const labelMap: Record<TvVoiceMode, string> = {
        tamil: 'Tamil (Polite)',
        english: 'English (Polite)',
        both: 'Tamil + English',
        chime_only: 'Chime Sound Only',
      };
      toast.success(`TV Voice updated to ${labelMap[nextMode]}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not sync TV Voice mode');
    }
  };

  useEffect(() => {
    if (clinic?.id) {
      setLogoTargetsState(getClinicLogoTargets(clinic.id));
    }
  }, [clinic?.id]);

  const handleToggleLogoTarget = (key: keyof ClinicLogoTargets) => {
    if (!clinic?.id || !isClinicOwner) return;
    const next = { ...logoTargets, [key]: !logoTargets[key] };
    setLogoTargetsState(next);
    setClinicLogoTargets(clinic.id, next);
  };

  // Guided Onboarding Tour Dialog (First Login for new clinic owner)
  const [showOnboardingTour, setShowOnboardingTour] = useState(false);
  const [tourStep, setTourStep] = useState<1 | 2>(1);

  const clinicFileInputRef = useRef<HTMLInputElement>(null);
  const watermarkFileInputRef = useRef<HTMLInputElement>(null);

  // Dynamic Page Title
  useEffect(() => {
    document.title = `Settings — ${clinic?.name || 'Clinic'} | Prescripto`;
    return () => { document.title = 'Prescripto'; };
  }, [clinic?.name]);

  // Check if first-time onboarding tour is required for owner
  useEffect(() => {
    if (isClinicOwner && clinic?.id) {
      const tourKey = `prescripto_onboarded_tour_${clinic.id}`;
      const hasCompletedTour = localStorage.getItem(tourKey);
      const isMissingCritical = !clinic.address || !clinic.phone;
      if (!hasCompletedTour && isMissingCritical) {
        setShowOnboardingTour(true);
      }
    }
  }, [isClinicOwner, clinic?.id, clinic?.address, clinic?.phone]);

  // Load existing clinic preferences
  useEffect(() => {
    if (!clinic?.id) return;

    const savedAddr = clinic.address || profile?.clinic_address || localStorage.getItem(`prescripto_clinic_address_${clinic.id}`) || '';
    const savedPhone = clinic.phone || profile?.clinic_phone || localStorage.getItem(`prescripto_clinic_phone_${clinic.id}`) || '';
    const savedName = clinic.name || profile?.clinic_name || localStorage.getItem(`prescripto_clinic_name_${clinic.id}`) || '';
    const savedWebsite = clinic.website_url || localStorage.getItem(`prescripto_clinic_website_${clinic.id}`) || '';

    setClinicName(savedName);
    setClinicAddress(savedAddr);
    setClinicPhone(savedPhone);
    setClinicWebsite(savedWebsite);

    // Check localStorage cache
    const cachedMode = localStorage.getItem(`prescripto_clinic_header_mode_${clinic.id}`);
    if (cachedMode && ['name', 'logo', 'both'].includes(cachedMode)) setHeaderMode(cachedMode as any);

    const cachedBranding = localStorage.getItem(`prescripto_clinic_branding_option_${clinic.id}`);
    if (cachedBranding && ['both', 'logo_only', 'watermark_only', 'none'].includes(cachedBranding)) {
      setBrandingOption(cachedBranding as any);
    }

    const cachedCaption = localStorage.getItem(`prescripto_clinic_caption_${clinic.id}`);
    if (cachedCaption !== null) setClinicCaption(cachedCaption);

    const cachedTemplate = localStorage.getItem(`prescripto_clinic_template_${clinic.id}`);
    if (cachedTemplate && ['classic', 'modern', 'minimal'].includes(cachedTemplate)) setTemplateId(cachedTemplate as any);

    const cachedColor = localStorage.getItem(`prescripto_clinic_color_${clinic.id}`);
    if (cachedColor) setPrimaryColor(cachedColor);

    const cachedVitals = localStorage.getItem(`prescripto_clinic_vitals_${clinic.id}`);
    if (cachedVitals !== null) setShowVitalsSidebar(cachedVitals === 'true');

    // Storage assets check
    (async () => {
      try {
        const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
        const brandingFile = list?.find(f => f.name.startsWith('clinic-branding'));
        if (brandingFile) {
          const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(`${clinic.id}/${brandingFile.name}`);
          const freshUrl = `${publicUrl}?t=${Date.now()}`;
          const isPngName = brandingFile.name.toLowerCase().endsWith('.png');
          const check = isPngName
            ? await validateExistingLogoUrl(freshUrl)
            : { valid: false, reason: 'Existing logo is not a PNG file.' };

          if (!check.valid) {
            // Reject and permanently delete non-compliant existing logo
            await supabase.storage.from('avatars').remove([`${clinic.id}/${brandingFile.name}`]);
            localStorage.removeItem(`prescripto_clinic_logo_${clinic.id}`);
            setClinicPhotoUrl(null);
            if (isClinicOwner) {
              toast.error(`Existing logo deleted: ${check.reason}`, { duration: 6000 });
            }
          } else {
            setClinicPhotoUrl(freshUrl);
          }
        }
        const watermarkFile = list?.find(f => f.name.startsWith('clinic-watermark'));
        if (watermarkFile) {
          const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(`${clinic.id}/${watermarkFile.name}`);
          const freshWmUrl = `${publicUrl}?t=${Date.now()}`;
          const isPngWm = watermarkFile.name.toLowerCase().endsWith('.png');
          const wmCheck = isPngWm
            ? await validateExistingWatermarkUrl(freshWmUrl)
            : { valid: false, reason: 'Existing watermark is not a PNG file.' };

          if (!wmCheck.valid) {
            await supabase.storage.from('avatars').remove([`${clinic.id}/${watermarkFile.name}`]);
            localStorage.removeItem(`prescripto_clinic_watermark_${clinic.id}`);
            setWatermarkUrl(null);
            if (isClinicOwner) {
              toast.error(`Existing watermark deleted: ${wmCheck.reason}`, { duration: 6000 });
            }
          } else {
            setWatermarkUrl(freshWmUrl);
          }
        }
      } catch (err) {
        console.warn('Storage check notice:', err);
      }
    })();
  }, [clinic?.id]);

  // Handle Logo Upload (strictly 512x512 max Transparent PNG)
  const handleClinicPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isClinicOwner) {
      toast.error('Only the Clinic Owner can update clinic branding.');
      return;
    }
    const file = e.target.files?.[0];
    if (!file || !clinic?.id) return;

    setClinicUploading(true);
    try {
      const validation = await validateLogoFile(file);
      if (!validation.valid) {
        toast.error(validation.reason || 'Invalid logo file.', { duration: 6000 });
        return;
      }

      // Clean up any old non-png clinic-branding files
      const { data: existingList } = await supabase.storage.from('avatars').list(clinic.id);
      const oldFiles = (existingList || [])
        .filter((f) => f.name.startsWith('clinic-branding') && f.name !== 'clinic-branding.png')
        .map((f) => `${clinic.id}/${f.name}`);
      if (oldFiles.length > 0) {
        await supabase.storage.from('avatars').remove(oldFiles);
      }

      const filePath = `${clinic.id}/clinic-branding.png`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, { contentType: 'image/png', upsert: true });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(filePath);
      const finalUrl = `${publicUrl}?t=${Date.now()}`;
      setClinicPhotoUrl(finalUrl);
      localStorage.setItem(`prescripto_clinic_logo_${clinic.id}`, finalUrl);
      toast.success('Transparent PNG clinic logo updated!');
      refreshAuth().catch(() => {});
    } catch (err: any) {
      toast.error(err.message || 'Failed to upload clinic photo');
    } finally {
      setClinicUploading(false);
      if (clinicFileInputRef.current) clinicFileInputRef.current.value = '';
    }
  };

  // Handle Watermark Upload (strictly 128px–1024px Transparent PNG)
  const handleWatermarkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isClinicOwner) {
      toast.error('Only the Clinic Owner can update watermark.');
      return;
    }
    const file = e.target.files?.[0];
    if (!file || !clinic?.id) return;

    setWatermarkUploading(true);
    try {
      const validation = await validateWatermarkFile(file);
      if (!validation.valid) {
        toast.error(validation.reason || 'Invalid watermark file.', { duration: 6000 });
        return;
      }

      const { data: existingList } = await supabase.storage.from('avatars').list(clinic.id);
      const oldFiles = (existingList || [])
        .filter((f) => f.name.startsWith('clinic-watermark') && f.name !== 'clinic-watermark.png')
        .map((f) => `${clinic.id}/${f.name}`);
      if (oldFiles.length > 0) {
        await supabase.storage.from('avatars').remove(oldFiles);
      }

      const filePath = `${clinic.id}/clinic-watermark.png`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, { contentType: 'image/png', upsert: true });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(filePath);
      const finalUrl = `${publicUrl}?t=${Date.now()}`;
      setWatermarkUrl(finalUrl);
      localStorage.setItem(`prescripto_clinic_watermark_${clinic.id}`, finalUrl);
      toast.success('Transparent PNG watermark uploaded!');
      refreshAuth().catch(() => {});
    } catch (err: any) {
      toast.error(err.message || 'Failed to upload watermark');
    } finally {
      setWatermarkUploading(false);
      if (watermarkFileInputRef.current) watermarkFileInputRef.current.value = '';
    }
  };

  // Save Clinic & Prescription Settings (Owner Only)
  const handleSaveAllSettings = async () => {
    if (!isClinicOwner) {
      toast.error('Access Denied: Only the Clinic Owner can modify clinic information and prescription designs.');
      return;
    }

    if (!clinicName.trim()) {
      toast.error('Clinic Name is mandatory.');
      return;
    }
    if (!clinicAddress.trim()) {
      toast.error('Clinic Address is mandatory for prescriptions.');
      return;
    }
    if (!clinicPhone.trim()) {
      toast.error('Clinic Contact Phone is mandatory.');
      return;
    }
    const cleanContactEmail = contactEmail.trim().toLowerCase();
    if (cleanContactEmail && !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleanContactEmail)) {
      toast.error('Please enter a valid Official Clinic / Owner Email address (or leave it blank).');
      return;
    }
    if (!clinicCaption.trim()) {
      toast.error('Emergency / Specialty Caption is mandatory.');
      return;
    }

    setSavingSettings(true);
    try {
      const trimmedName = clinicName.trim();
      const trimmedAddress = clinicAddress.trim();
      const trimmedPhone = clinicPhone.trim();

      // 1. Update profiles table (ALWAYS permitted for current user/owner via RLS)
      if (user?.id) {
        const { error: profileErr } = await supabase
          .from('profiles')
          .update({
            clinic_name: trimmedName,
            clinic_address: trimmedAddress,
            clinic_phone: trimmedPhone
          })
          .eq('user_id', user.id);
        if (profileErr) {
          console.warn('[ClinicSettings] Owner profile update notice:', profileErr);
        }
      }

      // 2. Update clinics table in database (permitted for superadmins, attempt for owner)
      const cleanWebsiteUrl = normalizeWebsiteUrl(clinicWebsite);
      const clinicUpdatePayload: Record<string, any> = {
        name: trimmedName,
        address: trimmedAddress,
        phone: trimmedPhone,
        contact_email: cleanContactEmail || null,
        monthly_updates_opt_in: monthlyUpdatesOptIn,
        website_url: cleanWebsiteUrl || null,
      };
      let { error: clinicErr } = await (supabase.from as any)('clinics')
        .update(clinicUpdatePayload)
        .eq('id', clinic.id);

      if (clinicErr && String(clinicErr.message || '').toLowerCase().includes('website_url')) {
        delete clinicUpdatePayload.website_url;
        const retry = await (supabase.from as any)('clinics')
          .update(clinicUpdatePayload)
          .eq('id', clinic.id);
        clinicErr = retry.error;
      }

      if (clinicErr) {
        console.warn('[ClinicSettings] Direct clinics update notice:', clinicErr);
        toast.error(`Could not save clinic email: ${clinicErr.message}`);
      }

      // 3. Persist template & clinic identity preferences in LocalStorage as permanent cache
      localStorage.setItem(`prescripto_clinic_name_${clinic.id}`, trimmedName);
      localStorage.setItem(`prescripto_clinic_address_${clinic.id}`, trimmedAddress);
      localStorage.setItem(`prescripto_clinic_phone_${clinic.id}`, trimmedPhone);
      if (cleanWebsiteUrl) {
        localStorage.setItem(`prescripto_clinic_website_${clinic.id}`, cleanWebsiteUrl);
      } else {
        localStorage.removeItem(`prescripto_clinic_website_${clinic.id}`);
      }
      localStorage.setItem(`prescripto_clinic_header_mode_${clinic.id}`, headerMode);
      localStorage.setItem(`prescripto_clinic_branding_option_${clinic.id}`, brandingOption);
      localStorage.setItem(`prescripto_clinic_caption_${clinic.id}`, clinicCaption);
      localStorage.setItem(`prescripto_clinic_template_${clinic.id}`, templateId);
      localStorage.setItem(`prescripto_clinic_color_${clinic.id}`, primaryColor);
      localStorage.setItem(`prescripto_clinic_vitals_${clinic.id}`, String(showVitalsSidebar));
      localStorage.setItem(`prescripto_onboarded_tour_${clinic.id}`, 'true');

      const previousContactEmail = String(clinic?.contact_email || '').trim().toLowerCase();

      // 4. Update in-memory React Query cache immediately so all tabs & print templates refresh
      if (clinic.slug) {
        queryClient.setQueryData(['clinic', clinic.slug], (prev: any) => {
          if (!prev) return prev;
          return {
            ...prev,
            name: trimmedName,
            address: trimmedAddress,
            phone: trimmedPhone,
            contact_email: cleanContactEmail || null,
            monthly_updates_opt_in: monthlyUpdatesOptIn,
            website_url: cleanWebsiteUrl || null,
          };
        });
        // Also invalidate so ClinicWrapper re-fetches and applies the profile fallback correctly
        queryClient.invalidateQueries({ queryKey: ['clinic', clinic.slug] });
      }

      // 5. Send EmailJS Welcome confirmation only when email is newly added or changed
      if (!clinicErr && cleanContactEmail && cleanContactEmail !== previousContactEmail && isEmailJsConfigured()) {
        const validityLabel = subSnapshot.isExpired
          ? 'Expired'
          : subSnapshot.expiresAt
            ? `Valid until ${subSnapshot.expiresAt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`
            : 'Lifetime VIP';
        sendClinicWelcomeEmail({
          toEmail: cleanContactEmail,
          clinicName: trimmedName,
          ownerName: profile?.full_name || 'Clinic Owner',
          planName: subSnapshot.plan,
          validityLabel,
          slug: clinic.slug,
        })
          .then((res) => {
            if (res.ok) toast.success(`Welcome email sent to ${cleanContactEmail}`);
            else if (res.error) toast.warning(`Saved, but EmailJS failed: ${res.error}`);
          })
          .catch(() => {});
      }

      toast.success('Clinic settings and prescription template saved successfully!');
      await refreshAuth().catch(() => {});
    } catch (err: any) {
      toast.error(err.message || 'Failed to update settings');
    } finally {
      setSavingSettings(false);
    }
  };

  // Dynamic preview doctor values pulled directly from duty doctor's profile
  const doctorDisplayName = profile?.full_name 
    ? (profile.full_name.toLowerCase().startsWith('dr') ? profile.full_name : `Dr. ${profile.full_name}`)
    : (clinic?.name ? `Dr. In-Charge (${clinic.name})` : 'Dr. In-Charge');

  return (
    <div className="w-full space-y-6 sm:space-y-8 font-jakarta-sans">
      {/* ── First-Time Clinic Owner Onboarding Tour Dialog ── */}
      <Dialog open={showOnboardingTour} onOpenChange={setShowOnboardingTour}>
        <DialogContent className="max-w-[560px] w-[95vw] p-0 overflow-hidden rounded-[2.5rem] border-none shadow-2xl bg-card">
          <div className="bg-gradient-to-br from-blue-600 via-indigo-650 to-purple-650 text-white p-8 relative overflow-hidden">
            <div className="absolute -right-6 -bottom-6 w-36 h-36 bg-white/10 rounded-full blur-2xl pointer-events-none" />
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 text-white text-[10px] font-black uppercase tracking-widest backdrop-blur-md mb-4 border border-white/20">
              <Sparkles className="w-3 h-3" /> Welcome to PreScripto
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight mb-2">
              Welcome, Clinic Owner!
            </h2>
            <p className="text-white/80 text-xs sm:text-sm font-medium leading-relaxed max-w-md">
              A high-precision Clinical Suite engineered by <b>Zevox</b>. Let's configure your clinic's official prescription identity before your staff starts registering patients.
            </p>
          </div>

          <div className="p-6 sm:p-8 space-y-6 bg-white/70 dark:bg-slate-900/55 backdrop-blur-2xl">
            {tourStep === 1 ? (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
                <div className="p-4 rounded-2xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40 space-y-2">
                  <h3 className="font-black text-sm text-blue-900 dark:text-blue-200 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-600" /> Mandatory Setup Steps
                  </h3>
                  <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 font-medium">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Confirm official Clinic Name, Address, and Contact Number</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Pick your default prescription layout and brand color</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Watch the Live Preview transform instantaneously!</span>
                    </li>
                  </ul>
                </div>

                <Button
                  onClick={() => setTourStep(2)}
                  className="w-full h-12 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs uppercase tracking-wider gap-2 shadow-lg"
                >
                  Configure Identity & Prescriptions <ArrowRight className="w-4 h-4" />
                </Button>
              </motion.div>
            ) : (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4 text-center">
                <div className="w-16 h-16 rounded-3xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center mx-auto shadow-sm">
                  <Check className="w-8 h-8" />
                </div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white">You're in Complete Control</h3>
                <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto font-medium">
                  Once you fill in the required fields and hit <b>Save Clinic Settings</b>, your clinic environment will be fully unlocked for daily consultation!
                </p>
                <Button
                  onClick={() => setShowOnboardingTour(false)}
                  className="w-full h-12 rounded-xl bg-slate-900 dark:bg-white dark:text-slate-900 text-white font-black text-xs uppercase tracking-wider shadow-lg"
                >
                  Start Customizing Now
                </Button>
              </motion.div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Minimal Header Section (Settings Image Common at Top across all tabs) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-slate-200/80 dark:border-slate-800">
        <div className="space-y-2 max-w-xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 text-[10px] font-black uppercase tracking-widest border border-blue-100 dark:border-blue-800">
            <LayoutTemplate className="w-3.5 h-3.5" /> Clinic Management
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-800 dark:text-slate-100">
            Prescription & Clinic Settings
          </h1>
          <p className="text-muted-foreground text-xs sm:text-sm font-medium leading-relaxed">
            Configure clinic information, official branding assets, prescription templates, and display themes for {clinic?.name || 'your clinic'}.
          </p>
          <div className="pt-2">
            <Button
              variant={isClinicOwner ? "default" : "outline"}
              onClick={handleSaveAllSettings}
              disabled={savingSettings || !isClinicOwner}
              className={cn(
                "h-11 px-6 rounded-xl font-black text-xs uppercase tracking-wider transition-all gap-2",
                isClinicOwner
                ? "shadow-sm hover:shadow"
                : "bg-amber-500/15 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200 cursor-not-allowed border border-amber-500/40 disabled:opacity-100"
              )}
            >
              {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : isClinicOwner ? <Check className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              {isClinicOwner ? 'Save Clinic Settings' : 'Owner Only (Locked)'}
            </Button>
          </div>
        </div>

        {/* Transparent Settings Image Common at Top */}
        <div className="flex justify-center md:justify-end shrink-0">
          <img 
            src={settingsImg} 
            alt="Clinic Settings" 
            className="h-24 sm:h-32 md:h-36 lg:h-40 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
          />
        </div>
      </div>

      {!isClinicOwner && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center gap-3 text-amber-800 dark:text-amber-300">
          <Lock className="w-5 h-5 shrink-0 text-amber-600" />
          <div className="text-xs font-semibold leading-relaxed">
            <b>Clinic Owner Permissions Required:</b> Clinic information, address, phone, branding assets, and prescription templates can only be modified by the registered clinic owner. Doctors manage their individual credentials & digital signatures under their <button type="button" onClick={() => navigate(slug ? `/${slug}/profile` : '/profile')} className="underline font-bold text-blue-600 dark:text-blue-400">Doctor Profile</button>.
          </div>
        </div>
      )}

      {/* ── TOP HORIZONTAL SETTINGS TAB BAR (Unified Rounded-Full Pill Bar across Mobile & Desktop) ── */}
      <div className="bg-white/75 dark:bg-slate-900/70 backdrop-blur-2xl rounded-full border border-slate-900/[0.06] dark:border-white/[0.04] p-1.5 shadow-[0_8px_24px_-8px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_32px_-8px_rgba(0,0,0,0.65)] flex items-center gap-1.5 overflow-x-auto scrollbar-none">
        {[
          { 
            id: 'clinic_info', 
            label: 'Clinic Information', 
            shortLabel: 'Clinic Info',
            desc: 'Name, address & phone', 
            icon: Building2,
            ownerOnly: true
          },
          { 
            id: 'prescriptions', 
            label: 'Prescriptions & Branding', 
            shortLabel: 'Prescriptions',
            desc: 'Templates, logo & watermark', 
            icon: FileText,
            ownerOnly: true
          },
          { 
            id: 'billing', 
            label: 'Billing', 
            shortLabel: 'Billing',
            desc: 'Fees, catalog & receipts', 
            icon: Receipt,
            ownerOnly: true
          },
          { 
            id: 'subscription', 
            label: 'Subscription', 
            shortLabel: 'Plan',
            desc: 'Basic · Growth · Pro plans', 
            icon: CreditCard,
            ownerOnly: true
          },
          { 
            id: 'themes', 
            label: 'App & Preferences', 
            shortLabel: 'Preferences',
            desc: 'Quick actions, themes & alerts', 
            icon: Palette,
            ownerOnly: false
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={cn(
                "relative z-10 shrink-0 flex items-center gap-2 sm:gap-2.5 px-3.5 py-2 rounded-full transition-colors group sm:flex-1 sm:min-w-[170px]",
                isActive
                  ? "text-primary-foreground font-bold"
                  : "bg-slate-50/70 sm:bg-transparent dark:bg-slate-800/40 sm:dark:bg-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium"
              )}
            >
              {isActive && (
                <motion.span
                  layoutId="settings-tab-pill"
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-[linear-gradient(135deg,hsl(var(--primary))_0%,color-mix(in_srgb,hsl(var(--primary))_78%,#0f172a)_100%)] shadow-[0_6px_18px_-5px_hsl(var(--primary)/0.45),inset_0_1px_0_rgba(255,255,255,0.28)] -z-10"
                />
              )}
              <div className={cn(
                "p-1.5 sm:p-2 rounded-full transition-colors shrink-0",
                isActive 
                  ? "bg-white/20 text-primary-foreground" 
                  : "bg-white/90 dark:bg-slate-800 text-slate-500 shadow-2xs group-hover:text-primary dark:group-hover:text-primary"
              )}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="text-left min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="text-xs sm:text-sm tracking-tight truncate hidden sm:inline">{tab.label}</span>
                  <span className="text-xs tracking-tight truncate sm:hidden font-bold">{tab.shortLabel}</span>
                  {tab.ownerOnly && !isClinicOwner && (
                    <Lock className={cn("w-3 h-3 shrink-0 ml-auto sm:ml-0", isActive ? "text-primary-foreground/80" : "text-amber-500")} />
                  )}
                </div>
                <p className={cn(
                  "text-[10px] truncate hidden sm:block",
                  isActive ? "text-primary-foreground/80" : "text-slate-400"
                )}>
                  {tab.desc}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Settings Grid Layout (Swipe left/right between Clinic Settings tabs) */}
      <SwipeableTabContent
        tabs={['clinic_info', 'prescriptions', 'billing', 'subscription', 'themes'] as const}
        value={activeTab}
        onChange={(next) => setActiveTab(next)}
      >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        
        {/* ── ACTIVE FORM / CONFIGURATION COLUMN ── */}
        <div className={(activeTab === 'themes' || activeTab === 'billing' || activeTab === 'subscription') ? "lg:col-span-12 space-y-6" : "lg:col-span-7 space-y-6"}>
          
          {/* ── SUBSECTION 1: CLINIC INFORMATION (Owner Only) ── */}
          {activeTab === 'clinic_info' && (
            <>
            <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-6 space-y-6 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-blue-50 dark:bg-blue-950/40 text-blue-600 rounded-xl">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">Clinic Information</h3>
                    <p className="text-xs text-slate-400 font-medium">All fields marked with <span className="text-red-500 font-bold">*</span> are mandatory for prescription legality</p>
                  </div>
                </div>
                {isClinicOwner ? (
                  <Badge className="bg-emerald-50 text-emerald-600 border border-emerald-200 text-[10px] uppercase font-black px-2.5 py-0.5 rounded-full">
                    Owner Active
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 gap-1 rounded-full font-bold">
                    <Lock className="w-3 h-3" /> Managed by Owner
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2 sm:col-span-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <span>Clinic Name</span>
                    <span className="text-red-500 font-black">*</span>
                  </Label>
                  <Input
                    value={clinicName}
                    onChange={e => setClinicName(e.target.value)}
                    disabled={!isClinicOwner}
                    required
                    placeholder="e.g. City Health Care"
                    className={cn("h-11 rounded-xl font-bold", !isClinicOwner && "bg-slate-50 dark:bg-slate-800/40 cursor-not-allowed")}
                  />
                </div>

                <div className="space-y-2 sm:col-span-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <span>Address / Location</span>
                    <span className="text-red-500 font-black">*</span>
                  </Label>
                  <Input
                    value={clinicAddress}
                    onChange={e => setClinicAddress(e.target.value)}
                    disabled={!isClinicOwner}
                    required
                    placeholder="e.g. 104, Healthcare Ave, Central District - 600001"
                    className={cn("h-11 rounded-xl font-medium", !isClinicOwner && "bg-slate-50 dark:bg-slate-800/40 cursor-not-allowed")}
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <span>Contact Phone</span>
                    <span className="text-red-500 font-black">*</span>
                  </Label>
                  <Input
                    type="tel"
                    inputMode="tel"
                    pattern="[+0-9\s]{7,20}"
                    maxLength={20}
                    value={clinicPhone}
                    onKeyDown={(e) => {
                      if (
                        e.ctrlKey || e.metaKey || e.altKey ||
                        ['Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)
                      ) {
                        return;
                      }
                      if (!/^[0-9+\s]$/.test(e.key)) {
                        e.preventDefault();
                      }
                    }}
                    onBeforeInput={(e) => {
                      const data = (e as unknown as InputEvent).data;
                      if (data && /[^0-9+\s]/.test(data)) {
                        e.preventDefault();
                      }
                    }}
                    onChange={e => setClinicPhone(e.target.value.replace(/[^0-9+\s]/g, ''))}
                    disabled={!isClinicOwner}
                    required
                    placeholder="e.g. +91 98765 43210"
                    className={cn("h-11 rounded-xl font-medium", !isClinicOwner && "bg-slate-50 dark:bg-slate-800/40 cursor-not-allowed")}
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <span>Emergency / Specialty Caption</span>
                    <span className="text-red-500 font-black">*</span>
                  </Label>
                  <Input
                    value={clinicCaption}
                    onChange={e => setClinicCaption(e.target.value)}
                    disabled={!isClinicOwner}
                    required
                    placeholder="e.g. 24/7 Emergency · ECG · Lab"
                    className={cn("h-11 rounded-xl font-medium", !isClinicOwner && "bg-slate-50 dark:bg-slate-800/40 cursor-not-allowed")}
                  />
                </div>

                <div className="sm:col-span-2 space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-blue-500" />
                    <span>Official Clinic / Hospital Website (Optional)</span>
                  </Label>
                  <Input
                    type="text"
                    value={clinicWebsite}
                    onChange={e => setClinicWebsite(e.target.value)}
                    disabled={!isClinicOwner}
                    placeholder="https://yourclinic.com"
                    className={cn(
                      "h-11 rounded-xl font-medium",
                      !isClinicOwner && "bg-slate-50 dark:bg-slate-800/40 cursor-not-allowed"
                    )}
                  />
                  <p className="text-[11px] text-muted-foreground font-medium">
                    When added, scanning your Clinic QR redirects patients straight to your official website.
                  </p>
                </div>

                <div className="sm:col-span-2 space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <span>Official Clinic / Owner Email (Optional)</span>
                  </Label>
                  <Input
                    type="email"
                    value={contactEmail}
                    onChange={e => setContactEmail(e.target.value)}
                    disabled={!isClinicOwner}
                    placeholder="e.g. director@citycareclinic.com"
                    className={cn(
                      "h-11 rounded-xl font-medium",
                      !isClinicOwner && "bg-slate-50 dark:bg-slate-800/40 cursor-not-allowed"
                    )}
                  />
                  <p className="text-[11px] text-muted-foreground font-medium">
                    Optional — use clinic or owner&apos;s official email ID alone for welcome &amp; renewal notices via EmailJS.
                  </p>
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-muted-foreground leading-relaxed rounded-2xl bg-sky-50/60 dark:bg-sky-950/20 border border-sky-200/70 dark:border-sky-800/40 p-3 mt-2">
                    <input
                      type="checkbox"
                      disabled={!isClinicOwner}
                      checked={monthlyUpdatesOptIn}
                      onChange={(e) => setMonthlyUpdatesOptIn(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                    />
                    <span>
                      <strong className="text-foreground">Monthly Clinic Updates &amp; Release Digest:</strong>{' '}
                      Opt in to receive monthly PreScripto updates &amp; plan summaries.
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button
                  onClick={handleSaveAllSettings}
                  disabled={savingSettings || !isClinicOwner}
                  className="rounded-xl px-6 font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {savingSettings ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Check className="w-3.5 h-3.5 mr-1" />}
                  Save Clinic Information
                </Button>
              </div>
            </Card>

            {/* ── CLINIC QR CODE (Website Redirect + Booking Fallback) ── */}
            <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-6 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
              <div className="flex flex-col sm:flex-row items-center gap-6">
                <div className="p-3 rounded-2xl bg-white border border-slate-200 shadow-sm shrink-0">
                  {clinicBookingQrUrl ? (
                    <img src={clinicBookingQrUrl} alt={`${clinic?.name || 'Clinic'} QR`} className="w-36 h-36 object-contain" />
                  ) : (
                    <div className="w-36 h-36 flex items-center justify-center text-muted-foreground text-xs">Generating QR...</div>
                  )}
                </div>
                <div className="space-y-3 text-center sm:text-left min-w-0 flex-1">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-blue-600">
                      {clinic?.name || 'Clinic'} · Official QR
                    </p>
                    <h3 className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                      {normalizedWebsiteUrl ? 'Hospital / Clinic Website QR' : 'Clinic Self-Service QR Code'}
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {normalizedWebsiteUrl
                        ? 'Scanning this QR takes patients straight to your official hospital/clinic website.'
                        : 'Add your official website above to redirect this QR there, or use it for reception & printed prescriptions.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                    {clinicBookingQrUrl && (
                      <a
                        href={clinicBookingQrUrl}
                        download={`${effectiveClinicSlug || 'clinic'}-qr.png`}
                        className="inline-flex items-center justify-center rounded-xl text-xs font-bold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white h-9 px-3.5"
                      >
                        <Download className="w-3.5 h-3.5" /> Download QR
                      </a>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (normalizedWebsiteUrl) {
                          window.open(normalizedWebsiteUrl, '_blank', 'noopener,noreferrer');
                        } else {
                          setNoWebsiteDialogOpen(true);
                        }
                      }}
                      className="rounded-xl text-xs font-bold gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Hospital / Clinic Link
                    </Button>
                  </div>
                </div>
              </div>
            </Card>

            {/* Cute Popup when no official website has been added yet */}
            <Dialog open={noWebsiteDialogOpen} onOpenChange={setNoWebsiteDialogOpen}>
              <DialogContent className="max-w-sm rounded-[2rem] p-6 text-center">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 flex items-center justify-center mb-2">
                  <Globe className="w-7 h-7" />
                </div>
                <DialogHeader className="space-y-1.5 text-center">
                  <DialogTitle className="text-lg font-black text-center">No Website Added Yet!</DialogTitle>
                  <DialogDescription className="text-xs leading-relaxed text-center">
                    {isClinicOwner
                      ? 'Add your hospital or clinic’s official website link in Clinic Information above and save to connect it here.'
                      : 'This clinic has not added an official website link yet. Ask your clinic owner to add it in Clinic Information.'}
                  </DialogDescription>
                </DialogHeader>
                <div className="pt-3 flex justify-center">
                  <Button
                    type="button"
                    onClick={() => setNoWebsiteDialogOpen(false)}
                    className="rounded-xl px-6 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    Got It
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
            </>
          )}

          {/* ── SUBSECTION 2: PRESCRIPTIONS & CLINIC BRANDING (Owner Only) ── */}
          {activeTab === 'prescriptions' && (
            <>
            <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-6 space-y-6 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 rounded-xl">
                    <Stamp className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">Clinic Branding & Assets</h3>
                    <p className="text-xs text-slate-400 font-medium">Configure whether to display both, logo only, watermark only, or neither on prescriptions.</p>
                  </div>
                </div>
                {isClinicOwner ? (
                  <Badge className="bg-emerald-50 text-emerald-600 border border-emerald-200 text-[10px] uppercase font-black px-2.5 py-0.5 rounded-full">
                    Owner Active
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 gap-1 rounded-full font-bold">
                    <Lock className="w-3 h-3" /> Managed by Owner
                  </Badge>
                )}
              </div>

              {/* Branding Display Mode Radio Group */}
              <div className="space-y-3">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Show on Prescription Pad
                </Label>
                <div className="flex flex-wrap gap-3">
                  {(() => {
                    const showRxLogo = logoTargets.prescription && (brandingOption === 'both' || brandingOption === 'logo_only');
                    const showRxWatermark = brandingOption === 'both' || brandingOption === 'watermark_only';

                    const updateRxBranding = (nextLogo: boolean, nextWatermark: boolean) => {
                      if (!isClinicOwner || !clinic?.id) return;
                      const nextOption =
                        nextLogo && nextWatermark ? 'both' :
                        nextLogo ? 'logo_only' :
                        nextWatermark ? 'watermark_only' : 'none';
                      setBrandingOption(nextOption);
                      const nextTargets = { ...logoTargets, prescription: nextLogo };
                      setLogoTargetsState(nextTargets);
                      setClinicLogoTargets(clinic.id, nextTargets);
                    };

                    return (
                      <>
                        <label
                          className={cn(
                            "flex items-center gap-2.5 px-4 py-2.5 rounded-xl border transition-all cursor-pointer select-none text-xs font-bold",
                            showRxLogo
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 text-slate-600 dark:text-slate-300",
                            !isClinicOwner && "cursor-not-allowed opacity-60"
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={showRxLogo}
                            disabled={!isClinicOwner}
                            onChange={(e) => updateRxBranding(e.target.checked, showRxWatermark)}
                            className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                          />
                          <span>Clinic Logo</span>
                        </label>
                        <label
                          className={cn(
                            "flex items-center gap-2.5 px-4 py-2.5 rounded-xl border transition-all cursor-pointer select-none text-xs font-bold",
                            showRxWatermark
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 text-slate-600 dark:text-slate-300",
                            !isClinicOwner && "cursor-not-allowed opacity-60"
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={showRxWatermark}
                            disabled={!isClinicOwner}
                            onChange={(e) => updateRxBranding(showRxLogo, e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                          />
                          <span>Watermark Crest</span>
                        </label>
                      </>
                    );
                  })()}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
                {/* Clinic Logo */}
                <div className={cn("p-4 rounded-2xl border space-y-4 flex flex-col justify-between transition-opacity", (brandingOption === 'watermark_only' || brandingOption === 'none') ? "border-slate-150 dark:border-slate-800/60 opacity-60 bg-slate-50/40 dark:bg-slate-900/40" : "border-slate-200 dark:border-slate-800")}>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Clinic Logo (Optional)</Label>
                      <span className="text-[10px] text-slate-400">PNG / JPG</span>
                    </div>
                    <div className="h-28 rounded-xl bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center p-3 border border-dashed border-slate-200 dark:border-slate-700">
                      {clinicPhotoUrl ? (
                        <img src={clinicPhotoUrl} alt="Logo" className="max-h-full max-w-full object-contain" />
                      ) : (
                        <div className="text-center text-slate-400 text-xs">No Logo Uploaded</div>
                      )}
                    </div>
                    <div className="space-y-2 rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 p-2.5">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Show Logo On</p>
                      <div className="grid grid-cols-1 gap-1.5 text-xs">
                        {([
                          { key: 'tv', label: 'TV Display (Default On)' },
                          { key: 'bill', label: 'OPD Billing Receipts (Default On)' },
                          { key: 'prescription', label: 'Prescriptions (Optional)' },
                        ] as const).map((opt) => (
                          <label
                            key={opt.key}
                            className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-300 font-medium"
                          >
                            <input
                              type="checkbox"
                              checked={logoTargets[opt.key]}
                              disabled={!isClinicOwner}
                              onChange={() => handleToggleLogoTarget(opt.key)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-primary focus:ring-primary"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Transparent PNG Size & Visual Example Guide */}
                    <div className="rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 p-2.5 space-y-2">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 leading-snug">
                        Best size: <strong>512 × 512 px</strong> · Upload a <strong>Transparent PNG</strong> (without white/solid background) so it blends cleanly on bills &amp; TV.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-lg border border-emerald-300/80 dark:border-emerald-800/60 bg-white/80 dark:bg-slate-900/60 p-1.5 flex items-center gap-2">
                          <div
                            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center border border-slate-200"
                            style={{
                              backgroundImage:
                                'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
                              backgroundSize: '8px 8px',
                              backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0px',
                            }}
                          >
                            <svg viewBox="0 0 24 24" className="w-5 h-5 text-emerald-600" fill="none" stroke="currentColor" strokeWidth="2.2">
                              <path d="M12 4v16M4 12h16" strokeLinecap="round" />
                              <circle cx="12" cy="12" r="9" />
                            </svg>
                          </div>
                          <div className="min-w-0 leading-tight">
                            <p className="text-[10px] font-black text-emerald-700 dark:text-emerald-400">✓ Transparent</p>
                            <p className="text-[9px] text-slate-500 leading-tight">No box, clean</p>
                          </div>
                        </div>
                        <div className="rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-white/80 dark:bg-slate-900/60 p-1.5 flex items-center gap-2 opacity-80">
                          <div className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center bg-slate-200 border border-slate-300">
                            <div className="w-6 h-6 bg-white flex items-center justify-center shadow-2xs">
                              <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth="2.2">
                                <path d="M12 4v16M4 12h16" strokeLinecap="round" />
                                <circle cx="12" cy="12" r="9" />
                              </svg>
                            </div>
                          </div>
                          <div className="min-w-0 leading-tight">
                            <p className="text-[10px] font-black text-rose-600 dark:text-rose-400">✗ Solid Box</p>
                            <p className="text-[9px] text-slate-500 leading-tight">Avoid white bg</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <input
                      ref={clinicFileInputRef}
                      type="file"
                      accept="image/png"
                      onChange={handleClinicPhotoUpload}
                      disabled={!isClinicOwner || clinicUploading}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!isClinicOwner || clinicUploading}
                      onClick={() => clinicFileInputRef.current?.click()}
                      className="w-full h-9 rounded-xl text-xs font-bold gap-1.5"
                    >
                      {clinicUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                      Upload Logo
                    </Button>
                    {clinicPhotoUrl && isClinicOwner && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setClinicPhotoUrl(null);
                          if (clinic?.id) localStorage.removeItem(`prescripto_clinic_logo_${clinic.id}`);
                        }}
                        className="h-9 w-9 text-red-500 hover:text-red-600 rounded-xl"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Clinic Watermark */}
                <div className={cn("p-4 rounded-2xl border space-y-4 flex flex-col justify-between transition-opacity", (brandingOption === 'logo_only' || brandingOption === 'none') ? "border-slate-150 dark:border-slate-800/60 opacity-60 bg-slate-50/40 dark:bg-slate-900/40" : "border-slate-200 dark:border-slate-800")}>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Watermark Crest (Optional)</Label>
                      <span className="text-[10px] text-slate-400">Light PNG</span>
                    </div>
                    <div className="h-28 rounded-xl bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center p-3 border border-dashed border-slate-200 dark:border-slate-700">
                      {watermarkUrl ? (
                        <img
                          src={watermarkUrl}
                          alt="Watermark"
                          className="max-h-full max-w-full object-contain opacity-40"
                        />
                      ) : (
                        <div className="text-center text-slate-400 text-xs">No Watermark Uploaded</div>
                      )}
                    </div>
                    <div className="rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 p-2.5">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 leading-snug">
                        Best size: <strong>512 × 512 px</strong> (min 128px, max 1024px) · Upload a <strong>Transparent PNG</strong> (no white/solid background) so it renders cleanly behind prescriptions.
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <input
                      ref={watermarkFileInputRef}
                      type="file"
                      accept="image/png"
                      onChange={handleWatermarkUpload}
                      disabled={!isClinicOwner || watermarkUploading}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!isClinicOwner || watermarkUploading}
                      onClick={() => watermarkFileInputRef.current?.click()}
                      className="w-full h-9 rounded-xl text-xs font-bold gap-1.5"
                    >
                      {watermarkUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                      Upload Crest
                    </Button>
                    {watermarkUrl && isClinicOwner && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setWatermarkUrl(null);
                          if (clinic?.id) localStorage.removeItem(`prescripto_clinic_watermark_${clinic.id}`);
                        }}
                        className="h-9 w-9 text-red-500 hover:text-red-600 rounded-xl"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button
                  onClick={handleSaveAllSettings}
                  disabled={savingSettings || !isClinicOwner}
                  className="rounded-xl px-6 font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {savingSettings ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Check className="w-3.5 h-3.5 mr-1" />}
                  Save Branding Assets
                </Button>
              </div>
            </Card>
            <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-6 space-y-6 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-purple-50 dark:bg-purple-950/40 text-purple-600 rounded-xl">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">Prescription Layout & Styling</h3>
                    <p className="text-xs text-slate-400 font-medium">Select a default template preset and brand theme color for all doctors in this clinic.</p>
                  </div>
                </div>
                {isClinicOwner ? (
                  <Badge className="bg-emerald-50 text-emerald-600 border border-emerald-200 text-[10px] uppercase font-black px-2.5 py-0.5 rounded-full">
                    Owner Active
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 gap-1 rounded-full font-bold">
                    <Lock className="w-3 h-3" /> Managed by Owner
                  </Badge>
                )}
              </div>

              {/* Layout Presets (Compact Radio Options) */}
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Template Preset</Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {TEMPLATE_PRESETS.map((t) => {
                    const isSelected = templateId === t.id;
                    return (
                      <label
                        key={t.id}
                        className={cn(
                          "flex items-center gap-2.5 px-3 py-2.5 rounded-xl border transition-all text-left",
                          isSelected
                            ? "border-blue-600 bg-blue-50/50 dark:bg-blue-950/30"
                            : "border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40",
                          isClinicOwner ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                        )}
                      >
                        <input
                          type="radio"
                          name="rx-template-preset"
                          checked={isSelected}
                          disabled={!isClinicOwner}
                          onChange={() => isClinicOwner && setTemplateId(t.id as any)}
                          className="h-4 w-4 accent-blue-600 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{t.name}</p>
                          <p className="text-[10px] text-slate-400 truncate">{t.badge}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Accent Color Chooser */}
              <div className="pt-1 space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-slate-400" /> Clinic Brand Primary Color
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  {PRESET_COLORS.map(c => (
                    <button
                      key={c.hex}
                      type="button"
                      disabled={!isClinicOwner}
                      onClick={() => setPrimaryColor(c.hex)}
                      className={cn(
                        "flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs font-semibold transition-all",
                        primaryColor === c.hex
                          ? "border-slate-900 dark:border-slate-900/[0.06] shadow-xs ring-1 ring-slate-400/30"
                          : "border-slate-200 dark:border-slate-800 hover:border-slate-300",
                        !isClinicOwner && "cursor-not-allowed opacity-60"
                      )}
                    >
                      <span className="w-3.5 h-3.5 rounded-full border border-black/10 shrink-0" style={{ backgroundColor: c.hex }} />
                      <span className="text-slate-800 dark:text-slate-200">{c.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Toggle Vitals Bar */}
              <label className={cn(
                "flex items-center gap-2.5 py-2 px-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 select-none",
                isClinicOwner ? "cursor-pointer" : "cursor-not-allowed opacity-60"
              )}>
                <input
                  type="checkbox"
                  checked={showVitalsSidebar}
                  disabled={!isClinicOwner}
                  onChange={e => setShowVitalsSidebar(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Include Clinical Vitals Sidebar
                </span>
                <span className="text-[11px] text-slate-400 hidden sm:inline">
                  (Weight, BP, Pulse, SpO2, Temp, CBG)
                </span>
              </label>

              <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button
                  onClick={handleSaveAllSettings}
                  disabled={savingSettings || !isClinicOwner}
                  className="rounded-xl px-6 font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {savingSettings ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Check className="w-3.5 h-3.5 mr-1" />}
                  Save Prescription Design
                </Button>
              </div>
            </Card>
            </>
          )}

          {activeTab === 'billing' && (
            <BillingSettingsTab
              clinicId={clinic?.id}
              userId={user?.id}
              isClinicOwner={isClinicOwner}
            />
          )}

          {/* ── SUBSECTION 3B: SUBSCRIPTION & PLAN ── */}
          {activeTab === 'subscription' && (
            <div className="space-y-6 max-w-4xl">
              <Card className="rounded-[2rem] p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/60 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
                      <CreditCard className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-black text-foreground">Clinic Subscription &amp; Plan</h3>
                      <p className="text-xs text-muted-foreground">
                        Current plan: <strong className="uppercase text-foreground">{subSnapshot.plan}</strong>
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    disabled={!isClinicOwner || !LIVE_PAYMENTS_ENABLED}
                    onClick={() => setSubModalOpen(true)}
                    className="rounded-xl font-bold gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    {LIVE_PAYMENTS_ENABLED ? 'Upgrade / Renew Plan' : 'Upgrades Activating Soon'}
                  </Button>
                </div>

                {/* Prominent Remaining Days Banner */}
                <div
                  className={cn(
                    'rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4',
                    subSnapshot.isExpired
                      ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                      : subSnapshot.daysLeft !== null && subSnapshot.daysLeft <= 7
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  )}
                >
                  <div className="space-y-0.5">
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-80">
                      Subscription Validity
                    </p>
                    <p className="text-xl sm:text-2xl font-black tracking-tight">
                      {subSnapshot.isExpired
                        ? 'Plan Expired'
                        : subSnapshot.daysLeft === null
                          ? 'Lifetime Access (No Expiry)'
                          : `${subSnapshot.daysLeft} ${subSnapshot.daysLeft === 1 ? 'Day' : 'Days'} Remaining`}
                    </p>
                    <p className="text-xs font-medium opacity-85">
                      {subSnapshot.expiresAt
                        ? subSnapshot.isExpired
                          ? `Expired on ${subSnapshot.expiresAt.toLocaleDateString()}`
                          : `Valid until ${subSnapshot.expiresAt.toLocaleDateString()}`
                        : 'Permanent VIP Pro activation'}
                    </p>
                  </div>
                  <Badge
                    className={cn(
                      'text-xs font-black uppercase tracking-wider px-3 py-1.5 border-none',
                      subSnapshot.isExpired
                        ? 'bg-red-600 text-white'
                        : subSnapshot.daysLeft !== null && subSnapshot.daysLeft <= 7
                          ? 'bg-amber-500 text-white'
                          : 'bg-emerald-600 text-white'
                    )}
                  >
                    {subSnapshot.plan.toUpperCase()} · {subSnapshot.isExpired ? 'EXPIRED' : subSnapshot.daysLeft === null ? 'VIP' : `${subSnapshot.daysLeft}D LEFT`}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {SUBSCRIPTION_PLANS.map((p) => {
                    const isCurrent = subSnapshot.plan === p.id;
                    return (
                      <div
                        key={p.id}
                        className={cn(
                          'rounded-2xl border p-4 space-y-2.5',
                          isCurrent ? 'border-primary bg-primary/5' : 'border-border bg-muted/20'
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-black text-sm text-foreground">{p.name}</span>
                          {isCurrent && (
                            <Badge className="bg-emerald-500/15 text-emerald-600 border-none text-[10px] font-black uppercase">
                              Active Plan
                            </Badge>
                          )}
                        </div>
                        <p className="text-xl font-black text-foreground">
                          ₹{p.monthlyInr}<span className="text-xs font-medium text-muted-foreground">/mo</span>
                        </p>
                        <ul className="space-y-1 text-xs text-muted-foreground">
                          {p.features.map((f) => (
                            <li key={f} className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </Card>

              <SubscriptionCheckoutModal
                open={subModalOpen}
                onOpenChange={setSubModalOpen}
                clinicId={clinic?.id}
                clinicName={clinic?.name}
                currentPlan={subSnapshot.plan}
                onActivated={() => {
                  queryClient.invalidateQueries({ queryKey: ['clinic'] });
                  refreshAuth().catch(() => {});
                }}
              />
            </div>
          )}

          {/* ── SUBSECTION 4: APP & PREFERENCES (Accessible to EVERYONE) ── */}
          {activeTab === 'themes' && (
            <div className="space-y-6 max-w-4xl">
              {/* Dashboard Quick Actions Customizer */}
              <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-5 sm:p-6 space-y-4 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-blue-50 dark:bg-blue-950/40 text-blue-600 rounded-xl shrink-0">
                      <LayoutGrid className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-black tracking-tight text-slate-900 dark:text-white">Dashboard Quick Actions</h3>
                      <p className="text-xs text-slate-400 font-medium">Tick the pages you want on your Home Dashboard, then click Save</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleResetQuickActions}
                      className="rounded-xl text-xs font-bold gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSaveQuickActions}
                      className="rounded-xl text-xs font-bold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-4 gap-y-2.5">
                  {QUICK_ACTION_CATALOG.filter((item) => item.roles.some((r) => hasRole(r))).map((item) => {
                    const Icon = item.icon;
                    const isEnabled = selectedQuickActions.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className="flex items-center gap-2.5 py-1.5 px-2 rounded-lg hover:bg-slate-100/70 dark:hover:bg-slate-800/50 cursor-pointer select-none transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={isEnabled}
                          onChange={() => handleToggleQuickAction(item.id)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 accent-blue-600 cursor-pointer shrink-0"
                        />
                        <Icon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {item.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </Card>

              <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-5 sm:p-6 space-y-5 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
                <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="p-2 bg-purple-50 dark:bg-purple-950/40 text-purple-600 rounded-xl shrink-0">
                    <Palette className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black tracking-tight text-slate-900 dark:text-white">App Themes &amp; Personalization</h3>
                    <p className="text-xs text-slate-400 font-medium">Applied instantly on this device</p>
                  </div>
                </div>

                {/* Theme Mode Toggle (Compact Radio Row) */}
                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">Interface Display Mode</Label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'light', label: 'Light Mode', icon: Sun },
                      { id: 'dark', label: 'Dark Mode', icon: Moon },
                      { id: 'system', label: 'Auto System', icon: Monitor },
                    ].map((m) => {
                      const Icon = m.icon;
                      const isSelected = theme === m.id;
                      return (
                        <label
                          key={m.id}
                          className={cn(
                            "inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-all",
                            isSelected
                              ? "border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300"
                              : "border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300"
                          )}
                        >
                          <input
                            type="radio"
                            name="app-theme-mode"
                            checked={isSelected}
                            onChange={() => setTheme(m.id as any)}
                            className="h-3.5 w-3.5 accent-blue-600 cursor-pointer"
                          />
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{m.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Accent Brand Palette (Compact Pills) */}
                <div className="space-y-2.5 pt-1">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-500">System Brand Accent Color</Label>
                  <div className="flex flex-wrap gap-2">
                    {ACCENT_OPTIONS.map((acc) => {
                      const isSelected = accent === acc.id;
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => setAccent(acc.id as any)}
                          className={cn(
                            "px-3 py-1.5 rounded-full border flex items-center gap-2 transition-all text-left",
                            isSelected
                              ? "border-slate-900 dark:border-slate-900/[0.06] shadow-xs ring-1 ring-slate-400/30 bg-white dark:bg-slate-800"
                              : "border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/70 backdrop-blur-xl"
                          )}
                        >
                          <span className="w-4 h-4 rounded-full shrink-0 border border-black/10 flex items-center justify-center" style={{ backgroundColor: acc.color }}>
                            {isSelected && <Check className="w-2.5 h-2.5 text-white" />}
                          </span>
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{acc.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Compact Custom Color Picker */}
                  <div className="pt-1">
                    <div className={cn(
                      "p-3.5 rounded-xl border transition-all flex flex-col gap-3",
                      accent === 'custom'
                        ? "border-primary/50 bg-primary/5 dark:bg-primary/10"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40"
                    )}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <label
                            className="relative w-8 h-8 rounded-full shadow-sm cursor-pointer shrink-0 p-[5px] transition-transform hover:scale-110 active:scale-95"
                            style={{
                              background: 'conic-gradient(from 0deg, #ef4444, #f97316, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)',
                            }}
                            title="Pick custom color"
                          >
                            <span
                              className="block w-full h-full rounded-full ring-2 ring-white dark:ring-slate-900"
                              style={{ backgroundColor: customColor || '#2563eb' }}
                            />
                            <input
                              type="color"
                              value={customColor || '#2563eb'}
                              onChange={(e) => {
                                setCustomColor(e.target.value);
                                setAccent('custom');
                              }}
                              className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                            />
                          </label>
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Custom Color</span>
                          {accent === 'custom' && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-primary text-white">Active</span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <div className="relative flex items-center">
                            <span className="absolute left-2.5 text-xs font-mono font-bold text-slate-400">#</span>
                            <input
                              type="text"
                              value={(customColor || '').replace('#', '')}
                              maxLength={6}
                              onChange={(e) => {
                                const hex = `#${e.target.value.replace(/[^0-9A-Fa-f]/g, '')}`;
                                setCustomColor(hex);
                                if (hex.length === 7) {
                                  setAccent('custom');
                                }
                              }}
                              placeholder="2563eb"
                              className="w-24 pl-6 pr-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 font-mono text-xs font-bold bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary uppercase"
                            />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setAccent('custom')}
                            className={cn(
                              "h-8 px-3 rounded-lg text-xs font-bold transition-all",
                              accent === 'custom'
                                ? "bg-primary text-white shadow-xs"
                                : "bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                            )}
                          >
                            {accent === 'custom' ? 'Applied' : 'Apply'}
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 border-t border-border/50 pt-2.5">
                        <div className="flex items-center gap-1 mr-1">
                          <Pipette className="w-3.5 h-3.5" style={{ color: customColor || '#2563eb' }} />
                          <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">RGB</span>
                        </div>
                        {([
                          { channel: 'r', label: 'R' },
                          { channel: 'g', label: 'G' },
                          { channel: 'b', label: 'B' },
                        ] as const).map(({ channel, label }) => (
                          <label key={channel} className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground">
                            {label}
                            <input
                              type="number"
                              min={0}
                              max={255}
                              step={1}
                              value={currentRgb[channel]}
                              aria-label={`${label} color value`}
                              onChange={(e) => updateRgbChannel(channel, e.target.value)}
                              className="w-14 rounded-md border border-border bg-background px-1.5 py-1 text-xs font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                            />
                          </label>
                        ))}
                        <span className="text-[10px] font-mono text-muted-foreground sm:ml-auto">
                          rgb({currentRgb.r}, {currentRgb.g}, {currentRgb.b})
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>

              {/* Phone & Alert Notification Preferences (Accessible to EVERYONE) */}
              <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-6 sm:p-7 space-y-5 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600">
                      <BellRing className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-black text-base text-slate-900 dark:text-white">Phone Notifications &amp; Alert Sound</h3>
                      <p className="text-xs text-slate-400 font-medium">Configure system push alerts (uses your phone&apos;s default notification sound)</p>
                    </div>
                  </div>
                  <Badge className={cn(
                    "border-none text-[10px] font-black uppercase",
                    getNotificationPermissionState() === 'granted'
                      ? "bg-emerald-500/15 text-emerald-600"
                      : getNotificationPermissionState() === 'denied'
                        ? "bg-red-500/15 text-red-600"
                        : "bg-amber-500/15 text-amber-700"
                  )}>
                    Phone Permission: {getNotificationPermissionState()}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      const perm = await requestPwaNotificationPermission();
                      if (perm === 'granted') {
                        setPushEnabledForUser(user?.id, true);
                        await triggerNativePwaNotification({
                          title: 'PreScripto Phone Alerts Active',
                          body: 'You will now receive WhatsApp-style notifications with your phone default sound.',
                          userId: user?.id,
                        });
                        toast.success('Phone notifications enabled & test sent!');
                      } else if (perm === 'denied') {
                        toast.error('Notifications are blocked in your phone/browser settings. Open App Info → Notifications → Allow.');
                      } else {
                        toast.info('Notification permission status: ' + perm);
                      }
                    }}
                    className="rounded-xl font-bold text-xs gap-2"
                  >
                    <BellRing className="w-4 h-4 text-amber-600" />
                    {getNotificationPermissionState() === 'granted' ? 'Send Test Phone Notification' : 'Enable Phone Default Notifications'}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const next = !isSoundEnabledForUser(user?.id);
                      setSoundEnabledForUser(user?.id, next);
                      toast.success(next ? 'In-app alert chime turned ON' : 'In-app alert chime muted');
                    }}
                    className="rounded-xl font-bold text-xs"
                  >
                    {isSoundEnabledForUser(user?.id) ? 'In-App Sound: ON' : 'In-App Sound: Muted'}
                  </Button>
                </div>
              </Card>

              {/* TV Waiting Room Voice Announcement Settings (Clinic Owner Only) */}
              <Card className="rounded-[2rem] border-slate-900/[0.06] dark:border-white/[0.04] p-6 sm:p-7 space-y-5 bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)]">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-cyan-500/15 text-cyan-600">
                      <Tv className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-black text-base text-slate-900 dark:text-white">Waiting Room TV Voice Call</h3>
                      <p className="text-xs text-slate-400 font-medium">
                        Announce active &amp; bell-called patient token and name on TV Display
                      </p>
                    </div>
                  </div>
                  <Badge className={cn(
                    "border-none text-[10px] font-black uppercase",
                    isClinicOwner ? "bg-emerald-500/15 text-emerald-600" : "bg-amber-500/15 text-amber-700"
                  )}>
                    {isClinicOwner ? 'Owner Control' : 'Owner Only'}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {([
                    { id: 'tamil', label: 'Tamil (Polite)', sub: 'டோக்கன் + பெயர்' },
                    { id: 'english', label: 'English (Polite)', sub: 'Token + Name' },
                    { id: 'both', label: 'Tamil + English', sub: 'Bilingual call' },
                    { id: 'chime_only', label: 'Chime Only', sub: 'No voice' },
                  ] as const).map((opt) => {
                    const active = tvVoiceMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!isClinicOwner}
                        onClick={() => handleSaveTvVoiceMode(opt.id)}
                        className={cn(
                          "p-3 rounded-2xl border text-left transition-all",
                          active
                            ? "bg-primary/10 border-primary text-primary ring-1 ring-primary/30"
                            : "bg-white/60 dark:bg-slate-800/60 border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:border-primary/40",
                          !isClinicOwner && "opacity-60 cursor-not-allowed"
                        )}
                      >
                        <p className="text-xs font-extrabold">{opt.label}</p>
                        <p className="text-[10px] text-muted-foreground font-semibold mt-0.5">{opt.sub}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-muted-foreground font-medium">
                    Plays automatically when a patient enters consultation or doctor taps the Bell icon.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      speakTvPatientCall({
                        tokenNumber: 12,
                        patientName: 'Mr. Karthik',
                        mode: tvVoiceMode === 'chime_only' ? 'both' : tvVoiceMode,
                      });
                    }}
                    className="rounded-xl font-bold text-xs shrink-0"
                  >
                    Test Voice
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </div>

        {/* ── RIGHT COLUMN: DYNAMIC LIVE PRESCRIPTION PREVIEW ── */}
        {activeTab !== 'themes' && activeTab !== 'billing' && activeTab !== 'subscription' && (
          <div className="lg:col-span-5 sticky top-24 space-y-4">
          <div className="flex items-center justify-between px-2">
            <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Eye className="w-4 h-4 text-blue-600" /> Live Prescription Preview
            </h3>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
              A4 Scale Layout
            </span>
          </div>

          <div className="rounded-[2.5rem] p-3 sm:p-5 bg-slate-900/90 shadow-2xl border border-slate-800 overflow-hidden flex justify-center">
            <div className="w-full bg-white rounded-2xl shadow-lg overflow-hidden transition-all duration-300">
              <PrescriptionTemplate
                clinicName={deferredClinicName || 'Clinic Name'}
                clinicAddress={deferredClinicAddress || 'Clinic Address'}
                clinicPhone={deferredClinicPhone || '+91 00000 00000'}
                clinicCaption={deferredClinicCaption}
                clinicLogo={clinicPhotoUrl || undefined}
                clinicWatermark={watermarkUrl || undefined}
                headerMode={headerMode}
                brandingOption={brandingOption}
                templateId={templateId}
                primaryColor={primaryColor}
                showVitalsSidebar={showVitalsSidebar}
                doctorId={user?.id}
                doctorName={doctorDisplayName}
                doctorQualifications={profile?.qualifications || "MBBS., MD."}
                doctorRegId={profile?.registration_id || "152590"}
                doctorSignature={isDigitalSignatureEnabled(profile as any) ? (profile as any)?.signature_data : undefined}
                patient={{
                  title: 'Mr.',
                  name: 'Kumar',
                  sex: 'Male',
                  age: 32,
                  registration_id: 'REG-202611'
                }}
                visit={{
                  weight: 68,
                  blood_pressure: '120/80',
                  pulse_rate: 74,
                  spo2: 99,
                  temperature: 98.4,
                  cbg: 110,
                  diagnosis: 'Acute Upper Respiratory Infection'
                }}
                medicines={[
                  { type: 'Tab.', name: 'Paracetamol 650', route: 'Oral', dosage: '1', frequency: '1-0-1', duration: '3 days', notes: 'After food' },
                  { type: 'Tab.', name: 'Amoxicillin 500mg', route: 'Oral', dosage: '1', frequency: '1-0-1', duration: '5 days', notes: 'After food' }
                ]}
                advice="Drink warm water, take rest, and review after 5 days if fever persists."
                isPrint={false}
              />
            </div>
          </div>
        </div>
        )}

      </div>
      </SwipeableTabContent>
    </div>
  );
}
