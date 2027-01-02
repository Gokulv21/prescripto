import React, { useState, useRef, useEffect } from 'react';
import pikoLogo from '@/assets/piko-logo.webp';
import { 
  X, 
  Send, 
  Trash2, 
  ArrowRight,
  Lock,
  Sparkles,
  CheckCircle2,
  ImagePlus,
  History,
  Maximize2,
  Minimize2,
  Camera,
  Upload,
  Plus,
  Pin,
  Archive,
  ArchiveRestore,
  MoreVertical,
  Pencil,
  Copy,
  Check,
  RotateCcw
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import {
  PikoChatThread,
  generateAutoChatTitle,
  uploadPikoChatImage,
  loadPikoChatThreads,
  savePikoChatMessage,
  renamePikoChatThread,
  updatePikoChatThreadState,
  deletePikoChatThread,
  clearPikoChatHistory
} from '@/lib/piko/pikoHistoryService';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { useModalBackHandler } from '@/lib/backNavigation';
import SubscriptionCheckoutModal from '@/components/SubscriptionCheckoutModal';
import { Button } from '@/components/ui/button';
import { 
  PikoMessage, 
  sendPikoMessage, 
  selectPatientProfile
} from '@/lib/piko/pikoService';
import { PatientSelectCard } from './PatientSelectCard';
import { PatientSummaryCard } from './PatientSummaryCard';
import { RichMarkdownContent } from './RichMarkdownContent';
import { PikoMascot } from './PikoMascot';

interface PrescriptoPikoProps {
  clinicId?: string;
  clinic?: any;
  isUnlocked?: boolean;
}

const STORAGE_SESSION_KEY = 'prescripto_piko_active_session';
const STORAGE_OPEN_KEY = 'prescripto_piko_active_open';
const STORAGE_RELOAD_HANDLED_KEY = 'prescripto_piko_reload_handled';
const STORAGE_LAST_ACTIVE_KEY = 'prescripto_piko_last_active_ts';
const SESSION_IDLE_MS = 30 * 60 * 1000; // 30 mins idle -> start a fresh New Chat (like ChatGPT / Claude)

// Unique instance ID for this specific page lifecycle
const PAGE_INSTANCE_ID = (typeof window !== 'undefined' && (window as any).__prescripto_page_instance) ||
  (() => {
    const id = Math.random().toString(36).substring(2, 9);
    if (typeof window !== 'undefined') (window as any).__prescripto_page_instance = id;
    return id;
  })();

// Check if this was a fresh browser reload (F5 / browser refresh) OR idle session timeout
// If so, clear previous active chat ONCE so Piko opens on a fresh New Chat (old chats stay in History!)
(() => {
  try {
    const nav = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    const isHardReload = nav.length > 0 && nav[0].type === 'reload';
    const lastHandledInstance = sessionStorage.getItem(STORAGE_RELOAD_HANDLED_KEY);
    const lastActive = Number(sessionStorage.getItem(STORAGE_LAST_ACTIVE_KEY) || '0');
    const isIdleExpired = lastActive > 0 && Date.now() - lastActive > SESSION_IDLE_MS;

    if ((isHardReload && lastHandledInstance !== PAGE_INSTANCE_ID) || isIdleExpired) {
      sessionStorage.removeItem(STORAGE_SESSION_KEY);
      sessionStorage.removeItem(STORAGE_OPEN_KEY);
      sessionStorage.removeItem(STORAGE_LAST_ACTIVE_KEY);
      sessionStorage.setItem(STORAGE_RELOAD_HANDLED_KEY, PAGE_INSTANCE_ID);
    }
  } catch { /* ignore */ }
})();

export const PrescriptoPiko: React.FC<PrescriptoPikoProps> = ({ clinicId, clinic, isUnlocked = true }) => {
  const { user, profile, roles } = useAuth();
  const { slug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const doctorName = profile?.full_name ? profile.full_name : 'Doctor';
  const initialGreeting: PikoMessage = {
    id: 'init-1',
    sender: 'assistant',
    text: `Good day, ${doctorName}. ぴこ AI by Zevox is ready to assist with clinical records, patient search, and system navigation.`,
    timestamp: new Date()
  };

  // 1. Open State - persists across in-app navigation and tab switches
  const [isOpen, setIsOpen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(STORAGE_OPEN_KEY) === 'true';
    } catch {
      return false;
    }
  });

  // 2. Chat Messages - persists across in-app navigation and tab switching, resets only on F5 refresh
  const [messages, setMessages] = useState<PikoMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_SESSION_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((m: any) => ({
            ...m,
            timestamp: new Date(m.timestamp)
          }));
        }
      }
    } catch { /* ignore */ }
    return [initialGreeting];
  });

  const makeNewSessionId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [pendingImage, setPendingImage] = useState<{ file: File; previewUrl: string } | null>(null);
  const [activePatientId, setActivePatientId] = useState<string | undefined>(undefined);
  const [currentSessionId, setCurrentSessionId] = useState<string>(() => makeNewSessionId());
  const [threads, setThreads] = useState<PikoChatThread[]>([]);
  const [historyFilter, setHistoryFilter] = useState<'active' | 'archived'>('active');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const handleSendRef = useRef<((textToSend?: string) => Promise<void>) | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoMenuRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const activeClinicId = clinicId || profile?.clinic_id;

  // Mobile/Browser Back button closes Piko overlays one-by-one (History -> FullScreen -> Piko)
  useModalBackHandler(isOpen, () => setIsOpen(false));
  useModalBackHandler(isOpen && isFullScreen, () => setIsFullScreen(false));
  useModalBackHandler(isOpen && showHistory, () => setShowHistory(false));

  // Close photo menu or 3-dot chat menu when clicking outside
  useEffect(() => {
    if (!photoMenuOpen && !openMenuId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (photoMenuOpen && photoMenuRef.current && !photoMenuRef.current.contains(e.target as Node)) {
        setPhotoMenuOpen(false);
      }
      if (openMenuId && !(e.target as HTMLElement)?.closest('[data-piko-chat-menu]')) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [photoMenuOpen, openMenuId]);

  // Start/stop camera stream when Capture Photo modal opens/closes (prompts OS permission first time)
  useEffect(() => {
    if (!cameraOpen) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not supported on this browser.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCameraError(err?.message || 'Camera permission denied. Please allow camera access in browser settings.');
        }
      });

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [cameraOpen]);

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `piko-capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
        if (pendingImage) URL.revokeObjectURL(pendingImage.previewUrl);
        setPendingImage({ file, previewUrl: URL.createObjectURL(file) });
        setCameraOpen(false);
      },
      'image/jpeg',
      0.9
    );
  };

  // Open Piko when Dashboard launcher card dispatches prescripto-open-piko
  // Optional detail: { prompt, patientId } -> auto-sends the prompt (e.g. Lab result analysis)
  useEffect(() => {
    const onOpenPiko = (event: Event) => {
      setIsOpen(true);
      const detail = (event as CustomEvent<{ prompt?: string; patientId?: string }>).detail;
      if (detail?.patientId) setActivePatientId(detail.patientId);
      if (detail?.prompt) {
        const prompt = detail.prompt;
        window.setTimeout(() => { void handleSendRef.current?.(prompt); }, 350);
      }
    };
    window.addEventListener('prescripto-open-piko', onOpenPiko);
    return () => window.removeEventListener('prescripto-open-piko', onOpenPiko);
  }, []);

  // Load 7-day cross-device Piko chat threads from Supabase into History ONLY
  // Always keep current session as a fresh New Chat until the user explicitly opens a past thread
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    loadPikoChatThreads(user.id, activeClinicId).then((loadedThreads) => {
      if (cancelled || !loadedThreads) return;
      setThreads(loadedThreads);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, activeClinicId]);

  // Auto-reset to New Chat when returning after 30+ mins idle
  useEffect(() => {
    const checkIdleReset = () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const lastActive = Number(sessionStorage.getItem(STORAGE_LAST_ACTIVE_KEY) || '0');
        if (lastActive > 0 && Date.now() - lastActive > SESSION_IDLE_MS) {
          setCurrentSessionId(makeNewSessionId());
          setMessages([initialGreeting]);
          setActivePatientId(undefined);
          sessionStorage.removeItem(STORAGE_SESSION_KEY);
          sessionStorage.removeItem(STORAGE_LAST_ACTIVE_KEY);
        }
      } catch { /* ignore */ }
    };
    document.addEventListener('visibilitychange', checkIdleReset);
    return () => document.removeEventListener('visibilitychange', checkIdleReset);
  }, []);

  // Persist active session to sessionStorage across in-app navigation (clears automatically when recent tabs are closed)
  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(messages));
      if (messages.length > 1) {
        sessionStorage.setItem(STORAGE_LAST_ACTIVE_KEY, String(Date.now()));
      }
    } catch { /* ignore */ }
  }, [messages]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_OPEN_KEY, String(isOpen));
    } catch { /* ignore */ }
  }, [isOpen]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      setTimeout(() => inputRef.current?.focus(), 200);
    }
  }, [isOpen, messages]);

  const handleSendMessage = async (textToSend?: string) => {
    const rawText = (textToSend || inputValue).trim();
    const attached = pendingImage;
    if ((!rawText && !attached) || isTyping) return;

    const text = rawText || 'Please analyze this clinical image.';
    let uploadedImageUrl: string | undefined;
    let uploadedImagePath: string | undefined;
    let imageBase64: string | undefined;
    let imageMimeType: string | undefined;

    setInputValue('');
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }
    setPendingImage(null);
    setIsTyping(true);

    try {
      if (attached && user?.id) {
        try {
          const uploaded = await uploadPikoChatImage(attached.file, user.id, activeClinicId);
          uploadedImageUrl = uploaded.imageUrl;
          uploadedImagePath = uploaded.imagePath;
          imageBase64 = uploaded.base64;
          imageMimeType = uploaded.mimeType;
        } catch (upErr: any) {
          toast.error(upErr?.message || 'Image upload failed');
          setIsTyping(false);
          return;
        } finally {
          URL.revokeObjectURL(attached.previewUrl);
        }
      }

      const msgUuid =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `usr-${Date.now()}`;
      const existingThread = threads.find((t) => t.sessionId === currentSessionId);
      const threadTitle = existingThread?.title || generateAutoChatTitle(text);
      const userMsg: PikoMessage = {
        id: msgUuid,
        sessionId: currentSessionId,
        sessionTitle: threadTitle,
        sender: 'user',
        text,
        timestamp: new Date(),
        imageUrl: uploadedImageUrl,
        imagePath: uploadedImagePath,
      };

      setMessages(prev => [...prev, userMsg]);
      setThreads((prev) => {
        const idx = prev.findIndex((t) => t.sessionId === currentSessionId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            messages: [...next[idx].messages, userMsg],
            updatedAt: userMsg.timestamp,
            hasImage: next[idx].hasImage || Boolean(uploadedImageUrl),
          };
          return next;
        }
        return [
          ...prev,
          {
            sessionId: currentSessionId,
            title: threadTitle,
            messages: [userMsg],
            updatedAt: userMsg.timestamp,
            isPinned: false,
            isArchived: false,
            hasImage: Boolean(uploadedImageUrl),
          },
        ];
      });
      void savePikoChatMessage({
        userId: user?.id,
        clinicId: activeClinicId,
        sessionId: currentSessionId,
        sessionTitle: threadTitle,
        message: userMsg,
      });

      const rawResponse = await sendPikoMessage(
        text,
        {
          clinicId: activeClinicId,
          slug,
          userRole: profile?.role || roles[0],
          doctorName: profile?.full_name,
          activePatientId,
          imageBase64,
          imageMimeType,
        },
        messages
      );
      if (rawResponse.patientDetail?.patient?.id) {
        setActivePatientId(rawResponse.patientDetail.patient.id);
      }
      const responseUuid =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : rawResponse.id;
      const response: PikoMessage = {
        ...rawResponse,
        id: responseUuid,
        sessionId: currentSessionId,
        sessionTitle: threadTitle,
      };

      setMessages(prev => [...prev, response]);
      setThreads((prev) =>
        prev.map((t) =>
          t.sessionId === currentSessionId
            ? { ...t, messages: [...t.messages, response], updatedAt: response.timestamp }
            : t
        )
      );
      void savePikoChatMessage({
        userId: user?.id,
        clinicId: activeClinicId,
        sessionId: currentSessionId,
        sessionTitle: threadTitle,
        message: response,
      });
    } catch (err) {
      console.error('[ぴこ AI UI] Error sending query:', err);
      setMessages(prev => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: 'assistant',
          text: 'Encountered a temporary issue processing your query. Please try again.',
          timestamp: new Date()
        }
      ]);
    } finally {
      setIsTyping(false);
    }
  };
  handleSendRef.current = handleSendMessage;

  const handleSelectPatient = async (patientId: string) => {
    setActivePatientId(patientId);
    setIsTyping(true);
    try {
      const response = await selectPatientProfile(patientId, activeClinicId, slug);
      const existingThread = threads.find((t) => t.sessionId === currentSessionId);
      const threadTitle = existingThread?.title || generateAutoChatTitle(response.patientDetail?.patient?.name || 'Patient Lookup');
      const withId: PikoMessage = {
        ...response,
        id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : response.id,
        sessionId: currentSessionId,
        sessionTitle: threadTitle,
      };
      setMessages(prev => [...prev, withId]);
      setThreads((prev) =>
        prev.map((t) =>
          t.sessionId === currentSessionId
            ? { ...t, messages: [...t.messages, withId], updatedAt: withId.timestamp }
            : t
        )
      );
      void savePikoChatMessage({
        userId: user?.id,
        clinicId: activeClinicId,
        sessionId: currentSessionId,
        sessionTitle: threadTitle,
        message: withId,
      });
    } catch (err) {
      console.error('[ぴこ AI UI] Error selecting patient:', err);
    } finally {
      setIsTyping(false);
    }
  };

  const handleStartNewChat = () => {
    const newSid = makeNewSessionId();
    setCurrentSessionId(newSid);
    setActivePatientId(undefined);
    setMessages([initialGreeting]);
    if (!isFullScreen) setShowHistory(false);
  };

  const handleClearChat = () => {
    const freshInit: PikoMessage[] = [
      {
        id: `init-${Date.now()}`,
        sender: 'assistant',
        text: `Chat cleared. ぴこ AI by Zevox is ready for your next query, ${doctorName}.`,
        timestamp: new Date()
      }
    ];
    setCurrentSessionId(makeNewSessionId());
    setActivePatientId(undefined);
    setMessages(freshInit);
    setThreads([]);
    void clearPikoChatHistory(user?.id, activeClinicId);
    try {
      sessionStorage.removeItem(STORAGE_SESSION_KEY);
    } catch { /* ignore */ }
  };

  return (
    <TooltipProvider delayDuration={150}>
      {/* Floating Action Button (FAB) - Clean ぴこ AI by Zevox with generous edge margin */}
      <div className="fixed bottom-24 right-6 sm:right-10 md:bottom-8 md:right-16 lg:right-24 xl:right-28 z-40 select-none">
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.96 }}
          onClick={() => setIsOpen(prev => !prev)}
          aria-label="Open ぴこ AI by Zevox"
          className="relative group flex items-center gap-2.5 pl-2 pr-3.5 py-2 rounded-2xl bg-white/90 dark:bg-slate-900/90 text-slate-900 dark:text-white shadow-[0_12px_36px_-8px_rgba(15,23,42,0.22),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_12px_36px_-8px_rgba(0,0,0,0.65),inset_0_1px_1px_rgba(255,255,255,0.16)] border border-white/75 dark:border-white/15"
        >
          <div className="relative w-7 h-7 rounded-xl bg-white flex items-center justify-center shadow-xs border border-slate-100 p-0.5 shrink-0">
            <img src={pikoLogo} alt="ぴこ AI" className="w-full h-full object-contain" />
          </div>
          <span className="text-xs font-extrabold tracking-tight">
            ぴこ AI
          </span>
          {!isUnlocked && (
            <Lock className="w-3 h-3 text-amber-500 shrink-0" />
          )}
        </motion.button>
      </div>

      {/* Click-outside backdrop to close Piko window */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="piko-outside-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!cameraOpen && !upgradeOpen) {
                setIsOpen(false);
              }
            }}
            aria-hidden="true"
            className={
              isFullScreen
                ? "fixed inset-0 z-[65] bg-slate-950/35"
                : "fixed inset-0 z-[45] bg-slate-950/10"
            }
          />
        )}
      </AnimatePresence>

      {/* Slide-out Window with smooth 60fps expand/collapse */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 24 }}
            transition={{
              opacity: { duration: 0.18 },
              scale: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
              y: { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
            }}
            style={{ willChange: 'transform, opacity' }}
            className={
              isFullScreen
                ? "fixed inset-0 md:inset-6 z-[70] md:max-w-6xl md:mx-auto flex flex-col rounded-none md:rounded-3xl bg-white/90 dark:bg-slate-950/95 border-0 md:border border-white/75 dark:border-white/15 shadow-2xl ring-1 ring-white/40 dark:ring-white/10 overflow-hidden font-sans"
                : "fixed bottom-24 right-4 sm:right-10 md:right-16 lg:right-24 xl:right-28 md:bottom-22 z-50 w-[calc(100vw-2rem)] sm:w-[395px] max-w-[420px] h-[580px] max-h-[80vh] flex flex-col rounded-3xl bg-white/90 dark:bg-slate-950/95 border border-white/75 dark:border-white/15 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.28),inset_0_1px_1px_rgba(255,255,255,0.85)] dark:shadow-[0_20px_50px_-12px_rgba(0,0,0,0.75),inset_0_1px_1px_rgba(255,255,255,0.12)] overflow-hidden font-sans"            }
          >
            {/* Header: Clean ChatGPT-Style Top Bar with Two-Bar Sidebar Icon on Left & Touch-Friendly Buttons */}
            <div className="px-3 sm:px-4 py-2.5 bg-white/90 dark:bg-slate-900/90 border-b border-white/60 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {isUnlocked && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Open Chat History"
                        onClick={() => setShowHistory((v) => !v)}
                        className={`h-10 w-10 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                          showHistory
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-900/10 dark:hover:bg-white/10'
                        }`}
                      >
                        {/* ChatGPT-style two rounded horizontal bars */}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                          <line x1="4" y1="8.5" x2="20" y2="8.5" />
                          <line x1="4" y1="15.5" x2="14" y2="15.5" />
                        </svg>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="text-[10px] font-bold">Chat History (7 days)</TooltipContent>
                  </Tooltip>
                )}

                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center overflow-hidden p-1 shadow-xs shrink-0">
                    <img src={pikoLogo} alt="ぴこ AI" className="w-full h-full object-contain" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                        ぴこ AI
                      </h3>
                      <span className="hidden sm:inline text-[9px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider shrink-0">
                        by Zevox
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isUnlocked && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="New Chat"
                        onClick={handleStartNewChat}
                        className="h-10 w-10 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-900/10 dark:hover:bg-white/10 transition-all active:scale-95"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="text-[10px] font-bold">New Chat</TooltipContent>
                  </Tooltip>
                )}

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={isFullScreen ? 'Exit Full Screen' : 'Expand Full Screen'}
                      onClick={() => setIsFullScreen((v) => !v)}
                      className={`h-10 w-10 rounded-full flex items-center justify-center transition-all active:scale-95 ${
                        isFullScreen
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-900/10 dark:hover:bg-white/10'
                      }`}
                    >
                      {isFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-[10px] font-bold">
                    {isFullScreen ? 'Exit Full Screen' : 'Expand Full Screen'}
                  </TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Close"
                      onClick={() => setIsOpen(false)}
                      className="h-10 w-10 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-900/10 dark:hover:bg-white/10 transition-all active:scale-95"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-[10px] font-bold">Close</TooltipContent>
                </Tooltip>
              </div>
            </div>

            {!isUnlocked ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-5 bg-gradient-to-b from-amber-50/40 via-white to-sky-50/40 dark:from-amber-950/15 dark:via-slate-950 dark:to-slate-900">
                <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center shadow-sm border border-amber-500/20">
                  <Lock className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-black uppercase tracking-wider">
                    <Sparkles className="w-3 h-3" /> Pro Hospital Feature
                  </span>
                  <h4 className="text-lg font-black text-slate-900 dark:text-white">
                    Unlock ぴこ AI Copilot
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[270px] mx-auto leading-relaxed">
                    Upgrade to the <strong>Pro Hospital</strong> plan to chat with ぴこ AI for instant clinical &amp; clinic-ops intelligence.
                  </p>
                </div>

                <div className="w-full space-y-2 text-left bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-3.5 text-xs">
                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Instant patient &amp; visit history lookup</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Pediatric dosing &amp; drug query support</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Plus Predictive Analytics &amp; Audit Trail</span>
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={() => setUpgradeOpen(true)}
                  className="w-full h-11 rounded-xl font-black text-xs uppercase tracking-wider gap-2 shadow-md"
                >
                  <Sparkles className="w-4 h-4" />
                  Upgrade to Pro Hospital Plan
                </Button>
              </div>
            ) : (
            <div className="flex-1 flex min-h-0 relative overflow-hidden">
              {/* Click-outside backdrop when History Sidebar is open (overlay on compact & mobile fullscreen) */}
              <AnimatePresence>
                {showHistory && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                    onClick={() => setShowHistory(false)}
                    className={`${isFullScreen ? 'md:hidden' : ''} absolute inset-0 z-10 bg-slate-900/35`}
                  />
                )}
              </AnimatePresence>

              {/* 7-Day Chat History Sidebar (Smooth 60fps GPU slide animation; overlay on mobile even in Full Screen) */}
              <AnimatePresence initial={false}>
                {showHistory && (
                  <motion.div
                    initial={{ x: -260, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    exit={{ x: -260, opacity: 0 }}
                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                    style={{ willChange: 'transform, opacity' }}
                    className={`${isFullScreen ? 'absolute md:relative inset-y-0 left-0 z-20 w-72 max-w-[82vw] md:w-64 shadow-2xl md:shadow-none' : 'absolute inset-y-0 left-0 z-20 w-64 shadow-2xl'} bg-white/95 dark:bg-slate-900/95 border-r border-slate-200/80 dark:border-slate-800/80 flex flex-col shrink-0`}
                  >
                    <div className="px-3 py-2.5 border-b border-slate-200/70 dark:border-slate-800/70 flex items-center justify-between">
                      <div>
                        <p className="text-[11px] font-black text-slate-900 dark:text-white">7-Day History</p>
                        <p className="text-[9px] text-slate-500">Auto-clears after 7 days</p>
                      </div>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={handleStartNewChat}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold shadow-xs transition-all active:scale-95"
                          >
                            <Plus className="w-3 h-3" /> New
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom" className="text-[10px] font-bold">Start New Chat</TooltipContent>
                      </Tooltip>
                    </div>
                    {/* Active / Archived Filter Tabs */}
                    <div className="px-2.5 pt-2 pb-1 flex items-center gap-1 border-b border-slate-200/50 dark:border-slate-800/50">
                      <button
                        type="button"
                        onClick={() => setHistoryFilter('active')}
                        className={`flex-1 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                          historyFilter === 'active'
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                            : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        Chats ({threads.filter((t) => !t.isArchived).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryFilter('archived')}
                        className={`flex-1 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                          historyFilter === 'archived'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        Archived ({threads.filter((t) => t.isArchived).length})
                      </button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                      {(() => {
                        const filteredThreads = threads
                          .filter((t) => (historyFilter === 'archived' ? t.isArchived : !t.isArchived))
                          .slice()
                          .sort((a, b) => {
                            if (b.isPinned !== a.isPinned) return b.isPinned ? 1 : -1;
                            return b.updatedAt.getTime() - a.updatedAt.getTime();
                          });

                        if (filteredThreads.length === 0) {
                          return (
                            <p className="text-[11px] text-slate-400 text-center py-6 px-2">
                              {historyFilter === 'archived' ? 'No archived chats.' : 'No past chats in the last 7 days yet.'}
                            </p>
                          );
                        }

                        return filteredThreads.map((t) => {
                          const isMenuOpen = openMenuId === t.sessionId;
                          const isCurrent = currentSessionId === t.sessionId;
                          const isRenaming = renamingSessionId === t.sessionId;
                          return (
                          <div
                            key={t.sessionId}
                            className={`relative group rounded-xl p-2 transition-colors border ${
                              isCurrent
                                ? 'bg-blue-50/90 dark:bg-blue-950/30 border-blue-300/80 dark:border-blue-700/60'
                                : t.isPinned
                                  ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-800/40'
                                  : 'border-transparent hover:bg-blue-50/60 dark:hover:bg-slate-800/70 hover:border-blue-200/70 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              {isRenaming ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const clean = renameValue.trim();
                                    if (clean) {
                                      setThreads((prev) =>
                                        prev.map((it) => (it.sessionId === t.sessionId ? { ...it, title: clean } : it))
                                      );
                                      void renamePikoChatThread(t.sessionId, user?.id, clean);
                                      toast.success('Chat renamed');
                                    }
                                    setRenamingSessionId(null);
                                  }}
                                  className="flex-1 flex items-center gap-1 min-w-0"
                                >
                                  <input
                                    autoFocus
                                    value={renameValue}
                                    onChange={(e) => setRenameValue(e.target.value)}
                                    onBlur={() => setRenamingSessionId(null)}
                                    className="w-full h-7 px-2 rounded-lg border border-blue-400 bg-white dark:bg-slate-900 text-[11px] font-semibold focus:outline-none"
                                  />
                                </form>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCurrentSessionId(t.sessionId);
                                    setMessages([initialGreeting, ...t.messages]);
                                    if (!isFullScreen) setShowHistory(false);
                                  }}
                                  className="flex-1 text-left min-w-0"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate flex items-center gap-1">
                                      {t.isPinned && <Pin className="w-2.5 h-2.5 text-amber-500 shrink-0" />}
                                      {t.title}
                                    </span>
                                    {t.hasImage && <ImagePlus className="w-3 h-3 text-blue-500 shrink-0" />}
                                  </div>
                                  <span className="text-[9px] text-slate-400">
                                    {t.updatedAt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} · {t.updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                </button>
                              )}

                              {/* 3-Dots Action Menu */}
                              <div data-piko-chat-menu className="relative shrink-0">
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenMenuId((cur) => (cur === t.sessionId ? null : t.sessionId));
                                      }}
                                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-colors"
                                    >
                                      <MoreVertical className="w-3.5 h-3.5" />
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent side="bottom" className="text-[10px] font-bold">Options</TooltipContent>
                                </Tooltip>

                                <AnimatePresence>
                                  {isMenuOpen && (
                                    <motion.div
                                      initial={{ opacity: 0, scale: 0.92, y: -4 }}
                                      animate={{ opacity: 1, scale: 1, y: 0 }}
                                      exit={{ opacity: 0, scale: 0.92, y: -4 }}
                                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                                      style={{ willChange: 'transform, opacity' }}
                                      className="absolute right-0 top-7 z-30 w-36 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1 space-y-0.5"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setRenameValue(t.title);
                                          setRenamingSessionId(t.sessionId);
                                        }}
                                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                      >
                                        <Pencil className="w-3 h-3 text-blue-600" />
                                        Rename
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextPinned = !t.isPinned;
                                          setOpenMenuId(null);
                                          setThreads((prev) =>
                                            prev.map((it) => (it.sessionId === t.sessionId ? { ...it, isPinned: nextPinned } : it))
                                          );
                                          void updatePikoChatThreadState(t.sessionId, user?.id, { is_pinned: nextPinned });
                                          toast.success(nextPinned ? 'Chat pinned' : 'Chat unpinned');
                                        }}
                                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                                      >
                                        <Pin className="w-3 h-3" />
                                        {t.isPinned ? 'Unpin' : 'Pin'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextArchived = !t.isArchived;
                                          setOpenMenuId(null);
                                          setThreads((prev) =>
                                            prev.map((it) => (it.sessionId === t.sessionId ? { ...it, isArchived: nextArchived } : it))
                                          );
                                          void updatePikoChatThreadState(t.sessionId, user?.id, { is_archived: nextArchived });
                                          toast.success(nextArchived ? 'Chat archived' : 'Unarchived');
                                        }}
                                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors"
                                      >
                                        {t.isArchived ? <ArchiveRestore className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
                                        {t.isArchived ? 'Unarchive' : 'Archive'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          const imgPaths = t.messages.map((m) => m.imagePath || '').filter(Boolean);
                                          setThreads((prev) => prev.filter((it) => it.sessionId !== t.sessionId));
                                          if (currentSessionId === t.sessionId) {
                                            setCurrentSessionId(makeNewSessionId());
                                            setMessages([initialGreeting]);
                                          }
                                          void deletePikoChatThread(t.sessionId, user?.id, imgPaths);
                                          toast.success('Chat deleted permanently');
                                        }}
                                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        Delete
                                      </button>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </div>
                            </div>
                          </div>
                          );
                        });
                      })()}
                    </div>
                    {threads.length > 0 && (
                      <div className="p-2 border-t border-slate-200/70 dark:border-slate-800/70 shrink-0">
                        <button
                          type="button"
                          onClick={handleClearChat}
                          className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear All Chats
                        </button>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex-1 flex flex-col min-w-0 min-h-0">

            {/* Message Feed (explicitly selectable & copyable on Mobile, Tablet & PC) */}
            <div
              className="flex-1 overflow-y-auto p-4 space-y-4 text-xs select-text"
              style={{ userSelect: 'text', WebkitUserSelect: 'text', WebkitTouchCallout: 'default' }}
            >
              {messages.length <= 1 && !isTyping && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  className="flex flex-col items-center text-center gap-3 pt-3 pb-1"
                >
                  <div className="relative">
                    <div className="absolute inset-0 -z-10 mx-auto h-full w-full rounded-full bg-indigo-500/20 blur-2xl" />
                    <PikoMascot size={82} state="idle" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                      Hi {doctorName}, how can I help?
                    </p>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Ask a clinical question, find a patient, or check clinic numbers.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 w-full pt-1">
                    {[
                      'Find patient by name',
                      'Today\u2019s clinic revenue',
                      'Amoxicillin pediatric dose',
                      'Explain lab report image',
                    ].map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => handleSendMessage(q)}
                        className="text-left text-[11px] font-bold px-3 py-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:border-indigo-400/70 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 hover:text-indigo-700 dark:hover:text-indigo-300 transition-all active:scale-[0.98]"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
              {messages.map((msg, msgIdx) => {
                // Hide the plain init greeting when the welcome hero (mascot + chips) is shown
                if (messages.length <= 1 && msg.id === 'init-1') return null;
                const isErrorMsg = msg.id?.startsWith('err-') || msg.text?.includes('could not respond right now');
                const previousUserMsg = isErrorMsg
                  ? [...messages.slice(0, msgIdx)].reverse().find((m) => m.sender === 'user' && m.text)
                  : undefined;

                const handleCopyMsg = async () => {
                  const textToCopy = msg.text || '';
                  if (!textToCopy) return;
                  try {
                    if (navigator.clipboard?.writeText) {
                      await navigator.clipboard.writeText(textToCopy);
                    } else {
                      throw new Error('fallback');
                    }
                  } catch {
                    try {
                      const ta = document.createElement('textarea');
                      ta.value = textToCopy;
                      ta.setAttribute('readonly', '');
                      ta.style.position = 'fixed';
                      ta.style.left = '-9999px';
                      document.body.appendChild(ta);
                      ta.select();
                      ta.setSelectionRange(0, textToCopy.length);
                      document.execCommand('copy');
                      document.body.removeChild(ta);
                    } catch { /* ignore */ }
                  }
                  setCopiedMsgId(msg.id);
                  toast.success('Copied to clipboard');
                  window.setTimeout(() => {
                    setCopiedMsgId((prev) => (prev === msg.id ? null : prev));
                  }, 1800);
                };

                return (
                <div
                  key={msg.id}
                  id={`piko-msg-${msg.id}`}
                  className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    style={{ userSelect: 'text', WebkitUserSelect: 'text', WebkitTouchCallout: 'default' }}
                    className={`${msg.sender === 'user' ? 'max-w-[85%]' : 'max-w-[94%]'} p-3.5 rounded-2xl leading-relaxed break-words select-text cursor-text ${
                      msg.sender === 'user'
                        ?'bg-slate-900/90 dark:bg-white/90 text-white dark:text-slate-900 rounded-br-xs shadow-sm font-medium whitespace-pre-wrap'
                        :'bg-white/90 dark:bg-slate-800/90 text-slate-800 dark:text-slate-200 rounded-bl-xs border border-white/70 dark:border-white/10 shadow-xs'                    }`}
                  >
                    {msg.sender === 'user' ? (
                      <div className="space-y-2 select-text" style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
                        {msg.imageUrl && (
                          <a href={msg.imageUrl} target="_blank" rel="noopener noreferrer" className="block">
                            <img
                              src={msg.imageUrl}
                              alt="Uploaded clinical image"
                              className="max-h-44 rounded-xl object-cover border border-white/20"
                            />
                          </a>
                        )}
                        {msg.text && <span className="select-text">{msg.text}</span>}
                      </div>
                    ) : (
                      <RichMarkdownContent content={msg.text} slug={slug} />
                    )}
                  </div>

                  {/* Candidate Patient Selection Cards */}
                  {msg.patientCards && msg.patientCards.length > 0 && (
                    <div className="w-full mt-2.5 space-y-2">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        Select Matching Patient:
                      </p>
                      {msg.patientCards.map((p) => (
                        <PatientSelectCard
                          key={p.id}
                          patient={p}
                          onSelect={handleSelectPatient}
                          disabled={isTyping}
                        />
                      ))}
                    </div>
                  )}

                  {/* Patient Detailed Profile Card */}
                  {msg.patientDetail && (
                    <div className="w-full mt-2.5">
                      <PatientSummaryCard
                        detail={msg.patientDetail}
                        slug={slug}
                        onClose={() => setIsOpen(false)}
                      />
                    </div>
                  )}

                  {/* Action Navigation Link */}
                  {msg.actionLink && (
                    <button
                      onClick={() => {
                        navigate(msg.actionLink!.path);
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-[11px] font-bold transition-all border border-slate-300 dark:border-slate-700"
                    >
                      <span>{msg.actionLink.label}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}

                  <div className="flex items-center gap-2 mt-1 px-1">
                    <span className="text-[9px] text-slate-400">
                      {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {msg.text && (
                      <button
                        type="button"
                        onClick={handleCopyMsg}
                        aria-label="Copy message"
                        title="Copy message"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
                      >
                        {copiedMsgId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span className="text-emerald-600">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    )}
                    {previousUserMsg && (
                      <button
                        type="button"
                        disabled={isTyping}
                        onClick={() => handleSendMessage(previousUserMsg.text)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition-colors disabled:opacity-40"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Retry</span>
                      </button>
                    )}
                  </div>
                </div>
                );
              })}

              {/* Typing Loader with animated mascot */}
              {isTyping && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="flex items-center gap-2.5 p-1"
                >
                  <div className="relative shrink-0">
                    <motion.div
                      className="absolute inset-0 rounded-full bg-indigo-500/25 blur-lg"
                      animate={{ opacity: [0.35, 0.75, 0.35], scale: [0.9, 1.1, 0.9] }}
                      transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                    />
                    <PikoMascot size={46} state="thinking" className="relative" />
                  </div>
                  <div className="flex items-center gap-2 bg-white/90 dark:bg-slate-800/90 px-3.5 py-2.5 rounded-2xl rounded-bl-md border border-indigo-200/60 dark:border-indigo-800/50 shadow-xs">
                    <motion.span
                      className="text-[11px] font-bold text-slate-600 dark:text-slate-300"
                      animate={{ opacity: [0.55, 1, 0.55] }}
                      transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                    >
                      ぴこ AI is searching
                    </motion.span>
                    <span className="flex gap-0.5 items-center">
                      <span className="w-1 h-1 rounded-full bg-indigo-500 animate-bounce [animation-delay:-0.3s]" />
                      <span className="w-1 h-1 rounded-full bg-indigo-500 animate-bounce [animation-delay:-0.15s]" />
                      <span className="w-1 h-1 rounded-full bg-indigo-500 animate-bounce" />
                    </span>
                  </div>
                </motion.div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Pending Image Preview Chip */}
            {pendingImage && (
              <div className="px-3 py-2 border-t border-slate-200/70 dark:border-slate-800/70 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={pendingImage.previewUrl}
                    alt="Preview"
                    className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                    {pendingImage.file.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(pendingImage.previewUrl);
                    setPendingImage(null);
                  }}
                  className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                  title="Remove image"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="p-2.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/70 flex items-center gap-2 shrink-0"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    if (pendingImage) URL.revokeObjectURL(pendingImage.previewUrl);
                    setPendingImage({ file, previewUrl: URL.createObjectURL(file) });
                  }
                  e.target.value = '';
                }}
              />
              <div ref={photoMenuRef} className="relative shrink-0">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      disabled={isTyping}
                      aria-label="Attach or Capture Photo"
                      onClick={() => setPhotoMenuOpen((v) => !v)}
                      className={`h-10 w-10 rounded-full border flex items-center justify-center transition-all active:scale-95 disabled:opacity-40 ${
                        photoMenuOpen
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 shadow-sm'
                          : 'border-slate-200/80 dark:border-white/15 bg-white/80 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <ImagePlus className="w-5 h-5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-[10px] font-bold">Upload or Capture Photo</TooltipContent>
                </Tooltip>
                <AnimatePresence>
                  {photoMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.94 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      style={{ willChange: 'transform, opacity' }}
                      className="absolute bottom-10 left-0 z-30 w-44 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setPhotoMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5 text-blue-600" />
                        Upload Image
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPhotoMenuOpen(false);
                          setCameraOpen(true);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5 text-emerald-600" />
                        Capture Photo
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <textarea
                ref={inputRef}
                rows={1}
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(112, e.target.scrollHeight)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
                placeholder={isTyping ? 'ぴこ AI is searching...' : 'Ask about patients, doses, or reports...'}
                style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
                className="flex-1 min-h-[40px] max-h-28 resize-none overflow-y-auto bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-white/15 rounded-2xl px-4 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-400/40 select-text"
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="submit"
                    aria-label="Send Message"
                    disabled={(!inputValue.trim() && !pendingImage) || isTyping}
                    className="h-10 w-10 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center justify-center disabled:opacity-35 hover:brightness-110 active:scale-95 transition-all shrink-0"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="text-[10px] font-bold">Send Message</TooltipContent>
              </Tooltip>
            </form>
              </div>
            </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Camera Capture Modal (prompts system/browser camera permission on first use) */}
      <Dialog open={cameraOpen} onOpenChange={setCameraOpen}>
        <DialogContent className="sm:max-w-md rounded-3xl p-5">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <Camera className="w-4 h-4 text-emerald-600" /> Capture Clinical Image
            </DialogTitle>
          </DialogHeader>
          {cameraError ? (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 text-center">
              {cameraError}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-2xl overflow-hidden bg-black aspect-video flex items-center justify-center">
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCameraOpen(false)} className="rounded-xl text-xs font-bold">
                  Cancel
                </Button>
                <Button type="button" onClick={handleCapturePhoto} className="rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5">
                  <Camera className="w-3.5 h-3.5" /> Capture &amp; Attach
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {clinic?.id && (
        <SubscriptionCheckoutModal
          open={upgradeOpen}
          onOpenChange={setUpgradeOpen}
          clinicId={clinic.id}
          clinicName={clinic.name}
          currentPlan={clinic.subscription_plan}
          onActivated={() => queryClient.invalidateQueries({ queryKey: ['clinic'] })}
        />
      )}
    </TooltipProvider>
  );
};
