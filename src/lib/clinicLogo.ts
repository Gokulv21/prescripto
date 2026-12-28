import { supabase } from '@/integrations/supabase/client';
import type { Clinic } from '@/types/clinic';

export interface ClinicLogoTargets {
  tv: boolean;
  bill: boolean;
  prescription: boolean;
}

const DEFAULT_LOGO_TARGETS: ClinicLogoTargets = {
  tv: true,
  bill: true,
  prescription: false,
};

export function getClinicLogoTargets(clinicId?: string): ClinicLogoTargets {
  if (!clinicId || typeof window === 'undefined') return DEFAULT_LOGO_TARGETS;
  try {
    const raw = localStorage.getItem(`prescripto_clinic_logo_targets_${clinicId}`);
    if (!raw) return DEFAULT_LOGO_TARGETS;
    const parsed = JSON.parse(raw);
    return {
      tv: typeof parsed?.tv === 'boolean' ? parsed.tv : true,
      bill: typeof parsed?.bill === 'boolean' ? parsed.bill : true,
      prescription: typeof parsed?.prescription === 'boolean' ? parsed.prescription : false,
    };
  } catch {
    return DEFAULT_LOGO_TARGETS;
  }
}

export function setClinicLogoTargets(clinicId: string, targets: ClinicLogoTargets): void {
  if (!clinicId || typeof window === 'undefined') return;
  localStorage.setItem(`prescripto_clinic_logo_targets_${clinicId}`, JSON.stringify(targets));
}

const clinicLogoCache = new Map<string, { url: string | null; ts: number }>();
const clinicLogoInFlight = new Map<string, Promise<string | null>>();
const CLINIC_LOGO_CACHE_TTL_MS = 5 * 60 * 1000;

export async function resolveClinicLogoUrl(clinic?: Partial<Clinic> | null): Promise<string | null> {
  if (!clinic?.id) return null;
  const direct = (clinic as any).photo_url || (clinic as any).clinic_photo;
  if (direct) return direct;

  const cached = clinicLogoCache.get(clinic.id);
  if (cached && Date.now() - cached.ts < CLINIC_LOGO_CACHE_TTL_MS) {
    return cached.url;
  }

  const existing = clinicLogoInFlight.get(clinic.id);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
      const brandingFile = list?.find((f) => f.name.startsWith('clinic-branding'));
      if (brandingFile) {
        const { data: { publicUrl } } = supabase.storage
          .from('avatars')
          .getPublicUrl(`${clinic.id}/${brandingFile.name}`);
        clinicLogoCache.set(clinic.id!, { url: publicUrl, ts: Date.now() });
        return publicUrl;
      }
      clinicLogoCache.set(clinic.id!, { url: null, ts: Date.now() });
    } catch {
      // ignore storage errors
    }
    return null;
  })().finally(() => {
    clinicLogoInFlight.delete(clinic.id!);
  });

  clinicLogoInFlight.set(clinic.id, promise);
  return promise;
}

export interface LogoValidationResult {
  valid: boolean;
  reason?: string;
}

function analyzeImageBlob(
  blob: Blob,
  opts: { minSize?: number; maxSize?: number; label?: string } = {}
): Promise<LogoValidationResult> {
  const minSize = opts.minSize ?? 64;
  const maxSize = opts.maxSize ?? 512;
  const label = opts.label ?? 'Logo';

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        URL.revokeObjectURL(objectUrl);

        if (w < minSize || h < minSize) {
          resolve({
            valid: false,
            reason: `${label} is too small (${w}×${h}px). Minimum ${minSize}×${minSize}px, recommended 512×512px transparent PNG.`,
          });
          return;
        }
        if (w > maxSize || h > maxSize) {
          resolve({
            valid: false,
            reason: `${label} exceeds ${maxSize}×${maxSize}px (${w}×${h}px). Please resize to ${maxSize}×${maxSize}px or smaller.`,
          });
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ valid: true });
          return;
        }
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, w, h).data;

        let transparentPixels = 0;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 245) {
            transparentPixels++;
            if (transparentPixels >= 10) break;
          }
        }

        if (transparentPixels < 10) {
          resolve({
            valid: false,
            reason: `${label} has a solid background (not transparent). Please upload a PNG with a transparent background.`,
          });
          return;
        }

        resolve({ valid: true });
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve({ valid: false, reason: 'Could not verify PNG transparency.' });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ valid: false, reason: 'Invalid image file.' });
    };
    img.src = objectUrl;
  });
}

async function validatePngFile(
  file: File,
  opts: { minSize: number; maxSize: number; label: string }
): Promise<LogoValidationResult> {
  const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
  if (!isPng) {
    return {
      valid: false,
      reason: `Only PNG (.png) files with a transparent background are accepted for ${opts.label} (JPG/WebP rejected).`,
    };
  }
  return analyzeImageBlob(file, opts);
}

async function validateExistingPngUrl(
  url: string,
  opts: { minSize: number; maxSize: number; label: string }
): Promise<LogoValidationResult> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return { valid: true };
    const blob = await res.blob();
    if (blob.type && blob.type !== 'image/png') {
      return {
        valid: false,
        reason: `Existing ${opts.label} is not a PNG file. Please upload a 512×512px transparent PNG.`,
      };
    }
    return analyzeImageBlob(blob, opts);
  } catch {
    return { valid: true };
  }
}

export const validateLogoFile = (file: File) =>
  validatePngFile(file, { minSize: 64, maxSize: 512, label: 'Logo' });

export const validateExistingLogoUrl = (url: string) =>
  validateExistingPngUrl(url, { minSize: 64, maxSize: 512, label: 'Logo' });

export const validateWatermarkFile = (file: File) =>
  validatePngFile(file, { minSize: 128, maxSize: 1024, label: 'Watermark Crest' });

export const validateExistingWatermarkUrl = (url: string) =>
  validateExistingPngUrl(url, { minSize: 128, maxSize: 1024, label: 'Watermark Crest' });

export const validateSignatureFile = (file: File) =>
  validatePngFile(file, { minSize: 64, maxSize: 800, label: 'Signature' });
