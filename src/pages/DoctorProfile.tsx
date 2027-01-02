import { useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth';
import { sanitizeText, validatePhone, validateNumericRange } from '@/lib/security-sanitize';
import { useNavigate, useParams, useOutletContext } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
    Users, Calendar, Activity, Clock, ShieldCheck, User, Loader2,
    UserCheck, BarChart3, PieChart, Settings, Mail, Phone, MapPin,
    Medal, FileSignature, Save, RefreshCw, Plus, Stethoscope, Printer,
    ArrowRight, CheckCircle2, Circle, PanelLeft, LayoutDashboard,
    Group, Info, Moon, Sun, HeartPulse, TrendingUp, Search, UserPlus, Camera, Trash2, Eye, X, Pencil, ChevronDown,
    Lock, Building2, Upload, Palette, Sparkles, Check, Pipette, Sliders, Stamp, FileText, LogOut, MoreVertical, Download
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { startOfDay, endOfDay, subDays, format, isSameDay, parseISO, isToday, isYesterday, formatDistanceToNow } from 'date-fns';
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SwipeableTabContent } from "@/components/ui/swipeable-tabs";
import { toast } from 'sonner';
import { getPatientCurrentAge, formatAge, parseProfileBio, isDigitalSignatureEnabled } from '@/lib/utils';
import { clearPrescriptionProfileCache } from '@/components/PrescriptionTemplate';
import {
    BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
    PieChart as RePieChart, Pie, Cell, LineChart, Line, AreaChart, Area, Legend
} from 'recharts';
import { CustomTooltip } from '@/components/AnalyticsComponents';
import DiagnosisVennCard, { DiagnosisPatientRecord } from '@/components/DiagnosisVennCard';
import SignaturePad from '@/components/SignaturePad';
import { useTheme, ACCENT_OPTIONS, AccentColor, hexToRgb, rgbToHex } from '@/components/ThemeProvider';
import {
    Dialog, DialogContent, DialogHeader, DialogTitle,
    DialogDescription, DialogFooter
} from '@/components/ui/dialog';
import { ShredDelete } from '@/components/paper/ShredDelete';
import PaperButton from '@/components/paper/PaperButton';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from '@/lib/utils';
import type { Clinic } from '@/types/clinic';
import { verifyIndianDoctorRegId } from '@/lib/doctorVerification';
import profileImg from '@/assets/Profile.webp';

type ProfileData = {
    full_name: string;
    email?: string;
    qualifications?: string;
    registration_id?: string;
    clinic_name?: string;
    clinic_address?: string;
    clinic_phone?: string;
    clinic_photo?: string;
    signature_data?: string;
    avatar_url?: string | null;
    theme?: string;
    bio?: string;
};

// Remove all previously uploaded avatar files for a user in a clinic folder,
// optionally keeping one filename (the freshly uploaded one).
const removeStoredAvatarFiles = async (clinicFolder: string, userId: string, keepFileName?: string) => {
    try {
        const { data: list } = await supabase.storage.from('avatars').list(clinicFolder);
        const targets = (list || [])
            .filter((f) => f.name.startsWith(`avatar-${userId}`) && f.name !== keepFileName)
            .map((f) => `${clinicFolder}/${f.name}`);
        if (targets.length > 0) {
            await supabase.storage.from('avatars').remove(targets);
        }
    } catch (err) {
        console.warn('Avatar cleanup warning:', err);
    }
};

const AVATAR_OPTIONS = [
    { name: 'Dr. Male (Blue)', url: '/prescripto/avatars/doctor_male_1.svg' },
    { name: 'Dr. Female (Pink)', url: '/prescripto/avatars/doctor_female_1.svg' },
    { name: 'Dr. Male (Emerald)', url: '/prescripto/avatars/doctor_male_2.svg' },
    { name: 'Dr. Female (Purple)', url: '/prescripto/avatars/doctor_female_2.svg' },
];

// Legacy cartoon PNG avatars map to the new vector set so saved profiles update automatically
const normalizeAvatarPath = (url: string) =>
    url.replace(/\/avatars\/(doctor_(?:male|female)_[12])\.png$/i, '/avatars/$1.svg');

const getAvatarUrl = (url?: string | null) => {
    if (!url || typeof url !== 'string' || url.trim() === '') return AVATAR_OPTIONS[2].url;
    const clean = normalizeAvatarPath(url.trim());
    if (clean.startsWith('data:') || clean.startsWith('http://') || clean.startsWith('https://')) return clean;
    if (clean.startsWith('/prescripto/')) return clean;
    if (clean.startsWith('/avatars/')) return `/prescripto${clean}`;
    return `/prescripto/${clean.replace(/^\//, '')}`;
};

// Converts image file to an optimized binary Blob preserving PNG transparency
const fileToOptimizedBlob = (
    file: File,
    maxWidth = 1200,
    quality = 0.88
): Promise<{ blob: Blob; mime: string; ext: string }> => {
    return new Promise((resolve, reject) => {
        const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
        const isWebp = file.type === 'image/webp' || file.name.toLowerCase().endsWith('.webp');
        const targetMime = isPng ? 'image/png' : isWebp ? 'image/webp' : 'image/jpeg';
        const targetExt = isPng ? 'png' : isWebp ? 'webp' : 'jpg';

        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                let width = img.width;
                let height = img.height;
                if (width > maxWidth) {
                    height = Math.round((height * maxWidth) / width);
                    width = maxWidth;
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    resolve({ blob: file, mime: file.type || targetMime, ext: targetExt });
                    return;
                }
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob(
                    (blob) => {
                        if (blob) resolve({ blob, mime: targetMime, ext: targetExt });
                        else resolve({ blob: file, mime: file.type || targetMime, ext: targetExt });
                    },
                    targetMime,
                    targetMime === 'image/png' ? undefined : quality
                );
            };
            img.onerror = () => resolve({ blob: file, mime: file.type || targetMime, ext: targetExt });
            img.src = e.target?.result as string;
        };
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
    });
};

const COMMON_FREQUENCIES = [
    '1-0-1', '1-1-1', '0-0-1', '1-0-0', '0-1-0', '1-1-0', '0-1-1', 
    'Stat', 'SOS', 'Twice daily', 'Thrice daily', 'Four times daily', 'Before food', 'After food'
];

