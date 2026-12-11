import React, { useRef, useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { supabase } from "@/integrations/supabase/client";
import { format, formatDistanceToNow } from "date-fns";
import { formatAge, formatPrescriptionAge, isDigitalSignatureEnabled } from '@/lib/utils';
import prescriptionLogo from '@/assets/prescriptionLogo.png';

const EXPORT_W = 1240;
const EXPORT_H = 1754;

const renderFrequencyForPrescription = (freq: string) => {
    if (!freq) return '—';
    const parts = freq.trim().split('-');
    if (parts.length === 3) {
        return (
            <span style={{ display: 'inline-flex', gap: '4px', alignItems: 'center', fontWeight: 800 }}>
                {parts.map((part, index) => {
                    const val = parseFloat(part);
                    if (isNaN(val)) return <span key={index}>{part}</span>;
                    if (val === 0) return <span key={index} style={{ color: '#cbd5e1' }}>0</span>;

                    const integer = Math.floor(val);
                    const fraction = val - integer;

                    return (
                        <span key={index} style={{ display: 'inline-flex', alignItems: 'baseline' }}>
                            {integer > 0 && <span style={{ marginRight: '3px' }}>{integer}</span>}
                            {fraction === 0.5 && (
                                <span style={{ fontSize: '0.85em', fontWeight: 700, position: 'relative', top: '-0.05em' }}>
                                    ½
                                </span>
                            )}
                        </span>
                    );
                }).reduce<React.ReactNode[]>((acc, elem, idx) => {
                    if (idx === 0) return [elem];
                    return [...acc, <span key={`dash-${idx}`} style={{ color: '#94a3b8', margin: '0 4px' }}>-</span>, elem];
                }, [])}
            </span>
        );
    }
    return freq;
};

interface VitalSign {
    label: string;
    value: any;
    unit: string;
}

interface PrescriptionTemplateProps {
    patient?: any;
    visit?: any;
    handwrittenImage?: string | string[] | null;
    diagnosis?: string;
    clinicalNotes?: string;
    medicines?: any[];
    advice?: string;
    isPrint?: boolean;
    isWritingMode?: boolean;
    // Audit data
    doctorId?: string;
    prescriptionCreatedAt?: string;
    hideShare?: boolean;
    // Overrides for doctor/clinic info
    doctorName?: string;
    doctorQualifications?: string;
    doctorRegId?: string;
    doctorSignature?: string;
    clinicName?: string;
    clinicAddress?: string;
    clinicPhone?: string;
    clinicLogo?: string;
    clinicWatermark?: string;
    clinicCaption?: string | null;
    headerMode?: 'name' | 'logo' | 'both';
    brandingOption?: 'both' | 'logo_only' | 'watermark_only' | 'none';
    hideBranding?: boolean;
    templateId?: 'classic' | 'modern' | 'minimal';
    primaryColor?: string;
    showVitalsSidebar?: boolean;
    onReady?: () => void;
}

// In-memory module-level caches for zero-latency instant rendering
interface ClinicCacheItem {
    clinic_name: string;
    clinic_address: string;
    clinic_phone: string;
    owner_id?: string;
    clinic_photo?: string | null;
    clinic_watermark?: string | null;
    clinic_caption?: string | null;
    prescription_header_mode?: 'name' | 'logo' | 'both';
    template_id?: 'classic' | 'modern' | 'minimal';
    primary_color?: string;
    show_vitals_sidebar?: boolean;
}

const clinicCache = new Map<string, ClinicCacheItem>();
const profileCache = new Map<string, any>();
const inFlightClinicPromises = new Map<string, Promise<any>>();
const clinicPrimaryDocCache = new Map<string, any>();
const inFlightClinicPromises = new Map<string, Promise<ClinicCacheItem | null>>();
const inFlightProfilePromises = new Map<string, Promise<any>>();

async function fetchClinicMetadata(clinicId: string): Promise<ClinicCacheItem | null> {
    if (!clinicId) return null;
    if (clinicCache.has(clinicId)) return clinicCache.get(clinicId)!;

    let promise = inFlightClinicPromises.get(clinicId);
    if (!promise) {
        promise = (async () => {
            const { data: clinicData } = await supabase
                .from('clinics')
                .select('id, name, address, phone, owner_id')
                .eq('id', clinicId)
                .maybeSingle();

            if (!clinicData) return null;

            let bioMeta: any = {};
            let ownerProfData: any = null;
            if (clinicData.owner_id) {
                const { data: ownerProf } = await supabase
                    .from('profiles')
                    .select('bio, clinic_address, clinic_phone, clinic_name')
                    .eq('user_id', clinicData.owner_id)
                    .maybeSingle();
                if (ownerProf) {
                    ownerProfData = ownerProf;
                    if (ownerProf.bio) {
                        try { bioMeta = JSON.parse(ownerProf.bio); } catch { }
                    }
                }
            }

            const cachedMode = localStorage.getItem(`prescripto_clinic_header_mode_${clinicData.id}`) as any;
            const cachedWm = localStorage.getItem(`prescripto_clinic_watermark_${clinicData.id}`);
            const cachedCaption = localStorage.getItem(`prescripto_clinic_caption_${clinicData.id}`);
            const cachedLogo = localStorage.getItem(`prescripto_clinic_logo_${clinicData.id}`);
            const cachedTemplate = localStorage.getItem(`prescripto_clinic_template_${clinicData.id}`) as any;
            const cachedColor = localStorage.getItem(`prescripto_clinic_color_${clinicData.id}`);
            const cachedVitals = localStorage.getItem(`prescripto_clinic_vitals_${clinicData.id}`);
            const cachedAddr = localStorage.getItem(`prescripto_clinic_address_${clinicData.id}`);
            const cachedPhone = localStorage.getItem(`prescripto_clinic_phone_${clinicData.id}`);
            const cachedName = localStorage.getItem(`prescripto_clinic_name_${clinicData.id}`);

            const item: ClinicCacheItem = {
                clinic_name: clinicData.name || ownerProfData?.clinic_name || cachedName || '',
                clinic_address: clinicData.address || ownerProfData?.clinic_address || cachedAddr || '',
                clinic_phone: clinicData.phone || ownerProfData?.clinic_phone || cachedPhone || '',
                owner_id: clinicData.owner_id,
                clinic_photo: bioMeta.clinic_photo || cachedLogo || null,
                clinic_watermark: bioMeta.clinic_watermark || cachedWm || null,
                clinic_caption: bioMeta.clinic_caption !== undefined ? bioMeta.clinic_caption : (cachedCaption ?? null),
                prescription_header_mode: (['name', 'logo', 'both'].includes(cachedMode) ? cachedMode : bioMeta.prescription_header_mode) || 'name',
                template_id: (['classic', 'modern', 'minimal'].includes(cachedTemplate) ? cachedTemplate : bioMeta.template_id) || 'classic',
                primary_color: cachedColor || bioMeta.primary_color || '#7d326c',
                show_vitals_sidebar: cachedVitals !== null ? cachedVitals === 'true' : (bioMeta.show_vitals_sidebar ?? true)
            };

            clinicCache.set(clinicId, item);
            return item;
        })().finally(() => {
            inFlightClinicPromises.delete(clinicId);
        });
        inFlightClinicPromises.set(clinicId, promise);
    }

    return promise;
}

async function fetchDoctorProfileById(docId?: string | null, clinicId?: string | null): Promise<any | null> {
    if (docId) {
        if (profileCache.has(docId)) return profileCache.get(docId);

        let promise = inFlightProfilePromises.get(docId);
        if (!promise) {
            promise = (async () => {
                // Match either user_id (auth uid) or profile row id (used by some assigned_doctor_id references)
                const { data: prof } = await supabase
                    .from('profiles')
                    .select('*')
                    .or(`user_id.eq.${docId},id.eq.${docId}`)
                    .maybeSingle();

                if (prof) {
                    profileCache.set(docId, prof);
                    if (prof.user_id) profileCache.set(prof.user_id, prof);
                    if (prof.id) profileCache.set(prof.id, prof);
                    return prof;
                }

                // Fallback to clinic primary doctor/owner if specific doctor profile wasn't found
                if (clinicId) {
                    return await fetchClinicPrimaryDoctor(clinicId);
                }
                return null;
            })().finally(() => {
                inFlightProfilePromises.delete(docId);
            });
            inFlightProfilePromises.set(docId, promise);
        }
        return promise;
    }

    if (clinicId) {
        return await fetchClinicPrimaryDoctor(clinicId);
    }

    return null;
}

async function fetchClinicPrimaryDoctor(clinicId: string): Promise<any | null> {
    if (clinicPrimaryDocCache.has(clinicId)) return clinicPrimaryDocCache.get(clinicId);

    const key = `clinic_primary_${clinicId}`;
    let promise = inFlightProfilePromises.get(key);
    if (!promise) {
        promise = (async () => {
            const { data: clinicDoctors } = await supabase
                .from('profiles')
                .select('*')
                .eq('clinic_id', clinicId)
                .in('role', ['doctor', 'owner'])
                .order('created_at', { ascending: true })
                .limit(1);

            if (clinicDoctors && clinicDoctors.length > 0) {
                const doc = clinicDoctors[0];
                clinicPrimaryDocCache.set(clinicId, doc);
                if (doc.user_id) profileCache.set(doc.user_id, doc);
                if (doc.id) profileCache.set(doc.id, doc);
                return doc;
            }
            return null;
        })().finally(() => {
            inFlightProfilePromises.delete(key);
        });
        inFlightProfilePromises.set(key, promise);
    }
    return promise;
}

export async function prefetchPrescriptionMetadata(clinicId?: string, doctorIds: (string | null | undefined)[] = []): Promise<void> {
    const tasks: Promise<any>[] = [];
    if (clinicId) {
        tasks.push(fetchClinicMetadata(clinicId).catch(() => null));
    }
    const uniqueDocIds = Array.from(new Set(doctorIds.filter((id): id is string => typeof id === 'string' && id.length > 0)));
    if (uniqueDocIds.length > 0) {
        for (const docId of uniqueDocIds) {
            tasks.push(fetchDoctorProfileById(docId, clinicId).catch(() => null));
        }
    } else if (clinicId) {
        tasks.push(fetchClinicPrimaryDoctor(clinicId).catch(() => null));
    }
    await Promise.all(tasks);
}

export function clearPrescriptionProfileCache(userId?: string) {
    if (userId) {
        profileCache.delete(userId);
        inFlightProfilePromises.delete(userId);
        clinicPrimaryDocCache.clear();
    } else {
        profileCache.clear();
        clinicPrimaryDocCache.clear();
        inFlightProfilePromises.clear();
    }
}

// Filter out invalid image data to prevent broken image icons
const isValidImage = (src: any): src is string =>
    typeof src === 'string' && src.length > 5 && (src.startsWith('data:image') || src.startsWith('http'));

const PrescriptionTemplate = React.memo(({
    patient, visit, handwrittenImage,
    diagnosis, clinicalNotes, medicines = [], advice, isPrint = false,
    isWritingMode = false,
    doctorId, prescriptionCreatedAt, hideShare = false,
    doctorName, doctorQualifications, doctorRegId, doctorSignature,
    clinicName, clinicAddress, clinicPhone,
    clinicLogo: propClinicLogo,
    clinicWatermark: propClinicWatermark,
    clinicCaption: propClinicCaption,
    headerMode: propHeaderMode,
    brandingOption: propBrandingOption,
    hideBranding = false,
    templateId: propTemplateId,
    primaryColor: propPrimaryColor,
    showVitalsSidebar: propShowVitalsSidebar
    showVitalsSidebar: propShowVitalsSidebar,
    onReady
}: PrescriptionTemplateProps) => {

    const { user: authUser } = useAuth();
    const { user: authUser, profile: authProfile, roles: authRoles } = useAuth();
    const targetClinicId = visit?.clinic_id || patient?.clinic_id;
    let targetDocId = doctorId || visit?.doctor_id;
    if (!targetDocId && authUser?.id) {
        const isAuthMedicalLead =
            authRoles.includes('doctor') ||
            authRoles.includes('owner') ||
            authRoles.includes('superadmin') ||
            authProfile?.role === 'doctor' ||
            authProfile?.role === 'owner';

        // Only default to logged-in user when no explicit doctor/assigned doctor exists AND user is a doctor/owner (never staff/receptionist)
        let targetDocId = doctorId || visit?.doctor_id || visit?.assigned_doctor_id;
        if (!targetDocId && isAuthMedicalLead && authUser?.id) {
            targetDocId = authUser.id;
        }

        // Synchronous Cache Lookup for 0ms initial render
        const cachedClinic = targetClinicId ? clinicCache.get(targetClinicId) : undefined;
        const cachedDoc = targetDocId ? profileCache.get(targetDocId) : undefined;
        const cachedDoc = targetDocId
            ? profileCache.get(targetDocId)
            : (targetClinicId ? clinicPrimaryDocCache.get(targetClinicId) : undefined);

        const [doctorProfile, setDoctorProfile] = useState<any>(() => cachedDoc || null);
        const [ownerProfile, setOwnerProfile] = useState<any>(() => {
            if (cachedClinic) {
                return {
                    clinic_name: cachedClinic.clinic_name,
                    clinic_address: cachedClinic.clinic_address,
                    clinic_phone: cachedClinic.clinic_phone
                };
            }
            return null;
        });
        const [isMetadataLoaded, setIsMetadataLoaded] = useState<boolean>(() => {
            const clinicReady = !targetClinicId || !!cachedClinic || (!!clinicName && !!propTemplateId);
            const docReady = !!doctorName || !!cachedDoc || (!targetDocId && !targetClinicId);
            return clinicReady && docReady;
        });

        const [templateId, setTemplateId] = useState<'classic' | 'modern' | 'minimal'>(() => {
            if (propTemplateId) return propTemplateId;
            if (cachedClinic?.template_id) return cachedClinic.template_id;
            if (targetClinicId) {
                const cached = localStorage.getItem(`prescripto_clinic_template_${targetClinicId}`);
                if (cached === 'modern' || cached === 'minimal' || cached === 'classic') return cached;
            }
            return 'classic';
        });

        const [primaryColor, setPrimaryColor] = useState<string>(() => {
            if (propPrimaryColor) return propPrimaryColor;
            if (cachedClinic?.primary_color) return cachedClinic.primary_color;
            if (targetClinicId) {
                const cached = localStorage.getItem(`prescripto_clinic_color_${targetClinicId}`);
                if (cached) return cached;
            }
            return '#7d326c';
        });

        const [showVitalsSidebar, setShowVitalsSidebar] = useState<boolean>(() => {
            if (propShowVitalsSidebar !== undefined) return propShowVitalsSidebar;
            if (cachedClinic?.show_vitals_sidebar !== undefined) return cachedClinic.show_vitals_sidebar;
            if (targetClinicId) {
                const cached = localStorage.getItem(`prescripto_clinic_vitals_${targetClinicId}`);
                if (cached !== null) return cached === 'true';
            }
            return true;
        });

        const [watermarkUrl, setWatermarkUrl] = useState<string | null>(() => {
            if (propClinicWatermark) return propClinicWatermark;
            if (cachedClinic?.clinic_watermark) return cachedClinic.clinic_watermark;
            if (targetClinicId) {
                return localStorage.getItem(`prescripto_clinic_watermark_${targetClinicId}`);
            }
            return null;
        });

        const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(() => {
            if (propClinicLogo) return propClinicLogo;
            if (cachedClinic?.clinic_photo) return cachedClinic.clinic_photo;
            if (targetClinicId) {
                return localStorage.getItem(`prescripto_clinic_logo_${targetClinicId}`);
            }
            return null;
        });

        const [clinicCaption, setClinicCaption] = useState<string | null>(() => {
            if (propClinicCaption !== undefined) return propClinicCaption;
            if (cachedClinic?.clinic_caption !== undefined) return cachedClinic.clinic_caption;
            if (targetClinicId) {
                return localStorage.getItem(`prescripto_clinic_caption_${targetClinicId}`);
            }
            return null;
        });

        const [headerMode, setHeaderMode] = useState<'name' | 'logo' | 'both'>(() => {
            if (propHeaderMode) return propHeaderMode;
            if (cachedClinic?.prescription_header_mode) return cachedClinic.prescription_header_mode;
            if (targetClinicId) {
                const cached = localStorage.getItem(`prescripto_clinic_header_mode_${targetClinicId}`) as any;
                if (['name', 'logo', 'both'].includes(cached)) return cached;
            }
            return 'name';
        });

        useEffect(() => {
            if (propTemplateId) setTemplateId(propTemplateId);
            if (propPrimaryColor) setPrimaryColor(propPrimaryColor);
            if (propShowVitalsSidebar !== undefined) setShowVitalsSidebar(propShowVitalsSidebar);
            if (propClinicWatermark !== undefined) setWatermarkUrl(propClinicWatermark);
            if (propClinicLogo !== undefined) setClinicLogoUrl(propClinicLogo);
            if (propClinicCaption !== undefined) setClinicCaption(propClinicCaption);
            if (propHeaderMode) setHeaderMode(propHeaderMode);
        }, [propTemplateId, propPrimaryColor, propShowVitalsSidebar, propClinicWatermark, propClinicLogo, propClinicCaption, propHeaderMode]);

        const onReadyRef = useRef(onReady);
        onReadyRef.current = onReady;

        useEffect(() => {
            let isMounted = true;

            const loadMetadata = async () => {
                const promises: Promise<any>[] = [];
                // Immediately sync from in-memory caches when target IDs change
                const syncClinic = targetClinicId ? clinicCache.get(targetClinicId) : undefined;
                const syncDoc = targetDocId
                    ? profileCache.get(targetDocId)
                    : (targetClinicId ? clinicPrimaryDocCache.get(targetClinicId) : undefined);

                // 1. Resolve Clinic Branding in parallel
                if (targetClinicId) {
                    if (clinicCache.has(targetClinicId)) {
                        const c = clinicCache.get(targetClinicId)!;
                        if (isMounted) {
                            setOwnerProfile({
                                clinic_name: c.clinic_name,
                                clinic_address: c.clinic_address,
                                clinic_phone: c.clinic_phone
                            });
                            if (c.clinic_watermark && !propClinicWatermark) setWatermarkUrl(c.clinic_watermark);
                            if (c.clinic_photo && !propClinicLogo) setClinicLogoUrl(c.clinic_photo);
                            if (c.clinic_caption !== undefined && propClinicCaption === undefined) setClinicCaption(c.clinic_caption);
                            if (c.prescription_header_mode && !propHeaderMode) setHeaderMode(c.prescription_header_mode);
                        }
                    } else {
                        let clinicPromise = inFlightClinicPromises.get(targetClinicId);
                        if (!clinicPromise) {
                            clinicPromise = (async () => {
                                const { data: clinicData } = await supabase
                                    .from('clinics')
                                    .select('id, name, address, phone, owner_id')
                                    .eq('id', targetClinicId)
                                    .maybeSingle();
                                if (syncClinic) {
                                    setOwnerProfile({
                                        clinic_name: syncClinic.clinic_name,
                                        clinic_address: syncClinic.clinic_address,
                                        clinic_phone: syncClinic.clinic_phone
                                    });
                                    if (syncClinic.clinic_watermark && !propClinicWatermark) setWatermarkUrl(syncClinic.clinic_watermark);
                                    if (syncClinic.clinic_photo && !propClinicLogo) setClinicLogoUrl(syncClinic.clinic_photo);
                                    if (syncClinic.clinic_caption !== undefined && propClinicCaption === undefined) setClinicCaption(syncClinic.clinic_caption);
                                    if (syncClinic.prescription_header_mode && !propHeaderMode) setHeaderMode(syncClinic.prescription_header_mode);
                                    if (syncClinic.template_id && !propTemplateId) setTemplateId(syncClinic.template_id);
                                    if (syncClinic.primary_color && !propPrimaryColor) setPrimaryColor(syncClinic.primary_color);
                                    if (syncClinic.show_vitals_sidebar !== undefined && propShowVitalsSidebar === undefined) setShowVitalsSidebar(syncClinic.show_vitals_sidebar);
                                }

                                if (!clinicData) return null;
                                if (syncDoc) {
                                    setDoctorProfile(syncDoc);
                                } else if (!doctorName) {
                                    setDoctorProfile(null);
                                }

                                let bioMeta: any = {};
                                let ownerProfData: any = null;
                                if (clinicData.owner_id) {
                                    const { data: ownerProf } = await supabase
                                        .from('profiles')
                                        .select('bio, clinic_address, clinic_phone, clinic_name')
                                        .eq('user_id', clinicData.owner_id)
                                        .maybeSingle();
                                    if (ownerProf) {
                                        ownerProfData = ownerProf;
                                        if (ownerProf.bio) {
                                            try { bioMeta = JSON.parse(ownerProf.bio); } catch { }
                                        }
                                    }
                                }
                                const clinicReadySync = !targetClinicId || !!syncClinic || (!!clinicName && !!propTemplateId);
                                const docReadySync = !!doctorName || !!syncDoc || (!targetDocId && !targetClinicId);

                                const cachedMode = localStorage.getItem(`prescripto_clinic_header_mode_${clinicData.id}`) as any;
                                const cachedWm = localStorage.getItem(`prescripto_clinic_watermark_${clinicData.id}`);
                                const cachedCaption = localStorage.getItem(`prescripto_clinic_caption_${clinicData.id}`);
                                const cachedLogo = localStorage.getItem(`prescripto_clinic_logo_${clinicData.id}`);
                                const cachedTemplate = localStorage.getItem(`prescripto_clinic_template_${clinicData.id}`) as any;
                                const cachedColor = localStorage.getItem(`prescripto_clinic_color_${clinicData.id}`);
                                const cachedVitals = localStorage.getItem(`prescripto_clinic_vitals_${clinicData.id}`);
                                const cachedAddr = localStorage.getItem(`prescripto_clinic_address_${clinicData.id}`);
                                const cachedPhone = localStorage.getItem(`prescripto_clinic_phone_${clinicData.id}`);
                                const cachedName = localStorage.getItem(`prescripto_clinic_name_${clinicData.id}`);
                                if (clinicReadySync && docReadySync) {
                                    setIsMetadataLoaded(true);
                                    return () => { isMounted = false; };
                                }

                                const item: ClinicCacheItem = {
                                    clinic_name: clinicData.name || ownerProfData?.clinic_name || cachedName || '',
                                    clinic_address: clinicData.address || ownerProfData?.clinic_address || cachedAddr || '',
                                    clinic_phone: clinicData.phone || ownerProfData?.clinic_phone || cachedPhone || '',
                                    owner_id: clinicData.owner_id,
                                    clinic_photo: bioMeta.clinic_photo || cachedLogo || null,
                                    clinic_watermark: bioMeta.clinic_watermark || cachedWm || null,
                                    clinic_caption: bioMeta.clinic_caption !== undefined ? bioMeta.clinic_caption : (cachedCaption ?? null),
                                    prescription_header_mode: (['name', 'logo', 'both'].includes(cachedMode) ? cachedMode : bioMeta.prescription_header_mode) || 'name',
                                    template_id: (['classic', 'modern', 'minimal'].includes(cachedTemplate) ? cachedTemplate : bioMeta.template_id) || 'classic',
                                    primary_color: cachedColor || bioMeta.primary_color || '#7d326c',
                                    show_vitals_sidebar: cachedVitals !== null ? cachedVitals === 'true' : (bioMeta.show_vitals_sidebar ?? true)
                                };
                                setIsMetadataLoaded(false);

                                clinicCache.set(targetClinicId, item);
                                return item;
                            })().finally(() => {
                                inFlightClinicPromises.delete(targetClinicId);
                            });
                            inFlightClinicPromises.set(targetClinicId, clinicPromise);
                        }
                        const loadMetadata = async () => {
                            const promises: Promise<any>[] = [];

                            promises.push(clinicPromise.then((item) => {
                                if (targetClinicId && !syncClinic) {
                                    promises.push(
                                        fetchClinicMetadata(targetClinicId).then((item) => {
                                            if (isMounted && item) {
                                                setOwnerProfile({
                                                    clinic_name: item.clinic_name,
                                                    clinic_address: item.clinic_address,
                                                    clinic_phone: item.clinic_phone
                                                });
                                                if (item.clinic_watermark && !propClinicWatermark) setWatermarkUrl(item.clinic_watermark);
                                                if (item.clinic_photo && !propClinicLogo) setClinicLogoUrl(item.clinic_photo);
                                                if (item.clinic_caption !== undefined && propClinicCaption === undefined) setClinicCaption(item.clinic_caption);
                                                if (item.prescription_header_mode && !propHeaderMode) setHeaderMode(item.prescription_header_mode);
                                                if (item.template_id && !propTemplateId) setTemplateId(item.template_id);
                                                if (item.primary_color && !propPrimaryColor) setPrimaryColor(item.primary_color);
                                                if (item.show_vitals_sidebar !== undefined && propShowVitalsSidebar === undefined) setShowVitalsSidebar(item.show_vitals_sidebar);
                                            }
                                        }));
                                }
                            }).catch(() => null)
                            );
                        }

                        // 2. Resolve Doctor Profile in parallel
                        let effectiveDocId = doctorId || visit?.doctor_id;
                        if (!effectiveDocId && authUser?.id) {
                            effectiveDocId = authUser.id;
                            if (!syncDoc && (targetDocId || targetClinicId)) {
                                promises.push(
                                    fetchDoctorProfileById(targetDocId, targetClinicId).then((prof) => {
                                        if (isMounted && prof) {
                                            setDoctorProfile(prof);
                                        }
                                    }).catch(() => null)
                                );
                            }

                            if (effectiveDocId) {
                                if (profileCache.has(effectiveDocId)) {
                                    if (isMounted) setDoctorProfile(profileCache.get(effectiveDocId));
                                } else {
                                    let docPromise = inFlightProfilePromises.get(effectiveDocId);
                                    if (!docPromise) {
                                        docPromise = (async () => {
                                            const { data: prof } = await supabase
                                                .from('profiles')
                                                .select('*')
                                                .eq('user_id', effectiveDocId)
                                                .maybeSingle();
                                            if (prof) {
                                                profileCache.set(effectiveDocId, prof);
                                            }
                                            return prof;
                                        })().finally(() => {
                                            inFlightProfilePromises.delete(effectiveDocId);
                                        });
                                        inFlightProfilePromises.set(effectiveDocId, docPromise);
                                    }

                                    promises.push(docPromise.then((prof) => {
                                        if (isMounted && prof) setDoctorProfile(prof);
                                    }));
                                }
                            } else if (targetClinicId) {
                                // Fallback for historic prescriptions where doctor_id was not saved: fetch primary doctor of clinic
                                promises.push((async () => {
                                    const { data: clinicDoctors } = await supabase
                                        .from('profiles')
                                        .select('*')
                                        .eq('clinic_id', targetClinicId)
                                        .in('role', ['doctor', 'owner'])
                                        .order('created_at', { ascending: true })
                                        .limit(1);
                                    if (isMounted && clinicDoctors && clinicDoctors.length > 0) {
                                        profileCache.set(clinicDoctors[0].user_id, clinicDoctors[0]);
                                        setDoctorProfile(clinicDoctors[0]);
                                    }
                                })());
                                await Promise.all(promises);
                                if (isMounted) {
                                    setIsMetadataLoaded(true);
                                }

                                await Promise.all(promises);
                            };

                            loadMetadata();

                            return () => {
                                isMounted = false;
                            };
                        }, [authUser?.id, doctorId, visit?.doctor_id, visit?.clinic_id, patient?.clinic_id, propClinicWatermark, propClinicLogo, propClinicCaption, propHeaderMode]);
    }, [targetDocId, targetClinicId, doctorName, clinicName, propTemplateId, propPrimaryColor, propShowVitalsSidebar, propClinicWatermark, propClinicLogo, propClinicCaption, propHeaderMode]);

// Notify parent AFTER React commits DOM with loaded doctor & clinic metadata
useEffect(() => {
    if (isMetadataLoaded && onReadyRef.current) {
        onReadyRef.current();
    }
}, [isMetadataLoaded, doctorProfile, ownerProfile]);


// Always prioritize the patient's entry registration time (visit.created_at) over the save time
const displayDate = visit?.created_at
    ? new Date(visit.created_at)
    : (prescriptionCreatedAt ? new Date(prescriptionCreatedAt) : new Date());
const today = displayDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const time = displayDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

const shareToWhatsApp = () => {
    const patientPhone = patient?.phone || '';

    // Format phone number: remove non-digits
    let cleanPhone = patientPhone.replace(/\D/g, '');
    // If it's a 10-digit number, assume India (+91)
    if (cleanPhone.length === 10) {
        cleanPhone = '91' + cleanPhone;
    }

    const patientName = (patient?.title ? patient.title + ' ' : '') + (patient?.name ?? 'Patient');
    const resolvedDoctorName = doctorName || doctorProfile?.full_name || 'Doctor';
    const resolvedClinicName = clinicName || ownerProfile?.clinic_name || doctorProfile?.clinic_name || 'Clinic';
    const publicLink = visit?.id ? `${window.location.origin}/prescripto/rx/${visit.id}` : '';
    if (!publicLink) {
        toast.error("Visit data missing, cannot share.");
        return;
    }

    const message = `Hello ${patientName},  

Your prescription 📝 from ${resolvedDoctorName} (${resolvedClinicName}) is ready.  
Access it here:  👇🏻 

🔗 ${publicLink}  

Follow the instructions carefully.  
💖 Wishing you a quick recovery!  

— ${resolvedClinicName}`;

    const encodedMsg = encodeURIComponent(message);
    const whatsappUrl = `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodedMsg}`;

    window.open(whatsappUrl, '_blank');
};

const vitals = [
    { label: 'Weight', value: visit?.weight, unit: ' kg' },
    { label: 'BP', value: visit?.blood_pressure, unit: ' mmHg' },
    { label: 'Pulse', value: visit?.pulse_rate, unit: ' /min' },
    { label: 'SpO₂', value: visit?.spo2, unit: ' %' },
    { label: 'Temp', value: visit?.temperature, unit: ' °F' },
    { label: 'CBG', value: visit?.cbg, unit: ' mg/dL' },
];

// 1. Data Normalization
const rawMedicines = Array.isArray(medicines) ? medicines : (() => {
    if (typeof medicines === 'string' && medicines.trim().startsWith('[')) {
        try { return JSON.parse(medicines); } catch (e) { return []; }
    }
    return [];
})();
const safeMedicines = Array.isArray(rawMedicines) ? rawMedicines : [];

// 2. Multi-page parsing logic for handwriting
let rawImages: (string | null)[] = [];
if (Array.isArray(handwrittenImage)) {
    rawImages = handwrittenImage;
} else if (typeof handwrittenImage === 'string' && handwrittenImage.startsWith('[')) {
    try { rawImages = JSON.parse(handwrittenImage); } catch (e) { rawImages = [handwrittenImage]; }
} else {
    rawImages = [handwrittenImage as string | null];
}

const images = rawImages.filter(isValidImage);
const hasHandwritingInThisComponent = images.length > 0;

// Branding mode resolution (both / logo_only / watermark_only / none)
const effectiveBrandingOption = propBrandingOption || (targetClinicId ? (localStorage.getItem(`prescripto_clinic_branding_option_${targetClinicId}`) as any) : 'both') || 'both';
const effectiveWatermark = (effectiveBrandingOption === 'both' || effectiveBrandingOption === 'watermark_only') ? watermarkUrl : null;
const effectiveLogo = (effectiveBrandingOption === 'both' || effectiveBrandingOption === 'logo_only') ? clinicLogoUrl : null;
const effectiveHeaderMode = (effectiveBrandingOption === 'watermark_only' || effectiveBrandingOption === 'none') ? 'name' : headerMode;

// Normalize text content
const safeDiagnosis = (diagnosis || (typeof visit?.diagnosis === 'string' ? visit.diagnosis : '') || '').trim();
const safeNotes = (clinicalNotes || '').trim();
const safeAdvice = (advice || '').trim();

// Visibility logic - be inclusive, don't hide data!
const hasTyped = !!(safeDiagnosis || safeNotes || (safeMedicines && safeMedicines.length > 0) || (safeAdvice && !isValidImage(safeAdvice)));

// We only hide typed diagnosis if we are in Writing Mode AND we actually have images to show.
const hideTypedDiagnosis = isWritingMode && hasHandwritingInThisComponent;

// Determine what to show
const showHandwritten = hasHandwritingInThisComponent;

// Use images as pages if they exist, otherwise just one page for typed content
const pagesToShow = (showHandwritten) ? images : [null];

return (
    <div className="flex flex-col items-center gap-8 w-full print-container print:gap-0">
        <div
            className="flex flex-col items-center gap-8 w-full print-container print:gap-0"
            data-metadata-ready={isMetadataLoaded ? 'true' : 'false'}
        >
            {pagesToShow.map((img, idx) => (
                <div
                    key={idx}
                    id={idx === 0 ? "prescription-template" : undefined}
                    className="single-page-prescription"
                    style={{
                        width: isPrint ? '210mm' : '100%',
                        maxWidth: isPrint ? undefined : '100%',
                        height: isPrint ? '296mm' : undefined,
                        minHeight: isPrint ? undefined : '500px',
                        margin: '0 auto',
                        aspectRatio: isPrint ? undefined : '1 / 1.414',
                        containerType: 'inline-size' as any,
                        position: 'relative',
                        overflow: isPrint ? 'hidden' : 'visible',
                        background: '#ffffff',
                        backgroundColor: '#ffffff',
                        boxSizing: 'border-box',
                        boxShadow: isPrint ? 'none' : '0 10px 40px rgba(0,0,0,0.12)',
                        flexShrink: 0,
                        pageBreakAfter: (isPrint && idx < pagesToShow.length - 1) ? 'always' : undefined,
                    }}
                >
                    {idx === 0 ? (
                        <PageOne
                            patient={patient}
                            visit={visit}
                            today={today}
                            time={time}
                            displayDate={displayDate}
                            clinicalNotes={safeNotes}
                            diagnosis={safeDiagnosis}
                            medicines={safeMedicines}
                            hasTyped={hasTyped}
                            vitals={vitals}
                            doctorProfile={doctorProfile}
                            isWritingMode={!!isWritingMode}
                            hideTypedDiagnosis={hideTypedDiagnosis}
                            safeDiagnosis={safeDiagnosis}
                            safeNotes={safeNotes}
                            safeAdvice={safeAdvice}
                            hasHandwritingInThisComponent={hasHandwritingInThisComponent}
                            // Props overrides
                            doctorName={doctorName}
                            doctorQualifications={doctorQualifications}
                            doctorRegId={doctorRegId}
                            doctorSignature={(() => {
                                const sigDocId = doctorId || visit?.doctor_id || authUser?.id;
                                const sigDocId = doctorProfile?.user_id || targetDocId || authUser?.id;
                                const isSigEnabled = doctorProfile
                                    ? isDigitalSignatureEnabled(doctorProfile)
                                    : (sigDocId && typeof window !== 'undefined'
                                        ? localStorage.getItem(`prescripto_sig_enabled_${sigDocId}`) === 'true'
                                        : false);
                                return isSigEnabled ? (doctorSignature || doctorProfile?.signature_data) : undefined;
                            })()}
                            clinicName={clinicName || ownerProfile?.clinic_name}
                            clinicAddress={clinicAddress || ownerProfile?.clinic_address}
                            clinicPhone={clinicPhone || ownerProfile?.clinic_phone}
                            clinicLogoUrl={effectiveLogo}
                            clinicCaption={clinicCaption}
                            headerMode={effectiveHeaderMode}
                            hideBranding={hideBranding}
                            ownerProfile={ownerProfile}
                            templateId={templateId}
                            primaryColor={primaryColor}
                            showVitalsSidebar={showVitalsSidebar}
                        />
                    ) : (
                        <div style={{ position: 'absolute', inset: 0, background: '#fff' }}>
                            <div style={{
                                position: 'absolute', top: '2em', right: '3em',
                                color: '#b0cde8', fontSize: '1.4cqw', fontWeight: 800
                            }}>
                                {!hideBranding && `${clinicName || ownerProfile?.clinic_name || 'Clinic'} — `}Continuation Page {idx + 1}
                            </div>
                        </div>
                    )}

                    {/* Clinic Watermark Overlay */}
                    {effectiveWatermark && !hideBranding && (
                        <div
                            className="clinic-watermark-container"
                            style={{
                                position: 'absolute',
                                top: idx === 0 ? '18%' : '8%',
                                bottom: idx === 0 ? '8%' : '8%',
                                left: '8%',
                                right: '8%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                pointerEvents: 'none',
                                zIndex: 15,
                                overflow: 'hidden',
                                userSelect: 'none',
                            }}
                        >
                            <img
                                src={effectiveWatermark}
                                alt="Prescription Watermark"
                                draggable={false}
                                style={{
                                    maxWidth: '65%',
                                    maxHeight: '65%',
                                    objectFit: 'contain',
                                    opacity: 0.08,
                                    filter: 'grayscale(40%)',
                                    pointerEvents: 'none',
                                    WebkitPrintColorAdjust: 'exact',
                                    printColorAdjust: 'exact',
                                }}
                            />
                        </div>
                    )}

                    {showHandwritten && isValidImage(img) && (
                        <img
                            src={img}
                            alt=""
                            draggable={false}
                            style={{
                                position: 'absolute', top: 0, left: 0,
                                width: '100%', height: '100%',
                                objectFit: 'contain', // Change back to contain for better quality
                                zIndex: 100, // Ensure it's on top of everything
                                pointerEvents: 'none',
                            }}
                        />
                    )}
                </div>
            ))}

            {/* WhatsApp Share Button - Screen Only */}
            {!isPrint && !hideShare && (
                <div className="mt-4 mb-8 print:hidden">
                    <button
                        onClick={shareToWhatsApp}
                        className="flex items-center gap-2 px-8 py-3 bg-[#25D366] hover:bg-[#20ba59] text-white font-black uppercase tracking-widest text-[10px] rounded-full shadow-xl transition-all hover:scale-105 active:scale-95"
                    >
                        <MessageCircle className="w-4 h-4" />
                        Share to WhatsApp
                    </button>
                </div>
            )}
        </div>
        );
});

        interface PageOneProps {
            patient: any;
        visit: any;
        today: string;
        time: string;
        displayDate?: Date;
        clinicalNotes?: string;
        diagnosis?: string;
        medicines: any[];
        advice?: string;
        hasTyped: boolean;
        doctorProfile: any;
        ownerProfile?: any;
        vitals: {label: string; value: any; unit: string }[];
        isWritingMode: boolean;
        hideTypedDiagnosis: boolean;
        safeDiagnosis: string;
        safeNotes: string;
        safeAdvice: string;
        hasHandwritingInThisComponent: boolean;
        // Overrides
        doctorName?: string;
        doctorQualifications?: string;
        doctorRegId?: string;
        doctorSignature?: string;
        clinicName?: string;
        clinicAddress?: string;
        clinicPhone?: string;
        clinicLogoUrl?: string | null;
        clinicCaption?: string | null;
        headerMode?: 'name' | 'logo' | 'both';
        brandingOption?: 'both' | 'logo_only' | 'watermark_only' | 'none';
        hideBranding?: boolean;
        templateId?: 'classic' | 'modern' | 'minimal';
        primaryColor?: string;
        showVitalsSidebar?: boolean;
}

        function PageOne({
            patient, visit, today, time, displayDate, clinicalNotes, diagnosis, medicines, advice,
            hasTyped, vitals, doctorProfile, ownerProfile, isWritingMode,
            hideTypedDiagnosis, safeDiagnosis, safeNotes, safeAdvice, hasHandwritingInThisComponent,
            doctorName, doctorQualifications, doctorRegId, doctorSignature,
            clinicName, clinicAddress, clinicPhone,
            clinicLogoUrl,
            clinicCaption,
            headerMode = 'name',
            hideBranding = false,
            templateId = 'classic',
            primaryColor = '#7d326c',
            showVitalsSidebar = true
        }: PageOneProps) {

    // Resolve display values with priority: Prop Override > Owner Profile / Doctor Profile > Blank
    const dispDoctorName = (doctorName || doctorProfile?.full_name || '').trim();
        const dispQualifications = (doctorQualifications || doctorProfile?.qualifications || '').trim();
        const dispRegId = (doctorRegId || doctorProfile?.registration_id || '').trim();
        const dispSpecialization = ((doctorProfile as any)?.specialization || '').trim();
        const dispClinicName = (clinicName || ownerProfile?.clinic_name || doctorProfile?.clinic_name || '').trim();
        const dispClinicAddress = (clinicAddress || ownerProfile?.clinic_address || doctorProfile?.clinic_address || '').trim();
        const dispClinicPhone = (clinicPhone || ownerProfile?.clinic_phone || doctorProfile?.clinic_phone || '').trim();
        const dispClinicCaption = (clinicCaption !== null && clinicCaption !== undefined ? clinicCaption : (ownerProfile?.clinic_caption || '')).trim();

        return (
        <div
            id="rx-inner"
            style={{
                position: 'absolute', inset: 0,
                display: 'flex', flexDirection: 'column',
                fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
                fontSize: '1.8cqw', // Further increased base font size
                color: '#0f172a',
                overflow: 'visible',
            }}
        >
            <div className="margin-line margin-line-left" />
            <div className="margin-line margin-line-right" />

            {/* ── HEADER ─────────────────────────────────────── */}
            {hideBranding ? (
                <div style={{ height: '72mm', flexShrink: 0, background: '#fff', borderBottom: '1px solid #e2e8f0' }} />
            ) : templateId === 'modern' ? (
                /* ── THEME 2: MODERN HOSPITAL (Vibrant Accent Header & Polished Framing) ── */
                <div style={{
                    background: `linear-gradient(135deg, #ffffff 0%, #f8fafc 100%)`,
                    padding: '1.4em 2em',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    position: 'relative', overflow: 'hidden', flexShrink: 0,
                    borderBottom: `3px solid ${primaryColor || '#7d326c'}`,
                }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.8em' }}>
                        <div style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
                            <img
                                src={prescriptionLogo}
                                alt="Doctor Emblem"
                                style={{
                                    height: '5em',
                                    width: 'auto',
                                    objectFit: 'contain',
                                    flexShrink: 0,
                                    display: 'block',
                                    filter: 'brightness(0) saturate(100%) invert(18%) sepia(85%) saturate(3000%) hue-rotate(210deg)'
                                }}
                            />
                        </div>

                        <div>
                            {dispDoctorName && (
                                <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '2.1em', lineHeight: 1, letterSpacing: '0.01em' }}>
                                    {dispDoctorName.toLowerCase().startsWith('dr') ? dispDoctorName : `Dr. ${dispDoctorName}`}
                                </div>
                            )}
                            {dispQualifications && (
                                <div style={{ color: primaryColor || '#7d326c', fontSize: '0.9em', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', marginTop: '0.3em' }}>
                                    {dispQualifications}
                                </div>
                            )}
                            {dispRegId && (
                                <div style={{ color: '#64748b', fontSize: '0.85em', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                                    Reg. No: {dispRegId}
                                </div>
                            )}
                            {dispSpecialization && (
                                <div style={{ color: '#475569', fontSize: '0.8em', fontWeight: 600, marginTop: '0.1em' }}>
                                    {dispSpecialization}
                                </div>
                            )}
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '1.2em' }}>
                        {clinicLogoUrl && headerMode !== 'name' && (
                            <div style={{ height: '5.2em', maxWidth: '7em', minWidth: '4.2em', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                <img src={clinicLogoUrl} alt={dispClinicName || 'Clinic Logo'} style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} />
                            </div>
                        )}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center' }}>
                            {dispClinicName && (
                                <div style={{ fontWeight: 900, color: primaryColor || '#7d326c', fontSize: '3.4em', letterSpacing: '0.02em', lineHeight: 1, textAlign: 'right' }}>
                                    {dispClinicName}
                                </div>
                            )}
                            {dispClinicCaption && (
                                <div style={{ color: '#ffffff', backgroundColor: primaryColor || '#7d326c', padding: '0.2em 0.8em', borderRadius: '0.4em', fontSize: '0.75em', marginTop: '0.4em', letterSpacing: '0.1em', fontWeight: 800, textAlign: 'right' }}>
                                    {dispClinicCaption}
                                </div>
                            )}
                            {dispClinicAddress && (
                                <div style={{ color: '#64748b', fontSize: '0.75em', marginTop: '0.25em', fontWeight: 600, textAlign: 'right' }}>
                                    {dispClinicAddress}
                                </div>
                            )}
                            {dispClinicPhone && (
                                <div style={{ color: '#64748b', fontSize: '0.75em', marginTop: '0.15em', fontWeight: 700, textAlign: 'right' }}>
                                    Ph: {dispClinicPhone}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ) : templateId === 'minimal' ? (
                /* ── THEME 3: COMPACT MINIMAL (Maximum writing surface, light borders) ── */
                <div style={{
                    background: '#fff',
                    padding: '1em 2em',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    position: 'relative', overflow: 'hidden', flexShrink: 0,
                    borderBottom: '1px solid #cbd5e1',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6em' }}>
                        <div>
                            {dispDoctorName && (
                                <div style={{ fontWeight: 800, color: '#1e293b', fontSize: '1.8em', lineHeight: 1 }}>
                                    {dispDoctorName.toLowerCase().startsWith('dr') ? dispDoctorName : `Dr. ${dispDoctorName}`}
                                </div>
                            )}
                            <div style={{ display: 'flex', gap: '0.8em', marginTop: '0.2em', fontSize: '0.8em', color: '#64748b', fontWeight: 600 }}>
                                {dispQualifications && <span>{dispQualifications}</span>}
                                {dispRegId && <span>· Reg: {dispRegId}</span>}
                            </div>
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '1em' }}>
                        {clinicLogoUrl && headerMode !== 'name' && (
                            <img src={clinicLogoUrl} alt="Logo" style={{ height: '3.6em', width: 'auto', objectFit: 'contain' }} />
                        )}
                        <div style={{ textAlign: 'right' }}>
                            <div style={{ fontWeight: 800, color: primaryColor || '#0f172a', fontSize: '2.4em', lineHeight: 1 }}>
                                {dispClinicName}
                            </div>
                            <div style={{ fontSize: '0.7em', color: '#64748b', marginTop: '0.2em' }}>
                                {dispClinicAddress} {dispClinicPhone ? `· ${dispClinicPhone}` : ''}
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                /* ── THEME 1: CLASSIC CLINICAL (Original Proven Layout) ── */
                <div style={{
                    background: '#fff',
                    padding: '1.4em 2em',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    position: 'relative', overflow: 'hidden', flexShrink: 0,
                    borderBottom: '1px solid #e2e8f0',
                }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6em' }}>
                        <div style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
                            <img
                                src={prescriptionLogo}
                                alt="Doctor Emblem"
                                style={{
                                    height: '5.2em', // Precisely tuned to match text block height
                                    width: 'auto',
                                    objectFit: 'contain',
                                    flexShrink: 0,
                                    display: 'block',
                                    filter: 'brightness(0) saturate(100%) invert(8%) sepia(21%) saturate(2853%) hue-rotate(191deg) brightness(91%) contrast(94%)'
                                }}
                            />
                        </div>

                        <div>
                            {dispDoctorName && (
                                <div style={{ fontWeight: 800, color: '#334155', fontSize: '2em', lineHeight: 1, letterSpacing: '0.01em' }}>
                                    {dispDoctorName.toLowerCase().startsWith('dr') ? dispDoctorName : `Dr. ${dispDoctorName}`}
                                </div>
                            )}
                            {dispQualifications && (
                                <div style={{ color: '#475569', fontSize: '0.9em', fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', marginTop: '0.3em' }}>
                                    {dispQualifications}
                                </div>
                            )}
                            {dispRegId && (
                                <div style={{ color: '#475569', fontSize: '0.85em', fontWeight: 500, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                                    Reg. No: {dispRegId}
                                </div>
                            )}
                            {dispSpecialization && (
                                <div style={{ color: '#64748b', fontSize: '0.8em', fontWeight: 600, marginTop: '0.1em' }}>
                                    {dispSpecialization}
                                </div>
                            )}
                        </div>
                    </div>
                    {/* RIGHT — Clinic Branding & Info (Clinic Name is ALWAYS ON; Dedicated slot for Logo before Name) */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '1.2em' }}>
                        {clinicLogoUrl && headerMode !== 'name' && (
                            <div style={{
                                height: '5.2em',
                                maxWidth: '7em',
                                minWidth: '4.2em',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0
                            }}>
                                <img
                                    src={clinicLogoUrl}
                                    alt={dispClinicName || 'Clinic Logo'}
                                    style={{
                                        maxHeight: '100%',
                                        maxWidth: '100%',
                                        width: 'auto',
                                        height: 'auto',
                                        objectFit: 'contain',
                                        display: 'block'
                                    }}
                                />
                            </div>
                        )}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center' }}>
                            {dispClinicName && (
                                <div style={{ fontWeight: 900, color: primaryColor || '#7d326c', fontSize: '3.2em', letterSpacing: '0.04em', lineHeight: 1, textAlign: 'right' }}>
                                    {dispClinicName}
                                </div>
                            )}
                            {dispClinicCaption ? (
                                <div style={{ color: '#475569', fontSize: '0.8em', marginTop: '0.4em', letterSpacing: '0.15em', fontWeight: 800, textAlign: 'right' }}>
                                    {dispClinicCaption}
                                </div>
                            ) : null}
                            {dispClinicAddress && (
                                <div style={{ color: '#64748b', fontSize: '0.75em', marginTop: '0.2em', letterSpacing: '0.02em', fontWeight: 500, textAlign: 'right' }}>
                                    {dispClinicAddress}
                                </div>
                            )}
                            {dispClinicPhone && (
                                <div style={{ color: '#64748b', fontSize: '0.75em', marginTop: '0.2em', letterSpacing: '0.02em', fontWeight: 500, textAlign: 'right' }}>
                                    {dispClinicPhone}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {!hideBranding && <div style={{ height: '2px', flexShrink: 0, backgroundColor: '#0f172a' }} />}

            {/* ── PATIENT BAR ─────────────────────────────────── */}
            <div style={{
                background: '#fff',
                borderBottom: '2px solid #e2e8f0',
                display: 'grid', gridTemplateColumns: '1.8fr 1fr 1fr 0.8fr 0.8fr',
                padding: '0.8em 2em', gap: '1.2em', flexShrink: 0,
            }}>
                {[
                    { label: 'Patient Name', value: (patient?.title ? patient.title + ' ' : '') + (patient?.name ?? '—'), color: '#0f172a' },
                    { label: 'Age / Sex', value: patient ? `${formatPrescriptionAge(patient, displayDate)}/${patient.sex?.charAt(0) ?? '—'}` : '—' },
                    { label: 'Date', value: today },
                    { label: 'Time', value: time },
                    { label: 'Reg. ID', value: patient?.registration_id || (patient?.reg_no ? `REG-${patient.reg_no}` : '—') },
                ].map(({ label, value, color }) => (
                    <div key={label} style={{ overflow: 'hidden', minWidth: 0 }}>
                        <div style={{ fontSize: '0.75em', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{label}</div>
                        <div style={{ fontSize: '1.15em', fontWeight: 800, color: color || '#0f172a', marginTop: '0.2em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {value}
                        </div>
                    </div>
                ))}
            </div>

            {/* ── BODY (Rx left + Vitals right) ───────────────── */}
            <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
                {/* LEFT — Rx writing area */}
                <div style={{ flex: 1, position: 'relative', borderRight: '2px solid #e2e8f0', padding: '1.2em 1.5em', display: 'flex', flexDirection: 'column', background: '#fff', overflow: 'hidden' }}>
                    <div style={{ height: '0.1em', flexShrink: 0 }} />
                    {hasTyped && (
                        <div style={{ lineHeight: 1.6, fontSize: '1.1em', overflow: 'hidden', zIndex: 30, position: 'relative' }}>
                            {safeNotes && (
                                <div style={{ marginBottom: '1.2em', color: '#334155' }}>
                                    <div style={{ fontWeight: 800, fontSize: '0.8em', textTransform: 'uppercase', color: '#64748b', letterSpacing: '0.05em', marginBottom: '0.4em' }}>Clinical Notes & History:</div>
                                    <div style={{ whiteSpace: 'pre-wrap', fontWeight: 500, borderLeft: '3px solid #e2e8f0', paddingLeft: '0.8em', fontStyle: 'italic' }}>{safeNotes}</div>
                                </div>
                            )}

                            {/* Diagnosis: Show it if it exists, hide only if redundant in writing mode */}
                            {!hideTypedDiagnosis && safeDiagnosis && (
                                <div style={{ marginBottom: '1.2em', color: '#1e293b' }}>
                                    <div style={{ fontWeight: 800, fontSize: '0.8em', textTransform: 'uppercase', color: '#64748b', letterSpacing: '0.05em', marginBottom: '0.4em' }}>Diagnosis:</div>
                                    <div style={{ fontWeight: 800, fontSize: '1.2em', color: '#0f172a' }}>{safeDiagnosis}</div>
                                </div>
                            )}

                            {(medicines && medicines.length > 0) && (
                                <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.8em', fontSize: '1.05em', border: '1px solid #e2e8f0', borderRadius: '0.5em', overflow: 'hidden' }}>
                                    <thead>
                                        <tr style={{ backgroundColor: '#f8fafc', borderBottom: '2px solid #334155', textAlign: 'left' }}>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', width: '2.5em', letterSpacing: '0.05em' }}>#</th>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Medicine Name</th>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', width: '7em', letterSpacing: '0.05em' }}>Route</th>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', width: '6.5em', letterSpacing: '0.05em' }}>Dosage</th>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', width: '5.5em', letterSpacing: '0.05em' }}>Freq.</th>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', width: '4.5em', letterSpacing: '0.05em' }}>Dur.</th>
                                            <th style={{ padding: '0.8em 0.4em', fontSize: '0.7em', fontWeight: 900, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Instructions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {Array.isArray(medicines) && medicines.map((m, i) => (
                                            <tr key={i} style={{
                                                borderBottom: '1px solid #f1f5f9',
                                                backgroundColor: i % 2 === 0 ? '#ffffff' : '#f8fafc'
                                            }}>
                                                <td style={{ padding: '0.8em 0.4em', fontWeight: 700, verticalAlign: 'top', color: '#64748b' }}>{i + 1}</td>
                                                <td style={{ padding: '0.8em 0.4em', fontWeight: 800, verticalAlign: 'top' }}>
                                                    <div style={{ color: '#0f172a', fontSize: '1.05em' }}>{m?.type} {m?.name}</div>
                                                </td>
                                                <td style={{ padding: '0.8em 0.4em', fontWeight: 800, color: '#2563eb', verticalAlign: 'top', textTransform: 'uppercase', fontSize: '0.85em' }}>{m?.route || '—'}</td>
                                                <td style={{ padding: '0.8em 0.4em', fontWeight: 700, color: '#334155', verticalAlign: 'top' }}>{m?.dosage || m?.count || '—'}</td>
                                                <td style={{ padding: '0.8em 0.4em', fontWeight: 800, color: '#0f172a', verticalAlign: 'top' }}>{renderFrequencyForPrescription(m?.frequency)}</td>
                                                <td style={{ padding: '0.8em 0.4em', fontWeight: 700, color: '#475569', verticalAlign: 'top' }}>{m?.duration || '—'}</td>
                                                <td style={{ padding: '0.8em 0.4em', borderLeft: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                                                    <div style={{ fontSize: '0.85em', fontWeight: 700, color: '#475569', fontStyle: 'italic', lineHeight: 1.4, opacity: 0.9 }}>{m?.notes || '—'}</div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                            {safeAdvice && !isValidImage(safeAdvice) && (
                                <div style={{ marginTop: '1.2em', borderTop: '1px dashed #e2e8f0', pt: '1em' }}>
                                    <div style={{ fontWeight: 800, fontSize: '0.8em', textTransform: 'uppercase', color: '#64748b', mb: '0.4em' }}>Advice / Instructions:</div>
                                    <div style={{ fontStyle: 'italic', color: '#475569', fontSize: '1em', fontWeight: 500 }}>{safeAdvice}</div>
                                </div>
                            )}

                            {!hasTyped && !hasHandwritingInThisComponent && (
                                <div style={{
                                    marginTop: '4em',
                                    padding: '2em',
                                    border: '2px dashed #e2e8f0',
                                    borderRadius: '1em',
                                    textAlign: 'center',
                                    color: '#94a3b8'
                                }}>
                                    <div style={{ fontWeight: 800, fontSize: '0.8em', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '0.5em' }}>Prescription Information</div>
                                    <div style={{ fontSize: '0.9em', fontWeight: 500 }}>No typed medications or handwriting found for this visit.</div>
                                </div>
                            )}
                        </div>
                    )}
                    {/* Prescription background is clean unless uploaded watermark exists */}

                    {/* Writing Grid */}
                    <div className="no-print" style={{ position: 'absolute', top: '5em', left: '1.5em', right: '1.5em', bottom: 0, backgroundImage: 'radial-gradient(circle, #cbd5e1 0.8px, transparent 0.8px)', backgroundSize: '1.8em 1.8em', pointerEvents: 'none', zIndex: 0, opacity: 0.4 }} />
                </div>

                {/* RIGHT — Vitals sidebar (Compact/Opulent) */}
                {showVitalsSidebar && (
                    <div style={{ width: '24%', flexShrink: 0, backgroundColor: '#fff', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderLeft: '1px solid #e2e8f0' }}>
                        <div style={{ color: '#0f172a', fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', fontSize: '0.85em', textAlign: 'center', padding: '1em 0', borderBottom: '2px solid #0f172a', flexShrink: 0 }}>Clinical Vitals</div>
                        {vitals.map(({ label, value, unit }, i) => (
                            <div key={label} style={{ display: 'flex', alignItems: 'stretch', height: '3.2em', flexShrink: 0, borderBottom: `1px solid #f1f5f9` }}>
                                <div style={{ width: '50%', padding: '0 1em', fontWeight: 700, color: '#64748b', fontSize: '0.8em', borderRight: '1px solid #f1f5f9', display: 'flex', alignItems: 'center' }}>{label}</div>
                                <div style={{ flex: 1, padding: '0 0.8em', fontSize: '1.05em', fontWeight: 800, color: value != null && value !== '' ? '#0f172a' : '#cbd5e1', display: 'flex', alignItems: 'center' }}>
                                    {value != null && value !== '' ? `${value}${unit}` : '–'}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* ── FOOTER ──────────────────────────────────────── */}
            {hideBranding ? (
                <div style={{ height: '22mm', flexShrink: 0, background: '#fff' }} />
            ) : (
                <div style={{ background: '#fff', borderTop: '2px solid #0f172a', padding: '1em 2em', display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, position: 'relative' }}>
                    {doctorSignature && !isWritingMode && (
                        <div style={{ position: 'absolute', right: '3.5em', bottom: '4.5em', textAlign: 'center' }}>
                            <img src={doctorSignature} alt="Signature" style={{ maxHeight: '10em', width: 'auto', marginBottom: '0.3em', mixBlendMode: 'multiply' }} />
                            <div style={{ fontSize: '0.75em', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Digital Signature</div>
                        </div>
                    )}
                    <span style={{ color: '#475569', fontSize: '1em', fontWeight: 700, letterSpacing: '0.02em', textAlign: 'center' }}>
                        அடுத்த முறை வரும்போது இந்த மருந்துச்சீட்டை கொண்டு வரவும்
                    </span>
                    <span style={{ color: '#94a3b8', fontSize: '0.6em', fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', alignSelf: 'flex-end', marginTop: '0.3em' }}>
                        Developed by Prescripto
                    </span>
                </div>
            )}
        </div>
        );
}

        export default PrescriptionTemplate;
