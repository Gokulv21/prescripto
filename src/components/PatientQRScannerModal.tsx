import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { QrCode, Camera, CheckCircle2, X, Loader2, Upload } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatAge } from '@/lib/utils';
import { toast } from 'sonner';

interface PatientQRScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinicId?: string;
  onConfirmPatient: (patient: any) => void;
}

export function extractRegIdFromQr(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('PRESCRIPTO_REG:')) {
    return trimmed.replace('PRESCRIPTO_REG:', '').trim();
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed?.regId) return String(parsed.regId).trim();
    if (parsed?.registration_id) return String(parsed.registration_id).trim();
  } catch {
    // plain text reg id
  }
  return trimmed;
}

export default function PatientQRScannerModal({
  open,
  onOpenChange,
  clinicId,
  onConfirmPatient,
}: PatientQRScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [matchedPatient, setMatchedPatient] = useState<any | null>(null);
  const [manualRegId, setManualRegId] = useState('');

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const lookupPatientByRegId = async (rawCode: string) => {
    const regId = extractRegIdFromQr(rawCode);
    if (!regId || !clinicId || lookingUp) return;

    setLookingUp(true);
    try {
      const { data, error } = await supabase
        .from('patients')
        .select('*')
        .eq('clinic_id', clinicId)
        .eq('registration_id', regId)
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        toast.error(`No patient found with Reg ID "${regId}" in this clinic.`);
      } else {
        stopCamera();
        setMatchedPatient(data);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to look up patient QR');
    } finally {
      setLookingUp(false);
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setMatchedPatient(null);
      setCameraError(null);
      setManualRegId('');
      return;
    }

    if (matchedPatient) return;

    let cancelled = false;

    const startScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera is not supported in this browser. Use Reg ID or QR image upload below.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const scanFrame = () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (code?.data) {
                lookupPatientByRegId(code.data);
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };

        rafRef.current = requestAnimationFrame(scanFrame);
      } catch {
        setCameraError('Camera permission denied or unavailable. Enter Reg ID or upload QR photo below.');
      }
    };

    startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, matchedPatient]);

  const handleQrImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imgData.data, imgData.width, imgData.height);
        if (code?.data) {
          lookupPatientByRegId(code.data);
        } else {
          toast.error('Could not detect a valid Patient QR code in that image.');
        }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-black">
            <QrCode className="w-5 h-5 text-primary" />
            {matchedPatient ? 'Confirm Patient Identity' : 'Scan Patient Prescription QR'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {matchedPatient
              ? 'Verify that this is the returning patient before recording vitals.'
              : 'Point the camera at the QR code on the patient’s previous prescription to load their record instantly.'}
          </DialogDescription>
        </DialogHeader>

        {matchedPatient ? (
          <div className="space-y-4">
            <div className="rounded-2xl border-2 border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Is this the patient?
              </p>
              <p className="text-lg font-black text-foreground">
                {(matchedPatient.title ? `${matchedPatient.title} ` : '') + matchedPatient.name}
              </p>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground font-semibold">
                <span>Reg ID: <strong className="text-foreground">{matchedPatient.registration_id}</strong></span>
                <span>· {formatAge(matchedPatient)} / {matchedPatient.sex}</span>
                {matchedPatient.phone && <span>· {matchedPatient.phone}</span>}
              </div>
              {matchedPatient.address && (
                <p className="text-xs text-muted-foreground">{matchedPatient.address}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setMatchedPatient(null)}
                className="rounded-xl font-bold gap-1.5"
              >
                <X className="w-4 h-4" /> Scan Again
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onConfirmPatient(matchedPatient);
                  onOpenChange(false);
                }}
                className="rounded-xl font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <CheckCircle2 className="w-4 h-4" /> Yes, Start Vitals
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-[4/3] flex items-center justify-center border border-border">
              {cameraError ? (
                <div className="p-6 text-center space-y-2 text-slate-300">
                  <Camera className="w-8 h-8 mx-auto opacity-60" />
                  <p className="text-xs">{cameraError}</p>
                </div>
              ) : (
                <>
                  <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
                  <div className="absolute inset-8 border-2 border-primary/80 rounded-2xl pointer-events-none shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                </>
              )}
              <canvas ref={canvasRef} className="hidden" />
              {lookingUp && (
                <div className="absolute inset-0 bg-slate-950/70 flex items-center justify-center">
                  <Loader2 className="w-7 h-7 animate-spin text-white" />
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Input
                value={manualRegId}
                onChange={(e) => setManualRegId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && manualRegId.trim()) {
                    e.preventDefault();
                    lookupPatientByRegId(manualRegId);
                  }
                }}
                placeholder="Or type Reg ID (e.g. 2606502)..."
                className="rounded-xl text-xs h-9"
              />
              <Button
                type="button"
                size="sm"
                disabled={!manualRegId.trim() || lookingUp}
                onClick={() => lookupPatientByRegId(manualRegId)}
                className="rounded-xl text-xs font-bold h-9 shrink-0"
              >
                Find
              </Button>
            </div>

            <label className="flex items-center justify-center gap-2 w-full py-2 rounded-xl border border-dashed border-border text-xs font-bold text-muted-foreground hover:text-foreground hover:bg-muted/40 cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload QR Image</span>
              <input type="file" accept="image/*" onChange={handleQrImageUpload} className="hidden" />
            </label>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