export default function DoctorProfile() {
    const { user, roles, hasRole, refresh: refreshAuth, signOut } = useAuth();
    const queryClient = useQueryClient();
    const { theme, setTheme, accent, setAccent, customColor, setCustomColor } = useTheme();
    const { slug } = useParams();
    const { clinic } = useOutletContext<{ clinic: Clinic }>();
    const navigate = useNavigate();

    // Local RGB Picker state
    const [colorPickerOpen, setColorPickerOpen] = useState(false);
    const [rgbVals, setRgbVals] = useState(() => hexToRgb(customColor || '#2563eb'));
    const [hexInput, setHexInput] = useState(customColor || '#2563eb');

    useEffect(() => {
        if (customColor) {
            setRgbVals(hexToRgb(customColor));
            setHexInput(customColor.toUpperCase());
        }
    }, [customColor]);

    const handleRgbChange = (channel: 'r' | 'g' | 'b', val: number) => {
        const clamped = Math.max(0, Math.min(255, isNaN(val) ? 0 : val));
        const updated = { ...rgbVals, [channel]: clamped };
        setRgbVals(updated);
        const hex = rgbToHex(updated.r, updated.g, updated.b).toUpperCase();
        setHexInput(hex);
        setCustomColor(hex);
    };

    const handleHexChange = (val: string) => {
        let clean = val.trim();
        if (!clean.startsWith('#')) clean = '#' + clean;
        setHexInput(clean);
        if (/^#[0-9A-F]{6}$/i.test(clean)) {
            const rgb = hexToRgb(clean);
            setRgbVals(rgb);
            setCustomColor(clean);
        }
    };
    const isClinicOwner = Boolean(
        clinic?.id && user?.id && (
            clinic.owner_id === user.id ||
            (roles?.includes('owner') && (!clinic.owner_id || clinic.owner_id === user.id))
        )
    );

    // Dynamic page title
    useEffect(() => {
        document.title = `Profile${clinic?.name ? ` — ${clinic.name}` : ''} | Prescripto`;
        return () => { document.title = 'Prescripto'; };
    }, [clinic?.name]);
    const [profile, setProfile] = useState<ProfileData | null>(null);
    const [ownerProfile, setOwnerProfile] = useState<any>(null);
    const [activeTab, setActiveTab] = useState(() => {
        return localStorage.getItem('profileActiveTab') || 'overview';
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
    const [pendingAvatarPreview, setPendingAvatarPreview] = useState<string | null>(null);
    const [savingAvatar, setSavingAvatar] = useState(false);
    const [savedAvatarUrl, setSavedAvatarUrl] = useState<string | null>(null);
    const [downloadingPhoto, setDownloadingPhoto] = useState(false);
    const [clinicUploading, setClinicUploading] = useState(false);
    const [watermarkUrl, setWatermarkUrl] = useState<string | null>(null);
    const [watermarkUploading, setWatermarkUploading] = useState(false);
    const [headerMode, setHeaderMode] = useState<'name' | 'logo' | 'both'>('both');
    const [clinicCaption, setClinicCaption] = useState<string>('24/7 Emergency · ECG · Lab');
    const [digitalSignatureEnabled, setDigitalSignatureEnabled] = useState<boolean>(false);
    const [settingsSection, setSettingsSection] = useState<'template' | 'identity' | 'appearance'>('template');
    const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const clinicFileInputRef = useRef<HTMLInputElement>(null);
    const watermarkFileInputRef = useRef<HTMLInputElement>(null);

    // Stats & Analytics State
    const [stats, setStats] = useState({
        totalPatients: 0,
        todayPatients: 0,
        weeklyData: [] as any[],
        demographics: [] as any[],
        peakHours: [] as { hour: string; count: number }[],
        topConditions: [] as { name: string; count: number }[],
        diagnosisRecords: [] as DiagnosisPatientRecord[],
        recentActivity: [] as any[]
    });

    const [protocols, setProtocols] = useState<any[]>([]);
    const [showAddProtocolDialog, setShowAddProtocolDialog] = useState(false);
    const [isSavingProtocol, setIsSavingProtocol] = useState(false);
    const [newProtocolName, setNewProtocolName] = useState('');
    const [newProtocolMedicines, setNewProtocolMedicines] = useState<any[]>([]);
    const [editingProtocolId, setEditingProtocolId] = useState<string | null>(null);
    const [openFreqPopoverIndex, setOpenFreqPopoverIndex] = useState<number | null>(null);
    const [mediaDeleteConfirm, setMediaDeleteConfirm] = useState<'clinic_photo' | 'watermark' | 'avatar' | null>(null);

    useEffect(() => {
        if (!user?.id) {
            setLoading(false);
            return;
        }
        fetchData();
    }, [user?.id, clinic?.id]);

    async function fetchData() {
        if (!user?.id) return;
        if (!profile) setLoading(true);
        try {
            // 1. Fetch Profile (use maybeSingle so new accounts without a stub never fail .single())
            const { data: profData } = await supabase
                .from('profiles')
                .select('*')
                .eq('user_id', user.id)
                .maybeSingle();

            if (profData) {
                setProfile({
                    ...profData,
                    email: user.email
                });
                setSavedAvatarUrl(profData.avatar_url ?? null);
                const sigEnabled = isDigitalSignatureEnabled(profData);
                setDigitalSignatureEnabled(sigEnabled);
                try {
                    localStorage.setItem(`prescripto_sig_enabled_${user.id}`, String(sigEnabled));
                } catch { /* ignore */ }
            } else {
                const fallbackSigEnabled = isDigitalSignatureEnabled({ user_id: user.id, bio: null });
                setProfile({
                    id: user.id,
                    full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Doctor',
                    email: user.email
                });
                setDigitalSignatureEnabled(fallbackSigEnabled);
            }

            // Unblock Profile UI immediately once core profile is resolved; secondary branding/stats/protocols load seamlessly in background
            setLoading(false);

            // Fetch Clinic branding & Watermark from Supabase Storage avatars bucket & profile metadata
            let clinicPhotoUrl = '';
            let clinicWatermarkUrl = '';
            let clinicHeaderMode: 'name' | 'logo' | 'both' = 'both';
            let clinicCaptionVal = '24/7 Emergency · ECG · Lab';

            if (profData?.bio) {
                try {
                    const parsed = JSON.parse(profData.bio);
                    if (parsed?.clinic_photo) clinicPhotoUrl = parsed.clinic_photo;
                    if (parsed?.clinic_watermark) clinicWatermarkUrl = parsed.clinic_watermark;
                    if (parsed?.prescription_header_mode) clinicHeaderMode = parsed.prescription_header_mode;
                    if (parsed?.clinic_caption !== undefined) clinicCaptionVal = parsed.clinic_caption;
                } catch(e) { /* ignore */ }
            }

            if (clinic?.id) {
                // Check localStorage cache for instant responsiveness
                const cachedMode = localStorage.getItem(`prescripto_clinic_header_mode_${clinic.id}`);
                if (cachedMode && ['name', 'logo', 'both'].includes(cachedMode)) {
                    clinicHeaderMode = cachedMode as any;
                }
                const cachedCaption = localStorage.getItem(`prescripto_clinic_caption_${clinic.id}`);
                if (cachedCaption !== null) {
                    clinicCaptionVal = cachedCaption;
                }

                try {
                    const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
                    const brandingFile = list?.find(f => f.name.startsWith('clinic-branding'));
                    if (brandingFile) {
                        const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(`${clinic.id}/${brandingFile.name}`);
                        clinicPhotoUrl = `${publicUrl}?t=${new Date(brandingFile.updated_at || Date.now()).getTime()}`;
                    }
                    const watermarkFile = list?.find(f => f.name.startsWith('clinic-watermark'));
                    if (watermarkFile) {
                        const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(`${clinic.id}/${watermarkFile.name}`);
                        clinicWatermarkUrl = `${publicUrl}?t=${new Date(watermarkFile.updated_at || Date.now()).getTime()}`;
                    }
                } catch (storageErr) {
                    console.warn('Avatars storage check warning:', storageErr);
                }

                const { data: clinicData } = await supabase
                    .from('clinics')
                    .select('name, address, phone, owner_id')
                    .eq('id', clinic.id)
                    .single();
                
                if (clinicData) {
                    // Update profile state with clinic specific data if needed
                    const isOwnerUser = Boolean(
                        clinicData.owner_id === user.id ||
                        (roles?.includes('owner') && (!clinicData.owner_id || clinicData.owner_id === user.id))
                    );

                    setWatermarkUrl(clinicWatermarkUrl);
                    setHeaderMode(clinicHeaderMode);
                    setClinicCaption(clinicCaptionVal);

                    if (isOwnerUser) {
                        setProfile(prev => ({
                            ...prev!,
                            clinic_name: clinicData.name,
                            clinic_address: clinicData.address || '',
                            clinic_phone: clinicData.phone || '',
                            clinic_photo: clinicPhotoUrl || prev?.clinic_photo || ''
                        }));
                    } else {
                        // For non-owners (including superadmin/staff), fetch owner profile to read owner preferences if not cached
                        if (clinicData.owner_id) {
                            try {
                                const { data: ownerProf } = await supabase
                                    .from('profiles')
                                    .select('bio')
                                    .eq('user_id', clinicData.owner_id)
                                    .maybeSingle();
                                if (ownerProf?.bio) {
                                    const parsed = JSON.parse(ownerProf.bio);
                                    if (parsed?.prescription_header_mode && !cachedMode) {
                                        clinicHeaderMode = parsed.prescription_header_mode;
                                        setHeaderMode(parsed.prescription_header_mode);
                                    }
                                    if (parsed?.clinic_watermark && !clinicWatermarkUrl) {
                                        clinicWatermarkUrl = parsed.clinic_watermark;
                                        setWatermarkUrl(parsed.clinic_watermark);
                                    }
                                    if (parsed?.clinic_photo && !clinicPhotoUrl) {
                                        clinicPhotoUrl = parsed.clinic_photo;
                                    }
                                    if (parsed?.clinic_caption !== undefined && !cachedCaption) {
                                        clinicCaptionVal = parsed.clinic_caption;
                                        setClinicCaption(parsed.clinic_caption);
                                    }
                                }
                            } catch(e) { /* ignore */ }
                        }

                        // For non-owners, show clinic branding in read-only
                        setOwnerProfile({
                            clinic_name: clinicData.name,
                            clinic_address: clinicData.address,
                            clinic_phone: clinicData.phone,
                            clinic_photo: clinicPhotoUrl,
                            clinic_watermark: clinicWatermarkUrl,
                            header_mode: clinicHeaderMode,
                            clinic_caption: clinicCaptionVal
                        });
                    }
                }
            }

            // 2. Account-Specific Stats (Personalized for this logged-in account, NOT entire clinic)
            if (!clinic?.id) {
                setLoading(false);
                return;
            }
            const sevenDaysAgo = startOfDay(subDays(new Date(), 6)).toISOString();
            const activeDocProfileId = profData?.id || profile?.id;
            const doctorFilter = activeDocProfileId && activeDocProfileId !== user.id
                ? `assigned_doctor_id.eq.${user.id},assigned_doctor_id.eq.${activeDocProfileId}`
                : `assigned_doctor_id.eq.${user.id}`;

            // Total Unique Patients treated by THIS logged-in account (paginate all prescriptions)
            const myUniquePatients = new Set<string>();
            let rxOffset = 0;
            const RX_PAGE_SIZE = 1000;
            while (true) {
                const { data: rxBatch, error: rxErr } = await supabase
                    .from('prescriptions')
                    .select('patient_id')
                    .eq('clinic_id', clinic.id)
                    .eq('doctor_id', user.id)
                    .order('created_at', { ascending: false })
                    .range(rxOffset, rxOffset + RX_PAGE_SIZE - 1);

                if (rxErr || !rxBatch || rxBatch.length === 0) break;
                rxBatch.forEach(r => {
                    if (r.patient_id) myUniquePatients.add(r.patient_id);
                });
                if (rxBatch.length < RX_PAGE_SIZE) break;
                rxOffset += RX_PAGE_SIZE;
            }

            // Also include completed visits assigned specifically to this doctor account (paginated)
            let visitOffset = 0;
            while (true) {
                const { data: visitBatch, error: visitErr } = await supabase
                    .from('visits')
                    .select('patient_id')
                    .eq('clinic_id', clinic.id)
                    .eq('status', 'completed')
                    .or(doctorFilter)
                    .range(visitOffset, visitOffset + RX_PAGE_SIZE - 1);

                if (visitErr || !visitBatch || visitBatch.length === 0) break;
                visitBatch.forEach(v => {
                    if (v.patient_id) myUniquePatients.add(v.patient_id);
                });
                if (visitBatch.length < RX_PAGE_SIZE) break;
                visitOffset += RX_PAGE_SIZE;
            }

            // 3. Weekly Traffic (Last 7 days) — Filtered exclusively for THIS doctor account
            const last7Days = Array.from({ length: 7 }, (_, i) => {
                const date = subDays(new Date(), 6 - i);
                return {
                    date: format(date, 'EEE'),
                    fullDate: format(date, 'yyyy-MM-dd'),
                    count: 0
                };
            });

            const [{ data: myRecentRx }, { data: myRecentVisits }] = await Promise.all([
                supabase
                    .from('prescriptions')
                    .select('created_at, patient_id')
                    .eq('clinic_id', clinic.id)
                    .eq('doctor_id', user.id)
                    .gte('created_at', sevenDaysAgo),
                supabase
                    .from('visits')
                    .select('created_at, status')
                    .eq('clinic_id', clinic.id)
                    .eq('status', 'completed')
                    .or(doctorFilter)
                    .gte('created_at', sevenDaysAgo)
            ]);

            let myTodayCount = 0;
            const seenCountPerDay: Record<string, number> = {};

            if (myRecentRx && myRecentRx.length > 0) {
                myRecentRx.forEach(p => {
                    const pDate = new Date(p.created_at);
                    const day = format(pDate, 'yyyy-MM-dd');
                    seenCountPerDay[day] = (seenCountPerDay[day] || 0) + 1;
                    if (pDate >= startOfDay(new Date())) {
                        myTodayCount++;
                    }
                });
            } else if (myRecentVisits && myRecentVisits.length > 0) {
                myRecentVisits.forEach(v => {
                    const vDate = new Date(v.created_at);
                    const day = format(vDate, 'yyyy-MM-dd');
                    seenCountPerDay[day] = (seenCountPerDay[day] || 0) + 1;
                    if (vDate >= startOfDay(new Date())) {
                        myTodayCount++;
                    }
                });
            }

            last7Days.forEach(d => {
                d.count = seenCountPerDay[d.fullDate] || 0;
            });

            // 4. Demographics (Age + Gender) — Fetch ALL unique treated patients in safe batches of 200
            const allPatientIds = Array.from(myUniquePatients);
            const allDocPatients: any[] = [];
            const BATCH_SIZE = 200;
            for (let i = 0; i < allPatientIds.length; i += BATCH_SIZE) {
                const batchIds = allPatientIds.slice(i, i + BATCH_SIZE);
                const { data: batchPatients } = await supabase
                    .from('patients')
                    .select('id, sex, age, dob, created_at')
                    .eq('clinic_id', clinic.id)
                    .in('id', batchIds);
                if (batchPatients && batchPatients.length > 0) {
                    allDocPatients.push(...batchPatients);
                }
            }

            let demoData: any[] = [];
            if (allDocPatients.length > 0) {
                const ageThreshold = 18;
                let men = 0;
                let women = 0;
                let boys = 0;
                let girls = 0;
                let other = 0;

                allDocPatients.forEach(p => {
                    const sexNorm = String(p.sex || '').trim().toLowerCase();
                    const ageVal = getPatientCurrentAge(p) ?? p.age ?? 0;
                    const isAdult = ageVal >= ageThreshold;

                    if (sexNorm === 'male') {
                        if (isAdult) men++;
                        else boys++;
                    } else if (sexNorm === 'female') {
                        if (isAdult) women++;
                        else girls++;
                    } else {
                        other++;
                    }
                });

                demoData = [
                    { name: 'Men (>= 18)', value: men, color: '#0ea5e9' },
                    { name: 'Women (>= 18)', value: women, color: '#ec4899' },
                    { name: 'Boys (< 18)', value: boys, color: '#10b981' },
                    { name: 'Girls (< 18)', value: girls, color: '#f59e0b' },
                    { name: 'Other', value: other, color: '#8b5cf6' }
                ].filter(d => d.value > 0);
            }

            // 5. Recent Activity — Filtered exclusively for this doctor account
            const { data: myActivityRx } = await supabase
                .from('prescriptions')
                .select('id, created_at, visit_id, patient_id, patients(name, age, dob, created_at, sex)')
                .eq('clinic_id', clinic.id)
                .eq('doctor_id', user.id)
                .order('created_at', { ascending: false })
                .limit(8);

            let recentActivityList: any[] = [];
            if (myActivityRx && myActivityRx.length > 0) {
                recentActivityList = myActivityRx.map(rx => ({
                    id: rx.id,
                    created_at: rx.created_at,
                    status: 'completed',
                    patients: rx.patients
                }));
            } else {
                const { data: myActivityVisits } = await supabase
                    .from('visits')
                    .select('id, created_at, status, patients(name, age, dob, created_at, sex)')
                    .eq('clinic_id', clinic.id)
                    .or(doctorFilter)
                    .order('created_at', { ascending: false })
                    .limit(8);
                recentActivityList = myActivityVisits || [];
            }

            // 6. Protocols List & Personal Rx Insights (lightweight: created_at, diagnosis only, limit 250)
            const [{ data: protocolData }, { data: myInsightsRx }] = await Promise.all([
                supabase
                    .from('medicine_protocols')
                    .select('*')
                    .eq('clinic_id', clinic.id)
                    .order('name'),
                supabase
                    .from('prescriptions')
                    .select('id, patient_id, created_at, diagnosis')
                    .eq('clinic_id', clinic.id)
                    .eq('doctor_id', user.id)
                    .order('created_at', { ascending: false })
                    .limit(250),
            ]);
            setProtocols(protocolData || []);

            // Compute doctor's Peak Consulting Hours & Top Conditions Treated from real prescriptions
            const hourCounts: Record<number, number> = {};
            const condCounts: Record<string, number> = {};
            (myInsightsRx || []).forEach((rx: any) => {
                if (rx.created_at) {
                    const hr = new Date(rx.created_at).getHours();
                    hourCounts[hr] = (hourCounts[hr] || 0) + 1;
                }
                if (typeof rx.diagnosis === 'string' && rx.diagnosis.trim()) {
                    rx.diagnosis
                        .split(/[/,;]+/)
                        .map((d: string) => d.trim().toUpperCase())
                        .filter((d: string) => d.length > 1)
                        .forEach((d: string) => {
                            condCounts[d] = (condCounts[d] || 0) + 1;
                        });
                }
            });

            const peakHoursData = Object.entries(hourCounts)
                .map(([hrStr, count]) => {
                    const hr = Number(hrStr);
                    const suffix = hr >= 12 ? 'pm' : 'am';
                    const h12 = hr % 12 === 0 ? 12 : hr % 12;
                    return { hr, hour: `${h12}${suffix}`, count };
                })
                .sort((a, b) => a.hr - b.hr)
                .map(({ hour, count }) => ({ hour, count }));

            const topConditionsData = Object.entries(condCounts)
                .map(([name, count]) => ({ name, count }))
                .sort((a, b) => b.count - a.count)
                .slice(0, 6);

            setStats({
                totalPatients: allDocPatients.length > 0 ? allDocPatients.length : myUniquePatients.size,
                todayPatients: myTodayCount,
                weeklyData: last7Days,
                demographics: demoData,
                peakHours: peakHoursData,
                topConditions: topConditionsData,
                diagnosisRecords: (myInsightsRx || []).map((rx: any, idx: number) => ({
                    patientId: rx.patient_id,
                    fallbackId: rx.id || idx,
                    diagnosis: rx.diagnosis,
                })),
                recentActivity: recentActivityList
            });

        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    }

    const handleUpdateProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!user?.id || !profile) return;
        setSaving(true);
        try {
            // 1. Sanitize Inputs
            const sData = {
                full_name: sanitizeText(profile.full_name, 100),
                qualifications: sanitizeText(profile.qualifications || '', 200),
                registration_id: sanitizeText(profile.registration_id || '', 50),
                clinic_name: sanitizeText(profile.clinic_name || '', 100),
                clinic_address: sanitizeText(profile.clinic_address || '', 500),
                clinic_phone: profile.clinic_phone ? profile.clinic_phone.trim() : '',
            };

            // Mandatory Doctor Registration ID Legitimacy Verification (India NMC / State Medical Councils)
            if (sData.registration_id) {
                const verification = await verifyIndianDoctorRegId(sData.registration_id);
                if (!verification.valid) {
                    toast.error(verification.error || "Invalid Medical Registration ID format.", { duration: 5000 });
                    setSaving(false);
                    return;
                }
                sData.registration_id = verification.formattedId;
                toast.success(`Registration ID Verified: ${verification.council || 'Medical Council Verified'}`);
            }

            if (sData.clinic_phone && !validatePhone(sData.clinic_phone)) {
                toast.error("Invalid clinic phone format");
                setSaving(false);
                return;
            }

            // Update profiles table (only columns that actually exist in DB)
            const nextAvatarUrl = profile.avatar_url ?? null;
            const profilePayload: any = {
                full_name: sData.full_name,
                qualifications: sData.qualifications,
                registration_id: sData.registration_id,
                signature_data: profile.signature_data,
                avatar_url: nextAvatarUrl,
                theme: theme
            };

            // Always update bio JSON for all doctors (preserving clinic branding fields + digital signature toggle)
            const curBio: any = parseProfileBio(profile.bio);
            curBio.digital_signature_enabled = digitalSignatureEnabled;

            if (isClinicOwner) {
                profilePayload.clinic_name = sData.clinic_name;
                profilePayload.clinic_address = sData.clinic_address;
                profilePayload.clinic_phone = sData.clinic_phone;
                if (profile.clinic_photo) curBio.clinic_photo = profile.clinic_photo;
                if (watermarkUrl) curBio.clinic_watermark = watermarkUrl;
                curBio.prescription_header_mode = headerMode;
                curBio.clinic_caption = clinicCaption;
            }
            const nextBioStr = JSON.stringify(curBio);
            profilePayload.bio = nextBioStr;

            const { data: updatedProf, error } = await supabase
                .from('profiles')
                .update(profilePayload)
                .eq('user_id', user.id)
                .select('id')
                .maybeSingle();

            if (error) throw error;
            if (!updatedProf) {
                const { error: upsertErr } = await supabase
                    .from('profiles')
                    .upsert({
                        user_id: user.id,
                        email: user.email,
                        clinic_id: clinic?.id || null,
                        role: roles?.[0] || 'doctor',
                        ...profilePayload
                    }, { onConflict: 'user_id' });
                if (upsertErr) throw upsertErr;
            }

            try {
                localStorage.setItem(`prescripto_sig_enabled_${user.id}`, String(digitalSignatureEnabled));
            } catch { /* ignore */ }
            // If the user switched from an uploaded photo to a preset/default, free the old storage file now.
            if (savedAvatarUrl && savedAvatarUrl !== nextAvatarUrl) {
                const clinicFolder = clinic?.id || profile.clinic_id;
                if (clinicFolder) {
                    await removeStoredAvatarFiles(clinicFolder, user.id);
                }
            }
            setSavedAvatarUrl(nextAvatarUrl);
            setProfile(p => p ? { ...p, bio: nextBioStr, avatar_url: nextAvatarUrl } : p);
            clearPrescriptionProfileCache(user.id);
            queryClient.invalidateQueries({ queryKey: ['myProfile', user.id] });

            // 2. Update Clinic Branding (ONLY if true owner of this clinic and only existing columns)
            if (isClinicOwner && clinic?.id) {
                if (sData.clinic_name) localStorage.setItem(`prescripto_clinic_name_${clinic.id}`, sData.clinic_name);
                if (sData.clinic_address) localStorage.setItem(`prescripto_clinic_address_${clinic.id}`, sData.clinic_address);
                if (sData.clinic_phone) localStorage.setItem(`prescripto_clinic_phone_${clinic.id}`, sData.clinic_phone);

                const { error: clinicError } = await supabase
                    .from('clinics')
                    .update({
                        name: sData.clinic_name,
                        address: sData.clinic_address,
                        phone: sData.clinic_phone
                    })
                    .eq('id', clinic.id);
                if (clinicError) {
                    console.warn('Clinic info update warning:', clinicError);
                }
            }

            toast.success('Profile and settings updated successfully');
            await refreshAuth().catch(() => {});
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || 'Failed to update profile');
        } finally {
            setSaving(false);
        }
    };

    const handleToggleDigitalSignature = async (checked: boolean) => {
        setDigitalSignatureEnabled(checked);
        if (!user?.id) return;

        try {
            localStorage.setItem(`prescripto_sig_enabled_${user.id}`, String(checked));
        } catch { /* ignore */ }
        clearPrescriptionProfileCache(user.id);

        try {
            const curBio = parseProfileBio(profile?.bio);
            curBio.digital_signature_enabled = checked;
            const nextBioStr = JSON.stringify(curBio);
            setProfile(p => p ? { ...p, bio: nextBioStr } : {
                id: user.id,
                full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Doctor',
                email: user.email,
                bio: nextBioStr
            });

            const { data: updatedRow, error } = await supabase
                .from('profiles')
                .update({ bio: nextBioStr })
                .eq('user_id', user.id)
                .select('id')
                .maybeSingle();
            if (error) throw error;

            if (!updatedRow) {
                const { error: upsertErr } = await supabase
                    .from('profiles')
                    .upsert({
                        user_id: user.id,
                        full_name: profile?.full_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'Doctor',
                        email: user.email,
                        clinic_id: clinic?.id || null,
                        role: roles?.[0] || 'doctor',
                        bio: nextBioStr
                    }, { onConflict: 'user_id' });
                if (upsertErr) throw upsertErr;
            }

            queryClient.invalidateQueries({ queryKey: ['myProfile', user.id] });
            await refreshAuth().catch(() => {});
            toast.success(
                checked
                    ? 'Digital Signature ON — You can upload/draw a signature and it will appear on prescriptions.'
                    : 'Digital Signature OFF — Prescriptions will stay blank for manual signing.'
            );
        } catch (err: any) {
            toast.error(err?.message || 'Failed to update digital signature setting');
        }
    };

    const handleClinicPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!isClinicOwner) {
            toast.error('Only the Clinic Owner can change the clinic branding photo.');
            return;
        }
        const file = e.target.files?.[0];
        if (!file || !user?.id || !clinic?.id) return;

        if (!file.type.startsWith('image/')) {
            toast.error('Please upload an image file');
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            toast.error('Image size must be less than 10MB');
            return;
        }

        setClinicUploading(true);
        try {
            // 1. Client-side compress / optimize image while preserving PNG transparency
            const { blob, mime, ext } = await fileToOptimizedBlob(file, 1200, 0.9);

            // 2. Clear previous clinic-branding files from storage to prevent stale collisions
            try {
                const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
                const oldBrandFiles = list?.filter(f => f.name.startsWith('clinic-branding')) || [];
                if (oldBrandFiles.length > 0) {
                    await supabase.storage.from('avatars').remove(oldBrandFiles.map(f => `${clinic.id}/${f.name}`));
                }
            } catch (cleanupErr) {
                console.warn('Old branding cleanup warning:', cleanupErr);
            }

            // 3. Upload directly to Supabase Storage bucket 'avatars' with clinic ID prefix for RLS compliance
            const filePath = `${clinic.id}/clinic-branding.${ext}`;
            const { error: uploadError } = await supabase.storage
                .from('avatars')
                .upload(filePath, blob, {
                    contentType: mime,
                    upsert: true
                });

            if (uploadError) throw uploadError;

            // 4. Obtain public URL from Supabase Storage
            const { data: { publicUrl } } = supabase.storage
                .from('avatars')
                .getPublicUrl(filePath);

            const finalUrl = `${publicUrl}?t=${Date.now()}`;

            // 5. Save metadata reference in profiles.bio as clean JSON
            try {
                let currentMeta: any = {};
                if (profile?.bio) {
                    try { currentMeta = JSON.parse(profile.bio); } catch(e) { /* ignore */ }
                }
                const updatedMeta = { ...currentMeta, clinic_photo: finalUrl };
                await supabase.from('profiles').update({ bio: JSON.stringify(updatedMeta) }).eq('user_id', user.id);
            } catch (bioErr) {
                console.warn('Bio update warning:', bioErr);
            }

            // 6. Update local state so it displays immediately
            setProfile(prev => prev ? { ...prev, clinic_photo: finalUrl } : null);
            setOwnerProfile(prev => prev ? { ...prev, clinic_photo: finalUrl } : null);

            toast.success('Clinic logo stored in Supabase Storage successfully');
            refreshAuth().catch(() => {});
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || 'Failed to upload clinic photo');
        } finally {
            setClinicUploading(false);
            if (clinicFileInputRef.current) clinicFileInputRef.current.value = '';
        }
    };

    const handleDeleteClinicPhoto = () => {
        if (!isClinicOwner) {
            toast.error('Only the Clinic Owner can delete the clinic photo.');
            return;
        }
        if (!clinic?.id) return;
        setMediaDeleteConfirm('clinic_photo');
    };

    const executeDeleteClinicPhoto = async () => {
        if (!isClinicOwner || !clinic?.id) return;
        setClinicUploading(true);
        try {
            // 1. Remove all clinic-branding files from Supabase Storage avatars bucket
            const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
            const oldBrandFiles = list?.filter(f => f.name.startsWith('clinic-branding')) || [];
            if (oldBrandFiles.length > 0) {
                await supabase.storage.from('avatars').remove(oldBrandFiles.map(f => `${clinic.id}/${f.name}`));
            }

            // 2. Clear clinic_photo metadata in profiles.bio
            try {
                let currentMeta: any = {};
                if (profile?.bio) {
                    try { currentMeta = JSON.parse(profile.bio); } catch(e) { /* ignore */ }
                }
                delete currentMeta.clinic_photo;
                await supabase.from('profiles').update({ bio: JSON.stringify(currentMeta) }).eq('user_id', user?.id);
            } catch(e) { /* ignore */ }

            // 3. Update local state
            setProfile(prev => prev ? { ...prev, clinic_photo: undefined } : null);
            setOwnerProfile(prev => prev ? { ...prev, clinic_photo: null } : null);
            toast.success('Clinic photo removed');
            refreshAuth().catch(() => {});
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || 'Failed to delete clinic photo');
        } finally {
            setClinicUploading(false);
        }
    };

    const handleWatermarkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!isClinicOwner) {
            toast.error('Only the Clinic Owner can change the clinic watermark.');
            return;
        }
        const file = e.target.files?.[0];
        if (!file || !user?.id || !clinic?.id) return;

        if (!file.type.startsWith('image/')) {
            toast.error('Please upload an image file (PNG recommended for transparent background)');
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            toast.error('Image size must be less than 10MB');
            return;
        }

        setWatermarkUploading(true);
        try {
            // 1. Optimize image (preserving PNG transparency for watermark!)
            const { blob, mime, ext } = await fileToOptimizedBlob(file, 1600, 0.9);

            // 2. Clear previous watermark files from storage to prevent collisions
            try {
                const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
                const oldWmFiles = list?.filter(f => f.name.startsWith('clinic-watermark')) || [];
                if (oldWmFiles.length > 0) {
                    await supabase.storage.from('avatars').remove(oldWmFiles.map(f => `${clinic.id}/${f.name}`));
                }
            } catch (cleanupErr) {
                console.warn('Old watermark cleanup warning:', cleanupErr);
            }

            // 3. Upload to Supabase Storage
            const filePath = `${clinic.id}/clinic-watermark.${ext}`;
            const { error: uploadError } = await supabase.storage
                .from('avatars')
                .upload(filePath, blob, {
                    contentType: mime,
                    upsert: true
                });

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('avatars')
                .getPublicUrl(filePath);

            const finalUrl = `${publicUrl}?t=${Date.now()}`;

            // 4. Save in profiles.bio JSON
            try {
                let currentMeta: any = {};
                if (profile?.bio) {
                    try { currentMeta = JSON.parse(profile.bio); } catch(e) { /* ignore */ }
                }
                const updatedMeta = {
                    ...currentMeta,
                    clinic_watermark: finalUrl,
                    prescription_header_mode: headerMode
                };
                await supabase.from('profiles').update({ bio: JSON.stringify(updatedMeta) }).eq('user_id', user.id);
            } catch (bioErr) {
                console.warn('Bio watermark update warning:', bioErr);
            }

            setWatermarkUrl(finalUrl);
            setOwnerProfile((prev: any) => prev ? { ...prev, clinic_watermark: finalUrl } : null);
            localStorage.setItem(`prescripto_clinic_watermark_${clinic.id}`, finalUrl);

            toast.success('Prescription watermark saved successfully!');
            refreshAuth().catch(() => {});
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || 'Failed to upload watermark');
        } finally {
            setWatermarkUploading(false);
            if (watermarkFileInputRef.current) watermarkFileInputRef.current.value = '';
        }
    };

    const handleDeleteWatermark = () => {
        if (!isClinicOwner) {
            toast.error('Only the Clinic Owner can delete the clinic watermark.');
            return;
        }
        if (!clinic?.id) return;
        setMediaDeleteConfirm('watermark');
    };

    const executeDeleteWatermark = async () => {
        if (!isClinicOwner || !clinic?.id) return;
        setWatermarkUploading(true);
        try {
            const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
            const wmFiles = list?.filter(f => f.name.startsWith('clinic-watermark')) || [];
            if (wmFiles.length > 0) {
                await supabase.storage.from('avatars').remove(wmFiles.map(f => `${clinic.id}/${f.name}`));
            }

            try {
                let currentMeta: any = {};
                if (profile?.bio) {
                    try { currentMeta = JSON.parse(profile.bio); } catch(e) { /* ignore */ }
                }
                delete currentMeta.clinic_watermark;
                await supabase.from('profiles').update({ bio: JSON.stringify(currentMeta) }).eq('user_id', user?.id);
            } catch(e) { /* ignore */ }

            setWatermarkUrl(null);
            setOwnerProfile((prev: any) => prev ? { ...prev, clinic_watermark: null } : null);
            localStorage.removeItem(`prescripto_clinic_watermark_${clinic.id}`);

            toast.success('Prescription watermark removed');
            refreshAuth().catch(() => {});
        } catch (err: any) {
            console.error(err);
            toast.error(err.message || 'Failed to remove watermark');
        } finally {
            setWatermarkUploading(false);
        }
    };

    const handleHeaderModeChange = async (mode: 'name' | 'logo' | 'both') => {
        if (!isClinicOwner) {
            toast.error('Only the Clinic Owner can change the prescription header style.');
            return;
        }
        setHeaderMode(mode);
        if (clinic?.id) {
            localStorage.setItem(`prescripto_clinic_header_mode_${clinic.id}`, mode);
        }

        try {
            let currentMeta: any = {};
            if (profile?.bio) {
                try { currentMeta = JSON.parse(profile.bio); } catch(e) { /* ignore */ }
            }
            const updatedMeta = {
                ...currentMeta,
                prescription_header_mode: mode
            };
            if (watermarkUrl) updatedMeta.clinic_watermark = watermarkUrl;
            await supabase.from('profiles').update({ bio: JSON.stringify(updatedMeta) }).eq('user_id', user?.id);
            const modeLabel = mode === 'name' ? 'Clinic Name (Text)' : mode === 'logo' ? 'Clinic Logo (Display Photo)' : 'Both (Logo & Name)';
            toast.success(`Prescription header style updated: ${modeLabel}`);
        } catch (e: any) {
            console.warn('Failed to save header mode preference:', e);
        }
    };

    const handleCaptionChange = (val: string) => {
        setClinicCaption(val);
        if (clinic?.id) {
            localStorage.setItem(`prescripto_clinic_caption_${clinic.id}`, val);
        }
    };

    const handleSaveCaption = async (val?: string) => {
        const toSave = val !== undefined ? val : clinicCaption;
        if (!isClinicOwner) {
            toast.error('Only the Clinic Owner can change the prescription tagline/caption.');
            return;
        }
        if (clinic?.id) {
            localStorage.setItem(`prescripto_clinic_caption_${clinic.id}`, toSave);
        }
        try {
            let currentMeta: any = {};
            if (profile?.bio) {
                try { currentMeta = JSON.parse(profile.bio); } catch(e) { /* ignore */ }
            }
            const updatedMeta = {
                ...currentMeta,
                clinic_caption: toSave
            };
            if (watermarkUrl) updatedMeta.clinic_watermark = watermarkUrl;
            if (headerMode) updatedMeta.prescription_header_mode = headerMode;
            await supabase.from('profiles').update({ bio: JSON.stringify(updatedMeta) }).eq('user_id', user?.id);
            toast.success(toSave ? `Tagline updated: "${toSave}"` : 'Tagline cleared (hidden from prescription)');
        } catch (e: any) {
            console.warn('Failed to save caption preference:', e);
            toast.error('Failed to save caption');
        }
    };

    const clearPendingAvatar = () => {
        if (pendingAvatarPreview) URL.revokeObjectURL(pendingAvatarPreview);
        setPendingAvatarFile(null);
        setPendingAvatarPreview(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    // Stage the chosen file locally. Nothing is uploaded or saved until the user clicks Save Photo.
    const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !user?.id) return;

        if (!file.type.startsWith('image/')) {
            toast.error('Please upload an image file');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            toast.error('Image size must be less than 10MB');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }

        if (pendingAvatarPreview) URL.revokeObjectURL(pendingAvatarPreview);
        setPendingAvatarFile(file);
        setPendingAvatarPreview(URL.createObjectURL(file));
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleSaveAvatar = async () => {
        if (!pendingAvatarFile || !user?.id) return;
        const clinicFolder = clinic?.id || profile?.clinic_id;
        if (!clinicFolder) {
            toast.error('Clinic folder is missing. Cannot save the profile photo.');
            return;
        }

        setSavingAvatar(true);
        try {
            // 1. Compress the pending image to a clean JPEG Blob
            const compressed = await fileToOptimizedBlob(pendingAvatarFile, 600, 0.85);
            const blob = compressed?.blob ?? pendingAvatarFile;

            // 2. Upload with a unique name so the new photo always loads fresh
            const fileName = `avatar-${user.id}-${Date.now()}.jpg`;
            const filePath = `${clinicFolder}/${fileName}`;
            const { error: uploadError } = await supabase.storage
                .from('avatars')
                .upload(filePath, blob, {
                    contentType: 'image/jpeg',
                    upsert: false
                });
            if (uploadError) throw uploadError;

            // 3. Public URL with cache-buster
            const { data: { publicUrl } } = supabase.storage
                .from('avatars')
                .getPublicUrl(filePath);
            const finalUrl = `${publicUrl}?t=${Date.now()}`;

            // 4. Save to profile DB. If this fails, remove the new file to keep storage clean.
            const { error: updateError } = await supabase
                .from('profiles')
                .update({ avatar_url: finalUrl })
                .eq('user_id', user.id);
            if (updateError) {
                await supabase.storage.from('avatars').remove([filePath]).catch(() => {});
                throw updateError;
            }

            // 5. Delete old avatar files from storage immediately (frees space)
            await removeStoredAvatarFiles(clinicFolder, user.id, fileName);

            setProfile(prev => prev ? { ...prev, avatar_url: finalUrl } : null);
            setSavedAvatarUrl(finalUrl);
            clearPendingAvatar();
            clearPrescriptionProfileCache(user.id);
            queryClient.invalidateQueries({ queryKey: ['myProfile', user.id] });
            await refreshAuth().catch(() => {});
            toast.success('Profile photo saved');
        } catch (err: any) {
            console.error(err);
            toast.error(err?.message || 'Failed to save photo');
        } finally {
            setSavingAvatar(false);
        }
    };

    const handleDeletePhoto = () => {
        if (!user?.id) return;
        if (!profile?.avatar_url && !pendingAvatarFile) return;
        setMediaDeleteConfirm('avatar');
    };

    const handleDownloadProfilePhoto = async () => {
        setDownloadingPhoto(true);
        try {
            let blob: Blob;
            const clinicFolder = clinic?.id || profile?.clinic_id;
            if (profile?.avatar_url?.startsWith('http') && clinicFolder && user?.id) {
                const { data, error } = await supabase.storage
                    .from('avatars')
                    .download(`${clinicFolder}/avatar-${user.id}.jpg`);
                if (error) throw error;
                blob = data;
            } else {
                const response = await fetch(getAvatarUrl(profile?.avatar_url));
                if (!response.ok) throw new Error('Could not download this profile photo.');
                blob = await response.blob();
            }
            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = objectUrl;
            link.download = 'profile-photo.jpg';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
            toast.success('Profile photo downloaded to your device.');
        } catch (error: any) {
            toast.error(error?.message || 'Could not download the profile photo.');
        } finally {
            setDownloadingPhoto(false);
        }
    };

    const executeDeletePhoto = async () => {
        if (!user?.id) return;
        setUploading(true);
        try {
            const clinicFolder = clinic?.id || profile?.clinic_id;
            if (clinicFolder) {
                await removeStoredAvatarFiles(clinicFolder, user.id);
            }

            // Reset profile to the default avatar
            const { error: updateError } = await supabase
                .from('profiles')
                .update({ avatar_url: null })
                .eq('user_id', user.id);
            if (updateError) throw updateError;

            clearPendingAvatar();
            setProfile(prev => prev ? { ...prev, avatar_url: null } : null);
            setSavedAvatarUrl(null);
            clearPrescriptionProfileCache(user.id);
            queryClient.invalidateQueries({ queryKey: ['myProfile', user.id] });
            await refreshAuth().catch(() => {});
            toast.success('Profile photo removed — default photo is active');
        } catch (err: any) {
            console.error(err);
            toast.error(err?.message || 'Failed to delete photo');
        } finally {
            setUploading(false);
        }
    };

    async function fetchProtocols() {
        if (!clinic?.id) return;
        const { data } = await supabase
            .from('medicine_protocols')
            .select('*')
            .eq('clinic_id', clinic.id)
            .order('name');
        setProtocols(data || []);
    }

    const handleSaveProtocol = async () => {
        if (!newProtocolName || newProtocolMedicines.length === 0 || !clinic?.id) return;
        setIsSavingProtocol(true);
        try {
            if (editingProtocolId) {
                const { error } = await supabase
                    .from('medicine_protocols')
                    .update({
                        name: newProtocolName,
                        medicines: newProtocolMedicines
                    })
                    .eq('id', editingProtocolId);
                if (error) throw error;
                toast.success('Protocol updated successfully');
            } else {
                const { error } = await supabase.from('medicine_protocols').insert({
                    name: newProtocolName,
                    clinic_id: clinic.id,
                    medicines: newProtocolMedicines
                });
                if (error) throw error;
                toast.success('Protocol saved successfully');
            }
            
            setNewProtocolName('');
            setNewProtocolMedicines([]);
            setEditingProtocolId(null);
            setShowAddProtocolDialog(false);
            fetchProtocols();
        } catch (err: any) {
            toast.error(err.message);
        } finally {
            setIsSavingProtocol(false);
        }
    };

    const handleEditProtocol = (protocol: any) => {
        setEditingProtocolId(protocol.id);
        setNewProtocolName(protocol.name);
        setNewProtocolMedicines(protocol.medicines || []);
        setShowAddProtocolDialog(true);
    };

    const handleAddNewProtocol = () => {
        setEditingProtocolId(null);
        setNewProtocolName('');
        setNewProtocolMedicines([{ type: 'Tab.', name: '', dosage: '', frequency: '', duration: '', route: '', instructions: '' }]);
        setShowAddProtocolDialog(true);
    };

    const [deleteProtocolTarget, setDeleteProtocolTarget] = useState<{ id: string; name: string } | null>(null);
    const [deletingProtocol, setDeletingProtocol] = useState(false);

    const confirmDeleteProtocol = async () => {
        if (!deleteProtocolTarget) return;
        setDeletingProtocol(true);
        try {
            const { error } = await supabase.from('medicine_protocols').delete().eq('id', deleteProtocolTarget.id);
            if (error) throw error;
            toast.success('Protocol deleted');
            setDeleteProtocolTarget(null);
            fetchProtocols();
        } catch (err: any) {
            toast.error(err.message);
        } finally {
            setDeletingProtocol(false);
        }
    };

    const handleTabChange = (value: string) => {
        setActiveTab(value);
        localStorage.setItem('profileActiveTab', value);
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[60vh]">
                <Loader2 className="w-10 h-10 animate-spin text-blue-600" />
            </div>
        );
    }

    return (
        <div className="w-full space-y-6 sm:space-y-8 font-jakarta-sans pb-24">

            {/* Header Section: Doctor Profile Card + Large Illustration on Right outside white box */}
            <div className="flex flex-col xl:flex-row items-center justify-between gap-6">
                {/* Left/Main: Doctor Profile Card */}
                <div className="flex-1 w-full min-w-0 flex flex-col sm:flex-row items-center sm:items-start gap-5 sm:gap-6 p-5 sm:p-6 rounded-3xl sm:rounded-[2.5rem] bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800/80 shadow-xs overflow-hidden text-center sm:text-left">
                        {/* Profile Photo Card */}
                        <div className="relative group perspective-1000 shrink-0">
                            <div
                                role="button"
                                tabIndex={0}
                                aria-label="Open profile photo"
                                onClick={() => setImagePreviewUrl(pendingAvatarPreview || getAvatarUrl(profile?.avatar_url))}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        setImagePreviewUrl(pendingAvatarPreview || getAvatarUrl(profile?.avatar_url));
                                    }
                                }}
                                className="w-28 h-36 sm:w-36 sm:h-44 rounded-2xl sm:rounded-[2rem] bg-slate-100 dark:bg-slate-800 shadow-lg overflow-hidden flex items-center justify-center transform transition-all duration-500 group-hover:scale-105 border-4 border-slate-900/[0.06] dark:border-slate-800 relative cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                                <img
                                    src={pendingAvatarPreview || getAvatarUrl(profile?.avatar_url)}
                                    className="w-full h-full object-cover"
                                    alt="Profile"
                                    onError={(e) => {
                                        e.currentTarget.onerror = null;
                                        e.currentTarget.src = AVATAR_OPTIONS[2].url;
                                    }}
                                />
                                <div className="absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-black/40 to-transparent pointer-events-none" />
                            </div>
                            <input
                                type="file"
                                ref={fileInputRef}
                                onChange={handlePhotoUpload}
                                className="hidden"
                                accept="image/*"
                            />
                            <div className="absolute -bottom-2 -right-2 bg-emerald-500 text-white p-1.5 sm:p-2 rounded-2xl border-4 border-slate-900/[0.06] dark:border-slate-800 shadow-xl z-20">
                                <CheckCircle2 className="w-4 h-4" />
                            </div>
                        </div>

                        <div className="space-y-2 max-w-xl min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                                <h1 className="text-2xl sm:text-3xl md:text-4xl font-black tracking-tight text-slate-900 dark:text-slate-50">
                                    {profile?.full_name || 'Dr. Doctor'}
                                </h1>
                                {roles.map(role => (
                                    <span key={role} className="bg-slate-900 dark:bg-slate-50 dark:text-slate-900 text-white text-[10px] px-3 py-0.5 rounded-full font-black uppercase tracking-widest">
                                        {role}
                                    </span>
                                ))}
                            </div>
                            <p className="text-primary font-bold text-sm sm:text-base tracking-tight">
                                {profile?.qualifications || "Update your credentials"}
                            </p>
                            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-slate-500 dark:text-slate-400 text-xs font-medium pt-0.5">
                                <div className="flex items-center gap-1.5 bg-slate-100/80 dark:bg-slate-800/80 px-2.5 py-1 rounded-xl">
                                    <Mail className="w-3.5 h-3.5 text-primary" />
                                    <span className="truncate max-w-[190px]">{user?.email}</span>
                                </div>
                                {profile?.registration_id && (
                                    <div className="flex items-center gap-1.5 bg-slate-100/80 dark:bg-slate-800/80 px-2.5 py-1 rounded-xl font-bold text-slate-700 dark:text-slate-300">
                                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                                        <span>Reg: {profile.registration_id}</span>
                                    </div>
                                )}
                            </div>
                            {(pendingAvatarFile || pendingAvatarPreview) && (
                                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-2">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400">
                                        New photo selected — click Save Photo to apply
                                    </span>
                                </div>
                            )}
                            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 justify-center sm:justify-start pt-2.5">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={savingAvatar}
                                    className="rounded-full border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 gap-1.5 font-bold h-9 px-4 text-xs shadow-xs hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                                    onClick={() => fileInputRef.current?.click()}
                                >
                                    <Camera className="w-3.5 h-3.5" />
                                    Change Photo
                                </Button>
                                {pendingAvatarFile && (
                                    <>
                                        <Button
                                            type="button"
                                            size="sm"
                                            disabled={savingAvatar}
                                            onClick={() => void handleSaveAvatar()}
                                            className="rounded-full bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 font-bold h-9 px-4 text-xs whitespace-nowrap"
                                        >
                                            {savingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                            Save Photo
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            disabled={savingAvatar}
                                            onClick={clearPendingAvatar}
                                            className="rounded-full gap-1.5 font-bold h-9 px-4 text-xs whitespace-nowrap"
                                        >
                                            Cancel
                                        </Button>
                                    </>
                                )}
                                {(profile?.avatar_url || pendingAvatarFile) && !pendingAvatarFile && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={uploading}
                                        onClick={handleDeletePhoto}
                                        className="rounded-full border-red-500/25 bg-red-500/[0.08] text-red-600 hover:bg-red-500/[0.14] gap-1.5 font-bold h-9 px-4 text-xs whitespace-nowrap"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Remove Photo
                                    </Button>
                                )}
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="rounded-full border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 gap-1.5 font-bold h-9 px-4 text-xs shadow-xs hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                                    onClick={() => handleTabChange('settings')}
                                >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Edit Profile
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void signOut()}
                                    className="rounded-full border-red-500/25 bg-red-500/[0.08] text-red-600 hover:bg-red-500/[0.14] hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 gap-1.5 font-bold h-9 px-4 text-xs active:scale-95 transition-all whitespace-nowrap"
                                >
                                    <LogOut className="w-3.5 h-3.5" /> Sign Out
                                </Button>
                            </div>
                        </div>
                    </div>

                {/* Right: Transparent Animated/Vector Profile Image OUTSIDE the white card box */}
                <div className="flex justify-center xl:justify-end shrink-0">
                    <img 
                      src={profileImg} 
                      alt="Doctor Profile" 
                      className="h-28 sm:h-36 md:h-40 lg:h-44 w-auto object-contain select-none pointer-events-none drop-shadow-sm" 
                    />
                </div>
            </div>

            <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full space-y-6 sm:space-y-8">
                <div className="bg-slate-900/[0.06] dark:bg-white/[0.08] p-1.5 rounded-full border border-slate-900/[0.05] dark:border-white/[0.08] w-fit max-w-full flex items-center gap-1 overflow-x-auto scrollbar-none shadow-inner">
                    {[
                        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
                        { id: 'analytics', label: 'Analytics', icon: BarChart3 },
                        { id: 'protocols', label: 'Protocols', icon: Stethoscope },
                        { id: 'settings', label: 'Doctor Settings', icon: User },
                    ].map((t) => {
                        const Icon = t.icon;
                        const isActive = activeTab === t.id;
                        return (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => handleTabChange(t.id)}
                                className={cn(
                                    "relative z-10 flex items-center justify-center gap-1.5 rounded-full px-3.5 sm:px-5 py-2 font-extrabold text-[11px] sm:text-xs uppercase tracking-wider transition-colors whitespace-nowrap shrink-0",
                                    isActive
                                        ? "text-slate-900 dark:text-white"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                {isActive && (
                                    <motion.span
                                        layoutId="profile-tab-pill"
                                        transition={{ type: "spring", stiffness: 460, damping: 34 }}
                                        className="absolute inset-0 rounded-full bg-white dark:bg-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.12)] -z-10"
                                    />
                                )}
                                <Icon className="w-3.5 h-3.5 shrink-0" />
                                <span>{t.label}</span>
                            </button>
                        );
                    })}
                </div>

                <SwipeableTabContent
                    tabs={['overview', 'analytics', 'protocols', 'settings'] as const}
                    value={(activeTab as 'overview' | 'analytics' | 'protocols' | 'settings')}
                    onChange={(next) => handleTabChange(next)}
                >
                <TabsContent value="overview" className="space-y-6 focus-visible:outline-none">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        {/* Card 1: Total Patients Treated — Clean Apple Glass (no harsh top color bar) */}
                        <Card className="rounded-[26px] hover:shadow-lg transition-all relative overflow-hidden group">
                            <CardContent className="p-7 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div className="p-3 rounded-2xl bg-primary/10 text-primary">
                                        <Users className="w-5 h-5" />
                                    </div>
                                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-900/[0.05] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                                        Lifetime
                                    </span>
                                </div>
                                <div>
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Total Patients Treated</p>
                                    <h3 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white mt-1 tabular-nums">
                                        {stats.totalPatients.toLocaleString()}
                                    </h3>
                                </div>
                                <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium pt-1">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                    <span>Verified Consultations Recorded</span>
                                </div>
                            </CardContent>
                        </Card>

                        {/* Card 2: Saved Protocols — Clean Apple Glass (no harsh top color bar) */}
                        <Card className="rounded-[26px] hover:shadow-lg transition-all relative overflow-hidden group">
                            <CardContent className="p-7 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div className="p-3 rounded-2xl bg-primary/10 text-primary">
                                        <FileSignature className="w-5 h-5" />
                                    </div>
                                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-900/[0.05] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                                        Rx Templates
                                    </span>
                                </div>
                                <div>
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Saved Protocols</p>
                                    <h3 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white mt-1 tabular-nums">
                                        {protocols.length}
                                    </h3>
                                </div>
                                <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium pt-1">
                                    <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                                    <span>Fast 1-Click Prescription Bundles</span>
                                </div>
                            </CardContent>
                        </Card>

                        {/* Card 3: Practice Snapshot & Readiness (replaces redundant Quick Actions) */}
                        <Card className="rounded-[26px] hover:shadow-lg transition-all p-7 flex flex-col justify-between gap-4">
                            <div className="flex items-center justify-between">
                                <h4 className="text-[11px] font-black uppercase tracking-widest text-muted-foreground">Practice Readiness</h4>
                                <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                    {stats.todayPatients} today
                                </span>
                            </div>
                            <div className="space-y-2.5 text-xs">
                                <div className="flex items-center justify-between p-2.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.06]">
                                    <span className="font-semibold text-muted-foreground">Registration ID</span>
                                    <span className={cn("font-black", (profile as any)?.registration_id ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600")}>
                                        {(profile as any)?.registration_id ? 'Added' : 'Missing'}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between p-2.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.06]">
                                    <span className="font-semibold text-muted-foreground">Digital Signature</span>
                                    <span className={cn("font-black", digitalSignatureEnabled ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500")}>
                                        {digitalSignatureEnabled ? 'Enabled' : 'Off'}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between p-2.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.06]">
                                    <span className="font-semibold text-muted-foreground">Top Condition</span>
                                    <span className="font-black text-foreground truncate max-w-[140px]">
                                        {stats.topConditions[0]?.name || '—'}
                                    </span>
                                </div>
                            </div>
                        </Card>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 pt-4">
                        {/* Activity Timeline */}
                        <Card className="border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/90 shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)] overflow-hidden">
                            <CardHeader className="border-b border-slate-50 dark:border-slate-800 px-8 py-6">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <div className="w-2 h-2 rounded-full bg-emerald-500" />
                                        <CardTitle className="text-sm font-black uppercase tracking-widest dark:text-slate-100">Clinic Timeline</CardTitle>
                                    </div>
                                    <Activity className="w-4 h-4 text-slate-300 dark:text-slate-700" />
                                </div>
                            </CardHeader>
                            <CardContent className="p-0">
                                {stats.recentActivity.length === 0 ? (
                                    <div className="p-12 text-center space-y-3">
                                        <Activity className="w-8 h-8 text-muted-foreground/30 mx-auto" />
                                        <p className="text-xs font-bold text-muted-foreground">No recent patient visits recorded yet</p>
                                    </div>
                                ) : (
                                    <div className="divide-y divide-slate-50 dark:divide-slate-800">
                                        {stats.recentActivity.map((visit) => {
                                            const vDate = new Date(visit.created_at);
                                            let timeLabel = '';
                                            if (isToday(vDate)) {
                                                timeLabel = `Today, ${format(vDate, 'h:mm a')}`;
                                            } else if (isYesterday(vDate)) {
                                                timeLabel = `Yesterday, ${format(vDate, 'h:mm a')}`;
                                            } else {
                                                timeLabel = format(vDate, 'dd MMM, h:mm a');
                                            }
                                            const relativeTime = formatDistanceToNow(vDate, { addSuffix: true });

                                            return (
                                                <div key={visit.id} className="p-5 hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between group">
                                                    <div className="flex items-center gap-3.5 min-w-0">
                                                        <div className="relative shrink-0">
                                                            <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-black text-slate-500 dark:text-slate-400 group-hover:bg-emerald-50 dark:group-hover:bg-emerald-950/50 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-all">
                                                                {visit.patients?.name?.charAt(0) || 'P'}
                                                            </div>
                                                            <div className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-white/90 dark:bg-slate-900/90 flex items-center justify-center shadow-xs">
                                                                {visit.status === 'completed' ? <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" /> : <Clock className="w-2.5 h-2.5 text-amber-500" />}
                                                            </div>
                                                        </div>
                                                        <div className="min-w-0">
                                                            <p className="font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                                                                {visit.patients?.name || 'Walk-in Patient'}
                                                            </p>
                                                            <p className="text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-0.5">
                                                                {visit.status === 'completed' ? 'Consultation Finished' : 'Waiting in Queue'}
                                                            </p>
                                                        </div>
                                                    </div>
                                                    <div className="text-right shrink-0 pl-3">
                                                        <p className="text-xs font-black text-slate-900 dark:text-slate-100">
                                                            {timeLabel}
                                                        </p>
                                                        <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 mt-0.5">
                                                            {relativeTime}
                                                        </p>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                                <Button
                                    variant="ghost"
                                    className="w-full h-14 rounded-none text-slate-700 dark:text-slate-300 hover:text-emerald-600 font-bold text-xs uppercase tracking-widest hover:bg-slate-50 dark:hover:bg-slate-800 border-t border-slate-50 dark:border-slate-800"
                                    onClick={() => handleTabChange('analytics')}
                                >
                                    See All Activity <ArrowRight className="w-4 h-4 ml-2" />
                                </Button>
                            </CardContent>
                        </Card>

                        {/* Mini Analytics */}
                        <Card className="rounded-[26px] overflow-hidden p-8 flex flex-col">
                            <div className="flex items-center justify-between mb-8">
                                <div>
                                    <h3 className="text-sm font-black uppercase tracking-widest text-muted-foreground">Weekly Performance</h3>
                                    <p className="text-xs text-muted-foreground font-medium mt-0.5">Patient volume across last 7 days</p>
                                </div>
                                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-900/50">
                                    <TrendingUp className="w-4 h-4" />
                                </div>
                            </div>
                            <div className="h-64 mt-auto">
                                <ResponsiveContainer width="100%" height="100%">
                                    <AreaChart data={stats.weeklyData}>
                                        <defs>
                                            <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                                                <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                                        <XAxis
                                            dataKey="date"
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontWeight: 800 }}
                                        />
                                        <Tooltip content={<CustomTooltip />} />
                                        <Area type="monotone" dataKey="count" stroke="#10b981" strokeWidth={3.5} fillOpacity={1} fill="url(#colorCount)" />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        </Card>
                    </div>

                    <DiagnosisVennCard
                        records={stats.diagnosisRecords}
                        title="Diagnosis Overlap (Your Patients)"
                        description="Filter up to 3 diagnoses to see unique patients and overlapping conditions"
                    />
                </TabsContent>

                <TabsContent value="analytics" className="space-y-8 focus-visible:outline-none">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                        <Card className="rounded-[26px] p-5 md:p-8 space-y-6 transition-all duration-300">
                            <div className="flex items-center justify-between">
                                <div>
                                    <CardTitle className="text-2xl font-black tracking-tight mb-1 dark:text-slate-100">Patient Volume Trend</CardTitle>
                                    <CardDescription className="dark:text-slate-400">Visualizing your individual clinical flow over the last 7 days.</CardDescription>
                                </div>
                                <div className="bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 p-3 rounded-2xl border border-emerald-100 dark:border-emerald-900/50">
                                    <Activity className="w-6 h-6" />
                                </div>
                            </div>
                            <div className="h-[300px] md:h-[400px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={stats.weeklyData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                                        <XAxis
                                            dataKey="date"
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12, fontWeight: 700 }}
                                        />
                                        <YAxis
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }}
                                        />
                                        <Tooltip
                                            cursor={{ fill: 'hsl(var(--muted))', fillOpacity: 0.65, radius: 8 }}
                                            content={<CustomTooltip />}
                                        />
                                        <Bar dataKey="count" fill="#10b981" radius={[6, 6, 0, 0]} barSize={40} />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </Card>

                        <Card className="rounded-[26px] p-5 md:p-8 space-y-6 flex flex-col transition-all duration-300">
                            <div>
                                <CardTitle className="text-2xl font-black tracking-tight mb-1 dark:text-slate-100">Demographics</CardTitle>
                                <CardDescription className="dark:text-slate-400">Your patients' age and gender distribution.</CardDescription>
                            </div>
                            {stats.demographics.length === 0 ? (
                                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-2">
                                    <Users className="w-10 h-10 text-muted-foreground/30 mx-auto" />
                                    <p className="text-xs font-bold text-muted-foreground">No demographic data recorded for this account yet</p>
                                    <p className="text-[11px] text-muted-foreground/70 max-w-xs">
                                        Patient distribution will automatically appear as you consult and prescribe for patients.
                                    </p>
                                </div>
                            ) : (
                                <>
                                    {(() => {
                                        const demoTotal = stats.demographics.reduce((sum, item) => sum + item.value, 0);
                                        return (
                                            <>
                                                <div className="h-[300px] md:h-[450px] relative flex-1">
                                                    <ResponsiveContainer width="100%" height="100%">
                                                        <RePieChart>
                                                            <Pie
                                                                data={stats.demographics}
                                                                innerRadius="65%"
                                                                outerRadius="90%"
                                                                paddingAngle={2}
                                                                dataKey="value"
                                                                stroke="none"
                                                            >
                                                                {stats.demographics.map((entry, index) => (
                                                                    <Cell key={`cell-${index}`} fill={entry.color} />
                                                                ))}
                                                            </Pie>
                                                            <Tooltip content={<CustomTooltip />} />
                                                        </RePieChart>
                                                    </ResponsiveContainer>
                                                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                                                        <p className="text-3xl md:text-5xl font-black dark:text-slate-100 leading-none">{demoTotal}</p>
                                                        <p className="text-[8px] md:text-[10px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-1 text-center">Patients</p>
                                                    </div>
                                                </div>

                                                <div className="space-y-3">
                                                    {stats.demographics.map(d => {
                                                        const pct = demoTotal > 0 ? Math.round((d.value / demoTotal) * 100) : 0;
                                                        return (
                                                            <div key={d.name} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
                                                                <div className="flex items-center gap-2">
                                                                    <div className="w-3 h-3 rounded-full" style={{ background: d.color }} />
                                                                    <span className="text-sm font-bold text-slate-700 dark:text-slate-200">{d.name}</span>
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <span className="text-xs font-bold text-muted-foreground tabular-nums">{d.value}</span>
                                                                    <span className="text-sm font-black text-slate-900 dark:text-white tabular-nums">{pct}%</span>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </>
                                        );
                                    })()}
                                </>
                            )}
                        </Card>
                    </div>

                    {/* Doctor-Specific Insights Row: Peak Consulting Hours & Top Conditions Treated */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                        <Card className="rounded-[26px] p-5 md:p-8 space-y-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <CardTitle className="text-2xl font-black tracking-tight mb-1 dark:text-slate-100">Peak Consulting Hours</CardTitle>
                                    <CardDescription className="dark:text-slate-400">Your busiest clinic hours across your recent prescriptions.</CardDescription>
                                </div>
                                <div className="p-3 rounded-2xl bg-primary/10 text-primary">
                                    <Clock className="w-5 h-5" />
                                </div>
                            </div>
                            {stats.peakHours.length === 0 ? (
                                <div className="h-[240px] flex items-center justify-center text-xs font-bold text-muted-foreground">
                                    No prescription timing data yet.
                                </div>
                            ) : (
                                <div className="h-[260px] w-full">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <AreaChart data={stats.peakHours} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                                            <defs>
                                                <linearGradient id="docPeakGrad" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                                                    <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0.02} />
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                                            <XAxis
                                                dataKey="hour"
                                                axisLine={false}
                                                tickLine={false}
                                                tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11, fontWeight: 700 }}
                                            />
                                            <YAxis
                                                axisLine={false}
                                                tickLine={false}
                                                tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10 }}
                                            />
                                            <Tooltip content={<CustomTooltip />} />
                                            <Area type="monotone" dataKey="count" name="Patients" stroke="hsl(var(--primary))" strokeWidth={3} fill="url(#docPeakGrad)" />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </Card>

                        <Card className="rounded-[26px] p-5 md:p-8 space-y-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <CardTitle className="text-2xl font-black tracking-tight mb-1 dark:text-slate-100">Top Conditions Treated</CardTitle>
                                    <CardDescription className="dark:text-slate-400">Most frequent diagnoses in your prescriptions.</CardDescription>
                                </div>
                                <div className="p-3 rounded-2xl bg-primary/10 text-primary">
                                    <Stethoscope className="w-5 h-5" />
                                </div>
                            </div>
                            {stats.topConditions.length === 0 ? (
                                <div className="h-[240px] flex items-center justify-center text-xs font-bold text-muted-foreground">
                                    No diagnosis records yet.
                                </div>
                            ) : (
                                <div className="space-y-3 pt-1">
                                    {(() => {
                                        const maxCount = Math.max(...stats.topConditions.map((c) => c.count), 1);
                                        return stats.topConditions.map((cond) => (
                                            <div key={cond.name} className="space-y-1.5">
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="font-extrabold text-slate-800 dark:text-slate-100 truncate pr-2">{cond.name}</span>
                                                    <span className="font-black text-primary tabular-nums shrink-0">{cond.count}</span>
                                                </div>
                                                <div className="h-2.5 w-full rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] overflow-hidden">
                                                    <div
                                                        className="h-full rounded-full bg-primary transition-all duration-500"
                                                        style={{ width: `${Math.max(8, Math.round((cond.count / maxCount) * 100))}%` }}
                                                    />
                                                </div>
                                            </div>
                                        ));
                                    })()}
                                </div>
                            )}
                        </Card>
                    </div>

                    <DiagnosisVennCard
                        records={stats.diagnosisRecords}
                        title="Diagnosis Overlap (Your Patients)"
                        description="Filter up to 3 diagnoses to see unique patients and overlapping conditions"
                    />
                </TabsContent>


                <TabsContent value="protocols" className="space-y-6 focus-visible:outline-none">
                    <Card className="rounded-[26px] p-6 sm:p-8">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
                            <div>
                                <CardTitle className="text-3xl font-black tracking-tighter mb-1 dark:text-slate-100">Medicine Protocols</CardTitle>
                                <CardDescription className="dark:text-slate-400">Save common medicine combinations as reusable favorites.</CardDescription>
                            </div>
                            <Button
                                onClick={handleAddNewProtocol}
                                className="bg-slate-900 dark:bg-slate-50 dark:text-slate-900 text-white font-black uppercase text-[10px] tracking-widest px-8 rounded-full h-auto py-3 shadow-lg"
                            >
                                <Plus className="w-3.5 h-3.5 mr-2" /> Create New Protocol
                            </Button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {protocols.map((p, i) => (
                                <Card key={p.id} className="group relative rounded-[24px] hover:border-primary/40 transition-all hover:shadow-xl hover:-translate-y-0.5 overflow-hidden">
                                    <div className="absolute top-0 left-0 w-full h-1 bg-blue-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                                    <CardContent className="p-6 space-y-4">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="p-2 bg-blue-50 dark:bg-blue-900/40 rounded-xl">
                                                    <HeartPulse className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                                                </div>
                                                <h4 className="font-black text-slate-900 dark:text-slate-100 leading-tight">{p.name}</h4>
                                            </div>
                                            <div className="flex items-center gap-1">
                                                <Button 
                                                    variant="ghost" 
                                                    size="icon" 
                                                    onClick={() => handleEditProtocol(p)}
                                                    className="h-8 w-8 text-blue-400 hover:text-blue-600 hover:bg-blue-50 rounded-full"
                                                    title="Edit Protocol"
                                                >
                                                    <Pencil className="w-4 h-4" />
                                                </Button>
                                                <Button 
                                                    variant="ghost" 
                                                    size="icon" 
                                                    onClick={() => setDeleteProtocolTarget({ id: p.id, name: p.name })}
                                                    className="h-8 w-8 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                                                    title="Delete Protocol"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </Button>
                                            </div>
                                        </div>
                                        <div className="space-y-2">
                                            {p.medicines.slice(0, 3).map((m: any, idx: number) => (
                                                <div key={idx} className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                                                    <div className="w-1 h-1 rounded-full bg-slate-300" />
                                                    {m.name} {m.dosage && <span className="text-[10px] opacity-60">({m.dosage})</span>}
                                                </div>
                                            ))}
                                            {p.medicines.length > 3 && (
                                                <p className="text-[10px] font-black text-blue-500 uppercase tracking-widest pt-1">
                                                    + {p.medicines.length - 3} more medicines
                                                </p>
                                            )}
                                        </div>
                                    </CardContent>
                                    <div className="border-t border-slate-50 dark:border-slate-700 p-4 flex items-center justify-between text-[11px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                                        <span>Ready to use</span>
                                        <span className="text-blue-500">{p.medicines.length} items</span>
                                    </div>
                                </Card>
                            ))}
                            {protocols.length === 0 && (
                                <div className="col-span-full py-20 text-center space-y-4">
                                    <div className="w-20 h-20 bg-muted rounded-full flex items-center justify-center mx-auto">
                                        <Stethoscope className="w-8 h-8 text-muted-foreground/30" />
                                    </div>
                                    <p className="text-muted-foreground font-bold uppercase tracking-widest text-xs">No protocols saved yet</p>
                                    <Button variant="outline" size="sm" onClick={handleAddNewProtocol} className="rounded-full">Create Your First</Button>
                                </div>
                            )}
                        </div>
                    </Card>
                </TabsContent>

                <TabsContent value="settings" className="focus-visible:outline-none space-y-6">
                    <form onSubmit={handleUpdateProfile} className="space-y-6">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8 items-start">
                            {/* Left Column: Doctor Professional Credentials */}
                            <div className="space-y-6">
                                <Card className="rounded-[26px] p-6 sm:p-8 space-y-6">
                                    <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-white/10">
                                        <div className="flex items-center gap-3">
                                            <div className="p-2.5 bg-blue-50 dark:bg-blue-950/40 text-blue-600 rounded-xl">
                                                <User className="w-5 h-5" />
                                            </div>
                                            <div>
                                                <h3 className="text-xl font-black tracking-tight text-slate-900 dark:text-slate-100">Doctor Professional Identity</h3>
                                                <p className="text-xs text-slate-400 dark:text-slate-500 font-medium">Your credentials shown dynamically on prescriptions & reports</p>
                                            </div>
                                        </div>
                                        <Badge className="bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 text-[9px] uppercase font-black px-2.5 py-0.5 rounded-full">
                                            Doctor Specific
                                        </Badge>
                                    </div>

                                    <div className="space-y-4">
                                        <div className="space-y-1.5">
                                            <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                                                <span>Doctor Display Name</span>
                                                <span className="text-red-500 font-bold">*</span>
                                            </Label>
                                            <Input
                                                value={profile?.full_name || ''}
                                                onChange={e => setProfile(p => ({ ...p!, full_name: e.target.value }))}
                                                required
                                                placeholder="e.g. Dr. John Doe"
                                                className="h-11 border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 rounded-xl px-4 font-bold text-sm"
                                            />
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                                                <span>Primary Medical Qualifications</span>
                                                <span className="text-red-500 font-bold">*</span>
                                            </Label>
                                            <Input
                                                value={profile?.qualifications || ''}
                                                onChange={e => setProfile(p => ({ ...p!, qualifications: e.target.value }))}
                                                required
                                                placeholder="e.g. MBBS, MD, CCEBDM"
                                                className="h-11 border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 rounded-xl px-4 font-bold text-sm"
                                            />
                                        </div>

                                        <div className="space-y-1.5">
                                            <div className="flex items-center justify-between">
                                                <Label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                                                    <span>Medical Registration ID (India NMC / State Council)</span>
                                                    <span className="text-red-500 font-bold">*</span>
                                                </Label>
                                                <span className="text-[10px] text-emerald-600 font-bold">Verified Check</span>
                                            </div>
                                            <Input
                                                value={profile?.registration_id || ''}
                                                onChange={e => setProfile(p => ({ ...p!, registration_id: e.target.value }))}
                                                required
                                                placeholder="e.g. 152590 or TN/152590"
                                                className="h-11 border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 rounded-xl px-4 font-bold text-sm"
                                            />
                                            <p className="text-[10px] text-slate-400 font-medium">Validated against Indian State Medical Council & National Medical Commission registers.</p>
                                        </div>

                                        <div className="space-y-2 pt-2">
                                            <Label className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Doctor Passport Avatar</Label>
                                            <div className="grid grid-cols-5 gap-2 p-3 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-800">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        clearPendingAvatar();
                                                        setProfile(p => ({ ...p!, avatar_url: null }));
                                                    }}
                                                    className={cn(
                                                        "relative aspect-square rounded-xl overflow-hidden border-2 transition-all hover:scale-105 bg-white dark:bg-slate-800 shadow-xs flex items-center justify-center",
                                                        !profile?.avatar_url ? "border-primary ring-2 ring-primary/30 scale-105" : "border-slate-200 dark:border-slate-700 opacity-75 hover:opacity-100"
                                                    )}
                                                    title="Default Avatar"
                                                >
                                                    <img src={AVATAR_OPTIONS[2].url} className="w-full h-full object-cover" alt="Default Avatar" />
                                                    <span className="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[8px] font-black uppercase tracking-wider py-0.5">Default</span>
                                                    {!profile?.avatar_url && (
                                                        <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                                                            <CheckCircle2 className="w-5 h-5 text-primary drop-shadow-sm" />
                                                        </div>
                                                    )}
                                                </button>
                                                {AVATAR_OPTIONS.map((opt) => (
                                                    <button
                                                        key={opt.url}
                                                        type="button"
                                                        onClick={() => {
                                                            clearPendingAvatar();
                                                            setProfile(p => ({ ...p!, avatar_url: opt.url }));
                                                        }}
                                                        className={cn(
                                                            "relative aspect-square rounded-xl overflow-hidden border-2 transition-all hover:scale-105 bg-white dark:bg-slate-800 shadow-xs",
                                                            profile?.avatar_url === opt.url ? "border-primary ring-2 ring-primary/30 scale-105" : "border-slate-200 dark:border-slate-700 opacity-75 hover:opacity-100"
                                                        )}
                                                        title={opt.name}
                                                    >
                                                        <img src={opt.url} className="w-full h-full object-cover" alt={opt.name} />
                                                        {profile?.avatar_url === opt.url && (
                                                            <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                                                                <CheckCircle2 className="w-5 h-5 text-primary drop-shadow-sm" />
                                                            </div>
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    disabled={savingAvatar}
                                                    onClick={() => fileInputRef.current?.click()}
                                                    className="rounded-full gap-1.5 font-bold h-8 px-3 text-[11px]"
                                                >
                                                    <Camera className="w-3.5 h-3.5" /> Upload Custom Photo
                                                </Button>
                                                {pendingAvatarFile && (
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        disabled={savingAvatar}
                                                        onClick={() => void handleSaveAvatar()}
                                                        className="rounded-full gap-1.5 font-bold h-8 px-3 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white"
                                                    >
                                                        {savingAvatar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                                        Save Photo
                                                    </Button>
                                                )}
                                                {profile?.avatar_url && (
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        size="sm"
                                                        disabled={uploading}
                                                        onClick={handleDeletePhoto}
                                                        className="rounded-full gap-1.5 font-bold h-8 px-3 text-[11px] text-red-600 border-red-200"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" /> Use Default Photo
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </Card>
                            </div>

                            {/* Right Column: Digital Signature & Clinic Settings Guidance */}
                            <div className="space-y-6">
                                <Card className="rounded-[26px] p-6 sm:p-8 space-y-6">
                                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200/60 dark:border-white/10">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="p-2.5 bg-amber-50 dark:bg-amber-900/40 rounded-xl shrink-0">
                                                <FileSignature className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <h3 className="text-xl font-black tracking-tight dark:text-slate-100">Digital Signature</h3>
                                                    <Badge
                                                        variant="outline"
                                                        className={cn(
                                                            "text-[10px] font-black uppercase tracking-wider px-2 py-0.5",
                                                            digitalSignatureEnabled
                                                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/60"
                                                                : "bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
                                                        )}
                                                    >
                                                        {digitalSignatureEnabled ? 'ON' : 'OFF'}
                                                    </Badge>
                                                </div>
                                                <p className="text-xs text-slate-400 dark:text-slate-500 font-medium">
                                                    {digitalSignatureEnabled
                                                        ? 'Enabled — auto-attached to your printed prescriptions'
                                                        : 'Disabled by default — doctors sign manually on printouts'}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <Switch
                                                checked={digitalSignatureEnabled}
                                                onCheckedChange={handleToggleDigitalSignature}
                                                aria-label="Toggle Digital Signature on Prescriptions"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-4">
                                        <SignaturePad
                                            disabled={!digitalSignatureEnabled}
                                            initialSignature={profile?.signature_data}
                                            onSave={(data) => setProfile(p => ({ ...p!, signature_data: data }))}
                                        />
                                        <div className="bg-slate-50 dark:bg-slate-800/50 rounded-2xl p-4 border-2 border-dashed border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center min-h-[120px]">
                                            {!digitalSignatureEnabled ? (
                                                <div className="text-center space-y-1.5 px-2">
                                                    <FileSignature className="w-8 h-8 mx-auto text-slate-400/70" />
                                                    <p className="text-xs font-extrabold text-slate-600 dark:text-slate-300">Digital Signature is OFF</p>
                                                    <p className="text-[11px] font-medium text-slate-400 dark:text-slate-500 max-w-xs mx-auto">
                                                        Turn ON the toggle above to upload or draw a signature and include it automatically on prescriptions.
                                                    </p>
                                                </div>
                                            ) : profile?.signature_data ? (
                                                <div className="space-y-2 text-center w-full">
                                                    <div className="relative group/sig mx-auto w-fit">
                                                        <img src={profile.signature_data} className="max-h-16 mx-auto contrast-125 dark:invert" alt="Preview" />
                                                        <div className="absolute -top-2 -right-2 opacity-0 group-hover/sig:opacity-100 transition-opacity">
                                                            <Button
                                                                variant="destructive"
                                                                size="icon"
                                                                onClick={(e) => {
                                                                    e.preventDefault();
                                                                    setProfile(p => ({ ...p!, signature_data: undefined }));
                                                                }}
                                                                className="h-7 w-7 rounded-full shadow-lg"
                                                                title="Delete Signature"
                                                            >
                                                                <Trash2 className="w-3.5 h-3.5" />
                                                            </Button>
                                                        </div>
                                                    </div>
                                                    <div className="flex flex-col items-center gap-0.5">
                                                        <p className="text-[10px] font-black uppercase tracking-widest text-emerald-500">Live Signature Active</p>
                                                        <button
                                                            type="button"
                                                            onClick={() => setProfile(p => ({ ...p!, signature_data: undefined }))}
                                                            className="text-[9px] font-bold text-red-500 hover:underline uppercase tracking-tighter"
                                                        >
                                                            Clear ❌
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="text-center space-y-1.5 opacity-50">
                                                    <FileSignature className="w-8 h-8 mx-auto" />
                                                    <p className="text-xs font-bold text-slate-500">Upload or draw above to set your digital signature</p>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </Card>

                                <div className="space-y-4 pt-2">
                                    <div className="space-y-1.5 text-center sm:text-left px-2">
                                        <div className="flex items-center justify-center sm:justify-start gap-2 text-blue-600 dark:text-blue-400 font-black text-xs uppercase tracking-wider">
                                            <Sparkles className="w-4 h-4" /> Doctor Clinical Identity
                                        </div>
                                        <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                                            Your name, qualifications, NMC registration number, and digital signature configured here are bound directly to your user account and dynamically populated on all prescriptions you generate.
                                        </p>
                                    </div>
                                </div>

                                <div className="p-5 rounded-2xl bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-purple-500/10 border border-blue-500/20 flex items-start gap-3">
                                    <Info className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                                    <div className="space-y-1">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">Looking for Clinic Branding & Templates?</h4>
                                        <p className="text-xs text-slate-500 font-medium leading-relaxed">
                                            Clinic name, location, contact, logos, watermarks, and prescription layout presets are managed exclusively by the Clinic Owner in the dedicated <button type="button" onClick={() => navigate(slug ? `/${slug}/settings` : '/settings')} className="font-bold text-blue-600 underline">Clinic Settings</button> page.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center justify-end pt-4">
                            <Button
                                type="submit"
                                disabled={saving}
                                className="w-full sm:w-auto font-extrabold text-xs uppercase tracking-wider px-8 sm:px-12 h-12 sm:h-14 rounded-2xl transition-all active:scale-95 gap-2"
                            >
                                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                                Save Doctor Identity
                            </Button>
                        </div>
                    </form></TabsContent>
                </SwipeableTabContent>
            </Tabs>

            {/* Add Protocol Dialog */}
            <Dialog open={showAddProtocolDialog} onOpenChange={setShowAddProtocolDialog}>
                <DialogContent className="max-w-4xl w-[95vw] p-0 overflow-hidden border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/90 dark:bg-slate-900/90 rounded-[28px] shadow-[0_24px_60px_-14px_rgba(15,23,42,0.28)]">
                    <DialogHeader className="p-6 sm:p-8 bg-white/90 dark:bg-slate-900/90 border-b border-slate-900/[0.06] dark:border-white/[0.08]">
                        <div className="flex items-center gap-4">
                            <div className="p-3 bg-primary/15 text-primary rounded-2xl">
                                <Plus className="w-6 h-6" />
                            </div>
                            <div>
                                <DialogTitle className="text-2xl font-black tracking-tight text-slate-900 dark:text-slate-100">
                                    {editingProtocolId ? 'Edit Medicine Protocol' : 'Create Medicine Protocol'}
                                </DialogTitle>
                                <DialogDescription className="font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest text-[10px] mt-1">Design a reusable set of medicines for common consults</DialogDescription>
                            </div>
                        </div>
                    </DialogHeader>

                    <div className="p-6 sm:p-8 space-y-6 max-h-[60vh] overflow-y-auto">
                        <div className="space-y-2.5">
                            <Label className="text-xs font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">Protocol Name</Label>
                            <Input
                                placeholder="e.g. Standard Viral Fever, Post-Op Care"
                                value={newProtocolName}
                                onChange={e => setNewProtocolName(e.target.value)}
                                className="h-13 bg-white/90 dark:bg-slate-800/80 border-slate-900/[0.06] dark:border-white/10 rounded-2xl font-black text-base shadow-sm"
                            />
                        </div>

                        <div className="space-y-4">
                            <div className="flex items-center justify-between ml-1">
                                <Label className="text-xs font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">Medicines in Protocol</Label>
                            </div>

                            <div className="space-y-4">
                                {newProtocolMedicines.map((m, idx) => (
                                    <div key={idx} className="p-5 bg-white/90 dark:bg-slate-800/75 rounded-[24px] border border-slate-900/[0.06] dark:border-white/10 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.08)] space-y-4 animate-in fade-in slide-in-from-top-2 duration-300 relative group/row">
                                        <div className="space-y-4">
                                            {/* Row 1: Type + Name + Trash */}
                                            <div className="grid grid-cols-12 gap-3 items-end">
                                                <div className="col-span-12 md:col-span-2 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">Type</Label>
                                                    <select
                                                        value={m.type || 'Tab.'}
                                                        onChange={e => {
                                                            const updated = [...newProtocolMedicines];
                                                            updated[idx].type = e.target.value;
                                                            setNewProtocolMedicines(updated);
                                                        }}
                                                        className="w-full h-11 rounded-xl bg-slate-50 dark:bg-slate-900 border-none font-bold text-xs px-3 focus:ring-2 focus:ring-blue-500 appearance-none shadow-sm cursor-pointer"
                                                    >
                                                        {['Tab.', 'Syr.', 'Inj.', 'Cap.', 'Sac.', 'Oin.', 'cr.', 'drops.', 'Lot.', 'Susp.', 'Pdr.'].map(t => (
                                                            <option key={t} value={t}>{t}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="col-span-12 md:col-span-9 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">Medicine Name</Label>
                                                    <Input
                                                        value={m.name}
                                                        onChange={e => {
                                                            const updated = [...newProtocolMedicines];
                                                            updated[idx].name = e.target.value;
                                                            setNewProtocolMedicines(updated);
                                                        }}
                                                        placeholder="e.g. Paracetamol 650mg"
                                                        className="h-11 rounded-xl bg-slate-50 dark:bg-slate-900 border-none font-bold shadow-sm"
                                                    />
                                                </div>
                                                <div className="col-span-12 md:col-span-1 pb-0.5 flex justify-end">
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon"
                                                        onClick={() => setNewProtocolMedicines(newProtocolMedicines.filter((_, i) => i !== idx))}
                                                        className="text-red-400 hover:text-red-600 hover:bg-red-50 rounded-full h-11 w-11 transition-colors shrink-0"
                                                    >
                                                        <Trash2 className="w-5 h-5" />
                                                    </Button>
                                                </div>
                                            </div>

                                            {/* Row 2: Dosage + Route + Frequency + Remarks */}
                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-4 border-t border-slate-50 dark:border-slate-800">
                                                <div className="col-span-6 md:col-span-2 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 ml-1">
                                                        {(m.type === 'Oin.' || m.type === 'cr.' || m.type === 'drops.' || m.type === 'Sac.') ? 'Count' : 'Dosage'}
                                                    </Label>
                                                    <Input
                                                        value={m.dosage || m['count'] || ''}
                                                        onChange={e => {
                                                            const updated = [...newProtocolMedicines];
                                                            if (m.type === 'Oin.' || m.type === 'cr.' || m.type === 'drops.' || m.type === 'Sac.') {
                                                                updated[idx].count = e.target.value;
                                                            } else {
                                                                updated[idx].dosage = e.target.value;
                                                            }
                                                            setNewProtocolMedicines(updated);
                                                        }}
                                                        placeholder={(m.type === 'Oin.' || m.type === 'cr.' || m.type === 'drops.' || m.type === 'Sac.') ? "1 Tube" : "500mg"}
                                                        className="h-11 rounded-xl bg-slate-50 dark:bg-slate-900 border-none font-bold shadow-sm"
                                                    />
                                                </div>

                                                <div className="col-span-6 md:col-span-2 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-blue-400 dark:text-blue-500 ml-1">Route</Label>
                                                    <Input
                                                        value={m.route || ''}
                                                        onChange={e => {
                                                            const updated = [...newProtocolMedicines];
                                                            updated[idx].route = e.target.value;
                                                            setNewProtocolMedicines(updated);
                                                        }}
                                                        placeholder="Oral / I.M"
                                                        className="h-11 rounded-xl bg-blue-50/50 dark:bg-blue-900/10 border-none font-bold text-blue-600 dark:text-blue-400 shadow-sm"
                                                    />
                                                </div>

                                                <div className="col-span-6 md:col-span-3 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-purple-400 dark:text-purple-500 ml-1">Frequency</Label>
                                                    <div className="relative group/freq overflow-visible">
                                                        <Input
                                                            value={m.frequency}
                                                            onChange={e => {
                                                                const updated = [...newProtocolMedicines];
                                                                updated[idx].frequency = e.target.value;
                                                                setNewProtocolMedicines(updated);
                                                            }}
                                                            placeholder="1-0-1"
                                                            className="h-11 rounded-xl bg-purple-50/50 dark:bg-purple-900/10 border-none font-bold text-xs pr-10 shadow-sm text-purple-700 dark:text-purple-400"
                                                        />
                                                        <Popover open={openFreqPopoverIndex === idx} onOpenChange={(open) => setOpenFreqPopoverIndex(open ? idx : null)}>
                                                            <PopoverTrigger asChild>
                                                                <Button 
                                                                    variant="ghost" 
                                                                    size="icon" 
                                                                    className="absolute right-0 top-0 h-11 w-10 hover:bg-purple-100 dark:hover:bg-purple-900/40 rounded-r-xl transition-colors"
                                                                >
                                                                    <ChevronDown className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                                                                </Button>
                                                            </PopoverTrigger>
                                                            <PopoverContent className="w-[180px] p-0 shadow-2xl border-slate-100 dark:border-slate-800 rounded-2xl overflow-hidden" align="end">
                                                                <div className="p-1.5 bg-white/90 dark:bg-slate-900/90 max-h-60 overflow-y-auto">
                                                                    {(m.type === 'Inj.' ? ['Stat', 'SOS', 'Once daily', 'Twice daily'] : ['1-0-1', '1-1-1', '0-0-1', '1-0-0', '0-1-0', 'Before food', 'After food']).map(freq => (
                                                                        <button
                                                                            key={freq}
                                                                            type="button"
                                                                            className="w-full text-left px-3 py-2.5 text-xs font-bold hover:bg-purple-50 dark:hover:bg-purple-900/30 text-slate-700 dark:text-slate-300 rounded-lg transition-colors"
                                                                            onClick={() => {
                                                                                const updated = [...newProtocolMedicines];
                                                                                updated[idx].frequency = freq;
                                                                                setNewProtocolMedicines(updated);
                                                                                setOpenFreqPopoverIndex(null);
                                                                            }}
                                                                        >
                                                                            {freq}
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            </PopoverContent>
                                                        </Popover>
                                                    </div>
                                                </div>

                                                <div className="col-span-6 md:col-span-2 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-orange-400 dark:text-orange-500 ml-1">Duration</Label>
                                                    <Input
                                                        value={m.duration || ''}
                                                        onChange={e => {
                                                            const updated = [...newProtocolMedicines];
                                                            updated[idx].duration = e.target.value;
                                                            setNewProtocolMedicines(updated);
                                                        }}
                                                        placeholder="5 Days"
                                                        className="h-11 rounded-xl bg-orange-50/50 dark:bg-orange-900/10 border-none font-bold text-orange-700 dark:text-orange-400 shadow-sm"
                                                    />
                                                </div>

                                                <div className="col-span-6 md:col-span-3 space-y-1.5">
                                                    <Label className="text-[10px] font-black uppercase tracking-widest text-emerald-400 dark:text-emerald-500 ml-1">Remarks</Label>
                                                    <Input
                                                        value={m.instructions || m.notes || ''}
                                                        onChange={e => {
                                                            const updated = [...newProtocolMedicines];
                                                            updated[idx].instructions = e.target.value;
                                                            updated[idx].notes = e.target.value;
                                                            setNewProtocolMedicines(updated);
                                                        }}
                                                        placeholder="After Food"
                                                        className="h-11 rounded-xl bg-emerald-50/50 dark:bg-emerald-900/10 border-none font-bold text-emerald-700 dark:text-emerald-400 shadow-sm"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                                {newProtocolMedicines.length === 0 ? (
                                    <div className="p-8 border-2 border-dashed border-slate-100 dark:border-slate-800 rounded-2xl text-center text-slate-400 font-bold text-xs uppercase tracking-widest bg-white/30">
                                        No medicines added yet
                                    </div>
                                ) : (
                                    <div className="pt-2 flex justify-center">
                                        <Button 
                                            type="button" 
                                            variant="outline" 
                                            onClick={() => setNewProtocolMedicines([...newProtocolMedicines, { type: 'Tab.', name: '', dosage: '', frequency: '', duration: '', route: '', instructions: '' }])}
                                            className="rounded-full h-11 px-8 text-[11px] font-black uppercase tracking-widest border-2 border-dashed border-primary/35 text-primary hover:bg-primary/5 transition-all hover:scale-105 active:scale-95 group"
                                        >
                                            <Plus className="w-4 h-4 mr-2 group-hover:rotate-90 transition-transform" /> Add Another Medicine
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    <DialogFooter className="p-6 sm:p-8 bg-white/90 dark:bg-slate-900/90 border-t border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between">
                        <Button variant="ghost" onClick={() => setShowAddProtocolDialog(false)} className="rounded-full font-bold h-11 px-7 uppercase text-[10px] tracking-widest dark:text-slate-300">Cancel</Button>
                        <PaperButton 
                            onClick={handleSaveProtocol} 
                            loading={isSavingProtocol}
                            icon={<Save className="w-4 h-4" />}
                            disabled={!newProtocolName || newProtocolMedicines.length === 0}
                            className="rounded-full font-black h-11 px-9 uppercase text-[10px] tracking-widest"
                        >
                            Save Protocol
                        </PaperButton>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            {/* Full-Screen Image Preview */}
            <Dialog open={!!imagePreviewUrl} onOpenChange={open => !open && setImagePreviewUrl(null)}>
                <DialogContent className="w-[calc(100vw-1rem)] max-w-5xl p-0 overflow-hidden border border-white/10 bg-black/95 rounded-3xl sm:rounded-[2.5rem] shadow-2xl">
                    <div className="relative flex min-h-[45vh] items-center justify-center p-3 pt-16 sm:min-h-[60vh] sm:p-5 sm:pt-16">
                        <img
                            src={imagePreviewUrl || ''}
                            className="max-h-[82dvh] max-w-full rounded-2xl object-contain shadow-2xl"
                            alt="Full Preview"
                        />
                        <div className="absolute inset-x-0 top-0 z-10 flex h-14 items-center justify-end gap-2 rounded-t-3xl border-b border-white/15 bg-slate-950/90 px-3 text-white shadow-lg backdrop-blur-2xl sm:rounded-t-[2.5rem]">
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <Button type="button" variant="ghost" size="icon" aria-label="Profile photo options" className="h-10 w-10 rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white">
                                        <MoreVertical className="h-5 w-5" />
                                    </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" sideOffset={8} className="w-48 rounded-2xl border-white/10 bg-slate-900/95 p-1.5 text-white shadow-2xl backdrop-blur-2xl">
                                    <DropdownMenuItem
                                        disabled={uploading}
                                        onSelect={() => {
                                            fileInputRef.current?.click();
                                            setImagePreviewUrl(null);
                                        }}
                                        className="cursor-pointer rounded-xl py-2.5 text-xs font-bold text-white focus:bg-white/10 focus:text-white"
                                    >
                                        <Camera className="mr-2 h-4 w-4" /> Browse / change photo
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                        disabled={downloadingPhoto}
                                        onSelect={() => void handleDownloadProfilePhoto()}
                                        className="cursor-pointer rounded-xl py-2.5 text-xs font-bold text-white focus:bg-white/10 focus:text-white"
                                    >
                                        {downloadingPhoto ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                                        Save to phone
                                    </DropdownMenuItem>
                                    {profile?.avatar_url?.startsWith('http') && (
                                        <DropdownMenuItem
                                            disabled={uploading}
                                            onSelect={() => {
                                                setImagePreviewUrl(null);
                                                handleDeletePhoto();
                                            }}
                                            className="cursor-pointer rounded-xl py-2.5 text-xs font-bold text-red-300 focus:bg-red-500/15 focus:text-red-200"
                                        >
                                            <Trash2 className="mr-2 h-4 w-4" /> Remove photo
                                        </DropdownMenuItem>
                                    )}
                                </DropdownMenuContent>
                            </DropdownMenu>
                            <button
                                type="button"
                                aria-label="Close profile photo preview"
                                onClick={() => setImagePreviewUrl(null)}
                                className="rounded-full border border-white/20 bg-white/10 p-2.5 text-white transition-all hover:bg-white/20 group"
                            >
                                <X className="h-5 w-5 transition-transform duration-300 group-hover:rotate-90" />
                            </button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Hold-to-Delete Medicine Protocol Dialog */}
            <Dialog open={!!deleteProtocolTarget} onOpenChange={open => !open && !deletingProtocol && setDeleteProtocolTarget(null)}>
                <DialogContent className="sm:max-w-md rounded-3xl p-6">
                    <DialogHeader className="space-y-2">
                        <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-600 flex items-center justify-center">
                            <Trash2 className="w-5 h-5" />
                        </div>
                        <DialogTitle className="text-lg font-black text-foreground">
                            Delete Protocol &quot;{deleteProtocolTarget?.name}&quot;?
                        </DialogTitle>
                        <DialogDescription className="text-xs leading-relaxed">
                            This will permanently delete this saved medicine protocol from your consultation templates.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="py-2">
                        <ShredDelete
                            loading={deletingProtocol}
                            durationMs={1500}
                            idleLabel="Hold 1.5s to Delete Protocol"
                            holdingLabel="Deleting protocol..."
                            onConfirm={confirmDeleteProtocol}
                        />
                    </div>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            disabled={deletingProtocol}
                            onClick={() => setDeleteProtocolTarget(null)}
                            className="w-full rounded-xl font-bold text-xs"
                        >
                            Cancel
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Media Removal Confirmation Dialog (Clinic Logo / Watermark / Profile Photo) */}
            <Dialog open={Boolean(mediaDeleteConfirm)} onOpenChange={(o) => !o && setMediaDeleteConfirm(null)}>
                <DialogContent className="sm:max-w-md rounded-3xl p-6">
                    <DialogHeader className="space-y-2">
                        <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-600 flex items-center justify-center">
                            <Trash2 className="w-5 h-5" />
                        </div>
                        <DialogTitle className="text-lg font-black text-foreground">
                            {mediaDeleteConfirm === 'clinic_photo'
                                ? 'Delete Clinic Photo?'
                                : mediaDeleteConfirm === 'watermark'
                                    ? 'Remove Prescription Watermark?'
                                    : 'Delete Profile Photo?'}
                        </DialogTitle>
                        <DialogDescription className="text-xs leading-relaxed">
                            {mediaDeleteConfirm === 'clinic_photo'
                                ? 'This will remove the uploaded clinic branding logo from receipts and public booking.'
                                : mediaDeleteConfirm === 'watermark'
                                    ? 'This will remove the watermark from all prescriptions generated in this clinic.'
                                    : 'This will remove your current doctor profile avatar.'}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="flex flex-row gap-2 sm:justify-end pt-2">
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setMediaDeleteConfirm(null)}
                            className="rounded-xl font-bold text-xs flex-1 sm:flex-none"
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={() => {
                                const target = mediaDeleteConfirm;
                                setMediaDeleteConfirm(null);
                                if (target === 'clinic_photo') void executeDeleteClinicPhoto();
                                else if (target === 'watermark') void executeDeleteWatermark();
                                else if (target === 'avatar') void executeDeletePhoto();
                            }}
                            className="rounded-full font-black text-xs flex-1 sm:flex-none"
                        >
                            Yes, Remove
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
