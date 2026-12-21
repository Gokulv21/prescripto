import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Loader2, X } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface QrCameraScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  onScan: (rawPayload: string) => void;
}

export default function QrCameraScannerModal({
  open,
  onOpenChange,
  title = 'Scan Patient Prescription QR',
  description = 'Point your camera at the QR code on the previous prescription.',
  onScan,
}: QrCameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let stopped = false;

    const startCamera = async () => {
      setError(null);
      setStarting(true);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setStarting(false);

        const scanFrame = () => {
          if (stopped) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState >= 2 && v.videoWidth > 0) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                onScan(code.data);
                onOpenChange(false);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };
        rafId = requestAnimationFrame(scanFrame);
      } catch (err: any) {
        setStarting(false);
        setError(err?.message || 'Camera access denied or unavailable on this device.');
      }
    };

    void startCamera();

    return () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onOpenChange, onScan]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md rounded-3xl p-5">
        <DialogHeader>
          <DialogTitle className="text-base font-black flex items-center gap-2">
            <Camera className="w-4 h-4 text-primary" /> {title}
          </DialogTitle>
          <DialogDescription className="text-xs">{description}</DialogDescription>
        </DialogHeader>

        <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-[4/3] flex items-center justify-center">
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />
          {starting && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/75 text-white gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-xs font-bold">Starting camera...</span>
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-white p-4 text-center gap-2">
              <p className="text-xs font-semibold text-rose-300">{error}</p>
            </div>
          )}
          {!starting && !error && (
            <div className="pointer-events-none absolute inset-6 border-2 border-emerald-400/80 rounded-2xl" />
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
          className="w-full rounded-xl font-bold text-xs gap-1.5"
        >
          <X className="w-3.5 h-3.5" /> Close Scanner
        </Button>
      </DialogContent>
    </Dialog>
  );
}
