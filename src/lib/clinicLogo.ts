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

export async function resolveClinicLogoUrl(clinic?: Partial<Clinic> | null): Promise<string | null> {
  if (!clinic?.id) return null;
  const direct = (clinic as any).photo_url || (clinic as any).clinic_photo;
  if (direct) return direct;

  try {
    const { data: list } = await supabase.storage.from('avatars').list(clinic.id);
    const brandingFile = list?.find((f) => f.name.startsWith('clinic-branding'));
    if (brandingFile) {
      const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(`${clinic.id}/${brandingFile.name}`);
      return publicUrl;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export interface LogoValidationResult {
  valid: boolean;
  reason?: string;
}

function analyzeImageBlob(blob: Blob): Promise<LogoValidationResult> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        URL.revokeObjectURL(objectUrl);

        if (w < 64 || h < 64) {
          resolve({
            valid: false,
            reason: `Logo is too small (${w}×${h}px). Minimum 64×64px, recommended 512×512px transparent PNG.`,
          });
          return;
        }
        if (w > 512 || h > 512) {
          resolve({
            valid: false,
            reason: `Logo exceeds 512×512px (${w}×${h}px). Please resize to 512×512px or smaller.`,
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
        // Sample pixels across image (every pixel for <=512x512 is <=262k, very fast)
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 245) {
            transparentPixels++;
            if (transparentPixels >= 10) break;
          }
        }

        if (transparentPixels < 10) {
          resolve({
            valid: false,
            reason: 'Solid background detected (not transparent). Please upload a PNG with a transparent background.',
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

export async function validateLogoFile(file: File): Promise<LogoValidationResult> {
  const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
  if (!isPng) {
    return {
      valid: false,
      reason: 'Only PNG (.png) files with a transparent background are accepted (JPG/WebP rejected).',
    };
  }
  return analyzeImageBlob(file);
}

export async function validateExistingLogoUrl(url: string): Promise<LogoValidationResult> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return { valid: true };
    const blob = await res.blob();
    if (blob.type && blob.type !== 'image/png') {
      return {
        valid: false,
        reason: 'Existing logo is not a PNG file. Please upload a 512×512px transparent PNG.',
      };
    }
    return analyzeImageBlob(blob);
  } catch {
    return { valid: true };
  }
}
