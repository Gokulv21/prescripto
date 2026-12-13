import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Sparkles, CheckCircle2 } from 'lucide-react';

export const RELEASE_VIDEO_STORAGE_KEY = 'prescripto_seen_release_video_1.6.0';

interface ReleaseVideoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function ReleaseVideoModal({ open, onOpenChange }: ReleaseVideoModalProps) {
  const base = import.meta.env.BASE_URL || '/';
  const videoSrc = `${base}videos/v1.6-release.mp4`;
  const posterSrc = `${base}videos/v1.6-release.jpg`;

  const handleClose = () => {
    try {
      localStorage.setItem(RELEASE_VIDEO_STORAGE_KEY, 'true');
    } catch {
      // ignore storage errors
    }
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          handleClose();
        } else {
          onOpenChange(true);
        }
      }}
    >
      <DialogContent className="max-w-3xl p-0 overflow-hidden rounded-3xl border border-white/70 dark:border-white/15 bg-white/85 dark:bg-slate-900/85 backdrop-blur-3xl shadow-2xl">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-border/60">
          <DialogTitle className="flex items-center gap-2 text-lg font-black">
            <Sparkles className="w-5 h-5 text-sky-500" />
            What&apos;s New in PreScripto v1.6.0 (December Release)
          </DialogTitle>
          <DialogDescription className="text-xs font-medium">
            Quick tour of Liquid Glass UI, Patient QR Check-In, Owner-Approved OPD Billing, and ぴこ AI.
          </DialogDescription>
        </DialogHeader>

        <div className="p-4 sm:p-6 space-y-4">
          <div className="rounded-2xl overflow-hidden border border-border/70 bg-slate-950 aspect-video shadow-lg">
            <video
              key={open ? 'open' : 'closed'}
              src={videoSrc}
              poster={posterSrc}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-contain"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground font-medium">
              You can replay this tour anytime under <strong>About → v1.6</strong>.
            </p>
            <Button
              type="button"
              onClick={handleClose}
              className="rounded-xl font-bold gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" /> Got it, Continue
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
